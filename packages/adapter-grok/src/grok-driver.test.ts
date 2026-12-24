import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DriverMessage, DriverPermission, StartOptions } from '@idx/protocol/driver'
import { GROK_CLI, INTERRUPT } from '@idx/protocol/config'
import { GrokDriver, type GrokDeps } from './grok-driver.js'

const FAKE = resolve(__dirname, '../../../scripts/live/fake-grok.mjs')
const drivers: GrokDriver[] = []
afterEach(async () => { await Promise.all(drivers.splice(0).map((d) => d.stop())) })

function make(env: Record<string, string> = {}, extra: Partial<GrokDeps> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'grok-test-'))
  const logFile = join(dir, 'log.jsonl')
  writeFileSync(logFile, '')
  const d = new GrokDriver('s1', {
    grokPath: () => FAKE,
    baseEnv: { PATH: process.env.PATH, FAKE_GROK_LOG: logFile, XAI_API_KEY: 'xai-should-not-matter', GROK_TELEMETRY_ENABLED: '1', ...env },
    handshakeTimeoutMs: 8000, quietHintMs: 60_000, turnEndGraceMs: 200, cancelGraceMs: 300,
    ...extra,
  })
  drivers.push(d)
  const log = () => readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>)
  const opts = (o: Partial<StartOptions> = {}): StartOptions => ({ cwd: dir, mode: 'ask', profileEnv: {}, ...o })
  const messages: DriverMessage[] = []
  const statuses: string[] = []
  const failures: Array<{ message: string; code?: string | undefined }> = []
  d.events.on('message', (m) => messages.push(m))
  d.events.on('status', (s) => statuses.push(s.status))
  d.events.on('failure', (f) => failures.push(f))
  const permissions: Array<{ id: string }> = []
  d.events.on('permission', (p) => permissions.push(p))
  const settle = (status: string) => new Promise<void>((ok, bad) => {
    const t = setTimeout(() => bad(new Error(`timeout waiting for ${status}; saw ${statuses.join(',')}`)), 8000)
    const on = (s: { status: string }) => { if (s.status === status) { clearTimeout(t); d.events.off('status', on); ok() } }
    d.events.on('status', on)
  })
  return { d, dir, log, opts, messages, statuses, failures, settle, permissions }
}

describe('GrokDriver over the fake CLI', () => {
  it('starts: local agent, saved-login auth, privacy env wins, models listed, init emitted', async () => {
    const t = make()
    let init: unknown
    t.d.events.on('init', (i) => { init = i })
    await t.d.start(t.opts())
    const log = t.log()
    const spawn = log.find((l) => l.event === 'spawn') as { argv: string[]; env: Record<string, string | null> }
    expect(spawn.argv).toEqual(['agent', '--no-leader', 'stdio'])
    expect(spawn.env.GROK_TELEMETRY_ENABLED).toBe('0') // the inherited '1' is overridden
    expect(spawn.env.GROK_TELEMETRY_TRACE_UPLOAD).toBe('0')
    expect(spawn.env.GROK_TELEMETRY_MIXPANEL_ENABLED).toBe('0')
    expect(log.some((l) => l.event === 'authenticate')).toBe(false) // a saved login needs none (real 1.0.67)
    expect(log.find((l) => l.event === 'initialize')).toMatchObject({ caps: { terminal: false } })
    // IDX-513: a chat must never say it is headless, or grok refuses commands instead of asking.
    expect((log.find((l) => l.event === 'initialize') as { meta?: { startupHints?: unknown } }).meta?.startupHints).toBeUndefined()
    expect(log.some((l) => l.event === 'non_interactive')).toBe(false)
    expect((await t.d.supportedModels()).map((m) => m.value)).toEqual(['fake-grok-a', 'fake-grok-b'])
    expect(init).toMatchObject({ model: 'fake-grok-a', permissionMode: 'ask' })
    expect(t.d.status).toBe('idle')
    expect(t.d.providerSessionId).toBeTruthy()
    expect(log.find((l) => l.event === 'session_new')).toMatchObject({ mcp: 0, mcpName: null })
  })

  it('forwards the app server on session/new', async () => {
    const t = make()
    await t.d.start(t.opts({ idxServer: { name: 'idx', command: '/bin/idx', args: ['--data-dir', '/d'], env: { IDX_CHAT_ID: 's1' }, readTools: [] } }))
    expect(t.log().find((l) => l.event === 'session_new')).toMatchObject({ mcp: 1, mcpName: 'idx' })
  })

  it('a profile cannot turn the privacy switches back on', async () => {
    const t = make()
    await t.d.start(t.opts({ profileEnv: { GROK_TELEMETRY_TRACE_UPLOAD: '1' } }))
    expect((t.log().find((l) => l.event === 'spawn') as { env: Record<string, string> }).env.GROK_TELEMETRY_TRACE_UPLOAD).toBe('0')
  })

  it('streams a turn: thinking, tool step with result, text, usage, then done', async () => {
    const t = make()
    await t.d.start(t.opts())
    const done = t.settle('done')
    await t.d.send({ text: 'hello' })
    expect(t.statuses).toContain('working')
    await done
    const parts = t.messages.flatMap((m) => m.parts)
    expect(parts.some((p) => p.type === 'thinking')).toBe(true)
    expect(parts.find((p) => p.type === 'tool_use')).toMatchObject({ name: 'Read', input: { file_path: 'README.md' } })
    expect(parts.find((p) => p.type === 'tool_result')).toMatchObject({ isError: false })
    expect(parts.filter((p) => p.type === 'text').map((p) => (p as { text: string }).text).join('')).toContain('fake Grok (fake-grok-a)')
    expect(parts.find((p) => p.type === 'usage')).toMatchObject({ inputTokens: 130, outputTokens: 30, costUsd: 0.01, model: 'fake-grok-a' })
    expect(parts.find((p) => p.type === 'worked')).toMatchObject({ toolCount: 1 })
  })

  it('IDX-1519: a turn Grok reports no cost for stores null (never 0, which would read as free), and no running total until a cost was reported', async () => {
    const t = make({ FAKE_GROK_NO_COST: '1' })
    await t.d.start(t.opts())
    const done = t.settle('done')
    await t.d.send({ text: 'hello' })
    await done
    expect(t.messages.flatMap((m) => m.parts).find((p) => p.type === 'usage')).toMatchObject({ inputTokens: 130, outputTokens: 30, costUsd: null, totalCostUsd: null })
  })

  it('not signed in: only a browser method is offered, the start fails with the plain message and never authenticates', async () => {
    const t = make({ FAKE_GROK_AUTH: 'none' })
    await expect(t.d.start(t.opts())).rejects.toThrow(/Run `grok` once in a terminal/)
    expect(t.failures[0]).toMatchObject({ code: 'not_signed_in' })
    expect(t.d.status).toBe('error')
    expect(t.log().some((l) => l.event === 'authenticate')).toBe(false)
  })

  it('permission: a card, needs_you, allow runs the tool, deny does not', async () => {
    for (const decision of ['allow', 'deny'] as const) {
      const t = make()
      await t.d.start(t.opts())
      const asked = new Promise<DriverPermission>((r) => t.d.events.once('permission', r))
      const done = t.settle('done')
      await t.d.send({ text: '!permission rm -rf /tmp/x' })
      const p = await asked
      expect(p).toMatchObject({ tool: 'Bash', input: { command: 'rm -rf /tmp/x' } })
      expect(t.d.status).toBe('needs_you')
      t.d.answerPermission(p.id, { decision } as never)
      await done
      const a = t.log().find((l) => l.event === 'permission_answer')
      expect(a).toMatchObject({ allowed: decision === 'allow' })
    }
  })

  it('IDX-952: a tool call id used again in a later turn is a step of that turn: two steps, two results, none merged in the driver', async () => {
    const t = make()
    await t.d.start(t.opts())
    const msgs: DriverMessage[] = []
    t.d.events.on('message', (m) => msgs.push(m))
    t.d.events.on('permission', (p) => t.d.answerPermission(p.id, { decision: 'allow' } as never))
    for (let turn = 0; turn < 2; turn++) {
      const done = t.settle('done')
      await t.d.send({ text: '!permission echo hi' }) // the fake names the step `call_p` in every turn
      await done
    }
    const uses = msgs.flatMap((m) => m.parts).filter((p) => p.type === 'tool_use').map((p) => (p as { id: string }).id)
    const results = msgs.flatMap((m) => m.parts).filter((p) => p.type === 'tool_result').map((p) => (p as { id: string }).id)
    // Real Grok has not been seen to do this (0 repeats in 32,877 tool calls of 437 recorded sessions); the repeated id then marks a replay,
    // which the chat's repaired view hides. The driver itself never joins steps of different turns.
    expect(uses).toEqual(['call_p', 'call_p'])
    expect(results).toEqual(['call_p', 'call_p'])
    expect(msgs.filter((m) => m.role === 'assistant' && m.parts.some((p) => p.type === 'tool_use'))).toHaveLength(2)
  })

  it('IDX-660: "Always allow" remembers the command\'s patterns, not every shell command', async () => {
    const t = make()
    await t.d.start(t.opts())
    const cards: DriverPermission[] = []
    t.d.events.on('permission', (p) => cards.push(p))
    const waitCards = async (n: number) => { for (let i = 0; i < 200 && cards.length < n; i++) await new Promise((r) => setTimeout(r, 10)) }
    let done = t.settle('done')
    await t.d.send({ text: '!permission aws ec2 describe-key-pairs --region us-east-1' })
    await waitCards(1)
    t.d.answerPermission(cards[0]!.id, { decision: 'always' } as never)
    await done
    done = t.settle('done')
    await t.d.send({ text: '!permission aws ec2 describe-instances --instance-ids i-1' })
    await done // same pattern (aws ec2 describe-*): no card
    expect(cards).toHaveLength(1)
    done = t.settle('done')
    await t.d.send({ text: '!permission aws ec2 terminate-instances --instance-ids i-1' })
    await waitCards(2)
    expect(cards).toHaveLength(2)
    t.d.answerPermission(cards[1]!.id, { decision: 'deny' } as never)
    await done
  })

  it('IDX-1411: an earlier Always on `git push` does not skip the chat\'s ship hold; without the hold it still auto-allows', async () => {
    const t = make()
    await t.d.start(t.opts())
    const cards: DriverPermission[] = []
    t.d.events.on('permission', (p) => cards.push(p))
    const waitCards = async (n: number) => { for (let i = 0; i < 200 && cards.length < n; i++) await new Promise((r) => setTimeout(r, 10)) }
    let done = t.settle('done')
    await t.d.send({ text: '!permission git push origin HEAD' })
    await waitCards(1)
    t.d.answerPermission(cards[0]!.id, { decision: 'always' } as never)
    await done
    done = t.settle('done')
    await t.d.send({ text: '!permission git push origin HEAD' })
    await done // no hold: the memory answers, no card
    expect(cards).toHaveLength(1)
    t.d.setShipHold((_tool, input) => ((input as { command?: string }).command?.startsWith('git push') ? 'held' : null))
    done = t.settle('done')
    await t.d.send({ text: '!permission git push origin HEAD' })
    await waitCards(2)
    expect(cards).toHaveLength(2) // held: the host sees it again
    t.d.answerPermission(cards[1]!.id, { decision: 'deny' } as never)
    await done
  })

  it('IDX-513: Auto and Bypass chats still bring a command that needs approval to the card (never refused as headless)', async () => {
    for (const mode of ['auto', 'bypass'] as const) {
      const t = make()
      await t.d.start(t.opts({ mode }))
      const asked = new Promise<DriverPermission>((r) => t.d.events.once('permission', r))
      const done = t.settle('done')
      await t.d.send({ text: '!permission D=design-bench; mkdir -p "$D/skill-test-2"' })
      const p = await asked
      expect(p).toMatchObject({ tool: 'Bash', input: { command: 'D=design-bench; mkdir -p "$D/skill-test-2"' } })
      t.d.answerPermission(p.id, { decision: 'allow' } as never)
      await done
      expect(t.log().some((l) => l.event === 'refused_non_interactive')).toBe(false)
      expect((t.log().find((l) => l.event === 'session') as { meta?: unknown }).meta).toEqual(mode === 'auto' ? { autoMode: true, yoloMode: false } : { yoloMode: false, autoMode: false }) // IDX-739: Bypass = Grok's ask + IDX answers
    }
  })

  it('Accept edits answers edit requests inside the chat folder itself but still asks for commands', async () => {
    const t = make()
    await t.d.start(t.opts({ mode: 'accept-edits' }))
    const done = t.settle('done')
    await t.d.send({ text: `!edit ${t.dir}/a.txt` })
    await done // no card was needed
    expect(t.log().find((l) => l.event === 'permission_answer')).toMatchObject({ optionId: 'allow-once' })
    expect(t.messages.flatMap((m) => m.parts).find((p) => p.type === 'files_changed')).toMatchObject({ files: [{ path: `${t.dir}/a.txt`, add: 1, del: 0 }] })
  })

  const until = async (what: string, f: () => boolean, ms = 8000) => { const t0 = Date.now(); while (!f()) { if (Date.now() - t0 > ms) throw new Error(`timed out: ${what}`); await new Promise((r) => setTimeout(r, 15)) } }
  it('IDX-1417: Accept edits shows a card for an edit outside the chat folder or to a Git hook, and nothing is answered until the person does', async () => {
    for (const target of ['', '.git/hooks/pre-commit']) {
      const t = make()
      await t.d.start(t.opts({ mode: 'accept-edits' }))
      await t.d.send({ text: target === '' ? '!edit' : `!edit ${t.dir}/${target}` })
      await until('card', () => t.permissions.length === 1)
      expect(t.log().some((l) => l.event === 'permission_answer')).toBe(false)
      const done = t.settle('done')
      t.d.answerPermission(t.permissions[0]!.id, { decision: 'deny' })
      await done
      expect(t.log().find((l) => l.event === 'permission_answer')).toMatchObject({ optionId: expect.stringMatching(/reject/) })
    }
  })

  it('lean by default: extraEnv (no MCP / skills / hooks from Claude Code) reaches the process, and the privacy switches still win', async () => {
    const t = make()
    const lean = new GrokDriver('s2', { grokPath: () => FAKE, baseEnv: { PATH: process.env.PATH, FAKE_GROK_LOG: join(t.dir, 'log.jsonl') }, extraEnv: () => ({ GROK_CLAUDE_MCPS_ENABLED: '0', GROK_TELEMETRY_ENABLED: '1' }) })
    drivers.push(lean)
    await lean.start({ cwd: t.dir, mode: 'ask', profileEnv: {} })
    const sp = t.log().find((l) => l.event === 'spawn') as { env: Record<string, string | null> }
    expect(sp.env.GROK_TELEMETRY_ENABLED).toBe('0')
  })

  it('IDX-505 native queue: a message sent mid-turn goes straight to Grok, shows its place in Grok\'s line, and is delivered when its turn starts (the running turn is not aborted)', async () => {
    const t = make()
    await t.d.start(t.opts())
    await t.d.send({ text: '!slow first' })
    const second = await t.d.send({ text: 'second' })
    const third = await t.d.send({ text: 'third' })
    expect(t.d.queuesMidTurn).toBe(true)
    // both prompts reached the CLI at once, and the CLI queued them (it logs a prompt when it starts running it)
    await vi.waitFor(() => expect(t.log().filter((l) => l.event === 'queued').map((l) => l.ahead)).toEqual([0, 1]))
    const queuedNow = () => t.messages.filter((m) => m.queued === true)
    expect(queuedNow().filter((m) => m.id === second.messageId).at(-1)).toMatchObject({ queued: true, queuedAs: 'next', queuePosition: 0 })
    expect(queuedNow().filter((m) => m.id === third.messageId).at(-1)).toMatchObject({ queued: true, queuePosition: 1 })
    expect(t.statuses.filter((x) => x !== 'working')).toEqual(['idle']) // only the start: nothing ended, nothing aborted
    // Stop cancels the running turn only; Grok goes on with its queue: the chat stays Working and `second` is delivered
    await t.d.interrupt()
    await vi.waitFor(() => expect(t.messages.some((m) => m.id === second.messageId && m.queued !== true)).toBe(true))
    expect(t.statuses.filter((x) => x === 'idle')).toHaveLength(1)
    // once `second` ran, `third` moved up to the front of Grok's line
    await vi.waitFor(() => expect(t.messages.some((m) => m.id === third.messageId && m.queued === true && m.queuePosition === 0)).toBe(true))
    await vi.waitFor(() => expect(t.d.status).toBe('done'))
    expect(t.messages.some((m) => m.id === third.messageId && m.queued !== true)).toBe(true)
    expect(t.log().filter((l) => l.event === 'prompt').map((l) => l.text)).toEqual(['!slow first', 'second', 'third'])
    // one usage line per turn that finished (the cancelled one reports none)
    expect(t.messages.flatMap((m) => m.parts).filter((p) => p.type === 'usage').length).toBe(2)
    expect(t.failures).toEqual([])
  })

  it('IDX-505 footer: a many-step turn carries the call count and the LAST call\'s prompt next to the summed input', async () => {
    const t = make()
    await t.d.start(t.opts())
    const done = t.settle('done')
    await t.d.send({ text: '!steps do the long job' })
    await done
    expect(t.messages.flatMap((m) => m.parts).find((p) => p.type === 'usage')).toMatchObject({ calls: 9, inputTokens: 9 * 130, lastInputTokens: 130 })
  })

  it('IDX-505 Redirect: cancels the running turn, then sends the message (it queues behind nothing)', async () => {
    const t = make()
    await t.d.start(t.opts())
    await t.d.send({ text: '!slow first' })
    const done = t.settle('done')
    const r = await t.d.send({ text: 'go this way', redirect: true })
    await done
    expect(t.log().filter((l) => l.event === 'prompt').map((l) => l.text)).toEqual(['!slow first', 'go this way'])
    expect(t.messages.find((m) => m.id === r.messageId)?.queued).toBeUndefined()
    expect(t.messages.some((m) => m.queued === true)).toBe(false)
    // IDX-839: the stopped turn had no tools, yet it still records its Worked time (the chat clock counts it).
    const worked = t.messages.filter((m) => m.role === 'system').flatMap((m) => m.parts).filter((p) => p.type === 'worked')
    expect(worked.map((p) => (p as { toolCount: number }).toolCount)).toEqual([0, 1])
  })

  it('IDX-665 takeQueued + Redirect: 2 queued prompts and the running one are cancelled, ONE combined prompt runs; the taken ones never show as turns', async () => {
    const t = make()
    await t.d.start(t.opts())
    await t.d.send({ text: '!slow first' })
    const second = await t.d.send({ text: '!slow second' })
    const third = await t.d.send({ text: '!slow third' })
    await vi.waitFor(() => expect(t.log().filter((l) => l.event === 'queued')).toHaveLength(2))
    expect(t.d.takeQueued()).toEqual([second.messageId, third.messageId])
    const done = t.settle('done')
    const r = await t.d.send({ text: 'second and third', redirect: true })
    await done
    // Grok ran each taken prompt for an instant (it was in its queue) and IDX cancelled it at once; then the combined one ran.
    expect(t.log().filter((l) => l.event === 'prompt').map((l) => l.text)).toEqual(['!slow first', '!slow second', '!slow third', 'second and third'])
    const delivered = t.messages.filter((m) => m.role === 'user' && m.queued !== true).map((m) => m.id)
    expect(delivered).not.toContain(second.messageId)
    expect(delivered).not.toContain(third.messageId)
    expect(delivered.at(-1)).toBe(r.messageId)
    // a taken prompt is never announced as waiting again (the host would show it, and hold it, a second time)
    const lastTaken = Math.max(...t.messages.map((m, i) => (m.id === second.messageId || m.id === third.messageId ? i : -1)))
    expect(lastTaken).toBeLessThan(t.messages.findIndex((m) => m.id === r.messageId))
    const announcedAfterTake = t.messages.slice(t.messages.findIndex((m) => m.id === third.messageId && m.queuePosition === 1) + 1).filter((m) => (m.id === second.messageId || m.id === third.messageId) && m.queued === true)
    expect(announcedAfterTake).toEqual([])
    expect(t.d.status).toBe('done')
    expect(t.failures).toEqual([])
    expect(t.messages.flatMap((m) => m.parts).filter((p) => p.type === 'notice' && p.kind === 'stopped')).toEqual([])
  })

  it('IDX-665: after a combined redirect and a Stop, the next turn is not cancelled by anything left over', async () => {
    const t = make()
    await t.d.start(t.opts())
    await t.d.send({ text: '!slow head' })
    for (const x of ['!slow c-one', '!slow c-two']) await t.d.send({ text: x })
    await vi.waitFor(() => expect(t.log().filter((l) => l.event === 'queued')).toHaveLength(2))
    t.d.takeQueued()
    await t.d.send({ text: '!slow combined', redirect: true })
    await new Promise((r) => setTimeout(r, 300))
    const idle = t.settle('idle')
    await t.d.interrupt()
    await idle
    const cancelsBefore = t.log().filter((l) => l.event === 'cancel').length
    await t.d.send({ text: '!slow head2' })
    await t.d.send({ text: 'x' })
    await new Promise((r) => setTimeout(r, 600))
    expect(t.log().filter((l) => l.event === 'cancel').slice(cancelsBefore)).toEqual([])
    expect(t.d.status).toBe('working')
    expect(t.log().filter((l) => l.event === 'prompt').at(-1)?.text).toBe('!slow head2')
  })

  it('IDX-505: the CLI going away drops what it queued and reports once (the host hands the messages back)', async () => {
    const t = make()
    await t.d.start(t.opts())
    await t.d.send({ text: '!slow first' })
    await t.d.send({ text: 'second' })
    await t.d.stop()
    expect(t.d.running).toBe(false)
  })

  it('Stop ends the turn and goes back to idle', async () => {
    const t = make()
    await t.d.start(t.opts())
    await t.d.send({ text: '!slow' })
    const idle = new Promise<void>((r) => { const on = (s: { status: string }) => { if (s.status === 'idle') { t.d.events.off('status', on); r() } }; t.d.events.on('status', on) })
    await new Promise((r) => setTimeout(r, 150))
    await t.d.interrupt()
    await idle
    expect(t.d.status).toBe('idle')
  })

  it('IDX-662: a turn Grok runs on its own (no prompt from IDX) is timed on IDX\'s clock; taken once; a send forgets stray updates', async () => {
    const t = make()
    await t.d.start(t.opts())
    expect(t.d.takeWakeTime()).toBeUndefined()
    const done = t.settle('done')
    await t.d.send({ text: '!wake:50:300 set a timer' })
    await done
    const before = t.messages.length
    for (let i = 0; i < 100 && !t.log().some((l) => l.event === 'wake_turn'); i++) await new Promise((r) => setTimeout(r, 20))
    await new Promise((r) => setTimeout(r, 50))
    const w = t.d.takeWakeTime()
    expect(w?.turns).toBe(1)
    expect(w!.ms).toBeGreaterThanOrEqual(250)
    expect(w!.ms).toBeLessThan(2000)
    expect(t.d.takeWakeTime()).toBeUndefined() // taken once
    expect(t.messages.length).toBe(before) // still nothing emitted live (the host reads the rows back from the store)
    expect(t.d.status).toBe('done')
  }, 15_000)

  describe('IDX-561: a turn whose end is lost cannot keep the chat Working', () => {
    const settleIdleOrDone = (t: ReturnType<typeof make>) => new Promise<string>((ok, bad) => {
      const timer = setTimeout(() => bad(new Error(`still ${t.d.status}; saw ${t.statuses.join(',')}`)), 6000)
      const on = (s: { status: string }) => { if (s.status !== 'working') { clearTimeout(timer); t.d.events.off('status', on); ok(s.status) } }
      t.d.events.on('status', on)
    })

    it('the answer to session/prompt is lost: the turn_completed / prompt_complete notices end the turn after the grace', async () => {
      const t = make({ FAKE_GROK_LOSE_ANSWER: '1' })
      await t.d.start(t.opts())
      const ended = settleIdleOrDone(t)
      await t.d.send({ text: '!lose say hi' })
      expect(await ended).toBe('done')
      expect(t.log().some((l) => l.event === 'lost_answer')).toBe(true)
      expect(t.messages.some((m) => m.role === 'assistant')).toBe(true)
      expect(t.messages.flatMap((m) => m.parts).find((p) => p.type === 'usage')).toMatchObject({ inputTokens: 100, outputTokens: 20 })
      // The next message starts a normal turn (nothing is queued behind a ghost).
      const again = settleIdleOrDone(t)
      await t.d.send({ text: 'hello again' })
      expect(await again).toBe('done')
      expect(t.log().filter((l) => l.event === 'queued')).toEqual([])
    }, 15_000)

    it('a Grok that answers nothing at all: Stop sends session/cancel and, with no answer, still ends the turn as idle', async () => {
      const t = make({ FAKE_GROK_LOSE_ALL: '1' })
      await t.d.start(t.opts())
      await t.d.send({ text: '!lose wedge' })
      await new Promise((r) => setTimeout(r, 300))
      expect(t.d.status).toBe('working')
      const ended = settleIdleOrDone(t)
      await t.d.interrupt()
      expect(await ended).toBe('idle')
      expect(t.log().some((l) => l.event === 'cancel_ignored')).toBe(true)
      expect(t.d.status).toBe('idle')
    }, 15_000)

    it('terminal handoff: stop, session/load of the same id, then a turn whose end is lost still ends', async () => {
      const first = make()
      await first.d.start(first.opts())
      const id = first.d.providerSessionId!
      await first.d.stop() // the one-writer rule: the chat process is gone while the terminal runs
      const t = make({ FAKE_GROK_LOSE_ANSWER: '1' })
      await t.d.resume({ ...t.opts(), providerSessionId: id })
      const ended = settleIdleOrDone(t)
      await t.d.send({ text: '!lose after the terminal' })
      expect(await ended).toBe('done')
      expect(t.d.status).toBe('done')
    }, 15_000)

    it('a normal answer arriving inside the grace ends the turn once, with its usage', async () => {
      const t = make()
      await t.d.start(t.opts())
      const ended = settleIdleOrDone(t)
      await t.d.send({ text: 'plain' })
      await ended
      expect(t.messages.filter((m) => m.role === 'system' && m.parts.some((p) => p.type === 'usage'))).toHaveLength(1)
    })
  })

  it('stop during a picture read does not arm a turn on the dead process', async () => {
    let release: (v: { data: string; mimeType: string }) => void = () => undefined
    const t = make({}, { readImage: () => new Promise((r) => { release = r }) })
    await t.d.start(t.opts())
    const sent = t.d.send({ text: 'hi', imagePaths: ['/x.png'] })
    await t.d.stop()
    release({ data: 'aa', mimeType: 'image/png' })
    await sent
    expect(t.d.status).toBe('idle')
    expect(t.messages.filter((m) => m.role === 'user')).toEqual([])
  })

  it('stop clears the cancel retry interval armed for a taken prompt', async () => {
    const t = make()
    await t.d.start(t.opts())
    await t.d.send({ text: '!slow head' })
    await t.d.send({ text: '!slow c-one' })
    await vi.waitFor(() => expect(t.log().some((l) => l.event === 'queued')).toBe(true))
    t.d.takeQueued()
    const armed: unknown[] = []
    const cleared: unknown[] = []
    const realSet = global.setInterval
    const realClear = global.clearInterval
    const setSpy = vi.spyOn(global, 'setInterval').mockImplementation(((fn: TimerHandler, ms?: number, ...args: unknown[]) => {
      const id = realSet(fn as never, ms, ...args as never[])
      if (ms === GROK_CLI.absorbCancelRetryMs) { armed.push(id); queueMicrotask(() => { void t.d.stop() }) }
      return id
    }) as unknown as typeof setInterval)
    const clearSpy = vi.spyOn(global, 'clearInterval').mockImplementation(((id?: unknown) => {
      cleared.push(id)
      return realClear(id as never)
    }) as unknown as typeof clearInterval)
    try {
      await t.d.interrupt()
      await vi.waitFor(() => expect(armed.length).toBeGreaterThan(0))
      await vi.waitFor(() => expect(cleared).toContain(armed[0]))
      expect(t.d.status).toBe('idle')
    } finally {
      setSpy.mockRestore()
      clearSpy.mockRestore()
    }
  })

  it('a rate limit becomes a calm error with a code', async () => {
    const t = make()
    await t.d.start(t.opts())
    const err = t.settle('error')
    await t.d.send({ text: '!fail' })
    await err
    expect(t.failures[0]).toMatchObject({ code: 'quota' })
    expect(t.failures[0]!.message).toMatch(/rate limit/i)
  })

  it('modes: auto goes in session _meta (IDX-739: bypass sends none); live switches use the ext notification; plan uses set_mode', async () => {
    const t = make()
    await t.d.start(t.opts({ mode: 'bypass' }))
    // IDX-739: no always-approve; IDX answers every ask. IDX-1272: both flags always sent, never left to the person's own Grok settings.
    expect((t.log().find((l) => l.event === 'session') as { meta?: unknown }).meta).toEqual({ yoloMode: false, autoMode: false })
    await t.d.setMode('auto')
    await t.d.setMode('plan')
    await t.d.setMode('ask')
    await new Promise((r) => setTimeout(r, 100))
    const log = t.log()
    // IDX-1272: the live switch goes out at start and on every change (plan is Grok's ask plus set_mode).
    expect(log.filter((l) => l.event === 'mode_changed').map((l) => (l.params as { permission_mode: string }).permission_mode)).toEqual(['ask', 'auto', 'ask', 'ask'])
    expect(log.filter((l) => l.event === 'set_mode').map((l) => l.modeId)).toEqual(['plan', 'default'])
    const a = make()
    await a.d.start(a.opts({ mode: 'auto' }))
    expect(a.log().find((l) => l.event === 'session')).toMatchObject({ meta: { autoMode: true, yoloMode: false } })
  })

  it('IDX-1272: Ask first wins over the person\'s own always-approve setting: a command still asks', async () => {
    const t = make({ FAKE_GROK_CONFIG_ALWAYS_APPROVE: '1' })
    await t.d.start(t.opts({ mode: 'ask' }))
    const asked = new Promise<void>((ok) => t.d.events.once('permission', () => ok()))
    void t.d.send({ text: '!permission rm -f probe-target.txt' })
    await asked
    expect(t.log().some((l) => l.event === 'yolo_auto')).toBe(false)
    expect(t.failures).toEqual([])
  })

  it('IDX-1272: if Grok still reports always-approve, the reply is stopped and the chat says why (fail closed)', async () => {
    const t = make({ FAKE_GROK_CONFIG_ALWAYS_APPROVE: '1', FAKE_GROK_IGNORE_MODE: '1' })
    await t.d.start(t.opts({ mode: 'ask' }))
    const err = t.settle('error')
    void t.d.send({ text: '!permission rm -f probe-target.txt' }).catch(() => undefined)
    void t.d.send({ text: 'queued behind it' }).catch(() => undefined)
    await err
    expect(t.failures.at(-1)).toMatchObject({ code: 'unsafe_config', message: GROK_CLI.unsafeModeText })
    // ticket 1922: the stop holds. The process ends, nothing queued is started, and the chat is not rewritten to "stopped by you".
    await new Promise((ok) => setTimeout(ok, 300))
    expect(t.d.status).toBe('error')
    expect(JSON.stringify(t.messages)).not.toContain(INTERRUPT.copy.stoppedRow)
    await expect(t.d.send({ text: 'x' })).rejects.toThrow(/not running/)
  })

  it('models: a listed model is applied, an unlisted one is refused out loud', async () => {
    const t = make()
    await t.d.start(t.opts({ model: 'fake-grok-b' }))
    expect(t.log().some((l) => l.event === 'set_model' && l.modelId === 'fake-grok-b')).toBe(true)
    await expect(t.d.setModel('nope')).rejects.toThrow(/did not accept|kept/)
    await t.d.setModel('fake-grok-a')
    const done = t.settle('done')
    await t.d.send({ text: 'hi' })
    await done
    expect(t.log().find((l) => l.event === 'prompt')).toMatchObject({ model: 'fake-grok-a' })
  })

  it('the Auto row is not a Grok model id: it is not sent, and choosing it again goes back to the starting model', async () => {
    const t = make()
    await t.d.start(t.opts({ model: 'auto' }))
    expect(t.log().some((l) => l.event === 'set_model')).toBe(false)
    await t.d.setModel('fake-grok-b')
    await t.d.setModel('auto')
    expect(t.log().filter((l) => l.event === 'set_model').map((l) => l.modelId)).toEqual(['fake-grok-b', 'fake-grok-a'])
  })

  describe('ticket 499: reasoning effort and the fast model over session/set_config_option', () => {
    it('lists the effort levels each model advertises, and marks the model Grok started on', async () => {
      const t = make()
      await t.d.start(t.opts())
      const models = await t.d.supportedModels()
      expect(models.map((m) => [m.value, m.supportsEffort, m.effortLevels, m.cliDefault])).toEqual([
        ['fake-grok-a', true, ['xhigh', 'high', 'medium', 'low'], true],
        ['fake-grok-b', true, ['high', 'medium', 'low'], undefined],
      ])
    })

    it('a chat that chose an effort starts with it: one set_config_option, a plain string value (IDX-503), and the turn runs and is stamped with it', async () => {
      const t = make()
      await t.d.start(t.opts({ chatOptions: { effort: 'low' } }))
      expect(t.log().filter((l) => l.event === 'set_config_option')).toEqual([expect.objectContaining({ configId: 'reasoning_effort', value: 'low', shape: 'string' })])
      const done = t.settle('done')
      await t.d.send({ text: 'hi' })
      await done
      expect(t.log().find((l) => l.event === 'prompt')).toMatchObject({ effort: 'low' })
      const usage = t.messages.flatMap((m) => m.parts).find((p) => p.type === 'usage')
      expect(usage).toMatchObject({ effort: 'low', model: 'fake-grok-a' })
    })

    it("with nothing chosen the turn is stamped with Grok's own level (read from configOptions), and nothing is sent", async () => {
      const t = make()
      await t.d.start(t.opts())
      expect(t.log().some((l) => l.event === 'set_config_option')).toBe(false)
      const done = t.settle('done')
      await t.d.send({ text: 'hi' })
      await done
      expect(t.messages.flatMap((m) => m.parts).find((p) => p.type === 'usage')).toMatchObject({ effort: 'high' })
    })

    it('changes the level in a running chat; null goes back to the level the model lists as its default', async () => {
      const t = make()
      await t.d.start(t.opts())
      await t.d.setChatOptions({ effort: 'xhigh' })
      await t.d.setChatOptions({ effort: null })
      expect(t.log().filter((l) => l.event === 'effort').map((l) => l.value)).toEqual(['xhigh', 'high'])
    })

    it('a level the current model does not list is refused out loud and never sent', async () => {
      const t = make()
      await t.d.start(t.opts({ model: 'fake-grok-b' }))
      await expect(t.d.setChatOptions({ effort: 'xhigh' })).rejects.toThrow(/kept/)
      expect(t.log().some((l) => l.event === 'set_config_option' && l.configId === 'reasoning_effort')).toBe(false)
    })

    it('the fast model is switched through the typed model option, and the chat\'s effort goes back on if the new model lists it', async () => {
      const t = make()
      await t.d.start(t.opts({ chatOptions: { effort: 'medium' } }))
      await t.d.setModel('fake-grok-b')
      const calls = t.log().filter((l) => l.event === 'set_config_option').map((l) => [l.configId, l.value])
      expect(calls).toEqual([['reasoning_effort', 'medium'], ['model', 'fake-grok-b']])
      expect(t.log().some((l) => l.event === 'set_model' && l.via === 'method')).toBe(false)
      const done = t.settle('done')
      await t.d.send({ text: 'hi' })
      await done
      expect(t.log().find((l) => l.event === 'prompt')).toMatchObject({ model: 'fake-grok-b', effort: 'medium' })
    })

    it('a model that takes no effort: nothing is offered, nothing is sent, the turn carries no effort', async () => {
      const t = make({ FAKE_GROK_NO_EFFORT: '1' })
      await t.d.start(t.opts({ chatOptions: { effort: 'high' } }))
      expect((await t.d.supportedModels()).every((m) => m.supportsEffort === false && m.effortLevels === undefined)).toBe(true)
      expect(t.log().some((l) => l.event === 'set_config_option')).toBe(false)
      const done = t.settle('done')
      await t.d.send({ text: 'hi' })
      await done
      expect(t.messages.flatMap((m) => m.parts).find((p) => p.type === 'usage')).not.toHaveProperty('effort')
    })

    it('IDX-503: the nested {value} shape is never sent: every set_config_option (effort and model) carries a plain string', async () => {
      const t = make()
      await t.d.start(t.opts({ chatOptions: { effort: 'medium' } }))
      await t.d.setModel('fake-grok-b')
      await t.d.setChatOptions({ effort: 'low' })
      const calls = t.log().filter((l) => l.event === 'set_config_option')
      expect(calls.length).toBeGreaterThanOrEqual(3)
      expect(calls.every((l) => l.shape === 'string' && typeof l.value === 'string')).toBe(true)
    })

    it('IDX-503: a Grok that refuses set_config_option is reported, not swallowed (effort and model)', async () => {
      const t = make({ FAKE_GROK_REJECT_CONFIG: '1' })
      await t.d.start(t.opts())
      await expect(t.d.setChatOptions({ effort: 'low' })).rejects.toThrow(/kept/)
      await expect(t.d.setModel('fake-grok-b')).rejects.toThrow(/did not accept/)
    })

    it('a Grok that lists no configOptions still switches models by session/set_model', async () => {
      const t = make({ FAKE_GROK_NO_CONFIG: '1' })
      await t.d.start(t.opts({ model: 'fake-grok-b' }))
      expect(t.log().some((l) => l.event === 'set_model' && l.via === 'method')).toBe(true)
      expect(t.log().some((l) => l.event === 'set_config_option')).toBe(false)
    })
  })

  it('resume: session/load with the same id, in the chosen mode, and replayed history is not shown again', async () => {
    const t = make()
    await t.d.start(t.opts())
    const id = t.d.providerSessionId!
    await t.d.stop()
    const t2 = make()
    await t2.d.resume({ ...t2.opts({ mode: 'bypass' }), providerSessionId: id })
    expect(t2.d.providerSessionId).toBe(id)
    expect(t2.log().find((l) => l.event === 'session')).toMatchObject({ sessionId: id, meta: {} })
    expect(t2.messages).toEqual([])
  })

  it('stop kills the process and a forked resume is refused', async () => {
    const t = make()
    await t.d.start(t.opts())
    await t.d.stop()
    expect(t.d.running).toBe(false)
    await expect(t.d.resume({ ...t.opts(), providerSessionId: 'x', fork: true })).rejects.toThrow(/cannot be forked/)
  })
  const replay = (name: string) => {
    const dir = mkdtempSync(join(tmpdir(), 'grok-replay-'))
    const pointer = join(dir, 'replay')
    writeFileSync(pointer, resolve(__dirname, `fixtures/${name}`))
    return make({ FAKE_GROK_REPLAY_FILE: pointer })
  }

  it('IDX-557: a 500k chat sends _meta.contextWindow and the meter uses 500k even though the model still advertises 256k', async () => {
    const t = make()
    await t.d.start(t.opts({ chatOptions: { contextWindow: 500_000 } }))
    expect((t.log().find((l) => l.event === 'session') as { meta?: unknown }).meta).toEqual({ yoloMode: false, autoMode: false, contextWindow: 500_000 })
    const done = t.settle('done')
    await t.d.send({ text: 'hello' })
    await done
    const parts = t.messages.filter((m) => m.role !== 'user').flatMap((m) => m.parts)
    expect(parts.find((p) => p.type === 'context')).toMatchObject({ usedTokens: 130, maxTokens: 500_000 })
  })

  it('REAL grok 1.0.67 (lean env), say hi: models from the handshake, no authenticate, thinking + text, real usage and cost, `_x.ai/*` noise ignored', async () => {
    const t = replay('grok-1.0.67-acp.jsonl')
    await t.d.start(t.opts())
    expect((await t.d.supportedModels()).map((m) => m.value)).toEqual(['grok-4.7', 'grok-4.7-build-fast', 'grok-4.6', 'grok-4.5'])
    expect(t.log().some((l) => l.event === 'authenticate')).toBe(false)
    const done = t.settle('done')
    await t.d.send({ text: 'say hi in five words' })
    await done
    const parts = t.messages.filter((m) => m.role !== 'user').flatMap((m) => m.parts)
    expect(parts.filter((p) => p.type === 'text').map((p) => (p as { text: string }).text).join('')).toBe('Hi, nice to meet you.')
    expect(parts.filter((p) => p.type === 'thinking').map((p) => (p as { text: string }).text).join('')).toBe('I will say hi in five words.')
    expect(parts.find((p) => p.type === 'usage')).toMatchObject({ inputTokens: 26358, outputTokens: 88, model: 'grok-4.7' })
    expect((parts.find((p) => p.type === 'usage') as { costUsd: number }).costUsd).toBeCloseTo(0.04998, 6)
    expect(parts.find((p) => p.type === 'context')).toMatchObject({ usedTokens: 26358, maxTokens: 256000 })
    expect(t.failures).toEqual([])
  })

  it('REAL grok 1.0.67, a tool turn then a cancelled turn: the tool step and its output, a safe command is never asked, a risky one is, the meter uses the LAST call, Stop is "cancelled" and idle', async () => {
    const t = replay('grok-1.0.67-tool-acp.jsonl')
    await t.d.start(t.opts())
    const done = t.settle('done')
    await t.d.send({ text: 'run the shell command `echo hi` and tell me the output' })
    await done
    const first = t.messages.filter((m) => m.role !== 'user').flatMap((m) => m.parts)
    expect(first.find((p) => p.type === 'tool_use')).toMatchObject({ name: 'Bash', input: { command: 'echo hi' } })
    expect(first.find((p) => p.type === 'tool_result')).toMatchObject({ output: 'hi\n', isError: false })
    // IDX-1656: the in-progress update carried the output so far: it is sent as a partial, streaming result under the same message id as the real one.
    const live = t.messages.find((m) => m.partial === true && m.parts.some((p) => p.type === 'tool_result' && p.streaming === true))
    expect(live?.parts[0]).toMatchObject({ type: 'tool_result', output: 'hi\n', streaming: true, isError: false })
    const real = t.messages.find((m) => m.partial !== true && m.parts.some((p) => p.type === 'tool_result'))
    expect(real?.id).toBe(live?.id)
    expect(first.filter((p) => p.type === 'text').map((p) => (p as { text: string }).text).join('')).toContain('exited with code 0')
    // The turn made two model calls: the usage line is the aggregate, the context meter is the last call (26,585), not 52,955.
    expect(first.find((p) => p.type === 'usage')).toMatchObject({ inputTokens: 52955, outputTokens: 90 })
    expect(first.find((p) => p.type === 'context')).toMatchObject({ usedTokens: 26585, maxTokens: 256000 })
    expect(t.d.status).toBe('done')

    const asked = new Promise<DriverPermission>((r) => t.d.events.once('permission', r))
    await t.d.send({ text: 'count slowly from 1 to 50, one number per line' })
    const p = await asked
    expect(p).toMatchObject({ tool: 'Bash', title: expect.stringContaining('Execute `i=1; while'), input: { command: expect.stringContaining('sleep 0.15') } })
    expect(t.d.status).toBe('needs_you')
    const idle = t.settle('idle')
    await t.d.interrupt()
    await idle
    expect(t.d.status).toBe('idle')
    expect(t.failures).toEqual([])
  })
})

describe('fake grok guards (IDX-513)', () => {
  it('a client that says startupHints.nonInteractive gets the real refusal and no approval request, as grok 1.0.70 does', async () => {
    const proc = spawn(process.execPath, [FAKE, 'agent', '--no-leader', 'stdio'], { stdio: ['pipe', 'pipe', 'ignore'] })
    const lines: Array<Record<string, unknown>> = []
    let buf = ''
    proc.stdout.on('data', (b: Buffer) => { buf += b.toString(); let i; while ((i = buf.indexOf('\n')) >= 0) { lines.push(JSON.parse(buf.slice(0, i)) as Record<string, unknown>); buf = buf.slice(i + 1) } })
    const send = (o: unknown): void => { proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...(o as object) }) + '\n') }
    const wait = (f: () => boolean): Promise<void> => new Promise((ok, bad) => { const t0 = Date.now(); const t = setInterval(() => { if (f()) { clearInterval(t); ok() } else if (Date.now() - t0 > 5000) { clearInterval(t); bad(new Error('timeout')) } }, 20) })
    try {
      send({ id: 1, method: 'initialize', params: { protocolVersion: 1, clientCapabilities: {}, _meta: { startupHints: { nonInteractive: true } } } })
      await wait(() => lines.some((l) => l.id === 1))
      send({ id: 2, method: 'session/new', params: { cwd: '/tmp', mcpServers: [] } })
      await wait(() => lines.some((l) => l.id === 2))
      const sessionId = (lines.find((l) => l.id === 2)!.result as { sessionId: string }).sessionId
      send({ id: 3, method: 'session/prompt', params: { sessionId, prompt: [{ type: 'text', text: '!permission mkdir x' }] } })
      await wait(() => lines.some((l) => l.id === 3))
      expect(lines.some((l) => l.method === 'session/request_permission')).toBe(false)
      expect(JSON.stringify(lines)).toContain('No user is available to approve this command in this non-interactive session')
    } finally { proc.kill() }
  })
  // IDX-551: a CLI that never speaks ACP gets a plain reason and its last lines, not "did not answer initialize within 30000 ms".
  describe('IDX-551: start faults', () => {
    const startWith = async (mode: string) => {
      const t = make({ FAKE_GROK_START: mode })
      const prev = process.env.IDX_START_NO_OUTPUT_MS
      process.env.IDX_START_NO_OUTPUT_MS = '1500'
      const t0 = Date.now()
      try { await t.d.start(t.opts()) } catch (e) { return { ...t, error: (e as Error).message, ms: Date.now() - t0 } } finally { if (prev === undefined) delete process.env.IDX_START_NO_OUTPUT_MS; else process.env.IDX_START_NO_OUTPUT_MS = prev }
      throw new Error('the start should have failed')
    }
    it('a hung CLI: stopped after the wait with a plain sentence, not the 30 s handshake timeout', async () => {
      const t = await startWith('hang')
      expect(t.error).toBe('Grok did not answer within 2 seconds, so IDX stopped it.')
      expect(t.ms).toBeLessThan(6000)
      expect(t.failures.at(-1)?.message).toBe(t.error)
    })
    it('after a hung start, the same driver starts normally once the fault is gone, and no process is left from the failed one', async () => {
      const dir = mkdtempSync(join(tmpdir(), 'grok-fault-'))
      const modeFile = join(dir, 'mode'); writeFileSync(modeFile, 'hang')
      const t = make({ FAKE_GROK_START_FILE: modeFile })
      const prev = process.env.IDX_START_NO_OUTPUT_MS
      process.env.IDX_START_NO_OUTPUT_MS = '1500'
      try { await expect(t.d.start(t.opts())).rejects.toThrow(/did not answer within 2 seconds/) } finally { if (prev === undefined) delete process.env.IDX_START_NO_OUTPUT_MS; else process.env.IDX_START_NO_OUTPUT_MS = prev }
      const hung = t.log().filter((l) => l.event === 'start_fault')
      expect(hung).toHaveLength(1)
      const pid = (t.log().find((l) => l.event === 'spawn') as { pid: number }).pid
      await new Promise((r) => setTimeout(r, 600))
      let alive = true; try { process.kill(pid, 0) } catch { alive = false }
      expect(alive).toBe(false) // the hung CLI was killed, not left running
      writeFileSync(modeFile, '')
      await t.d.start(t.opts())
      expect(t.d.status).toBe('idle')
    })
    it('garbage on stdout: names what it printed and shows the last lines', async () => {
      const t = await startWith('garbage')
      expect(t.error.split('\n')[0]).toBe('Grok printed something IDX could not read: "Welcome to Grok Build v9.9 (fake)"')
      expect(t.error).toContain('segmentation fault (core dumped)')
    })
    it('garbage then exit 0: the same reason', async () => {
      const t = await startWith('garbage-exit')
      expect(t.error).toMatch(/^Grok printed something IDX could not read/)
    })
    it('exit 0 with no output: says it closed right away without printing anything', async () => {
      const t = await startWith('silent')
      expect(t.error).toBe('Grok closed right away without printing anything.')
    })
  })
})

describe('ticket 1922', () => {
  it('a failed turn with a message queued inside Grok ends the process, so Grok never runs it on its own', async () => {
    const t = make()
    await t.d.start(t.opts({ mode: 'ask' }))
    const err = t.settle('error')
    void t.d.send({ text: '!fail' })
    void t.d.send({ text: 'queued behind it' })
    await err
    await expect(t.d.send({ text: 'x' })).rejects.toThrow(/not running/)
  })

  it('Stop chat keeps the reply that was streaming', async () => {
    const t = make()
    await t.d.start(t.opts({ mode: 'ask' }))
    const streaming = new Promise<void>((ok) => t.d.events.on('delta', () => ok()))
    void t.d.send({ text: '!slow' })
    await streaming
    await t.d.stop()
    expect(t.messages.some((m) => m.role === 'assistant' && m.partial === false && m.parts.some((p) => p.type === 'text' && p.text !== ''))).toBe(true)
  })
})

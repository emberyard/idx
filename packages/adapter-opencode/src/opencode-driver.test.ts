import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { ACP_TURN, OPENCODE_CLI } from '@idx/protocol/config'
import type { DriverMessage, DriverPermission, IdxPermissionMode, SessionStatus } from '@idx/protocol/driver'
import type { AcpHarnessDriver } from '@idx/acp'
import { createOpenCodeDriver } from './opencode-driver.js'
import { OPENCODE_HARNESS, openCodeFailureText, parseOpenCodeVersion } from './opencode-config.js'
import { probeOpenCodeCatalog } from './opencode-probe.js'

// The fake speaks the bytes captured from the real opencode 2.2.5 (fixtures/README.txt).
const FAKE = fileURLToPath(new URL('../../../scripts/live/fake-opencode.mjs', import.meta.url))
const FIX = (n: string) => readFileSync(new URL(`./fixtures/${n}`, import.meta.url), 'utf8').trim().split('\n').filter((l) => !l.startsWith('#'))
const dirs: string[] = []
const drivers: AcpHarnessDriver[] = []
afterEach(async () => {
  for (const d of drivers.splice(0)) await d.stop().catch(() => undefined)
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function setup(env: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'idx-opencode-test-'))
  dirs.push(dir)
  const logFile = join(dir, 'log.jsonl')
  writeFileSync(logFile, '')
  const baseEnv = { ...process.env, FAKE_OPENCODE_LOG: logFile, ...env }
  const make = (extra: { cancelGraceMs?: number } = {}) => {
    const d = createOpenCodeDriver('s1', { opencodePath: () => FAKE, baseEnv, quietHintMs: 60_000, ...extra })
    drivers.push(d)
    const ev = { messages: [] as DriverMessage[], statuses: [] as Array<{ status: SessionStatus; detail?: string | undefined; stop?: { kind: string } | undefined }>, permissions: [] as DriverPermission[], failures: [] as Array<{ message: string; code?: string | undefined }> }
    d.events.on('message', (m) => ev.messages.push(m))
    d.events.on('status', (s) => ev.statuses.push(s))
    d.events.on('permission', (p) => ev.permissions.push(p))
    d.events.on('failure', (f) => ev.failures.push(f))
    return { d, ev }
  }
  const log = () => readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>)
  return { dir, make, log }
}
const start = (d: AcpHarnessDriver, mode: IdxPermissionMode = 'ask', model?: string) => d.start({ cwd: tmpdir(), mode, profileEnv: {}, ...(model ? { model } : {}) })
const until = async (what: string, f: () => boolean, ms = 8000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error(`timed out: ${what}`); await new Promise((r) => setTimeout(r, 15)) } }
const textOf = (ms: DriverMessage[]) => ms.filter((m) => m.role === 'assistant').flatMap((m) => m.parts).filter((p) => p.type === 'text').map((p) => (p as { text: string }).text).join('')

const rpc = (input: string) => spawnSync(FAKE, ['acp'], { input, encoding: 'utf8', timeout: 5000 }).stdout.trim().split('\n').map((l) => JSON.parse(l) as { id?: number; result?: Record<string, unknown>; error?: { code: number; message: string } })
const INIT = '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":1,"clientCapabilities":{}}}\n'

describe('fake vs real', () => {
  it('the fake answers initialize byte-for-byte like the real opencode 2.2.5 did', () => {
    const real = FIX('opencode-2.2.5-handshake.jsonl')[1]!.replace(/^< /, '')
    const out = spawnSync(FAKE, ['acp'], { input: INIT, encoding: 'utf8', timeout: 5000 }).stdout.trim().split('\n')
    expect(out[0]).toBe(real)
  })
  it('session/new answers the captured configOptions (model, mode)', () => {
    const real = JSON.parse(FIX('opencode-2.2.5-handshake.jsonl')[3]!.replace(/^< /, '')) as { result: { configOptions: unknown } }
    const got = rpc(`${INIT}{"jsonrpc":"2.0","id":2,"method":"session/new","params":{"cwd":"/tmp","mcpServers":[]}}\n`).find((l) => l.id === 2)!.result!.configOptions
    expect(got).toEqual(real.result.configOptions)
  })
  it('--version prints what the real one printed', () => {
    expect(spawnSync(FAKE, ['--version'], { encoding: 'utf8' }).stdout).toBe('opencode v2.2.5\n')
  })
  it('rejects wrong shapes the way the schema would', () => {
    expect(rpc('{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}\n')[0]!.error?.code).toBe(-32602)
    expect(rpc('{"jsonrpc":"2.0","id":1,"method":"session/new","params":{"cwd":"rel","mcpServers":[]}}\n')[0]!.error?.code).toBe(-32602)
    expect(rpc('{"jsonrpc":"2.0","id":1,"method":"session/new","params":{"cwd":"/tmp"}}\n')[0]!.error?.code).toBe(-32602)
    expect(rpc('{"jsonrpc":"2.0","id":1,"method":"session/authenticate","params":{}}\n')[0]!.error?.code).toBe(-32601)
  })
})

describe('OpenCode driver against the fake opencode', () => {
  it('starts, lists the full model list that arrives after session/new, streams a reply with usage', async () => {
    const s = setup()
    const { d, ev } = s.make()
    await start(d)
    expect(ev.statuses.at(-1)?.status).toBe('idle')
    await new Promise((r) => setTimeout(r, 400)) // the config_option_update follows session/new by ~150 ms
    const models = await d.supportedModels()
    expect(models.map((m) => m.value)).toContain('opencode/crouton-alpha-free') // only in the late list
    expect((await d.supportedModes()).sort()).toEqual(['build', 'plan'])
    expect((await d.supportedCommands()).map((c) => c.name)).toContain('compact')
    await d.send({ text: 'hello' })
    await until('done', () => d.status === 'done')
    expect(textOf(ev.messages)).toContain('Hello from fake OpenCode')
    const usage = ev.messages.flatMap((m) => m.parts).find((p) => p.type === 'usage') as { inputTokens: number; outputTokens: number } | undefined
    expect(usage).toMatchObject({ inputTokens: 7420, outputTokens: 42 })
  })

  it('starts OpenCode with the ask rules in every mode, Plan included (the mode can change later)', async () => {
    for (const mode of ['ask', 'plan'] as const) {
      const a = setup(); const x = a.make(); await start(x.d, mode); await x.d.send({ text: 'hi' }); await until('done', () => x.d.status === 'done')
      expect(a.log().find((l) => l.event === 'prompt')).toMatchObject({ permissionEnv: { bash: 'ask', edit: 'ask' } })
    }
  })

  it('a model pick is sent as set_config_option and refused when OpenCode lists no such model', async () => {
    const s = setup()
    const { d } = s.make()
    await start(d)
    await new Promise((r) => setTimeout(r, 400))
    await d.setModel('opencode/glm-5.3-flash-free')
    expect(s.log().some((l) => l.event === 'set_config_option' && l.configId === 'model' && l.value === 'opencode/glm-5.3-flash-free')).toBe(true)
    await expect(d.setModel('opencode/nope')).rejects.toThrow()
  })

  it('IDX-1269: a thinking effort is sent as set_config_option effort, on a running chat and at the start of the next one', async () => {
    const s = setup()
    const { d } = s.make()
    await start(d)
    await new Promise((r) => setTimeout(r, 400))
    await d.setChatOptions({ effort: 'high' })
    expect(s.log().filter((l) => l.event === 'set_config_option' && l.configId === 'effort').map((l) => l.value)).toEqual(['high'])
    // Default (null) leaves OpenCode's own level and sends nothing.
    await d.setChatOptions({ effort: null })
    expect(s.log().filter((l) => l.event === 'set_config_option' && l.configId === 'effort')).toHaveLength(1)
    const b = s.make()
    await b.d.start({ cwd: tmpdir(), mode: 'ask', profileEnv: {}, chatOptions: { effort: 'low' } })
    await until('effort at start', () => s.log().some((l) => l.event === 'set_config_option' && l.configId === 'effort' && l.value === 'low'))
    expect(OPENCODE_HARNESS.effort?.levels).toEqual(OPENCODE_CLI.effortLevels)
  }, 20_000)

  it('maps modes: Plan sets the plan agent, Bypass keeps build and the session layer answers', async () => {
    const s = setup()
    const { d, ev } = s.make()
    await start(d, 'plan')
    expect(s.log().filter((l) => l.event === 'set_config_option')).toEqual([expect.objectContaining({ configId: 'mode', value: 'plan' })])
    await d.setMode('bypass')
    expect(s.log().filter((l) => l.event === 'set_config_option').at(-1)).toMatchObject({ configId: 'mode', value: 'build' })
    const sent = d.send({ text: '!permission ls' })
    // Bypass is answered by the session layer (Bypass policy), so the driver surfaces the request instead of answering it itself.
    await until('request', () => ev.permissions.length === 1)
    d.answerPermission(ev.permissions[0]!.id, { decision: 'allow' })
    await sent
    await until('done', () => d.status === 'done')
    expect(s.log().find((l) => l.event === 'permission_answer')).toMatchObject({ optionId: 'once' })
    await d.setMode('dont-ask')
    expect(ev.statuses.some((x) => /no deny-unless-allowed/.test(x.detail ?? ''))).toBe(true)
  })

  it('Ask shows a card; deny sends reject and the reply says so; Always is kept by IDX and answered once', async () => {
    const s = setup()
    const { d, ev } = s.make()
    await start(d, 'ask')
    await d.send({ text: '!permission rm -rf x' })
    await until('card', () => ev.permissions.length === 1)
    expect(d.status).toBe('needs_you')
    expect(ev.permissions[0]).toMatchObject({ tool: 'Bash', allowAlways: true })
    d.answerPermission(ev.permissions[0]!.id, { decision: 'deny' })
    await until('done', () => d.status === 'done')
    expect(s.log().find((l) => l.event === 'permission_answer')).toMatchObject({ optionId: 'reject' })
    expect(textOf(ev.messages)).toContain('rejected')
    await d.send({ text: '!permission ls' })
    await until('card 2', () => ev.permissions.length === 2)
    d.answerPermission(ev.permissions[1]!.id, { decision: 'always' })
    await until('done 2', () => d.status === 'done')
    expect(s.log().filter((l) => l.event === 'permission_answer').at(-1)).toMatchObject({ optionId: 'once' })
  })

  it('Accept edits answers an edit itself, shows the file change, and still asks for a command', async () => {
    const s = setup()
    const { d, ev } = s.make()
    await start(d, 'accept-edits')
    await d.send({ text: `!edit ${join(s.dir, 'a.txt')}` })
    await until('done', () => d.status === 'done')
    expect(ev.permissions).toHaveLength(0)
    expect(s.log().find((l) => l.event === 'permission_answer')).toMatchObject({ optionId: 'once' }) // OpenCode's completed update carries no diff (only the request does): no files card
    await d.send({ text: '!permission ls' })
    await until('card', () => ev.permissions.length === 1)
    d.answerPermission(ev.permissions[0]!.id, { decision: 'allow' })
    await until('done 2', () => d.status === 'done')
  })

  it('Stop cancels a running turn and the chat answers again', async () => {
    const s = setup()
    const { d, ev } = s.make()
    await start(d)
    await d.send({ text: '!hold' })
    await until('working', () => d.status === 'working')
    await d.interrupt()
    await until('idle', () => d.status === 'idle')
    await d.send({ text: 'again' })
    await until('done', () => d.status === 'done')
    expect(textOf(ev.messages)).toContain('Hello from fake OpenCode')
  })

  it('an empty turn says so instead of looking like a reply', async () => {
    const s = setup()
    const { d, ev } = s.make()
    await start(d)
    await d.send({ text: '!empty' })
    await until('done', () => d.status === 'done')
    expect(ev.statuses.at(-1)?.detail).toBe(OPENCODE_CLI.emptyTurn)
  })

  it('resumes with session/load on the same id', async () => {
    const s = setup()
    const a = s.make()
    await start(a.d)
    const id = a.d.providerSessionId!
    expect(id).toMatch(/^ses_/)
    await a.d.stop()
    const b = s.make()
    await b.d.resume({ cwd: tmpdir(), mode: 'ask', profileEnv: {}, providerSessionId: id })
    expect(b.d.providerSessionId).toBe(id)
    expect(s.log().some((l) => l.event === 'session_load' && l.sessionId === id)).toBe(true)
  })

  it('free models still answer when the CLI has no provider key (no login attempted)', async () => {
    const s = setup({ FAKE_OPENCODE_STATE: 'no_key' })
    const { d, ev } = s.make()
    await start(d)
    await new Promise((r) => setTimeout(r, 400))
    await d.setModel('opencode/glm-5.3-flash-free') // a free model still works: no failure
    await d.send({ text: 'hi' })
    await until('done', () => d.status === 'done')
    expect(ev.failures).toHaveLength(0)
  })

  // IDX-1774: OpenCode takes one prompt per session; a second one while it is open is refused with "Session already has an active ACP prompt".
  const busyText = /active ACP prompt/
  it('IDX-1774: after a refusal, Retry gets an answer, not "already has an active ACP prompt"', async () => {
    const s = setup({ FAKE_OPENCODE_STICKY: '1' }) // worst case: the refused prompt keeps OpenCode's slot until a cancel
    const { d, ev } = s.make()
    await start(d)
    await d.send({ text: '!refuse' })
    await until('refused', () => d.status === 'error')
    expect(ev.statuses.at(-1)?.stop?.kind).toBe('refusal')
    await d.send({ text: 'again' })
    await until('done', () => d.status === 'done')
    expect(ev.failures.filter((f) => busyText.test(f.message))).toHaveLength(0)
    expect(textOf(ev.messages)).toContain('Hello from fake OpenCode')
    expect(s.log().filter((l) => l.event === 'busy')).toHaveLength(1) // OpenCode still held the slot: one cancel, one resend
    expect(s.log().filter((l) => l.event === 'prompt').map((l) => l.text)).toEqual(['!refuse', 'again'])
    expect(s.log().some((l) => l.event === 'cancel')).toBe(true)
  })

  it('IDX-1774: two sends at once (a double Retry) never put two prompts on OpenCode at the same time', async () => {
    const s = setup()
    const { d, ev } = s.make()
    await start(d)
    await d.send({ text: '!refuse 50' })
    await until('refused', () => d.status === 'error')
    await Promise.all([d.send({ text: '!slow 150' }), d.send({ text: 'second' })])
    await until('both answered', () => s.log().filter((l) => l.event === 'prompt').length === 3 && d.status === 'done')
    expect(s.log().filter((l) => l.event === 'busy')).toHaveLength(0)
    expect(ev.failures.filter((f) => busyText.test(f.message))).toHaveLength(0)
  })

  it('IDX-1774: a Stop that ended the turn before OpenCode answered: the next message waits for that answer instead of failing', async () => {
    const s = setup()
    const { d, ev } = s.make({ cancelGraceMs: 30 })
    await start(d)
    await d.send({ text: '!slow 400' }) // ignores the cancel, like a CLI still draining
    await until('working', () => d.status === 'working')
    await d.interrupt()
    await until('idle', () => d.status === 'idle')
    await d.send({ text: 'next' })
    await until('done', () => d.status === 'done' && s.log().filter((l) => l.event === 'prompt').length === 2)
    expect(s.log().filter((l) => l.event === 'busy')).toHaveLength(0)
    expect(ev.failures).toHaveLength(0)
  })

  it('IDX-1774: when OpenCode still says busy after one cancel and one resend, the chat says so in plain words', async () => {
    const s = setup({ FAKE_OPENCODE_BUSY: '1' }) // every prompt is refused as busy, a cancel changes nothing
    const { d, ev } = s.make()
    await start(d)
    await d.send({ text: 'hi' })
    await until('error', () => d.status === 'error')
    expect(s.log().filter((l) => l.event === 'busy')).toHaveLength(2) // the first try and exactly one resend
    expect(s.log().filter((l) => l.event === 'cancel')).toHaveLength(1)
    expect(ev.failures.at(-1)!.message).toBe(ACP_TURN.copy.stillBusy('OpenCode'))
  })

  // IDX-1811: opencode 2.5.1 advertises `_meta.steering.supported` and takes `_session/steering` into the running turn.
  it('IDX-1811: a message sent mid-turn is steered into the running turn, never a second prompt', async () => {
    const s = setup({ FAKE_OPENCODE_STEERING: '1' })
    const { d, ev } = s.make()
    await start(d)
    expect(d.midTurnInput).toBe(true)
    await d.send({ text: '!slow 300' })
    await until('working', () => d.status === 'working')
    const before = ev.messages.length
    const sent = await d.send({ text: 'also check the tests' })
    expect(sent.messageId).toBeTruthy()
    // its row is on screen at once
    expect(ev.messages.slice(before).some((m) => m.role === 'user' && m.parts.some((p) => p.type === 'text' && p.text === 'also check the tests'))).toBe(true)
    await until('done', () => d.status === 'done')
    expect(s.log().filter((l) => l.event === 'prompt')).toHaveLength(1)
    expect(s.log().filter((l) => l.event === 'busy')).toHaveLength(0)
    expect(s.log().filter((l) => l.event === 'steer').map((l) => l.text)).toEqual(['also check the tests'])
    expect(textOf(ev.messages)).toContain('Also read: also check the tests')
    expect(ev.failures).toHaveLength(0)
  })

  it('IDX-1811: when the CLI says no turn is running any more, the steered message goes as the next prompt (never lost, never twice)', async () => {
    const s = setup({ FAKE_OPENCODE_STEERING: '1', FAKE_OPENCODE_STEER_NORUN: '1' })
    const { d, ev } = s.make()
    await start(d)
    await d.send({ text: '!slow 200' })
    await until('working', () => d.status === 'working')
    await d.send({ text: 'late one' })
    await until('both prompts', () => s.log().filter((l) => l.event === 'prompt').length === 2 && d.status === 'done')
    expect(s.log().filter((l) => l.event === 'steer_no_turn')).toHaveLength(1)
    expect(s.log().filter((l) => l.event === 'prompt').map((l) => l.text)).toEqual(['!slow 200', 'late one'])
    expect(s.log().filter((l) => l.event === 'busy')).toHaveLength(0)
    expect(ev.failures).toHaveLength(0)
  })

  it('IDX-1811: a refused steering request falls back to the next prompt, sent once', async () => {
    const s = setup({ FAKE_OPENCODE_STEERING: '1', FAKE_OPENCODE_STEER_REFUSE: '1' })
    const { d, ev } = s.make()
    await start(d)
    await d.send({ text: '!slow 200' })
    await until('working', () => d.status === 'working')
    await d.send({ text: 'follow up' })
    await until('both prompts', () => s.log().filter((l) => l.event === 'prompt').length === 2 && d.status === 'done')
    expect(s.log().filter((l) => l.event === 'prompt').map((l) => l.text)).toEqual(['!slow 200', 'follow up'])
    expect(s.log().filter((l) => l.event === 'busy')).toHaveLength(0)
    expect(ev.failures).toHaveLength(0)
  })

  it('IDX-2065: a steered message taken back and sent as a redirect cuts the turn and runs once, with nothing returned', async () => {
    const s = setup({ FAKE_OPENCODE_STEERING: '1' })
    const { d, ev } = s.make()
    const returned: string[] = []
    d.events.on('messageReturned', (r) => returned.push(r.text))
    await start(d)
    await d.send({ text: '!slow 20000' })
    await until('working', () => d.status === 'working')
    const q = await d.send({ text: 'do this now' })
    await until('steered', () => s.log().some((l) => l.event === 'steer'))
    expect(d.reclaimQueued(q.messageId)).toBe(true)
    expect(d.reclaimQueued(q.messageId)).toBe(false)
    await d.send({ text: 'do this now', redirect: true })
    await until('done', () => d.status === 'done')
    expect(s.log().filter((l) => l.event === 'prompt').map((l) => l.text)).toEqual(['!slow 20000', 'do this now'])
    expect(returned).toEqual([])
    expect(ev.failures).toHaveLength(0)
  })

  it('ticket 1869: the answer to a steered message is a new row below it, not text added to the row above', async () => {
    const s = setup({ FAKE_OPENCODE_STEERING: '1' })
    const { d, ev } = s.make()
    // What the chat holds: rows by id, in the order each first showed (the host stores by time, then arrival).
    const order: string[] = []
    const rows = new Map<string, { role: string; text: string }>()
    const put = (id: string, role: string, text: string) => { if (!rows.has(id)) order.push(id); rows.set(id, { role, text }) }
    d.events.on('delta', (x) => { if (x.kind === 'text') put(x.messageId, 'assistant', (rows.get(x.messageId)?.text ?? '') + x.text) })
    d.events.on('message', (m) => put(m.id, m.role, m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('')))
    await start(d)
    await d.send({ text: '!slow 300' })
    await until('working', () => d.status === 'working')
    // The report is being written when the person's message goes in.
    d.events.once('delta', () => { void d.send({ text: 'do the tests pass?' }) })
    await until('done', () => d.status === 'done')
    const seen = order.map((id) => rows.get(id)!).filter((r) => r.role !== 'system' && r.text !== '')
    const at = seen.findIndex((r) => r.text === 'do the tests pass?')
    expect(seen.slice(at + 1).some((r) => r.role === 'assistant')).toBe(true)
    expect(ev.failures).toHaveLength(0)
  })

  it.each([
    ['no turn running', { FAKE_OPENCODE_STEER_NORUN: '1' }],
    ['refused', { FAKE_OPENCODE_STEER_REFUSE: '1' }],
  ])('ticket 1869: a steered message the CLI did not take (%s) comes back after Stop and starts no new turn', async (_n, env) => {
    const s = setup({ FAKE_OPENCODE_STEERING: '1', ...env })
    const { d } = s.make()
    const back: Array<{ id: string; text: string }> = []
    d.events.on('messageReturned', (m) => back.push(m))
    await start(d)
    await d.send({ text: '!hold' })
    await until('working', () => d.status === 'working')
    const sent = await d.send({ text: 'never mind' })
    await new Promise((r) => setTimeout(r, 200))
    await d.interrupt()
    await until('returned', () => back.length === 1)
    await new Promise((r) => setTimeout(r, 200))
    expect(back[0]).toMatchObject({ id: sent.messageId, text: 'never mind' })
    expect(s.log().filter((l) => l.event === 'prompt').map((l) => l.text)).toEqual(['!hold'])
  })

  it('ticket 1869: an outcome IDX does not know counts as taken: nothing is handed back or sent again', async () => {
    const s = setup({ FAKE_OPENCODE_STEERING: '1', FAKE_OPENCODE_STEER_UNKNOWN: '1' })
    const { d } = s.make()
    const back: unknown[] = []
    d.events.on('messageReturned', (m) => back.push(m))
    await start(d)
    await d.send({ text: '!hold' })
    await until('working', () => d.status === 'working')
    await d.send({ text: 'maybe read' })
    await until('answered', () => s.log().some((l) => l.event === 'steer_unknown'))
    await new Promise((r) => setTimeout(r, 100))
    await d.interrupt()
    await new Promise((r) => setTimeout(r, 300))
    expect(back).toEqual([])
    expect(s.log().filter((l) => l.event === 'prompt').map((l) => l.text)).toEqual(['!hold'])
  })

  it('ticket 1869: a redirect is not a Stop: what waited for the next turn still goes', async () => {
    const s = setup({ FAKE_OPENCODE_STEERING: '1', FAKE_OPENCODE_STEER_NORUN: '1' })
    const { d } = s.make()
    await start(d)
    await d.send({ text: '!hold' })
    await until('working', () => d.status === 'working')
    await d.send({ text: 'and this' })
    await new Promise((r) => setTimeout(r, 200))
    await d.interrupt({ redirect: true })
    await until('sent next', () => s.log().filter((l) => l.event === 'prompt').length === 2)
    expect(s.log().filter((l) => l.event === 'prompt').map((l) => l.text)).toEqual(['!hold', 'and this'])
  })

  it('IDX-1811: a CLI without the steering flag (2.2.5) keeps midTurnInput false, so the host holds the message', async () => {
    const s = setup()
    const { d } = s.make()
    await start(d)
    expect(d.midTurnInput).toBe(false)
  })

  it('IDX-1856: a real 2.6.6 turn shows live: the thinking streams first, the command step shows while it runs, with its command', async () => {
    const REPLAY = fileURLToPath(new URL('./fixtures/opencode-2.6.6-live-turn.jsonl', import.meta.url))
    const s = setup({ FAKE_OPENCODE_REPLAY: REPLAY, FAKE_OPENCODE_REPLAY_SCALE: '0.2' })
    const { d, ev } = s.make()
    const t0 = { v: 0 }
    const seen: Array<{ at: number; what: string }> = []
    const mark = (what: string) => seen.push({ at: Date.now() - t0.v, what })
    d.events.on('delta', (x) => mark(`delta:${x.kind}`))
    d.events.on('message', (m) => { for (const p of m.parts) if (p.type === 'tool_use') mark(`tool_use:${String((p.input as { command?: unknown }).command ?? '')}`); else if (p.type === 'tool_result') mark('tool_result') })
    await start(d, 'bypass')
    t0.v = Date.now()
    await d.send({ text: '!replay' })
    await until('done', () => d.status === 'done')
    const first = (w: string) => seen.find((x) => x.what.startsWith(w))
    // Thinking arrives as it streams, long before the command ends (the capture ran the command for 5 s; scaled to 1 s here).
    expect(first('delta:thinking')).toBeDefined()
    expect(first('tool_use:')).toBeDefined()
    expect(first('tool_use:sleep 5; echo hi')).toBeDefined() // the real command is on the step once OpenCode has it
    expect(first('tool_result')!.at - first('tool_use:sleep')!.at).toBeGreaterThan(500)
    expect(first('delta:thinking')!.at).toBeLessThan(first('tool_use:')!.at)
    // The step never stays "waiting": the quiet hint did not fire during a turn that kept reporting.
    expect(ev.statuses.some((st) => st.detail !== undefined && /not reported/.test(st.detail))).toBe(false)
  })

  it('a crash mid-turn ends in an error with the update hint', async () => {
    const s = setup()
    const { d, ev } = s.make()
    await start(d)
    await d.send({ text: '!crash' })
    await until('error', () => d.status === 'error')
    expect(ev.failures.at(-1)!.message).toContain('OpenCode closed in the middle of the work')
  })
})

describe('probe', () => {
  it('lists the full model list (waits for the late update) and modes with no prompt', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-opencode-probe-'))
    dirs.push(dir)
    const logFile = join(dir, 'log.jsonl')
    writeFileSync(logFile, '')
    const r = await probeOpenCodeCatalog({ opencodePath: () => FAKE, cwd: dir, baseEnv: { ...process.env, FAKE_OPENCODE_LOG: logFile } })
    expect(r.models.map((m) => m.value)).toContain('opencode/crouton-alpha-free')
    expect(r.modes).toEqual(['build', 'plan'])
    const log = readFileSync(logFile, 'utf8')
    expect(log).toContain('session_new')
    expect(log).not.toContain('"prompt"')
  })
})

describe('opencode-config', () => {
  it('reads the version line', () => {
    expect(parseOpenCodeVersion('opencode v2.2.5\n')).toBe('2.2.5')
    expect(parseOpenCodeVersion('opencode: command not found')).toBeUndefined()
  })
  it('classifies errors', () => {
    expect(openCodeFailureText('No API key found for provider anthropic', 'opencode').cause).toBe('not_signed_in')
    expect(openCodeFailureText('429 too many requests', 'opencode').cause).toBe('server_error')
    // IDX-1269: the real no-balance error of a paid provider (captured 21 Nov 2026) names the balance.
    expect(openCodeFailureText('Internal error: Payment Required: Insufficient USD or Diem balance to complete request.', 'opencode').cause).toBe('billing_error')
    expect(openCodeFailureText('getaddrinfo ENOTFOUND opencode.ai', 'opencode').cause).toBe('network')
    expect(openCodeFailureText('boom', 'opencode').cause).toBeUndefined()
    expect(openCodeFailureText('boom', 'opencode')).toEqual({ text: 'OpenCode could not finish. It says: boom', cause: undefined })
  })
  it('reads usage from the captured prompt result and usage_update', () => {
    const res = JSON.parse(FIX('opencode-2.2.5-prompt-and-permission.jsonl').find((l) => l.includes('"stopReason":"end_turn"'))!.replace(/^< /, '')) as { result: Record<string, unknown> }
    expect(OPENCODE_HARNESS.usage!.fromPrompt!(res.result as never)).toMatchObject({ inputTokens: 7420, outputTokens: 42, cacheReadTokens: 3456 })
    const upd = JSON.parse(FIX('opencode-2.2.5-prompt-and-permission.jsonl').find((l) => l.includes('"usage_update"'))!.replace(/^< /, '')) as { params: { update: Record<string, unknown> } }
    expect(OPENCODE_HARNESS.usage!.fromUpdate!(upd.params.update as never)).toEqual({ contextTokens: 5478, contextWindow: 200000 })
    expect(OPENCODE_HARNESS.usage!.fromUpdate!({ sessionUpdate: 'usage_update', used: 10 } as never)).toEqual({ contextTokens: 10 })
  })
})

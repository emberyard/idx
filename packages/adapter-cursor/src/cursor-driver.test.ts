import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { CURSOR_CLI } from '@idx/protocol/config'
import type { DriverMessage, DriverPermission, IdxPermissionMode, SessionStatus } from '@idx/protocol/driver'
import { CursorAcpDriver } from './cursor-driver.js'

// The fake speaks the format captured from the real cursor-agent 2026.01.23 (see the header of the script).
const FAKE = fileURLToPath(new URL('../../../scripts/live/fake-cursor-acp.mjs', import.meta.url))
const dirs: string[] = []
const drivers: CursorAcpDriver[] = []
afterEach(async () => {
  for (const d of drivers.splice(0)) await d.stop().catch(() => undefined)
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function setup(env: Record<string, string> = {}, id = 's1') {
  const dir = mkdtempSync(join(tmpdir(), 'idx-cursor-test-'))
  dirs.push(dir)
  const logFile = join(dir, 'log.jsonl')
  writeFileSync(logFile, '')
  const baseEnv = { ...process.env, FAKE_CURSOR_HOME: join(dir, 'home'), FAKE_CURSOR_LOG: logFile, ...env }
  const make = (sid = id, extra: { cancelGraceMs?: number } = {}) => {
    const d = new CursorAcpDriver(sid, { cursorPath: () => FAKE, baseEnv, quietHintMs: 60_000, ...extra })
    drivers.push(d)
    const ev = { messages: [] as DriverMessage[], statuses: [] as Array<{ status: SessionStatus; detail?: string | undefined }>, permissions: [] as DriverPermission[], failures: [] as Array<{ message: string; code?: string | undefined }>, inits: [] as Array<{ model: string; providerSessionId: string }>, willChange: [] as string[] }
    d.events.on('message', (m) => ev.messages.push(m))
    d.events.on('status', (s) => ev.statuses.push(s))
    d.events.on('permission', (p) => ev.permissions.push(p))
    d.events.on('failure', (f) => ev.failures.push(f))
    d.events.on('init', (i) => ev.inits.push(i))
    d.events.on('fileWillChange', (f) => ev.willChange.push(f.path))
    return { d, ev }
  }
  const log = () => readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>)
  return { dir, make, log }
}
const start = (d: CursorAcpDriver, mode: IdxPermissionMode = 'ask', model?: string) => d.start({ cwd: tmpdir(), mode, profileEnv: {}, ...(model ? { model } : {}) })
const until = async (what: string, f: () => boolean, ms = 8000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error(`timed out: ${what}`); await new Promise((r) => setTimeout(r, 15)) } }
const textOf = (ms: DriverMessage[]) => ms.filter((m) => m.role === 'assistant').flatMap((m) => m.parts).filter((p) => p.type === 'text').map((p) => (p as { text: string }).text).join('')

describe('fake vs real', () => {
  it('the fake answers initialize byte-for-byte like the real cursor-agent did (fixture captured live)', () => {
    const real = readFileSync(new URL('./fixtures/cursor-2026.01.23-signed-out-acp.jsonl', import.meta.url), 'utf8').trim().split('\n')
    const out = spawnSync(FAKE, ['acp'], { input: '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}\n', encoding: 'utf8', timeout: 5000 }).stdout.trim().split('\n')
    expect(out[0]).toBe(real[0])
  })
  it('signed out, the fake answers session/new with the real error line', () => {
    const real = readFileSync(new URL('./fixtures/cursor-2026.01.23-signed-out-acp.jsonl', import.meta.url), 'utf8').trim().split('\n')
    const out = spawnSync(FAKE, ['acp'], { input: '{"jsonrpc":"2.0","id":2,"method":"session/new","params":{}}\n', encoding: 'utf8', timeout: 5000, env: { ...process.env, FAKE_CURSOR_STATE: 'signed_out' } }).stdout.trim().split('\n')
    expect(out[0]).toBe(real[1])
  })
})

describe('CursorAcpDriver against the fake cursor-agent', () => {
  it('starts, never leaves a billed model running, streams a reply with a tool step, ends done', async () => {
    const s = setup() // the fake account starts on `default`, Cursor's router (may pick a billed model)
    const { d, ev } = s.make()
    await start(d)
    expect(ev.inits[0]!.model).toBe('composer-2.5') // switched to the included model, said so
    expect(ev.statuses.some((x) => /included in your plan/.test(x.detail ?? ''))).toBe(true)
    expect(s.log().some((l) => l.event === 'set_mode' && l.modeId === 'composer-2.5')).toBe(true)
    expect(ev.inits[0]!.providerSessionId).toMatch(/^[0-9a-f-]{36}$/)
    await d.send({ text: 'hello' })
    await until('done', () => d.status === 'done')
    expect(textOf(ev.messages)).toContain('Hello from fake Cursor (composer-2.5')
    const toolUse = ev.messages.flatMap((m) => m.parts).find((p) => p.type === 'tool_use') as { name: string } | undefined
    expect(toolUse?.name).toBe('Read')
    expect(ev.messages.some((m) => m.role === 'tool')).toBe(true)
    expect(ev.messages.some((m) => m.parts.some((p) => p.type === 'worked'))).toBe(true)
    expect(ev.statuses.map((x) => x.status)).toEqual(expect.arrayContaining(['working', 'done']))
    const models = await d.supportedModels()
    expect(models.find((m) => m.value === 'composer-2.5')!.description).toContain(CURSOR_CLI.copy.includedBadge)
    expect(models.find((m) => m.value === 'gpt-5.2')!.description).toContain(CURSOR_CLI.copy.meteredBadge)
  })

  it('IDX-1626: messages sent together are one prompt with each message bounded and its own pictures inside it, and two thread rows', async () => {
    const s = setup()
    const { d, ev } = s.make()
    await start(d)
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')
    const [a1, b1, b2] = ['a1.png', 'b1.png', 'b2.png'].map((n) => { const p = join(s.dir, n); writeFileSync(p, png); return p })
    await d.send({ text: 'text A', bundle: [{ text: 'text A', imagePaths: [a1!] }, { text: 'text B', imagePaths: [b1!, b2!] }] })
    await until('done', () => d.status === 'done')
    const users = ev.messages.filter((m) => m.role === 'user')
    expect(users.map((m) => (m.parts[0] as { text: string }).text)).toEqual(['text A', 'text B'])
    expect(users.map((m) => m.parts.filter((p) => p.type === 'image').length)).toEqual([1, 2])
    const prompts = s.log().filter((l) => l.event === 'prompt')
    expect(prompts).toHaveLength(1)
    const blocks = prompts[0]!.blocks as Array<{ type: string; text?: string }>
    const shape = blocks.map((b) => (b.type === 'text' ? (/Message 1 of 2/.test(b.text!) ? 'm1' : /Message 2 of 2/.test(b.text!) ? 'm2' : 'text') : b.type))
    expect(shape).toEqual(['m1', 'image', 'm2', 'image', 'image'])
  })

  it('picking "Included model" (the router value) again lands on an included model, never on the router', async () => {
    const s = setup()
    const { d } = s.make()
    await start(d, 'ask', 'claude-sonnet-5-thinking-high')
    await d.setModel('default')
    await d.send({ text: 'hi' })
    await until('done', () => d.status === 'done')
    expect(s.log().filter((l) => l.event === 'prompt').at(-1)).toMatchObject({ model: 'composer-2.5' })
    expect((await d.supportedModels()).some((m) => m.value === 'default')).toBe(false)
  })

  it('refuses to send when the account lists no included model (never bills silently)', async () => {
    const s = setup({ FAKE_CURSOR_NO_INCLUDED: '1' })
    const { d, ev } = s.make()
    await start(d)
    expect(ev.statuses.some((x) => (x.detail ?? '').includes(CURSOR_CLI.copy.noIncludedModel))).toBe(true)
    await expect(d.send({ text: 'hi' })).rejects.toThrow(/no included model/i)
    expect(s.log().filter((l) => l.event === 'prompt')).toHaveLength(0)
  })

  it('a model the user picks on purpose is applied, with the billing warning', async () => {
    const s = setup()
    const { d, ev } = s.make()
    await start(d)
    await d.setModel('claude-sonnet-5-thinking-high')
    expect(ev.statuses.some((x) => x.detail === CURSOR_CLI.copy.meteredWarning)).toBe(true)
    await d.send({ text: 'hi' })
    await until('done', () => d.status === 'done')
    expect(textOf(ev.messages)).toContain('claude-sonnet-5-thinking-high')
    await expect(d.setModel('nope')).rejects.toThrow(/did not accept/)
  })

  it('Ask: a permission card; allow runs the tool; the answer is allow-once', async () => {
    const s = setup()
    const { d, ev } = s.make()
    await start(d)
    await d.send({ text: '!permission rm -rf build' })
    await until('needs_you', () => ev.permissions.length === 1)
    expect(d.status).toBe('needs_you')
    expect(ev.permissions[0]).toMatchObject({ tool: 'Bash', allowAlways: true })
    expect(ev.permissions[0]!.input).toMatchObject({ command: 'rm -rf build' })
    d.answerPermission(ev.permissions[0]!.id, { decision: 'allow' })
    await until('done', () => d.status === 'done')
    expect(s.log().find((l) => l.event === 'permission_answer')).toMatchObject({ outcome: { outcome: 'selected', optionId: 'allow-once' } })
  })

  it('deny answers reject-once and the turn still ends', async () => {
    const s = setup()
    const { d, ev } = s.make()
    await start(d)
    await d.send({ text: '!permission ls' })
    await until('card', () => ev.permissions.length === 1)
    d.answerPermission(ev.permissions[0]!.id, { decision: 'deny' })
    await until('done', () => d.status === 'done')
    expect(s.log().find((l) => l.event === 'permission_answer')).toMatchObject({ outcome: { optionId: 'reject-once' } })
  })

  it('"Always" is remembered by IDX for the chat and still answered allow-once', async () => {
    const s = setup()
    const { d, ev } = s.make()
    await start(d)
    await d.send({ text: '!permission ls' })
    await until('card', () => ev.permissions.length === 1)
    d.answerPermission(ev.permissions[0]!.id, { decision: 'always' })
    await until('done', () => d.status === 'done')
    await d.send({ text: '!permission ls' })
    await until('second done', () => s.log().filter((l) => l.event === 'permission_answer').length === 2)
    expect(ev.permissions).toHaveLength(1) // no second card
    expect(s.log().filter((l) => l.event === 'permission_answer').every((l) => (l.outcome as { optionId: string }).optionId === 'allow-once')).toBe(true)
  })

  it('IDX-1417: Accept edits shows a card for an edit outside the chat folder or to a Git hook; nothing is answered until the person does', async () => {
    for (const target of ['/etc/idx-1417.txt', `${tmpdir()}/.git/hooks/pre-commit`]) {
      const e = setup()
      const ed = e.make()
      await start(ed.d, 'accept-edits')
      await ed.d.send({ text: `!edit ${target}` })
      await until('card', () => ed.ev.permissions.length === 1)
      ed.d.answerPermission(ed.ev.permissions[0]!.id, { decision: 'deny' })
      await until('done', () => ed.d.status === 'done')
    }
  })

  it('IDX-1411: Always on one command does not allow a different command that shares its title', async () => {
    const s = setup()
    const { d, ev } = s.make()
    await start(d)
    await d.send({ text: '!titledperm Terminal :: echo a' })
    await until('first card', () => ev.permissions.length === 1)
    expect(ev.permissions[0]!.input).toMatchObject({ command: 'echo a' })
    d.answerPermission(ev.permissions[0]!.id, { decision: 'always' })
    await until('done', () => d.status === 'done')
    await d.send({ text: '!titledperm Terminal :: echo a' })
    await until('same command answered by memory', () => s.log().filter((l) => l.event === 'permission_answer').length === 2)
    expect(ev.permissions).toHaveLength(1)
    await until('idle', () => d.status === 'done')
    await d.send({ text: '!titledperm Terminal :: echo b' })
    await until('second command asks or is answered', () => ev.permissions.length === 2 || s.log().filter((l) => l.event === 'permission_answer').length === 3)
    expect(ev.permissions).toHaveLength(2) // before the fix the memory (keyed on the title) answered it silently
    expect(ev.permissions[1]!.input).toMatchObject({ command: 'echo b' })
    d.answerPermission(ev.permissions[1]!.id, { decision: 'deny' })
    await until('done again', () => d.status === 'done')
  })

  it('IDX-1411: an earlier Always on `git push` does not skip the chat\'s ship hold; without the hold it still auto-allows', async () => {
    const s = setup()
    const { d, ev } = s.make()
    await start(d)
    await d.send({ text: '!permission git push origin HEAD' })
    await until('card', () => ev.permissions.length === 1)
    d.answerPermission(ev.permissions[0]!.id, { decision: 'always' })
    await until('done', () => d.status === 'done')
    await d.send({ text: '!permission git push origin HEAD' })
    await until('answered by memory', () => s.log().filter((l) => l.event === 'permission_answer').length === 2)
    expect(ev.permissions).toHaveLength(1)
    await until('idle', () => d.status === 'done')
    d.setShipHold((_tool, input) => ((input as { command?: string }).command?.startsWith('git push') ? 'held' : null))
    await d.send({ text: '!permission git push origin HEAD' })
    await until('held push reaches the host', () => ev.permissions.length === 2)
    d.answerPermission(ev.permissions[1]!.id, { decision: 'deny' })
    await until('done again', () => d.status === 'done')
    expect(s.log().filter((l) => l.event === 'permission_answer')).toHaveLength(3)
  })

  it('IDX-739: Bypass hands every request to the host (which allows all but the held list; no --force); Accept edits only edits', async () => {
    const b = setup()
    const bd = b.make()
    await start(bd.d, 'bypass')
    await bd.d.send({ text: '!permission ls' })
    await until('request', () => bd.ev.permissions.length === 1)
    bd.d.answerPermission(bd.ev.permissions[0]!.id, { decision: 'allow' })
    await until('done', () => bd.d.status === 'done')
    expect(b.log().find((l) => l.event === 'start')).toMatchObject({ force: false, mode: 'agent' })

    const e = setup()
    const ed = e.make()
    await start(ed.d, 'accept-edits')
    await ed.d.send({ text: `!edit ${tmpdir()}/x.txt` })
    await until('done edit', () => ed.d.status === 'done')
    expect(ed.ev.permissions).toHaveLength(0)
    expect(ed.ev.willChange).toContain(`${tmpdir()}/x.txt`) // so the host snapshots the file before Cursor writes it
    const rel = setup()
    const rd = rel.make()
    await rd.d.start({ cwd: rel.dir, mode: 'accept-edits', profileEnv: {} })
    await rd.d.send({ text: '!edit src/a.ts' })
    await until('relative edit', () => rd.d.status === 'done')
    expect(rd.ev.willChange).toContain(`${rel.dir}/src/a.ts`)

    const late = setup()
    const ld = late.make()
    await start(ld.d, 'accept-edits')
    await ld.d.send({ text: `!lateedit ${tmpdir()}/late.ts` })
    await until('late edit', () => ld.d.status === 'done')
    expect(ld.ev.willChange).toContain(`${tmpdir()}/late.ts`)
    const changed = rd.ev.messages.flatMap((m) => m.parts).find((p) => p.type === 'files_changed') as { files: Array<{ path: string }> }
    expect(changed.files.map((f) => f.path)).toContain(`${rel.dir}/src/a.ts`)
    await ed.d.send({ text: '!permission ls' })
    await until('card', () => ed.ev.permissions.length === 1)
    ed.d.answerPermission(ed.ev.permissions[0]!.id, { decision: 'deny' })
    await until('done again', () => ed.d.status === 'done')
  })

  it('Stop ends the turn when Cursor ignores session/cancel', async () => {
    const s = setup({ FAKE_CURSOR_IGNORE_CANCEL: '1' })
    const { d } = s.make('s-cancel', { cancelGraceMs: 80 })
    await start(d)
    await d.send({ text: '!hold' })
    await until('working', () => d.status === 'working')
    await d.interrupt()
    await until('idle after ignored cancel', () => d.status === 'idle', 3000)
    expect(s.log().some((l) => l.event === 'cancel_ignored')).toBe(true)
  })

  it('IDX-562: switching Ask to Bypass on a running chat applies to the next request, with no restart and no --force', async () => {
    const s = setup()
    const { d, ev } = s.make()
    await start(d, 'ask')
    await d.send({ text: '!permission ls' })
    await until('card', () => ev.permissions.length === 1)
    d.answerPermission(ev.permissions[0]!.id, { decision: 'allow' })
    await until('done', () => d.status === 'done')
    await d.setMode('bypass')
    await d.send({ text: '!permission ls' })
    await until('second request', () => ev.permissions.length === 2) // IDX-739: the host answers it (Bypass held list)
    d.answerPermission(ev.permissions[1]!.id, { decision: 'allow' })
    await until('done again', () => d.status === 'done' && s.log().filter((l) => l.event === 'permission_answer').length === 2)
    expect(s.log().filter((l) => l.event === 'start')).toHaveLength(1)
  })

  it('IDX-711: Auto starts the CLI with --auto-review (Smart Auto); switching it on a running chat says it applies on the next start', async () => {
    const s = setup()
    const { d, ev } = s.make()
    await start(d, 'auto')
    expect(s.log().find((l) => l.event === 'start')).toMatchObject({ autoReview: true, force: false })
    await d.setMode('ask')
    expect(ev.statuses.some((x) => x.detail === CURSOR_CLI.copy.autoNeedsRestart)).toBe(true)
  })

  it('Plan starts the CLI with --mode plan; switching it on a running chat says it applies to a new chat', async () => {
    const s = setup()
    const { d, ev } = s.make()
    await start(d, 'plan')
    expect(s.log().find((l) => l.event === 'start')).toMatchObject({ mode: 'plan' })
    await d.setMode('ask')
    expect(ev.statuses.some((x) => x.detail === CURSOR_CLI.copy.modeNeedsNewChat)).toBe(true)
  })

  it('Stop cancels the running turn and goes idle', async () => {
    const s = setup()
    const { d } = s.make()
    await start(d)
    await d.send({ text: '!hold' })
    await until('working', () => d.status === 'working')
    await d.interrupt()
    await until('idle', () => d.status === 'idle')
  })

  it('resume: --resume <chat id>, the same provider id, the earlier turns reach the CLI', async () => {
    const s = setup()
    const a = s.make('a')
    await start(a.d)
    await a.d.send({ text: 'first' })
    await until('done', () => a.d.status === 'done')
    const chatId = a.d.providerSessionId!
    await a.d.stop()
    const b = s.make('b')
    await b.d.resume({ cwd: tmpdir(), mode: 'ask', profileEnv: {}, providerSessionId: chatId })
    expect(b.d.providerSessionId).toBe(chatId)
    expect(s.log().filter((l) => l.event === 'start').at(-1)).toMatchObject({ resumeId: chatId, earlierTurns: 1 })
    await b.d.send({ text: 'second' })
    await until('done', () => b.d.status === 'done')
    expect(textOf(b.ev.messages)).toContain('resumed after 1 earlier turn')
    await expect(b.d.resume({ cwd: tmpdir(), mode: 'ask', profileEnv: {}, providerSessionId: 'not-a-uuid' })).rejects.toThrow(/Not a Cursor chat id/)
    await expect(b.d.resume({ cwd: tmpdir(), mode: 'ask', profileEnv: {}, providerSessionId: chatId, fork: true })).rejects.toThrow(/cannot be forked/)
  })

  it('not signed in: the plain hint naming the binary, status error, no login attempted', async () => {
    const s = setup({ FAKE_CURSOR_STATE: 'signed_out' })
    const { d, ev } = s.make()
    await expect(start(d)).rejects.toThrow(CURSOR_CLI.signInHint('fake-cursor-acp.mjs'))
    expect(ev.failures[0]).toMatchObject({ code: 'not_signed_in' })
    expect(d.status).toBe('error')
    expect(s.log().some((l) => l.event === 'authenticate')).toBe(false)
  })

  it('a blocked-account reply (sent as plain text) becomes an error with the reason', async () => {
    const s = setup()
    const { d, ev } = s.make()
    await start(d)
    await d.send({ text: '!blocked' })
    await until('error', () => d.status === 'error')
    expect(ev.failures.at(-1)!.message).toContain('signed in')
  })

  it('the CLI dying mid-turn is reported once, not hung', async () => {
    const s = setup()
    const { d, ev } = s.make()
    await start(d)
    await d.send({ text: '!crash' })
    await until('error', () => d.status === 'error')
    expect(ev.failures).toHaveLength(1)
    expect(ev.failures[0]!.message).toMatch(/stopped unexpectedly \(exit 3\)/)
  })

  it('an unexplained exit adds the installed version and the manual update command, and never updates anything', async () => {
    const s = setup()
    const dr = new CursorAcpDriver('v', { cursorPath: () => FAKE, baseEnv: { ...process.env, FAKE_CURSOR_HOME: join(s.dir, 'home'), FAKE_CURSOR_LOG: join(s.dir, 'log.jsonl') }, cursorVersion: () => '2026.01.23-916f423' })
    drivers.push(dr)
    const failures: string[] = []
    dr.events.on('failure', (f) => failures.push(f.message))
    await start(dr)
    await dr.send({ text: '!crash' })
    await until('failure', () => failures.length === 1)
    expect(failures[0]).toContain('Cursor CLI 2026.01.23-916f423. If this keeps failing, update it yourself in a terminal: `cursor-agent update`.')
  })

  it('a missing binary is a clear start failure, no hang', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-cursor-test-'))
    dirs.push(dir)
    const d = new CursorAcpDriver('x', { cursorPath: () => join(dir, 'no-such-cursor-agent'), baseEnv: process.env, handshakeTimeoutMs: 3000 })
    drivers.push(d)
    await expect(start(d)).rejects.toThrow()
    expect(d.status).toBe('error')
  })
})

// IDX-515: cursor-agent 2026.10.22 (session/new captured 24 Oct 2026). The fake speaks that shape with FAKE_CURSOR_SHAPE=new.
describe('CursorAcpDriver on the 2026.10.22 shape (real session/new capture)', () => {
  const NEW = { FAKE_CURSOR_SHAPE: 'new' }
  const COMPOSER = 'composer-2.5[fast=true]'
  const GPT = 'gpt-5.5[context=272k,reasoning=medium,fast=false]'
  const switches = (log: Array<Record<string, unknown>>) => log.filter((l) => ['set_mode', 'set_config_option', 'set_model', 'set_mode_rejected', 'switch_unsupported'].includes(String(l.event)))

  it('starts on the included model Cursor already runs: no switch call at all, models read from models.availableModels', async () => {
    const s = setup(NEW)
    const { d, ev } = s.make()
    await start(d)
    expect(ev.inits[0]!.model).toBe(COMPOSER)
    expect(switches(s.log())).toEqual([])
    expect(await d.supportedModes()).toEqual(['agent', 'plan', 'ask'])
    const models = await d.supportedModels()
    expect(models).toHaveLength(45)
    expect(models.find((m) => m.value === COMPOSER)!.description).toContain(CURSOR_CLI.copy.includedBadge)
    expect(models.find((m) => m.value === GPT)!.description).toContain(CURSOR_CLI.copy.meteredBadge)
    await d.send({ text: 'hello' })
    await until('done', () => d.status === 'done')
    expect(textOf(ev.messages)).toContain(`fake Cursor (${COMPOSER}`)
  })

  it('a billed model left running is switched to an included one with session/set_config_option and the FULL id, never session/set_mode', async () => {
    const s = setup({ ...NEW, FAKE_CURSOR_DEFAULT_MODEL: GPT })
    const { d, ev } = s.make()
    await start(d)
    expect(ev.inits[0]!.model).toBe(COMPOSER)
    expect(switches(s.log())).toEqual([expect.objectContaining({ event: 'set_config_option', value: COMPOSER })])
    expect(ev.statuses.some((x) => /included in your plan/.test(x.detail ?? ''))).toBe(true)
  })

  it('the router row `default[]` never stays selected: IDX moves to an included model', async () => {
    const s = setup({ ...NEW, FAKE_CURSOR_DEFAULT_MODEL: 'default[]' })
    const { d } = s.make()
    await start(d, 'ask', 'default[]')
    expect(switches(s.log()).map((l) => l.value)).toEqual([COMPOSER])
  })

  it('a billed pick is applied on purpose with the billing warning; the second documented call is the fallback', async () => {
    for (const [way, event] of [['config', 'set_config_option'], ['model', 'set_model']] as const) {
      const s = setup({ ...NEW, FAKE_CURSOR_SWITCH: way })
      const { d, ev } = s.make()
      await start(d)
      await d.setModel(GPT)
      expect(switches(s.log()).at(-1)).toMatchObject({ event, value: GPT })
      expect(ev.statuses.some((x) => x.detail === CURSOR_CLI.copy.meteredWarning)).toBe(true)
      await d.send({ text: 'hi' })
      await until('done', () => d.status === 'done')
      expect(textOf(ev.messages)).toContain(GPT)
      if (way === 'model') expect(s.log().some((l) => l.event === 'switch_unsupported' && l.method === 'session/set_config_option')).toBe(true)
    }
  })

  it('when neither call switches the model, the pick is refused out loud and the running model is kept', async () => {
    const s = setup({ ...NEW, FAKE_CURSOR_SWITCH: 'none' })
    const { d } = s.make()
    await start(d)
    await expect(d.setModel(GPT)).rejects.toThrow(/kept composer-2.5\[fast=true\]/)
  })

  it('Plan switches live with session/set_mode plan and back to agent; the fake rejects a model id there', async () => {
    const s = setup(NEW)
    const { d, ev } = s.make()
    await start(d)
    await d.setMode('plan')
    await d.setMode('ask')
    expect(switches(s.log()).map((l) => `${l.event}:${l.modeId}`)).toEqual(['set_mode:plan', 'set_mode:agent'])
    expect(ev.statuses.some((x) => x.detail === CURSOR_CLI.copy.modeNeedsNewChat)).toBe(false)
    const raw = spawnSync(FAKE, ['acp'], { input: ['{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}', '{"jsonrpc":"2.0","id":2,"method":"session/new","params":{}}'].join('\n') + '\n', encoding: 'utf8', timeout: 5000, env: { ...process.env, ...NEW } }).stdout
    const sid = (JSON.parse(raw.trim().split('\n')[1]!) as { result: { sessionId: string } }).result.sessionId
    const bad = spawnSync(FAKE, ['acp'], { input: `{"jsonrpc":"2.0","id":3,"method":"session/set_mode","params":{"sessionId":"${sid}","modeId":"composer-2.5"}}\n`, encoding: 'utf8', timeout: 5000, env: { ...process.env, ...NEW } }).stdout
    expect(bad).toContain('Invalid mode ID: composer-2.5. Valid modes: agent, plan, ask')
  })

  it('an account with only billed models starts but refuses to send, as on the old shape', async () => {
    const s = setup({ ...NEW, FAKE_CURSOR_NO_INCLUDED: '1', FAKE_CURSOR_DEFAULT_MODEL: GPT })
    const { d } = s.make()
    await start(d)
    await expect(d.send({ text: 'hi' })).rejects.toThrow(/no included model/i)
    expect(s.log().filter((l) => l.event === 'prompt')).toHaveLength(0)
  })

  it('the 2026.01.23 shape still works beside it (modes = models, session/set_mode) and has no real modes', async () => {
    const s = setup()
    const { d } = s.make()
    await start(d)
    expect(await d.supportedModes()).toEqual([])
    expect(s.log().some((l) => l.event === 'set_mode' && l.modeId === 'composer-2.5')).toBe(true)
  })
})

// IDX-713: start faults (same modes as Grok's, IDX-551): a CLI that never speaks ACP gets a plain reason and its last lines.
describe('IDX-713: Cursor start faults', () => {
  const startWith = async (mode: string, extra: Record<string, string> = {}) => {
    const s = setup({ FAKE_CURSOR_START: mode, ...extra })
    const { d, ev } = s.make()
    const prev = process.env.IDX_START_NO_OUTPUT_MS
    process.env.IDX_START_NO_OUTPUT_MS = '1500'
    const t0 = Date.now()
    try { await start(d) } catch (e) { return { ...s, d, ev, error: (e as Error).message, ms: Date.now() - t0 } } finally { if (prev === undefined) delete process.env.IDX_START_NO_OUTPUT_MS; else process.env.IDX_START_NO_OUTPUT_MS = prev }
    throw new Error('the start should have failed')
  }
  const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }
  it('a hung CLI: stopped after the wait with a plain sentence, and no process is left', async () => {
    const t = await startWith('hang')
    expect(t.error).toBe('Cursor did not answer within 2 seconds, so IDX stopped it.')
    expect(t.ms).toBeLessThan(6000)
    expect(t.ev.failures.at(-1)?.message).toBe(t.error)
    const pid = (t.log().find((l) => l.event === 'start_fault') as { pid: number }).pid
    await new Promise((r) => setTimeout(r, 600))
    expect(alive(pid)).toBe(false)
  })
  it('garbage on stdout: names what it printed and shows the last lines', async () => {
    const t = await startWith('garbage')
    expect(t.error.split('\n')[0]).toBe('Cursor printed something IDX could not read: "Welcome to Cursor Agent v9.9 (fake)"')
    expect(t.error).toContain('segmentation fault (core dumped)')
  })
  it('garbage then exit 0: the same reason', async () => {
    const t = await startWith('garbage-exit')
    expect(t.error).toMatch(/^Cursor printed something IDX could not read/)
  })
  it('exit 0 with no output: says it closed right away without printing anything', async () => {
    const t = await startWith('silent')
    expect(t.error).toBe('Cursor closed right away without printing anything.')
  })
  it('the same driver starts normally once the fault is gone', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cursor-fault-')); dirs.push(dir)
    const modeFile = join(dir, 'mode'); writeFileSync(modeFile, 'hang')
    const s = setup({ FAKE_CURSOR_START_FILE: modeFile })
    const { d } = s.make()
    const prev = process.env.IDX_START_NO_OUTPUT_MS
    process.env.IDX_START_NO_OUTPUT_MS = '1500'
    try { await expect(start(d)).rejects.toThrow(/did not answer within 2 seconds/) } finally { if (prev === undefined) delete process.env.IDX_START_NO_OUTPUT_MS; else process.env.IDX_START_NO_OUTPUT_MS = prev }
    writeFileSync(modeFile, '')
    await start(d)
    expect(d.status).toBe('idle')
  })
})

describe('IDX-949 Cursor questions', () => {
  it('a question Cursor asks shows as a question card and the picks go back as option ids', async () => {
    const s = setup()
    const { d, ev } = s.make()
    await start(d)
    await d.send({ text: '!question' })
    await until('question', () => ev.permissions.length === 1)
    const q = ev.permissions[0]!
    expect(q).toMatchObject({ tool: 'AskUserQuestion', isQuestion: true })
    expect(q.input).toEqual({ questions: [
      { question: 'Which mode should I use?', header: 'Need input', multiSelect: false, options: [{ label: 'Fast', description: '' }, { label: 'Safe', description: '' }] },
      { question: 'Which checks?', header: 'Need input', multiSelect: true, options: [{ label: 'Lint', description: '' }, { label: 'Tests', description: '' }] },
    ] })
    expect(d.status).toBe('needs_you')
    d.answerPermission(q.id, { decision: 'allow', answers: { 'Which mode should I use?': 'Safe', 'Which checks?': ['Lint', 'Tests'] } })
    await until('done', () => d.status === 'done')
    expect(s.log().find((l) => l.event === 'question_answer')).toMatchObject({ outcome: { outcome: 'answered', answers: [{ questionId: 'q1', selectedOptionIds: ['safe'] }, { questionId: 'q2', selectedOptionIds: ['lint', 'test'] }] } })
    expect(textOf(ev.messages)).toContain('Got your answers.')
  })

  it('typed "Other" text and a declined question go back as skipped with the reason, never as a made-up id', async () => {
    const s = setup()
    const { d, ev } = s.make()
    await start(d)
    await d.send({ text: '!question' })
    await until('question', () => ev.permissions.length === 1)
    d.answerPermission(ev.permissions[0]!.id, { decision: 'allow', answers: { 'Which mode should I use?': 'Something else entirely' } })
    await until('done', () => d.status === 'done')
    const out = (s.log().find((l) => l.event === 'question_answer') as { outcome: { outcome: string; reason: string } }).outcome
    expect(out.outcome).toBe('skipped')
    expect(out.reason).toContain('Something else entirely')
    await d.send({ text: '!question' })
    await until('second question', () => ev.permissions.length === 2)
    d.answerPermission(ev.permissions[1]!.id, { decision: 'deny' })
    await until('done again', () => s.log().filter((l) => l.event === 'question_answer').length === 2)
    expect(s.log().filter((l) => l.event === 'question_answer')[1]).toMatchObject({ outcome: { outcome: 'skipped' } })
  })

  it('Stop while a question waits cancels it', async () => {
    const s = setup()
    const { d, ev } = s.make()
    await start(d)
    await d.send({ text: '!question' })
    await until('question', () => ev.permissions.length === 1)
    await d.interrupt()
    await until('answered', () => s.log().some((l) => l.event === 'question_answer'))
    expect(s.log().find((l) => l.event === 'question_answer')).toMatchObject({ outcome: { outcome: 'cancelled' } })
  })
})

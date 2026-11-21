import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { KIMI_CLI } from '@idx/protocol/config'
import type { DriverMessage, DriverPermission, IdxPermissionMode, SessionStatus } from '@idx/protocol/driver'
import type { AcpHarnessDriver } from '@idx/acp'
import { createKimiDriver } from './kimi-driver.js'
import { classifyKimiError, kimiFailureText, parseKimiVersion } from './kimi-config.js'
import { probeKimiCatalog } from './kimi-probe.js'

// The fake speaks the bytes captured from the real kimi 0.20.1 (fixtures/README.txt).
const FAKE = fileURLToPath(new URL('../../../scripts/live/fake-kimi.mjs', import.meta.url))
const FIX = (n: string) => readFileSync(new URL(`./fixtures/${n}`, import.meta.url), 'utf8').trim().split('\n')
const dirs: string[] = []
const drivers: AcpHarnessDriver[] = []
afterEach(async () => {
  for (const d of drivers.splice(0)) await d.stop().catch(() => undefined)
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function setup(env: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'idx-kimi-test-'))
  dirs.push(dir)
  const logFile = join(dir, 'log.jsonl')
  writeFileSync(logFile, '')
  const baseEnv = { ...process.env, FAKE_KIMI_LOG: logFile, ...env }
  const make = () => {
    const d = createKimiDriver('s1', { kimiPath: () => FAKE, baseEnv, quietHintMs: 60_000 })
    drivers.push(d)
    const ev = { messages: [] as DriverMessage[], statuses: [] as Array<{ status: SessionStatus; detail?: string | undefined }>, permissions: [] as DriverPermission[], failures: [] as Array<{ message: string; code?: string | undefined }> }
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

describe('fake vs real', () => {
  it('the fake answers initialize byte-for-byte like the real kimi 0.20.1 did', () => {
    const real = FIX('kimi-0.20.1-handshake.jsonl')[1]!.replace(/^< /, '')
    const out = spawnSync(FAKE, ['acp'], { input: '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":1,"clientCapabilities":{}}}\n', encoding: 'utf8', timeout: 5000 }).stdout.trim().split('\n')
    expect(out[0]).toBe(real)
  })
  it('session/new answers the captured configOptions (model, thinking, mode)', () => {
    const real = JSON.parse(FIX('kimi-0.20.1-handshake.jsonl')[3]!.replace(/^< /, '')) as { result: { configOptions: unknown } }
    const input = '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":1,"clientCapabilities":{}}}\n{"jsonrpc":"2.0","id":2,"method":"session/new","params":{"cwd":"/tmp","mcpServers":[]}}\n'
    const lines = spawnSync(FAKE, ['acp'], { input, encoding: 'utf8', timeout: 5000 }).stdout.trim().split('\n').map((l) => JSON.parse(l) as { id?: number; result?: { configOptions: unknown } })
    const got = lines.find((l) => l.id === 2)!.result!.configOptions as Array<{ id: string; currentValue: string }>
    const want = real.result.configOptions as Array<{ id: string; currentValue: string }>
    // the captured account's default model was the highspeed one; the thinking and mode defaults are the same
    expect(got).toEqual(want)
  })
  it('rejects wrong shapes the way the schema would', () => {
    const run = (input: string) => spawnSync(FAKE, ['acp'], { input, encoding: 'utf8', timeout: 5000 }).stdout.trim().split('\n').map((l) => JSON.parse(l) as { id?: number; error?: { code: number; message: string } })
    expect(run('{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}\n')[0]!.error?.code).toBe(-32602)
    expect(run('{"jsonrpc":"2.0","id":1,"method":"session/new","params":{"cwd":"rel","mcpServers":[]}}\n')[0]!.error?.code).toBe(-32602)
    expect(run('{"jsonrpc":"2.0","id":1,"method":"session/new","params":{"cwd":"/tmp"}}\n')[0]!.error?.code).toBe(-32602)
    expect(run('{"jsonrpc":"2.0","id":1,"method":"session/authenticate","params":{}}\n')[0]!.error?.code).toBe(-32601)
  })
})

describe('Kimi driver against the fake kimi', () => {
  it('starts, lists the real models, streams thinking then a reply, ends done', async () => {
    const s = setup()
    const { d, ev } = s.make()
    await start(d)
    expect(ev.statuses.at(-1)?.status).toBe('idle')
    const models = await d.supportedModels()
    expect(models.map((m) => m.displayName)).toEqual(['kimi-k2.6', 'kimi-k2.7-code-highspeed', 'kimi-k2.7-code', 'kimi-k2.5'])
    expect((await d.supportedModes()).sort()).toEqual(['auto', 'default', 'plan', 'yolo'])
    await new Promise((r) => setTimeout(r, 100)) // the command list is a notification right after session/new
    expect((await d.supportedCommands()).map((c) => c.name)).toContain('compact')
    await d.send({ text: 'hello' })
    await until('done', () => d.status === 'done')
    expect(textOf(ev.messages)).toContain('Hello from fake Kimi')
    expect(ev.messages.flatMap((m) => m.parts).some((p) => p.type === 'thinking')).toBe(true)
    expect(ev.messages.some((m) => m.parts.some((p) => p.type === 'worked'))).toBe(true)
    expect(ev.messages.some((m) => m.parts.some((p) => p.type === 'usage'))).toBe(false) // Kimi reports no tokens
  })

  it('a model pick is sent as set_config_option and refused when Kimi lists no such model', async () => {
    const s = setup()
    const { d } = s.make()
    await start(d)
    await d.setModel('moonshot-ai/kimi-k2.5')
    expect(s.log().some((l) => l.event === 'set_config_option' && l.configId === 'model' && l.value === 'moonshot-ai/kimi-k2.5')).toBe(true)
    await expect(d.setModel('moonshot-ai/nope')).rejects.toThrow(/kept moonshot-ai\/kimi-k2.5/)
  })

  it('maps modes: Plan sets Kimi plan, Bypass keeps Kimi in default and IDX answers', async () => {
    const s = setup()
    const { d, ev } = s.make()
    await start(d, 'plan')
    expect(s.log().filter((l) => l.event === 'set_config_option')).toEqual([expect.objectContaining({ configId: 'mode', value: 'plan' })])
    await d.setMode('bypass')
    expect(s.log().filter((l) => l.event === 'set_config_option').at(-1)).toMatchObject({ configId: 'mode', value: 'default' })
    const sent = d.send({ text: '!permission ls' })
    // Bypass is answered by the session layer (Bypass policy), so the driver surfaces the request instead of answering it itself.
    await until('request', () => ev.permissions.length === 1)
    d.answerPermission(ev.permissions[0]!.id, { decision: 'allow' })
    await sent
    await until('done', () => d.status === 'done')
    expect(s.log().find((l) => l.event === 'permission_answer')).toMatchObject({ optionId: 'approve_once' })
    await d.setMode('dont-ask')
    expect(ev.statuses.some((x) => /no deny-unless-allowed/.test(x.detail ?? ''))).toBe(true)
  })

  it('Ask shows a card; deny sends reject and the reply says so; Always is kept by IDX and answered once', async () => {
    const s = setup()
    const { d, ev } = s.make()
    await start(d, 'ask')
    await d.send({ text: '!permission rm -rf x' })
    await until('card', () => ev.permissions.some((p) => (p.input as { command?: string }).command === 'rm -rf x'))
    expect(d.status).toBe('needs_you')
    const rm = ev.permissions.find((p) => (p.input as { command?: string }).command === 'rm -rf x')!
    expect(rm).toMatchObject({ tool: 'Bash', allowAlways: true })
    expect(ev.permissions.filter((p) => p.id === rm.id)).toHaveLength(1)
    d.answerPermission(rm.id, { decision: 'deny' })
    await until('done', () => d.status === 'done')
    expect(s.log().find((l) => l.event === 'permission_answer')).toMatchObject({ optionId: 'reject' })
    expect(textOf(ev.messages)).toContain('rejected')
    const before = ev.permissions.length
    await d.send({ text: '!permission ls' })
    await until('card 2', () => ev.permissions.slice(before).some((p) => (p.input as { command?: string }).command === 'ls'))
    const ls = ev.permissions.slice(before).find((p) => (p.input as { command?: string }).command === 'ls')!
    d.answerPermission(ls.id, { decision: 'always' })
    await until('done 2', () => d.status === 'done')
    expect(s.log().filter((l) => l.event === 'permission_answer').at(-1)).toMatchObject({ optionId: 'approve_once' })
  })

  it('Accept edits answers an edit itself, shows the file change, and still asks for a command', async () => {
    const s = setup()
    const { d, ev } = s.make()
    await start(d, 'accept-edits')
    await d.send({ text: `!edit ${join(s.dir, 'a.txt')}` })
    await until('done', () => d.status === 'done')
    expect(ev.permissions).toHaveLength(0)
    const files = ev.messages.flatMap((m) => m.parts).find((p) => p.type === 'files_changed') as { files: Array<{ path: string; add: number }> } | undefined
    expect(files?.files[0]).toMatchObject({ add: 1 })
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
    expect(textOf(ev.messages)).toContain('You said: again')
  })

  it('an empty turn says so instead of looking like a reply', async () => {
    const s = setup()
    const { d, ev } = s.make()
    await start(d)
    await d.send({ text: '!empty' })
    await until('done', () => d.status === 'done')
    expect(ev.statuses.at(-1)?.detail).toBe(KIMI_CLI.emptyTurn)
  })

  it('resumes with session/load on the same id', async () => {
    const s = setup()
    const a = s.make()
    await start(a.d)
    const id = a.d.providerSessionId!
    expect(id).toMatch(/^session_/)
    await a.d.stop()
    const b = s.make()
    await b.d.resume({ cwd: tmpdir(), mode: 'ask', profileEnv: {}, providerSessionId: id })
    expect(b.d.providerSessionId).toBe(id)
    expect(s.log().some((l) => l.event === 'session_load' && l.sessionId === id)).toBe(true)
    await expect(b.d.resume({ cwd: tmpdir(), mode: 'ask', profileEnv: {}, providerSessionId: id, fork: true })).rejects.toThrow(/cannot be forked/)
  })

  it('signed out: a plain "run kimi login" failure on the first send, and no login is attempted', async () => {
    const s = setup({ FAKE_KIMI_STATE: 'signed_out' })
    const { d, ev } = s.make()
    await start(d)
    await d.send({ text: 'hi' })
    await until('error', () => d.status === 'error')
    expect(ev.failures[0]).toMatchObject({ code: 'not_signed_in' })
    expect(ev.failures[0]!.message).toBe(KIMI_CLI.signInHint('fake-kimi.mjs'))
  })

  it('a crash mid-turn ends in an error with the update hint', async () => {
    const s = setup()
    const { d, ev } = s.make()
    await start(d)
    await d.send({ text: '!crash' })
    await until('error', () => d.status === 'error')
    expect(ev.failures.at(-1)!.message).toContain('Kimi CLI stopped unexpectedly')
  })
})

describe('probe', () => {
  it('lists models and modes with no prompt', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-kimi-probe-'))
    dirs.push(dir)
    const logFile = join(dir, 'log.jsonl')
    writeFileSync(logFile, '')
    const r = await probeKimiCatalog({ kimiPath: () => FAKE, cwd: dir, baseEnv: { ...process.env, FAKE_KIMI_LOG: logFile } })
    expect(r.models).toHaveLength(4)
    expect(r.modes).toContain('plan')
    const log = readFileSync(logFile, 'utf8')
    expect(log).toContain('session_new')
    expect(log).not.toContain('"prompt"')
  })
})

describe('kimi-config', () => {
  it('reads the version line', () => {
    expect(parseKimiVersion('0.20.1\n')).toBe('0.20.1')
    expect(parseKimiVersion('kimi: command not found')).toBeUndefined()
  })
  it('classifies errors', () => {
    expect(classifyKimiError('Unauthenticated')).toBe('not_signed_in')
    expect(classifyKimiError('429 too many requests')).toBe('rate_limit')
    expect(classifyKimiError('getaddrinfo ENOTFOUND api.moonshot.ai')).toBe('network')
    expect(classifyKimiError('boom')).toBeUndefined()
    expect(kimiFailureText('boom', 'kimi')).toEqual({ text: 'boom', cause: undefined })
  })
})

describe('the command on a Kimi card', () => {
  it('is read from the request text when the tool call carries no input (real 0.20.1 request)', async () => {
    const { readFileSync } = await import('node:fs')
    const line = readFileSync(new URL('./fixtures/kimi-0.20.1-prompt-and-permission.jsonl', import.meta.url), 'utf8').split('\n').find((l) => l.includes('session/request_permission'))!
    const req = JSON.parse(line.slice(2)) as { params: { toolCall: { title: string; content: unknown } } }
    const { kimiPermissionCommand, KIMI_HARNESS } = await import('./kimi-config.js')
    expect(kimiPermissionCommand(req.params.toolCall)).toBe('pwd')
    expect(KIMI_HARNESS.permissionCommand?.(req.params.toolCall)).toBe('pwd')
    expect(kimiPermissionCommand({ title: 'Bash', content: [] })).toBeUndefined()
  })
})

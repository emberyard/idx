import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import type { PtyExit, TerminalHandle } from '@idx/salvage-pty'
import type { DriverMessage, SessionDriver, StatusEvent } from '@idx/protocol/driver'
import { GEMINI } from '@idx/protocol'
import { GeminiDriver, type GeminiTerminalRequest, type TerminalOpener } from './gemini-driver.js'

/** Every temp dir this file creates is removed after the file's tests (no /tmp leftovers). */
const tmpDirs: string[] = []
const mkTmp = (prefix: string): string => { const d = mkdtempSync(join(tmpdir(), prefix)); tmpDirs.push(d); return d }
afterAll(() => { for (const d of tmpDirs.splice(0)) { try { chmodSync(d, 0o755) } catch { /* gone */ } rmSync(d, { recursive: true, force: true }) } })

const U = '81ac8133-50a6-46ee-8cb7-9ee120db94ad'
const U2 = 'f9e8d7c6-b5a4-3210-fedc-ba9876543210'

class FakeTerminals implements TerminalOpener {
  reqs: Array<{ req: GeminiTerminalRequest; env: Record<string, string> }> = []; written: string[] = []; killed = false
  data = new Set<(d: string) => void>(); input = new Set<(d: string) => void>(); exit = new Set<(e: PtyExit) => void>()
  async openHandle(req: GeminiTerminalRequest, o: { env: Record<string, string> }): Promise<TerminalHandle> {
    this.reqs.push({ req, env: o.env })
    return {
      terminalId: req.terminalId,
      write: (d) => { this.written.push(d); for (const l of this.input) l(d) },
      kill: () => { this.killed = true },
      onData: (cb) => { this.data.add(cb); return () => { this.data.delete(cb) } },
      onInput: (cb) => { this.input.add(cb); return () => { this.input.delete(cb) } },
      onExit: (cb) => { this.exit.add(cb); return () => { this.exit.delete(cb) } },
    }
  }
  out(d: string): void { for (const l of this.data) l(d) }
  die(code: number): void { for (const l of this.exit) l({ exitCode: code }) }
}

const which = (...bins: string[]) => async (b: string) => (bins.includes(b) ? `/bin/${b}` : null)
const start = { cwd: '/proj', mode: 'ask' as const, profileEnv: { GEMINI_API_KEY: 'k' } }
const record = (d: SessionDriver) => {
  const statuses: StatusEvent[] = []; const providers: string[] = []; const messages: DriverMessage[] = []; const failures: string[] = []
  d.events.on('status', (s) => statuses.push(s))
  d.events.on('providerSession', (p) => providers.push(p.providerSessionId))
  d.events.on('message', (m) => messages.push(m))
  d.events.on('failure', (f) => failures.push(f.message))
  return { statuses, providers, messages, failures }
}

describe('GeminiDriver (shared SessionDriver contract)', () => {
  it('API-key profile: gemini CLI with a pre-assigned session id in a deterministic terminal', async () => {
    const t = new FakeTerminals()
    const d = new GeminiDriver('s1', { terminals: t, which: which('gemini'), newId: () => U, tickMs: 5, projectIdFor: () => 'p1' })
    const r = record(d)
    expect(d.kind).toBe('gemini')
    await d.start({ ...start, mode: 'plan', model: 'user-picked' })
    expect(t.reqs[0]).toEqual({
      req: { terminalId: `${GEMINI.terminalIdPrefix}s1`, projectId: 'p1', cwd: '/proj', cols: 80, rows: 24,
        launch: { type: 'command', file: 'gemini', args: ['--session-id', U, '--approval-mode', 'plan', '--model', 'user-picked'] } },
      env: { GEMINI_API_KEY: 'k' },
    })
    expect(d.terminalId).toBe(`${GEMINI.terminalIdPrefix}s1`)
    expect(r.providers).toEqual([`gemini:${U}`])
    expect(d.providerSessionId).toBe(`gemini:${U}`)
    await d.stop()
  })

  it('a mode the CLI lacks launches the nearest safer mode and says so in a status detail', async () => {
    const t = new FakeTerminals()
    const d = new GeminiDriver('s1', { terminals: t, which: which('gemini'), newId: () => U, tickMs: 5 })
    const r = record(d)
    await d.start({ ...start, mode: 'dont-ask' })
    expect(t.reqs[0]?.req.launch.args).toEqual(['--session-id', U])
    expect(r.statuses[0]).toEqual({ status: 'idle', detail: expect.stringMatching(/no deny-unless-allowed mode/) })
    await d.stop()
    const t2 = new FakeTerminals()
    const d2 = new GeminiDriver('s2', { terminals: t2, which: which('gemini'), newId: () => U, tickMs: 5 })
    const r2 = record(d2)
    await d2.start({ ...start, mode: 'bypass' })
    expect(t2.reqs[0]?.req.launch.args).toEqual(['--session-id', U, '--approval-mode', 'yolo'])
    expect(r2.statuses.some((s) => s.detail !== undefined)).toBe(false)
    await d2.stop()
  })

  it('resume pins the original backend even without a key', async () => {
    const t = new FakeTerminals()
    const d = new GeminiDriver('s1', { terminals: t, which: which('gemini', 'agy'), tickMs: 5 })
    await d.resume({ ...start, profileEnv: {}, providerSessionId: `gemini:${U}` })
    expect(t.reqs[0]?.req.launch.args).toEqual(['--resume', U])
    await d.stop()
  })

  it('fork has no launch flag in either CLI: fails loudly and points at agy\'s in-app /fork', async () => {
    const d = new GeminiDriver('s1', { terminals: new FakeTerminals(), which: which('gemini') })
    const r = record(d)
    await expect(d.resume({ ...start, providerSessionId: `gemini:${U}`, fork: true })).rejects.toThrow(/\/fork inside the terminal/)
    expect(r.failures).toHaveLength(1)
  })

  it('no usable CLI: status error + failure, never an `error` event', async () => {
    const d = new GeminiDriver('s1', { terminals: new FakeTerminals(), which: which() })
    const r = record(d)
    await expect(d.start({ ...start, profileEnv: {} })).rejects.toThrow(/agy/)
    expect(d.status).toBe('error')
    expect(r.statuses.at(-1)).toEqual({ status: 'error', attention: 'error' })
    expect(r.failures[0]).toMatch(/Antigravity/)
  })

  it('subscription (agy): captures the conversation id for this cwd', async () => {
    const home = mkTmp('idx-agy-home-')
    const cwd = mkTmp('idx-agy-cwd-')
    const file = join(home, GEMINI.agyLastConversations)
    mkdirSync(dirname(file), { recursive: true })
    const t = new FakeTerminals()
    const d = new GeminiDriver('s1', { terminals: t, which: which('agy'), home, tickMs: 5, agyPoll: { intervalMs: 5, maxAttempts: 100 } })
    const r = record(d)
    await d.start({ ...start, cwd, profileEnv: {} })
    expect(t.reqs[0]?.req.launch).toEqual({ type: 'command', file: 'agy', args: [] })
    writeFileSync(file, JSON.stringify({ [realpathSync(cwd)]: U2 }))
    await vi.waitFor(() => expect(r.providers).toEqual([`agy:${U2}`]))
    await d.stop()
  })

  it('bracketed paste drops an ESC that would end the paste or act as a key', async () => {
    const t = new FakeTerminals()
    const d = new GeminiDriver('s1', { terminals: t, which: which('gemini'), newId: () => U, tickMs: 60_000 })
    await d.start(start)
    await d.send({ text: 'a\x1b[201~;say hi', imagePaths: ['/tmp/a\x1bb.png'] })
    const pasted = t.written.find((w) => w.includes('\x1b[200~')) ?? ''
    const body = pasted.slice(pasted.indexOf('\x1b[200~') + '\x1b[200~'.length, pasted.indexOf('\x1b[201~'))
    expect(body).not.toMatch(/\x1b/)
    expect(body).toContain('say hi')
    expect(body).toContain('@/tmp/ab.png')
    await d.stop()
  })

  it('stop unsubscribes, so a later exit or prompt does not change status', async () => {
    const t = new FakeTerminals()
    const d = new GeminiDriver('s1', { terminals: t, which: which('gemini'), newId: () => U, tickMs: 60_000 })
    await d.start(start)
    await d.stop()
    t.die(0)
    t.out('Allow execution of: rm')
    expect(d.status).toBe('idle')
    expect(t.data.size).toBe(0)
  })

  it('send uses bracketed paste + Enter, records the user message and drives status', async () => {
    const t = new FakeTerminals(); let now = 0
    const d = new GeminiDriver('s1', { terminals: t, which: which('gemini'), newId: () => U, now: () => now, idleMs: 100, tickMs: 5 })
    const r = record(d)
    await d.start(start)
    const { messageId } = await d.send({ text: 'line1\nline2' })
    expect(t.written).toEqual(['\x1b[200~line1\nline2\x1b[201~', '\r'])
    expect(r.messages[0]).toMatchObject({ id: messageId, sessionId: 's1', role: 'user', parts: [{ type: 'text', text: 'line1\nline2' }] })
    expect(r.statuses).toContainEqual({ status: 'working' })
    t.out('Allow execution of: ls?')
    expect(r.statuses.at(-1)).toEqual({ status: 'needs_you', attention: 'permission' })
    now = 1000
    await d.interrupt()
    expect(t.written.at(-1)).toBe('\x1b')
    t.die(1)
    expect(r.statuses.at(-1)).toEqual({ status: 'error', attention: 'error' })
    expect(d.status).toBe('error')
  })

  it('attaches image paths with @ for the gemini CLI', async () => {
    const t = new FakeTerminals()
    const d = new GeminiDriver('s1', { terminals: t, which: which('gemini'), newId: () => U, tickMs: 5 })
    await d.start(start)
    await d.send({ text: 'look', imagePaths: ['/tmp/a b.png'] })
    expect(t.written[0]).toBe('\x1b[200~look @/tmp/a\\ b.png\x1b[201~')
    await d.stop()
  })

  it('IDX-1626: messages sent together are one paste with each message bounded and its own pictures inside it, and two thread rows', async () => {
    const t = new FakeTerminals()
    const d = new GeminiDriver('s1', { terminals: t, which: which('gemini'), newId: () => U, tickMs: 5 })
    const r = record(d)
    await d.start(start)
    await d.send({ text: 'text A', bundle: [{ text: 'text A', imagePaths: ['/tmp/a1.png'] }, { text: 'text B', imagePaths: ['/tmp/b1.png', '/tmp/b2.png'] }] })
    const body = t.written[0]!
    expect(body).toMatch(/Message 1 of 2[^]*text A\n\[Picture 1 follows[^\]]*\] @\/tmp\/a1\.png\nMessage 2 of 2[^]*text B\n\[Pictures 2-3 follow[^\]]*\] @\/tmp\/b1\.png @\/tmp\/b2\.png/)
    expect(body).not.toMatch(/(^|\n)---(\n|$)/)
    const users = r.messages.filter((m) => m.role === 'user')
    expect(users.map((m) => m.parts.filter((p) => p.type === 'image').length)).toEqual([1, 2])
    expect(users.map((m) => (m.parts[0] as { text: string }).text)).toEqual(['text A', 'text B'])
    await d.stop()
  })

  it('setModel applies on the next launch (StartOptions.mode is authoritative for the mode)', async () => {
    const t = new FakeTerminals()
    const d = new GeminiDriver('s1', { terminals: t, which: which('gemini'), newId: () => U, tickMs: 5 })
    await d.setModel('m2')
    await d.start({ ...start, mode: 'auto' })
    expect(t.reqs[0]?.req.launch.args).toEqual(['--session-id', U, '--approval-mode', 'auto_edit', '--model', 'm2'])
    await d.stop()
  })

  it('falls back to the profile model alias from the host store', async () => {
    const t = new FakeTerminals()
    const d = new GeminiDriver('s1', { terminals: t, which: which('gemini'), newId: () => U, tickMs: 5, profileModelFor: () => 'profile-alias' })
    await d.start(start)
    expect(t.reqs[0]?.req.launch.args).toEqual(['--session-id', U, '--model', 'profile-alias'])
    await d.stop()
  })

  it('stop kills the terminal and reports idle', async () => {
    const t = new FakeTerminals()
    const d = new GeminiDriver('s1', { terminals: t, which: which('gemini'), newId: () => U, tickMs: 5 })
    const r = record(d)
    await d.start(start)
    await d.stop()
    expect(t.killed).toBe(true)
    expect(r.statuses.at(-1)).toEqual({ status: 'idle' })
    await expect(d.send({ text: 'x' })).rejects.toThrow(/not running/)
  })
})

describe('IDX-275: agy is a terminal the user types into (passive status, nothing sent for them)', () => {
  const agyStart = (home: string) => ({ cwd: '/proj', mode: 'ask' as const, profileEnv: { IDX_AGENT: 'antigravity', HOME: home } })

  it('launches agy with no headless flag, in the account HOME, and refuses to type or press keys for the user', async () => {
    const t = new FakeTerminals()
    const d = new GeminiDriver('s1', { terminals: t, which: which('agy'), newId: () => U, tickMs: 5, home: '/real/home', agyPoll: { intervalMs: 5, maxAttempts: 1 } })
    await d.start(agyStart('/acct/home'))
    expect(t.reqs[0]?.req.launch).toEqual({ type: 'command', file: 'agy', args: [] })
    expect(t.reqs[0]?.env).toEqual({ IDX_AGENT: 'antigravity', HOME: '/acct/home' })
    await expect(d.send({ text: 'hello' })).rejects.toThrow(/Type in the terminal/)
    await expect(d.interrupt()).rejects.toThrow(/Type in the terminal/)
    expect(t.written).toEqual([])
    await d.stop()
  })

  it('status is passive: alive = idle, a bell = needs you (cleared by any key), exit = done / error; screen text is never matched', async () => {
    const t = new FakeTerminals()
    const d = new GeminiDriver('s1', { terminals: t, which: which('agy'), newId: () => U, tickMs: 5, agyPoll: { intervalMs: 5, maxAttempts: 1 } })
    const r = record(d)
    await d.start(agyStart('/acct/home'))
    t.out('Run this command? esc to cancel Thinking...') // the words the old matcher looked for
    t.out('\x1b]0;title\x07') // a window-title sequence ends in BEL but is not a bell
    expect(r.statuses.some((s) => s.status !== 'idle')).toBe(false)
    t.out('\x07')
    expect(r.statuses.at(-1)).toMatchObject({ status: 'needs_you' })
    for (const l of t.input) l('anything the user types')
    expect(r.statuses.at(-1)).toMatchObject({ status: 'idle' })
    t.die(0)
    expect(r.statuses.at(-1)).toMatchObject({ status: 'done' })
    await d.stop()
  })
})

import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakePty } from '@idx/salvage-pty/testing'
import { TerminalService, type TerminalServiceDeps } from './terminal-service.js'

/** Every temp dir this file creates is removed after the file's tests (no /tmp leftovers). */
const tmpDirs: string[] = []
const mkTmp = (prefix: string): string => { const d = mkdtempSync(join(tmpdir(), prefix)); tmpDirs.push(d); return d }
afterAll(() => { for (const d of tmpDirs.splice(0)) { try { chmodSync(d, 0o755) } catch { /* gone */ } rmSync(d, { recursive: true, force: true }) } })

type Ev = { name: string; payload: Record<string, unknown> }
let events: Ev[]
const of = (name: string) => events.filter((e) => e.name === name).map((e) => e.payload)
let clock: number
const timings = { launchDelayMs: 5, flushMs: 1, quickDeathMs: 50, scrollbackLines: 5000,
  claudePoll: { initialDelayMs: 0, intervalMs: 5, maxAttempts: 40, startSkewMs: 15_000 } }

function make(over: Partial<TerminalServiceDeps> = {}): TerminalService {
  return new TerminalService({
    spawn: FakePty.spawn, emit: (name, payload) => { events.push({ name, payload }) },
    profileEnv: async (id) => (id === 'bedrock' ? { CLAUDE_CODE_USE_BEDROCK: '1' } : {}),
    pauseChatForHandoff: async () => ({ providerSessionId: 'prov-1', cwd: '/proj' }),
    home: '/home/me', shell: '/bin/zsh', baseEnv: { PATH: '/bin' }, exists: () => true,
    now: () => clock, timings, ...over,
  })
}
const params = { terminalId: 't1', projectId: 'p1', cwd: '/proj', cols: 140, rows: 45 }
const last = () => { const p = FakePty.spawned.at(-1); if (!p) throw new Error('no pty'); return p }

beforeEach(() => { FakePty.reset(); events = []; clock = 1_000 })

describe('TerminalService', () => {
  it('spawns a login shell at the requested size with profile env', async () => {
    const svc = make()
    const r = await svc.open({ ...params, profileId: 'bedrock' })
    expect(r).toMatchObject({ terminalId: 't1', reattached: false, cols: 140, rows: 45, replay: '' })
    expect(last().req).toMatchObject({ file: '/bin/zsh', args: ['--login'], cols: 140, rows: 45, cwd: '/proj' })
    expect(last().req.env).toMatchObject({ CLAUDE_CODE_USE_BEDROCK: '1', IDX_TERMINAL_ID: 't1' })
  })

  it('IDX-68: a metered account env never reaches a terminal without the project confirm; removed vars are gone', async () => {
    const refuse = make({ checkConsent: (id) => { if (id === 'bedrock') throw new Error('billed per token') } })
    const before = FakePty.spawned.length
    await expect(refuse.open({ ...params, profileId: 'bedrock' })).rejects.toThrow('billed per token')
    expect(FakePty.spawned.length).toBe(before)
    const ok = make({ baseEnv: { PATH: '/bin', ANTHROPIC_API_KEY: 'shell' }, profileEnvUnset: async () => ['ANTHROPIC_API_KEY'] })
    await ok.open({ ...params, terminalId: 't9', profileId: 'sub' })
    expect(last().req.env.ANTHROPIC_API_KEY).toBeUndefined()
  })

  it('batches data with absolute offsets', async () => {
    const svc = make(); await svc.open(params)
    last().emitData('ab'); last().emitData('cd')
    await vi.waitFor(() => expect(of('terminal.data')).toEqual([{ terminalId: 't1', offset: 0, data: 'abcd' }]))
    last().emitData('e')
    await vi.waitFor(() => expect(of('terminal.data').at(-1)).toEqual({ terminalId: 't1', offset: 4, data: 'e' }))
  })

  it('survives window close: reopening the same id replays scrollback without respawning', async () => {
    const svc = make(); await svc.open(params)
    last().emitData('hello\r\n')
    const again = await svc.open({ ...params, cols: 90, rows: 20 })
    expect(again).toMatchObject({ terminalId: 't1', reattached: true, replay: 'hello\r\n', replayEnd: 7 })
    expect(FakePty.spawned).toHaveLength(1)
  })

  it('resize always reaches the PTY; onDimsChanged only on change', async () => {
    const onDimsChanged = vi.fn()
    const svc = make({ onDimsChanged }); await svc.open(params)
    svc.resize('t1', 100, 30); svc.resize('t1', 100, 30)
    expect(last().sizes).toEqual([[100, 30], [100, 30]])
    expect(onDimsChanged).toHaveBeenCalledTimes(1)
    expect(of('terminal.resized')).toEqual([{ terminalId: 't1', cols: 100, rows: 30 }, { terminalId: 't1', cols: 100, rows: 30 }])
  })

  it('close kills, tells every window it closed, and the late PTY exit emits nothing more', async () => {
    const svc = make(); await svc.open(params)
    const p = last(); svc.close('t1'); p.emitExit(0)
    expect(p.killed).toBe(true)
    expect(svc.has('t1')).toBe(false)
    expect(of('terminal.exit')).toEqual([{ terminalId: 't1', exitCode: null, closed: true }])
  })

  it('quick death retries once at the last-known size, then reports exit', async () => {
    const svc = make(); await svc.open(params)
    svc.resize('t1', 120, 33)
    last().emitExit(1)
    expect(FakePty.spawned).toHaveLength(2)
    expect(last().req).toMatchObject({ cols: 120, rows: 33 })
    last().emitExit(1)
    expect(of('terminal.exit')).toEqual([{ terminalId: 't1', exitCode: 1 }])
    expect(svc.has('t1')).toBe(false)
  })

  it('a quick clean exit (code 0) is not retried', async () => {
    const svc = make(); await svc.open(params)
    last().emitExit(0)
    expect(FakePty.spawned).toHaveLength(1)
    expect(of('terminal.exit')).toEqual([{ terminalId: 't1', exitCode: 0 }])
  })

  it('a normal exit after the quick-death window is reported', async () => {
    const svc = make(); await svc.open(params)
    clock += 10_000; last().emitExit(0)
    expect(FakePty.spawned).toHaveLength(1)
    expect(of('terminal.exit')).toEqual([{ terminalId: 't1', exitCode: 0 }])
  })

  it('missing cwd falls back to home with a visible notice', async () => {
    const svc = make({ exists: () => false }); const r = await svc.open(params)
    expect(last().req.cwd).toBe('/home/me')
    const again = await svc.open(params)
    expect(again.replay).toContain('Directory not found')
    expect(r.terminalId).toBe('t1')
  })

  it('new claude terminal writes the launch line and captures the session id', async () => {
    const sessionsDir = mkTmp('idx-s-')
    const onClaudeSession = vi.fn()
    const svc = make({ sessionsDir, onClaudeSession })
    await svc.open({ ...params, launch: { type: 'claude' } })
    await vi.waitFor(() => expect(last().written).toEqual(['command claude\r']))
    writeFileSync(join(sessionsDir, '9.json'), JSON.stringify({ sessionId: 'cap-1', cwd: '/proj', startedAt: 2_000 }))
    await vi.waitFor(() => expect(onClaudeSession).toHaveBeenCalledWith('t1', 'cap-1'))
    expect(of('terminal.claudeSession')).toEqual([{ terminalId: 't1', providerSessionId: 'cap-1' }])
  })

  it('handoff resumes the paused chat session with --remote-control', async () => {
    const pauseChatForHandoff = vi.fn(async () => ({ providerSessionId: 'prov-7', cwd: '/proj' }))
    const svc = make({ pauseChatForHandoff })
    await svc.open({ ...params, launch: { type: 'claude-handoff', sessionId: 's1', remoteControl: true } })
    expect(pauseChatForHandoff).toHaveBeenCalledWith('s1')
    await vi.waitFor(() => expect(last().written).toEqual(['command claude --resume prov-7 --remote-control\r']))
  })

  it('openHandle exposes data, input and exit', async () => {
    const svc = make()
    const h = await svc.openHandle({ ...params, launch: { type: 'command', file: 'gemini', args: [] } })
    const data: string[] = []; const input: string[] = []; const exits: number[] = []
    h.onData((d) => data.push(d)); h.onInput((d) => input.push(d)); h.onExit((e) => exits.push(e.exitCode))
    last().emitData('x'); h.write('hi\r'); clock += 10_000; last().emitExit(0)
    expect(data).toEqual(['x']); expect(input).toEqual(['hi\r']); expect(exits).toEqual([0])
  })

  it('openHandle accepts an explicit env (driver-supplied profile env) instead of a profile lookup', async () => {
    const profileEnv = vi.fn(async () => ({ FROM_LOOKUP: '1' }))
    const svc = make({ profileEnv })
    await svc.openHandle(params, { env: { GEMINI_API_KEY: 'k' } })
    expect(profileEnv).not.toHaveBeenCalled()
    expect(last().req.env).toMatchObject({ GEMINI_API_KEY: 'k' })
    expect(last().req.env.FROM_LOOKUP).toBeUndefined()
  })
})

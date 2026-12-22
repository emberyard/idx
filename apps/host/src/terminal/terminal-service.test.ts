import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { TerminalStore } from '@idx/salvage-pty'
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
const timings = { launchDelayMs: 5, launchSettleMs: 1, launchReadyMaxMs: 10, launchPollMs: 1, flushMs: 1, quickDeathMs: 50, scrollbackLines: 5000, persistDebounceMs: 5,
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
  it('IDX-1662: bracketed paste is known from the program\'s own mode switch; only a person\'s keystroke (not IDX typing or a terminal reply) counts as typing', async () => {
    const svc = make(); await svc.open(params)
    expect(svc.acceptsPaste('t1')).toBe(false)
    last().emitData('\x1b[?2004h')
    expect(svc.acceptsPaste('t1')).toBe(true)
    last().emitData('\x1b[?2004l\x1b[?2004h')
    expect(svc.acceptsPaste('t1')).toBe(true)
    last().emitData('\x1b[?2004l')
    expect(svc.acceptsPaste('t1')).toBe(false)
    expect(svc.quietMs('t1')).toBe(Infinity)
    svc.writeAgent('t1', 'phone text')
    svc.write('t1', '\x1b[I') // focus report: the window's reply, not the person
    expect(svc.quietMs('t1')).toBe(Infinity)
    svc.write('t1', 'a')
    clock += 3000
    expect(svc.quietMs('t1')).toBe(3000)
    await new Promise((r) => setTimeout(r, 30)) // let the output flush before the next test
    svc.close('t1')
    events = []
  })

  it('IDX-1675: the person\'s open input line is tracked from their own keystrokes: `!rm` is open, Enter or Ctrl-U closes it, IDX typing never counts', async () => {
    const svc = make(); await svc.open(params)
    expect(svc.lineOpen('t1')).toBe(false)
    svc.write('t1', '!rm')
    expect(svc.lineOpen('t1')).toBe(true)
    svc.write('t1', '\x1b[I') // a focus report is not typing
    expect(svc.lineOpen('t1')).toBe(true)
    svc.write('t1', '\r')
    expect(svc.lineOpen('t1')).toBe(false)
    svc.write('t1', 'ab'); svc.write('t1', '\x15')
    expect(svc.lineOpen('t1')).toBe(false)
    svc.writeAgent('t1', 'phone text')
    expect(svc.lineOpen('t1')).toBe(false)
    await new Promise((r) => setTimeout(r, 30))
    svc.close('t1')
    events = []
  })

  it('IDX-1446: agentTabs lists the open tabs that run a Claude terminal chat or a handoff, not plain shells or closed tabs', async () => {
    const svc = make()
    await svc.open({ ...params, terminalId: 'shell' })
    await svc.open({ ...params, terminalId: 'c1', launch: { type: 'claude' } })
    await svc.open({ ...params, terminalId: 'c2', launch: { type: 'claude-handoff', sessionId: 's1' } })
    await svc.open({ ...params, terminalId: 'cmd', launch: { type: 'command', file: 'ls', args: [] } })
    expect(svc.agentTabs().map((t) => t.id).sort()).toEqual(['c1', 'c2'])
    expect(svc.agentTabs().every((t) => typeof t.pid === 'number')).toBe(true)
    svc.close('c1')
    expect(svc.agentTabs().map((t) => t.id)).toEqual(['c2'])
    expect(svc.tabs().map((t) => [t.id, t.agentLaunch]).sort()).toEqual([['c2', true], ['cmd', false], ['shell', false]])
  })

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

  it('IDX-254: output after a quiet spell leaves at once; a burst inside the window still leaves as one event', async () => {
    const svc = make({ timings: { ...timings, flushMs: 200 } }); await svc.open(params)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    try {
      vi.setSystemTime(10_000)
      last().emitData('a') // a keystroke's echo after a quiet spell: next tick, not +200 ms
      await vi.advanceTimersByTimeAsync(0)
      expect(of('terminal.data')).toEqual([{ terminalId: 't1', offset: 0, data: 'a' }])
      last().emitData('b'); last().emitData('c') // inside the window: held, then one event
      await vi.advanceTimersByTimeAsync(199)
      expect(of('terminal.data')).toHaveLength(1)
      await vi.advanceTimersByTimeAsync(1)
      expect(of('terminal.data').at(-1)).toEqual({ terminalId: 't1', offset: 1, data: 'bc' })
      await vi.advanceTimersByTimeAsync(500) // quiet again: the next chunk is immediate again
      last().emitData('d')
      await vi.advanceTimersByTimeAsync(0)
      expect(of('terminal.data').at(-1)).toEqual({ terminalId: 't1', offset: 3, data: 'd' })
    } finally { vi.useRealTimers() }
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

  it('IDX-316: the open call sets how many lines the replay keeps; a later open can change it (a smaller one trims at once)', async () => {
    const svc = make(); await svc.open({ ...params, scrollbackLines: 100 })
    last().emitData(Array.from({ length: 150 }, (_, i) => `l${i}\r\n`).join(''))
    const first = await svc.open(params) // no value: unchanged
    expect(first.replay.split('\n').filter(Boolean)).toHaveLength(100)
    const smaller = await svc.open({ ...params, scrollbackLines: 100 })
    expect(smaller.replay.startsWith('l50')).toBe(true)
    expect((await svc.open({ ...params, scrollbackLines: 120 })).replay.startsWith('l50')).toBe(true)
  })

  it('IDX-321: clearScrollback empties the replay; the shell keeps running and later output is kept', async () => {
    const svc = make(); await svc.open(params)
    last().emitData('old\r\n')
    svc.clearScrollback('t1')
    last().emitData('new\r\n')
    expect((await svc.open(params)).replay).toBe('new\r\n')
    expect(last().killed).toBe(false)
    svc.clearScrollback('nope') // unknown: quiet
  })

  it('resize always reaches the PTY; onDimsChanged only on change', async () => {
    const onDimsChanged = vi.fn()
    const svc = make({ onDimsChanged }); await svc.open(params)
    svc.resize('t1', 100, 30); svc.resize('t1', 100, 30)
    expect(last().sizes).toEqual([[100, 30], [100, 30]])
    expect(onDimsChanged).toHaveBeenCalledTimes(1)
    expect(of('terminal.resized')).toEqual([{ terminalId: 't1', cols: 100, rows: 30 }, { terminalId: 't1', cols: 100, rows: 30 }])
  })

  it('output from a closed pty, or from the pty a quick death replaced, is not delivered', async () => {
    const svc = make(); await svc.open(params)
    const pty = last()
    svc.close('t1')
    pty.emitData('after')
    await new Promise((r) => setTimeout(r, 20))
    expect(of('terminal.data').some((e) => String(e['data']).includes('after'))).toBe(false)
    await svc.open(params)
    const old = last()
    old.emitExit(1)
    const neu = last()
    expect(neu).not.toBe(old)
    old.emitData('stale')
    neu.emitData('live')
    await vi.waitFor(() => expect(of('terminal.data').map((e) => e['data'])).toContain('live'))
    expect(of('terminal.data').map((e) => String(e['data'])).join('')).not.toContain('stale')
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
    expect(pauseChatForHandoff).toHaveBeenCalledWith('s1', 't1') // IDX-77: the tab that will hold the chat
    await vi.waitFor(() => expect(last().written).toEqual(['command claude --resume prov-7 --remote-control\r']))
  })

  it('IDX-77: a handoff without a requested id still names its tab; close and exit report the tab ended (once each)', async () => {
    const pauseChatForHandoff = vi.fn(async () => ({ providerSessionId: 'prov-7', cwd: '/proj' }))
    const ended: string[] = []
    const svc = make({ pauseChatForHandoff, onEnded: (id) => ended.push(id) })
    const { terminalId: _omit, ...noId } = params
    const r = await svc.open({ ...noId, launch: { type: 'claude-handoff', sessionId: 's1', remoteControl: false } })
    expect(pauseChatForHandoff).toHaveBeenCalledWith('s1', r.terminalId)
    svc.close(r.terminalId)
    expect(ended).toEqual([r.terminalId])
    await svc.open({ ...params, terminalId: 't2' })
    clock += 10_000
    last().emitExit(0)
    expect(ended).toEqual([r.terminalId, 't2'])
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

describe('TerminalService persistence (IDX-69)', () => {
  const newStore = () => new TerminalStore(join(mkTmp('idx-term-store-'), 'terminals'), { maxChars: 100_000, maxAgeMs: 1e12, maxEntries: 50 })
  const handoff = { type: 'claude-handoff' as const, sessionId: 's1' }

  it('saves an RPC tab at open and after output (debounced), with cwd and launch; driver PTYs are never saved', async () => {
    const store = newStore()
    const svc = make({ store })
    await svc.open({ ...params, launch: handoff }, { persist: true })
    expect(store.load('t1', clock)).toMatchObject({ id: 't1', projectId: 'p1', cwd: '/proj', launch: handoff, scrollback: '' })
    last().emitData('npm test\r\nok 12 passed\r\n')
    await vi.waitFor(() => expect(store.load('t1', clock)?.scrollback).toContain('ok 12 passed'))
    await svc.open({ ...params, terminalId: 'drv' })
    last().emitData('gemini output')
    await new Promise((r) => setTimeout(r, 20))
    expect(store.load('drv', clock)).toBeNull()
  })

  it('restores after a relaunch: dimmed old output + divider, fresh shell in the saved cwd, old command NOT re-run', async () => {
    const store = newStore()
    const first = make({ store })
    await first.open({ ...params, launch: handoff }, { persist: true })
    await new Promise((r) => setTimeout(r, 10)) // launch line typed
    last().emitData('\x1b[?1049hTUI\x1b[?1049l\x1b[32mbuild ok\x1b[0m\r\n')
    first.shutdown() // quit: flushed synchronously
    expect(last().killed).toBe(true)
    const pause = vi.fn(async () => ({ providerSessionId: 'prov-1', cwd: '/proj' }))
    const second = make({ store, pauseChatForHandoff: pause })
    const r = await second.open({ ...params, launch: handoff }, { persist: true })
    expect(r.restored).toEqual({ savedAt: expect.any(Number), launch: handoff })
    expect(r.replay).toContain('\x1b[32m\x1b[2mbuild ok')
    expect(r.replay).not.toContain('?1049h')
    expect(r.replay).toMatch(/Restored from .* · new shell below/)
    expect(last().req.cwd).toBe('/proj')
    await new Promise((r2) => setTimeout(r2, 20))
    expect(last().written).toEqual([]) // nothing auto-runs
    expect(pause).not.toHaveBeenCalled() // the chat keeps its driver until the user asks
    expect(second.agentTabs()).toEqual([]) // IDX-1446: a restored tab is a plain shell until Resume: not an agent yet
    // Reattach (window reload) still says restored, until Resume is used.
    expect((await second.open(params, { persist: true })).restored).toBeDefined()
    clock = 5_000
    await second.rerun('t1')
    expect(second.tabs()).toMatchObject([{ id: 't1', agentLaunch: true, agentAt: 5_000 }]) // IDX-1446: Resume starts an agent: it counts from now
    expect(pause).toHaveBeenCalledWith('s1', 't1')
    expect(last().written).toEqual(['command claude --resume prov-1\r'])
    expect((await second.open(params, { persist: true })).restored).toBeUndefined()
    expect(await second.rerun('t1')).toBe(false) // ticket 1446: nothing launched, so no agent start is reported
    expect(last().written).toHaveLength(1) // once
  })

  it('follows the shell cwd via the probe and reopens there', async () => {
    const store = newStore()
    const svc = make({ store, probe: { cwd: async () => '/proj/sub', secretInput: async () => false } })
    await svc.open(params, { persist: true })
    last().emitData('cd sub\r\n')
    await vi.waitFor(() => expect(store.load('t1', clock)?.cwd).toBe('/proj/sub'))
    svc.shutdown()
    await make({ store }).open(params, { persist: true })
    expect(last().req.cwd).toBe('/proj/sub')
  })

  it('never writes scrollback while the shell is at a password prompt (text or tty echo-off)', async () => {
    const store = newStore()
    let secret = false
    const svc = make({ store, probe: { cwd: async () => null, secretInput: async () => secret } })
    await svc.open(params, { persist: true })
    last().emitData('safe line\r\n')
    await vi.waitFor(() => expect(store.load('t1', clock)?.scrollback).toContain('safe line'))
    last().emitData('$ sudo ls\r\n[sudo] password for me: ')
    await new Promise((r) => setTimeout(r, 30))
    svc.shutdown()
    expect(store.load('t1', clock)?.scrollback).not.toContain('sudo')
    const svc2 = make({ store, probe: { cwd: async () => null, secretInput: async () => secret } })
    await svc2.open({ ...params, terminalId: 't2' }, { persist: true })
    secret = true
    last().emitData('Enter code then: ')
    await new Promise((r) => setTimeout(r, 30))
    expect(store.load('t2', clock)?.scrollback).toBe('')
  })

  it('a restored tab whose record is gone (expired/corrupt) gets a plain shell and an offer, never its launch', async () => {
    const store = newStore()
    const pause = vi.fn(async () => ({ providerSessionId: 'prov-1', cwd: '/proj' }))
    const svc = make({ store, pauseChatForHandoff: pause })
    const r = await svc.open({ ...params, launch: handoff, restore: true }, { persist: true })
    await new Promise((r2) => setTimeout(r2, 20))
    expect(last().written).toEqual([])
    expect(pause).not.toHaveBeenCalled()
    expect(r.restored).toEqual({ savedAt: clock, launch: handoff })
    const c = await svc.open({ ...params, terminalId: 'tc', launch: { type: 'command', file: '/bin/echo', args: ['X'] }, restore: true }, { persist: true })
    await new Promise((r2) => setTimeout(r2, 20))
    expect(last().written).toEqual([])
    expect(c.restored?.launch).toEqual({ type: 'command', file: '/bin/echo', args: ['X'] })
    await svc.rerun('tc')
    expect(last().written).toHaveLength(1)
  })

  it('IDX-1665: a restored terminal chat resumes under the chat\'s own account (its profile), not the default one the tab was spawned with', async () => {
    const store = newStore()
    const profileEnv = async (id: string | undefined): Promise<Record<string, string>> => (id === 'acct' ? { CLAUDE_CONFIG_DIR: '/accounts/second' } : {})
    const first = make({ store, profileEnv })
    await first.open({ ...params, launch: handoff }, { persist: true })
    await new Promise((r) => setTimeout(r, 10))
    first.shutdown()
    const second = make({ store, profileEnv, pauseChatForHandoff: async () => ({ providerSessionId: 'prov-1', cwd: '/proj', profileId: 'acct' }) })
    await second.open({ ...params, launch: handoff }, { persist: true }) // restore: no account on the open call
    await second.rerun('t1')
    expect(last().written).toHaveLength(1)
    expect(last().req.env.CLAUDE_CONFIG_DIR).toBe('/accounts/second') // the shell that runs it is the chat's account, not the default
  })

  describe('IDX-1667: every Claude launch path runs in a shell with the chat profile\'s env', () => {
    const profileEnv = async (id: string | undefined): Promise<Record<string, string>> => (id === 'acct' ? { CLAUDE_CONFIG_DIR: '/accounts/second' } : id === 'acct2' ? { CLAUDE_CONFIG_DIR: '/accounts/third' } : {})
    const onAcct = (id = 'acct') => async () => ({ providerSessionId: 'prov-1', cwd: '/proj', profileId: id })

    it('new terminal chat (Start / Chat to Terminal switch): the shell is spawned with the chat\'s account, and the line pins it too', async () => {
      const svc = make({ profileEnv, pauseChatForHandoff: onAcct() })
      await svc.open({ ...params, launch: handoff })
      expect(last().req.env.CLAUDE_CONFIG_DIR).toBe('/accounts/second')
      await vi.waitFor(() => expect(last().written).toHaveLength(1))
      expect(last().written[0]).toContain("CLAUDE_CONFIG_DIR='/accounts/second' command claude")
    })

    it('restore after relaunch: Resume replaces the plain shell with one on the chat\'s account, and a second Resume does not respawn again', async () => {
      const store = newStore()
      const first = make({ store, profileEnv })
      await first.open({ ...params, launch: handoff }, { persist: true })
      await new Promise((r) => setTimeout(r, 10))
      first.shutdown()
      const second = make({ store, profileEnv, pauseChatForHandoff: onAcct() })
      await second.open({ ...params, launch: handoff }, { persist: true })
      const before = FakePty.spawned.length
      await second.rerun('t1')
      expect(FakePty.spawned.length).toBe(before + 1)
      expect(last().req.env.CLAUDE_CONFIG_DIR).toBe('/accounts/second')
      expect(last().written[0]).toContain("CLAUDE_CONFIG_DIR='/accounts/second' command claude")
    })

    it('Start this chat over after the chat moved to another account: the live shell is replaced before `claude` is typed', async () => {
      let profile = 'acct'
      const svc = make({ profileEnv, pauseChatForHandoff: async () => ({ providerSessionId: 'prov-1', cwd: '/proj', profileId: profile, fresh: true }) })
      await svc.open({ ...params, launch: handoff }, { persist: true })
      expect(last().req.env.CLAUDE_CONFIG_DIR).toBe('/accounts/second')
      profile = 'acct2'
      await svc.rerun('t1', true)
      expect(last().req.env.CLAUDE_CONFIG_DIR).toBe('/accounts/third')
      expect(last().written.join('')).toContain("CLAUDE_CONFIG_DIR='/accounts/third' command claude")
    })

    it('IDX-1652 account switch of a live chat tab: the shell (and the CLI in it) is replaced under the new account, then `--resume` of the SAME id is typed', async () => {
      let profile = 'acct'
      const svc = make({ profileEnv, pauseChatForHandoff: async () => ({ providerSessionId: 'prov-1', cwd: '/proj', profileId: profile }) })
      await svc.open({ ...params, launch: handoff }, { persist: true })
      await vi.waitFor(() => expect(last().written).toHaveLength(1))
      const old = last()
      profile = 'acct2'
      expect(await svc.rerun('t1', true, true)).toBe(true)
      expect(last()).not.toBe(old)
      expect(old.killed).toBe(true)
      expect(last().req.env.CLAUDE_CONFIG_DIR).toBe('/accounts/third')
      await vi.waitFor(() => expect(last().written).toHaveLength(1))
      expect(last().written[0]).toContain("CLAUDE_CONFIG_DIR='/accounts/third' command claude")
      expect(last().written[0]).toContain('--resume prov-1')
    })

    it('IDX-1652 replaceShell replaces the shell even when the two accounts have the same env (the old CLI must end)', async () => {
      const svc = make({ profileEnv: async () => ({}), pauseChatForHandoff: onAcct() })
      await svc.open({ ...params, launch: handoff }, { persist: true })
      const old = last()
      const before = FakePty.spawned.length
      await svc.rerun('t1', true, true)
      expect(FakePty.spawned.length).toBe(before + 1)
      expect(old.killed).toBe(true)
    })

    it('a shell whose profile env changed under the same account id is replaced too (compares the env, not only the id)', async () => {
      let dir = '/accounts/second'
      const svc = make({ profileEnv: async () => ({ CLAUDE_CONFIG_DIR: dir }), pauseChatForHandoff: onAcct() })
      await svc.open({ ...params, launch: handoff }, { persist: true })
      dir = '/accounts/moved'
      await svc.rerun('t1', true)
      expect(last().req.env.CLAUDE_CONFIG_DIR).toBe('/accounts/moved')
    })
  })

  it('ticket 375: a LIVE chat tab can be launched again (Start this chat over), planned afresh each time', async () => {
    const ids = ['prov-old', 'prov-new']
    const pause = vi.fn(async () => ({ providerSessionId: ids.shift()!, cwd: '/proj', fresh: true }))
    const svc = make({ pauseChatForHandoff: pause })
    await svc.open({ ...params, launch: handoff }, { persist: true })
    await new Promise((r) => setTimeout(r, 20))
    expect(last().written).toHaveLength(1)
    expect(last().written[0]).toContain('--session-id prov-old')
    await svc.rerun('t1', true)
    expect(last().written).toHaveLength(2)
    expect(last().written[1]).toContain('--session-id prov-new')
  })

  it('closing a tab whose shell already exited still deletes its record', async () => {
    const store = newStore()
    const svc = make({ store })
    await svc.open({ ...params, terminalId: 't-exit' }, { persist: true })
    clock += 10_000
    last().emitExit(0)
    expect(store.load('t-exit', clock)).not.toBeNull()
    svc.close('t-exit')
    expect(store.load('t-exit', clock)).toBeNull()
  })

  it('closing a tab deletes its record; an exited shell keeps it', async () => {
    const store = newStore()
    const svc = make({ store })
    await svc.open(params, { persist: true })
    svc.close('t1')
    expect(store.load('t1', clock)).toBeNull()
    await svc.open({ ...params, terminalId: 't3' }, { persist: true })
    last().emitData('bye\r\n')
    clock += 10_000
    last().emitExit(0)
    expect(store.load('t3', clock)?.scrollback).toContain('bye')
  })

  it('a captured claude session turns a restored claude tab into Resume of that conversation', async () => {
    const store = newStore()
    const sessionsDir = mkTmp('idx-sess-')
    const svc = make({ store, sessionsDir, home: '/home/me' })
    await svc.open({ ...params, launch: { type: 'claude' } }, { persist: true })
    writeFileSync(join(sessionsDir, `${last().pid}.json`), JSON.stringify({ pid: last().pid, sessionId: 'abc-123', cwd: '/proj', startedAt: clock }))
    await vi.waitFor(() => expect(store.load('t1', clock)?.launch).toEqual({ type: 'claude', resumeId: 'abc-123' }), { timeout: 2000 })
  })
})

describe('IDX-1540 Code Mode in a Claude terminal tab', () => {
  const on = "CLAUDE_CODE_EXPERIMENTAL_CODE_MODE='1' command claude"
  const newStore = () => new TerminalStore(join(mkTmp('idx-term-store-'), 'terminals'), { maxChars: 100_000, maxAgeMs: 1e12, maxEntries: 50 })
  it('switch on: the new tab sets the variable and keeps it in its stored launch; Resume sets it with the switch Off', async () => {
    const store = newStore()
    let sw = true
    const svc = make({ store, codeMode: () => sw })
    await svc.open({ ...params, launch: { type: 'claude' } }, { persist: true })
    await vi.waitFor(() => expect(last().written.join('')).toContain(`${on}\r`))
    await vi.waitFor(() => expect(store.load('t1', clock)?.launch).toEqual({ type: 'claude', codeMode: true }))
    sw = false
    FakePty.reset()
    const svc2 = make({ store, codeMode: () => sw })
    await svc2.open({ ...params, restore: true, launch: { type: 'claude' } }, { persist: true })
    expect(await svc2.rerun('t1')).toBe(true)
    await vi.waitFor(() => expect(last().written.join('')).toContain(`${on}\r`))
  })
  it('switch off: no variable', async () => {
    const svc = make({ codeMode: () => false })
    await svc.open({ ...params, launch: { type: 'claude' } })
    await vi.waitFor(() => expect(last().written.join('')).toContain('command claude\r'))
    expect(last().written.join('')).not.toContain('CODE_MODE')
  })
})

describe('IDX-116 hooks for the claude a tab runs', () => {
  const hooks = () => {
    const calls: string[] = []
    return { calls, deps: { settingsPath: () => '/data dir/claude-hooks.json', tokenFor: (id: string) => `tok-${id}`, forget: (id: string) => { calls.push(`forget ${id}`) }, input: (id: string) => { calls.push(`input ${id}`) } } }
  }
  it('the tab env carries its token, the launch line its settings file; typing and closing reach the hooks', async () => {
    const h = hooks()
    const svc = make({ hooks: h.deps })
    await svc.open({ ...params, launch: { type: 'claude-handoff', sessionId: 's1' } })
    expect(last().req.env).toMatchObject({ IDX_HOOK_TOKEN: 'tok-t1', IDX_TERMINAL_ID: 't1', LANG: 'en_US.UTF-8' })
    await vi.waitFor(() => expect(last().written.join('')).toContain(`command claude --settings '/data dir/claude-hooks.json' --resume prov-1\r`))
    svc.write('t1', 'y')
    svc.close('t1')
    expect(h.calls).toEqual(['input t1', 'forget t1'])
  })
  it('SessionStart after /clear: a restored claude tab resumes the new conversation', async () => {
    const saved: Array<{ launch?: unknown }> = []
    const svc = make({ hooks: hooks().deps, store: { save: (r) => { saved.push(r) }, load: () => null, delete: () => {} } })
    await svc.open({ ...params, launch: { type: 'claude' } }, { persist: true })
    svc.claudeSession('t1', 'after-clear')
    await vi.waitFor(() => expect(saved.at(-1)?.launch).toEqual({ type: 'claude', resumeId: 'after-clear' }))
    svc.close('t1')
  })
})

describe('ticket 1862: what a window needs to reconnect', () => {
  it('a reattach names the same output stream; a new host names another', async () => {
    const svc = make()
    const first = await svc.open(params)
    expect(first.streamId).toEqual(expect.any(String))
    expect((await svc.open(params)).streamId).toBe(first.streamId)
    expect((await make().open(params)).streamId).not.toBe(first.streamId)
  })
})

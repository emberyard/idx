// @vitest-environment jsdom
// ticket 1862: the real registry and view against a fake host that restarts or drops the socket.
import { runResync } from '../store/resync'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { TerminalOpenParamsInput, TerminalOpenResult } from '@idx/protocol/schemas'
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc'
import { START_FAILURE } from '@idx/protocol/config-start-failure'
import { TerminalRegistry, type XtermLike } from './terminal-registry.js'
import { TerminalRegistryProvider } from './TerminalRegistryContext.js'
import { TerminalView } from './TerminalView.js'
import type { TerminalStreamEvent, TerminalTransport } from './transport.js'

beforeAll(() => {
  globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver
})

/** A screen: RIS clears it, like xterm. */
class Screen {
  cols = 80; rows = 24; element: HTMLElement | undefined; options = {}; text = ''
  #onData: ((d: string) => void) | undefined
  open(p: HTMLElement): void { this.element = p.appendChild(document.createElement('div')) }
  write(d: string): void { this.text = d.startsWith('\x1bc') ? d.slice(2) : this.text + d }
  onData(cb: (d: string) => void) { this.#onData = cb; return { dispose: () => {} } }
  type(d: string): void { this.#onData?.(d) }
  refresh(): void {}
  clearTextureAtlas(): void {}
  dispose(): void {}
  loadAddon(): void {}
}

interface Pty { streamId: string; out: string; restored?: TerminalOpenResult['restored'] }
/** Behaves like the host's TerminalService: reattach by id, restore from saved output, a launch runs only on a fresh non-restore open. */
class Host implements TerminalTransport {
  boot = 1
  ptys = new Map<string, Pty>()
  saved = new Map<string, { out: string; launch: TerminalOpenParamsInput['launch'] }>()
  shells: string[] = []
  ran: string[] = []
  writes: string[] = []
  opens: TerminalOpenParamsInput[] = []
  up = true
  /** Set: the next open waits here. */
  gate: Promise<void> | null = null
  #events = new Map<string, (e: TerminalStreamEvent) => void>()
  #status = new Set<(s: 'connecting' | 'open' | 'closed') => void>()

  async open(p: TerminalOpenParamsInput): Promise<TerminalOpenResult> {
    this.opens.push(p)
    const id = p.terminalId!
    if (this.gate) await this.gate
    if (!this.up) throw new RpcError(RpcErrorCode.Closed, 'Connection closed')
    const live = this.ptys.get(id)
    if (live) return this.#result(id, live, true)
    const saved = this.saved.get(id)
    const launch = p.launch && p.launch.type !== 'shell' ? p.launch : undefined
    const pty: Pty = { streamId: `${this.boot}-${this.shells.length}`, out: saved ? `${saved.out}-- restored --\r\n` : '' }
    if (saved) pty.restored = { savedAt: 1, ...(saved.launch ? { launch: saved.launch } : {}) }
    else if (p.restore && launch) pty.restored = { savedAt: 1, launch }
    else if (launch) this.ran.push(id)
    this.shells.push(id)
    this.ptys.set(id, pty)
    this.saved.set(id, { out: pty.out, launch })
    return this.#result(id, pty, false)
  }
  #result(id: string, p: Pty, reattached: boolean): TerminalOpenResult {
    return { terminalId: id, replay: p.out, replayEnd: p.out.length, cols: 80, rows: 24, reattached, streamId: p.streamId, ...(p.restored ? { restored: p.restored } : {}) }
  }
  write(id: string, d: string): Promise<unknown> {
    if (!this.up) return Promise.reject(new RpcError(RpcErrorCode.Closed, 'Connection closed'))
    if (!this.ptys.has(id)) return Promise.reject(new RpcError(RpcErrorCode.NotFound, START_FAILURE.copy.terminalEnded))
    this.writes.push(d)
    return Promise.resolve({})
  }
  resize(): void {}
  close(): void {}
  async rerun(id: string): Promise<void> {
    const p = this.ptys.get(id)
    if (p?.restored) { p.restored = undefined; this.ran.push(id) }
  }
  /** The shell ends normally: the window is told, and the host forgets it. */
  end(id: string): void { this.#events.get(id)?.({ type: 'exit', exitCode: 0 } as TerminalStreamEvent); this.ptys.delete(id) }
  onEvent(id: string, cb: (e: TerminalStreamEvent) => void) { this.#events.set(id, cb); return () => { this.#events.delete(id) } }
  onConnection(cb: (s: 'connecting' | 'open' | 'closed') => void) { this.#status.add(cb); return () => { this.#status.delete(cb) } }

  print(id: string, data: string): void {
    const p = this.ptys.get(id)!
    const offset = p.out.length
    p.out += data
    this.saved.get(id)!.out = p.out
    if (this.up) this.#events.get(id)?.({ type: 'data', offset, data })
  }
  drop(): void { this.up = false; for (const cb of this.#status) cb('closed') }
  back(): void { this.up = true; for (const cb of this.#status) cb('open'); void runResync() }
  restart(): void { this.drop(); this.ptys.clear(); this.boot++ }
}

let host: Host; let screens: Screen[]; let reg: TerminalRegistry
const box = () => document.body.appendChild(document.createElement('div'))
const params = { terminalId: 't1', projectId: 'p', cwd: '/proj', cols: 80, rows: 24 }
const command = { type: 'command' as const, file: 'npm', args: ['test'] }
const chat = { type: 'claude-handoff' as const, sessionId: 's1', remoteControl: false }
const settle = () => act(async () => { for (let i = 0; i < 20; i++) await Promise.resolve() })

beforeEach(() => {
  document.body.innerHTML = ''
  host = new Host(); screens = []
  reg = new TerminalRegistry({
    transport: host,
    createTerminal: () => {
      const term = new Screen(); screens.push(term)
      return { term: term as unknown as XtermLike, fit: { proposeDimensions: () => undefined, fit: () => {} } }
    },
    loadRenderer: () => ({ release: () => {} }),
    fontsReady: async () => {},
  })
})

describe('ticket 1862 (a): a mounted terminal opens again after a reconnect', () => {
  it('same host: continues from the last received position, nothing twice, nothing lost', async () => {
    await reg.attach(box(), params)
    host.print('t1', 'one\r\n'); await settle()
    host.drop(); host.print('t1', 'two\r\n'); host.back(); await settle()
    host.print('t1', 'three\r\n'); await settle()
    expect(screens[0]!.text).toBe('one\r\ntwo\r\nthree\r\n')
    expect(host.shells).toEqual(['t1'])
  })
  it('new host: restores the scrollback, starts a shell and never re-runs the command', async () => {
    await reg.attach(box(), { ...params, launch: command })
    host.print('t1', 'old\r\n'); await settle()
    host.restart(); host.back(); await settle()
    expect(screens[0]!.text).toBe('old\r\n-- restored --\r\n')
    expect(host.shells).toEqual(['t1', 't1'])
    expect(host.ran).toEqual(['t1']) // only the first start
    screens[0]!.type('x')
    expect(host.writes).toEqual(['x'])
  })
  it('new host with no saved record: the open is a restore, so the command is offered, not run', async () => {
    await reg.attach(box(), { ...params, launch: command })
    host.restart(); host.saved.clear(); host.back(); await settle()
    expect(host.opens.at(-1)!.restore).toBe(true)
    expect(host.ran).toEqual(['t1'])
  })
  it('a drop while the first open is in flight still ends with a live terminal', async () => {
    let release = (): void => {}
    host.gate = new Promise((r) => { release = r })
    const first = reg.attach(box(), params)
    await settle()
    host.restart(); release(); host.gate = null
    expect((await first).pending).toBe(true)
    host.back(); await settle()
    screens[0]!.type('x')
    expect(host.writes).toEqual(['x'])
  })
})

describe('ticket 1862 (b): a terminal that is not on screen opens again when shown', () => {
  it('waits for the next attach', async () => {
    const a = await reg.attach(box(), params)
    reg.detach('t1', a.lease)
    host.restart(); host.back(); await settle()
    expect(host.opens).toHaveLength(1)
    await reg.attach(box(), params)
    expect(host.opens).toHaveLength(2)
    expect(host.shells).toEqual(['t1', 't1'])
  })
})

const view = (open: Omit<TerminalOpenParamsInput, 'terminalId'>, autoResume = false) =>
  render(<TerminalRegistryProvider registry={reg}><TerminalView terminalId="t1" open={open} visible autoResume={autoResume} toolbar={false} /></TerminalRegistryProvider>)
const open = { projectId: 'p', cwd: '/proj', cols: 80, rows: 24 }

describe('ticket 1862 (c): a terminal the host does not know says it ended', () => {
  it('shows the ended state with Restart, and Restart opens a shell again', async () => {
    view(open); await settle()
    host.ptys.clear() // the shell is gone and the window was never told
    await act(async () => { screens[0]!.type('x') }); await settle()
    expect(screen.getByTestId('start-failure-title').textContent).toBe(START_FAILURE.kinds.ended.title)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: START_FAILURE.copy.restart })) }); await settle()
    expect(screen.queryByTestId('start-failure')).toBeNull()
    screens[0]!.type('y')
    expect(host.writes).toEqual(['y'])
  })
  it('a program that ended on screen keeps its last output in view when a key is pressed', async () => {
    view(open); await settle()
    await act(async () => { host.end('t1') }); await settle()
    expect(screens[0]!.text).toContain('[process exited with code 0]')
    await act(async () => { screens[0]!.type('x') }); await settle()
    expect(screen.queryByTestId('start-failure')).toBeNull()
  })
  it('passes the kind to a chat terminal as a flag, not as words to be read back', async () => {
    const seen: Array<string | undefined> = []
    render(<TerminalRegistryProvider registry={reg}><TerminalView terminalId="t1" open={open} visible toolbar={false}
      renderFailure={(f) => { seen.push(f.kind); return <p>failure</p> }} /></TerminalRegistryProvider>)
    await settle()
    host.ptys.clear()
    await act(async () => { screens[0]!.type('x') }); await settle()
    expect(seen.at(-1)).toBe('ended')
  })
  it('a key lost to a dropped socket is not an ended terminal', async () => {
    view(open); await settle()
    host.up = false
    await act(async () => { screens[0]!.type('x') }); await settle()
    expect(screen.queryByTestId('start-failure')).toBeNull()
  })
})

describe('ticket 1862 (d): one shell, one CLI, nothing re-run by itself', () => {
  it('a terminal chat resumes once after a host restart, however often the connection flaps', async () => {
    view({ ...open, launch: chat }, true); await settle()
    expect(host.ran).toEqual(['t1'])
    await act(async () => { host.restart(); host.back(); host.drop(); host.back() }); await settle()
    await act(async () => { host.drop(); host.back() }); await settle()
    expect(host.shells).toEqual(['t1', 't1'])
    expect(host.ran).toEqual(['t1', 't1']) // the start, and one resume on the new host
  })
  it('a command tab only offers Run again', async () => {
    view({ ...open, launch: command }, true); await settle()
    await act(async () => { host.restart(); host.back() }); await settle()
    expect(screen.getByRole('button', { name: 'Run again' })).toBeTruthy()
    expect(host.ran).toEqual(['t1'])
  })
})

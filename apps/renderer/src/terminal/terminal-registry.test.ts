// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TerminalOpenParamsInput, TerminalOpenResult } from '@idx/protocol/schemas'
import { TERMINAL, TERMINAL_RESET } from '@idx/protocol/config'
import { TerminalRegistry, type FitLike, type XtermLike } from './terminal-registry.js'
import type { TerminalStreamEvent, TerminalTransport } from './transport.js'

class FakeTerm implements XtermLike {
  cols = 80; rows = 24; element: HTMLElement | undefined; written: string[] = []; options = {}
  atlasClears = 0; refreshes = 0; #onData: ((d: string) => void) | undefined
  open(p: HTMLElement): void { const el = document.createElement('div'); p.appendChild(el); this.element = el }
  write(d: string): void { this.written.push(d) }
  onData(cb: (d: string) => void) { this.#onData = cb; return { dispose: () => {} } }
  type(d: string): void { this.#onData?.(d) }
  refresh(): void { this.refreshes++ }
  clearTextureAtlas(): void { this.atlasClears++ }
  dispose(): void {}
  loadAddon(): void {}
}
class FakeFit implements FitLike {
  next: { cols: number; rows: number } | undefined = { cols: 120, rows: 40 }
  readonly term: FakeTerm
  constructor(term: FakeTerm) { this.term = term }
  proposeDimensions() { return this.next }
  fit(): void { if (this.next) { this.term.cols = this.next.cols; this.term.rows = this.next.rows } }
}
class FakeTransport implements TerminalTransport {
  opens: TerminalOpenParamsInput[] = []; writes: Array<[string, string]> = []; resizes: Array<[string, number, number]> = []
  result: Partial<TerminalOpenResult> = {}; fail = false
  listeners = new Map<string, (e: TerminalStreamEvent) => void>()
  async open(p: TerminalOpenParamsInput): Promise<TerminalOpenResult> {
    this.opens.push(p)
    if (this.fail) throw new Error('spawn failed')
    return { terminalId: p.terminalId ?? 'x', replay: '', replayEnd: 0, cols: p.cols, rows: p.rows, reattached: false, ...this.result }
  }
  write(id: string, d: string): void { this.writes.push([id, d]) }
  resize(id: string, c: number, r: number): void { this.resizes.push([id, c, r]) }
  close(): void {}
  reruns: string[] = []
  async rerun(id: string): Promise<void> { this.reruns.push(id) }
  onEvent(id: string, cb: (e: TerminalStreamEvent) => void) { this.listeners.set(id, cb); return () => { this.listeners.delete(id) } }
  emit(id: string, e: TerminalStreamEvent): void { this.listeners.get(id)?.(e) }
}

let transport: FakeTransport; let terms: FakeTerm[]; let fits: FakeFit[]; let reg: TerminalRegistry
const box = () => { const d = document.createElement('div'); document.body.appendChild(d); return d }
const params = { terminalId: 't1', projectId: 'p', cwd: '/proj', cols: 80, rows: 24 }

beforeEach(() => {
  document.body.innerHTML = ''
  transport = new FakeTransport(); terms = []; fits = []
  reg = new TerminalRegistry({
    transport,
    createTerminal: () => { const term = new FakeTerm(); const fit = new FakeFit(term); terms.push(term); fits.push(fit); return { term, fit } },
    loadRenderer: () => ({ release: () => {} }),
    fontsReady: async () => {},
  })
})

describe('TerminalRegistry', () => {
  it('ticket 804: reset writes the mode sequences to the pty and does not clear the screen', async () => {
    await reg.attach(box(), params)
    terms[0]!.written = []
    expect(reg.resetModes('t1')).toBe(true)
    expect(transport.writes).toEqual([['t1', TERMINAL_RESET.sequences.join('')]])
    expect(terms[0]!.written).toEqual([])
    expect(reg.resetModes('missing')).toBe(false)
  })
  it('ticket 69: surfaces a restored tab (replay written once) and reruns only on request', async () => {
    transport.result = { replay: 'old\r\n── Restored ──\r\n', replayEnd: 20, restored: { savedAt: 5, launch: { type: 'command', file: 'npm', args: ['test'] } } }
    const r = await reg.attach(box(), params)
    expect(r.restored).toEqual({ savedAt: 5, launch: { type: 'command', file: 'npm', args: ['test'] } })
    expect(terms[0]!.written).toEqual(['old\r\n── Restored ──\r\n'])
    expect(transport.reruns).toEqual([])
    await reg.rerun('t1')
    expect(transport.reruns).toEqual(['t1'])
    expect((await reg.attach(box(), params)).restored).toBeUndefined()
  })
  it('opens the PTY at the fitted size, not the 80x24 placeholder (Bug #7)', async () => {
    await reg.attach(box(), params)
    expect(transport.opens[0]).toMatchObject({ terminalId: 't1', cols: 120, rows: 40 })
    expect(transport.resizes).toEqual([])
  })
  it('one xterm per id, moved between containers, never remounted (Bug #10)', async () => {
    const a = box(); const b = box()
    await reg.attach(a, params)
    await reg.attach(b, params)
    expect(terms).toHaveLength(1)
    expect(transport.opens).toHaveLength(1)
    expect(a.childElementCount).toBe(0)
    expect(b.childElementCount).toBe(1)
    expect(terms[0]?.atlasClears).toBe(1)
  })
  it('a stale lease cannot detach the newer mount', async () => {
    const a = box(); const b = box()
    const first = await reg.attach(a, params)
    await reg.attach(b, params)
    reg.detach('t1', first.lease)
    expect(b.childElementCount).toBe(1)
  })
  it('every fit that changes dims tells the PTY, exactly once', async () => {
    await reg.attach(box(), params)
    const fit = fits[0]; if (!fit) throw new Error('no fit')
    fit.next = { cols: 98, rows: 30 }
    reg.fitAndSync('t1'); reg.fitAndSync('t1')
    expect(transport.resizes).toEqual([['t1', 98, 30]])
  })
  it('skips degenerate fits (hidden container)', async () => {
    await reg.attach(box(), params)
    const fit = fits[0]; if (!fit) throw new Error('no fit')
    fit.next = undefined
    reg.fitAndSync('t1')
    expect(transport.resizes).toEqual([])
  })
  it('reattaching a PTY living at another size resyncs it', async () => {
    transport.result = { reattached: true, cols: 200, rows: 60 }
    await reg.attach(box(), params)
    expect(transport.resizes).toEqual([['t1', 120, 40]])
  })
  it('writes replay then dedupes overlapping live data by offset', async () => {
    transport.result = { replay: 'abc', replayEnd: 3 }
    await reg.attach(box(), params)
    transport.emit('t1', { type: 'data', offset: 1, data: 'bcde' })
    transport.emit('t1', { type: 'data', offset: 0, data: 'ab' })
    transport.emit('t1', { type: 'data', offset: 5, data: 'f' })
    await Promise.resolve()
    expect(terms[0]?.written).toEqual(['abc', 'def'])
  })
  it('ticket 375: onOutput hands over the end of the output (also what arrived before it subscribed); rerun starts it empty', async () => {
    await reg.attach(box(), params)
    transport.emit('t1', { type: 'data', offset: 0, data: 'Error: Session ID x is already in use.\r\n' })
    const seen: string[] = []
    const off = reg.onOutput('t1', (t) => seen.push(t))
    expect(seen).toEqual(['Error: Session ID x is already in use.\r\n'])
    transport.emit('t1', { type: 'data', offset: 40, data: '$ ' })
    expect(seen.at(-1)).toBe('Error: Session ID x is already in use.\r\n$ ')
    off()
    transport.emit('t1', { type: 'data', offset: 42, data: 'more' })
    expect(seen).toHaveLength(2)
    await reg.rerun('t1')
    const after: string[] = []
    reg.onOutput('t1', (t) => after.push(t))
    expect(after).toEqual([])
  })
  it('forwards keystrokes', async () => {
    await reg.attach(box(), params)
    terms[0]?.type('ls\r')
    expect(transport.writes).toEqual([['t1', 'ls\r']])
  })
  it('a failed open forgets the terminal so Retry starts fresh', async () => {
    transport.fail = true
    await expect(reg.attach(box(), params)).rejects.toThrow('spawn failed')
    expect(reg.has('t1')).toBe(false)
    transport.fail = false
    await reg.attach(box(), params)
    expect(terms).toHaveLength(2)
  })
  it('drops the terminal when another window closed it', async () => {
    const a = box()
    await reg.attach(a, params)
    transport.emit('t1', { type: 'exit', exitCode: null, closed: true })
    expect(reg.has('t1')).toBe(false)
    expect(a.childElementCount).toBe(0)
  })
  it('prints an exit notice', async () => {
    await reg.attach(box(), params)
    transport.emit('t1', { type: 'exit', exitCode: 2 })
    expect(terms[0]?.written.at(-1)).toContain('exited with code 2')
  })

  it('IDX-1196: dispose drops the file-link context', async () => {
    let ctx: (() => { id: string; projectId: string; cwd: string } | undefined) | undefined
    const local = new TerminalRegistry({
      transport,
      createTerminal: (c) => { ctx = c; const term = new FakeTerm(); const fit = new FakeFit(term); terms.push(term); fits.push(fit); return { term, fit } },
      loadRenderer: () => ({ release: () => {} }),
      fontsReady: async () => {},
    })
    await local.attach(box(), params)
    expect(ctx?.()).toMatchObject({ id: 't1', projectId: 'p', cwd: '/proj' })
    local.dispose('t1')
    expect(ctx?.()).toBeUndefined()
  })

  it('IDX-1196: an open that finishes after dispose does not write replay or resize', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((res) => { release = res })
    transport.open = (p) => {
      transport.opens.push(p)
      return gate.then(() => ({ terminalId: p.terminalId ?? 't1', replay: 'LATE', replayEnd: 4, cols: 9, rows: 3, reattached: false }))
    }
    const pending = reg.attach(box(), params)
    await vi.waitFor(() => expect(transport.opens).toHaveLength(1))
    reg.dispose('t1')
    release()
    await pending
    expect(terms[0]!.written).not.toContain('LATE')
    expect(transport.resizes).toEqual([])
  })

  it('IDX-1196: dispose clears the redraw nudge timer', async () => {
    await reg.attach(box(), params)
    vi.useFakeTimers()
    try {
      expect(reg.redraw('t1')).toBe(true)
      expect(vi.getTimerCount()).toBeGreaterThan(0)
      reg.dispose('t1')
      expect(vi.getTimerCount()).toBe(0)
    } finally { vi.useRealTimers() }
  })
})

/**
 * Verifier counter-example (scratchpad/verify-E/multiwin.ts): two windows = two registries on ONE host PTY.
 * The fake host applies every resize and broadcasts `resized` to every window, as TerminalService does.
 */
describe('multi-window PTY size', () => {
  class Host {
    cols = 0; rows = 0; log: string[] = []
    readonly windows = new Set<(e: TerminalStreamEvent) => void>()
    transport(name: string): TerminalTransport {
      let mine: ((e: TerminalStreamEvent) => void) | undefined
      return {
        open: async (p) => {
          if (!this.cols) { this.cols = p.cols; this.rows = p.rows }
          return { terminalId: p.terminalId ?? 't', replay: '', replayEnd: 0, cols: this.cols, rows: this.rows, reattached: this.log.length > 0 }
        },
        write: () => {}, close: () => {}, rerun: async () => {},
        resize: (_id, c, r) => {
          this.cols = c; this.rows = r; this.log.push(`${name}:${c}x${r}`)
          for (const w of this.windows) w({ type: 'resized', cols: c, rows: r })
        },
        onEvent: (_id, cb) => { mine = cb; this.windows.add(cb); return () => { if (mine) this.windows.delete(mine) } },
      }
    }
  }
  const windowOn = (host: Host, name: string, size: { cols: number; rows: number }) => {
    const term = new FakeTerm(); const fit = new FakeFit(term); fit.next = size
    const r = new TerminalRegistry({ transport: host.transport(name), createTerminal: () => ({ term, fit }), loadRenderer: () => ({ release: () => {} }), fontsReady: async () => {} })
    return { r, term }
  }

  it('the focused window always owns the PTY size, back and forth', async () => {
    const host = new Host()
    const A = windowOn(host, 'A', { cols: 200, rows: 50 })
    const B = windowOn(host, 'B', { cols: 100, rows: 30 })
    await A.r.attach(box(), params)
    await B.r.attach(box(), params)
    expect([host.cols, host.rows]).toEqual([100, 30]) // B reattached and synced the PTY to its own size
    A.r.fitAndSync('t1') // A regains focus: its host-known size is 100x30 (from B's broadcast), so it must resize
    expect([host.cols, host.rows]).toEqual([200, 50])
    B.r.fitAndSync('t1')
    expect([host.cols, host.rows]).toEqual([100, 30])
    A.r.fitAndSync('t1')
    expect([host.cols, host.rows]).toEqual([200, 50])
    expect(host.log).toEqual(['B:100x30', 'A:200x50', 'B:100x30', 'A:200x50'])
    A.r.fitAndSync('t1') // no change anywhere: nothing to tell the PTY
    expect(host.log).toHaveLength(4)
  })

  it('a resized broadcast that arrives before the open result never leaves a stale host size', async () => {
    const host = new Host(); host.cols = 50; host.rows = 10
    const A = windowOn(host, 'A', { cols: 50, rows: 10 })
    const t = host.transport('X')
    t.resize('t1', 70, 20) // some other window resized while A had no listener yet
    await A.r.attach(box(), params)
    expect([host.cols, host.rows]).toEqual([50, 10]) // A's open result said 70x20, so A synced its 50x10
  })
  it('IDX-181 redraw: repaints, then nudges the PTY one column narrower and back (SIGWINCH at an unchanged size)', async () => {
    await reg.attach(box(), params)
    transport.resizes.length = 0
    const clears = terms[0]!.atlasClears; const refreshes = terms[0]!.refreshes
    expect(reg.redraw('t1')).toBe(true)
    expect(terms[0]!.atlasClears).toBe(clears + 1)
    expect(terms[0]!.refreshes).toBe(refreshes + 1)
    // ticket 733: only the narrow size goes now; the width comes back once the host confirmed it and the program answered
    expect(transport.resizes).toEqual([['t1', 119, 40]])
    transport.emit('t1', { type: 'data', offset: 1000, data: 'unrelated output before the host applied it' })
    expect(transport.resizes).toHaveLength(1)
    transport.emit('t1', { type: 'resized', cols: 119, rows: 40 })
    expect(transport.resizes).toHaveLength(1)
    transport.emit('t1', { type: 'data', offset: 2000, data: '\x1b[2Jrepaint at 119' })
    expect(transport.resizes).toEqual([['t1', 119, 40], ['t1', 120, 40]])
    // the host-known size is the real one again: the next refit at 120x40 sends nothing
    reg.fitAndSync('t1')
    expect(transport.resizes).toHaveLength(2)
  })
  it('IDX-733 redraw: a program that stays quiet gets its width back after nudgeMaxMs; a second Redraw meanwhile adds nothing', async () => {
    await reg.attach(box(), params)
    transport.resizes.length = 0
    vi.useFakeTimers()
    try {
      expect(reg.redraw('t1')).toBe(true)
      expect(reg.redraw('t1')).toBe(true)
      expect(transport.resizes).toEqual([['t1', 119, 40]])
      vi.advanceTimersByTime(TERMINAL.recovery.nudgeMaxMs - 1)
      expect(transport.resizes).toHaveLength(1)
      vi.advanceTimersByTime(1)
      expect(transport.resizes).toEqual([['t1', 119, 40], ['t1', 120, 40]])
    } finally { vi.useRealTimers() }
  })
  it('IDX-733 redraw: a real size change during the nudge wins, and the nudge then sends nothing', async () => {
    await reg.attach(box(), params)
    transport.resizes.length = 0
    vi.useFakeTimers()
    try {
      reg.redraw('t1')
      fits[0]!.next = { cols: 100, rows: 30 }
      reg.fitAndSync('t1')
      expect(transport.resizes).toEqual([['t1', 119, 40], ['t1', 100, 30]])
      transport.emit('t1', { type: 'resized', cols: 119, rows: 40 })
      transport.emit('t1', { type: 'resized', cols: 100, rows: 30 })
      transport.emit('t1', { type: 'data', offset: 3000, data: 'x' })
      vi.advanceTimersByTime(TERMINAL.recovery.nudgeMaxMs)
      expect(transport.resizes).toHaveLength(2)
    } finally { vi.useRealTimers() }
  })
  it('IDX-181 redraw: a terminal not on screen in this window is left alone', async () => {
    const c = box()
    await reg.attach(c, params)
    transport.resizes.length = 0
    c.remove()
    expect(reg.redraw('t1')).toBe(false)
    expect(reg.redraw('nope')).toBe(false)
    expect(reg.redrawVisible()).toBe(0)
    expect(transport.resizes).toEqual([])
  })
  it('IDX-181 inspect: xterm size, host size, and attachment (for the live scatter check)', async () => {
    expect(reg.inspect('t1')).toBeNull()
    await reg.attach(box(), params)
    expect(reg.inspect('t1')).toMatchObject({ cols: 120, rows: 40, hostCols: 120, hostRows: 40, attached: true, alt: false })
  })
})

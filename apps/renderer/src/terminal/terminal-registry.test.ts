// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TerminalDataEvent, TerminalOpenParamsInput, TerminalOpenResult } from '@idx/protocol'
import { TerminalRegistry, type FitLike, type XtermLike } from './terminal-registry.js'
import type { TerminalTransport } from './transport.js'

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
  listeners = new Map<string, (e: TerminalDataEvent) => void>()
  async open(p: TerminalOpenParamsInput): Promise<TerminalOpenResult> {
    this.opens.push(p)
    if (this.fail) throw new Error('spawn failed')
    return { terminalId: p.terminalId ?? 'x', replay: '', replayEnd: 0, cols: p.cols, rows: p.rows, reattached: false, ...this.result }
  }
  write(id: string, d: string): void { this.writes.push([id, d]) }
  resize(id: string, c: number, r: number): void { this.resizes.push([id, c, r]) }
  close(): void {}
  onData(id: string, cb: (e: TerminalDataEvent) => void) { this.listeners.set(id, cb); return () => { this.listeners.delete(id) } }
  emit(e: TerminalDataEvent): void { this.listeners.get(e.terminalId)?.(e) }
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
    transport.emit({ terminalId: 't1', offset: 1, data: 'bcde' })
    transport.emit({ terminalId: 't1', offset: 0, data: 'ab' })
    transport.emit({ terminalId: 't1', offset: 5, data: 'f' })
    expect(terms[0]?.written).toEqual(['abc', 'de', 'f'])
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
  it('prints an exit notice', async () => {
    await reg.attach(box(), params)
    transport.emit({ terminalId: 't1', exit: { exitCode: 2 } })
    expect(terms[0]?.written.at(-1)).toContain('exited with code 2')
  })
})

void vi

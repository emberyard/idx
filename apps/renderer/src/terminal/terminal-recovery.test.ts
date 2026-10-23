// @vitest-environment jsdom
// IDX-462: a stale terminal surface repairs itself (focus, visibility, wake, display change, shown again, chat switch,
// context loss) and on demand (Redraw terminal).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TERMINAL } from '@idx/protocol/config'
import { createRendererLoader, webglContextLost, type WebglLike } from './renderer-addon.js'
import { installRecoveryTriggers, type TriggerEnv } from './recovery-triggers.js'
import { TerminalRegistry, type FitLike, type RendererLike, type XtermLike } from './terminal-registry.js'
import type { TerminalStreamEvent, TerminalTransport } from './transport.js'

class FakeGl implements WebglLike {
  lost: (() => void) | undefined; disposed = false
  onContextLoss(cb: () => void): void { this.lost = cb }
  dispose(): void { this.disposed = true }
}
const host = () => ({ refreshed: 0, rows: 24, loadAddon() {}, refresh() { this.refreshed++ } })

describe('renderer loader: context loss and rebuild (IDX-462)', () => {
  it('a lost context is rebuilt with a new addon, up to the cap, then the terminal stays on DOM', () => {
    const made: FakeGl[] = []; let t = 0
    const load = createRendererLoader({ maxWebgl: 4, make: () => { const g = new FakeGl(); made.push(g); return g }, now: () => t, maxAutoRebuilds: 2, autoRebuildWindowMs: 1000 })
    const r = load(host())
    const first = made[0]!; first.lost?.(); first.lost?.() // a second event from the already replaced addon is ignored
    expect(made).toHaveLength(2); expect(r.mode).toBe('webgl')
    made.at(-1)!.lost?.()
    expect(made).toHaveLength(3); expect(r.mode).toBe('webgl')
    made.at(-1)!.lost?.() // third loss within the window: give up
    expect(made).toHaveLength(3); expect(r.mode).toBe('dom'); expect(r.rebuilds).toBe(2)
    expect(made.every((g) => g.disposed)).toBe(true)
  })
  it('losses spread over more than the window are each rebuilt', () => {
    const made: FakeGl[] = []; let t = 0
    const load = createRendererLoader({ maxWebgl: 4, make: () => { const g = new FakeGl(); made.push(g); return g }, now: () => t, maxAutoRebuilds: 1, autoRebuildWindowMs: 1000 })
    const r = load(host())
    made.at(-1)!.lost?.(); t = 5000; made.at(-1)!.lost?.()
    expect(r.mode).toBe('webgl'); expect(made).toHaveLength(3)
  })
  it('rebuild() replaces the addon (new context, new atlas), refreshes, and keeps the slot count', () => {
    const made: FakeGl[] = []
    const load = createRendererLoader({ maxAutoRebuilds: 2, autoRebuildWindowMs: 60000, maxWebgl: 1, make: () => { const g = new FakeGl(); made.push(g); return g } })
    const h = host(); const r = load(h)
    r.rebuild()
    expect(made).toHaveLength(2); expect(made[0]!.disposed).toBe(true); expect(made[1]!.disposed).toBe(false)
    expect(r.mode).toBe('webgl'); expect(r.rebuilds).toBe(1); expect(h.refreshed).toBe(1)
    expect(load(host()).mode).toBe('dom') // still exactly one slot used
  })
  it('rebuild() from DOM mode tries WebGL again; a released handle is not revived', () => {
    let fail = true
    const load = createRendererLoader({ maxAutoRebuilds: 2, autoRebuildWindowMs: 60000, maxWebgl: 2, make: () => { if (fail) throw new Error('no webgl'); return new FakeGl() } })
    const r = load(host()); expect(r.mode).toBe('dom')
    fail = false; r.rebuild(); expect(r.mode).toBe('webgl')
    r.release(); r.rebuild(); expect(r.mode).toBe('dom')
  })
  it('lost() asks the probe, and only while WebGL is active', () => {
    let gone = false
    const load = createRendererLoader({ maxAutoRebuilds: 2, autoRebuildWindowMs: 60000, maxWebgl: 1, make: () => new FakeGl(), probe: () => gone })
    const r = load(host()); expect(r.lost()).toBe(false)
    gone = true; expect(r.lost()).toBe(true)
    r.release(); expect(r.lost()).toBe(false)
  })
  it('webglContextLost reads gl.isContextLost() of the terminal canvases', () => {
    const el = document.createElement('div'); const c = document.createElement('canvas'); el.appendChild(c)
    const gl = { isContextLost: () => false }
    c.getContext = (() => gl) as unknown as typeof c.getContext
    expect(webglContextLost(el)).toBe(false)
    gl.isContextLost = () => true
    expect(webglContextLost(el)).toBe(true)
    expect(webglContextLost(undefined)).toBe(false)
    c.getContext = (() => { throw new Error('x') }) as unknown as typeof c.getContext
    expect(webglContextLost(el)).toBe(false)
  })
})

class Term implements XtermLike {
  cols = 80; rows = 24; element: HTMLElement | undefined; options = {}
  atlasClears = 0; refreshes = 0
  open(p: HTMLElement): void { const el = document.createElement('div'); p.appendChild(el); this.element = el }
  write(): void {}
  onData() { return { dispose: () => {} } }
  refresh(): void { this.refreshes++ }
  clearTextureAtlas(): void { this.atlasClears++ }
  dispose(): void {}
  loadAddon(): void {}
}
class Fit implements FitLike {
  constructor(readonly term: Term) {}
  proposeDimensions() { return { cols: 100, rows: 30 } }
  fit(): void { this.term.cols = 100; this.term.rows = 30 }
}
const transport: TerminalTransport = {
  async open(p: { terminalId?: string; cols: number; rows: number }) { return { terminalId: p.terminalId ?? 'x', replay: '', replayEnd: 0, cols: p.cols, rows: p.rows, reattached: false } },
  write() {}, resize() {}, close() {}, async rerun() {},
  onEvent(_id: string, _cb: (e: TerminalStreamEvent) => void) { return () => {} },
} as unknown as TerminalTransport
const params = { terminalId: 't1', projectId: 'p', cwd: '/p', cols: 80, rows: 24 }
const box = () => { const d = document.createElement('div'); document.body.appendChild(d); return d }

class FakeRenderer implements RendererLike {
  mode: 'webgl' | 'dom' = 'webgl'; rebuilds = 0; isLost = false
  release(): void {}
  rebuild(): void { this.rebuilds++; this.isLost = false }
  lost(): boolean { return this.isLost }
}

let term: Term; let renderer: FakeRenderer; let reg: TerminalRegistry
beforeEach(() => {
  document.body.innerHTML = ''
  renderer = new FakeRenderer()
  reg = new TerminalRegistry({ transport, createTerminal: () => { term = new Term(); return { term, fit: new Fit(term) } }, loadRenderer: () => renderer, fontsReady: async () => {} })
})
afterEach(() => { vi.unstubAllGlobals() })

describe('registry recovery (IDX-462)', () => {
  it('recover (light): clears the atlas and refreshes all rows, no renderer rebuild', async () => {
    await reg.attach(box(), params)
    const c = term.atlasClears; const r = term.refreshes
    expect(reg.recover('t1', 'focus')).toBe(true)
    expect(term.atlasClears).toBe(c + 1); expect(term.refreshes).toBe(r + 1); expect(renderer.rebuilds).toBe(0)
    expect(reg.inspect('t1')).toMatchObject({ lastRepaint: 'focus', renderer: 'webgl', rendererLost: false })
  })
  it('recover rebuilds the renderer when asked, and on its own when the context is lost', async () => {
    await reg.attach(box(), params)
    reg.recover('t1', 'wake', true)
    expect(renderer.rebuilds).toBe(1)
    renderer.isLost = true
    reg.recover('t1', 'focus')
    expect(renderer.rebuilds).toBe(2) // light trigger, but the probe said lost
    expect(reg.inspect('t1')?.rebuilds).toBe(2)
  })
  it('manual Redraw always rebuilds the renderer and repaints', async () => {
    await reg.attach(box(), params)
    const c = term.atlasClears
    expect(reg.redraw('t1')).toBe(true)
    expect(renderer.rebuilds).toBe(1); expect(term.atlasClears).toBe(c + 1)
    expect(reg.inspect('t1')?.lastRepaint).toBe('manual')
  })
  it('chat switch (re-attach to another container) repaints and rebuilds a lost renderer', async () => {
    await reg.attach(box(), params)
    const c = term.atlasClears
    await reg.attach(box(), params)
    expect(term.atlasClears).toBe(c + 1); expect(renderer.rebuilds).toBe(0)
    renderer.isLost = true
    await reg.attach(box(), params)
    expect(renderer.rebuilds).toBe(1)
    expect(reg.inspect('t1')?.lastRepaint).toBe('attach')
  })
  it('recoverVisible repaints only terminals on screen', async () => {
    const c = box()
    await reg.attach(c, params)
    expect(reg.recoverVisible('focus')).toBe(1)
    c.remove()
    expect(reg.recoverVisible('focus')).toBe(0)
    expect(reg.recover('t1', 'focus')).toBe(false)
    expect(reg.recover('nope', 'focus')).toBe(false)
  })
  it('a terminal that was hidden and shows again repaints (panel show / hide)', async () => {
    let cb: ((l: Array<{ isIntersecting: boolean }>) => void) | undefined
    vi.stubGlobal('IntersectionObserver', class { constructor(f: typeof cb) { cb = f } observe() {} disconnect() {} })
    await reg.attach(box(), params)
    const c = term.atlasClears
    cb?.([{ isIntersecting: true }]) // first sighting: nothing to repair
    expect(term.atlasClears).toBe(c)
    cb?.([{ isIntersecting: false }])
    cb?.([{ isIntersecting: true }])
    expect(term.atlasClears).toBe(c + 1)
    expect(reg.inspect('t1')?.lastRepaint).toBe('shown')
  })
})

type Listener = () => void
function fakeEnv() {
  const listeners = new Map<string, Set<Listener>>()
  const target = (prefix: string) => ({
    addEventListener: (n: string, f: Listener) => { (listeners.get(prefix + n) ?? listeners.set(prefix + n, new Set()).get(prefix + n)!).add(f) },
    removeEventListener: (n: string, f: Listener) => { listeners.get(prefix + n)?.delete(f) },
  })
  const mqs: Array<{ q: string; fire: () => void; subs: Set<Listener> }> = []
  let now = 0; let dpr = 2
  const timers: Array<{ at: number; fn: () => void; every?: number; id: number }> = []; let id = 0
  const env = {
    win: { ...target('w:'), devicePixelRatio: dpr, matchMedia: (q: string) => { const subs = new Set<Listener>(); mqs.push({ q, subs, fire: () => subs.forEach((f) => f()) }); return { addEventListener: (_n: string, f: Listener) => subs.add(f), removeEventListener: (_n: string, f: Listener) => subs.delete(f) } } },
    doc: { ...target('d:'), visibilityState: 'visible' as DocumentVisibilityState },
    now: () => now,
    setTimeout: (fn: () => void, ms: number) => { timers.push({ at: now + ms, fn, id: ++id }); return id },
    clearTimeout: (i: unknown) => { const k = timers.findIndex((t) => t.id === i); if (k >= 0) timers.splice(k, 1) },
    setInterval: (fn: () => void, ms: number) => { timers.push({ at: now + ms, fn, every: ms, id: ++id }); return id },
    clearInterval: (i: unknown) => { const k = timers.findIndex((t) => t.id === i); if (k >= 0) timers.splice(k, 1) },
  }
  return {
    env: env as unknown as TriggerEnv, mqs,
    emit: (k: string) => listeners.get(k)?.forEach((f) => f()),
    setDpr: (v: number) => { dpr = v; (env.win as { devicePixelRatio: number }).devicePixelRatio = v },
    listenerCount: () => [...listeners.values()].reduce((n, s) => n + s.size, 0),
    /** Jumps the clock by `ms` in one go (a sleep when large); due timers run once, in order. */
    advance(ms: number) {
      now += ms
      for (const t of timers.filter((x) => x.at <= now).sort((a, b) => a.at - b.at)) {
        if (!timers.includes(t)) continue
        if (t.every) t.at = now + t.every; else timers.splice(timers.indexOf(t), 1)
        t.fn()
      }
    },
  }
}
const cfg = TERMINAL.recovery

describe('recovery triggers (IDX-462)', () => {
  let calls: Array<[string, boolean | undefined]>; let stop: () => void; let f: ReturnType<typeof fakeEnv>
  beforeEach(() => {
    calls = []; f = fakeEnv()
    stop = installRecoveryTriggers({ recoverVisible: (r, h) => { calls.push([r, h]); return 1 } }, cfg, f.env)
  })
  it('window focus: one light repaint after the settle delay', () => {
    f.emit('w:focus'); expect(calls).toEqual([])
    f.advance(cfg.settleMs); expect(calls).toEqual([['focus', false]])
  })
  it('page visible again repaints; hidden does not', () => {
    ;(f.env.doc as { visibilityState: string }).visibilityState = 'hidden'; f.emit('d:visibilitychange'); f.advance(cfg.settleMs)
    expect(calls).toEqual([])
    ;(f.env.doc as { visibilityState: string }).visibilityState = 'visible'; f.emit('d:visibilitychange'); f.advance(cfg.settleMs)
    expect(calls).toEqual([['visible', false]])
  })
  it('a burst becomes one repaint; a heavy reason wins', () => {
    f.emit('w:focus'); f.emit('d:visibilitychange'); f.mqs.at(-1)!.fire()
    f.advance(cfg.settleMs)
    expect(calls).toEqual([['display', true]])
  })
  it('system wake: a heartbeat that arrives far too late rebuilds the renderer', () => {
    f.advance(cfg.heartbeatMs); f.advance(cfg.settleMs); expect(calls).toEqual([]) // normal ticks do nothing
    f.advance(cfg.wakeGapMs + 5000); f.advance(cfg.settleMs)
    expect(calls).toEqual([['wake', true]])
  })
  it('display / devicePixelRatio change: rebuilds, and re-arms the query for the new ratio', () => {
    expect(f.mqs[0]!.q).toBe('(resolution: 2dppx)')
    f.setDpr(1); f.mqs[0]!.fire(); f.advance(cfg.settleMs)
    expect(calls).toEqual([['display', true]])
    expect(f.mqs.at(-1)!.q).toBe('(resolution: 1dppx)')
    f.setDpr(2); f.mqs.at(-1)!.fire(); f.advance(cfg.settleMs)
    expect(calls.at(-1)).toEqual(['display', true])
  })
  it('uninstall removes every listener and timer', () => {
    stop()
    expect(f.listenerCount()).toBe(0)
    f.emit('w:focus'); f.advance(cfg.wakeGapMs * 3)
    expect(calls).toEqual([])
  })
})

import type { TerminalDataEvent, TerminalOpenParamsInput } from '@idx/protocol'
import type { TerminalTransport } from './transport.js'
import type { TerminalAppearance } from './xterm-appearance.js'

export interface XtermLike {
  readonly cols: number
  readonly rows: number
  readonly element: HTMLElement | undefined
  open(parent: HTMLElement): void
  write(data: string): void
  onData(cb: (d: string) => void): { dispose(): void }
  refresh(start: number, end: number): void
  clearTextureAtlas(): void
  dispose(): void
  loadAddon(a: never): void
  options: { theme?: unknown; fontFamily?: string | undefined; fontSize?: number | undefined }
}
export interface FitLike { fit(): void; proposeDimensions(): { cols: number; rows: number } | undefined }
export interface RegistryDeps {
  transport: TerminalTransport
  createTerminal(): { term: XtermLike; fit: FitLike }
  loadRenderer(term: XtermLike): { release(): void }
  fontsReady(): Promise<void>
}

interface Entry {
  id: string
  term: XtermLike
  fit: FitLike
  root: HTMLDivElement
  lease: number
  ready: boolean
  opening: Promise<void> | null
  replayEnd: number
  queued: TerminalDataEvent[]
  lastSent: { cols: number; rows: number } | null
  cleanup: Array<() => void>
}

/**
 * One xterm per terminal id for the life of the window (Yantra Bug #10: two mounts fought over one element).
 * INVARIANT (Yantra root-cause bug, known-bugs.md 2026-08-25): fit() is called ONLY in fitAndSync(), and the
 * PTY is resized ONLY in syncPtySize(). pty-resize-invariant.test.ts enforces this at the source level.
 */
export class TerminalRegistry {
  readonly #deps: RegistryDeps
  readonly #entries = new Map<string, Entry>()
  #nextLease = 1

  constructor(deps: RegistryDeps) { this.#deps = deps }

  has(id: string): boolean { return this.#entries.has(id) }

  async attach(container: HTMLElement, p: TerminalOpenParamsInput & { terminalId: string }): Promise<{ terminalId: string; lease: number }> {
    let e = this.#entries.get(p.terminalId)
    if (!e) { e = this.#create(p.terminalId); this.#entries.set(e.id, e) }
    const lease = this.#mount(e, container)
    e.opening ??= this.#openRemote(e, p)
    try {
      await e.opening
    } catch (err) {
      this.#forget(e)
      throw err
    }
    this.fitAndSync(e.id)
    return { terminalId: e.id, lease }
  }

  detach(id: string, lease: number): void {
    const e = this.#entries.get(id)
    if (!e || e.lease !== lease) return
    e.root.remove()
  }

  fitAndSync(id: string): void {
    const e = this.#entries.get(id)
    if (!e || !e.root.isConnected) return
    const dims = e.fit.proposeDimensions()
    if (!dims || dims.cols < 2 || dims.rows < 1) return
    e.fit.fit()
    this.#syncPtySize(e)
  }

  applyAppearance(a: TerminalAppearance): void {
    for (const e of this.#entries.values()) {
      e.term.options.theme = a.theme
      if (a.fontFamily !== undefined) e.term.options.fontFamily = a.fontFamily
      if (a.fontSize !== undefined) e.term.options.fontSize = a.fontSize
      this.fitAndSync(e.id) // font changes cell size → new cols/rows
    }
  }

  dispose(id: string): void {
    const e = this.#entries.get(id)
    if (!e) return
    this.#forget(e)
    this.#deps.transport.close(id)
  }

  #create(id: string): Entry {
    const { term, fit } = this.#deps.createTerminal()
    const root = document.createElement('div')
    root.style.width = '100%'
    root.style.height = '100%'
    const e: Entry = { id, term, fit, root, lease: 0, ready: false, opening: null, replayEnd: 0, queued: [], lastSent: null, cleanup: [] }
    const input = term.onData((d) => this.#deps.transport.write(id, d))
    e.cleanup.push(() => input.dispose())
    return e
  }

  #mount(e: Entry, container: HTMLElement): number {
    if (e.root.parentElement !== container) container.appendChild(e.root) // move, never clone
    if (!e.term.element) {
      e.term.open(e.root)
      const r = this.#deps.loadRenderer(e.term)
      e.cleanup.push(() => r.release())
    } else {
      e.term.clearTextureAtlas() // glyphs rasterized for the old surface (Yantra review §1 item 9)
      e.term.refresh(0, e.term.rows - 1)
    }
    e.lease = this.#nextLease++
    return e.lease
  }

  async #openRemote(e: Entry, p: TerminalOpenParamsInput & { terminalId: string }): Promise<void> {
    await this.#deps.fontsReady()
    this.fitAndSync(e.id) // sizes xterm from the container; PTY sync deferred until open
    const off = this.#deps.transport.onData(e.id, (ev) => { if (e.ready) this.#write(e, ev); else e.queued.push(ev) })
    e.cleanup.push(off)
    const res = await this.#deps.transport.open({ ...p, cols: e.term.cols, rows: e.term.rows })
    if (res.replay) e.term.write(res.replay)
    e.replayEnd = res.replayEnd
    e.lastSent = { cols: res.cols, rows: res.rows }
    e.ready = true
    for (const ev of e.queued.splice(0)) this.#write(e, ev)
    this.#syncPtySize(e) // reattached PTY may live at another window's size
  }

  #syncPtySize(e: Entry): void {
    if (!e.ready) return
    const { cols, rows } = e.term
    if (e.lastSent && e.lastSent.cols === cols && e.lastSent.rows === rows) return
    e.lastSent = { cols, rows }
    this.#deps.transport.resize(e.id, cols, rows)
  }

  #write(e: Entry, ev: TerminalDataEvent): void {
    if (ev.data !== undefined) {
      const start = ev.offset ?? e.replayEnd
      const end = start + ev.data.length
      if (end > e.replayEnd) {
        e.term.write(start < e.replayEnd ? ev.data.slice(e.replayEnd - start) : ev.data)
        e.replayEnd = end
      }
    }
    if (ev.exit) e.term.write(`\r\n[process exited with code ${ev.exit.exitCode}]\r\n`)
  }

  #forget(e: Entry): void {
    for (const c of e.cleanup.splice(0)) c()
    e.term.dispose()
    e.root.remove()
    this.#entries.delete(e.id)
  }
}

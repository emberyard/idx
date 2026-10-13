import type { TerminalOpenParamsInput, TerminalOpenResult } from '@idx/protocol/schemas'

/** ticket 69: a tab restored after a relaunch (old output shown dimmed above a fresh shell) and what it ran before. */
export type RestoredInfo = NonNullable<TerminalOpenResult['restored']>
import type { TerminalStreamEvent, TerminalTransport } from './transport.js'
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
  focus?(): void
  loadAddon(a: never): void
  options: { theme?: unknown; fontFamily?: string | undefined; fontSize?: number | undefined }
  /** ticket 115: keys xterm would otherwise send as-is (false = handled here). Optional for test doubles. */
  attachCustomKeyEventHandler?(h: (e: KeyboardEvent) => boolean): void
}

/**
 * ticket 115: what the terminal needs from the app for files: a dropped file's path, and the clipboard image saved to a file
 * (Claude Code reads an image path typed or pasted into its prompt as an image).
 */
export interface FileDeps {
  pathForFile(file: File): string
  saveClipboardImage(): Promise<string | null>
}

/** A path as a shell word, escaped like iTerm/Terminal.app do for a dropped file (`a\ b.png`). */
export function shellEscapePath(p: string): string {
  return p.replace(/([ '"\\$`!#&|;(){}[\]<>?*~\t])/g, '\\$1')
}

/** Shift+Enter: ESC CR, which Claude Code (and zsh) read as a newline without sending. */
export const SHIFT_ENTER_SEQ = '\x1b\r'
export function shiftEnterHandler(write: (d: string) => void): (e: KeyboardEvent) => boolean {
  return (e) => {
    if (e.key !== 'Enter' || !e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return true
    if (e.type === 'keydown') write(SHIFT_ENTER_SEQ)
    return false
  }
}
export interface FitLike { fit(): void; proposeDimensions(): { cols: number; rows: number } | undefined }
export interface RegistryDeps {
  transport: TerminalTransport
  createTerminal(): { term: XtermLike; fit: FitLike }
  loadRenderer(term: XtermLike): { release(): void }
  fontsReady(): Promise<void>
  /** ticket 115: drag-and-drop paths and image paste (absent = xterm's defaults only). */
  files?: FileDeps | undefined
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
  queued: TerminalStreamEvent[]
  /**
   * The PTY's size as the HOST knows it: from the open result, every `terminal.resized` broadcast (whichever window
   * caused it) and our own resize requests. Never a per-window "last sent" cache: another window may have resized
   * the PTY since, and a refit here must then tell the PTY again (multi-window counter-example, 2026-10-11).
   */
  hostSize: { cols: number; rows: number } | null
  restored: RestoredInfo | undefined
  cleanup: Array<() => void>
}

/**
 * One xterm per terminal id for the life of the window (Yantra Bug #10: two mounts fought over one element).
 * INVARIANT (Yantra root-cause bug, known-bugs.md 2026-08-25): fit() is called ONLY in fitAndSync(), and the
 * PTY is resized ONLY in #syncPtySize(), whenever the local xterm size differs from the HOST-KNOWN size.
 * pty-resize-invariant.test.ts enforces this at the source level; terminal-registry.test.ts covers multi-window.
 */
export class TerminalRegistry {
  readonly #deps: RegistryDeps
  readonly #entries = new Map<string, Entry>()
  #nextLease = 1

  constructor(deps: RegistryDeps) { this.#deps = deps }

  has(id: string): boolean { return this.#entries.has(id) }

  async attach(container: HTMLElement, p: TerminalOpenParamsInput & { terminalId: string }): Promise<{ terminalId: string; lease: number; restored?: RestoredInfo | undefined }> {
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
    return { terminalId: e.id, lease, ...(e.restored ? { restored: e.restored } : {}) }
  }

  /** ticket 69: Run again / Resume for a restored tab. The host plans the launch (a handoff pauses its chat first). */
  async rerun(id: string): Promise<void> {
    const e = this.#entries.get(id)
    if (e) e.restored = undefined
    await this.#deps.transport.rerun(id)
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

  /** Closes the terminal for good. The host is told even when this window never mounted it (a tab never shown). */
  dispose(id: string): void {
    const e = this.#entries.get(id)
    if (e) this.#forget(e)
    this.#deps.transport.close(id)
  }

  #create(id: string): Entry {
    const { term, fit } = this.#deps.createTerminal()
    const root = document.createElement('div')
    root.style.width = '100%'
    root.style.height = '100%'
    const e: Entry = { id, term, fit, root, lease: 0, ready: false, opening: null, replayEnd: 0, queued: [], hostSize: null, restored: undefined, cleanup: [] }
    const input = term.onData((d) => this.#deps.transport.write(id, d))
    e.cleanup.push(() => input.dispose())
    term.attachCustomKeyEventHandler?.(shiftEnterHandler((d) => this.#deps.transport.write(id, d)))
    const files = this.#deps.files
    if (files) {
      // Capture phase on our own root: xterm's canvas and textarea never see a file drop or an image-only paste.
      const isFiles = (ev: DragEvent): boolean => ev.dataTransfer?.types.includes('Files') === true
      const over = (ev: DragEvent): void => { if (isFiles(ev)) { ev.preventDefault(); ev.stopPropagation(); if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'copy' } }
      const drop = (ev: DragEvent): void => {
        if (!isFiles(ev)) return
        ev.preventDefault()
        ev.stopPropagation()
        const paths = Array.from(ev.dataTransfer?.files ?? []).map((f) => files.pathForFile(f)).filter((p) => p.length > 0)
        if (paths.length > 0) this.#deps.transport.write(id, `${paths.map(shellEscapePath).join(' ')} `)
        term.focus?.()
      }
      const paste = (ev: ClipboardEvent): void => {
        const cd = ev.clipboardData
        if (!cd || cd.getData('text/plain')) return // text: xterm pastes it (bracketed)
        if (!Array.from(cd.items).some((i) => i.kind === 'file' && i.type.startsWith('image/'))) return
        ev.preventDefault()
        ev.stopPropagation()
        void files.saveClipboardImage().then((p) => { if (p) this.#deps.transport.write(id, `${shellEscapePath(p)} `) }, () => {})
      }
      root.addEventListener('dragover', over, true)
      root.addEventListener('drop', drop, true)
      root.addEventListener('paste', paste, true)
      e.cleanup.push(() => { root.removeEventListener('dragover', over, true); root.removeEventListener('drop', drop, true); root.removeEventListener('paste', paste, true) })
    }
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
    const off = this.#deps.transport.onEvent(e.id, (ev) => {
      if (ev.type === 'resized') { e.hostSize = { cols: ev.cols, rows: ev.rows }; return } // applies even before ready
      if (ev.type === 'exit' && ev.closed === true) { if (this.#entries.get(e.id) === e) this.#forget(e); return } // closed elsewhere
      if (e.ready) this.#write(e, ev); else e.queued.push(ev)
    })
    e.cleanup.push(off)
    const res = await this.#deps.transport.open({ ...p, cols: e.term.cols, rows: e.term.rows })
    if (res.replay) e.term.write(res.replay)
    e.replayEnd = res.replayEnd
    e.restored = res.restored
    e.hostSize = { cols: res.cols, rows: res.rows } // newer than any resized event received before the response
    e.ready = true
    for (const ev of e.queued.splice(0)) this.#write(e, ev)
    this.#syncPtySize(e) // reattached PTY may live at another window's size
  }

  #syncPtySize(e: Entry): void {
    if (!e.ready) return
    const { cols, rows } = e.term
    if (e.hostSize && e.hostSize.cols === cols && e.hostSize.rows === rows) return
    e.hostSize = { cols, rows }
    this.#deps.transport.resize(e.id, cols, rows)
  }

  #write(e: Entry, ev: TerminalStreamEvent): void {
    if (ev.type === 'data') {
      const end = ev.offset + ev.data.length
      if (end > e.replayEnd) {
        e.term.write(ev.offset < e.replayEnd ? ev.data.slice(e.replayEnd - ev.offset) : ev.data)
        e.replayEnd = end
      }
    } else if (ev.type === 'exit') {
      e.term.write(`\r\n[process exited with code ${ev.exitCode ?? 'unknown'}]\r\n`)
    }
  }

  #forget(e: Entry): void {
    for (const c of e.cleanup.splice(0)) c()
    e.term.dispose()
    e.root.remove()
    this.#entries.delete(e.id)
  }
}

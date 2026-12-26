import type { TerminalOpenParamsInput, TerminalOpenResult } from '@idx/protocol/schemas'

/** ticket 69: a tab restored after a relaunch (old output shown dimmed above a fresh shell) and what it ran before. */
export type RestoredInfo = NonNullable<TerminalOpenResult['restored']>
import { bufferText, readLines, selectionText, type BufferLike, type CopiedText, type CopyScope, type ReadOptions } from './copy-text.js'
import { RpcErrorCode } from '@idx/protocol/rpc'
import { FOLDER_DROP, RUN_SHELL, START_OVER, TERMINAL, TERMINAL_RESET, RESYNC } from '@idx/protocol/config'
import { registerSource } from '../store/resync.js'
import type { TerminalStreamEvent, TerminalTransport } from './transport.js'
import type { TerminalCtx } from './file-links.js'
import type { TerminalAppearance } from './xterm-appearance.js'
import { shellPayload } from './shell-payload.js'
import { clampRows, visibleHeight } from './visible-rows.js'

export interface XtermLike {
  readonly cols: number
  readonly rows: number
  readonly element: HTMLElement | undefined
  /** ticket 1663: lowers the rows when some are out of sight. Optional for test doubles. */
  resize?(cols: number, rows: number): void
  open(parent: HTMLElement): void
  write(data: string): void
  onData(cb: (d: string) => void): { dispose(): void }
  refresh(start: number, end: number): void
  clearTextureAtlas(): void
  dispose(): void
  focus?(): void
  loadAddon(a: never): void
  options: { theme?: unknown; fontFamily?: string | undefined; fontSize?: number | undefined; scrollback?: number | undefined }
  /** ticket 115: keys xterm would otherwise send as-is (false = handled here). Optional for test doubles. */
  attachCustomKeyEventHandler?(h: (e: KeyboardEvent) => boolean): void
  /** Read-only view of the screen, for `inspect` (live checks) and for copying. Optional for test doubles. */
  readonly buffer?: { readonly active: XtermBuffer; readonly normal?: XtermBuffer; readonly alternate?: XtermBuffer }
  /** ticket 304: the user's selection (xterm joins soft-wrapped rows itself). Optional for test doubles. */
  hasSelection?(): boolean
  /** ticket 319: scroll position changes and output arriving; scrollToBottom. Optional for test doubles. */
  onScroll?(cb: () => void): { dispose(): void }
  onWriteParsed?(cb: () => void): { dispose(): void }
  scrollToBottom?(): void
  /** ticket 321: empties the buffer (scrollback and screen) except the line the cursor is on. */
  clear?(): void
  /** ticket 323: pastes text as the terminal does (bracketed when the program asked for it). */
  paste?(data: string): void
  getSelection?(): string
  selectAll?(): void
  /** Terminal modes the program set; `mouseTrackingMode !== 'none'` = the program has the mouse (plain drag does not select). */
  readonly modes?: { readonly mouseTrackingMode: string; readonly bracketedPasteMode?: boolean }
}

/** The part of xterm's `IBuffer` the app reads (`active`, `normal` and `alternate` share this shape). */
export interface XtermBuffer extends BufferLike {
  readonly type: string
  readonly viewportY: number
  readonly baseY?: number
  getLine(y: number): { readonly length: number; readonly isWrapped: boolean; translateToString(trimRight?: boolean): string; getCell(x: number): { getChars(): string; getWidth(): number } | undefined } | undefined
}

/** ticket 304: what a copy read from a terminal, plus what the caller needs to explain it. */
export interface TerminalCopyResult extends CopiedText {
  /** The terminal's scrollback was full: older lines had already been dropped. The limit is in `scrollbackLimit`. */
  capped: boolean
  scrollbackLimit: number
  /** A full-screen program (alternate screen) was showing. */
  alt: boolean
}

/** Cells used up to the last printed one (a wide character counts 2), like a line's trimmed length. */
function usedCells(l: { readonly length: number; getCell(x: number): { getChars(): string; getWidth(): number } | undefined }): number {
  for (let x = l.length - 1; x >= 0; x--) { const c = l.getCell(x); if (c && c.getChars() !== '') return x + Math.max(1, c.getWidth()) }
  return 0
}

/** What a live check can see of one terminal: xterm's size, the size the host's PTY has, and the visible rows. */
export interface TerminalInspection { cols: number; rows: number; hostCols: number | null; hostRows: number | null; attached: boolean; alt: boolean; lines: string[]; widths: number[]; renderer: 'webgl' | 'dom' | 'unknown'; rendererLost: boolean; rebuilds: number; repaints: number; lastRepaint: string | null }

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
/** ticket 304: ⌘A selects the whole scrollback (a terminal has no text field for the browser to select in). ticket 1247: it stops the event, so the menu's native Select All stays out. */
export function selectAllHandler(selectAll: () => void): (e: KeyboardEvent) => boolean {
  return (e) => {
    if (e.key.toLowerCase() !== 'a' || !e.metaKey || e.shiftKey || e.ctrlKey || e.altKey) return true
    if (e.type === 'keydown') selectAll()
    // ticket 1247: handled here; the app menu's native Select All must not also run on the terminal's hidden input.
    e.preventDefault()
    return false
  }
}
/** ticket 315: what find needs of xterm's search addon (the default registry wraps the real one and adds colours). */
export interface FindOptions { caseSensitive?: boolean; regex?: boolean; incremental?: boolean }
export interface FindResults { index: number; count: number }
export interface SearchLike {
  findNext(q: string, o?: FindOptions): boolean
  findPrevious(q: string, o?: FindOptions): boolean
  clearDecorations(): void
  onDidChangeResults(cb: (r: { resultIndex: number; resultCount: number }) => void): { dispose(): void }
}
/** ticket 319: is the view at the newest output; `newOutput`: something was printed while it was scrolled up. */
export interface ViewportState { atBottom: boolean; newOutput: boolean }
export interface FitLike { fit(): void; proposeDimensions(): { cols: number; rows: number } | undefined }
/** ticket 462: what the registry needs of a renderer; `rebuild` / `lost` are absent for test doubles and the DOM-only case. */
export interface RendererLike {
  release(): void
  rebuild?(): void
  lost?(): boolean
  readonly mode?: 'webgl' | 'dom'
  resume?(): void
  readonly rebuilds?: number
}
/** ticket 462: why a terminal was repainted (shown in `inspect` for live checks). */
export type RecoverReason = 'attach' | 'shown' | 'focus' | 'visible' | 'wake' | 'display' | 'manual' | 'lost'
export interface RegistryDeps {
  transport: TerminalTransport
  createTerminal(ctx: () => TerminalCtx | undefined): { term: XtermLike; fit: FitLike; search?: SearchLike }
  loadRenderer(term: XtermLike): RendererLike
  fontsReady(): Promise<void>
  /** ticket 115: drag-and-drop paths and image paste (absent = xterm's defaults only). */
  files?: FileDeps | undefined
  /** ticket 322: copy a mouse selection when it is made (Settings ▸ General ▸ Copy on select); `copy` writes the clipboard. */
  copyOnSelect?: { enabled(): boolean; copy(text: string): void } | undefined
  /** ticket 320: the terminal look (theme, font) right now; `restyle()` re-applies it to every terminal. */
  appearance?: (() => TerminalAppearance) | undefined
  /** ticket 316: lines of scrollback a terminal opened now keeps (Settings); also sent to the host for its replay buffer. */
  scrollback?: (() => number) | undefined
}

interface Entry {
  id: string
  term: XtermLike
  fit: FitLike
  root: HTMLDivElement
  lease: number
  ready: boolean
  opening: Promise<void> | null
  /** ticket 1862: bumped when the connection drops; an open started before that is ignored. */
  gen: number
  /** The connection dropped since the last open: open again (now if on screen, else when shown). */
  stale: boolean
  /** An open was sent to a host, so any later one is a restore: the host never runs the launch by itself. */
  sent: boolean
  /** The stream `replayEnd` counts in; undefined until the first result. */
  stream: string | undefined
  opened: boolean
  subscribed: boolean
  /** The process ended (the screen says so): a reconnect does not start another one. */
  exited: boolean
  params: (TerminalOpenParamsInput & { terminalId: string }) | undefined
  replayEnd: number
  queued: TerminalStreamEvent[]
  /** Data chunks waiting for one xterm write (a burst is one parse). */
  paint: string
  paintQueued: boolean
  /**
   * The PTY's size as the HOST knows it: from the open result, every `terminal.resized` broadcast (whichever window
   * caused it) and our own resize requests. Never a per-window "last sent" cache: another window may have resized
   * the PTY since, and a refit here must then tell the PTY again (multi-window counter-example, 2026-10-11).
   */
  hostSize: { cols: number; rows: number } | null
  restored: RestoredInfo | undefined
  search: SearchLike | undefined
  findOpts: { caseSensitive: boolean | undefined; regex: boolean | undefined } | undefined
  findListeners: Set<(r: FindResults | null) => void>
  /** ticket 375: told, with the end of the output as text, whenever output arrives. */
  outputListeners: Set<(tail: string) => void>
  /** ticket 531: told when the process ends, with how long after it was opened (a start that dies at once is a failed start). */
  exitListeners: Set<(x: { code: number | null; sinceOpenMs: number }) => void>
  openedAt: number
  /** The last `START_OVER.tailChars` characters of output (a listener that subscribes late, for example after attach, still sees them). */
  tail: string
  viewListeners: Set<(v: ViewportState) => void>
  view: ViewportState
  cleanup: Array<() => void>
  /** ticket 462: the renderer this terminal loaded (null until first mount). */
  renderer: RendererLike | null
  repaints: number
  lastRepaint: string | null
  /** ticket 462: wasn't on screen at the last look (hidden panel, other tab): becoming visible again repaints. */
  wasVisible: boolean
  /** ticket 733: a Redraw nudge in flight (PTY one column narrower, waiting to give the width back); sees every stream event. */
  nudge?: ((ev: TerminalStreamEvent) => void) | undefined
  /** The cap timer for `nudge`. Cleared on dispose and when a real resize ends the nudge. */
  nudgeTimer?: ReturnType<typeof setTimeout> | undefined
}

/** ticket 1862: what a view is told after its terminal was opened again. */
export type Reopened = { restored: RestoredInfo | undefined } | { error: string }

function listen<T>(map: Map<string, Set<T>>, id: string, cb: T): () => void {
  const set = map.get(id) ?? new Set<T>()
  map.set(id, set.add(cb))
  return () => { set.delete(cb) }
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
  /** ticket 317: project and folder of each terminal this window attached (what relative paths in its output mean). */
  readonly #ctx = new Map<string, TerminalCtx>()
  /** The terminal last attached or focused in this window: where ⌘K and the copy shortcut go. */
  #front: string | null = null
  /** ticket 1862: kept by id, so a view may listen before or after its terminal exists. */
  readonly #reopenListeners = new Map<string, Set<(x: Reopened) => void>>()
  readonly #goneListeners = new Map<string, Set<() => void>>()

  constructor(deps: RegistryDeps) {
    this.#deps = deps
    deps.transport.onConnection?.((s) => {
      if (s === 'closed') for (const e of this.#entries.values()) this.#invalidate(e, false)
    })
    // ticket 1876: after a reconnect the ones on screen are opened again; the others when they are next shown (`attach`).
    registerSource('terminals', () => {
      for (const e of this.#entries.values()) if (e.stale && !e.opening && e.root.isConnected) this.#reopen(e)
    }, RESYNC.priority.onScreen)
  }

  /** ticket 1862: a mounted terminal was opened again after a reconnect. Returns the unsubscribe. */
  onReopen(id: string, cb: (x: Reopened) => void): () => void { return listen(this.#reopenListeners, id, cb) }

  /** ticket 1862: typing reached a terminal the host does not have. Returns the unsubscribe. */
  onGone(id: string, cb: () => void): () => void { return listen(this.#goneListeners, id, cb) }

  /** ticket 1862: Restart on an ended terminal: the next `attach` opens it again (a restore, never a re-run). */
  invalidate(id: string): void {
    const e = this.#entries.get(id)
    if (e) this.#invalidate(e, true)
  }

  #invalidate(e: Entry, evenExited: boolean): void {
    if (!e.params || (e.exited && !evenExited)) return
    e.gen++
    e.stale = true
    e.exited = false
    e.opening = null
    e.ready = false
    e.queued = []
    if (e.nudgeTimer !== undefined) clearTimeout(e.nudgeTimer)
    e.nudgeTimer = undefined
    e.nudge = undefined
  }

  #reopen(e: Entry): void {
    const gen = e.gen
    const current = (): boolean => this.#entries.get(e.id) === e && e.gen === gen
    const tell = (x: Reopened): void => { for (const cb of [...this.#reopenListeners.get(e.id) ?? []]) cb(x) }
    e.opening = this.#openRemote(e, e.params!)
    e.opening.then(() => {
      if (!current() || !e.ready) return
      this.fitAndSync(e.id)
      tell({ restored: e.restored })
    }, (err: unknown) => {
      if (!current()) return
      e.opening = null // Retry opens again
      tell({ error: err instanceof Error ? err.message : String(err) })
    })
  }

  /** ticket 1862: every write goes through here, so a terminal the host has forgotten says so instead of eating keys. */
  #send(id: string, data: string): void {
    const e = this.#entries.get(id)
    const gen = e?.gen
    const ready = e?.ready === true
    const sent = this.#deps.transport.write(id, data)
    sent?.catch((err: unknown) => {
      if (!ready || this.#entries.get(id) !== e || e?.gen !== gen) return
      if ((err as { code?: unknown } | null)?.code !== RpcErrorCode.NotFound) return
      if (e?.exited) return // the screen already ends with "[process exited…]": a card would cover its last output
      for (const cb of [...this.#goneListeners.get(id) ?? []]) cb()
    })
  }

  has(id: string): boolean { return this.#entries.has(id) }

  /** ticket 1962: its process ended, so nothing typed reaches anything. `invalidate` and a new `attach` start it again. */
  exited(id: string): boolean { return this.#entries.get(id)?.exited === true }

  /** ticket 304: the terminal in front: last focused or attached, still on screen in this window; else any that is. */
  front(): string | null {
    const f = this.#front === null ? undefined : this.#entries.get(this.#front)
    if (f?.root.isConnected) return f.id
    let any: string | null = null
    for (const e of this.#entries.values()) if (e.root.isConnected) any = e.id
    return any
  }

  /** ticket 304: is there selected text in this terminal (the "Current selection" item is off without it). */
  hasSelection(id: string): boolean {
    return this.#entries.get(id)?.term.hasSelection?.() === true
  }

  /** ticket 304: the program inside has the mouse (Claude's TUI, tmux, vim): a plain drag goes to it, Option-drag selects. */
  mouseCaptured(id: string): boolean {
    const m = this.#entries.get(id)?.term.modes?.mouseTrackingMode
    return m !== undefined && m !== 'none'
  }

  /** ticket 304: ⌘A in a terminal selects its whole scrollback (xterm does not bind it itself). */
  selectAll(id: string): boolean {
    const e = this.#entries.get(id)
    if (!e?.term.selectAll) return false
    e.term.selectAll()
    return true
  }

  /**
   * ticket 304: the text of a terminal as plain text (see copy-text.ts). Reads in slices so a 50,000-row buffer never blocks
   * the window. null when this window has no such terminal. With a full-screen program showing (alternate screen), the
   * scrollback is the normal buffer followed by what the program has drawn.
   */
  async readText(id: string, scope: CopyScope, o: ReadOptions = {}): Promise<TerminalCopyResult | null> {
    const e = this.#entries.get(id)
    if (!e) return null
    const t = e.term
    const limit = t.options.scrollback ?? 0
    const base = { scrollbackLimit: limit }
    if (scope.kind === 'selection') {
      return { ...selectionText(t.getSelection?.() ?? ''), ...base, capped: false, alt: false }
    }
    const active = t.buffer?.active
    if (!active) return { text: '', lines: 0, chars: 0, ...base, capped: false, alt: false }
    const alt = active.type === 'alternate'
    const opts: ReadOptions = { rows: t.rows, ...o }
    if (scope.kind === 'screen' || !alt) {
      const c = await bufferText(active, scope, opts)
      return { ...c, ...base, capped: scope.kind !== 'screen' && limit > 0 && active.length >= limit + t.rows, alt }
    }
    // A program owns the screen: its own rows come after everything the shell left in the normal buffer.
    const normal = t.buffer?.normal
    const lines = normal ? await readLines(normal, 0, normal.length, opts) : []
    lines.push(...await readLines(active, 0, active.length, opts))
    const picked = scope.kind === 'lastLines' ? lines.slice(-Math.max(1, scope.count)) : lines
    const text = picked.join('\n')
    return { text, lines: picked.length, chars: text.length, ...base, capped: limit > 0 && (normal?.length ?? 0) >= limit + t.rows, alt }
  }

  /** `pending`: the connection dropped while opening; `onReopen` reports when it is open. */
  async attach(container: HTMLElement, p: TerminalOpenParamsInput & { terminalId: string }): Promise<{ terminalId: string; lease: number; restored?: RestoredInfo | undefined; pending?: true }> {
    let e = this.#entries.get(p.terminalId)
    this.#ctx.set(p.terminalId, { id: p.terminalId, projectId: p.projectId, cwd: p.cwd })
    if (!e) { e = this.#create(p.terminalId); this.#entries.set(e.id, e) }
    const lease = this.#mount(e, container)
    e.params = p
    e.opening ??= this.#openRemote(e, p)
    try {
      await e.opening
    } catch (err) {
      this.#forget(e)
      throw err
    }
    this.fitAndSync(e.id)
    return { terminalId: e.id, lease, ...(e.restored ? { restored: e.restored } : {}), ...(e.stale ? { pending: true as const } : {}) }
  }

  /** ticket 69: Run again / Resume for a restored tab. The host plans the launch (a handoff pauses its chat first). */
  async rerun(id: string, again = false): Promise<void> {
    const e = this.#entries.get(id)
    if (e) { e.restored = undefined; e.tail = ''; e.openedAt = Date.now(); e.exited = false }
    await this.#deps.transport.rerun(id, again)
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
    this.#clampRows(e)
    this.#syncPtySize(e)
  }

  /**
   * ticket 1663: after a fit, no row may be out of sight. The fit trusts its parent's height; if an ancestor clips lower than that
   * (a row above took the height, a parent could not shrink), the rows are lowered to what is visible, and the PTY follows
   * through #syncPtySize (xterm rows always equal PTY rows).
   */
  #clampRows(e: Entry): void {
    const screen = e.term.element?.querySelector<HTMLElement>('.xterm-screen')
    if (!screen || !e.term.resize || e.term.rows < 1) return
    const h = screen.getBoundingClientRect().height
    if (!(h > 0)) return
    const cell = h / e.term.rows
    const rows = clampRows(e.term.rows, cell, visibleHeight(screen))
    if (rows !== e.term.rows) e.term.resize(e.term.cols, rows)
  }

  /** Read-only, for live checks (Dev builds expose it as `__idxTerm.inspect`): is xterm's size the PTY's, and what is on screen. */
  inspect(id: string): TerminalInspection | null {
    const e = this.#entries.get(id)
    if (!e) return null
    const b = e.term.buffer?.active
    const lines: string[] = []
    const widths: number[] = []
    if (b) for (let y = 0; y < e.term.rows; y++) { const l = b.getLine(b.viewportY + y); lines.push(l?.translateToString(true) ?? ''); widths.push(l ? usedCells(l) : 0) }
    return { cols: e.term.cols, rows: e.term.rows, hostCols: e.hostSize?.cols ?? null, hostRows: e.hostSize?.rows ?? null, attached: e.root.isConnected, alt: b?.type === 'alternate', lines, widths, renderer: e.renderer?.mode ?? 'unknown', rendererLost: e.renderer?.lost?.() === true, rebuilds: e.renderer?.rebuilds ?? 0, repaints: e.repaints, lastRepaint: e.lastRepaint }
  }

  /**
   * "Redraw terminal" (manual fallback for a screen that looks scattered): refit, repaint every row from the buffer
   * (dropping glyphs rasterized for an older surface or size), then make the program inside repaint itself: the PTY is
   * resized one column narrower and back, which delivers SIGWINCH even when the size did not change. Never touches the
   * buffer or scrollback. Returns false when the terminal is not on screen in this window.
   */
  redraw(id: string): boolean {
    const e = this.#entries.get(id)
    if (!e || !e.root.isConnected) return false
    if (e.nudge) { this.#repaint(e, 'manual', true); return true } // ticket 733: one nudge in flight repaints for this press too
    this.fitAndSync(id)
    this.#repaint(e, 'manual', true)
    this.#syncPtySize(e, true)
    return true
  }

  /**
   * ticket 462: repaint a terminal on screen from its buffer. Light: drop the glyph atlas and refresh every row. Heavy
   * (`rebuild`, or whenever the renderer says its WebGL context is lost): also build a new WebGL renderer, because xterm's
   * clearTextureAtlas() is a no-op in some atlas states (xterm.js issue 6238) and a silently degraded context never
   * announces itself. Never touches the buffer, scrollback or the PTY. false = not on screen in this window.
   */
  recover(id: string, reason: RecoverReason, rebuild = false): boolean {
    const e = this.#entries.get(id)
    if (!e || !e.root.isConnected) return false
    this.#repaint(e, reason, rebuild)
    return true
  }

  /** ticket 462: `recover` for every terminal on screen (window focus, wake, display change). Returns how many were repainted. */
  recoverVisible(reason: RecoverReason, rebuild = false): number {
    let n = 0
    for (const e of this.#entries.values()) if (this.recover(e.id, reason, rebuild)) n++
    return n
  }

  #repaint(e: Entry, reason: RecoverReason, rebuild: boolean): void {
    const r = e.renderer
    if (r?.rebuild && (rebuild || r.lost?.() === true)) r.rebuild()
    e.term.clearTextureAtlas()
    e.term.refresh(0, e.term.rows - 1)
    e.repaints++
    e.lastRepaint = reason
  }

  /** Every terminal on screen in this window (the ⌘K "Redraw terminal" command: it does not need to know which surface). */
  redrawVisible(): number {
    let n = 0
    for (const e of this.#entries.values()) if (this.redraw(e.id)) n++
    return n
  }

  /** ticket 323: Paste from the right-click menu: through xterm, so bracketed paste and the 1 MB chunking behave as for ⌘V. */
  paste(id: string, text: string): void {
    this.#entries.get(id)?.term.paste?.(text)
  }

  /**
   * ticket 541: waits until this terminal's PTY is open here and its shell has printed something (its first prompt), up to `ms`.
   * false = it never got there (no such terminal, or too slow): the caller says so and sends nothing.
   */
  async whenReady(id: string, ms: number): Promise<boolean> {
    const until = Date.now() + ms
    for (;;) {
      const e = this.#entries.get(id)
      if (e?.ready && (e.tail !== '' || e.restored)) return true
      if (Date.now() >= until) return false
      await new Promise((r) => setTimeout(r, RUN_SHELL.readyPollMs))
    }
  }

  /**
   * ticket 541: Run / Paste from a chat's shell block: the text goes to the PTY (see shell-payload.ts), with Return after it when
   * `run`. 'sent' | 'no-shell' (not open here) | 'no-bracketed' (several lines, and this shell would run them one by one).
   */
  sendShell(id: string, text: string, run: boolean): 'sent' | 'no-shell' | 'no-bracketed' {
    const e = this.#entries.get(id)
    if (!e?.ready || e.exited) return 'no-shell'
    const payload = shellPayload(text, { run, bracketed: e.term.modes?.bracketedPasteMode === true })
    if (payload === null) return text.trim() === '' ? 'no-shell' : 'no-bracketed'
    this.#send(id, payload)
    return 'sent'
  }

  /**
   * Ticket 804: Reset terminal. The mode-reset sequences go to the pty only. The screen is not cleared and no shell command runs.
   */
  resetModes(id: string): boolean {
    if (!this.#entries.has(id)) return false
    this.#send(id, TERMINAL_RESET.sequences.join(''))
    return true
  }

  /** ticket 321: Clear terminal: this window's buffer and the host's replay. Never sends anything to the program. */
  clear(id: string): boolean {
    const e = this.#entries.get(id)
    if (!e?.term.clear) return false
    e.term.clear()
    this.#deps.transport.clear?.(id)
    this.clearFind(id)
    this.#viewport(e, false)
    return true
  }

  /** ticket 319: scroll position of the terminal and whether output arrived while scrolled up (drives the Scroll to bottom button). */
  onViewport(id: string, cb: (v: ViewportState) => void): () => void {
    const e = this.#entries.get(id)
    if (!e) return () => {}
    e.viewListeners.add(cb)
    cb(e.view)
    return () => { e.viewListeners.delete(cb) }
  }

  scrollToBottom(id: string): void {
    const e = this.#entries.get(id)
    if (!e) return
    e.term.scrollToBottom?.()
    this.#viewport(e, false)
  }

  #viewport(e: Entry, wrote: boolean): void {
    const b = e.term.buffer?.active
    const atBottom = !b || b.viewportY >= (b.baseY ?? b.viewportY)
    const v: ViewportState = { atBottom, newOutput: !atBottom && (e.view.newOutput || wrote) }
    if (v.atBottom === e.view.atBottom && v.newOutput === e.view.newOutput) return
    e.view = v
    for (const cb of e.viewListeners) cb(v)
  }

  /** ticket 315: puts the keyboard focus in the terminal (Esc in the find bar returns here). */
  focus(id: string): void { this.#entries.get(id)?.term.focus?.() }

  /**
   * ticket 315: find in the whole scrollback (the buffer, not only the screen). `dir`: 'edit' re-searches from the current
   * match as the query is typed; 'next' / 'previous' step. Results (index of the current match, count) go to `onFindResults`
   * listeners. false = nothing matched, or an invalid pattern (never throws).
   */
  find(id: string, query: string, o: FindOptions, dir: 'edit' | 'next' | 'previous'): boolean {
    const e = this.#entries.get(id)
    const s = e?.search
    if (!e || !s) return false
    if (query === '') { s.clearDecorations(); e.findOpts = undefined; this.#emitFind(id, null); return false }
    // xterm's search addon (0.16) compares the new options with themselves, so a changed toggle re-counts nothing: forget the cached search first.
    if (e.findOpts && (e.findOpts.caseSensitive !== o.caseSensitive || e.findOpts.regex !== o.regex)) s.clearDecorations()
    e.findOpts = { caseSensitive: o.caseSensitive, regex: o.regex }
    try {
      return dir === 'previous' ? s.findPrevious(query, { ...o, incremental: false }) : s.findNext(query, { ...o, incremental: dir === 'edit' })
    } catch {
      this.#emitFind(id, { index: -1, count: 0 })
      return false
    }
  }

  /** ticket 315: removes the highlights (the find bar closed or was emptied). */
  clearFind(id: string): void {
    const e = this.#entries.get(id)
    if (e) e.findOpts = undefined
    e?.search?.clearDecorations()
    this.#emitFind(id, null)
  }

  /** ticket 315: results of the last search; null = no search active. Returns the unsubscribe. */
  onFindResults(id: string, cb: (r: FindResults | null) => void): () => void {
    const e = this.#entries.get(id)
    if (!e) return () => {}
    e.findListeners.add(cb)
    return () => { e.findListeners.delete(cb) }
  }

  /**
   * ticket 375: the end of this terminal's output (raw, last `START_OVER.tailChars` characters), now and after every write.
   * Output-based on purpose: the CLI's refusal arrives as text in a shell that keeps running. Returns the unsubscribe.
   */
  onOutput(id: string, cb: (tail: string) => void): () => void {
    const e = this.#entries.get(id)
    if (!e) return () => {}
    e.outputListeners.add(cb)
    if (e.tail !== '') cb(e.tail)
    return () => { e.outputListeners.delete(cb) }
  }

  /** ticket 531: the process ended (a live end only; an end replayed from a restored tab is not told). Returns the unsubscribe. */
  onExit(id: string, cb: (x: { code: number | null; sinceOpenMs: number }) => void): () => void {
    const e = this.#entries.get(id)
    if (!e) return () => {}
    e.exitListeners.add(cb)
    return () => { e.exitListeners.delete(cb) }
  }

  #remember(e: Entry, data: string): void {
    e.tail = (e.tail + data).slice(-START_OVER.tailChars)
    for (const cb of e.outputListeners) cb(e.tail)
  }

  #emitFind(id: string, r: FindResults | null): void {
    for (const cb of this.#entries.get(id)?.findListeners ?? []) cb(r)
  }

  /** ticket 320: the font step (or any look setting) changed: re-read the look and apply it everywhere. */
  restyle(): void {
    const a = this.#deps.appearance?.()
    if (a) this.applyAppearance(a)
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
    const { term, fit, search } = this.#deps.createTerminal(() => this.#ctx.get(id))
    const root = document.createElement('div')
    root.setAttribute(FOLDER_DROP.ownerAttr, 'terminal') // ticket 390: a drop here types the path; the window leaves it alone
    root.style.width = '100%'
    root.style.height = '100%'
    const e: Entry = { id, term, fit, root, lease: 0, ready: false, opening: null, gen: 0, stale: false, sent: false, stream: undefined, opened: false, subscribed: false, exited: false, params: undefined, replayEnd: 0, queued: [], paint: '', paintQueued: false, hostSize: null, restored: undefined, search, findOpts: undefined, findListeners: new Set(), outputListeners: new Set(), exitListeners: new Set(), openedAt: Date.now(), tail: '', viewListeners: new Set(), view: { atBottom: true, newOutput: false }, cleanup: [], renderer: null, repaints: 0, lastRepaint: null, wasVisible: false }
    if (search) {
      const sub = search.onDidChangeResults((r) => this.#emitFind(id, { index: r.resultIndex, count: r.resultCount }))
      e.cleanup.push(() => sub.dispose())
    }
    if (term.onScroll) { const s = term.onScroll(() => this.#viewport(e, false)); e.cleanup.push(() => s.dispose()) }
    if (term.onWriteParsed) { const s = term.onWriteParsed(() => this.#viewport(e, true)); e.cleanup.push(() => s.dispose()) }
    const focusIn = (): void => { this.#front = id }
    root.addEventListener('focusin', focusIn)
    e.cleanup.push(() => root.removeEventListener('focusin', focusIn))
    // ticket 322: the mouse button comes up on a selection: copy it (never while a drag is still going, never an empty one).
    const copyOnSelect = (): void => {
      const c = this.#deps.copyOnSelect
      if (!c?.enabled() || !term.hasSelection?.()) return
      const t = term.getSelection?.() ?? ''
      if (t !== '') c.copy(t)
    }
    root.addEventListener('mouseup', copyOnSelect)
    e.cleanup.push(() => root.removeEventListener('mouseup', copyOnSelect))
    const input = term.onData((d) => this.#send(id, d))
    e.cleanup.push(() => input.dispose())
    const shiftEnter = shiftEnterHandler((d) => this.#send(id, d))
    const selectAll = selectAllHandler(() => { term.selectAll?.() })
    term.attachCustomKeyEventHandler?.((ev) => shiftEnter(ev) && selectAll(ev))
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
        if (paths.length > 0) this.#send(id, `${paths.map(shellEscapePath).join(' ')} `)
        term.focus?.()
      }
      const paste = (ev: ClipboardEvent): void => {
        const cd = ev.clipboardData
        if (!cd || cd.getData('text/plain')) return // text: xterm pastes it (bracketed)
        if (!Array.from(cd.items).some((i) => i.kind === 'file' && i.type.startsWith('image/'))) return
        ev.preventDefault()
        ev.stopPropagation()
        void files.saveClipboardImage().then((p) => { if (p) this.#send(id, `${shellEscapePath(p)} `) }, () => {})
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
      e.renderer = r
      e.cleanup.push(() => r.release())
      this.#watchShown(e)
    } else {
      e.renderer?.resume?.() // ticket 1962: a hidden terminal may have given its WebGL slot away
      this.#repaint(e, 'attach', false) // glyphs rasterized for the old surface (Yantra review §1 item 9); a lost context is rebuilt
    }
    e.lease = this.#nextLease++
    this.#front = e.id
    return e.lease
  }

  /** ticket 462: a terminal that was hidden (closed panel, another tab) and shows again repaints: its surface may have gone stale meanwhile. */
  #watchShown(e: Entry): void {
    if (typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver((list) => {
      const on = list.at(-1)?.isIntersecting === true
      const was = e.wasVisible
      e.wasVisible = on
      if (on && !was && e.ready) this.#repaint(e, 'shown', false)
    })
    e.wasVisible = true // mounted on screen
    io.observe(e.root)
    e.cleanup.push(() => io.disconnect())
  }

  async #openRemote(e: Entry, p: TerminalOpenParamsInput & { terminalId: string }): Promise<void> {
    const gen = e.gen
    const dropped = (): boolean => this.#entries.get(e.id) !== e || e.gen !== gen // disposed, or the connection dropped meanwhile
    await this.#deps.fontsReady()
    if (dropped()) return // do not open a terminal that is gone
    this.fitAndSync(e.id) // sizes xterm from the container; PTY sync deferred until open
    this.#subscribe(e)
    const restore = e.sent
    e.sent = true
    let res: TerminalOpenResult
    try {
      res = await this.#deps.transport.open({ ...p, ...(restore ? { restore: true } : {}), cols: e.term.cols, rows: e.term.rows, ...(e.term.options.scrollback !== undefined ? { scrollbackLines: e.term.options.scrollback } : {}) })
    } catch (err) {
      if (dropped()) return
      throw err
    }
    if (dropped()) return // do not write or resize a forgotten terminal
    this.#replay(e, res)
    e.restored = res.restored
    e.hostSize = { cols: res.cols, rows: res.rows } // newer than any resized event received before the response
    e.ready = true
    e.stale = false
    for (const ev of e.queued.splice(0)) this.#write(e, ev)
    this.#syncPtySize(e) // reattached PTY may live at another window's size
  }

  #subscribe(e: Entry): void {
    if (e.subscribed) return
    e.subscribed = true
    const off = this.#deps.transport.onEvent(e.id, (ev) => {
      e.nudge?.(ev)
      if (ev.type === 'resized') { e.hostSize = { cols: ev.cols, rows: ev.rows }; return } // applies even before ready
      if (ev.type === 'exit' && ev.closed === true) { if (this.#entries.get(e.id) === e) this.#forget(e); return } // closed elsewhere
      if (e.ready) this.#write(e, ev)
      else if (e.opening) e.queued.push(ev)
      else if (ev.type === 'exit') this.#write(e, ev) // waiting to be shown again: its output comes with the replay
    })
    e.cleanup.push(off)
  }

  /**
   * What the screen is missing from an open result. Same stream (same host, the socket dropped): only the part after the last
   * received offset. Another stream (a new host restored it): the screen starts over from the replay.
   */
  #replay(e: Entry, res: TerminalOpenResult): void {
    this.#flushPaint(e)
    const same = e.opened && res.streamId !== undefined && res.streamId === e.stream
    const gap = res.replayEnd - e.replayEnd
    if (same && gap >= 0 && gap <= res.replay.length) {
      if (gap > 0) { const fresh = res.replay.slice(-gap); e.term.write(fresh); this.#remember(e, fresh) }
    } else {
      // RIS goes through the write queue, so it lands after anything still being parsed.
      if (e.opened) e.term.write('\x1bc')
      if (res.replay) e.term.write(res.replay)
      e.tail = res.replay.slice(-START_OVER.tailChars)
      if (e.opened) e.openedAt = Date.now()
    }
    e.opened = true
    e.stream = res.streamId
    e.replayEnd = res.replayEnd
  }

  /**
   * `nudge` (Redraw terminal only): go one column narrower first, so the program gets SIGWINCH at an unchanged size. The width
   * comes back only once the program could have seen the narrow size (ticket 733): the host has confirmed it (`resized` echo) and the
   * program wrote something after that, or `TERMINAL.recovery.nudgeMaxMs` passed. Sending both sizes at once let a busy host apply
   * them in one tick, and a Node TUI that reads the size in its SIGWINCH handler then saw no change and repainted nothing.
   */
  #syncPtySize(e: Entry, nudge = false): void {
    if (!e.ready) return
    const { cols, rows } = e.term
    if (!nudge && e.hostSize && e.hostSize.cols === cols && e.hostSize.rows === rows) return
    const narrow = nudge && cols > 2
    const c = narrow ? cols - 1 : cols
    // A size sent here ends a nudge in flight (that size is what the program needs now); a nudge starts its own wait.
    if (e.nudgeTimer !== undefined) { clearTimeout(e.nudgeTimer); e.nudgeTimer = undefined }
    e.nudge = narrow ? this.#widthBack(e, cols, rows) : undefined
    e.hostSize = { cols: c, rows }
    this.#deps.transport.resize(e.id, c, rows)
  }

  /** ticket 733: the nudge's wait: the real width goes back after the `resized` echo of the narrow size plus output, an exit, or the cap. */
  #widthBack(e: Entry, cols: number, rows: number): (ev: TerminalStreamEvent) => void {
    let confirmed = false
    let timer: ReturnType<typeof setTimeout>
    const restore = (): void => {
      if (e.nudge !== watch) return // ended by a real resize or a dispose
      clearTimeout(timer)
      e.nudgeTimer = undefined
      e.nudge = undefined
      if (this.#entries.get(e.id) === e) this.#syncPtySize(e) // hostSize is the narrow one: sends the real width
    }
    const watch = (ev: TerminalStreamEvent): void => {
      if (ev.type === 'resized') confirmed = ev.cols === cols - 1 && ev.rows === rows
      else if (ev.type === 'data' ? confirmed : true) restore()
    }
    timer = setTimeout(restore, TERMINAL.recovery.nudgeMaxMs)
    e.nudgeTimer = timer
    return watch
  }

  #flushPaint(e: Entry): void {
    e.paintQueued = false
    const data = e.paint
    if (!data) return
    e.paint = ''
    e.term.write(data)
  }

  #write(e: Entry, ev: TerminalStreamEvent): void {
    if (ev.type === 'data') {
      const end = ev.offset + ev.data.length
      if (end > e.replayEnd) {
        const fresh = ev.offset < e.replayEnd ? ev.data.slice(e.replayEnd - ev.offset) : ev.data
        e.replayEnd = end
        this.#remember(e, fresh)
        e.paint += fresh
        if (!e.paintQueued) {
          e.paintQueued = true
          queueMicrotask(() => { if (this.#entries.get(e.id) === e) this.#flushPaint(e) })
        }
      }
    } else if (ev.type === 'exit') {
      e.exited = true
      this.#flushPaint(e)
      e.term.write(`\r\n[process exited with code ${ev.exitCode ?? 'unknown'}]\r\n`)
      for (const cb of [...e.exitListeners]) cb({ code: ev.exitCode ?? null, sinceOpenMs: Date.now() - e.openedAt })
    }
  }

  #forget(e: Entry): void {
    if (e.nudgeTimer !== undefined) clearTimeout(e.nudgeTimer)
    e.nudgeTimer = undefined
    e.nudge = undefined // its timer then finds nothing to restore
    for (const c of e.cleanup.splice(0)) c()
    e.term.dispose()
    e.root.remove()
    this.#entries.delete(e.id)
    this.#ctx.delete(e.id)
    if (this.#front === e.id) this.#front = null
  }
}

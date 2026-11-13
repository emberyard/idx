import type { IBufferRange, ILink, ILinkProvider, Terminal } from '@xterm/xterm'
import { looksLikeFilePath } from '../chat/links'

/** ticket 317: where a terminal belongs (its project and the folder it opened in): relative paths in its output are relative to that. */
export interface TerminalCtx { id: string; projectId: string; cwd: string }

/** A file mentioned in terminal output, with an optional 1-based line and column (`a.ts:12:5`, `a.ts(12,5)`). */
export interface PathHit { start: number; end: number; path: string; line?: number; col?: number }

const PATH_RE = /(?<![\w@./~-])((?:\.{0,2}\/)?(?:[\w@+.,=-]+\/)*[\w@+-][\w@+.,=-]*\.[A-Za-z0-9]{1,8})(?::(\d+)(?::(\d+))?|\((\d+)(?:,(\d+))?\))?(?![\w/])/g

/** Path-shaped runs in one logical line of output. Existence is checked by the caller (a bare `Node.js` is only a link when the file exists). */
export function findFilePaths(text: string): PathHit[] {
  const out: PathHit[] = []
  for (const m of text.matchAll(PATH_RE)) {
    const path = m[1]!.replace(/[.,]+$/, '')
    if (!looksLikeFilePath(path)) continue
    const line = m[2] ?? m[4]
    const col = m[3] ?? m[5]
    const start = m.index
    // The suffix belongs to the link; a trimmed trailing dot or comma does not.
    const end = start + (line !== undefined ? m[0].length : path.length)
    out.push({ start, end, path, ...(line !== undefined ? { line: Number(line) } : {}), ...(col !== undefined ? { col: Number(col) } : {}) })
  }
  return out
}

export interface FileLinkDeps {
  ctx(): TerminalCtx | undefined
  /** Absolute path of a mentioned file, and whether it exists (checked the way chat file links are). */
  resolve(ctx: TerminalCtx, path: string): string
  exists(ctx: TerminalCtx, abs: string): Promise<boolean>
  /** `other`: ⌘ was held (the other way than the Settings choice). */
  open(ctx: TerminalCtx, abs: string, line?: number, col?: number, other?: boolean): void
  /** The file under the pointer (null when it leaves), for the right-click menu. */
  hover?(h: { abs: string; ctx: TerminalCtx; line?: number | undefined; col?: number | undefined } | null): void
}

/** xterm link provider for file paths. Wrapped rows are joined into the logical line the program printed. */
export function fileLinkProvider(term: Terminal, d: FileLinkDeps): ILinkProvider {
  // A newer provideLinks invalidates the one still in flight: xterm only wants the latest callback.
  let seq = 0
  return {
    provideLinks(y, callback) {
      const mine = ++seq
      const done = (links: ILink[] | undefined): void => { if (mine === seq) callback(links) }
      const ctx = d.ctx()
      const buf = term.buffer.active
      if (!ctx) { done(undefined); return }
      let top = y - 1
      while (top > 0 && buf.getLine(top)?.isWrapped) top--
      let bottom = y - 1
      while (buf.getLine(bottom + 1)?.isWrapped) bottom++
      let text = ''
      for (let r = top; r <= bottom; r++) text += buf.getLine(r)?.translateToString(r === bottom) ?? ''
      const hits = findFilePaths(text)
      if (hits.length === 0) { done(undefined); return }
      const cols = term.cols
      const at = (i: number): { x: number; y: number } => ({ x: (i % cols) + 1, y: top + Math.floor(i / cols) + 1 })
      const range = (h: PathHit): IBufferRange => ({ start: at(h.start), end: at(h.end - 1) })
      const wanted = hits.filter((h) => { const r = range(h); return r.start.y <= y && r.end.y >= y })
      void Promise.all(wanted.map(async (h) => {
        const abs = d.resolve(ctx, h.path)
        return (await d.exists(ctx, abs).catch(() => false)) ? { h, abs } : null
      })).then((found) => {
        const links: ILink[] = []
        for (const f of found) {
          if (!f) continue
          const { h, abs } = f
          links.push({
            range: range(h),
            text: text.slice(h.start, h.end),
            decorations: { pointerCursor: true, underline: true },
            // ticket 365: only the primary button opens (a right-click is for the menu and used to open the file as well).
            activate: (e) => { if (e && e.button !== 0) return; d.open(ctx, abs, h.line, h.col, e?.metaKey === true) },
            hover: () => d.hover?.({ abs, ctx, line: h.line, col: h.col }),
            leave: () => d.hover?.(null),
          })
        }
        done(links.length > 0 ? links : undefined)
      }).catch(() => { done(undefined) })
    },
  }
}

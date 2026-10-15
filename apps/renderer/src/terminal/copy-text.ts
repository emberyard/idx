import { TERMINAL_COPY } from '@idx/protocol/config'

/**
 * ticket 304: turning a terminal buffer into the plain text someone can paste. Pure functions over a minimal buffer shape
 * (xterm's `IBuffer`), so they are tested without a terminal and measured on 50,000 rows.
 */

export interface BufferLineLike {
  readonly isWrapped: boolean
  translateToString(trimRight?: boolean): string
}
export interface BufferLike {
  readonly length: number
  readonly viewportY?: number
  getLine(y: number): BufferLineLike | undefined
}

/** What to copy. `lastLines` counts lines the program printed (a wrapped line is one). */
export type CopyScope =
  | { kind: 'scrollback' }
  | { kind: 'screen' }
  | { kind: 'selection' }
  | { kind: 'lastLines'; count: number }

export interface CopiedText {
  text: string
  /** Lines in `text` (a line the terminal wrapped counts once). */
  lines: number
  chars: number
}

// CSI (ESC [ … final), OSC (ESC ] … BEL or ST), two-byte escapes, and the C1 CSI/OSC forms.
// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b[@-Z\\-_]|\u009b[0-?]*[ -/]*[@-~]/g
// Control characters that are never text (tab and newline are kept; CR is dropped with the rest).
// eslint-disable-next-line no-control-regex
const CONTROLS = /[\u0000-\u0008\u000b-\u001f\u007f]/g

/** Removes colour, cursor and title escape sequences and stray control characters. Box-drawing and other text stay. */
export function stripAnsi(s: string): string {
  return s.replace(ANSI, '').replace(CONTROLS, '')
}

const hasEscape = (s: string): boolean => s.includes('\u001b') || /[\u0000-\u0008\u000b-\u001f\u007f\u009b]/.test(s)
const clean = (s: string): string => (hasEscape(s) ? stripAnsi(s) : s)

/** Yields to the window so a large read never holds the UI thread for more than one slice. */
export const yieldToWindow = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 0) })

export interface ReadOptions {
  sliceRows?: number
  yieldFn?: () => Promise<void>
  /** Rows the viewport shows (the `screen` scope reads `viewportY` for this many rows). */
  rows?: number
}

/**
 * Rows `start..end` (end excluded) as the lines the program printed: a row the terminal knows it soft-wrapped
 * (`isWrapped`) is glued to the row before it. A row that continues on the next row keeps its trailing spaces (they were
 * part of the line); the finished line has no trailing spaces. Trailing empty lines are dropped.
 */
export async function readLines(buf: BufferLike, start: number, end: number, o: ReadOptions = {}): Promise<string[]> {
  const slice = o.sliceRows ?? TERMINAL_COPY.sliceRows
  const wait = o.yieldFn ?? yieldToWindow
  const out: string[] = []
  let cur: string | null = null
  for (let y = start; y < end; y++) {
    const line = buf.getLine(y)
    const next = y + 1 < buf.length ? buf.getLine(y + 1) : undefined
    const continues = next?.isWrapped === true && y + 1 < end
    const piece = line ? clean(line.translateToString(!continues)) : ''
    if (line?.isWrapped === true && cur !== null) cur += piece
    else { if (cur !== null) out.push(cur.replace(/[ \t]+$/, '')); cur = piece }
    if ((y - start + 1) % slice === 0) await wait()
  }
  if (cur !== null) out.push(cur.replace(/[ \t]+$/, ''))
  while (out.length > 0 && out[out.length - 1] === '') out.pop()
  return out
}

/** The first row of the line holding row `y` (walks back over soft-wrapped rows). */
function lineStart(buf: BufferLike, y: number): number {
  let s = y
  while (s > 0 && buf.getLine(s)?.isWrapped === true) s--
  return s
}

/** Row where the last `count` printed lines begin, counted from the last non-empty row. */
export function lastLinesStart(buf: BufferLike, count: number): number {
  let last = buf.length - 1
  while (last > 0 && (buf.getLine(last)?.translateToString(true) ?? '') === '' && buf.getLine(last)?.isWrapped !== true) last--
  let y = lineStart(buf, last)
  for (let n = 1; n < count && y > 0; n++) y = lineStart(buf, y - 1)
  return y
}

const asText = (lines: readonly string[]): CopiedText => {
  const text = lines.join('\n')
  return { text, lines: lines.length, chars: text.length }
}

export async function bufferText(buf: BufferLike, scope: Exclude<CopyScope, { kind: 'selection' }>, o: ReadOptions = {}): Promise<CopiedText> {
  switch (scope.kind) {
    case 'scrollback':
      return asText(await readLines(buf, 0, buf.length, o))
    case 'screen': {
      const top = buf.viewportY ?? 0
      return asText(await readLines(buf, top, Math.min(buf.length, top + (o.rows ?? buf.length - top)), o))
    }
    case 'lastLines':
      return asText(await readLines(buf, lastLinesStart(buf, Math.max(1, scope.count)), buf.length, o))
  }
}

/** A selection as the user sees it: line ends normalised, trailing spaces on each line removed. */
export function selectionText(raw: string): CopiedText {
  const lines = clean(raw.replace(/\r\n?/g, '\n')).split('\n').map((l) => l.replace(/[ \t]+$/, ''))
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
  return asText(lines)
}

const compiled = TERMINAL_COPY.secretPatterns.map((p) => ({ id: p.id, re: new RegExp(p.source, 'flags' in p ? p.flags : '') }))
/** Ids of the secret-looking patterns the text matches (empty = none). The text itself is never changed. */
export function findSecrets(text: string): string[] {
  const hits: string[] = []
  for (const p of compiled) if (p.re.test(text)) hits.push(p.id)
  return hits
}

export function formatCount(n: number): string {
  return n.toLocaleString('en-US')
}

/** "1,204 lines · 58,311 characters" */
export function sizeSummary(c: CopiedText): string {
  return `${formatCount(c.lines)} ${c.lines === 1 ? 'line' : 'lines'} · ${formatCount(c.chars)} characters`
}

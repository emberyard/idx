import { VIEWER } from '@idx/protocol/config-viewer';
import { insideProject } from '../../chat/links';

const T = VIEWER.text;
/** How a file is named in the message box: `@path`, relative inside the project. */
export const atPath = (root: string, abs: string): string => `@${insideProject(root, abs) ?? abs}`;
const clockOf = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

export const askFile = (at: string): string => T.file(at);
export const askTime = (at: string, seconds: number): string => (seconds >= 1 ? T.time(at, clockOf(seconds)) : T.file(at));

/** The source lines a selection covers: from the numbered lines on screen, else by finding its first and last words in the source. */
export function linesOf(range: Range, body: HTMLElement, source: string | null): { from: number; to: number } | null {
  const el = (n: Node): Element | null => (n instanceof Element ? n : n.parentElement);
  const a = el(range.startContainer); const b = el(range.endContainer);
  const numbered = (x: Element | null): number | null => { const l = x?.closest<HTMLElement>('[data-line]'); return l ? Number(l.dataset['line']) || null : null; };
  const na = numbered(a); const nb = numbered(b);
  if (na && nb) return { from: na, to: nb };
  const code = body.querySelector('.code-html');
  if (code && a && b && code.contains(a) && code.contains(b)) {
    const lines = [...code.querySelectorAll('.line')];
    const i = lines.indexOf(a.closest('.line')!); const j = lines.indexOf(b.closest('.line')!);
    if (i >= 0 && j >= 0) return { from: i + 1, to: j + 1 };
  }
  if (source === null) return null;
  const said = range.toString().split('\n').map((s) => s.trim()).filter((s) => s.length >= VIEWER.lineLookupMin);
  const rows = source.split('\n');
  const from = said.length > 0 ? rows.findIndex((r) => r.includes(said[0]!)) : -1;
  if (from < 0) return null;
  const last = said.at(-1)!;
  const to = rows.findIndex((r, i) => i >= from && r.includes(last));
  return { from: from + 1, to: (to < 0 ? from : to) + 1 };
}

export function askSelection(at: string, text: string, lines: { from: number; to: number } | null): string {
  const cut = text.length > VIEWER.quoteChars ? `${text.slice(0, VIEWER.quoteChars).trimEnd()}\u2026` : text;
  const quoted = cut.split('\n').map((l) => `> ${l}`).join('\n');
  return `${lines ? T.lines(at, lines.from, lines.to) : T.selection(at)}\n${quoted}\n\n`;
}

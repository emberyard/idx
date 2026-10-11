import { COMPOSER } from '#config';

/** Smart paste: what a plain-text paste becomes. */
export type PasteKind = { kind: 'inline' } | { kind: 'text' } | { kind: 'paths'; paths: string[] };

/** Lines as an editor counts them: a single trailing newline does not start a new line. */
const lineCount = (text: string): number => text.replace(/\r?\n$/, '').split('\n').length;

/** `file:///Users/a%20b/x.png` → `/Users/a b/x.png`; `~/x` stays for the caller to reject (no home in the renderer). */
function asAbsolutePath(line: string): string | null {
  const t = line.trim().replace(/^(['"])(.*)\1$/, '$2');
  if (t.startsWith('file://')) {
    try { return decodeURIComponent(new URL(t).pathname); } catch { return null; }
  }
  // Shell-escaped spaces from Terminal (`/a\ b`) are unescaped.
  if (t.startsWith('/') && !t.startsWith('//') && t.length > 1 && !/\s\s/.test(t)) return t.replace(/\\ /g, ' ');
  return null;
}

/** Every non-blank line is an absolute path or file URL (and there are not too many): those paths, else null. */
export function pastedPaths(text: string): string[] | null {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0 || lines.length > COMPOSER.pastePathsMaxLines) return null;
  const paths = lines.map(asAbsolutePath);
  return paths.every((p): p is string => p !== null) ? [...new Set(paths)] : null;
}

export function classifyPaste(text: string): PasteKind {
  const paths = pastedPaths(text);
  if (paths) return { kind: 'paths', paths };
  if (text.length > COMPOSER.pasteInlineMaxChars || lineCount(text) > COMPOSER.pasteInlineMaxLines) return { kind: 'text' };
  return { kind: 'inline' };
}

/** A backtick fence longer than any run inside the text, so pasted code (even with its own fences) stays intact. */
export function fenceFor(text: string): string {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  return '`'.repeat(Math.max(3, longest + 1));
}

/** The message Claude receives: what was typed, then each pasted block verbatim in its own fence. */
export function composeMessage(body: string, pasted: readonly { text: string }[]): string {
  if (pasted.length === 0) return body;
  const blocks = pasted.map((p, i) => {
    const fence = fenceFor(p.text);
    const label = pasted.length > 1 ? `Pasted text ${i + 1}:` : 'Pasted text:';
    return `${label}\n${fence}\n${p.text.replace(/\n$/, '')}\n${fence}`;
  });
  return [body, ...blocks].filter(Boolean).join('\n\n');
}

export function pasteSummary(text: string): { lines: number; preview: string } {
  const first = text.split('\n').find((l) => l.trim()) ?? '';
  const preview = first.trim().length > COMPOSER.pastePreviewChars ? `${first.trim().slice(0, COMPOSER.pastePreviewChars)}…` : first.trim();
  return { lines: lineCount(text.replace(/\n$/, '')), preview };
}

/** Inserts `insert` over the selection [start, end) and returns the new value and caret. */
export function spliceText(value: string, start: number, end: number, insert: string): { text: string; caret: number } {
  return { text: `${value.slice(0, start)}${insert}${value.slice(end)}`, caret: start + insert.length };
}

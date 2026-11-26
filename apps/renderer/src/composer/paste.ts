import { COMPOSER, PASTE_CHIP } from '#config';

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
  return { lines: lineCount(text), preview };
}

/** Inserts `insert` over the selection [start, end) and returns the new value and caret. */
export function spliceText(value: string, start: number, end: number, insert: string): { text: string; caret: number } {
  return { text: `${value.slice(0, start)}${insert}${value.slice(end)}`, caret: start + insert.length };
}

/** A pasted block read back out of a sent message. */
export interface SentBlock { text: string; lines: number; preview: string }
export interface SentSplit {
  /** What was typed (the pasted blocks removed). */
  body: string;
  blocks: SentBlock[];
  /** Whatever follows the last block (the host may add its own lines after the typed text and pasted blocks). */
  tail: string;
}

/**
 * ticket 346: the inverse of `composeMessage`. A sent message is the typed text followed by `Pasted text:` blocks, each in a fence longer
 * than any backtick run inside it, so the closing fence is the first line that is exactly the opening one. Null when the message
 * carries no such block (the text is shown as it is). The pasted blocks are contiguous; anything after the last one is the tail.
 */
export function splitSentText(text: string): SentSplit | null {
  if (!text.includes('Pasted text')) return null;
  const re = /(^|\n\n)Pasted text(?: \d+)?:\n(`{3,})\n([\s\S]*?)\n\2(?=\n\n|$)/g;
  const blocks: SentBlock[] = [];
  let bodyEnd = -1;
  let expect = -1;
  for (const m of text.matchAll(re)) {
    const at = m.index ?? 0;
    // Blocks must be contiguous from the first one to the end of the message.
    if (bodyEnd === -1) bodyEnd = at; else if (at !== expect) return null;
    expect = at + m[0].length;
    const inner = m[3] ?? '';
    blocks.push({ text: inner, ...pasteSummary(inner) });
  }
  if (blocks.length === 0) return null;
  return { body: text.slice(0, bodyEnd), blocks, tail: text.slice(expect).trim() };
}

/**
 * What a sent message was made of, to put back in the message box: the typed text and each long paste (a chip again), never the
 * serialised "Pasted text:" + fence form. Sending that draft again composes the same message.
 */
export function draftPartsOf(sent: string): { text: string; pasted: string[] } {
  const split = splitSentText(sent);
  if (!split) return { text: sent, pasted: [] };
  const text = [split.body, split.tail].filter((x) => x.trim()).join('\n\n');
  return { text, pasted: split.blocks.map((x) => x.text) };
}

/** A long message with no marked paste (read back from a terminal chat, or sent by an older version): the part shown while folded, or null when it is short. */
export function foldedLongText(text: string): { shown: string; lines: number } | null {
  const lines = text.replace(/\r?\n$/, '').split('\n');
  if (lines.length <= COMPOSER.userFoldLines && text.length <= COMPOSER.pasteInlineMaxChars) return null;
  const byLines = lines.slice(0, PASTE_CHIP.fold.previewLines).join('\n');
  const shown = byLines.length > PASTE_CHIP.fold.previewChars ? `${byLines.slice(0, PASTE_CHIP.fold.previewChars).trimEnd()}\u2026` : byLines;
  return { shown, lines: lines.length };
}

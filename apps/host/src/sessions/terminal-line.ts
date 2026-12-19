/**
 * IDX-1847: the last line of a terminal screen, made safe to show as quoted text. Terminal output is not ours: it can carry escape
 * sequences and invisible, joining or right-to-left characters that reorder or hide text. The screen is split into lines FIRST, each
 * line loses its escape sequences (an unterminated one ends at its own line), and then only an allow-list survives: letters, marks,
 * numbers, punctuation, symbols and the plain space. Letters that draw nothing (Hangul fillers, the grapheme joiner and the like) go too.
 * It is shown only as text in its own labelled block, never inside a sentence.
 */
const OSC = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?/g;
const DCS = /\x1b[PX^_][^\x1b]*(?:\x1b\\)?/g;
const CSI = /\x1b\[[0-?]*[ -/]*[@-~]/g;
const ESC2 = /\x1b[ -~]?/g;
const ALLOWED = /[\p{L}\p{M}\p{N}\p{P}\p{S} ]/u;
/** Characters in the allowed classes that still draw nothing or reorder text. */
const INVISIBLE = /[\u034f\u115f\u1160\u17b4\u17b5\u180b-\u180f\u3164\uffa0\ufe00-\ufe0f\u{e0100}-\u{e01ef}]/u;

function cleanLine(raw: string): string {
  const noEsc = raw.replace(OSC, '').replace(DCS, '').replace(CSI, '').replace(ESC2, '');
  let out = '';
  for (const ch of noEsc) if (ALLOWED.test(ch) && !INVISIBLE.test(ch)) out += ch;
  return out.trim();
}

/** The whole screen as clean lines (split first, sanitized one by one). */
export function cleanScreenLines(screen: string): string[] {
  return screen.split(/\r\n|[\r\n\u2028\u2029\u0085\v\f]/).map(cleanLine);
}

/** The newest non-empty line of a screen, cleaned and clipped; undefined when nothing printable is left. */
export function lastScreenLine(screen: string, max: number): string | undefined {
  const lines = cleanScreenLines(screen);
  for (let i = lines.length - 1; i >= 0; i--) {
    const t = lines[i]!;
    if (t.length > 0) return [...t].slice(0, max).join('');
  }
  return undefined;
}

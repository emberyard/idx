/**
 * IDX-1662: the bytes a phone's message becomes when it is typed into a chat's Claude terminal. One bracketed paste (so a several-line
 * message is one prompt, never run line by line), then Return written apart by the caller (Claude Code reads text and Return in one chunk
 * as a paste, same as the restart note, IDX-422). Every control character is stripped first: an ESC could end the paste early and type
 * the rest as keys. Same rules as the renderer's `terminal/shell-payload.ts` (that file is not importable from the host).
 */
export const PASTE_START = '\x1b[200~';
export const PASTE_END = '\x1b[201~';

/** Newlines as \n, trailing space removed, control characters (ESC, DEL, C1, line/paragraph separators) and invisible direction marks dropped. */
export function cleanPasteText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g, '')
    .replace(/\s+$/, '');
}

/** The paste to write, or null when nothing is left to type. */
export function pastePayload(text: string): string | null {
  const t = cleanPasteText(text);
  return t === '' ? null : PASTE_START + t + PASTE_END;
}

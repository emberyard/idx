/**
 * IDX-1847: the last line of a terminal screen, made safe to show as quoted text. Terminal output is not ours: it can carry escape
 * sequences, control characters and right-to-left / invisible format characters that reorder or hide text. All of it is dropped; what is
 * left is plain printable text, clipped to `max` characters. It is shown only as text in its own labelled block, never inside a sentence.
 */
const OSC = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?/g;
const DCS = /\x1b[PX^_][^\x1b]*(?:\x1b\\)?/g;
const CSI = /\x1b\[[0-?]*[ -/]*[@-~]/g;
const ESC2 = /\x1b[ -~]?/g;
const BAD = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\ufeff]/g;

export function cleanTerminalText(raw: string): string {
  return raw.replace(OSC, '').replace(DCS, '').replace(CSI, '').replace(ESC2, '');
}

/** The newest non-empty line of a screen, cleaned and clipped; undefined when nothing printable is left. */
export function lastScreenLine(screen: string, max: number): string | undefined {
  const cleaned = cleanTerminalText(screen);
  for (const l of cleaned.split(/\r?\n/).reverse()) {
    const t = l.replace(BAD, '').trim();
    if (t.length > 0) return t.slice(0, max);
  }
  return undefined;
}

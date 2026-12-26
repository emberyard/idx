/**
 * IDX-1592 (native Chat): the answer buttons keep their whole label. A pair (Deny / Allow, Skip / Send answer) sits side by side only when
 * both words fit on one line at the person's text size; otherwise each button takes the full row, one under the other. Pure, so the
 * screen and its test share one rule. Widths are an estimate of a 17 pt semibold label (about 9.5 pt per character at the default size).
 */
export interface AnswerFit { width: number; labels: readonly string[]; fontScale: number; gap: number; pad: number }
const CHAR_PT = 9.5;

export function stackAnswers(f: AnswerFit): boolean {
  if (f.width <= 0 || f.labels.length < 2) return false;
  const need = f.labels.map((l) => l.length * CHAR_PT * f.fontScale + f.pad * 2);
  const total = need.reduce((a, b) => a + b, 0) + f.gap * (f.labels.length - 1);
  return total > f.width;
}

/**
 * Ticket 2039: the message box's one row while a request waits: +, "Send after answer", the mic, and Send in words ("Deny and send"). Where they do
 * not all fit, Send gets narrower, then the + steps aside (an answer carries no picture), and where that is not enough "Send after answer" is only
 * on a long press of Send (ticket 2050). Widths are an estimate of 15 pt labels, a little wide on purpose.
 */
const WAY_PT = 7.4;
const SEND_PT = 8.3;
export interface BoxRow { attach: boolean; tight: boolean; after: boolean }
export function boxRow(o: { width: number; after: string; send: string; fontScale: number; target: number; gap: number; pad: number; padTight: number }): BoxRow {
  const after = o.after.length * WAY_PT * o.fontScale + o.gap;
  const send = o.send.length * SEND_PT * o.fontScale;
  const rest = after + o.gap + o.target + o.gap + send;
  if (rest + o.target + o.pad * 2 <= o.width) return { attach: true, tight: false, after: true };
  if (rest + o.pad * 2 <= o.width) return { attach: false, tight: false, after: true };
  if (rest + o.padTight * 2 <= o.width) return { attach: false, tight: true, after: true };
  return { attach: true, tight: true, after: false };
}

/**
 * Ticket 2050: whether the mode and the model stand beside the + with every letter ("Run without asking", "Opus 5.5"). `end` is what follows them on
 * the row in words (Send that names its action); empty = the round Send. Else they take a line of their own: a word is never cut.
 */
export function wordsFitRow(o: { width: number; words: readonly string[]; arrow: number; end: string; fontScale: number; target: number; gap: number; pad: number }): boolean {
  const words = o.words.reduce((n, w) => n + w.length * WAY_PT * o.fontScale + o.arrow, 0) + o.gap * Math.max(0, o.words.length - 1);
  const send = o.end ? o.end.length * SEND_PT * o.fontScale + o.pad * 2 : o.target;
  return o.target + o.gap + words + o.gap + o.target + o.gap + send <= o.width;
}

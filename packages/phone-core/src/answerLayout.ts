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
 * not all fit, Send gets narrower, then the + steps aside (an answer carries no picture), and where that is not enough the other way to send stands
 * over the text. Widths are an estimate of 15 pt labels, a little wide on purpose.
 */
const WAY_PT = 7.4;
const SEND_PT = 8.3;
export interface BoxRow { attach: boolean; tight: boolean; afterAbove: boolean }
export function boxRow(o: { width: number; after: string; send: string; fontScale: number; target: number; gap: number; pad: number; padTight: number }): BoxRow {
  const after = o.after.length * WAY_PT * o.fontScale + o.gap;
  const send = o.send.length * SEND_PT * o.fontScale;
  const rest = after + o.gap + o.target + o.gap + send;
  if (rest + o.target + o.pad * 2 <= o.width) return { attach: true, tight: false, afterAbove: false };
  if (rest + o.pad * 2 <= o.width) return { attach: false, tight: false, afterAbove: false };
  if (rest + o.padTight * 2 <= o.width) return { attach: false, tight: true, afterAbove: false };
  return { attach: true, tight: true, afterAbove: true };
}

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

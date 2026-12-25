/**
 * ticket 2024: a chat table on a phone is never cut at the right edge. Its columns wrap to fit the room; when even the longest words cannot
 * stand side by side the caller stacks each row instead. Pure, in points; widths are estimates for the thread's table text.
 */
export interface TableCell { /** Characters in the longest cell of the column. */ longest: number; /** Characters in its longest unbroken word. */ word: number }

const MIN = 72;
const MAX = 280;
/** About one character of running text, and of a word that must not break (a header is semibold). */
const CHAR_PT = 10;
const WORD_PT = 9;
/** A longer word gets a wrap chance anyway. */
const WORD_MOST = 24;

/** The width of each column, together no more than `room`; null = they do not fit side by side. */
export function fitColumns(cols: readonly TableCell[], room: number, pad: number, fontScale = 1): number[] | null {
  const floor = cols.map((c) => Math.max(MIN, Math.ceil(Math.min(c.word, WORD_MOST) * WORD_PT * fontScale + pad)));
  const want = cols.map((c, i) => Math.max(floor[i]!, Math.min(MAX * fontScale, Math.round(c.longest * CHAR_PT * fontScale + pad))));
  const sum = (a: readonly number[]): number => a.reduce((x, y) => x + y, 0);
  if (sum(want) <= room) return want;
  if (sum(floor) > room) return null;
  const share = (room - sum(floor)) / (sum(want) - sum(floor));
  return want.map((w, i) => Math.floor(floor[i]! + (w - floor[i]!) * share));
}

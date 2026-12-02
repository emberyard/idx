import { ACTIVITY_TABS } from '@idx/protocol/config-activity-tabs';
import { limitLeft } from '@idx/protocol/limit-view';
import type { ResetHistory } from '@idx/protocol/observability';

/*
 * ticket 1602: "Used before each reset", worked out from the host's stored-readings answer. Pure. Nothing is guessed: a week with no reading has no
 * row, and a week before the first reading is said to be before it.
 */

const H = ACTIVITY_TABS.history;
const HOUR = 3_600_000;

export interface ResetLine {
  resetsAt: number;
  usedPercent: number;
  /** "at least N%": the last reading was taken more than an hour before the reset, so the week may have ended higher. */
  atLeast: boolean;
  /** How long before the reset the last reading was taken, in words. */
  early: string;
  unusedPercent: number;
}
export interface AccountHistory {
  accountId: string;
  lines: ResetLine[];
  /** Mean share used over the lines (whole points); null with none. */
  average: number | null;
  /** Weeks at or above `highAt`, and weeks under `lowUnder`. */
  high: number;
  low: number;
  /** When the first reading the app holds for this account was taken (ms); null = none. */
  firstReadingAt: number | null;
}

export function earlyWords(ms: number): string {
  if (ms < HOUR) return H.atReset;
  const hours = Math.floor(ms / HOUR);
  return H.before(hours >= 48 ? H.days(Math.floor(hours / 24)) : H.hours(hours));
}

/** Newest first, per account, at most `weeks` ended weeks each; the summary figures are over those lines. */
export function historyOf(h: Pick<ResetHistory, 'rows' | 'firstReadingAt'>, accountIds: readonly string[], weeks: number = H.weeks): AccountHistory[] {
  return accountIds.map((id): AccountHistory => {
    const rows = h.rows.filter((r) => r.accountId === id).sort((a, b) => b.resetsAt - a.resetsAt).slice(0, weeks);
    const lines = rows.map((r): ResetLine => {
      const gap = Math.max(0, r.resetsAt - r.readAt);
      return { resetsAt: r.resetsAt, usedPercent: r.usedPercent, atLeast: gap > H.earlyMs, early: earlyWords(gap), unusedPercent: limitLeft(r.usedPercent) ?? 0 };
    });
    const avg = lines.length === 0 ? null : Math.round(lines.reduce((n, l) => n + l.usedPercent, 0) / lines.length);
    return { accountId: id, lines, average: avg, high: lines.filter((l) => l.usedPercent >= H.highAt).length, low: lines.filter((l) => l.usedPercent < H.lowUnder).length, firstReadingAt: h.firstReadingAt[id] ?? null };
  }).filter((a) => a.lines.length > 0 || a.firstReadingAt !== null);
}

/** The words under an account whose history is shorter than `weeks`: where the readings begin. Null when the full span is covered. */
export function coverageNote(a: AccountHistory, now: number, weeks: number = H.weeks): { since: number } | null {
  const span = weeks * 7 * 86_400_000;
  return a.firstReadingAt !== null && a.firstReadingAt > now - span ? { since: a.firstReadingAt } : null;
}

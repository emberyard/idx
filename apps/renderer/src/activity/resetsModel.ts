import { ACTIVITY_TABS } from '@idx/protocol/config-activity-tabs';
import { limitLeft } from '@idx/protocol/limit-view';
import type { UsageResetRow } from '@idx/protocol/schemas';

/*
 * ticket 1602: "Used before each reset", worked out from the host's stored-readings answer. Pure. Nothing is guessed: a week with no reading has no
 * row, and a week before the first reading is said to be before it.
 */

const H = ACTIVITY_TABS.history;
const HOUR = 3_600_000;

export interface ResetLine {
  resetsAt: number;
  usedPercent: number;
  /** "at least N%": the last reading was taken more than an hour before the reset (the stored flag), so the week may have ended higher. */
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
  /** The oldest week the stored history holds for this account (ms); null = none. */
  firstAt: number | null;
}

export function earlyWords(ms: number): string {
  if (ms < HOUR) return H.atReset;
  const hours = Math.floor(ms / HOUR);
  return H.before(hours >= 48 ? H.days(Math.floor(hours / 24)) : H.hours(hours));
}

/**
 * Newest first, per account, at most `weeks` ended weeks each; the summary figures are over those lines. Rows come from the host's stored reset history
 * (`usage.resets`); a week whose readings carried no percent is left out (never a made-up figure).
 */
export function historyOf(rows: readonly UsageResetRow[], accountIds: readonly string[], weeks: number = H.weeks): AccountHistory[] {
  return accountIds.map((id): AccountHistory => {
    const mine = rows.filter((r) => r.accountId === id).sort((a, b) => b.resetAt - a.resetAt);
    const known = mine.filter((r) => r.lastPercent !== null).slice(0, weeks);
    const lines = known.map((r): ResetLine => {
      const used = Math.max(0, Math.min(100, Math.round(r.lastPercent!)));
      return { resetsAt: r.resetAt, usedPercent: used, atLeast: r.atLeast, early: r.lastReadAt === null ? H.atReset : earlyWords(Math.max(0, r.resetAt - r.lastReadAt)), unusedPercent: limitLeft(used) ?? 0 };
    });
    const avg = lines.length === 0 ? null : Math.round(lines.reduce((n, l) => n + l.usedPercent, 0) / lines.length);
    const oldest = mine.length === 0 ? null : mine[mine.length - 1]!;
    return { accountId: id, lines, average: avg, high: lines.filter((l) => l.usedPercent >= H.highAt).length, low: lines.filter((l) => l.usedPercent < H.lowUnder).length, firstAt: oldest === null ? null : oldest.windowStart ?? oldest.resetAt };
  }).filter((a) => a.lines.length > 0);
}

/** The words under an account whose stored history is shorter than `weeks`: where it begins. Null when the full span is there. */
export function coverageNote(a: AccountHistory, weeks: number = H.weeks): { since: number } | null {
  return a.firstAt !== null && a.lines.length < weeks ? { since: a.firstAt } : null;
}

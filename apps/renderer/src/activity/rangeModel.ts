import { COMPACT_TIME, DAY_MS } from '#config';
import { ACTIVITY_TABS } from '@idx/protocol/config-activity-tabs';
import { dayString, parseDay, periodOf, type ActivityFilters } from '../usage/activityModel';

/* ticket 1602: the Activity range, as words and as the days each preset stands for. Pure. */

const MONTHS = COMPACT_TIME.months;
const dm = (d: Date): string => `${d.getDate()} ${MONTHS[d.getMonth()]}`;

/** "4 Nov – 3 Dec 2026". One day: "3 Dec 2026". The year follows each end only when the two ends are in different years. Never abbreviated further. */
export function rangeWords(sinceMs: number, lastMs: number): string {
  const a = new Date(sinceMs);
  const b = new Date(lastMs);
  if (dayString(sinceMs) === dayString(lastMs)) return `${dm(a)} ${a.getFullYear()}`;
  if (a.getFullYear() !== b.getFullYear()) return `${dm(a)} ${a.getFullYear()} – ${dm(b)} ${b.getFullYear()}`;
  return `${dm(a)} – ${dm(b)} ${b.getFullYear()}`;
}

/** The words of the range the page is showing (the last day is the one before an exclusive end, or today). */
export function periodWords(f: ActivityFilters, now: number): string {
  const { sinceMs, untilMs } = periodOf(f, now);
  return rangeWords(sinceMs, (untilMs ?? now + 1) - 1);
}

/** The two days (YYYY-MM-DD) a preset stands for today; All time needs the first record. Null when it cannot be worked out yet. */
export function presetDays(id: string, now: number, first: string, ledgerFirst = ''): readonly [string, string] | null {
  const today = dayString(now);
  const back = (n: number): string => dayString(now - n * DAY_MS);
  switch (id) {
    case 'today': return [today, today];
    case 'week': return [back(6), today];
    case 'month': return [back(29), today];
    case 'thisMonth': { const d = new Date(now); return [dayString(new Date(d.getFullYear(), d.getMonth(), 1).getTime()), today]; }
    case 'all': return Number.isFinite(parseDay(first)) ? [first, today] : null;
    case 'lifetime': return Number.isFinite(parseDay(ledgerFirst)) ? [ledgerFirst, today] : null;
    default: return null;
  }
}

/** "since 12 Sep 2026" for All time; the plain words when the ledger holds nothing. */
export function sinceWords(first: string): string {
  const t = parseDay(first);
  if (!Number.isFinite(t)) return ACTIVITY_TABS.range.sinceUnknown;
  const d = new Date(t);
  return ACTIVITY_TABS.range.since(`${dm(d)} ${d.getFullYear()}`);
}

/** When the typed range is one of the presets exactly, which one; else custom. Used when the person picks days in the calendar that equal a preset. */
export function presetFor(from: string, to: string, now: number, first: string, ledgerFirst = ''): string {
  for (const p of ACTIVITY_TABS.range.presets) {
    if (p.id === 'custom') continue;
    const d = presetDays(p.id, now, first, ledgerFirst);
    if (d && d[0] === from && d[1] === to) return p.id;
  }
  return 'custom';
}

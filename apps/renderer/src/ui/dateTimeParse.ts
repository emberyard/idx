import { DATE_TIME } from '#config';

/** A calendar day and an optional clock. Months are 1–12. `hasTime` is false when the text named a day only. */
export interface When {
  y: number;
  mo: number;
  d: number;
  hh: number;
  mm: number;
  hasTime: boolean;
}

export type DateTimeMode = 'datetime' | 'date';

export interface Bounds {
  min?: string | undefined;
  max?: string | undefined;
}

export type Interpret =
  | { ok: true; when: When; stored: string; outOfRange: boolean }
  | { ok: false };

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'] as const;

const pad2 = (n: number): string => String(n).padStart(2, '0');
const padYear = (n: number): string => String(n).padStart(DATE_TIME.yearWidth, '0');

export function whenToDate(w: When): Date {
  return new Date(w.y, w.mo - 1, w.d, w.hh, w.mm, 0, 0);
}

export function fromDate(d: Date, hasTime = true): When {
  return { y: d.getFullYear(), mo: d.getMonth() + 1, d: d.getDate(), hh: d.getHours(), mm: d.getMinutes(), hasTime };
}

export function toDay(d: Date): string {
  return `${padYear(d.getFullYear())}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function toHm(d: Date): string {
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function stamp(w: When): string {
  return `${toDay(whenToDate(w))}T${pad2(w.hh)}:${pad2(w.mm)}`;
}

export function addDays(d: Date, n: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds());
}

export function addMonths(d: Date, n: number): Date {
  return new Date(d.getFullYear(), d.getMonth() + n, 1);
}

function validYmd(y: number, mo: number, day: number): boolean {
  if (y < 1 || y > DATE_TIME.maxYear) return false;
  if (mo < 1 || mo > DATE_TIME.monthCount) return false;
  if (day < 1) return false;
  const dt = new Date(y, mo - 1, day);
  return dt.getFullYear() === y && dt.getMonth() === mo - 1 && dt.getDate() === day;
}

/** `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm` (local). A date-only value has `hasTime` false. */
export function fromStored(value: string): When | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?$/.exec(value.trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const day = Number(m[3]);
  if (!validYmd(y, mo, day)) return null;
  const hasTime = m[4] !== undefined;
  const hh = hasTime ? Number(m[4]) : 0;
  const mm = hasTime ? Number(m[5]) : 0;
  if (hh > DATE_TIME.dayEndHour || mm > DATE_TIME.dayEndMinute) return null;
  return { y, mo, d: day, hh, mm, hasTime };
}

export function parseDay(iso: string): Date | null {
  const w = fromStored(iso);
  if (!w) return null;
  return new Date(w.y, w.mo - 1, w.d);
}

function monthIndex(word: string): number {
  const w = word.toLowerCase();
  const exact = MONTHS.findIndex((name) => name === w);
  if (exact >= 0) return exact;
  if (w.length < 3) return -1;
  return MONTHS.findIndex((name) => name.startsWith(w));
}

function applyAmPm(hour: number, mer: string): number | null {
  if (hour < 1 || hour > DATE_TIME.noonHour) return null;
  const pm = mer.toLowerCase() === 'pm';
  if (hour === DATE_TIME.noonHour) return pm ? DATE_TIME.noonHour : 0;
  return pm ? hour + DATE_TIME.noonHour : hour;
}

/** A clock needs a colon or am/pm. A bare hour is not a time. Seconds are dropped. */
export function parseClock(text: string): { hh: number; mm: number } | null {
  const t = text.trim();
  const ampm = /^(\d{1,2})(?::(\d{2}))?(?::\d{2})?\s*(am|pm)$/i.exec(t);
  if (ampm) {
    const hh = applyAmPm(Number(ampm[1]), ampm[3]!);
    const mm = ampm[2] !== undefined ? Number(ampm[2]) : 0;
    if (hh === null || mm > DATE_TIME.dayEndMinute) return null;
    return { hh, mm };
  }
  const hm = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(t);
  if (!hm) return null;
  const hh = Number(hm[1]);
  const mm = Number(hm[2]);
  if (hh > DATE_TIME.dayEndHour || mm > DATE_TIME.dayEndMinute) return null;
  return { hh, mm };
}

function parseIso(text: string): When | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[tT ](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(Z|[+-]\d{2}:\d{2})?)?$/.exec(text);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const day = Number(m[3]);
  const zone = m[7];
  if (zone) {
    const abs = new Date(text.replace(/[tT ]/, 'T'));
    if (Number.isNaN(abs.getTime())) return null;
    const when = fromDate(abs, true);
    if (when.y < 1 || when.y > DATE_TIME.maxYear) return null;
    return when;
  }
  if (!validYmd(y, mo, day)) return null;
  if (m[4] === undefined) return { y, mo, d: day, hh: 0, mm: 0, hasTime: false };
  const hh = Number(m[4]);
  const mm = Number(m[5]);
  if (hh > DATE_TIME.dayEndHour || mm > DATE_TIME.dayEndMinute) return null;
  return { y, mo, d: day, hh, mm, hasTime: true };
}

function withClock(day: When, clock: { hh: number; mm: number } | null, forceMorning: boolean): When | null {
  if (clock) return { ...day, hh: clock.hh, mm: clock.mm, hasTime: true };
  if (forceMorning) return { ...day, hh: DATE_TIME.morningHour, mm: 0, hasTime: true };
  return day;
}

function parseRelative(text: string, around: When): When | null {
  const m = /^(today|tomorrow|yesterday|next week)(?: (.+))?$/i.exec(text);
  if (!m) return null;
  const word = m[1]!.toLowerCase();
  const tail = m[2];
  const clock = tail ? parseClock(tail) : null;
  if (tail && !clock) return null;
  const shift = word === 'tomorrow' ? 1 : word === 'yesterday' ? -1 : word === 'next week' ? 7 : 0;
  const moved = addDays(new Date(around.y, around.mo - 1, around.d), shift);
  const day: When = { y: moved.getFullYear(), mo: moved.getMonth() + 1, d: moved.getDate(), hh: 0, mm: 0, hasTime: false };
  return withClock(day, clock, word === 'next week');
}

function parseIn(text: string, around: When): When | null {
  let n = 0;
  let hours = false;
  const one = /^in (an hour|a minute)$/i.exec(text);
  const many = /^in (\d+) (hours?|hrs?|minutes?|mins?)$/i.exec(text);
  if (one) {
    n = 1;
    hours = one[1]!.toLowerCase() === 'an hour';
  } else if (many) {
    n = Number(many[1]);
    if (n < 1) return null;
    hours = /^h/i.test(many[2]!);
  } else return null;
  const ms = (hours ? DATE_TIME.hourMs : DATE_TIME.minuteMs) * n;
  const next = new Date(whenToDate(around).getTime() + ms);
  if (next.getFullYear() < 1 || next.getFullYear() > DATE_TIME.maxYear) return null;
  return fromDate(next, true);
}

function parseNamed(text: string, around: When, order: 'dmy' | 'mdy'): When | null {
  const dmy = /^(\d{1,2})(?:st|nd|rd|th)? ([a-z]+)(?: (\d{4}))?(?: (.+))?$/i.exec(text);
  const mdy = /^([a-z]+) (\d{1,2})(?:st|nd|rd|th)?(?:,)?(?: (\d{4}))?(?: (.+))?$/i.exec(text);
  const m = order === 'dmy' ? dmy : mdy;
  if (!m) return null;
  const monthWord = order === 'dmy' ? m[2]! : m[1]!;
  const dayNum = Number(order === 'dmy' ? m[1] : m[2]);
  const year = m[3] ? Number(m[3]) : around.y;
  const tail = m[4];
  const mo = monthIndex(monthWord) + 1;
  if (mo < 1) return null;
  const clock = tail ? parseClock(tail) : null;
  if (tail && !clock) return null;
  if (!validYmd(year, mo, dayNum)) return null;
  const day: When = { y: year, mo, d: dayNum, hh: 0, mm: 0, hasTime: false };
  return withClock(day, clock, false);
}

/**
 * Read a typed time. Empty and half-finished text return null (the field keeps the stored value).
 * A date-only ISO string is local, not UTC. A zone or `Z` is converted to local parts.
 */
export function parseDateTimeText(text: string, around: When): When | null {
  const clean = text.trim().replace(/\s+/g, ' ');
  if (clean === '') return null;
  if (/^\d{4}-\d{2}-\d{2}(?:\b|[tT ])/.test(clean)) return parseIso(clean);
  const clock = parseClock(clean);
  if (clock) return { ...around, hh: clock.hh, mm: clock.mm, hasTime: true };
  return parseRelative(clean, around) ?? parseIn(clean, around) ?? parseNamed(clean, around, 'dmy') ?? parseNamed(clean, around, 'mdy');
}

/** Apply a parse to `around`. A day with no clock keeps `around`'s clock in datetime mode. Date mode stores the day only. */
export function interpret(text: string, around: When, mode: DateTimeMode, bounds: Bounds = {}): Interpret {
  const parsed = parseDateTimeText(text, around);
  if (!parsed) return { ok: false };
  const when = mode === 'datetime' && !parsed.hasTime ? { ...parsed, hh: around.hh, mm: around.mm, hasTime: true } : parsed;
  const stored = mode === 'date' ? toDay(whenToDate(when)) : stamp(when);
  return { ok: true, when, stored, outOfRange: !withinBounds(stored, mode, bounds.min, bounds.max) };
}

function boundEdge(value: string, edge: 'min' | 'max'): Date | null {
  const w = fromStored(value);
  if (!w) return null;
  if (!w.hasTime) {
    if (edge === 'max') return new Date(w.y, w.mo - 1, w.d, DATE_TIME.dayEndHour, DATE_TIME.dayEndMinute, 0, 0);
    return new Date(w.y, w.mo - 1, w.d, 0, 0, 0, 0);
  }
  return whenToDate(w);
}

/** A date value is in range when its day overlaps the bounds. A time value is compared at its minute. */
export function withinBounds(stored: string, mode: DateTimeMode, min?: string, max?: string): boolean {
  const w = fromStored(stored);
  if (!w) return false;
  const lo = min ? boundEdge(min, 'min') : null;
  const hi = max ? boundEdge(max, 'max') : null;
  if (mode === 'date' || !w.hasTime) {
    const start = new Date(w.y, w.mo - 1, w.d, 0, 0, 0, 0).getTime();
    const end = new Date(w.y, w.mo - 1, w.d, DATE_TIME.dayEndHour, DATE_TIME.dayEndMinute, 0, 0).getTime();
    if (lo && end < lo.getTime()) return false;
    if (hi && start > hi.getTime()) return false;
    return true;
  }
  const t = whenToDate(w).getTime();
  if (lo && t < lo.getTime()) return false;
  if (hi && t > hi.getTime()) return false;
  return true;
}

export function dayInRange(day: string, min?: string, max?: string): boolean {
  return withinBounds(day, 'date', min, max);
}

export function timeAllowed(day: string, hm: string, min?: string, max?: string): boolean {
  return withinBounds(`${day}T${hm}`, 'datetime', min, max);
}

/** Half-hour clocks, plus `selected` when it is off the grid (14:41 still appears). */
export function timeIds(selected: string | null): string[] {
  const perHour = DATE_TIME.minuteMs / DATE_TIME.msPerSecond;
  const total = DATE_TIME.dayHours * perHour;
  const ids: string[] = [];
  for (let m = 0; m < total; m += DATE_TIME.stepMinutes) ids.push(`${pad2(Math.floor(m / perHour))}:${pad2(m % perHour)}`);
  if (selected && parseClock(selected) && !ids.includes(selected)) {
    ids.push(selected);
    ids.sort();
  }
  return ids;
}

export function firstAllowedTime(day: string, min?: string, max?: string): string | null {
  for (const id of timeIds(null)) if (timeAllowed(day, id, min, max)) return id;
  return null;
}

export const QUICK = [
  { id: 'hour', label: 'In 1 hour' },
  { id: 'evening', label: 'This evening' },
  { id: 'morning', label: 'Tomorrow morning' },
  { id: 'week', label: 'Next week' },
] as const;

export type QuickId = (typeof QUICK)[number]['id'];

/** Snooze shortcuts. Evening is 18:00 today when that is at least a minute ahead, otherwise tomorrow. */
export function quickWhen(id: QuickId, now: Date): When {
  if (id === 'hour') return fromDate(new Date(now.getTime() + DATE_TIME.hourMs), true);
  if (id === 'evening') {
    const tonight = new Date(now.getFullYear(), now.getMonth(), now.getDate(), DATE_TIME.eveningHour, 0, 0, 0);
    const use = tonight.getTime() - now.getTime() >= DATE_TIME.eveningLeadMs ? tonight : addDays(tonight, 1);
    return fromDate(use, true);
  }
  const morning = new Date(now.getFullYear(), now.getMonth(), now.getDate(), DATE_TIME.morningHour, 0, 0, 0);
  return fromDate(addDays(morning, id === 'morning' ? 1 : 7), true);
}

export function quickStored(id: QuickId, now: Date): string {
  return stamp(quickWhen(id, now));
}

export function formatWhen(value: string, locale: string, mode: DateTimeMode): string {
  const w = fromStored(value);
  if (!w) return '';
  const dt = whenToDate(w);
  const date = { day: 'numeric', month: 'short', year: 'numeric' } as const;
  if (mode === 'date' || !w.hasTime) return new Intl.DateTimeFormat(locale, date).format(dt);
  return new Intl.DateTimeFormat(locale, { ...date, hour: 'numeric', minute: '2-digit' }).format(dt);
}

export function formatMonth(cursor: Date, locale: string): string {
  return new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(cursor);
}

export function formatDayLong(iso: string, locale: string): string {
  const w = fromStored(iso);
  if (!w) return iso;
  return new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(w.y, w.mo - 1, w.d));
}

export function formatClock(hm: string, locale: string): string {
  const clock = parseClock(hm);
  if (!clock) return hm;
  return new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }).format(new Date(0, 0, 0, clock.hh, clock.mm));
}

type WeekInfo = { firstDay?: number };

/** Sunday is 0. Uses `Intl.Locale` week data when the runtime has it, otherwise Sunday. */
export function weekStartsOn(locale: string): number {
  try {
    const loc = new Intl.Locale(locale) as Intl.Locale & { weekInfo?: WeekInfo; getWeekInfo?: () => WeekInfo };
    const info = typeof loc.getWeekInfo === 'function' ? loc.getWeekInfo() : loc.weekInfo;
    const first = info?.firstDay;
    if (typeof first === 'number' && first >= 1 && first <= 7) return first === 7 ? 0 : first;
  } catch {
    // A locale without week data starts the grid on Sunday.
  }
  return 0;
}

function localSunday(): Date {
  const seed = new Date(0);
  const day = new Date(seed.getFullYear(), seed.getMonth(), seed.getDate());
  while (day.getDay() !== 0) day.setDate(day.getDate() + 1);
  return day;
}

export function weekdayHeads(locale: string, start: number): string[] {
  const fmt = new Intl.DateTimeFormat(locale, { weekday: 'narrow' });
  const sunday = localSunday();
  const heads: string[] = [];
  for (let i = 0; i < 7; i++) heads.push(fmt.format(addDays(sunday, (start + i) % 7)));
  return heads;
}

export interface MonthCell { iso: string | null }

export function monthCells(cursor: Date, weekStart: number): MonthCell[] {
  const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
  const lead = (first.getDay() - weekStart + 7) % 7;
  const count = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const cells: MonthCell[] = [];
  for (let i = 0; i < lead; i++) cells.push({ iso: null });
  for (let day = 1; day <= count; day++) cells.push({ iso: toDay(new Date(first.getFullYear(), first.getMonth(), day)) });
  while (cells.length % 7 !== 0) cells.push({ iso: null });
  return cells;
}

import { LIMIT_VIEW } from './config-limits.js';
import { ACCOUNTS, MODEL_WINDOW_PREFIX, USAGE_READERS, modelScopeOf, usageLimitLabel, usagePercent, type UsageLimitRole } from './config.js';
import type { AccountUsage, UsageWindow } from './schemas/entities.js';

/**
 * THE one place that decides what an account's plan limits say: for each window its figure, its words, its state, its reset and its age.
 * Every surface (Details, the usage bar and panel, the picker, the composer line, Settings, the phone) asks this module; none computes
 * "left" from "used" or formats a reset on its own, so a sentence can never carry a different figure from the bar beside it.
 *
 * Rules: one reading per figure (each window carries the time IT was read; an older one says its age). Unknown is undefined and reads
 * "Not reported", never 0 and never 100. A window is "reached" only on a standing `rejected` verdict, never from a percentage.
 */

export type LimitState = 'ok' | 'near' | 'reached' | 'unknown';
export type LimitDirection = 'used' | 'left';

export interface LimitWindowView {
  id: string;
  role: UsageLimitRole;
  /** The window's name as the vendor calls it, within the glossary ("This week", "5-hour window", "Fable this week"). */
  name: string;
  /** Share used, 0 to 100, rounded once; undefined = not reported. */
  used: number | undefined;
  /** Share left (100 - used); undefined = not reported. */
  left: number | undefined;
  state: LimitState;
  reached: boolean;
  resetsAt: number | undefined;
  /** "in 2 h 5 min" when close, "Fri 03:30" further out; undefined when unknown or past. */
  reset: string | undefined;
  /** When this window's figure was read (epoch ms); undefined = unknown. */
  readAt: number | undefined;
  /** Older than the staleness threshold: show `age` with the figure. */
  stale: boolean;
  /** "as of 12 min ago" when stale, else undefined. */
  age: string | undefined;
  /** The figure was worked out between readings, not reported by the agent. */
  estimated: boolean;
  /** Binds only chats on this model (a per-model weekly window), else undefined. */
  model: string | undefined;
}

export interface AccountLimitView {
  /** Every shown window in the vendor's order. */
  windows: LimitWindowView[];
  /** The window that binds first (a reached one, else the fullest plan window); undefined = nothing reported. */
  tightest: LimitWindowView | undefined;
}

/** The one rounding of a reported share: whole points, never above 100. */
export function limitUsed(points: number | undefined): number | undefined {
  if (points === undefined) return undefined;
  const n = usagePercent(points, 'points');
  return n === undefined ? undefined : Math.min(ACCOUNTS.usage.percent, n);
}

/** The share left of a share used (already rounded by `limitUsed`); undefined stays undefined. */
export function limitLeft(used: number | undefined): number | undefined {
  return used === undefined ? undefined : Math.max(0, ACCOUNTS.usage.percent - used);
}

/** The figure in words, in the surface's direction: "19% left" / "81% used" / "Limit reached" / "Not reported". */
export function limitFigureText(w: Pick<LimitWindowView, 'used' | 'reached'>, direction: LimitDirection): string {
  if (w.reached) return LIMIT_VIEW.copy.reached;
  if (w.used === undefined) return LIMIT_VIEW.copy.notReported;
  return direction === 'left' ? LIMIT_VIEW.copy.left(limitLeft(w.used)!) : LIMIT_VIEW.copy.used(w.used);
}

/** The bare figure ("81%") for a surface whose label already says the direction; "Not reported" when unknown. */
export function limitPercentText(used: number | undefined): string {
  return used === undefined ? LIMIT_VIEW.copy.notReported : LIMIT_VIEW.copy.percent(used);
}

const pad = (n: number): string => String(n).padStart(2, '0');
const sameDay = (a: Date, b: Date): boolean => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/** "03:30" in the device's time zone, 24-hour. */
export function limitClock(at: number): string {
  const d = new Date(at);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * THE reset formatter: a duration when the reset is close ("in 45 min", "in 2 h 5 min"), otherwise a clock time with the day
 * ("Today 23:40", "Tomorrow 03:30", "Fri 03:30", "Fri 4 Dec 03:30"). Undefined when unknown or already past.
 */
export function limitResetText(at: number | undefined, now: number): string | undefined {
  if (at === undefined) return undefined;
  const ms = at - now;
  const mins = Math.round(ms / 60_000);
  if (mins <= 0) return undefined;
  if (ms < LIMIT_VIEW.durationUnderMs) {
    return mins < 60 ? LIMIT_VIEW.copy.inMinutes(mins) : LIMIT_VIEW.copy.inHours(Math.floor(mins / 60), mins % 60);
  }
  return limitClockText(at, now);
}

/** A clock time with the day: "Today 23:40", "Tomorrow 03:30", "Fri 03:30", "Fri 4 Dec 03:30". The one clock form of a limit's time. */
export function limitClockText(at: number, now: number): string {
  const d = new Date(at);
  const n = new Date(now);
  const tomorrow = new Date(n.getFullYear(), n.getMonth(), n.getDate() + 1);
  const day = sameDay(d, n) ? LIMIT_VIEW.copy.today
    : sameDay(d, tomorrow) ? LIMIT_VIEW.copy.tomorrow
    : Math.abs(at - now) > LIMIT_VIEW.dateAfterMs ? `${LIMIT_VIEW.weekdays[d.getDay()]} ${d.getDate()} ${LIMIT_VIEW.months[d.getMonth()]}`
    : LIMIT_VIEW.weekdays[d.getDay()]!;
  return `${day} ${limitClock(at)}`;
}

/** "12 min" / "3 h" / "2 days": how old a reading is. */
export function limitAgeText(ms: number): string {
  const mins = Math.max(1, Math.round(ms / 60_000));
  if (mins < 60) return LIMIT_VIEW.copy.age.minutes(mins);
  const hours = Math.round(mins / 60);
  if (hours < 48) return LIMIT_VIEW.copy.age.hours(hours);
  return LIMIT_VIEW.copy.age.days(Math.round(hours / 24));
}

/** Does a window bind this chat's model? A per-model window binds only its own model; an unknown model is not bound by it. */
export function limitApplies(id: string, model?: string | null): boolean {
  const scope = modelScopeOf(id);
  return scope === undefined ? true : !!model && model.toLowerCase().includes(scope);
}

/**
 * A window is "reached" only on a genuine `rejected` verdict that still stands: not covered by extra usage, not information-only,
 * for this chat's model, before its reset (or, with no reset time, within `rejectionNoResetMs` of being reported).
 */
export function limitReached(w: UsageWindow, now: number, model?: string | null): boolean {
  if (w.status !== 'rejected' || w.covered || ACCOUNTS.usage.infoOnly.includes(w.id) || !limitApplies(w.id, model)) return false;
  if (w.resetsAt !== undefined) return w.resetsAt > now;
  return w.statusAt !== undefined && now - w.statusAt < ACCOUNTS.usage.rejectionNoResetMs;
}

const titleCase = (slug: string): string => slug.replace(/_/g, ' ').split(' ').filter(Boolean)
  .map((w, i) => (w.toLowerCase() === 'gpt' ? 'GPT' : i > 0 && ['and', 'of', 'the'].includes(w.toLowerCase()) ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1))).join(' ');

/** The window's name as the vendor calls it (within the glossary). */
export function limitWindowName(id: string, resetsAt?: number): string {
  const n = LIMIT_VIEW.copy.names;
  if (id === 'five_hour') return n.fiveHour;
  if (id === 'seven_day' || id === 'weekly') return n.week;
  if (id === 'monthly') return n.month;
  if (id.startsWith(MODEL_WINDOW_PREFIX)) return n.modelWeek(titleCase(id.slice(MODEL_WINDOW_PREFIX.length)));
  const fixed = ACCOUNTS.usage.modelScoped[id];
  if (fixed !== undefined) return n.modelWeek(titleCase(fixed));
  if ((USAGE_READERS.cursor.windowIds as readonly string[]).includes(id)) return usageLimitLabel(id, resetsAt).label;
  if (id.endsWith('_5h')) return n.groupFiveHour(titleCase(id.slice(0, -'_5h'.length)));
  if (id.endsWith('_weekly')) return n.groupWeek(titleCase(id.slice(0, -'_weekly'.length)));
  return usageLimitLabel(id, resetsAt).label;
}

const PLAN_ROLES = new Set<UsageLimitRole>(['weekly', 'session']);
const ROLE_RANK: Record<UsageLimitRole, number> = { session: 0, weekly: 1, cloud: 2, usage: 3, api: 4, other: 5 };

/** Vendor order: the fixed ids first (5-hour, week), then each model's week, then the rest by role, then by id. */
function rank(w: { id: string; role: UsageLimitRole }): [number, number, string] {
  const fixed = LIMIT_VIEW.order.indexOf(w.id);
  if (fixed >= 0) return [0, fixed, w.id];
  if (modelScopeOf(w.id) !== undefined) return [1, 0, w.id];
  return [2, ROLE_RANK[w.role], w.id];
}
const byRank = (a: { id: string; role: UsageLimitRole }, b: { id: string; role: UsageLimitRole }): number => {
  const [a0, a1, a2] = rank(a);
  const [b0, b1, b2] = rank(b);
  return a0 - b0 || a1 - b1 || a2.localeCompare(b2);
};

/**
 * One account's limits, ready to show. `model` = the chat's model, so a per-model window counts toward the tightest only for that model.
 * A window past its reset shows nothing (its old figure is over); an unknown figure stays unknown.
 */
export function limitView(u: AccountUsage | undefined, now: number, opts: { model?: string | null } = {}): AccountLimitView {
  if (!u) return { windows: [], tightest: undefined };
  const estimated = u.check?.basis === 'estimated';
  const windows: LimitWindowView[] = [];
  for (const w of u.windows) {
    if (LIMIT_VIEW.hiddenIds.includes(w.id)) continue;
    if (w.resetsAt !== undefined && w.resetsAt <= now) continue;
    const reached = limitReached(w, now, opts.model);
    const used = limitUsed(w.percent);
    if (used === undefined && !reached && w.status !== 'rejected') continue;
    const label = usageLimitLabel(w.id, w.resetsAt);
    const readAt = w.at ?? u.updatedAt;
    const stale = readAt !== undefined && now - readAt >= ACCOUNTS.usage.staleAfterMs;
    const state: LimitState = reached ? 'reached' : used === undefined ? 'unknown' : used >= ACCOUNTS.usage.warnAtPercent || w.status === 'allowed_warning' ? 'near' : 'ok';
    windows.push({
      id: w.id, role: label.role, name: limitWindowName(w.id, w.resetsAt), used, left: limitLeft(used), state, reached,
      resetsAt: w.resetsAt, reset: limitResetText(w.resetsAt, now), readAt, stale,
      age: stale && readAt !== undefined ? LIMIT_VIEW.copy.asOf(limitAgeText(now - readAt)) : undefined,
      estimated, model: modelScopeOf(w.id),
    });
  }
  windows.sort(byRank);
  const binding = windows.filter((w) => PLAN_ROLES.has(w.role) && (w.model === undefined || opts.model === undefined || limitApplies(w.id, opts.model)));
  const tightest = [...binding].sort((a, b) => Number(b.reached) - Number(a.reached) || (b.used ?? -1) - (a.used ?? -1) || byRank(a, b))[0];
  return { windows, tightest };
}

/** The one sentence beside an account's row, from the same window as the row: never a figure of its own. Undefined when calm. */
export function limitSentence(w: LimitWindowView | undefined): string | undefined {
  if (!w || w.stale) return undefined;
  if (w.reached) return LIMIT_VIEW.copy.reachedLine(w.name);
  if (w.state === 'near') return LIMIT_VIEW.copy.near(w.name);
  return undefined;
}

/** Hover text of one figure: name, figure, reset, when it was read and whether it was measured or estimated. */
export function limitHoverText(w: LimitWindowView, now: number): string {
  return [
    `${w.name} · ${limitFigureText(w, 'used')}`,
    w.reset ? LIMIT_VIEW.copy.resets(w.reset) : LIMIT_VIEW.copy.resetsUnknown,
    w.readAt !== undefined ? LIMIT_VIEW.copy.readAt(limitResetClockOrDay(w.readAt, now)) : null,
    w.estimated ? LIMIT_VIEW.copy.estimated : LIMIT_VIEW.copy.measured,
  ].filter(Boolean).join('\n');
}

/** "18:47" today, "Thu 18:47" another day: when a figure was read. */
function limitResetClockOrDay(at: number, now: number): string {
  const d = new Date(at);
  return sameDay(d, new Date(now)) ? limitClock(at) : `${LIMIT_VIEW.weekdays[d.getDay()]} ${limitClock(at)}`;
}

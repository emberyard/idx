import { CONTEXT_METER, LIMIT_VIEW } from './config-limits.js';
import { ACCOUNTS, MODEL_WINDOW_PREFIX, USAGE_READERS, modelScopeOf, usageLimitLabel, usagePercent, type UsageLimitRole } from './config.js';
import type { AccountUsage, UsageWindow } from './schemas/entities.js';

/**
 * THE one place that decides what an account's plan limits say: for each window its figure, its words, its state, its reset and its age.
 * Every surface (Details, the usage bar and panel, the picker, the composer line, Settings, the phone) asks this module; none computes
 * "left" from "used" or formats a reset on its own, so a sentence can never carry a different figure from the bar beside it.
 *
 * Rules: one reading per figure (each window carries the time IT was read; an older one says its age). Unknown is undefined and reads
 * "Not reported", never 0 and never 100. A window LOOKS reached (state `reached`) on a standing `rejected` verdict or a reading of a full
 * window (`LIMIT_VIEW.bar`); `reached` (the words "Limit reached", and whether a chat is blocked) is only the verdict (`limitReached`).
 */

export type LimitState = 'ok' | 'near' | 'reached' | 'unknown';

export interface LimitWindowView {
  id: string;
  role: UsageLimitRole;
  /** The window's name as the vendor calls it, within the glossary ("This week", "5-hour window", "Fable this week"). */
  name: string;
  /** ticket 1754: the short name that stands before a figure ("Week", "5-hour"). */
  short: string;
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

/** The figure beside a bar, both shares: "81% used · 19% left" / "Limit reached" / "Not reported"; `short` keeps "19% left" for tight places. */
export function limitFigureText(w: Pick<LimitWindowView, 'used' | 'reached'>, short = false): string {
  if (w.reached) return LIMIT_VIEW.copy.reached;
  return w.used === undefined ? LIMIT_VIEW.copy.notReported : short ? LIMIT_VIEW.copy.short(w.used) : LIMIT_VIEW.copy.figure(w.used);
}

/** A share used, as the tight words every sentence and chip uses ("19% left"; what a person needs to decide); "Not reported" when unknown. The number always carries its word. */
export function limitPercentText(used: number | undefined): string {
  return used === undefined ? LIMIT_VIEW.copy.notReported : LIMIT_VIEW.copy.short(used);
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
  // A newer reading of this window that shows room is the account's own word that the refusal is over (a verdict reads at the same instant
  // as its figure, so only a LATER figure counts).
  if (w.percent !== undefined && w.at !== undefined && w.at > (w.statusAt ?? 0) && ACCOUNTS.usage.percent - w.percent > LIMIT_VIEW.bar.reachedLeftPercent) return false;
  if (w.resetsAt !== undefined) return w.resetsAt > now;
  return w.statusAt !== undefined && now - w.statusAt < ACCOUNTS.usage.rejectionNoResetMs;
}

/** ticket 1864: the account's last check says nobody is signed in, and no good usage reading has arrived since that check. */
export function accountSignedOut(status: { state: string; checkedAt: number } | undefined, u?: AccountUsage): boolean {
  if (!status || (status.state !== 'not-signed-in' && status.state !== 'expired')) return false;
  return !(u?.check?.ok === true && u.check.at > status.checkedAt);
}

/** ticket 1864: a reading that only says how an account stood long ago: figures, none with a reset time, all old. */
export function limitReadingExpired(u: AccountUsage | undefined, now: number): boolean {
  const read = u?.windows.filter((w) => w.percent !== undefined) ?? [];
  return read.length > 0 && read.every((w) => w.resetsAt === undefined && now - (w.at ?? u!.updatedAt) >= ACCOUNTS.usage.staleAfterMs);
}

/** A window that stops the account: a standing refusal or a full reading, before its reset. A model's own window counts too. */
function limitBlocks(w: UsageWindow, now: number): boolean {
  if (w.resetsAt !== undefined && w.resetsAt <= now) return false;
  return limitReached(w, now, modelScopeOf(w.id)) || (w.percent !== undefined && ACCOUNTS.usage.percent - w.percent <= LIMIT_VIEW.bar.reachedLeftPercent);
}

/**
 * ticket 1864: a new reading shows room where the last one showed a reached limit, before that limit's own reset (a manual limit reset).
 * The same window must now say so (a figure or an "allowed" verdict), and no window may still be blocking the account.
 */
export function limitRoomAgain(prev: AccountUsage | undefined, next: AccountUsage, now: number): boolean {
  if (!prev || next.windows.some((w) => limitBlocks(w, now))) return false;
  return prev.windows.some((p) => {
    if (!limitBlocks(p, now)) return false;
    const n = next.windows.find((w) => w.id === p.id);
    return n !== undefined && (n.percent !== undefined || n.status === 'allowed' || n.status === 'allowed_warning');
  });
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

/** ticket 1754: the window's short name for a figure ("5-hour", "Week", "Week \u00b7 Opus"). Never empty: an unknown window says its raw id. */
export function limitWindowShort(id: string, resetsAt?: number): string {
  const n = LIMIT_VIEW.copy.names.short;
  if (id === 'five_hour') return n.fiveHour;
  if (id === 'seven_day' || id === 'weekly') return n.week;
  if (id === 'monthly') return n.month;
  if (id.startsWith(MODEL_WINDOW_PREFIX)) return n.modelWeek(titleCase(id.slice(MODEL_WINDOW_PREFIX.length)));
  const fixed = ACCOUNTS.usage.modelScoped[id];
  if (fixed !== undefined) return n.modelWeek(titleCase(fixed));
  if ((USAGE_READERS.cursor.windowIds as readonly string[]).includes(id)) return usageLimitLabel(id, resetsAt).label;
  if (id.endsWith('_5h')) return n.groupFiveHour(titleCase(id.slice(0, -'_5h'.length)));
  if (id.endsWith('_weekly')) return n.groupWeek(titleCase(id.slice(0, -'_weekly'.length)));
  const l = usageLimitLabel(id, resetsAt);
  return l.role === 'other' || l.role === 'cloud' ? id : l.short;
}

/**
 * Everything a surface shows about a window's identity: its name (the vendor's, `limitWindowName`), its short form, its role, the raw id
 * for hover and who a credit applies to. Every surface names a window through this; none reads `usageLimitLabel` for words.
 */
export function limitWindowIdentity(id: string, resetsAt?: number): { name: string; short: string; role: UsageLimitRole; tooltip: string; applies?: string } {
  const l = usageLimitLabel(id, resetsAt);
  return { name: limitWindowName(id, resetsAt), short: l.short, role: l.role, tooltip: l.tooltip, ...(l.applies ? { applies: l.applies } : {}) };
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
    const used = limitUsed(w.percent);
    const reached = limitReached(w, now, opts.model);
    if (used === undefined && !reached && w.status !== 'rejected') continue;
    // Drawn as reached on the agent's verdict or on a reading of a full window (`LIMIT_VIEW.bar`); only the verdict says "Limit reached".
    const full = used !== undefined && limitLeft(used)! <= LIMIT_VIEW.bar.reachedLeftPercent;
    const readAt = w.at ?? u.updatedAt;
    const stale = readAt !== undefined && now - readAt >= ACCOUNTS.usage.staleAfterMs;
    // ticket 1864: a reading with no reset time, read long ago, says nothing about today: the window may have reset (or filled) since. Not read.
    if (!reached && w.resetsAt === undefined && stale) continue;
    const label = usageLimitLabel(w.id, w.resetsAt);
    const state: LimitState = reached || full ? 'reached' : used === undefined ? 'unknown' : limitLeft(used)! <= LIMIT_VIEW.bar.lowLeftPercent || w.status === 'allowed_warning' ? 'near' : 'ok';
    windows.push({
      id: w.id, role: label.role, name: limitWindowName(w.id, w.resetsAt), short: limitWindowShort(w.id, w.resetsAt), used, left: limitLeft(used), state, reached,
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

/**
 * One plan-limit bar, ready to draw: THE visual rule (`LIMIT_VIEW.bar`) for every surface on every platform. `used` is the fill width
 * (a progress bar: what is USED), `state` picks the colour, `figure` is both shares in words ("20% used · 80% left"), `short` the tight
 * form ("80% left") and `word` the one state word (Low only; a Reached row's figure is already "Limit reached"). `used` undefined = Not
 * reported: draw no bar, only the words.
 */
export interface LimitBar {
  state: LimitState;
  /** Share used, 0 to 100 (the fill); undefined = not reported. */
  used: number | undefined;
  /** Share left (100 - used), 0 to 100; undefined = not reported. */
  left: number | undefined;
  figure: string;
  /** The tight form of `figure` ("80% left"; "Limit reached" / "Not reported" as in `figure`). */
  short: string;
  word: string | undefined;
  /** Where the fill would end now at an even pace (share used), when the window length is known; with its hover words. */
  pace: { used: number; label: string } | undefined;
}

/**
 * The bar of one window. `percent` = the share USED as reported (unrounded), `reached` = the agent's own standing verdict, `warning` =
 * the agent's own early warning, `stale` = an old reading (never painted as Low: it may no longer be true), `evenPace` = the share of the
 * window that has passed (0 to 100).
 */
export function limitBar(w: { percent?: number | undefined; reached?: boolean | undefined; warning?: boolean | undefined; stale?: boolean | undefined; evenPace?: number | undefined }): LimitBar {
  const used = limitUsed(w.percent);
  const left = limitLeft(used);
  const full = w.percent !== undefined && Number.isFinite(w.percent) && ACCOUNTS.usage.percent - w.percent <= LIMIT_VIEW.bar.reachedLeftPercent;
  const pace = w.evenPace === undefined || !Number.isFinite(w.evenPace) ? undefined
    : (() => { const u = Math.round(Math.min(100, Math.max(0, w.evenPace))); return { used: u, label: LIMIT_VIEW.copy.paceMark(u) }; })();
  // The agent's own verdict says "Limit reached". A reading of a full window with no verdict LOOKS reached (nothing is left) but keeps its
  // figure "100% used · 0% left": a stored 100 can be a rounded 99.6 the agent still serves (IDX-364), so the words never claim a refusal it did not make.
  // Nothing is left, so an even-pace mark would only be noise on a full bar: none.
  const all = ACCOUNTS.usage.percent;
  if (w.reached) return { state: 'reached', used: all, left: 0, figure: LIMIT_VIEW.copy.reached, short: LIMIT_VIEW.copy.reached, word: undefined, pace: undefined };
  if (full) return { state: 'reached', used: all, left: 0, figure: LIMIT_VIEW.copy.figure(all), short: LIMIT_VIEW.copy.short(all), word: undefined, pace: undefined };
  if (used === undefined || left === undefined) return { state: 'unknown', used: undefined, left: undefined, figure: LIMIT_VIEW.copy.notReported, short: LIMIT_VIEW.copy.notReported, word: undefined, pace: undefined };
  const low = !w.stale && (left <= LIMIT_VIEW.bar.lowLeftPercent || w.warning === true);
  return { state: low ? 'near' : 'ok', used, left, figure: LIMIT_VIEW.copy.figure(used), short: LIMIT_VIEW.copy.short(used), word: low ? LIMIT_VIEW.copy.low : undefined, pace };
}

/** The bar of a window from the one view (same rule, so Details, Activity and the phone draw the same account the same way). */
export function limitBarOf(w: LimitWindowView, evenPace?: number): LimitBar {
  return limitBar({ percent: w.used, reached: w.reached, warning: w.state === 'near', stale: w.stale, evenPace });
}

export type ContextLevel = 'ok' | 'near' | 'full' | 'unknown';
/** The context meter's step (it fills up; fill = used): ink, amber from `CONTEXT_METER.nearPercent`, red from `fullPercent`, with its one phrase. */
export function contextLevel(percentUsed: number | undefined | null): { level: ContextLevel; word: string | undefined; short: string | undefined } {
  if (percentUsed === undefined || percentUsed === null || !Number.isFinite(percentUsed)) return { level: 'unknown', word: undefined, short: undefined };
  if (percentUsed >= CONTEXT_METER.fullPercent) return { level: 'full', word: CONTEXT_METER.copy.full, short: CONTEXT_METER.copy.fullShort };
  if (percentUsed >= CONTEXT_METER.nearPercent) return { level: 'near', word: CONTEXT_METER.copy.near, short: CONTEXT_METER.copy.nearShort };
  return { level: 'ok', word: undefined, short: undefined };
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
    `${w.name} · ${limitFigureText(w)}`,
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

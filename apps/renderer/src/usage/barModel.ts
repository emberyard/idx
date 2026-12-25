import { limitLeft, limitUsed } from '@idx/protocol/limit-view';
import { ACCOUNTS, UNITS, USAGE_BAR, USAGE_READERS, USAGE_SAMPLES, modelScopeOf } from '#config';
import { whenText } from '../accounts/meta';
import { CREDIT_ROLES, PLAN_ROLES, type StripAccount, type StripWindow } from './stripModel';

/** The windows that decide whether an account can take a new chat: every general window (a model's own weekly one and extra usage do not). */
const general = (w: StripWindow): boolean => modelScopeOf(w.id) === undefined && !ACCOUNTS.usage.infoOnly.includes(w.id);

/**
 * Ticket 798: the plan windows beside a chat title. Weekly first, then the 5-hour window when it was reported.
 * A model's own weekly window yields to the account-wide one. A credit never appears. Empty when nothing was reported.
 */
export function headerMeterWindows(a: StripAccount | undefined): StripWindow[] {
  if (!a?.reported) return [];
  const pick = (role: StripWindow['role']): StripWindow | undefined => {
    const rows = a.windows.filter((w) => w.role === role && (w.percent !== undefined || w.reached));
    return rows.find((w) => general(w)) ?? rows[0];
  };
  return [pick('weekly'), pick('session')].filter((w): w is StripWindow => w !== undefined && !CREDIT_ROLES.has(w.role));
}

/** A real week: a month or a billing-cycle pool carries the weekly role too, and must never be read as "this week". */
const isWeek = (w: StripWindow): boolean => w.role === 'weekly' && w.id !== 'monthly' && !(USAGE_READERS.cursor.windowIds as readonly string[]).includes(w.id);

/** ticket 2036: the two windows that have their own place on Usage and Settings. Anything else is shown under its own name. */
export function limitColumns(a: StripAccount | undefined): { session: StripWindow | null; weekly: StripWindow | null } {
  const read = (a?.reported ? a.windows : []).filter((w) => w.percent !== undefined || w.reached);
  const pick = (rows: StripWindow[]): StripWindow | null => rows.find((w) => general(w)) ?? rows[0] ?? null;
  return { session: pick(read.filter((w) => w.role === 'session')), weekly: pick(read.filter(isWeek)) };
}

/** The window's column says its name; any other window in that place (a model's week, a group) has to say its own. */
export const isPlainWindow = (w: StripWindow): boolean => w.id === 'five_hour' || w.id === 'seven_day' || w.id === 'weekly';

/** The tightest plan window: the one with the least room left (highest percent, a reached window first). Credits never lead. */
export function tightestWindow(a: StripAccount): StripWindow | undefined {
  const plan = a.windows.filter((w) => !CREDIT_ROLES.has(w.role));
  const known = plan.filter((w) => w.reached || w.percent !== undefined);
  if (known.length === 0) return undefined;
  return known.reduce((m, w) => {
    if (w.reached && !m.reached) return w;
    if (m.reached && !w.reached) return m;
    return (w.percent ?? 0) > (m.percent ?? 0) ? w : m;
  });
}

/** The line on the bar: the weekly limit, else the 5-hour window, else the one plan-like window. Never a credit. */
export function headlineWindow(a: StripAccount): StripWindow | undefined {
  // ticket 1267: the account-wide weekly window leads; a model's own weekly window only when it is the only one.
  const weekly = a.windows.find((w) => w.role === 'weekly' && general(w)) ?? a.windows.find((w) => w.role === 'weekly');
  if (weekly) return weekly;
  const session = a.windows.find((w) => w.role === 'session');
  if (session) return session;
  const planLike = a.windows.filter((w) => !CREDIT_ROLES.has(w.role));
  return planLike.length === 1 ? planLike[0] : undefined;
}

/** Windows that count as room left: weekly and the 5-hour window. A lone non-credit window is the fallback. Credits never count. */
function headroomWindows(a: StripAccount): StripWindow[] {
  const plan = a.windows.filter((w) => PLAN_ROLES.has(w.role) && general(w));
  if (plan.length > 0) return plan;
  const planLike = a.windows.filter((w) => !CREDIT_ROLES.has(w.role) && general(w));
  return planLike.length === 1 ? planLike : [];
}

/** Percent of the fullest plan window that is still free; 0 when a window is reached; undefined when nothing was reported (never guessed). */
export function headroomOf(a: StripAccount): { free: number; window: StripWindow } | undefined {
  const ws = headroomWindows(a);
  if (!a.reported || ws.length === 0) return undefined;
  const reached = ws.find((w) => w.reached);
  if (reached) return { free: 0, window: reached };
  const known = ws.filter((w) => w.percent !== undefined);
  if (known.length === 0) return undefined;
  const fullest = known.reduce((m, w) => ((w.percent ?? 0) > (m.percent ?? 0) ? w : m));
  return { free: limitLeft(limitUsed(fullest.percent))!, window: fullest };
}

/**
 * "Best now": the account with the most room, and (when another account is at its limit) when that one frees. Needs two accounts with a
 * reading, otherwise there is nothing to choose between. An account with no reading is left out, not counted as full or empty.
 */
function bestRow(accounts: readonly StripAccount[]): { a: StripAccount; h: NonNullable<ReturnType<typeof headroomOf>> } | undefined {
  const rows = accounts.map((a) => ({ a, h: headroomOf(a) })).filter((r): r is { a: StripAccount; h: NonNullable<ReturnType<typeof headroomOf>> } => r.h !== undefined);
  if (rows.length < 2) return undefined;
  const best = rows.reduce((m, r) => (r.h.free > m.h.free ? r : m));
  if (best.h.free <= 0) return undefined;
  return best;
}

/** The account with the most room, named alone ("Antigravity"). */
export function bestNowName(accounts: readonly StripAccount[]): string | undefined {
  return bestRow(accounts)?.a.label;
}

export function bestNow(accounts: readonly StripAccount[], now: number): string | undefined {
  const best = bestRow(accounts);
  if (!best) return undefined;
  let text = USAGE_BAR.copy.bestNow(best.a.label, best.h.free, best.h.window.short);
  const rows = accounts.map((a) => ({ a, h: headroomOf(a) })).filter((r): r is { a: StripAccount; h: NonNullable<ReturnType<typeof headroomOf>> } => r.h !== undefined);
  const blocked = rows.filter((r) => r.h.free <= 0 && r.h.window.resetsAt !== undefined).sort((x, y) => x.h.window.resetsAt! - y.h.window.resetsAt!)[0];
  if (blocked) text += `. ${USAGE_BAR.copy.frees(blocked.a.label, whenText(blocked.h.window.resetsAt!, now))}`;
  return text;
}

/** When an account's figures were last read or attempted (epoch ms); undefined = never recorded. */
export const checkedAt = (a: StripAccount): number | undefined => a.check?.at ?? a.asOf;

/** The newest check across the accounts shown. */
export function newestCheck(accounts: readonly StripAccount[]): number | undefined {
  const ts = accounts.map(checkedAt).filter((t): t is number => t !== undefined);
  return ts.length ? Math.max(...ts) : undefined;
}

export const minutesAgo = (at: number, now: number): number => Math.max(0, Math.floor((now - at) / UNITS.minuteMs));
export const checkedText = (at: number | undefined, now: number): string => (at === undefined ? USAGE_BAR.copy.notChecked : USAGE_SAMPLES.copy.checkedAgo(minutesAgo(at, now)));

/** "Checked 3 h ago", never "Checked 990 min ago". Hours from 60 minutes, days from 48 hours. */
export function checkedHuman(at: number | undefined, now: number): string {
  if (at === undefined) return USAGE_BAR.copy.notChecked;
  const mins = minutesAgo(at, now);
  const hour = UNITS.minutesPerHour;
  const day = UNITS.hoursPerDay;
  if (mins < 1) return 'Checked just now';
  if (mins < hour) return mins === 1 ? 'Checked 1 min ago' : `Checked ${mins} min ago`;
  const hours = Math.floor(mins / hour);
  if (hours < day * 2) return hours === 1 ? 'Checked 1 h ago' : `Checked ${hours} h ago`;
  const days = Math.floor(hours / day);
  return days === 1 ? 'Checked 1 day ago' : `Checked ${days} days ago`;
}

/**
 * ticket 1247: a reset time read two ways at once: how long until it ("in 3 h 20 m") and when it is ("Fri 09:00", "Today 14:00").
 * Undefined when the time is unknown or already past.
 */
export function resetParts(at: number | undefined, now: number): { relative: string; absolute: string } | undefined {
  if (at === undefined || at <= now) return undefined;
  const { minuteMs, minutesPerHour, hoursPerDay } = UNITS;
  const mins = Math.max(1, Math.round((at - now) / minuteMs));
  const hours = Math.floor(mins / minutesPerHour);
  const days = Math.floor(hours / hoursPerDay);
  const relative = mins < minutesPerHour ? `in ${mins} m`
    : hours < 2 * hoursPerDay ? `in ${hours} h${mins % minutesPerHour ? ` ${mins % minutesPerHour} m` : ''}`
      : `in ${days} d${hours % hoursPerDay ? ` ${hours % hoursPerDay} h` : ''}`;
  const d = new Date(at);
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const sameDay = new Date(now).toDateString() === d.toDateString();
  const far = at - now > 6 * hoursPerDay * minutesPerHour * minuteMs;
  const day = sameDay ? 'Today' : d.toLocaleDateString([], far ? { weekday: 'short', day: 'numeric', month: 'short' } : { weekday: 'short' });
  return { relative, absolute: `${day} ${time}` };
}

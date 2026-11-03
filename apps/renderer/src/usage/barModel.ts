import { ACCOUNTS, UNITS, USAGE_BAR, USAGE_SAMPLES } from '#config';
import { whenText } from '../accounts/meta';
import { CREDIT_ROLES, PLAN_ROLES, type StripAccount, type StripWindow } from './stripModel';

/** The windows that decide whether an account can take a new chat: every general window (a model's own weekly one and extra usage do not). */
const general = (w: StripWindow): boolean => !(w.id in ACCOUNTS.usage.modelScoped) && !ACCOUNTS.usage.infoOnly.includes(w.id);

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

/** The line on the bar: the weekly limit, else the 5-hour window, else the one plan-like window. Never a credit. */
export function headlineWindow(a: StripAccount): StripWindow | undefined {
  const weekly = a.windows.find((w) => w.role === 'weekly');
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
  return { free: Math.max(0, Math.round(ACCOUNTS.usage.percent - (fullest.percent ?? 0))), window: fullest };
}

/**
 * "Best now": the account with the most room, and (when another account is at its limit) when that one frees. Needs two accounts with a
 * reading, otherwise there is nothing to choose between. An account with no reading is left out, not counted as full or empty.
 */
export function bestNow(accounts: readonly StripAccount[], now: number): string | undefined {
  const rows = accounts.map((a) => ({ a, h: headroomOf(a) })).filter((r): r is { a: StripAccount; h: NonNullable<ReturnType<typeof headroomOf>> } => r.h !== undefined);
  if (rows.length < 2) return undefined;
  const best = rows.reduce((m, r) => (r.h.free > m.h.free ? r : m));
  if (best.h.free <= 0) return undefined; // everyone is out: "best" would mislead
  let text = USAGE_BAR.copy.bestNow(best.a.label, best.h.free, best.h.window.short);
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

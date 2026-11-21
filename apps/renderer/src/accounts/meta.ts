import { ACCOUNTS, AGE_LABELS, DAY_MS, UNITS, usageLimitLabel, usagePercent , modelScopeOf } from '#config';
import { useEffect } from 'react';
import { create } from 'zustand';
import type { AccountDetails, AccountStatus, AccountUsage, HostClient, Profile } from '../host/rpc';

type UsageWindowShape = AccountUsage['windows'][number];
import { kindInfo } from '../store/profiles';

/**
 * ticket 78: what each account's CLI reported (plan, email, org) and its last usage, shared by Settings ▸ Accounts, the
 * chat header chip, the composer and Diagnostics. Filled from the host (`account.details` / `account.usage`) and kept
 * live by `account.usage` events and every `account.status` check. Nothing here is polled.
 */
interface AccountMetaState {
  details: Record<string, AccountDetails>;
  usage: Record<string, AccountUsage>;
  loaded: boolean;
}
export const useAccountMeta = create<AccountMetaState>(() => ({ details: {}, usage: {}, loaded: false }));

export function rememberStatus(st: AccountStatus | undefined): void {
  if (!st?.details) return;
  useAccountMeta.setState((s) => ({ details: { ...s.details, [st.id]: st.details! } }));
}

const subscribed = new WeakSet<object>();
/**
 * Loads the last known values once per client and follows `account.usage` events. The app's hydrate calls it at boot;
 * Settings ▸ Accounts and Diagnostics call it again (a no-op once loaded) so they also work on their own.
 * Returns the unsubscribe (or a no-op when already subscribed).
 */
export function startAccountMetaFeed(client: Pick<HostClient, 'call' | 'on'>): () => void {
  if (subscribed.has(client)) return () => undefined;
  subscribed.add(client);
  void Promise.all([
    client.call('account.details', {}).catch(() => []),
    client.call('account.usage', {}).catch(() => []),
  ]).then(([details, usage]) => useAccountMeta.setState((s) => ({
    details: { ...Object.fromEntries((Array.isArray(details) ? details : []).map((d) => [d.accountId, d.details])), ...s.details },
    usage: { ...Object.fromEntries((Array.isArray(usage) ? usage : []).map((u) => [u.accountId, u])), ...s.usage },
    loaded: true,
  })));
  const off = client.on('account.usage', (u) => useAccountMeta.setState((s) => ({ usage: { ...s.usage, [u.accountId]: u } })));
  return () => { subscribed.delete(client); off(); };
}

/** For settings pages that may render without the app's hydrate (tests): starts the feed when nothing has. */
export function useAccountMetaFeed(client: Pick<HostClient, 'call' | 'on'>): void {
  useEffect(() => {
    if (subscribed.has(client)) return;
    startAccountMetaFeed(client);
  }, [client]);
}

/** Short email for labels: "rah…@only4values.com". */
export const shortEmail = (e: string): string => {
  const [user, domain] = e.split('@');
  if (!user || !domain) return e;
  return `${user.length > 3 ? `${user.slice(0, 3)}…` : user}@${domain}`;
};

/** The auto label from what the CLI reports: "Claude · Max · rah…@x.com" / "Gemini · Google work sign-in · my-proj". */
export function autoLabel(account: Pick<Profile, 'provider' | 'kind'>, d: AccountDetails | undefined): string {
  const provider = account.provider === 'gemini' ? 'Gemini' : account.provider === 'cursor' ? 'Cursor' : account.provider === 'kimi' ? 'Kimi' : account.provider === 'opencode' ? 'OpenCode' : 'Claude';
  if (!d) return kindInfo(account).label;
  const who = d.email ? shortEmail(d.email) : d.endpoint ?? d.project ?? d.organization;
  return [provider, d.plan, who, d.endpoint && d.project ? d.project : undefined].filter(Boolean).join(' · ');
}

/** The plan for the header / composer chip ("Max", "Local", "Bedrock"…), or undefined when unknown. */
export const planOf = (d: AccountDetails | undefined): string | undefined => d?.plan;

export const windowInfo = (id: string, resetsAt?: number): { label: string; short: string; tooltip: string; role: string; applies?: string } => {
  const named = usageLimitLabel(id, resetsAt);
  return { label: named.label, short: named.short, tooltip: named.tooltip, role: named.role, ...(named.applies ? { applies: named.applies } : {}) };
};

const PLAN_ROLE = new Set(['weekly', 'session']);

/** The window that matters most now: a plan window (weekly, then the 5-hour window) before any credit pot. */
export function topWindow(u: AccountUsage | undefined, now = Date.now()): UsageWindowShape | undefined {
  if (!u) return undefined;
  const live = u.windows.filter((w) => w.percent !== undefined && (w.resetsAt === undefined || w.resetsAt > now) && PLAN_ROLE.has(usageLimitLabel(w.id, w.resetsAt).role));
  return live.sort((a, b) => (b.percent ?? 0) - (a.percent ?? 0))[0];
}

export const usageWarns = (w: UsageWindowShape | undefined): boolean => w?.percent !== undefined && w.percent >= ACCOUNTS.usage.warnAtPercent;

/**
 * ticket 754: the one displayed percent. Stored points are already rounded-sm by `usagePercent` on the way in;
 * this applies that same function again so a surface can never invent its own rounding.
 */
export function displayUsagePercent(points: number | undefined): number | undefined {
  if (points === undefined) return undefined;
  const n = usagePercent(points, 'points');
  if (n === undefined) return undefined;
  return Math.min(ACCOUNTS.usage.percent, n);
}

/** When the account's current figures were written (the freshest merged reading). */
export function readingMeasuredAt(u: AccountUsage | undefined): number | undefined {
  return u?.updatedAt;
}

/** A reading older than the config window is shown with "as of HH:MM". */
export function usageIsStale(measuredAt: number | undefined, now: number): boolean {
  return measuredAt !== undefined && now - measuredAt >= ACCOUNTS.usage.staleAfterMs;
}

/**
 * ticket 754: the approaching line is for a threshold crossed while this chat is open, not for a high number
 * that was already true when the chat appeared, and not for a notice left in the transcript.
 * A later message from the person clears it. Module state so a re-render does not treat the new number as the baseline.
 */
const usageBaseline = new Map<string, number>();
const usageAnnouncedAt = new Map<string, number>();

export function resetUsageAnnouncements(): void {
  usageBaseline.clear();
  usageAnnouncedAt.clear();
}

export function usageAnnouncement(sessionId: string | null, percent: number | undefined, latestUserTs: number | undefined, now: number): boolean {
  if (!sessionId || percent === undefined) return false;
  const warn = ACCOUNTS.usage.warnAtPercent;
  if (percent < warn) {
    usageAnnouncedAt.delete(sessionId);
    usageBaseline.set(sessionId, percent);
    return false;
  }
  const at = usageAnnouncedAt.get(sessionId);
  if (at !== undefined && latestUserTs !== undefined && latestUserTs >= at) {
    usageAnnouncedAt.delete(sessionId);
    usageBaseline.set(sessionId, percent);
    return false;
  }
  const prev = usageBaseline.get(sessionId);
  if (prev === undefined) {
    usageBaseline.set(sessionId, percent);
    return false;
  }
  if (prev < warn && !usageAnnouncedAt.has(sessionId)) usageAnnouncedAt.set(sessionId, now);
  usageBaseline.set(sessionId, percent);
  return usageAnnouncedAt.has(sessionId);
}

/** "3:30 PM" today, "Sun 3:30 PM" another day (the device's own clock style): the one reset-time format everywhere. */
export function whenText(at: number, now = Date.now()): string {
  const d = new Date(at);
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (new Date(now).toDateString() === d.toDateString()) return time;
  // Within a week the weekday is enough; further out it would repeat ("Mon" on a Monday), so say the date.
  const far = Math.abs(at - now) > AGE_LABELS.resetDateAfterDays * DAY_MS;
  return `${d.toLocaleDateString([], far ? { weekday: 'short', day: 'numeric', month: 'short' } : { weekday: 'short' })} ${time}`;
}

/** "in 2 h 5 min" / "Tue 14:00" — a calm reset hint. */
export function resetText(at: number | undefined, now = Date.now()): string | undefined {
  if (at === undefined) return undefined;
  const { minuteMs, minutesPerHour: perHour, hoursPerDay } = UNITS;
  const mins = Math.round((at - now) / minuteMs);
  if (mins <= 0) return undefined;
  if (mins < perHour) return `in ${mins} min`;
  if (mins < hoursPerDay * perHour) return `in ${Math.floor(mins / perHour)} h${mins % perHour ? ` ${mins % perHour} min` : ''}`;
  return whenText(at, now);
}

export type UsageTone = 'ok' | 'approaching' | 'reached';
export interface UsageGlance {
  tone: UsageTone;
  /** The window that matters most now (a reached one first, then the fullest). */
  top: UsageWindowShape;
  /** Every window still before its reset, in display order. */
  windows: UsageWindowShape[];
}
/** ticket 364: does a window bind this chat's model? Opus / Sonnet windows only bind their own family; an unknown model is not bound by them. */
export function windowApplies(id: string, model?: string | null): boolean {
  const scope = modelScopeOf(id);
  return scope === undefined ? true : !!model && model.toLowerCase().includes(scope);
}
/**
 * ticket 364, THE rule: a window is "reached" only on a genuine `rejected` verdict from the CLI that still stands: not covered by
 * extra usage, not information-only (the extra-usage budget), for this chat's model, before its reset (or, with no reset time,
 * within `rejectionNoResetMs` of being reported). A percentage never makes a window "reached" (99.6% rounds to 100 and still sends).
 */
export function isReached(w: UsageWindowShape, now = Date.now(), model?: string | null): boolean {
  if (w.status !== 'rejected' || w.covered || ACCOUNTS.usage.infoOnly.includes(w.id) || !windowApplies(w.id, model)) return false;
  if (w.resetsAt !== undefined) return w.resetsAt > now;
  return w.statusAt !== undefined && now - w.statusAt < ACCOUNTS.usage.rejectionNoResetMs;
}
const isApproaching = (w: UsageWindowShape): boolean => w.status === 'allowed_warning' || w.covered === true || (w.percent !== undefined && w.percent >= ACCOUNTS.usage.warnAtPercent);

/**
 * ticket 198: what the composer chip and Settings say about one account's plan usage, from the last report only. A window
 * past its reset time no longer counts (its old figure is stale); nothing usable returns undefined, and the chip hides.
 */
export function usageGlance(u: AccountUsage | undefined, now = Date.now(), model?: string | null): UsageGlance | undefined {
  if (!u) return undefined;
  const windows = u.windows.filter((w) => (w.percent !== undefined || w.status === 'rejected') && (w.resetsAt === undefined || w.resetsAt > now) && !ACCOUNTS.usage.infoOnly.includes(w.id));
  if (windows.length === 0) return undefined;
  const top = [...windows].sort((a, b) => Number(isReached(b, now, model)) - Number(isReached(a, now, model)) || Number(b.covered === true) - Number(a.covered === true) || (b.percent ?? 0) - (a.percent ?? 0))[0]!;
  const tone: UsageTone = windows.some((w) => isReached(w, now, model)) ? 'reached' : windows.filter((w) => windowApplies(w.id, model)).some(isApproaching) ? 'approaching' : 'ok';
  return { tone, top, windows };
}

/**
 * ticket 370: one line that explains a shown limit: which window, what Claude said, when, and the reset. Undefined when no window is
 * reached. The same line sits in the chip tooltip and in Diagnostics, so "why am I seeing this" never needs a guess.
 */
export function limitWhy(u: AccountUsage | undefined, now = Date.now(), model?: string | null): string | undefined {
  const w = u?.windows.find((x) => isReached(x, now, model));
  if (!u || !w) return undefined;
  return ACCOUNTS.copy.limitWhy(w.id, w.status ?? 'rejected', asOfText(w.statusAt ?? u.updatedAt, now), w.resetsAt !== undefined ? whenText(w.resetsAt, now) : null);
}

/** "09:12" today, "Tue 09:12" another day: when Claude last reported the usage. */
export function asOfText(at: number, now = Date.now()): string {
  const d = new Date(at);
  const sameDay = d.toDateString() === new Date(now).toDateString();
  return d.toLocaleString(undefined, sameDay ? { hour: '2-digit', minute: '2-digit' } : { weekday: 'short', hour: '2-digit', minute: '2-digit' });
}

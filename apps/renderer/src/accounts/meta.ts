import { ACCOUNTS, UNITS } from '#config';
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
  const provider = account.provider === 'gemini' ? 'Gemini' : 'Claude';
  if (!d) return kindInfo(account).label;
  const who = d.email ? shortEmail(d.email) : d.endpoint ?? d.project ?? d.organization;
  return [provider, d.plan, who, d.endpoint && d.project ? d.project : undefined].filter(Boolean).join(' · ');
}

/** The plan for the header / composer chip ("Max", "Local", "Bedrock"…), or undefined when unknown. */
export const planOf = (d: AccountDetails | undefined): string | undefined => d?.plan;

export const windowInfo = (id: string): { label: string; short: string } =>
  ACCOUNTS.usage.windows.find((w) => w.id === id) ?? { label: id.replace(/_/g, ' '), short: id.replace(/_/g, ' ') };

/** The window that matters most now: the highest percentage still before its reset. */
export function topWindow(u: AccountUsage | undefined, now = Date.now()): UsageWindowShape | undefined {
  if (!u) return undefined;
  const live = u.windows.filter((w) => w.percent !== undefined && (w.resetsAt === undefined || w.resetsAt > now));
  return live.sort((a, b) => (b.percent ?? 0) - (a.percent ?? 0))[0];
}

export const usageWarns = (w: UsageWindowShape | undefined): boolean => w?.percent !== undefined && w.percent >= ACCOUNTS.usage.warnAtPercent;

/** "in 2 h 5 min" / "Tue 14:00" — a calm reset hint. */
export function resetText(at: number | undefined, now = Date.now()): string | undefined {
  if (at === undefined) return undefined;
  const { minuteMs, minutesPerHour: perHour, hoursPerDay } = UNITS;
  const mins = Math.round((at - now) / minuteMs);
  if (mins <= 0) return undefined;
  if (mins < perHour) return `in ${mins} min`;
  if (mins < hoursPerDay * perHour) return `in ${Math.floor(mins / perHour)} h${mins % perHour ? ` ${mins % perHour} min` : ''}`;
  return new Date(at).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' });
}

export type UsageTone = 'ok' | 'approaching' | 'reached';
export interface UsageGlance {
  tone: UsageTone;
  /** The window that matters most now (a reached one first, then the fullest). */
  top: UsageWindowShape;
  /** Every window still before its reset, in display order. */
  windows: UsageWindowShape[];
}
const isReached = (w: UsageWindowShape): boolean => w.status === 'rejected' || (w.percent !== undefined && w.percent >= ACCOUNTS.usage.reachedAtPercent);
const isApproaching = (w: UsageWindowShape): boolean => w.status === 'allowed_warning' || (w.percent !== undefined && w.percent >= ACCOUNTS.usage.warnAtPercent);

/**
 * IDX-198: what the composer chip and Settings say about one account's plan usage, from the last report only. A window
 * past its reset time no longer counts (its old figure is stale); nothing usable returns undefined, and the chip hides.
 */
export function usageGlance(u: AccountUsage | undefined, now = Date.now()): UsageGlance | undefined {
  if (!u) return undefined;
  const windows = u.windows.filter((w) => (w.percent !== undefined || w.status === 'rejected') && (w.resetsAt === undefined || w.resetsAt > now));
  if (windows.length === 0) return undefined;
  const rank = (w: UsageWindowShape): number => (isReached(w) ? 2000 : 0) + (w.percent ?? 0);
  const top = [...windows].sort((a, b) => rank(b) - rank(a))[0]!;
  const tone: UsageTone = windows.some(isReached) ? 'reached' : windows.some(isApproaching) ? 'approaching' : 'ok';
  return { tone, top, windows };
}

/** "09:12" today, "Tue 09:12" another day: when Claude last reported the usage. */
export function asOfText(at: number, now = Date.now()): string {
  const d = new Date(at);
  const sameDay = d.toDateString() === new Date(now).toDateString();
  return d.toLocaleString(undefined, sameDay ? { hour: '2-digit', minute: '2-digit' } : { weekday: 'short', hour: '2-digit', minute: '2-digit' });
}

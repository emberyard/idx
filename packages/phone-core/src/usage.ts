import { limitApplies, limitBar, limitBarOf, limitPercentText, limitView, type AccountLimitView, type LimitBar, type LimitState, type LimitWindowView } from '@idx/protocol/limit-view';
import { LIMIT_VIEW } from '@idx/protocol/config-limits';
import { COMPOSER_PICKERS } from '@idx/protocol/config-pickers';
import { PHONE_REMOTE, USAGE_SAMPLES } from '@idx/protocol/config';
import type { AccountUsage, PhoneUsage, PhoneUsageAccount, Profile } from '@idx/protocol/schemas';

/*
 * IDX-1529: the phone's limits go through the desktop's one limit view (`@idx/protocol/limit-view`, IDX-1523). It decides each window's
 * figure, name, state, reset and age; nothing here or in the two phone apps works out a share, a "reached" state or a reset on its own.
 * `usage/limitSites.test.ts` in both apps fails when a phone file does.
 */

export type UsageState = 'limited' | 'near' | 'ok' | 'unknown';

export interface UsageWindowView {
  id: string;
  /** The window's name as the desktop says it ("This week", "5-hour window", "Fable this week"). */
  label: string;
  /** Share used, whole points; null when the CLI gave no figure (the phone never says 0% for unknown). */
  percent: number | null;
  resetsAt: number | null;
  /** "Resets in 45 min" / "Resets Fri 03:30": the desktop's one reset form; null when unknown or past. */
  reset: string | null;
  /** "as of 12 min ago" when the figure is older than the desktop's staleness line; null when fresh. */
  age: string | null;
  state: UsageState;
  /** IDX-1534: the one bar rule (`limitBar`): fill = share left, state, figure, the one state word. Every phone bar is drawn from this. */
  bar: LimitBar;
}

export interface UsageAccountView {
  label: string;
  provider: string;
  state: UsageState;
  windows: UsageWindowView[];
  reportedAt: number | null;
}

const STATE: Record<LimitState, UsageState> = { reached: 'limited', near: 'near', ok: 'ok', unknown: 'unknown' };

/** The bar of one window: the desktop's rule, without the even-pace tick (a phone has no room for its hover words). */
export function phoneBar(w: LimitWindowView): LimitBar {
  return { ...limitBarOf(w), pace: undefined };
}

/** The bar of a share used the Mac reported (no verdict, no warning): for callers holding only a percent. */
export function phoneBarOfPercent(percent: number | undefined): LimitBar {
  return { ...limitBar({ percent }), pace: undefined };
}

/** One window of the desktop's view, in the phone's shape. */
export function phoneWindow(w: LimitWindowView): UsageWindowView {
  return {
    id: w.id, label: w.name, percent: w.used ?? null, resetsAt: w.resetsAt ?? null,
    reset: w.reset ? LIMIT_VIEW.copy.resets(w.reset) : null, age: w.age ?? null, state: STATE[w.state],
    bar: phoneBar(w),
  };
}

/** A `phone.usage` account as the desktop's `AccountUsage` (an older Mac's answer: no per-window read time, no extra-usage cover). */
function asAccountUsage(a: PhoneUsageAccount, now: number): AccountUsage {
  return {
    accountId: a.label,
    windows: a.windows.map((w) => ({ id: w.id, ...(w.percent !== undefined ? { percent: w.percent } : {}), ...(w.resetsAt !== undefined ? { resetsAt: w.resetsAt } : {}), ...(w.status !== undefined ? { status: w.status } : {}) })),
    updatedAt: a.reportedAt ?? now,
  };
}

/**
 * The full reading of a `phone.usage` account when the phone also holds `account.usage` (per-window read times, extra-usage cover):
 * matched through the account's label and CLI, which `phone.usage` carries in place of an id.
 */
function fullReading(a: PhoneUsageAccount, full: { profiles: readonly Profile[]; usage: readonly AccountUsage[] | null } | undefined): AccountUsage | undefined {
  if (!full?.usage) return undefined;
  const p = full.profiles.find((x) => x.label === a.label && x.provider === a.provider);
  return p ? full.usage.find((u) => u.accountId === p.id) : undefined;
}

/**
 * The Usage screen's rows (the iPhone app reads `phone.usage` for the account list and the Labs switch): each account's windows in the
 * desktop's order, from the desktop's view; accounts with the one closest to its limit first. Nothing invented.
 */
export function usageView(u: PhoneUsage | null, now: number = Date.now(), full?: { profiles: readonly Profile[]; usage: readonly AccountUsage[] | null }): UsageAccountView[] {
  if (!u?.enabled) return [];
  const ORDER: Record<UsageState, number> = { limited: 0, near: 1, ok: 2, unknown: 3 };
  return u.accounts.map((a): UsageAccountView => {
    const reading = fullReading(a, full) ?? asAccountUsage(a, now);
    const view = limitView(reading, now);
    return {
      label: a.label, provider: a.provider, state: view.tightest ? STATE[view.tightest.state] : 'unknown',
      windows: view.windows.map(phoneWindow), reportedAt: a.reportedAt ?? null,
    };
  }).sort((x, y) => ORDER[x.state] - ORDER[y.state]);
}

/** The fullest reported window across accounts, for the inbox meter (words plus the used share). Null when nothing was reported. */
export function usageGlanceMeter(u: PhoneUsage | null, now: number = Date.now(), full?: { profiles: readonly Profile[]; usage: readonly AccountUsage[] | null }): { text: string; percent: number; bar: LimitBar } | null {
  let best: { name: string; window: string; percent: number; bar: LimitBar } | null = null;
  for (const a of usageView(u, now, full)) {
    for (const w of a.windows) {
      if (w.percent === null) continue;
      if (!best || w.percent > best.percent) best = { name: a.label, window: w.label, percent: w.percent, bar: w.bar };
    }
  }
  return best ? { text: PHONE_REMOTE.v2.usage.glance(`${best.name} · ${best.window}`, limitPercentText(best.percent)), percent: best.percent, bar: best.bar } : null;
}

export function usageGlance(u: PhoneUsage | null, now: number = Date.now()): string | null {
  return usageGlanceMeter(u, now)?.text ?? null;
}

/** The one number on a Settings row: "81% · This week" (the fullest window), or null. */
export function usageTopLine(u: PhoneUsage | null, now: number = Date.now(), full?: { profiles: readonly Profile[]; usage: readonly AccountUsage[] | null }): string | null {
  const top = usageView(u, now, full).flatMap((a) => a.windows).filter((w) => w.percent !== null).sort((a, b) => (b.percent ?? 0) - (a.percent ?? 0))[0];
  return top ? `${limitPercentText(top.percent ?? undefined)} · ${top.label}` : null;
}

/**
 * IDX-1529: the limits of ONE chat: its own account (by `profileId`, never the first account of its CLI) and its own model (a model's
 * weekly window shows only on chats of that model). Null when the phone holds no reading for that account.
 */
export function chatLimitView(session: { profileId?: string | null | undefined; model?: string | null | undefined } | null | undefined, usage: readonly AccountUsage[] | null | undefined, now: number = Date.now()): AccountLimitView | null {
  if (!session?.profileId || !usage) return null;
  const u = usage.find((x) => x.accountId === session.profileId);
  if (!u) return null;
  const view = limitView(u, now, { model: session.model ?? null });
  const windows = view.windows.filter((w) => w.model === undefined || limitApplies(w.id, session.model ?? null));
  return { windows, tightest: view.tightest };
}

/** The chat's windows for a short list: the one that binds first, then the rest in the desktop's order. */
export function chatLimitWindows(view: AccountLimitView | null, max: number): LimitWindowView[] {
  if (!view) return [];
  const first = view.tightest;
  return (first ? [first, ...view.windows.filter((w) => w.id !== first.id)] : view.windows).slice(0, max);
}

/**
 * The small mark on a chat row: the bar of the window that binds that chat first, only when it is close to or at its limit (the desktop's
 * own `near` / `reached` state). Undefined otherwise. The row shows its figure ("9% left" / "Limit reached") in the state's colour.
 */
export function chatLimitGauge(session: { profileId?: string | null | undefined; model?: string | null | undefined }, usage: readonly AccountUsage[] | null | undefined, now: number = Date.now()): LimitBar | undefined {
  const t = chatLimitView(session, usage, now)?.tightest;
  if (!t || t.stale || (t.state !== 'near' && t.state !== 'reached')) return undefined;
  return phoneBar(t);
}

/**
 * IDX-1530: should the chat sheet ask the Mac for one fresh read of this chat's account? Only a Claude account the Mac lists as usable
 * (not off, not missing), only a Mac that has the feature, only when the newest reading is older than `USAGE_SAMPLES.detailsStaleAfterMs`.
 * The Mac keeps the once-a-minute limit across every window and phone, so this is a request, never a poll.
 */
export function freshReadAccount(
  session: { profileId?: string | null | undefined } | null | undefined,
  profiles: readonly Profile[],
  usage: readonly AccountUsage[] | null | undefined,
  hasFeature: boolean,
  now: number = Date.now(),
): string | null {
  if (!hasFeature || !session?.profileId) return null;
  const p = profiles.find((x) => x.id === session.profileId);
  if (!p || p.provider !== 'claude' || p.available === false || p.off === true) return null;
  const u = usage?.find((x) => x.accountId === p.id);
  const newest = Math.max(u?.updatedAt ?? 0, ...(u?.windows ?? []).map((w) => w.at ?? 0));
  return newest > 0 && now - newest < USAGE_SAMPLES.detailsStaleAfterMs ? null : p.id;
}

/**
 * IDX-2057: what one account has left, in the words the Mac's account control uses: "98% left", "5-hour: limit reached", "Pay per use",
 * "Free, on this Mac" or "Limit not reported" (never a 0 for unknown). `text` is the line; `bar` is set only for a reported figure.
 */
export function planWord(
  account: Pick<Profile, 'id' | 'metered'> | null | undefined,
  usage: readonly AccountUsage[] | null | undefined,
  o: { model?: string | null | undefined; local?: boolean | undefined } = {},
  now: number = Date.now(),
): { text: string; bar?: LimitBar | undefined; short?: string | undefined; age?: string | undefined } {
  const C = COMPOSER_PICKERS.account;
  if (o.local) return { text: C.freeOnThisMac };
  if (account?.metered) return { text: C.payPerUse };
  const view = chatLimitView({ profileId: account?.id, model: o.model }, usage, now);
  const binding = view?.tightest ?? view?.windows[0];
  const bar = binding ? phoneBar(binding) : undefined;
  if (!binding || !bar || bar.state === 'unknown') return { text: C.notReported };
  return { text: bar.state === 'reached' ? LIMIT_VIEW.copy.named(binding.short, bar.figure) : bar.figure, bar, short: binding.short, age: binding.age };
}

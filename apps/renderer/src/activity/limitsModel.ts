import { ACCOUNTS, AGE_LABELS, COMPACT_TIME, DAY_MS, UNITS, USAGE_ACTIVITY, USAGE_SAMPLES } from '#config';
import { capabilitiesOf } from '../accounts/capabilities';
import { chatReach } from '../accounts/limit';
import type { AccountUsage, Message, Profile, Session } from '../host/rpc';
import { CREDIT_ROLES, cliNameOf, type StripAccount, type StripWindow } from '../usage/stripModel';
import { headlineWindow, tightestWindow } from '../usage/barModel';
import { limitBar, type LimitBar } from '@idx/protocol/limit-view';

/*
 * ticket 1165 (wave 4, lane L3): what the Limits region of the Activity page shows, worked out from the same `stripAccounts()` the sidebar meter reads.
 * Pure. A figure the CLI did not report is `undefined` and is shown as "Not reported", never as 0.
 */

export type LimitState = 'ok' | 'near' | 'reached';
const P = USAGE_ACTIVITY.page;

/** One window's bar: the one rule (`limitBar`: fill = what is left; ink, amber when low, red when reached). Activity, Details and the phone agree. */
export function windowBar(w: StripWindow): LimitBar {
  return limitBar({ percent: w.percent, reached: w.reached, evenPace: w.evenPace });
}

/** One window's state, from the one rule. A window with no figure counts as ok here (its row says "Not reported"). */
export function windowState(w: StripWindow): LimitState {
  const s = windowBar(w).state;
  return s === 'unknown' ? 'ok' : s;
}

const RANK: Record<LimitState, number> = { ok: 0, near: 1, reached: 2 };

/** An account's state is its worst plan window. A credit pot (cloud, extra usage, API) never flags the card. */
export function accountState(a: StripAccount): LimitState {
  let worst: LimitState = 'ok';
  for (const w of a.windows) {
    if (CREDIT_ROLES.has(w.role)) continue;
    const s = windowState(w);
    if (RANK[s] > RANK[worst]) worst = s;
  }
  return worst;
}

export type CardKind = 'plan' | 'metered' | 'failed' | 'unread';
export interface LimitCard { account: StripAccount; profile: Profile | undefined; kind: CardKind; state: LimitState; headline: number | undefined; /** The plain cause of a failed check, from `USAGE_SAMPLES.copy.failure`; the raw message never reaches the card. */ failure: string | undefined }

/** Plan accounts with figures, accounts whose check failed, and pay-per-token accounts get a card. Everything else is a muted line or nothing. */
export function limitCards(accounts: readonly StripAccount[], profiles: readonly Profile[]): { cards: LimitCard[]; noLimit: StripAccount[]; unread: StripAccount[] } {
  const cards: LimitCard[] = [];
  const noLimit: StripAccount[] = [];
  const unread: StripAccount[] = [];
  const classify = (a: StripAccount, profile: Profile | undefined): void => {
    const caps = profile ? capabilitiesOf(profile) : undefined;
    const base = { account: a, profile, state: accountState(a), headline: (tightestWindow(a) ?? headlineWindow(a))?.percent };
    if (a.planWindows || caps?.usageStyle === 'plan-windows') {
      if (a.reported) cards.push({ ...base, kind: 'plan', failure: undefined });
      else if (a.check?.ok === false) cards.push({ ...base, kind: 'failed', failure: USAGE_SAMPLES.copy.failure[a.check.failure?.kind ?? ''] ?? USAGE_SAMPLES.copy.failure.failed });
      else unread.push(a);
    } else if (caps?.usageStyle === 'tokens-cost' && caps.billing === 'per-token') cards.push({ ...base, kind: 'metered', failure: undefined });
    else noLimit.push(a);
  };
  for (const a of accounts) classify(a, profiles.find((p) => p.id === a.id));
  // An account the CLI has told us nothing about is still on the page: a pay-per-token one as a card (its spend is in the ledger), the rest by name.
  for (const p of profiles) {
    if (accounts.some((a) => a.id === p.id)) continue;
    classify({ id: p.id, label: p.label, cli: cliNameOf(p), reported: false, planWindows: false, windows: [], asOf: undefined, check: undefined }, p);
  }
  return { cards: orderCards(cards), noLimit, unread };
}

/** Reached first, then the highest headline percent, then metered accounts, then the rest (a failed read). Stable inside a tie. */
export function orderCards(cards: readonly LimitCard[]): LimitCard[] {
  const group = (c: LimitCard): number => (c.state === 'reached' ? 0 : c.kind === 'plan' ? 1 : c.kind === 'metered' ? 2 : 3);
  return cards.map((c, i) => ({ c, i })).sort((x, y) => group(x.c) - group(y.c) || (y.c.headline ?? -1) - (x.c.headline ?? -1) || x.i - y.i).map((r) => r.c);
}

/** Does any account's headline window sit at the warn line or over? (The Inbox line and the footer read it.) The worst window, with its account. */
export function worstHeadline(accounts: readonly StripAccount[]): { account: StripAccount; window: StripWindow; state: LimitState } | undefined {
  let best: { account: StripAccount; window: StripWindow; state: LimitState } | undefined;
  for (const account of accounts) {
    const window = headlineWindow(account);
    if (!window) continue;
    const state = windowState(window);
    if (state === 'ok') continue;
    if (!best || RANK[state] > RANK[best.state] || (state === best.state && (window.percent ?? 0) > (best.window.percent ?? 0))) best = { account, window, state };
  }
  return best;
}

const pad = (n: number): string => String(n).padStart(2, '0');

/** "1h 05m" · "2d 4h" · "14m": time left, never negative. */
export function leftText(ms: number): string {
  const { minuteMs, minutesPerHour: perHour, hoursPerDay: perDay } = UNITS;
  const mins = Math.max(0, Math.ceil(ms / minuteMs));
  if (mins < perHour) return `${mins}m`;
  const hours = Math.floor(mins / perHour);
  if (hours < perDay) return `${hours}h ${pad(mins % perHour)}m`;
  return `${Math.floor(hours / perDay)}d ${hours % perDay}h`;
}

/** The reset as a local clock time: "Today 14:05", "Tomorrow 09:00", "Thu 09:00", or with the date when it is a week out. */
export function clockText(at: number, now: number): string {
  const d = new Date(at);
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const day = (t: number): number => { const x = new Date(t); x.setHours(0, 0, 0, 0); return x.getTime(); };
  const diff = Math.round((day(at) - day(now)) / DAY_MS);
  if (diff === 0) return `${COMPACT_TIME.today} ${hm}`;
  if (diff === 1) return `Tomorrow ${hm}`;
  if (diff > 1 && diff <= AGE_LABELS.resetDateAfterDays) return `${COMPACT_TIME.weekdays[d.getDay()]} ${hm}`;
  return `${COMPACT_TIME.weekdays[d.getDay()]} ${d.getDate()} ${COMPACT_TIME.months[d.getMonth()]} ${hm}`;
}

/** Chats stopped by a reached limit on this account: its chats that run, wait for you or failed, plus any whose own transcript says the limit was hit. Archived chats are left out. */
export function pausedChats(accountId: string, usage: AccountUsage | undefined, sessions: Readonly<Record<string, Session>>, messages: Readonly<Record<string, readonly Message[]>>, now: number): Session[] {
  return Object.values(sessions).filter((s) => {
    if (s.profileId !== accountId || s.archived) return false;
    if (P.pausedStatuses.includes(s.status)) return true;
    const loaded = messages[s.id];
    return loaded !== undefined && loaded.length > 0 && chatReach(usage, loaded, now, null, accountId) !== null;
  }).sort((a, b) => b.updatedAt - a.updatedAt);
}

const listNames = (names: readonly string[]): string => (names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);
/** The one sentence that says why some agents have no meter: never a bare list of names. */
export function noLimitSentence(names: readonly string[]): string {
  const L = USAGE_ACTIVITY.page.copy.limits;
  return names.length === 1 ? L.noLimitOne(names[0]!) : L.noLimitClis(listNames(names));
}

import { LIMIT_VIEW, LIMITS_TABLE } from './config-limits.js';
import { limitBarOf, limitClockText, type AccountLimitView, type LimitWindowView } from './limit-view.js';

/**
 * ticket 1562: the grouped limits of Details and the message-box figure. One pure module, so every surface reads the same left, the same
 * time and the same order. Unknown stays undefined ("Not reported"), never 0.
 */

const MIN = 60_000;

/** "2d 5h", "5h 10m", "45m": the time until a reset. Undefined when unknown or already past. */
export function limitTimeLeft(at: number | undefined, now: number): string | undefined {
  if (at === undefined) return undefined;
  const mins = Math.round((at - now) / MIN);
  if (mins <= 0) return undefined;
  const C = LIMITS_TABLE.copy;
  if (mins < 60) return C.minutes(mins);
  const hours = Math.floor(mins / 60);
  if (hours < 24) return C.hours(hours, mins % 60);
  // From a day up the minutes are noise: round to the nearest hour, carrying into the day.
  const totalHours = Math.round(mins / 60);
  return C.days(Math.floor(totalHours / 24), totalHours % 24);
}

/** The hover form of a reset: the date and clock ("Fri 4 Dec 03:30"). Dates live only in hover text. */
export const limitResetDate = (at: number | undefined, now: number): string | undefined => (at === undefined || at <= now ? undefined : limitClockText(at, now));

/** One account as the block needs it. `view` undefined = the agent reports no plan windows (or none were read). */
export interface LimitsAccountInput {
  id: string;
  /** The account's name inside its agent's group ("Personal"). */
  name: string;
  /** The account's full name for lists outside its group ("Claude \u00b7 Personal"). */
  fullName: string;
  /** Group key (the caller resolves it; this module only groups by it). */
  agent: string;
  /** The group's header ("Claude"). */
  agentName: string;
  /** The plan label the account reports ("Max 20x"), when known. */
  plan?: string | undefined;
  view: AccountLimitView | undefined;
  /** Billed per use: no plan window exists, and "Not reported" would be wrong. */
  perUse?: boolean | undefined;
}

export interface LimitsWindowRow {
  window: LimitWindowView;
  /** "2d 5h"; undefined when unknown. */
  resetIn: string | undefined;
  /** Hover: the date. */
  resetDate: string | undefined;
  /** A lot is unused and it resets soon (`LIMITS_TABLE.useFirst`). */
  useFirst: boolean;
}

export interface LimitsAccount {
  id: string;
  name: string;
  fullName: string;
  plan: string | undefined;
  /** The account this chat uses. */
  own: boolean;
  /** Every window the agent reported, in the vendor's order. */
  windows: LimitsWindowRow[];
  /** The words for an account with no window ("Not reported", "Pay per use"); undefined when it has windows. */
  note: string | undefined;
}

export interface LimitsGroup {
  agent: string;
  name: string;
  accounts: LimitsAccount[];
}

/** A window is worth a note when much of it is unused and it refills soon. Old readings and used-up windows never are. */
export function windowUseFirst(w: LimitWindowView, now: number): boolean {
  const U = LIMITS_TABLE.useFirst;
  return U.roles.includes(w.role) && !w.stale && !w.reached && w.left !== undefined && w.left >= U.minLeftPercent
    && w.resetsAt !== undefined && w.resetsAt > now && w.resetsAt - now <= U.withinMs;
}

/** Where a plan label sits in `LIMITS_TABLE.planTiers` (0 = highest); unknown is last. The second figure is the multiplier ("20x"), bigger first. */
export function planRank(plan: string | undefined): [number, number] {
  if (!plan) return [LIMITS_TABLE.planTiers.length, 0];
  const lower = plan.toLowerCase();
  const words = lower.split(/[^a-z0-9+]+/).filter(Boolean);
  const tier = LIMITS_TABLE.planTiers.findIndex((t) => words.includes(t));
  const mult = /(\d+)\s*x\b/.exec(lower);
  return [tier < 0 ? LIMITS_TABLE.planTiers.length : tier, mult ? -Number(mult[1]) : 0];
}

function accountOf(a: LimitsAccountInput, ownId: string | null | undefined, now: number): LimitsAccount {
  const windows = (a.view?.windows ?? []).map((w): LimitsWindowRow => ({ window: w, resetIn: limitTimeLeft(w.resetsAt, now), resetDate: limitResetDate(w.resetsAt, now), useFirst: windowUseFirst(w, now) }));
  const note = windows.length > 0 ? undefined : a.perUse ? LIMITS_TABLE.copy.payPerUse : LIMITS_TABLE.copy.notReported;
  return { id: a.id, name: a.name, fullName: a.fullName, plan: a.plan, own: a.id === ownId, windows, note };
}

/**
 * Accounts grouped under their agent. The group of the chat's own account is first and that account is first in it; the other groups follow
 * by name. Inside a group: plan tier (highest first), then the bigger multiplier, then name. Every account is listed.
 */
export function limitsGroups(inputs: readonly LimitsAccountInput[], ownId: string | null | undefined, now: number): LimitsGroup[] {
  const groups = new Map<string, LimitsGroup>();
  for (const a of inputs) {
    const g = groups.get(a.agent) ?? { agent: a.agent, name: a.agentName, accounts: [] };
    g.accounts.push(accountOf(a, ownId, now));
    groups.set(a.agent, g);
  }
  const ownFirst = (g: LimitsGroup): number => (g.accounts.some((x) => x.own) ? 0 : 1);
  const out = [...groups.values()].sort((x, y) => ownFirst(x) - ownFirst(y) || x.name.localeCompare(y.name));
  for (const g of out) {
    g.accounts.sort((x, y) => {
      if (x.own !== y.own) return x.own ? -1 : 1;
      const [xt, xm] = planRank(x.plan);
      const [yt, ym] = planRank(y.plan);
      return xt - yt || xm - ym || x.name.localeCompare(y.name);
    });
  }
  return out;
}

export interface UseFirstItem {
  accountId: string;
  account: string;
  window: string;
  left: number;
  resetsAt: number;
  resetIn: string;
}

/** The "Use first" list: every window marked for use, soonest reset first (more left first on a tie). */
export function limitsUseFirst(groups: readonly LimitsGroup[]): UseFirstItem[] {
  const items: UseFirstItem[] = [];
  for (const g of groups) {
    for (const a of g.accounts) {
      for (const r of a.windows) {
        if (r.useFirst && r.window.left !== undefined && r.window.resetsAt !== undefined && r.resetIn !== undefined) {
          items.push({ accountId: a.id, account: a.fullName, window: r.window.short, left: r.window.left, resetsAt: r.window.resetsAt, resetIn: r.resetIn });
        }
      }
    }
  }
  return items.sort((x, y) => x.resetsAt - y.resetsAt || y.left - x.left);
}

/** What the message-box figure needs of the account this chat uses: its tightest window. */
export interface LimitsRow {
  name: string;
  /** Share left, 0 to 100; undefined = not reported. */
  left: number | undefined;
  window: string | undefined;
  /** ticket 1754: the window's short name ("Week"). */
  windowShort: string | undefined;
  windowId: string | undefined;
  resetIn: string | undefined;
  resetDate: string | undefined;
  /** The window and what is left, in the one way both apps say it ("5-hour 14% left"); undefined = not reported. */
  words: string | undefined;
  /** The last part of `words`, without the window ("14% left"). */
  figure: string | undefined;
  /** Amber: low, never from an old reading. */
  low: boolean;
  /** Red: the window is used up. */
  reached: boolean;
}

export function limitsRow(name: string, view: AccountLimitView | undefined, now: number): LimitsRow {
  const w = view?.tightest;
  if (!w || (w.used === undefined && !w.reached)) return { name, left: undefined, window: undefined, windowShort: undefined, windowId: undefined, resetIn: undefined, resetDate: undefined, words: undefined, figure: undefined, low: false, reached: false };
  const left = w.reached ? 0 : w.left;
  const reached = w.reached || left === 0;
  // An old reading is never painted amber: it may no longer be true (same rule as `limitBar`).
  const low = !w.stale && !reached && (w.state === 'near' || (left !== undefined && left <= LIMIT_VIEW.bar.lowLeftPercent));
  const bar = limitBarOf(w);
  return { name, left, words: LIMIT_VIEW.copy.named(w.short, bar.figure), figure: bar.figure, window: w.name, windowShort: w.short, windowId: w.id, resetIn: limitTimeLeft(w.resetsAt, now), resetDate: limitResetDate(w.resetsAt, now), low, reached };
}

/** The message-box figure for the account this chat uses: "35% left \u00b7 1d 13h". Undefined when the account reports nothing. */
export function limitChip(own: LimitsRow | undefined): { text: string; hover: string } | undefined {
  if (!own || own.left === undefined) return undefined;
  return { text: LIMITS_TABLE.copy.figure(own.windowShort ?? own.window ?? '', own.left, own.resetDate), hover: LIMITS_TABLE.copy.chipHover(own.name, own.window ?? '', own.left, own.resetDate, own.resetIn) };
}

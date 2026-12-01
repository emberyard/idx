import { LIMIT_VIEW, LIMITS_TABLE } from './config-limits.js';
import { limitClockText, type AccountLimitView, type LimitBar, type LimitWindowView } from './limit-view.js';

/**
 * IDX-1562: the account table of Details, the message-box figure and the "act on this" sentence. One pure module, so every surface
 * reads the same left, the same time and the same order. Bar and number always mean LEFT; unknown stays undefined ("Not reported"), never 0.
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

/** One account as the table needs it. `view` undefined = the agent reports no plan windows (or none were read). */
export interface LimitsAccountInput {
  id: string;
  /** The account's name as the person sees it. */
  name: string;
  /** Brand key for the provider mark (the caller resolves it; this module never looks at it). */
  agent: string;
  view: AccountLimitView | undefined;
  /** Billed per use: no plan window exists, and "Not reported" would be wrong. */
  perUse?: boolean | undefined;
}

export interface LimitsRow {
  id: string;
  name: string;
  agent: string;
  /** Share left, 0 to 100; undefined = not reported. */
  left: number | undefined;
  /** The window the figure is from (the one that binds first). */
  window: string | undefined;
  resetsAt: number | undefined;
  /** "2d 5h"; undefined when unknown. */
  resetIn: string | undefined;
  /** Hover: the date. */
  resetDate: string | undefined;
  /** Amber: low or used up, never from an old reading. */
  low: boolean;
  reached: boolean;
  /** The words for a row with no figure ("Not reported", "Pay per use"). */
  note: string | undefined;
}

/** The window the table speaks for: the tightest plan window with a figure. */
function pickWindow(view: AccountLimitView | undefined): LimitWindowView | undefined {
  const w = view?.tightest;
  return w && (w.used !== undefined || w.reached) ? w : undefined;
}

export function limitsRow(a: LimitsAccountInput, now: number): LimitsRow {
  const w = pickWindow(a.view);
  if (!w) {
    return { id: a.id, name: a.name, agent: a.agent, left: undefined, window: undefined, resetsAt: undefined, resetIn: undefined, resetDate: undefined, low: false, reached: false,
      note: a.perUse ? LIMITS_TABLE.copy.payPerUse : LIMITS_TABLE.copy.notReported };
  }
  const left = w.reached ? 0 : w.left;
  // An old reading is never painted amber: it may no longer be true (same rule as `limitBar`).
  const low = !w.stale && (w.reached || w.state === 'near' || (left !== undefined && left <= LIMIT_VIEW.bar.lowLeftPercent));
  return { id: a.id, name: a.name, agent: a.agent, left, window: w.name, resetsAt: w.resetsAt, resetIn: limitTimeLeft(w.resetsAt, now), resetDate: limitResetDate(w.resetsAt, now), low, reached: w.reached, note: undefined };
}

/** Every account except `ownId`, most left first; accounts with no figure follow, in their given order. Every connected account is listed. */
export function limitsTable(accounts: readonly LimitsAccountInput[], ownId: string | null | undefined, now: number): LimitsRow[] {
  const rows = accounts.filter((a) => a.id !== ownId).map((a) => limitsRow(a, now));
  const known = rows.filter((r) => r.left !== undefined).sort((a, b) => (b.left ?? 0) - (a.left ?? 0));
  return [...known, ...rows.filter((r) => r.left === undefined)];
}

/**
 * Rule 1 of the one sentence: another account has a lot left and resets soon, so that room would go unused. Among the accounts that
 * qualify, the one that resets first. Undefined when no rule fires (the sentence is then not shown at all).
 */
export function limitsHint(rows: readonly LimitsRow[], now: number): string | undefined {
  const H = LIMITS_TABLE.hint;
  const hit = rows
    .filter((r) => r.left !== undefined && r.left >= H.minLeftPercent && r.resetsAt !== undefined && r.resetsAt > now && r.resetsAt - now <= H.withinMs && r.resetIn !== undefined)
    .sort((a, b) => a.resetsAt! - b.resetsAt! || (b.left ?? 0) - (a.left ?? 0))[0];
  return hit ? LIMITS_TABLE.copy.hint(hit.name, hit.resetIn!, hit.left!) : undefined;
}

/** The bar of the account this chat uses: the one limit meter, filled with what is LEFT. */
export function leftBar(bar: LimitBar): LimitBar {
  if (bar.left === undefined) return bar;
  const text = bar.state === 'reached' ? bar.short : LIMITS_TABLE.copy.left(bar.left);
  return { ...bar, used: bar.left, figure: text, short: text, word: undefined, pace: undefined };
}

/** The message-box figure for the account this chat uses: "39% \u00b7 2d 5h". Undefined when the account reports nothing. */
export function limitChip(own: LimitsRow | undefined): { text: string; hover: string } | undefined {
  if (!own || own.left === undefined) return undefined;
  return { text: LIMITS_TABLE.copy.chip(own.left, own.resetIn), hover: LIMITS_TABLE.copy.chipHover(own.name, own.window ?? '', own.left, own.resetDate) };
}

/** True when any listed account is low or used up (the sidebar dot). */
export const anyLimitLow = (rows: readonly LimitsRow[]): boolean => rows.some((r) => r.low);

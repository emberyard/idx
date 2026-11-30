import { CLI_FEATURES, USAGE_STRIP, usageAbsentCommand } from '#config';
import type { UsageLimitRole } from '@idx/protocol/config';
import type { AccountDetails, AccountUsage, Profile } from '../host/rpc';
import type { UsageCheck } from '@idx/protocol/schemas';
import { capabilitiesOf } from '../accounts/capabilities';
import { accountKind } from '../accounts/parts';
import { displayUsagePercent, isReached, usageGlance, windowInfo } from '../accounts/meta';

/** ticket 626: one window of one account, as the strip and its popover show it. Everything comes from the CLI's own report. */
export interface StripWindow {
  id: string;
  /** Plan window or a credit pot. Headline and headroom use weekly and session only. */
  role: UsageLimitRole;
  label: string;
  short: string;
  /** Raw window id, for the tooltip. */
  tooltip: string;
  /** Who a credit applies to. Absent on a plan window. */
  applies?: string;
  /** Reported percent used; undefined = not reported (never 0). */
  percent: number | undefined;
  resetsAt: number | undefined;
  /** Where usage would stand if spread evenly over the window (0 to 100); undefined = the window's length or reset time is not known. */
  evenPace: number | undefined;
  pace: 'ahead' | 'under' | 'on' | 'unknown';
  /** Points above (+) or below (-) the even pace. */
  paceGap: number | undefined;
  reached: boolean;
}
export interface StripAccount {
  id: string;
  label: string;
  cli: string;
  /** The CLI reported at least one window we can show. */
  reported: boolean;
  /** The account has plan windows to report at all (Claude on a plan); false = its CLI gives no usage windows. */
  planWindows: boolean;
  windows: StripWindow[];
  asOf: number | undefined;
  /** ticket 747: how and when the figures were last read (absent on figures stored before readings were tracked). */
  check: UsageCheck | undefined;
}

/** Where an even spread would stand: the share of the window already gone. Needs the window's length (config) and its reset time. */
export function evenPacePercent(windowId: string, resetsAt: number | undefined, now: number): number | undefined {
  const len = USAGE_STRIP.windowMs[windowId];
  if (len === undefined || resetsAt === undefined || resetsAt <= now) return undefined;
  const elapsed = len - (resetsAt - now);
  if (elapsed < 0) return undefined; // a reset time further out than the window is long: the report does not fit, so no mark
  return Math.round(Math.min(100, (elapsed / len) * 100));
}

export function paceOf(percent: number | undefined, even: number | undefined): { pace: StripWindow['pace']; gap: number | undefined } {
  if (percent === undefined || even === undefined) return { pace: 'unknown', gap: undefined };
  const gap = Math.round(percent - even);
  return { pace: gap > USAGE_STRIP.paceTolerancePoints ? 'ahead' : gap < -USAGE_STRIP.paceTolerancePoints ? 'under' : 'on', gap };
}

const ROLE_RANK: Record<UsageLimitRole, number> = { weekly: 0, session: 1, cloud: 2, usage: 3, api: 4, other: 5 };
export const roleRank = (role: UsageLimitRole): number => ROLE_RANK[role];

/** Plan windows that may lead the bar. A credit never does. */
export const PLAN_ROLES = new Set<UsageLimitRole>(['weekly', 'session']);
export const CREDIT_ROLES = new Set<UsageLimitRole>(['cloud', 'usage', 'api']);

export const cliNameOf = (p: Pick<Profile, 'kind' | 'provider'>): string => {
  const prefix = accountKind(p).split('-')[0] as keyof typeof CLI_FEATURES.names;
  return CLI_FEATURES.names[prefix] ?? CLI_FEATURES.names.claude;
};

/**
 * The accounts the strip speaks for: every account the CLI has told us something about (a usage report or its sign-in details).
 * A plan-window account lists the windows it reported; any other account (Gemini, Grok, Cursor, key-billed Claude) is kept
 * with `reported: false` and the popover says "Not reported by <CLI>". Weekly limit, then the 5-hour window, then credits. Nothing is guessed or filled with 0.
 */
export function stripAccounts(
  profiles: readonly Profile[], usage: Readonly<Record<string, AccountUsage | undefined>>, details: Readonly<Record<string, AccountDetails | undefined>>, now: number,
): StripAccount[] {
  const out: StripAccount[] = [];
  for (const p of profiles) {
    const u = usage[p.id];
    // Ticket 1384: an agent that is not installed here has no card, unless it still holds a reading (it was used before).
    if (!u && p.available === false) continue;
    if (p.off === true) continue; // Ticket 1387: switched off = no usage card, even with an old reading
    if (!u && !details[p.id] && capabilitiesOf(p).usageStyle !== 'plan-windows' && usageAbsentCommand(cliNameOf(p)) === undefined) continue;
    const base = { id: p.id, label: p.label, cli: cliNameOf(p), asOf: u?.updatedAt, check: u?.check };
    if (capabilitiesOf(p).usageStyle !== 'plan-windows') { out.push({ ...base, reported: false, planWindows: false, windows: [] }); continue; }
    const glance = usageGlance(u, now);
    const windows = (glance?.windows ?? []).map((w): StripWindow => {
      const even = evenPacePercent(w.id, w.resetsAt, now);
      const percent = displayUsagePercent(w.percent);
      const { pace, gap } = paceOf(percent, even);
      const info = windowInfo(w.id, w.resetsAt);
      return { id: w.id, role: info.role as UsageLimitRole, label: info.label, short: info.short, tooltip: info.tooltip, ...(info.applies ? { applies: info.applies } : {}), percent, resetsAt: w.resetsAt, evenPace: even, pace, paceGap: gap, reached: isReached(w, now) };
    }).sort((a, b) => roleRank(a.role) - roleRank(b.role));
    out.push({ ...base, reported: windows.length > 0, planWindows: true, windows });
  }
  // Accounts that report first, then the rest, each group in the order the accounts are listed.
  return [...out.filter((a) => a.reported), ...out.filter((a) => !a.reported)];
}

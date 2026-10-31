import { ACCOUNTS, CLI_FEATURES, USAGE_STRIP } from '#config';
import type { AccountDetails, AccountUsage, Profile } from '../host/rpc';
import type { UsageCheck } from '@idx/protocol/schemas';
import { capabilitiesOf } from '../accounts/capabilities';
import { accountKind } from '../accounts/parts';
import { isReached, usageGlance, windowInfo } from '../accounts/meta';

/** ticket 626: one window of one account, as the strip and its popover show it. Everything comes from the CLI's own report. */
export interface StripWindow {
  id: string;
  label: string;
  short: string;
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

export const cliNameOf = (p: Pick<Profile, 'kind' | 'provider'>): string => {
  const prefix = accountKind(p).split('-')[0] as keyof typeof CLI_FEATURES.names;
  return CLI_FEATURES.names[prefix] ?? CLI_FEATURES.names.claude;
};

/**
 * The accounts the strip speaks for: every account the CLI has told us something about (a usage report or its sign-in details).
 * A plan-window account lists the windows it reported; any other account (Gemini, Grok, Cursor, key-billed Claude) is kept
 * with `reported: false` and the popover says "Not reported by <CLI>". Fullest window first. Nothing is guessed or filled with 0.
 */
export function stripAccounts(
  profiles: readonly Profile[], usage: Readonly<Record<string, AccountUsage | undefined>>, details: Readonly<Record<string, AccountDetails | undefined>>, now: number,
): StripAccount[] {
  const out: StripAccount[] = [];
  for (const p of profiles) {
    const u = usage[p.id];
    if (!u && !details[p.id]) continue;
    const base = { id: p.id, label: p.label, cli: cliNameOf(p), asOf: u?.updatedAt, check: u?.check };
    if (capabilitiesOf(p).usageStyle !== 'plan-windows') { out.push({ ...base, reported: false, planWindows: false, windows: [] }); continue; }
    const glance = usageGlance(u, now);
    const windows = (glance?.windows ?? []).map((w): StripWindow => {
      const even = evenPacePercent(w.id, w.resetsAt, now);
      const percent = w.percent !== undefined ? Math.min(ACCOUNTS.usage.percent, w.percent) : undefined;
      const { pace, gap } = paceOf(percent, even);
      const info = windowInfo(w.id);
      return { id: w.id, label: info.label, short: info.short, percent, resetsAt: w.resetsAt, evenPace: even, pace, paceGap: gap, reached: isReached(w, now) };
    }).sort((a, b) => Number(b.reached) - Number(a.reached) || (b.percent ?? -1) - (a.percent ?? -1));
    out.push({ ...base, reported: windows.length > 0, planWindows: true, windows });
  }
  // Accounts that report first, then the rest, each group in the order the accounts are listed.
  return [...out.filter((a) => a.reported), ...out.filter((a) => !a.reported)];
}

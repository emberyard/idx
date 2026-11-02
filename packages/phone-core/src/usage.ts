import { ACCOUNTS, PHONE_REMOTE, PHONE_USAGE, usagePercent } from '@idx/protocol/config';
import type { PhoneUsage, PhoneUsageAccount } from '@idx/protocol/schemas';

export type UsageState = 'limited' | 'near' | 'ok' | 'unknown';

export interface UsageWindowView {
  id: string;
  label: string;
  /** Whole percent, or null when the CLI gave no figure (the phone says "Unknown", never 0%). */
  percent: number | null;
  resetsAt: number | null;
  state: UsageState;
}

export interface UsageAccountView {
  label: string;
  provider: string;
  state: UsageState;
  windows: UsageWindowView[];
  reportedAt: number | null;
}

const ORDER: Record<UsageState, number> = { limited: 0, near: 1, ok: 2, unknown: 3 };

/** `seven_day_opus` with no table entry reads "Seven day opus": a window the table does not know is still shown, never dropped. */
export function windowLabel(id: string): string {
  const known = PHONE_USAGE.copy.window[id];
  if (known) return known;
  const words = id.replace(/_/g, ' ').trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : id;
}

function windowState(w: PhoneUsageAccount['windows'][number], percent: number | null): UsageState {
  if (w.status === 'rejected' || (percent !== null && percent >= 100)) return 'limited';
  if (w.status === 'allowed_warning' || (percent !== null && percent >= PHONE_USAGE.nearPercent)) return 'near';
  return percent === null ? 'unknown' : 'ok';
}

/**
 * One line for the inbox and Activity: the fullest reported window, or null when nothing was reported (never 0% invented).
 * Words are `PHONE_REMOTE.v2.usage.glance`.
 */
/** The fullest reported window, for the inbox meter (words plus the used share). Null when nothing was reported. */
export function usageGlanceMeter(u: PhoneUsage | null): { text: string; percent: number } | null {
  let best: { name: string; window: string; percent: number } | null = null;
  for (const a of usageView(u)) {
    for (const w of a.windows) {
      if (w.percent === null) continue;
      if (!best || w.percent > best.percent) best = { name: a.label, window: w.label, percent: w.percent };
    }
  }
  return best ? { text: PHONE_REMOTE.v2.usage.glance(`${best.name} · ${best.window}`, best.percent), percent: best.percent } : null;
}

export function usageGlance(u: PhoneUsage | null): string | null {
  return usageGlanceMeter(u)?.text ?? null;
}

/** The Usage screen's rows: windows fullest first (unknown last), accounts with the one closest to its limit first. Nothing invented. */
export function usageView(u: PhoneUsage | null): UsageAccountView[] {
  if (!u?.enabled) return [];
  return u.accounts.map((a) => {
    const windows = a.windows.map((w): UsageWindowView => {
      const rounded = w.percent === undefined ? undefined : usagePercent(w.percent, 'points');
      const percent = rounded === undefined ? null : Math.min(ACCOUNTS.usage.percent, rounded);
      return { id: w.id, label: windowLabel(w.id), percent, resetsAt: w.resetsAt ?? null, state: windowState(w, percent) };
    }).sort((x, y) => ORDER[x.state] - ORDER[y.state] || (y.percent ?? -1) - (x.percent ?? -1));
    const state: UsageState = windows.length === 0 ? 'unknown' : windows.reduce<UsageState>((worst, w) => (w.state !== 'unknown' && ORDER[w.state] < ORDER[worst] ? w.state : worst), 'unknown');
    return { label: a.label, provider: a.provider, state, windows, reportedAt: a.reportedAt ?? null };
  }).sort((x, y) => ORDER[x.state] - ORDER[y.state]);
}

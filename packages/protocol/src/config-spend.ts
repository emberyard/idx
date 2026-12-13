/**
 * IDX-747 P5 (Labs ▸ Spend alerts): the pace-aware "approaching a limit" line and the spend alerts for metered (API key) accounts.
 * Its own file, not config.ts, so other work on config does not collide. Browser-safe: no node built-ins.
 * Money is the CLI's own cost figure per turn (usage ledger), so amounts lag by one turn; a turn that reported no cost is never counted as 0.
 */
export const SPEND_ALERTS = {
  /** Labs switch id (`LABS.features`). Off = no spend alert, no refusal at the month limit, and the old usage line. */
  labId: 'usage.spend-alerts',
  /** What a person who never touched the settings gets (a surprise bill is worse than a notice); the owner can raise or clear each. */
  defaults: { dayUsd: 10, monthUsd: 50, chatUsd: 0, atMonthLimit: 'warn' as 'warn' | 'stop' },
  /** Largest amount a field accepts. 0 = no alert for that field. */
  maxUsd: 100_000,
  /** The two things "At the month limit" can do. */
  actions: ['warn', 'stop'] as readonly ('warn' | 'stop')[],
  /** A pace line needs this much of the window gone before it projects anything (a first minute says nothing). */
  /** How often a chat on a metered account reads the totals again (the host sums its ledger; cheap). */
  refreshMs: 30_000,
  paceMinElapsedFraction: 0.05,
  /** …and this much used (below it, a projection is noise). */
  paceMinPercent: 10,
  copy: {
    settingsTitle: 'Spend alerts',
    settingsNote: 'For accounts billed per token (API key). Amounts are the agent\'s own cost figure, so they lag by one reply. Leave a box empty for the default; 0 replies that alert off.',
    day: 'Alert when one day passes',
    month: 'Alert when the month passes',
    chat: 'Alert when one chat passes',
    chatHelp: 'Off by default. 0 or empty = no per-chat alert.',
    action: 'At the month limit',
    actionOptions: { warn: 'Tell me', stop: 'Stop new API-key chats' } as Readonly<Record<'warn' | 'stop', string>>,
    actionHelp: 'Stopping only refuses to start a new chat on a metered account; chats already running are never cut off.',
    reset: 'Reset',
    invalid: (max: number) => `Enter an amount from 0 to ${max} dollars.`,
    banner: {
      day: (spent: string, limit: string) => `${spent} spent today on API-key accounts, past your ${limit} daily alert.`,
      month: (spent: string, limit: string) => `${spent} spent this month on API-key accounts, past your ${limit} monthly alert.`,
      chat: (spent: string, limit: string) => `This chat has spent ${spent}, past your ${limit} chat alert.`,
      change: 'Change alert',
      dismiss: 'Dismiss for today',
    },
    stopped: (spent: string, limit: string) => `New API-key chats are paused: ${spent} spent this month, past your ${limit} limit. Raise it in Settings ▸ Notifications ▸ Spend alerts, or use a plan account.`,
    pace: {
      /** "Personal: 5-hour 18% left. At this pace it runs out ~15:55, before the 16:40 reset." */
      runsOut: (account: string, window: string, figure: string, runsOutAt: string, resetAt: string) => `${account}: ${window} ${figure}. At this pace it runs out ~${runsOutAt}, before the ${resetAt} reset.`,
    },
  },
} as const;

export interface SpendLimits { dayUsd: number; monthUsd: number; chatUsd: number; atMonthLimit: 'warn' | 'stop' }
export interface SpendSetting { dayUsd?: number | undefined; monthUsd?: number | undefined; chatUsd?: number | undefined; atMonthLimit?: 'warn' | 'stop' | undefined }

/** The stored setting with defaults filled in (absent field = default; 0 = off). */
export function resolveSpendLimits(s: SpendSetting | undefined): SpendLimits {
  const d = SPEND_ALERTS.defaults;
  return { dayUsd: s?.dayUsd ?? d.dayUsd, monthUsd: s?.monthUsd ?? d.monthUsd, chatUsd: s?.chatUsd ?? d.chatUsd, atMonthLimit: s?.atMonthLimit ?? d.atMonthLimit };
}

export interface SpendTotals { dayUsd: number; monthUsd: number; chatUsd: number | null }
export type SpendAlertKind = 'day' | 'month' | 'chat';
export interface SpendAlert { kind: SpendAlertKind; spentUsd: number; limitUsd: number }

/** Which alerts are past their line, most pressing first (month, day, chat). A limit of 0 is off. Strictly past, not equal. */
export function spendAlerts(t: SpendTotals, l: SpendLimits): SpendAlert[] {
  const out: SpendAlert[] = [];
  if (l.monthUsd > 0 && t.monthUsd > l.monthUsd) out.push({ kind: 'month', spentUsd: t.monthUsd, limitUsd: l.monthUsd });
  if (l.dayUsd > 0 && t.dayUsd > l.dayUsd) out.push({ kind: 'day', spentUsd: t.dayUsd, limitUsd: l.dayUsd });
  if (l.chatUsd > 0 && t.chatUsd !== null && t.chatUsd > l.chatUsd) out.push({ kind: 'chat', spentUsd: t.chatUsd, limitUsd: l.chatUsd });
  return out;
}

/** True when "stop new API-key chats" applies: the month line is set, passed, and the action is stop. */
export function monthStopApplies(monthUsd: number, l: SpendLimits): boolean {
  return l.atMonthLimit === 'stop' && l.monthUsd > 0 && monthUsd > l.monthUsd;
}

export const formatUsd = (n: number): string => `$${n >= 100 ? Math.round(n).toString() : n.toFixed(2).replace(/\.00$/, '')}`;

/**
 * When a window runs out at the pace so far: used% divided by the fraction of the window gone, projected to 100%. Returns null when it
 * cannot say (no reset, unknown window length, too early or too little used) or when it would NOT run out before the reset.
 */
export function projectRunOut(a: { percent: number; resetsAt: number; windowMs: number | undefined; now: number }): number | null {
  const { percent, resetsAt, windowMs, now } = a;
  if (windowMs === undefined || windowMs <= 0 || percent < SPEND_ALERTS.paceMinPercent || resetsAt <= now) return null;
  const elapsed = windowMs - (resetsAt - now);
  if (elapsed <= 0 || elapsed / windowMs < SPEND_ALERTS.paceMinElapsedFraction) return null;
  const msPerPercent = elapsed / percent;
  const at = now + msPerPercent * Math.max(0, 100 - percent);
  return at < resetsAt ? Math.round(at) : null;
}

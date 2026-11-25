import { ACCOUNTS, ACCOUNT_KIND_INFO, CAPABILITY_COPY, GOOGLE_ROUTES, googleRoute, CAPABILITY_IDS, CAPABILITY_LABELS, type AccountKindId } from '#config';
import type { AccountDetails, AccountInfo, AccountStatus, AccountUsage, Profile } from '../host/rpc';
import { joinSentences, relativeAge } from '../lib/format';
import { accountKind } from './parts';
import { capabilitiesOf } from './capabilities';
import { resetText, shortEmail, topWindow, windowInfo } from './meta';

const I = ACCOUNTS.info;
const NR = I.notReported;

export interface InfoRow { id: keyof typeof I.rows; label: string; value: string; /** A value the user can reveal (a masked sign-in identity). */ secret?: { full: string } }

const agentOf = (p: Pick<Profile, 'kind' | 'provider'>): 'claude' | 'codex' | 'gemini' | 'antigravity' | 'grok' | 'cursor' | 'kimi' | 'opencode' | 'dsh' | 'acp' => {
  const k = ACCOUNT_KIND_INFO[accountKind(p)];
  return k.agent === 'antigravity' ? 'antigravity' : k.provider;
};

/** One line per usage window: "This week 21% used, resets Mon 12:00", stamped "as last reported 9:12". */
export function usageLines(usage: AccountUsage | undefined, now: number): string[] {
  const live = (usage?.windows ?? []).filter((w) => w.percent !== undefined && (w.resetsAt === undefined || w.resetsAt > now));
  return live.map((w) => {
    const reset = resetText(w.resetsAt, now);
    return `${windowInfo(w.id, w.resetsAt).label} ${w.percent}% used${reset ? `, resets ${reset}` : ''}`;
  });
}

/**
 * The information model of one account (design section 3). Pure: every value comes from the account row, what its CLI last
 * reported, or the host's records; anything missing reads "Not reported". Nothing is invented (no plan tier: the CLI does not say).
 */
export function infoRows(a: {
  account: Profile; details: AccountDetails | undefined; status: AccountStatus | undefined; usage: AccountUsage | undefined;
  info: AccountInfo | undefined; now: number; text: { status: string | undefined };
}): InfoRow[] {
  const { account, details, usage, info, now } = a;
  const kind: AccountKindId = accountKind(account);
  const agent = agentOf(account);
  const caps = capabilitiesOf(account);
  const row = (id: InfoRow['id'], value: string | undefined, secret?: InfoRow['secret']): InfoRow => ({ id, label: I.rows[id], value: value && value.trim() !== '' ? value : NR, ...(secret ? { secret } : {}) });
  const usageStamp = usage ? ` (${I.asLastReported(relativeAge(now - usage.updatedAt))})` : '';
  const lines = usageLines(usage, now);
  const usageValue = caps.usageStyle === 'plan-windows'
    ? (lines.length > 0 ? `${joinSentences(lines)}${usageStamp}` : NR)
    : caps.usageStyle === 'tokens-cost' ? CAPABILITY_COPY.usage['tokens-cost'] : NR;
  const folder = account.folder;
  const route = googleRoute(kind, account.config);
  const rows: InfoRow[] = [
    row('agent', [I.agentLabel[agent], info?.version].filter(Boolean).join(' ') || undefined),
    row('label', account.label),
    row('signIn', I.signInMethod[kind]),
    row('plan', details?.plan ? `${details.plan}` : undefined),
    row('identity', details?.email ? shortEmail(details.email) : details?.organization, details?.email ? { full: details.email } : undefined),
    row('status', a.text.status),
    row('billing', CAPABILITY_COPY.billing[caps.billing]),
    row('usage', usageValue),
    row('models', info?.models ? I.modelsLine(info.models.count, relativeAge(now - info.models.listedAt)) : undefined),
    row('folder', folder ? `${folder}\n${ACCOUNTS.folder.copy.note}` : agent === 'antigravity' ? 'Shared with your Antigravity setup' : 'Your own setup, in its usual place'),
    ...(route ? [row('route', `${route.label}. ${route.why} ${GOOGLE_ROUTES.copy.twoRoutes}`)] : []),
    ...(account.sharingMode ? [row('shares', ACCOUNTS.share.copy.modes[account.sharingMode])] : []),
    row('usedBy', info ? I.usedByLine(info.usedBy.projects, info.usedBy.chats, info.usedBy.lastUsedAt !== undefined ? relativeAge(now - info.usedBy.lastUsedAt) : undefined) : undefined),
    row('canDo', canDoText(account)),
    row('compliance', I.compliance[agent]),
  ];
  return rows;
}

/** "Can: Phone access, Web search. Cannot: Fast mode." from the capability table; the plain facts an API-key or cloud account differs by. */
export function canDoText(account: Pick<Profile, 'kind' | 'provider'>): string {
  const cells = capabilitiesOf(account).capabilities;
  const pick = (states: readonly string[]) => CAPABILITY_IDS.filter((id) => states.includes(cells[id].state)).map((id) => CAPABILITY_LABELS[id].label).join(', ');
  return I.canDoLine(pick(['yes']), pick(['no']), pick(['unknown', 'needs-check']));
}

export interface GlanceEntry {
  id: string; label: string; billing: string; metered: boolean; headroom: string; isDefault: boolean; sharesWith: string | undefined;
}

/** "79% of week left", "Pay per token", or "Not reported": the headroom of one account, never guessed. */
export function headroom(account: Pick<Profile, 'kind' | 'provider'>, usage: AccountUsage | undefined, now: number): string {
  const caps = capabilitiesOf(account);
  if (caps.usageStyle === 'tokens-cost' && caps.billing === 'per-token') return ACCOUNTS.info.glance.payPerToken;
  if (caps.usageStyle !== 'plan-windows') return ACCOUNTS.info.glance.notReported;
  const top = topWindow(usage, now);
  if (!top || top.percent === undefined) return ACCOUNTS.info.glance.notReported;
  const week = (usage?.windows ?? []).find((w) => w.id === 'seven_day' && w.percent !== undefined && (w.resetsAt === undefined || w.resetsAt > now));
  const w = week ?? top;
  return ACCOUNTS.info.glance.left(Math.max(0, 100 - Math.min(100, w.percent ?? 0)), windowInfo(w.id, w.resetsAt).short.toLowerCase() === 'weekly' ? 'week' : windowInfo(w.id, w.resetsAt).label.toLowerCase());
}

/**
 * The strip across the top of Settings ▸ Accounts (and the text behind the composer chip): one entry per account with its billing,
 * headroom, whether it is the default for new chats, and which other account it shares usage with (same signed-in email).
 */
export function glanceEntries(a: {
  accounts: readonly Profile[]; details: Record<string, AccountDetails | undefined>; usage: Record<string, AccountUsage | undefined>;
  defaultId: string | null; now: number; metered(p: Profile): boolean;
}): GlanceEntry[] {
  return a.accounts.map((p) => {
    const mail = a.details[p.id]?.email?.trim().toLowerCase();
    const other = mail ? a.accounts.find((o) => o.id !== p.id && o.provider === p.provider && a.details[o.id]?.email?.trim().toLowerCase() === mail) : undefined;
    const caps = capabilitiesOf(p);
    return {
      id: p.id, label: p.label, metered: a.metered(p),
      billing: a.metered(p) ? CAPABILITY_COPY.billing['per-token'] : CAPABILITY_COPY.billing[caps.billing === 'per-token' ? 'varies' : caps.billing],
      headroom: headroom(p, a.usage[p.id], a.now), isDefault: a.defaultId === p.id, sharesWith: other?.label,
    };
  });
}

/** The same facts as one sentence, for a tooltip. */
export const glanceText = (e: GlanceEntry): string =>
  [e.label, e.billing, e.headroom, e.sharesWith ? ACCOUNTS.info.glance.sharesWith(e.sharesWith) : undefined].filter(Boolean).join(' · ');

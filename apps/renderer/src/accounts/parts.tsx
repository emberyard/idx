import { forPeople } from '../lib/plainError';
import { limitBar, limitFigureText, limitReached, limitUsed } from '@idx/protocol/limit-view';
import { ACCOUNTS, ANTIGRAVITY, CLI_MARK, type AccountKindId, type AgentChoice } from '#config';
import { brandIconForAccountKind, type BrandIconId } from '@idx/protocol/brand-icons';
import { BrandIcon } from '../ui/BrandIcon';
import { DollarSign } from 'lucide-react';
import { useRef } from 'react';
import type { AccountStatus, AccountUsage, Profile } from '../host/rpc';
import { asOfText, resetText, windowInfo } from './meta';
import { cn } from '../lib/cn';
import { Badge, Button, Dialog, LimitMeter, limitTextTone, Tooltip } from '../ui';
import { kindInfo } from '../store/profiles';

/** Company mark for the account (ticket 813). A kind with no company keeps a generic mark. */
const GENERIC: Partial<Record<AccountKindId, BrandIconId>> = {
  'claude-api-key': 'api-key',
  'gemini-api-key': 'api-key',
  'claude-subscription': 'subscription',
  'claude-keychain': 'subscription',
};
export const accountKind = (p: Pick<Profile, 'kind' | 'provider'>): AccountKindId => p.kind ?? (p.provider === 'gemini' ? 'gemini-default' : p.provider === 'cursor' ? 'cursor-default' : p.provider === 'acp' ? 'acp' : 'claude-default');
export const AccountIcon = ({ account, className }: { account: Pick<Profile, 'kind' | 'provider' | 'config'>; className?: string }) => {
  const kind = accountKind(account);
  if (kind === 'acp' || kind === 'acp-home') {
    const mark = account.config?.acpMark;
    const letters = mark && mark.length <= 3 ? mark : 'Aa';
    return <span aria-hidden data-agent-mark={letters} className={cn('inline-flex size-4 shrink-0 items-center justify-center type-caption', className)}>{letters}</span>;
  }
  const id = GENERIC[kind] ?? brandIconForAccountKind(kind) ?? 'claude';
  return <BrandIcon id={id} size="icon" className={cn('text-muted-foreground', className)} />;
};

export const MeteredBadge = () => <Badge tone="neutral"><DollarSign aria-hidden className="size-icon-sm" />{ACCOUNTS.copy.meteredBadge}</Badge>;
/** ticket 78: a custom endpoint the user marked "Local (free)" on a local address. */
export const LocalBadge = () => <Badge>{ACCOUNTS.copy.localBadge}</Badge>;


/**
 * ticket 78: an account's usage, as Claude last reported it (5-hour window, weekly…): one small bar per window with its
 * percentage and reset time. Nothing when the CLI has not reported any.
 */
export function UsageMeter({ usage, className, asOf = false }: { usage: AccountUsage | undefined; className?: string; asOf?: boolean }) {
  const now = Date.now();
  const rows = (usage?.windows ?? []).filter((w) => (w.percent !== undefined || w.left !== undefined) && (w.resetsAt === undefined || w.resetsAt > now));
  const rank = (id: string, resetsAt?: number): number => {
    const role = windowInfo(id, resetsAt).role;
    return role === 'weekly' ? 0 : role === 'session' ? 1 : 2;
  };
  rows.sort((a, b) => rank(a.id, a.resetsAt) - rank(b.id, b.resetsAt));
  if (rows.length === 0) {
    const message = usage?.check?.ok === false ? usage.check.failure?.message : undefined;
    if (!message) return null;
    return <p data-testid="usage-failure" className={cn('text-xs text-muted-foreground', className)}>{message}</p>;
  }
  const plan = rows.filter((w) => rank(w.id, w.resetsAt) < 2);
  const pots = rows.filter((w) => rank(w.id, w.resetsAt) === 2);
  return (
    // ticket 82: one grid for all rows (name | bar | left | resets), so every bar starts and ends at the same x whatever
    // the reset text says. ticket 2019: the reset is never cut: its column is as wide as the longest one, and a narrow box gives it its own line. Each row is `display: contents` and keeps its data attribute for tests.
    <div data-testid="usage-meter" className={cn('grid grid-cols-[var(--idx-size-meter-label)_minmax(var(--idx-size-meter-bar-min),1fr)_var(--idx-size-meter-pct)] items-center gap-x-2 gap-y-1 text-xs text-muted-foreground sm:grid-cols-[var(--idx-size-meter-label)_minmax(var(--idx-size-meter-bar-min),1fr)_var(--idx-size-meter-pct)_minmax(var(--idx-size-meter-reset),max-content)]', className)}>
      {plan.map((w) => {
        // The one bar rule (fill = what is left; ink, amber when low, red when reached), one state word, then the reset.
        const bar = limitBar({ percent: w.percent, reached: limitReached(w, now), warning: w.status === 'allowed_warning' });
        const reset = resetText(w.resetsAt, now);
        const info = windowInfo(w.id, w.resetsAt);
        const name = info.label;
        return (
          <div key={w.id} data-usage-window={w.id} data-state={bar.state} className="contents">
            <Tooltip bare label={info.tooltip}><span className="truncate">{name}</span></Tooltip>
            <LimitMeter bar={bar} label={`${name} usage`} />
            <span data-limit-figure className={cn('text-right tabular-nums font-medium', limitTextTone(bar.state))}>{bar.figure}</span>
            <span data-limit-reset className="col-span-full sm:col-span-1">{bar.word ? <span className={cn('font-medium', limitTextTone(bar.state))}>{`${bar.word}${reset ? ' \u00b7 ' : ''}`}</span> : null}{reset ? <span className="font-normal text-muted-foreground">{`${ACCOUNTS.copy.usageResets} ${reset}`}</span> : null}</span>
          </div>
        );
      })}
      {pots.map((w) => {
        const info = windowInfo(w.id, w.resetsAt);
        const reset = resetText(w.resetsAt, now);
        const money = w.left !== undefined ? `$${w.left.toFixed(2)}${w.cap !== undefined ? ` of $${w.cap.toFixed(2)}` : ''}` : limitFigureText({ used: limitUsed(w.percent), reached: false });
        return (
          <p key={w.id} data-usage-pot={w.id} title={info.tooltip} className="col-span-full text-xs text-muted-foreground">
            {info.label} · {money}{reset ? ` · ${ACCOUNTS.copy.usageResets} ${reset}` : ''}{info.applies ? ` · ${info.applies}` : ''}
          </p>
        );
      })}
      {asOf && usage ? <p data-testid="usage-asof" className="col-span-full text-xs text-muted-foreground">{ACCOUNTS.copy.usageAsOf(asOfText(usage.updatedAt, now))}</p> : null}
    </div>
  );
}

const STATE_LABEL: Record<AccountStatus['state'], string> = {
  'signed-in': ACCOUNTS.copy.signedIn, 'not-signed-in': ACCOUNTS.copy.notSignedIn, expired: ACCOUNTS.copy.expired,
  configured: ACCOUNTS.copy.configured, incomplete: ACCOUNTS.copy.incomplete, unknown: ACCOUNTS.copy.unknown,
};
const STATE_TONE: Record<AccountStatus['state'], string> = {
  'signed-in': 'bg-ok', configured: 'bg-ok', 'not-signed-in': 'bg-muted-foreground',
  expired: 'bg-attn', incomplete: 'bg-muted-foreground', unknown: 'bg-muted-foreground',
};
/** "● Signed in · Claude Max · me@x.com" — one calm line. */
/**
 * ticket 82: the status detail's ` · ` parts, minus any whose every word is already shown in `omit` (case-insensitive),
 * e.g. "Claude Max · me@x.com" under a line that reads "Claude · Max · me@x.com".
 */
export function detailWithout(detail: string | undefined, omit: string | undefined): string {
  if (!detail) return '';
  const seen = new Set((omit ?? '').toLowerCase().split(/[\s·]+/).filter(Boolean));
  const emails = [...seen].filter((w) => w.includes('@'));
  // A part made only of words already shown, or one that repeats a shown email ("me@x.com's Organization").
  const shown = (part: string) => {
    const low = part.toLowerCase();
    const words = low.split(/\s+/).filter(Boolean);
    return (words.length > 0 && words.every((w) => seen.has(w))) || emails.some((e) => low.includes(e));
  };
  return detail.split(' · ').filter((part) => !shown(part)).join(' · ');
}
/** Ticket 274: what a check that could not say signed in / signed out is called. */
const PROBLEM_LABEL: Record<NonNullable<AccountStatus['problem']>, string> = {
  'timed-out': 'Timed out', 'cli-missing': ACCOUNTS.copy.cliMissing(CLI_MARK.names.claude), error: 'Check failed', 'no-answer': 'No answer',
};
/** ticket 1807.1: `agent` names whose CLI is missing; without it the old default (Claude) reads. */
export const stateLabel = (s: AccountStatus, agent?: AgentChoice): string =>
  s.problem === 'cli-missing' && agent ? ACCOUNTS.copy.cliMissing(CLI_MARK.names[agent]) : s.problem ? PROBLEM_LABEL[s.problem] : STATE_LABEL[s.state];
/** "12:03" today, "Mon 12:03" before, from epoch ms. */
export function clockText(at: number, now = Date.now()): string {
  const d = new Date(at);
  const time = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  return new Date(now).toDateString() === d.toDateString() ? time : `${d.toLocaleDateString(undefined, { weekday: 'short' })} ${time}`;
}
export function StatusLine({ status, pending = false, omit, compact = false, hideDetail = false, agent, wrap = false }: { status: AccountStatus | null | undefined; pending?: boolean; omit?: string; compact?: boolean; hideDetail?: boolean; agent?: AgentChoice; /** Never cut: the line takes a second one (the accounts table). */ wrap?: boolean }) {
  // ticket 274: a check in progress always says so, even when an older answer is on screen.
  if (pending) return <span role="status" data-testid="account-checking" className="text-xs text-muted-foreground">Checking…{status ? ` (last: ${stateLabel(status, agent).toLowerCase()}, ${clockText(status.checkedAt)})` : ''}</span>;
  if (!status) return <span className="text-xs text-muted-foreground">{ACCOUNTS.copy.unknown}</span>;
  const usageUnknown = status.detail === ANTIGRAVITY.copy.unknownCheck;
  const label = usageUnknown ? ANTIGRAVITY.copy.unknownCheck : stateLabel(status, agent);
  const detail = usageUnknown || hideDetail ? '' : forPeople(detailWithout(status.detail, omit));
  const when = `checked ${clockText(status.checkedAt)}`;
  return (
    <span data-account-state={status.state} data-account-problem={status.problem} className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
      <span aria-hidden className={cn('size-1.5 shrink-0 rounded-full', status.problem ? 'bg-muted-foreground' : STATE_TONE[status.state])} />
      <span className={cn('min-w-0', wrap ? '[overflow-wrap:anywhere]' : 'truncate')} title={`${label}${status.detail ? ` · ${status.detail}` : ''}${usageUnknown ? '' : ` · ${when}`}`}>{label}{detail ? ` · ${detail}` : ''}{compact || usageUnknown ? null : <> · <span data-testid="account-checked-at">{when}</span></>}</span>
    </span>
  );
}

/** ticket 68: the one-time per-project confirm before a metered account is used. */
export function MeteredConfirm({ account, open, onCancel, onConfirm }: { account: Profile | null; open: boolean; onCancel(): void; onConfirm(): void }) {
  const cancel = useRef<HTMLButtonElement>(null);
  if (!account) return null;
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onCancel(); }} title={ACCOUNTS.copy.meteredTitle(account.label)} initialFocusRef={cancel}>
      <div className="flex flex-col gap-1 px-4 pt-1 text-sm text-muted-foreground">
        <p>{kindInfo(account).label}. {ACCOUNTS.copy.meteredBody}</p>
      </div>
      <div className="flex justify-end gap-2 p-4">
        <Button ref={cancel} variant="secondary" onClick={onCancel}>Cancel</Button>
        <Button variant="primary" onClick={onConfirm}>{ACCOUNTS.copy.meteredConfirm}</Button>
      </div>
    </Dialog>
  );
}

import { ACCOUNTS, UNITS, usageLimitLabel, type AccountKindId } from '#config';
import { Cloud, KeyRound, Orbit, Server, Sparkles, SquareTerminal, UserRound, Users, Zap, type LucideIcon } from 'lucide-react';
import { useRef } from 'react';
import type { AccountStatus, AccountUsage, Profile } from '../host/rpc';
import { asOfText, resetText, windowInfo } from './meta';
import { cn } from '../lib/cn';
import { Badge, Button, Dialog } from '../ui';
import { kindInfo } from '../store/profiles';

/** One icon per account type (ticket 68): your setup, another sign-in, a key, a cloud. */
const ICONS: Record<AccountKindId, LucideIcon> = {
  'claude-default': UserRound, 'gemini-default': Sparkles,
  'claude-subscription': Users, 'gemini-google': Users,
  'claude-api-key': KeyRound, 'gemini-api-key': KeyRound,
  'claude-bedrock': Cloud, 'claude-vertex': Cloud, 'gemini-vertex': Cloud,
  'claude-custom': Server,
  // ticket 275: Antigravity (a terminal agent): its own mark, so it is never mistaken for the Gemini CLI sparkle.
  'antigravity-default': Orbit, 'antigravity-google': Orbit,
  // ticket 458: Grok, the user's own `grok` sign-in.
  'grok-default': Zap,
  // Cursor's own mark (a terminal-prompt glyph), never the Gemini sparkle.
  'cursor-default': SquareTerminal,
};
export const accountKind = (p: Pick<Profile, 'kind' | 'provider'>): AccountKindId => p.kind ?? (p.provider === 'gemini' ? 'gemini-default' : p.provider === 'cursor' ? 'cursor-default' : 'claude-default');
export const AccountIcon = ({ account, className }: { account: Pick<Profile, 'kind' | 'provider'>; className?: string }) => {
  const Icon = ICONS[accountKind(account)];
  return <Icon aria-hidden className={cn('size-icon shrink-0 text-muted-foreground', className)} />;
};

export const MeteredBadge = () => <Badge tone="warning">{ACCOUNTS.copy.meteredBadge}</Badge>;
/** ticket 78: a custom endpoint the user marked "Local (free)" on a local address. */
export const LocalBadge = () => <Badge>{ACCOUNTS.copy.localBadge}</Badge>;

export const meterTone = (p: number): string => (p >= ACCOUNTS.usage.criticalAtPercent ? 'bg-error-foreground' : p >= ACCOUNTS.usage.warnAtPercent ? 'bg-warning-foreground' : 'bg-success-foreground');

/**
 * ticket 78: an account's usage, as Claude last reported it (5-hour window, weekly…): one small bar per window with its
 * percentage and reset time. Nothing when the CLI has not reported any.
 */
export function UsageMeter({ usage, className, asOf = false }: { usage: AccountUsage | undefined; className?: string; asOf?: boolean }) {
  const now = Date.now();
  const rows = (usage?.windows ?? []).filter((w) => (w.percent !== undefined || w.left !== undefined) && (w.resetsAt === undefined || w.resetsAt > now));
  const rank = (id: string, resetsAt?: number): number => {
    const role = usageLimitLabel(id, resetsAt).role;
    return role === 'weekly' ? 0 : role === 'session' ? 1 : 2;
  };
  rows.sort((a, b) => rank(a.id, a.resetsAt) - rank(b.id, b.resetsAt));
  if (rows.length === 0) return null;
  const plan = rows.filter((w) => rank(w.id, w.resetsAt) < 2);
  const pots = rows.filter((w) => rank(w.id, w.resetsAt) === 2);
  return (
    // ticket 82: one grid for all rows (name | bar | % | resets), so every bar starts and ends at the same x whatever
    // the reset text says. Each row is `display: contents` and keeps its data attribute for tests.
    <div data-testid="usage-meter" className={cn('grid grid-cols-[var(--idx-size-meter-label)_minmax(var(--idx-size-meter-bar-min),1fr)_var(--idx-size-meter-pct)] items-center gap-x-2 gap-y-1 text-2xs text-muted-foreground sm:grid-cols-[var(--idx-size-meter-label)_minmax(var(--idx-size-meter-bar-min),1fr)_var(--idx-size-meter-pct)_var(--idx-size-meter-reset)]', className)}>
      {plan.map((w) => {
        const p = Math.min(100, w.percent ?? 0);
        const reset = resetText(w.resetsAt, now);
        const info = windowInfo(w.id, w.resetsAt);
        const name = info.label;
        return (
          <div key={w.id} data-usage-window={w.id} className="contents">
            <span className="truncate" title={info.tooltip}>{name}</span>
            <span role="meter" aria-label={`${name} usage`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={p}
              className="relative h-1 overflow-hidden rounded-full bg-muted">
              <span className={cn('absolute inset-y-0 left-0 rounded-full', meterTone(w.percent ?? 0))} style={{ width: `${p}%` }} />
            </span>
            <span className="text-right tabular-nums">{w.percent}%</span>
            <span className="hidden truncate sm:inline">{reset ? `${ACCOUNTS.copy.usageResets} ${reset}` : ''}</span>
          </div>
        );
      })}
      {pots.map((w) => {
        const info = windowInfo(w.id, w.resetsAt);
        const reset = resetText(w.resetsAt, now);
        const money = w.left !== undefined ? `$${w.left.toFixed(2)}${w.cap !== undefined ? ` of $${w.cap.toFixed(2)}` : ''}` : `${w.percent}% used`;
        return (
          <p key={w.id} data-usage-pot={w.id} title={info.tooltip} className="col-span-full text-2xs text-muted-foreground">
            {info.label} · {money}{reset ? ` · ${ACCOUNTS.copy.usageResets} ${reset}` : ''}{info.applies ? ` · ${info.applies}` : ''}
          </p>
        );
      })}
      {asOf && usage ? <p data-testid="usage-asof" className="col-span-full text-2xs text-subtle-foreground">{ACCOUNTS.copy.usageAsOf(asOfText(usage.updatedAt, now))}</p> : null}
    </div>
  );
}

const STATE_LABEL: Record<AccountStatus['state'], string> = {
  'signed-in': ACCOUNTS.copy.signedIn, 'not-signed-in': ACCOUNTS.copy.notSignedIn, expired: ACCOUNTS.copy.expired,
  configured: ACCOUNTS.copy.configured, incomplete: ACCOUNTS.copy.incomplete, unknown: ACCOUNTS.copy.unknown,
};
const STATE_TONE: Record<AccountStatus['state'], string> = {
  'signed-in': 'bg-success-foreground', configured: 'bg-success-foreground', 'not-signed-in': 'bg-muted-foreground',
  expired: 'bg-warning-foreground', incomplete: 'bg-warning-foreground', unknown: 'bg-muted-foreground',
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
  'timed-out': 'Timed out', 'cli-missing': 'Claude Code not found', error: 'Check failed', 'no-answer': 'No answer',
};
export const stateLabel = (s: AccountStatus): string => (s.problem ? PROBLEM_LABEL[s.problem] : STATE_LABEL[s.state]);
/** "12:03" today, "Mon 12:03" before, from epoch ms. */
export function clockText(at: number, now = Date.now()): string {
  const d = new Date(at);
  const time = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  return new Date(now).toDateString() === d.toDateString() ? time : `${d.toLocaleDateString(undefined, { weekday: 'short' })} ${time}`;
}
/** "in 0.3 s" style duration for a check. */
const tookText = (ms: number): string => `${(ms / UNITS.secondMs).toFixed(ms < UNITS.secondMs ? 1 : 0)} s`;
export function StatusLine({ status, pending = false, omit, compact = false }: { status: AccountStatus | null | undefined; pending?: boolean; omit?: string; compact?: boolean }) {
  // ticket 274: a check in progress always says so, even when an older answer is on screen.
  if (pending) return <span role="status" data-testid="account-checking" className="text-xs text-muted-foreground">Checking…{status ? ` (last: ${stateLabel(status).toLowerCase()}, ${clockText(status.checkedAt)})` : ''}</span>;
  if (!status) return <span className="text-xs text-muted-foreground">{ACCOUNTS.copy.unknown}</span>;
  const label = stateLabel(status);
  const detail = detailWithout(status.detail, omit);
  const when = `checked ${clockText(status.checkedAt)}${status.elapsedMs !== undefined ? ` in ${tookText(status.elapsedMs)}` : ''}`;
  return (
    <span data-account-state={status.state} data-account-problem={status.problem} className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
      <span aria-hidden className={cn('size-1.5 shrink-0 rounded-full', status.problem ? 'bg-warning-foreground' : STATE_TONE[status.state])} />
      <span className="min-w-0 truncate" title={`${label}${status.detail ? ` · ${status.detail}` : ''} · ${when}`}>{label}{detail ? ` · ${detail}` : ''}{compact ? null : <> · <span data-testid="account-checked-at">{when}</span></>}</span>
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
        <Button ref={cancel} variant="outline" onClick={onCancel}>Cancel</Button>
        <Button onClick={onConfirm}>{ACCOUNTS.copy.meteredConfirm}</Button>
      </div>
    </Dialog>
  );
}

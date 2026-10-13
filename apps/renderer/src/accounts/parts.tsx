import { ACCOUNTS, type AccountKindId } from '#config';
import { Cloud, KeyRound, Server, Sparkles, UserRound, Users, type LucideIcon } from 'lucide-react';
import { useRef } from 'react';
import type { AccountStatus, AccountUsage, Profile } from '../host/rpc';
import { resetText, windowInfo } from './meta';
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
};
export const accountKind = (p: Pick<Profile, 'kind' | 'provider'>): AccountKindId => p.kind ?? (p.provider === 'gemini' ? 'gemini-default' : 'claude-default');
export const AccountIcon = ({ account, className }: { account: Pick<Profile, 'kind' | 'provider'>; className?: string }) => {
  const Icon = ICONS[accountKind(account)];
  return <Icon aria-hidden className={cn('size-icon shrink-0 text-muted-foreground', className)} />;
};

export const MeteredBadge = () => <Badge tone="warning">{ACCOUNTS.copy.meteredBadge}</Badge>;
/** ticket 78: a custom endpoint the user marked "Local (free)" on a local address. */
export const LocalBadge = () => <Badge>{ACCOUNTS.copy.localBadge}</Badge>;

const meterTone = (p: number): string => (p >= 100 ? 'bg-error-foreground' : p >= ACCOUNTS.usage.warnAtPercent ? 'bg-warning-foreground' : 'bg-success-foreground');

/**
 * ticket 78: an account's usage, as Claude last reported it (5-hour window, weekly…): one small bar per window with its
 * percentage and reset time. Nothing when the CLI has not reported any.
 */
export function UsageMeter({ usage, className }: { usage: AccountUsage | undefined; className?: string }) {
  const now = Date.now();
  const rows = (usage?.windows ?? []).filter((w) => w.percent !== undefined && (w.resetsAt === undefined || w.resetsAt > now));
  if (rows.length === 0) return null;
  return (
    <div data-testid="usage-meter" className={cn('flex flex-col gap-1', className)}>
      {rows.map((w) => {
        const p = Math.min(100, w.percent ?? 0);
        const reset = resetText(w.resetsAt, now);
        const name = windowInfo(w.id).label;
        return (
          <div key={w.id} data-usage-window={w.id} className="flex items-center gap-2 text-2xs text-muted-foreground">
            <span className="w-28 shrink-0 truncate">{name}</span>
            <span role="meter" aria-label={`${name} usage`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={p}
              className="relative h-1 min-w-12 flex-1 overflow-hidden rounded-full bg-muted">
              <span className={cn('absolute inset-y-0 left-0 rounded-full', meterTone(w.percent ?? 0))} style={{ width: `${p}%` }} />
            </span>
            <span className="w-9 shrink-0 text-right tabular-nums">{w.percent}%</span>
            {reset ? <span className="hidden shrink-0 sm:inline">{ACCOUNTS.copy.usageResets} {reset}</span> : null}
          </div>
        );
      })}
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
export function StatusLine({ status, pending = false }: { status: AccountStatus | null | undefined; pending?: boolean }) {
  if (pending && !status) return <span className="text-xs text-muted-foreground">Checking…</span>;
  if (!status) return <span className="text-xs text-muted-foreground">{ACCOUNTS.copy.unknown}</span>;
  return (
    <span data-account-state={status.state} className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
      <span aria-hidden className={cn('size-1.5 shrink-0 rounded-full', STATE_TONE[status.state])} />
      <span className="truncate">{STATE_LABEL[status.state]}{status.detail ? ` · ${status.detail}` : ''}</span>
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

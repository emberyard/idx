import { ACCOUNTS } from '#config';
import { cn } from '../lib/cn';
import { useIdx } from '../store/context';
import { isMetered, kindInfo } from '../store/profiles';
import { AccountIcon } from './parts';

const builtIn = new Set<string>(Object.values(ACCOUNTS.defaultIds));

/**
 * ticket 68: the chat's account, subtly, in the chat header. Quiet for a user with only the built-in accounts (zero setup);
 * shown once they have added accounts, or always for a chat on an added one. Metered reads in the warning tone.
 */
export function AccountChip({ sessionId, className }: { sessionId: string; className?: string | undefined }) {
  const profileId = useIdx((s) => s.sessions[sessionId]?.profileId ?? null);
  const account = useIdx((s) => s.profiles.find((p) => p.id === profileId) ?? null);
  const hasAdded = useIdx((s) => s.profiles.some((p) => !builtIn.has(p.id)));
  if (!account || (!hasAdded && builtIn.has(account.id))) return null;
  const metered = isMetered(account);
  return (
    <span data-testid="account-chip" data-metered={metered || undefined}
      title={`Account: ${account.label} · ${kindInfo(account).label}${metered ? ` · ${ACCOUNTS.copy.meteredBadge}` : ''}`}
      className={cn('inline-flex h-control-xs min-w-0 shrink items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground [&_svg]:size-icon-sm',
        metered && 'text-warning-foreground', className)}>
      <AccountIcon account={account} className={cn('size-icon-sm', metered && 'text-warning-foreground')} />
      <span className="truncate">{account.label}</span>
    </span>
  );
}

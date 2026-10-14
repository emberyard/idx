import { ACCOUNTS } from '#config';
import { cn } from '../lib/cn';
import { useIdx } from '../store/context';
import { isMetered, kindInfo } from '../store/profiles';
import { autoLabel, planOf, topWindow, useAccountMeta, windowInfo } from './meta';
import { AccountIcon } from './parts';

const builtIn = new Set<string>(Object.values(ACCOUNTS.defaultIds));

/**
 * ticket 68 + 78: the chat's account in the chat header: the user's name plus the plan the CLI reports ("Personal ·
 * Max"), and the busiest usage window as a tooltip line. Quiet for a zero-setup user until the CLI has reported a
 * plan (then "which connection is this" is worth the space). Metered reads in the warning tone.
 */
export function AccountChip({ sessionId, className }: { sessionId: string; className?: string | undefined }) {
  const profileId = useIdx((s) => s.sessions[sessionId]?.profileId ?? null);
  const account = useIdx((s) => s.profiles.find((p) => p.id === profileId) ?? null);
  const details = useAccountMeta((s) => (profileId ? s.details[profileId] : undefined));
  const usage = useAccountMeta((s) => (profileId ? s.usage[profileId] : undefined));
  const hasAdded = useIdx((s) => s.profiles.some((p) => !builtIn.has(p.id)));
  // ticket 156: Gemini never reports a plan, so waiting for one would hide its account for good: a Gemini chat always names it.
  if (!account || (!hasAdded && builtIn.has(account.id) && !details?.plan && account.provider !== 'gemini')) return null;
  const metered = isMetered(account);
  const plan = planOf(details);
  const top = topWindow(usage);
  const title = [
    `Account: ${account.label}`,
    autoLabel(account, details),
    ...(top?.percent !== undefined ? [`${windowInfo(top.id).label}: ${top.percent}% used`] : []),
    ...(metered ? [ACCOUNTS.copy.meteredBadge] : []),
  ].join('\n');
  return (
    <span data-testid="account-chip" data-metered={metered || undefined} title={title} aria-label={`Account: ${account.label}${plan ? ` · ${plan}` : ''}`}
      className={cn('inline-flex h-control-xs min-w-0 shrink items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground [&_svg]:size-icon-sm',
        metered && 'text-warning-foreground', className)}>
      <AccountIcon account={account} className={cn('size-icon-sm', metered && 'text-warning-foreground')} />
      <span className="truncate">{account.label}</span>
      {plan ? <span data-testid="account-chip-plan" className="shrink-0 text-subtle-foreground">· {plan}</span> : null}
      <span className="sr-only">{kindInfo(account).label}</span>
    </span>
  );
}

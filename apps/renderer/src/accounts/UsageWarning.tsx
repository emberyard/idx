import { ACCOUNTS } from '#config';
import { Gauge } from 'lucide-react';
import { useIdx } from '../store/context';
import { resetText, topWindow, useAccountMeta, usageWarns, windowInfo } from './meta';

/**
 * ticket 78: a calm line above the composer once the chat's account has used ≥ ACCOUNTS.usage.warnAtPercent of a
 * window (as Claude last reported it). Informational only; the hard stop stays Claude's own limit notice.
 */
export function UsageWarning({ profileId }: { profileId: string | null }) {
  const account = useIdx((s) => s.profiles.find((p) => p.id === profileId) ?? null);
  const usage = useAccountMeta((s) => (profileId ? s.usage[profileId] : undefined));
  const top = topWindow(usage);
  if (!account || !top || !usageWarns(top) || top.percent === undefined) return null;
  const reset = resetText(top.resetsAt);
  return (
    <p role="status" data-testid="usage-warning" className="mb-2 flex items-center gap-1.5 px-1 text-xs text-muted-foreground">
      <Gauge aria-hidden className="size-icon-sm shrink-0 text-warning-foreground" />
      <span className="min-w-0 truncate">
        {ACCOUNTS.copy.usageWarning(account.label, windowInfo(top.id).label, Math.min(100, top.percent))}
        {reset ? ` ${ACCOUNTS.copy.usageResets} ${reset}.` : ''}
      </span>
    </p>
  );
}

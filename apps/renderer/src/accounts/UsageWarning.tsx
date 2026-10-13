import { ACCOUNTS } from '#config';
import { Gauge } from 'lucide-react';
import { useMemo } from 'react';
import { latestLimit } from '../chat/timeline';
import type { Message } from '../host/rpc';
import { useIdx } from '../store/context';
import { resetText, topWindow, useAccountMeta, usageWarns, windowInfo } from './meta';

/**
 * ticket 78: a calm line above the composer once the chat's account has used ≥ ACCOUNTS.usage.warnAtPercent of a
 * window (as Claude last reported it). Informational only; the hard stop stays Claude's own limit notice. Quiet while
 * this chat's own limit banner is up (it says the same thing, with "Continue with another account…").
 */
const NONE: readonly Message[] = [];
export function UsageWarning({ profileId, sessionId = null }: { profileId: string | null; sessionId?: string | null }) {
  const messages = useIdx((s) => (sessionId ? s.messages[sessionId] ?? NONE : NONE));
  const banner = useMemo(() => {
    const l = latestLimit(messages);
    return l !== null && l.limitStatus !== 'allowed' && (l.resetsAt === undefined || l.resetsAt > Date.now());
  }, [messages]);
  const account = useIdx((s) => s.profiles.find((p) => p.id === profileId) ?? null);
  const usage = useAccountMeta((s) => (profileId ? s.usage[profileId] : undefined));
  const top = topWindow(usage);
  if (banner || !account || !top || !usageWarns(top) || top.percent === undefined) return null;
  const reset = resetText(top.resetsAt);
  return (
    <p role="status" data-testid="usage-warning" className="mb-2 flex items-center gap-1.5 px-1 text-xs text-muted-foreground">
      <Gauge aria-hidden className="size-icon-sm shrink-0 text-warning-foreground" />
      <span className="min-w-0 truncate">
        {ACCOUNTS.copy.usageWarning(account.label, windowInfo(top.id).short, Math.min(100, top.percent))}
        {reset ? ` ${ACCOUNTS.copy.usageResets} ${reset}.` : ''}
      </span>
    </p>
  );
}

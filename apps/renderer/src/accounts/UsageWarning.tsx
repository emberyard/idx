import { ACCOUNTS, USAGE_STRIP } from '#config';
import { SPEND_ALERTS, projectRunOut } from '@idx/protocol/config-spend';
import { Gauge } from 'lucide-react';
import { useMemo } from 'react';
import { latestLimit } from '../chat/timeline';
import type { Message } from '../host/rpc';
import { useIdx } from '../store/context';
import { useLab } from '../store/labs';
import { asOfText, displayUsagePercent, readingMeasuredAt, resetText, topWindow, usageAnnouncement, usageIsStale, useAccountMeta, usageWarns, whenText, windowInfo } from './meta';

/**
 * ticket 78 / ticket 754: a calm line above the composer only when this chat's account crosses the warning threshold
 * while the chat is open. The number is the account's current reading (the same one as the usage bar), never the
 * percent baked into an older notice. Quiet while a reached-limit banner is up.
 */
const NONE: readonly Message[] = [];
export function UsageWarning({ profileId, sessionId = null }: { profileId: string | null; sessionId?: string | null }) {
  const messages = useIdx((s) => (sessionId ? s.messages[sessionId] ?? NONE : NONE));
  // A reached limit shows inline (with "Continue with another account"); it silences this line.
  const limit = useMemo(() => {
    const l = latestLimit(messages);
    return l !== null && l.limitStatus !== 'allowed' && (l.resetsAt === undefined || l.resetsAt > Date.now()) ? l : null;
  }, [messages]);
  const banner = limit !== null && limit.limitStatus !== 'allowed_warning';
  const account = useIdx((s) => s.profiles.find((p) => p.id === profileId) ?? null);
  const usage = useAccountMeta((s) => (profileId ? s.usage[profileId] : undefined));
  const top = topWindow(usage);
  const percent = displayUsagePercent(top?.percent);
  const latestUserTs = useMemo(() => messages.reduce<number | undefined>((max, m) => (m.role === 'user' ? Math.max(max ?? 0, m.ts) : max), undefined), [messages]);
  const now = Date.now();
  const show = usageAnnouncement(sessionId, percent, latestUserTs, now);
  const paceOn = useLab(SPEND_ALERTS.labId).state !== 'off';
  if (banner || !show || !account || !top || !usageWarns(top) || percent === undefined) return null;
  const measuredAt = readingMeasuredAt(usage);
  const stale = usageIsStale(measuredAt, now) && measuredAt !== undefined ? ACCOUNTS.copy.usageStaleAsOf(asOfText(measuredAt, now)) : null;
  // ticket 747 P5: when the pace so far says this window runs out BEFORE its reset, say the time instead of only a percent.
  const outAt = paceOn && top.resetsAt !== undefined ? projectRunOut({ percent, resetsAt: top.resetsAt, windowMs: USAGE_STRIP.windowMs[top.id], now }) : null;
  const body = outAt !== null && top.resetsAt !== undefined
    ? SPEND_ALERTS.copy.pace.runsOut(account.label, windowInfo(top.id, top.resetsAt).short, percent, whenText(outAt, now), whenText(top.resetsAt, now))
    : ACCOUNTS.copy.approachingLine(windowInfo(top.id, top.resetsAt).short, percent, resetText(top.resetsAt, now) ?? null);
  return (
    <p role="status" data-testid="usage-warning" data-pace={outAt !== null || undefined} className="mb-2 flex items-center gap-1.5 px-1 text-xs text-muted-foreground">
      <Gauge aria-hidden className="size-icon-sm shrink-0 text-warning-foreground" />
      <span className="min-w-0 truncate">{body}{stale ? ` · ${stale}` : ''}</span>
    </p>
  );
}

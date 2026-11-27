import { ACCOUNTS, USAGE_STRIP } from '#config';
import { SPEND_ALERTS, projectRunOut } from '@idx/protocol/config-spend';
import { Gauge } from 'lucide-react';
import { limitPercentText } from '@idx/protocol/limit-view';

import { latestLimit } from '../chat/timeline';
import type { Message } from '../host/rpc';
import { useIdx } from '../store/context';
import { useLab } from '../store/labs';
import { asOfText, displayUsagePercent, readingMeasuredAt, resetText, topWindow, usageAnnouncement, usageIsStale, useAccountMeta, usageWarns, whenText, windowInfo } from './meta';
import { useChatLimit } from './limit';

/**
 * ticket 78 / ticket 754: a calm line above the composer only when this chat's account crosses the warning threshold
 * while the chat is open. The number is the account's current reading (the same one as the usage bar), never the
 * percent baked into an older notice. Quiet while a reached-limit banner is up.
 */
const NONE: readonly Message[] = [];
const userTsHit = new WeakMap<Message, { len: number; prev: Message | undefined; last: Message; ts: number | undefined }>();

/** The newest user message time. A streamed assistant tail does not change it. */
function lastUserTs(messages: readonly Message[]): number | undefined {
  const head = messages[0];
  const last = messages[messages.length - 1];
  const len = messages.length;
  const prev = len > 1 ? messages[len - 2] : undefined;
  const hit = head ? userTsHit.get(head) : undefined;
  if (head && hit && last && hit.len === len && prev === hit.prev && (hit.last === last || (hit.last.role !== 'user' && last.role !== 'user'))) {
    if (hit.last !== last) userTsHit.set(head, { len, prev, last, ts: hit.ts });
    return hit.ts;
  }
  let ts: number | undefined;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m?.role === 'user') { ts = m.ts; break; }
  }
  if (head && last) userTsHit.set(head, { len, prev, last, ts });
  return ts;
}

export function UsageWarning({ profileId, sessionId = null }: { profileId: string | null; sessionId?: string | null }) {
  // A reached limit shows inline (with "Continue with another account"); it silences this line.
  const { reach } = useChatLimit(sessionId);
  const limit = useIdx((s) => {
    const l = latestLimit(sessionId ? s.messages[sessionId] ?? NONE : NONE);
    // A refusal counts only while the one limit rule (accounts/limit.ts) still holds it.
    if (l !== null && l.limitStatus === 'rejected' && reach === null) return null;
    return l !== null && l.limitStatus !== 'allowed' && (l.resetsAt === undefined || l.resetsAt > Date.now()) ? l : null;
  });
  const banner = limit !== null && limit.limitStatus !== 'allowed_warning';
  const account = useIdx((s) => s.profiles.find((p) => p.id === profileId) ?? null);
  const usage = useAccountMeta((s) => (profileId ? s.usage[profileId] : undefined));
  const top = topWindow(usage);
  const percent = displayUsagePercent(top?.percent);
  const latestUserTs = useIdx((s) => lastUserTs(sessionId ? s.messages[sessionId] ?? NONE : NONE));
  const now = Date.now();
  const show = usageAnnouncement(sessionId, percent, latestUserTs, now);
  const paceOn = useLab(SPEND_ALERTS.labId).state !== 'off';
  if (banner || !show || !account || !top || !usageWarns(top) || percent === undefined) return null;
  // The age of THIS window's figure (a report about another window does not make it new).
  const measuredAt = top.at ?? readingMeasuredAt(usage);
  const stale = usageIsStale(measuredAt, now) && measuredAt !== undefined ? ACCOUNTS.copy.usageStaleAsOf(asOfText(measuredAt, now)) : null;
  // ticket 747 P5: when the pace so far says this window runs out BEFORE its reset, say the time instead of only a percent.
  const outAt = paceOn && top.resetsAt !== undefined ? projectRunOut({ percent, resetsAt: top.resetsAt, windowMs: USAGE_STRIP.windowMs[top.id], now }) : null;
  const body = outAt !== null && top.resetsAt !== undefined
    ? SPEND_ALERTS.copy.pace.runsOut(account.label, windowInfo(top.id, top.resetsAt).short, limitPercentText(percent), whenText(outAt, now), whenText(top.resetsAt, now))
    : ACCOUNTS.copy.approachingLine(windowInfo(top.id, top.resetsAt).short, percent, resetText(top.resetsAt, now) ?? null);
  return (
    <p role="status" data-testid="usage-warning" data-pace={outAt !== null || undefined} className="mb-2 flex items-center gap-1.5 px-1 text-xs text-muted-foreground">
      <Gauge aria-hidden className="size-icon-sm shrink-0 text-attn" />
      <span className="min-w-0 truncate">{body}{stale ? ` · ${stale}` : ''}</span>
    </p>
  );
}

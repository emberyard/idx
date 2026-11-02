import { CHAT_HEADER_METER, USAGE_STRIP } from '#config';
import { useMemo } from 'react';
import { useAccountMeta } from '../accounts/meta';
import { cn } from '../lib/cn';
import { useNow } from '../lib/useNow';
import { EMPTY_MESSAGES } from '../store/store';
import { useIdx } from '../store/context';
import { latestContext } from './timeline';
import { headerMeterWindows } from '../usage/barModel';
import { setUsagePanelOpen } from '../usage/usagePanel';
import { stripAccounts } from '../usage/stripModel';

/**
 * Ticket 798: weekly, 5-hour (when reported) and this chat's context, one still line beside the title.
 * Nothing is guessed: no reading, no line. A click opens the usage panel.
 */
export function ChatHeaderMeter({ sessionId, profileId, className }: { sessionId: string; profileId: string | null; className?: string | undefined }) {
  const profiles = useIdx((s) => s.profiles);
  const usage = useAccountMeta((s) => s.usage);
  const details = useAccountMeta((s) => s.details);
  const messages = useIdx((s) => s.messages[sessionId] ?? EMPTY_MESSAGES);
  const now = useNow(USAGE_STRIP.tickMs);
  const windows = useMemo(() => {
    const mine = profiles.filter((p) => p.id === profileId);
    return headerMeterWindows(stripAccounts(mine, usage, details, now)[0]);
  }, [profiles, profileId, usage, details, now]);
  const context = useMemo(() => {
    const ctx = latestContext(messages);
    if (!ctx || ctx.maxTokens <= 0 || !Number.isFinite(ctx.percentage)) return undefined;
    return Math.round(ctx.percentage);
  }, [messages]);
  if (windows.length === 0 && context === undefined) return null;
  const bits = [
    ...windows.map((w) => CHAT_HEADER_METER.segment(w.short, w.percent ?? 100)),
    ...(context !== undefined ? [CHAT_HEADER_METER.segment(CHAT_HEADER_METER.context, context)] : []),
  ];
  return (
    <button type="button" data-testid="chat-header-meter" aria-haspopup="dialog" aria-label={`${CHAT_HEADER_METER.aria}. ${bits.join(', ')}. ${CHAT_HEADER_METER.open}`}
      title={CHAT_HEADER_METER.open} onClick={() => setUsagePanelOpen(true)}
      className={cn('inline-flex h-auto min-h-control-xs min-w-0 max-w-full flex-wrap items-center gap-x-2 gap-y-0.5 rounded-md px-1 text-xs tabular-nums text-muted-foreground hover:bg-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', className)}>
      {windows.map((w) => <Seg key={w.id} name={w.short} percent={w.percent ?? 100} />)}
      {context !== undefined ? <Seg name={CHAT_HEADER_METER.context} percent={context} /> : null}
    </button>
  );
}

function Seg({ name, percent }: { name: string; percent: number }) {
  const p = Math.min(100, Math.max(0, percent));
  return (
    <span className="inline-flex items-center gap-1">
      <span>{name}</span>
      <span role="meter" aria-label={CHAT_HEADER_METER.segment(name, p)} aria-valuemin={0} aria-valuemax={100} aria-valuenow={p}
        className="relative h-1 w-9 overflow-hidden rounded-full bg-muted">
        <span className="absolute inset-y-0 left-0 rounded-full bg-foreground/50" style={{ width: `${p}%` }} />
      </span>
      <span>{p}%</span>
    </span>
  );
}

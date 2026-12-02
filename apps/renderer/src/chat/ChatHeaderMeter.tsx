import { CACHE_WARM, CHAT_HEADER_METER, CHAT_TOTALS, CLI_FEATURES, PRICE_TABLE, USAGE_STRIP } from '#config';
import { limitPercentText } from '@idx/protocol/limit-view';
import { cacheWarm } from './cacheWarm';
import { useMemo } from 'react';
import { useAccountMeta } from '../accounts/meta';
import { accountKind } from '../accounts/parts';
import { cn } from '../lib/cn';
import { useNow } from '../lib/useNow';
import { EMPTY_MESSAGES } from '../store/store';
import { useIdx } from '../store/context';
import { latestContext } from './timeline';
import { chatTotals } from './chatTotals';
import { formatTokens, formatUsd, joinSentences } from '../lib/format';
import { headerMeterWindows } from '../usage/barModel';
import { setUsagePanelOpen } from '../usage/usagePanel';
import { stripAccounts } from '../usage/stripModel';
import { Button, Tooltip } from '../ui';

/**
 * Ticket 798: weekly, 5-hour (when reported) and this chat's context, one still line beside the title.
 * Nothing is guessed: no reading, no line. A click opens the usage panel.
 */
export function ChatHeaderMeter({ sessionId, profileId, className }: { sessionId: string; profileId: string | null; className?: string | undefined }) {
  const profiles = useIdx((s) => s.profiles);
  const usage = useAccountMeta((s) => s.usage);
  const details = useAccountMeta((s) => s.details);
  const clocks = useAccountMeta((s) => Object.keys(s.usage).length > 0);
  const now = useNow(clocks ? USAGE_STRIP.tickMs : 0);
  const totals = useIdx((s) => chatTotals(s.messages[sessionId] ?? EMPTY_MESSAGES, now, s.sessions[sessionId]?.kind));
  const ctxFull = useIdx((s) => latestContext(s.messages[sessionId] ?? EMPTY_MESSAGES));
  const asked = useIdx((s) => (s.messages[sessionId] ?? EMPTY_MESSAGES).some((m) => m.role === 'user'));
  const windows = useMemo(() => {
    const mine = profiles.filter((p) => p.id === profileId);
    return headerMeterWindows(stripAccounts(mine, usage, details, now)[0]);
  }, [profiles, profileId, usage, details, now]);
  const context = ctxFull && ctxFull.maxTokens > 0 && Number.isFinite(ctxFull.percentage) ? Math.round(ctxFull.percentage) : undefined;
  const cacheKind = useIdx((s) => s.sessions[sessionId]?.kind);
  const cacheWorking = useIdx((s) => s.sessions[sessionId]?.status === 'working');
  const messagesNow = useIdx((s) => s.messages[sessionId] ?? EMPTY_MESSAGES);
  const profile = profiles.find((p) => p.id === profileId);
  const kind = profile ? (accountKind(profile).split('-')[0] as string) : undefined;

  // A CLI that reports no context says so; one that does says it is waiting for its first reading. Nothing is guessed.
  const reports = kind === undefined ? undefined : CHAT_HEADER_METER.reports[kind];
  const gap = context !== undefined || reports === undefined ? undefined : reports ? (asked ? CHAT_HEADER_METER.waiting : undefined) : CHAT_HEADER_METER.none;
  const cost = totals.reported || totals.estimated ? formatUsd(totals.costUsd) : undefined;
  const cliName = kind === undefined ? '' : CLI_FEATURES.names[kind as 'cursor'] ?? '';
  // Hover: everything this chat has used, with the source of every figure. Nothing is guessed; a CLI that reports nothing says so.
  const detail = [
    totals.turns > 0 ? CHAT_TOTALS.tokens(formatTokens(totals.inputTokens), formatTokens(totals.outputTokens)) : reports === false ? CHAT_TOTALS.notReported(cliName) : CHAT_TOTALS.none,
    ctxFull ? CHAT_TOTALS.context(formatTokens(ctxFull.usedTokens), formatTokens(ctxFull.maxTokens), context ?? 0) : reports === false ? CHAT_HEADER_METER.noneWhy(cliName) : undefined,
    cost !== undefined ? `${CHAT_TOTALS.cost(`≈ ${cost}`)} (${totals.estimated && !totals.reported ? CHAT_TOTALS.estimate(totals.pricedAs ?? '', PRICE_TABLE.checked) : totals.reported && !totals.estimated ? CHAT_TOTALS.reported : `${CHAT_TOTALS.reported}; the rest ${CHAT_TOTALS.estimate(totals.pricedAs ?? '', PRICE_TABLE.checked)}`})` : totals.unpriced > 0 ? CHAT_TOTALS.noPrice(totals.unpricedModel ?? cliName) : undefined,
    totals.unpriced > 0 && cost !== undefined ? CHAT_TOTALS.partial(totals.unpriced) : undefined,
  ].filter((x): x is string => x !== undefined);
  // ticket 1176 (H1): the cache note that was its own header chip now lives in this button's hover text, including the countdown.
  const cache = cacheKind === 'claude' && !cacheWorking ? cacheWarm(messagesNow, now) : null;
  const cacheCountdown = cache ? (cache.state === 'warm' ? CACHE_WARM.copy.warm(cache.minutes) : CACHE_WARM.copy.cold) : undefined;
  const cacheLine = cache ? `${CACHE_WARM.copy.title}: ${cacheCountdown}. ${cache.state === 'warm' ? CACHE_WARM.copy.warmTip(CACHE_WARM.ttlNames[cache.ttl]) : CACHE_WARM.copy.coldTip(CACHE_WARM.ttlNames[cache.ttl])}` : undefined;
  // A waiting sentence ("Context after the next reply") is not a meter. Show the line only when a number exists, or the cache countdown does.
  // ticket 1183: at rest the button carries only numbers (context, cost, plan windows). "Not priced" and a waiting "Context" are hover text, never a chip.
  if (windows.length === 0 && context === undefined && cost === undefined && !cache) return null;
  // At rest the button shows the context and the cost; the plan windows (weekly, 5-hour) show only when nothing else does, and always in the hover text.
  const showWindows = context === undefined && cost === undefined;
  const bits = [
    ...windows.map((w) => CHAT_HEADER_METER.segmentOf(w.short, limitPercentText(Math.min(100, Math.max(0, w.percent ?? 100))))),
    ...(context !== undefined ? [CHAT_HEADER_METER.segment(CHAT_HEADER_METER.context, context)] : []),
  ];
  const tip = [...bits, ...detail, cacheLine, gap, CHAT_HEADER_METER.open].filter((x): x is string => !!x).join('\n');
  return (
    <Tooltip label={tip} className="min-w-0 max-w-full">
      <Button variant="quiet" size="sm" data-testid="chat-header-meter" data-ttl={cache?.ttl} aria-haspopup="dialog" aria-label={joinSentences([CHAT_HEADER_METER.aria, ...bits, ...detail, cacheCountdown, gap, CHAT_HEADER_METER.open])}
        aria-description={tip} onClick={() => setUsagePanelOpen(true)} className={cn('inline-flex min-w-0 max-w-full items-center gap-x-2 tabular-nums text-muted-foreground', className)}>
        {showWindows ? windows.map((w) => <Seg key={w.id} name={w.short} percent={w.percent ?? 100} limit />) : null}
        {context !== undefined ? <Seg name={CHAT_HEADER_METER.context} percent={context} /> : null}
        {cost !== undefined ? <span data-testid="chat-header-cost">{cost}</span> : null}
      </Button>
    </Tooltip>
  );
}

/** `limit`: a plan window, whose figure is the one limit direction ("19% left"); without it the figure is a plain share (context). */
function Seg({ name, percent, limit = false }: { name: string; percent: number; limit?: boolean }) {
  const p = Math.min(100, Math.max(0, percent));
  return (
    <span className="inline-flex items-center gap-1">
      <span>{name}</span>
      <span role="meter" aria-label={limit ? CHAT_HEADER_METER.segmentOf(name, limitPercentText(p)) : CHAT_HEADER_METER.segment(name, p)} aria-valuemin={0} aria-valuemax={100} aria-valuenow={p}>{limit ? limitPercentText(p) : `${p}%`}</span>
    </span>
  );
}

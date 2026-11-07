import { CHAT_HEADER_METER, CHAT_TOTALS, CLI_FEATURES, PRICE_TABLE, USAGE_STRIP } from '#config';
import { useMemo } from 'react';
import { useAccountMeta } from '../accounts/meta';
import { accountKind } from '../accounts/parts';
import { cn } from '../lib/cn';
import { useNow } from '../lib/useNow';
import { EMPTY_MESSAGES } from '../store/store';
import { useIdx } from '../store/context';
import { latestContext } from './timeline';
import { chatTotals } from './chatTotals';
import { formatTokens, formatUsd } from '../lib/format';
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
  const clocks = useAccountMeta((s) => Object.keys(s.usage).length > 0);
  const now = useNow(clocks ? USAGE_STRIP.tickMs : 0);
  const windows = useMemo(() => {
    const mine = profiles.filter((p) => p.id === profileId);
    return headerMeterWindows(stripAccounts(mine, usage, details, now)[0]);
  }, [profiles, profileId, usage, details, now]);
  const context = useMemo(() => {
    const ctx = latestContext(messages);
    if (!ctx || ctx.maxTokens <= 0 || !Number.isFinite(ctx.percentage)) return undefined;
    return Math.round(ctx.percentage);
  }, [messages]);
  const profile = profiles.find((p) => p.id === profileId);
  const kind = profile ? (accountKind(profile).split('-')[0] as string) : undefined;
  const totals = useMemo(() => chatTotals(messages, now), [messages, now]);
  const asked = messages.some((m) => m.role === 'user');
  // A CLI that reports no context says so; one that does says it is waiting for its first reading. Nothing is guessed.
  const reports = kind === undefined ? undefined : CHAT_HEADER_METER.reports[kind];
  const gap = context !== undefined || reports === undefined ? undefined : reports ? (asked ? CHAT_HEADER_METER.waiting : undefined) : CHAT_HEADER_METER.none;
  const cost = totals.reported || totals.estimated ? formatUsd(totals.costUsd) : undefined;
  const ctxFull = useMemo(() => latestContext(messages), [messages]);
  const cliName = kind === undefined ? '' : CLI_FEATURES.names[kind as 'cursor'] ?? '';
  // Hover: everything this chat has used, with the source of every figure. Nothing is guessed; a CLI that reports nothing says so.
  const detail = [
    totals.turns > 0 ? CHAT_TOTALS.tokens(formatTokens(totals.inputTokens), formatTokens(totals.outputTokens)) : reports === false ? CHAT_TOTALS.notReported(cliName) : CHAT_TOTALS.none,
    ctxFull ? CHAT_TOTALS.context(formatTokens(ctxFull.usedTokens), formatTokens(ctxFull.maxTokens), context ?? 0) : reports === false ? CHAT_HEADER_METER.noneWhy(cliName) : undefined,
    cost !== undefined ? `${CHAT_TOTALS.cost(`≈ ${cost}`)} (${totals.estimated && !totals.reported ? CHAT_TOTALS.estimate(totals.pricedAs ?? '', PRICE_TABLE.checked) : totals.reported && !totals.estimated ? CHAT_TOTALS.reported : `${CHAT_TOTALS.reported}; the rest ${CHAT_TOTALS.estimate(totals.pricedAs ?? '', PRICE_TABLE.checked)}`})` : totals.unpriced > 0 ? CHAT_TOTALS.noPrice(totals.unpricedModel ?? cliName) : undefined,
    totals.unpriced > 0 && cost !== undefined ? CHAT_TOTALS.partial(totals.unpriced) : undefined,
  ].filter((x): x is string => x !== undefined);
  // A waiting sentence ("Context after the next reply") is not a meter. Show the line only when a number exists.
  if (windows.length === 0 && context === undefined && cost === undefined && totals.unpriced === 0) return null;
  const bits = [
    ...windows.map((w) => CHAT_HEADER_METER.segment(w.short, w.percent ?? 100)),
    ...(context !== undefined ? [CHAT_HEADER_METER.segment(CHAT_HEADER_METER.context, context)] : []),
  ];
  return (
    <button type="button" data-testid="chat-header-meter" aria-haspopup="dialog" aria-label={`${CHAT_HEADER_METER.aria}. ${[...bits, ...detail, gap].filter((x): x is string => !!x).join('. ')}. ${CHAT_HEADER_METER.open}`}
      title={[...detail, gap, CHAT_HEADER_METER.open].filter((x): x is string => !!x).join('\n')} onClick={() => setUsagePanelOpen(true)}
      className={cn('inline-flex h-auto min-h-control-xs min-w-0 max-w-full flex-wrap items-center gap-x-2 gap-y-0.5 rounded-md px-1 text-xs tabular-nums text-muted-foreground hover:bg-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', className)}>
      {windows.map((w) => <Seg key={w.id} name={w.short} percent={w.percent ?? 100} />)}
      {context !== undefined ? <Seg name={CHAT_HEADER_METER.context} percent={context} /> : null}
      {cost !== undefined ? <span data-testid="chat-header-cost">{`≈ ${cost}${totals.estimated ? ` ${CHAT_TOTALS.estimateShort}` : ''}`}</span> : null}
      {cost === undefined && totals.unpriced > 0 ? <span data-testid="chat-header-unpriced">{CHAT_TOTALS.unpricedShort}</span> : null}
      {gap !== undefined ? <span data-testid="chat-header-context-gap" title={reports === false ? CHAT_HEADER_METER.noneWhy(CLI_FEATURES.names[kind as 'cursor']) : gap}>{reports ? CHAT_HEADER_METER.context : gap}</span> : null}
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

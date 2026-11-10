import { ACCOUNTS, AGENT_ACTIVITY, CONTEXT_MAP, CONTEXT_RING } from '#config';
import { CircleAlert } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Popover } from '../chat/ChatStatus';
import { sliceLabel } from '../chat/ContextMapView';
import { chatCli } from '../chat/cliFeatures';
import { latestContext } from '../chat/timeline';
import { useIsAntigravityChat } from '../antigravity/AntigravityChat';
import type { ContextMap } from '../host/rpc';
import { errorMessage } from '../lib/useAsync';
import { cn } from '../lib/cn';
import { formatTokens } from '../lib/format';
import { EMPTY_MESSAGES } from '../store/store';
import { useClient, useIdx } from '../store/context';

/**
 * Ticket 810: a small ring beside Send. Calm until the window is near full, then amber.
 * Click opens used/limit and, only when the CLI sent categories, that breakdown.
 */
export function ContextRing({ sessionId }: { sessionId: string }) {
  const ctx = useIdx((s) => latestContext(s.messages[sessionId] ?? EMPTY_MESSAGES));
  const kind = useIdx((s) => s.sessions[sessionId]?.kind);
  const cli = chatCli(kind, useIsAntigravityChat(sessionId));
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  if (!ctx || ctx.maxTokens <= 0) return null;
  const pct = Math.min(100, Math.max(0, ctx.percentage));
  const near = pct >= AGENT_ACTIVITY.contextWarnPercent;
  const full = pct >= AGENT_ACTIVITY.contextAlertPercent;
  const level = full ? ACCOUNTS.copy.meterFull : near ? ACCOUNTS.copy.meterNear : null;
  const used = formatTokens(ctx.usedTokens);
  const max = formatTokens(ctx.maxTokens);
  const tip = CONTEXT_RING.tooltip(used, max) + (level ? ` · ${level}` : '');
  const title = CONTEXT_RING.title(used, max) + (level ? ` · ${level}` : '');
  return (
    <>
      <button
        ref={anchor}
        type="button"
        data-testid="context-ring"
        data-tone={near ? 'near' : 'calm'}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={tip}
        title={tip}
        onClick={() => setOpen(!open)}
        className={cn(
          'inline-flex size-control-sm shrink-0 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          full ? 'text-danger' : near ? 'text-attn' : 'text-foreground',
        )}
      >
        <svg viewBox="0 0 20 20" className="size-icon" aria-hidden>
          <circle cx="10" cy="10" r="7" fill="none" stroke="var(--idx-border)" strokeWidth="2" />
          <circle
            cx="10" cy="10" r="7" fill="none" stroke="currentColor" strokeWidth="2" pathLength={100}
            strokeDasharray={`${pct} 100`} strokeLinecap="round" transform="rotate(-90 10 10)"
          />
        </svg>
      </button>
      <Popover anchor={anchor} open={open} onClose={() => setOpen(false)} label={title} side="top">
        <div data-testid="context-ring-panel" className="flex flex-col gap-2 p-2">
          <p className="text-sm text-foreground">{title}</p>
          <div role="meter" aria-label={CONTEXT_RING.bar} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)} className="h-1 overflow-hidden rounded-full bg-hover">
            <div className={cn('h-full rounded-full', full ? 'bg-danger' : near ? 'bg-attn' : 'bg-foreground/70')} style={{ width: `${pct}%` }} />
          </div>
          {cli ? <RingBreakdown sessionId={sessionId} cli={cli} open={open} /> : <p className="text-xs text-muted-foreground">{CONTEXT_MAP.summary(used, max, Math.round(pct))}</p>}
        </div>
      </Popover>
    </>
  );
}

function RingBreakdown({ sessionId, cli, open }: { sessionId: string; cli: keyof typeof CONTEXT_MAP.cli; open: boolean }) {
  const client = useClient();
  const [map, setMap] = useState<ContextMap | null>(null);
  const [error, setError] = useState<string | null>(null);
  const asks = CONTEXT_MAP.cli[cli].level === 'breakdown';
  useEffect(() => {
    if (!open || !asks) return;
    let live = true;
    setMap(null);
    setError(null);
    client.call('session.contextMap', { sessionId }).then(
      (r) => { if (live) setMap(r); },
      (e) => { if (live) setError(`${CONTEXT_MAP.failed} ${errorMessage(e)}`.trim()); },
    );
    return () => { live = false; };
  }, [asks, client, sessionId, open]);
  if (!open) return null;
  if (!asks) return <p data-testid="context-ring-total" className="text-xs text-muted-foreground">{CONTEXT_MAP.cli[cli].note}</p>;
  if (error) return <p role="alert" className="text-xs text-danger-text"><CircleAlert aria-hidden className="mr-1 inline size-icon-sm align-text-bottom" />{error}</p>;
  if (!map) return <p role="status" className="text-xs text-muted-foreground">{CONTEXT_MAP.loading}</p>;
  const rows = contextRingRows(map);
  if (rows.length === 0) {
    return <p data-testid="context-ring-total" className="text-xs text-muted-foreground">{CONTEXT_MAP.cli[cli].note}</p>;
  }
  return (
    <ul aria-label={CONTEXT_MAP.barLabel} data-testid="context-ring-rows" className="flex flex-col gap-1">
      {rows.map((row) => (
        <li key={`${row.key}:${row.label}`} data-slice={row.key} className="flex items-baseline justify-between gap-3 text-xs">
          <span className="min-w-0 truncate text-foreground">{row.label}</span>
          <span className="shrink-0 tabular-nums text-muted-foreground">{row.share}</span>
        </li>
      ))}
      {map.deferredTokens ? <li className="text-xs text-muted-foreground">{CONTEXT_MAP.deferred(formatTokens(map.deferredTokens))}</li> : null}
    </ul>
  );
}

/** Percent rows for a real breakdown. No rows when the CLI did not send categories. */
export function contextRingRows(map: ContextMap): { key: string; label: string; share: string }[] {
  if (map.level !== 'breakdown' || map.slices.length === 0) return [];
  const summed = map.slices.reduce((n, s) => n + s.tokens, 0);
  const total = map.maxTokens && map.maxTokens > 0 ? map.maxTokens : summed;
  return [...map.slices].sort((a, b) => b.tokens - a.tokens).map((s) => ({
    key: s.key,
    label: sliceLabel(s),
    share: CONTEXT_MAP.share(s.tokens, total),
  }));
}

import { CircleAlert } from 'lucide-react';
import { CONTEXT_CHANGES, CONTEXT_MAP } from '#config';
import { useEffect, useState } from 'react';
import type { ContextChangesView, ContextMap } from '../host/rpc';
import { errorMessage } from '../lib/useAsync';
import { cn } from '../lib/cn';
import { formatTokens } from '../lib/format';
import { useClient, useIdx } from '../store/context';
import { useLab } from '../store/labs';
import { ContextChangesSection } from './ContextChangesSection';

type Slice = ContextMap['slices'][number];

/** One slice's words: the app's own label, or the CLI's name for a row it could not classify. */
export const sliceLabel = (s: Slice): string => s.label ?? CONTEXT_MAP.labels[s.key];

/**
 * ticket 537: what fills the chat's context window. Rows, not colours: every row says its words, its tokens and its share, with one proportional
 * bar in the working colour (free space and the compaction reserve are quiet), so nothing depends on telling hues apart.
 * Read on demand (`session.contextMap`); a CLI that reports less says so in its own words (CONTEXT_MAP.cli).
 */
export function ContextMapView({ sessionId, cliName, cli, reload }: { sessionId: string; cliName: string; cli: keyof typeof CONTEXT_MAP.cli; reload?: number }) {
  const client = useClient();
  const projectId = useIdx((s) => s.sessions[sessionId]?.projectId ?? null);
  const changesOn = useLab(CONTEXT_CHANGES.labId).allows({ projectId });
  const [map, setMap] = useState<ContextMap | null>(null);
  const [changes, setChanges] = useState<ContextChangesView | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setMap(null); setError(null); setChanges(null);
    client.call('session.contextMap', { sessionId }).then(
      (r) => { if (live) setMap(r); },
      (e) => { if (live) setError(`${CONTEXT_MAP.failed} ${errorMessage(e)}`.trim()); },
    );
    if (changesOn) {
      client.call('session.contextChanges', { sessionId }).then(
        (r) => { if (live) setChanges(r); },
        () => { if (live) setChanges(null); },
      );
    }
    return () => { live = false; };
  }, [client, sessionId, reload, changesOn]);

  const since = changes ? <ContextChangesSection view={changes} cliName={cliName} variant="popover" /> : null;
  if (error) return <p role="alert" className="text-xs text-danger-text"><CircleAlert aria-hidden className="mr-1 inline size-icon-sm align-text-bottom" />{error}</p>;
  if (!map) return <p role="status" className="text-xs text-muted-foreground">{CONTEXT_MAP.loading}</p>;
  if (map.level !== 'breakdown') {
    return <div data-testid="context-map" data-level={map.level} className="flex flex-col gap-1 text-xs text-muted-foreground"><p>{CONTEXT_MAP.cli[cli].note}</p><p>{CONTEXT_MAP.breakdownNotReported(cliName)}</p>{since}</div>;
  }
  if (map.waiting || map.slices.length === 0) return <div data-testid="context-map" data-level="waiting" className="flex flex-col gap-1"><p className="text-xs text-muted-foreground">{CONTEXT_MAP.waiting}</p>{since}</div>;
  const shown = map.slices.reduce((n, s) => n + s.tokens, 0);
  const pct = (t: number): number => (shown > 0 ? Math.round((t / shown) * 100) : 0);
  const used = map.usedTokens ?? 0;
  const max = map.maxTokens ?? 0;
  return (
    <div data-testid="context-map" data-level="breakdown" className="flex flex-col gap-2">
      <p className="text-xs text-muted-foreground">{CONTEXT_MAP.summary(formatTokens(used), formatTokens(max), max > 0 ? Math.round((used / max) * 100) : 0)}{map.model ? ` · ${CONTEXT_MAP.model(map.model)}` : ''}</p>
      <ul aria-label={CONTEXT_MAP.barLabel} className="flex flex-col gap-1.5">
        {map.slices.map((s, i) => {
          const quiet = s.key === 'free' || s.key === 'buffer';
          return (
            <li key={`${s.key}:${s.label ?? ''}:${i}`} data-slice={s.key} className="flex flex-col gap-0.5">
              <div className="flex items-baseline justify-between gap-3 text-xs">
                <span className={cn('min-w-0 truncate', quiet ? 'text-muted-foreground' : 'text-foreground')} title={sliceLabel(s)}>{sliceLabel(s)}</span>
                <span className="shrink-0 tabular-nums text-muted-foreground">{`${formatTokens(s.tokens)} · ${pct(s.tokens)}%`}</span>
              </div>
              <div aria-hidden className="h-1 overflow-hidden rounded-full bg-hover">
                <div className={cn('h-full rounded-full', quiet ? 'bg-muted-foreground/40' : 'bg-foreground/70')} style={{ width: `${pct(s.tokens)}%` }} />
              </div>
              {s.items && s.items.length > 0 ? (
                <ul className="flex flex-col pl-2 text-xs text-muted-foreground">
                  {s.items.map((it) => <li key={it.name} className="flex justify-between gap-3"><span className="min-w-0 truncate" title={it.name}>{it.name}</span><span className="shrink-0 tabular-nums">{formatTokens(it.tokens)}</span></li>)}
                  {s.more ? <li>{CONTEXT_MAP.more(s.more)}</li> : null}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ul>
      {map.deferredTokens ? <p className="text-xs text-muted-foreground">{CONTEXT_MAP.deferred(formatTokens(map.deferredTokens))}</p> : null}
      {since}
    </div>
  );
}

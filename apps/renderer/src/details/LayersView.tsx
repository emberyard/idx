import { CONTEXT_INTEL } from '#config';
import { Inbox } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ContextLayers } from '../host/rpc';
import { relativeAge } from '../lib/format';
import { errorMessage } from '../lib/useAsync';
import { useClient } from '../store/context';
import { Truncate, EmptyState } from '../ui';
import { ErrorIcon } from '../ui/icons';

const C = CONTEXT_INTEL.copy;

/**
 * Ticket 757 slice 3: Details ▸ Layers for the open project. Read when opened. No fetch of its own.
 */
export function LayersView({ projectId, sessionId }: { projectId: string; sessionId: string }) {
  const client = useClient();
  const [data, setData] = useState<ContextLayers | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setData(null); setError(null);
    client.call('context.layers', { projectId, chatId: sessionId }).then(
      (r) => { if (live) setData(r); },
      (e) => { if (live) setError(`${C.failed} ${errorMessage(e)}`.trim()); },
    );
    return () => { live = false; };
  }, [client, projectId, sessionId]);
  return (
    <div data-testid="context-layers" className="flex flex-col gap-3 p-3">
      <p className="text-xs text-muted-foreground">{C.tip}</p>
      {error ? <p role="alert" className="flex items-start gap-1 text-xs text-danger-text"><ErrorIcon aria-hidden className="mt-px size-icon-sm shrink-0" />{error}</p> : null}
      {!error && !data ? <p role="status" className="text-xs text-muted-foreground">{C.loading}</p> : null}
      {data && data.rows.length === 0 ? <EmptyState compact icon={Inbox} title={C.empty} /> : null}
      {data && data.rows.length > 0 ? (
        <ul className="flex flex-col">
          {data.rows.map((row) => (
            <li key={row.id} data-layer={row.source} data-conflict={row.conflict || undefined} data-newest={row.newest || undefined} data-stale={row.stale || undefined} className="flex flex-col gap-0.5 border-b border-border py-1.5">
              <Truncate text={row.claim} className="text-sm text-foreground" />
              <span className="min-w-0 truncate text-xs text-muted-foreground">
                {[
                  C.sources[row.source],
                  row.at === null ? C.noDate : C.date(row.at),
                  row.ageMs === null ? null : relativeAge(row.ageMs),
                  row.newest ? C.newest : null,
                  row.conflict ? C.conflict : null,
                  row.stale ? C.stale : null,
                ].filter(Boolean).join(' · ')}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {data ? (
        <p data-testid="context-layers-confluence" className="text-xs text-muted-foreground">{C.confluence}: {C.notConnected}</p>
      ) : null}
      {data ? <p data-testid="context-layers-jira" className="text-xs text-muted-foreground">{data.jira}</p> : null}
    </div>
  );
}

import { useState } from 'react';
import { WORKTREE_TASK, byteText } from '@idx/protocol/config-worktree';
import { useAsync } from '../lib/useAsync';
import { useClient } from '../store/context';
import { Button, Dialog } from '../ui';
import { Card, Row } from './parts';

const C = WORKTREE_TASK.copy;

/**
 * Ticket 804: chat copies. Reclaim is offered only after a copy has sat unused, and only after a confirm that names
 * the install and build folders. Source and git are not in that list.
 */
export function CopiesCard() {
  const client = useClient();
  const list = useAsync(() => client.call('worktree.copies', {}), []);
  const [ask, setAsk] = useState<{ sessionId: string; paths: string[]; bytes: number } | null>(null);
  const [freed, setFreed] = useState<Record<string, number>>({});
  const [error, setError] = useState('');
  const copies = list.data?.copies ?? [];
  const go = () => {
    if (!ask) return;
    const target = ask;
    void client.call('worktree.reclaim', { id: target.sessionId, paths: target.paths }).then((r) => {
      setFreed((m) => ({ ...m, [target.sessionId]: r.freed }));
      setAsk(null);
      list.retry();
    }).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  };
  return (
    <Card>
      <Row label={C.copiesTitle} description={C.reclaimHelp}>
        {copies.length === 0 ? <span className="text-xs text-muted-foreground" data-copies-empty>{C.copiesEmpty}</span> : null}
      </Row>
      {copies.map((c) => (
        <Row key={c.sessionId} label={c.title} description={c.branch} compact>
          <div className="flex items-center gap-2" data-chat-copy={c.sessionId}>
            {freed[c.sessionId] !== undefined ? <span data-reclaim-freed={c.sessionId}>{C.reclaimFreed(byteText(freed[c.sessionId]!))}</span> : null}
            {c.idle && c.bytes > 0 && freed[c.sessionId] === undefined ? (
              <>
                <span data-reclaim-size={c.sessionId} className="text-xs text-muted-foreground">{C.reclaimWould(byteText(c.bytes))}</span>
                <Button size="sm" variant="outline" data-reclaim={c.sessionId} onClick={() => { setError(''); setAsk({ sessionId: c.sessionId, paths: c.paths, bytes: c.bytes }); }}>{C.reclaim}</Button>
              </>
            ) : freed[c.sessionId] === undefined ? <span className="text-xs text-muted-foreground">{C.copiesRecent}</span> : null}
          </div>
        </Row>
      ))}
      {ask ? (
        <Dialog open onOpenChange={(o) => { if (!o) setAsk(null); }} title={C.reclaimTitle} description={C.reclaimHelp}>
          <div className="flex flex-col gap-2 px-4 pb-4 text-sm" data-reclaim-confirm={ask.sessionId}>
            {error ? <p className="text-error-foreground">{error}</p> : null}
            <p>{C.reclaimWould(byteText(ask.bytes))}</p>
            <ul data-reclaim-paths className="font-mono text-xs">{ask.paths.map((p) => <li key={p}>{p}</li>)}</ul>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setAsk(null)}>{C.cancel}</Button>
              <Button data-reclaim-go onClick={go}>{C.reclaimConfirm}</Button>
            </div>
          </div>
        </Dialog>
      ) : null}
    </Card>
  );
}

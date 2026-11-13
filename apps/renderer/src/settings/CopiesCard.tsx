import { useRef, useState } from 'react';
import { DATA_PAGE } from '#config';
import { WORKTREE_TASK, byteText } from '@idx/protocol/config-worktree';
import { useAsync } from '../lib/useAsync';
import { useClient } from '../store/context';
import { Button, Dialog } from '../ui';
import { SettingRow } from './row';

const C = WORKTREE_TASK.copy;

/**
 * Ticket 804: chat copies, the last rows of Data ▸ Storage. Reclaim is offered only after a copy has sat unused, and only after a confirm that names
 * the install and build folders. Source and git are not in that list.
 */
export function ChatCopies() {
  const client = useClient();
  const list = useAsync(() => client.call('worktree.copies', {}), []);
  const [ask, setAsk] = useState<{ sessionId: string; paths: string[]; bytes: number } | null>(null);
  const [freed, setFreed] = useState<Record<string, number>>({});
  const [error, setError] = useState('');
  const [going, setGoing] = useState(false);
  const goingRef = useRef(false);
  const copies = list.data?.copies ?? [];
  const go = () => {
    if (!ask || goingRef.current) return;
    const target = ask;
    goingRef.current = true;
    setGoing(true);
    void client.call('worktree.reclaim', { id: target.sessionId, paths: target.paths }).then((r) => {
      setFreed((m) => ({ ...m, [target.sessionId]: r.freed }));
      setAsk(null);
      list.retry();
    }).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e))).finally(() => { goingRef.current = false; setGoing(false); });
  };
  return (
    <>
      <SettingRow label={DATA_PAGE.copy.storageCopies} help={DATA_PAGE.copy.copiesHelp} more={C.reclaimHelp}>
        {copies.length === 0 ? <span className="type-meta text-muted-foreground" data-copies-empty>{C.copiesEmpty}</span> : null}
      </SettingRow>
      {copies.map((c) => (
        <SettingRow key={c.sessionId} label={c.title} help={c.branch}>
          <div className="flex items-center gap-2" data-chat-copy={c.sessionId}>
            {freed[c.sessionId] !== undefined ? <span className="type-meta" data-reclaim-freed={c.sessionId}>{C.reclaimFreed(byteText(freed[c.sessionId]!))}</span> : null}
            {c.idle && c.bytes > 0 && freed[c.sessionId] === undefined ? (
              <>
                <span data-reclaim-size={c.sessionId} className="type-meta text-muted-foreground">{C.reclaimWould(byteText(c.bytes))}</span>
                <Button size="sm" variant="secondary" data-reclaim={c.sessionId} onClick={() => { setError(''); setAsk({ sessionId: c.sessionId, paths: c.paths, bytes: c.bytes }); }}>{C.reclaim}</Button>
              </>
            ) : freed[c.sessionId] === undefined ? <span className="type-meta text-muted-foreground">{C.copiesRecent}</span> : null}
          </div>
        </SettingRow>
      ))}
      {ask ? (
        <Dialog open onOpenChange={(o) => { if (!o) setAsk(null); }} title={C.reclaimTitle} description={C.reclaimHelp}>
          <div className="flex flex-col gap-2 px-4 pb-4 type-ui" data-reclaim-confirm={ask.sessionId}>
            {error ? <p className="text-error-foreground">{error}</p> : null}
            <p>{C.reclaimWould(byteText(ask.bytes))}</p>
            <ul data-reclaim-paths className="type-code">{ask.paths.map((p) => <li key={p}>{p}</li>)}</ul>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setAsk(null)}>{C.cancel}</Button>
              <Button data-reclaim-go disabled={going} onClick={go}>{C.reclaimConfirm}</Button>
            </div>
          </div>
        </Dialog>
      ) : null}
    </>
  );
}

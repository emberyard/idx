import { useRef, useState } from 'react';
import { DATA_PAGE } from '#config';
import { WORKTREE_TASK, byteText } from '@idx/protocol/config-worktree';
import { formatAge } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { useClient } from '../store/context';
import { Button, Dialog, Input } from '../ui';
import { SettingRow } from './row';

const C = WORKTREE_TASK.copy;
const K = WORKTREE_TASK.keep;

/**
 * Ticket 804: chat copies, the last rows of Data ▸ Storage. Reclaim is offered only after a copy has sat unused, and only after a confirm that names
 * the install and build folders. Source and git are not in that list.
 */
export function ChatCopies() {
  const client = useClient();
  const list = useAsync(() => client.call('worktree.copies', {}), []);
  const [ask, setAsk] = useState<{ sessionId: string; paths: string[]; bytes: number } | null>(null);
  const [removeId, setRemoveId] = useState<string | null>(null);
  const [freed, setFreed] = useState<Record<string, number>>({});
  const [error, setError] = useState('');
  const [days, setDays] = useState<string | null>(null);
  const [going, setGoing] = useState(false);
  const goingRef = useRef(false);
  const copies = list.data?.copies ?? [];
  const keepDays = days ?? String(list.data?.keepDays ?? K.defaultDays);
  const saveDays = (): void => {
    const n = Number(keepDays);
    if (!Number.isFinite(n)) return;
    void client.call('worktree.keepSet', { days: Math.min(K.maxDays, Math.max(K.minDays, Math.floor(n))) }).then((r) => setDays(String(r.days)), (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  };
  const remove = (): void => {
    if (!removeId) return;
    const id = removeId;
    void client.call('worktree.remove', { id }).then(() => { setRemoveId(null); list.retry(); }, (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  };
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
      <SettingRow label={K.label} help={K.help}>
        <span className="flex items-center gap-2">
          <Input size="sm" type="number" min={K.minDays} max={K.maxDays} className="w-20" aria-label={K.label} value={keepDays} onChange={(e) => setDays(e.target.value)} onBlur={saveDays} />
          <span className="type-meta text-muted-foreground">{Number(keepDays) === 0 ? K.never : K.days}</span>
        </span>
      </SettingRow>
      {copies.map((c) => (
        <SettingRow key={c.sessionId} label={c.title} help={c.branch}>
          <div className="flex items-center gap-2" data-chat-copy={c.sessionId}>
            {c.totalBytes !== undefined ? <span data-copy-size={c.sessionId} className="type-meta text-muted-foreground">{byteText(c.totalBytes)}{c.sizePartial ? ` ${K.sizePartial}` : ''}</span> : null}
            {c.usedAt !== undefined ? <span data-copy-age={c.sessionId} className="type-meta text-muted-foreground">{c.usedAt <= 0 ? K.ageUnused : formatAge(Math.max(0, Date.now() - c.usedAt))}</span> : null}
            {freed[c.sessionId] !== undefined ? <span className="type-meta" data-reclaim-freed={c.sessionId}>{C.reclaimFreed(byteText(freed[c.sessionId]!))}</span> : null}
            {c.idle && c.bytes > 0 && freed[c.sessionId] === undefined ? (
              <>
                <span data-reclaim-size={c.sessionId} className="type-meta text-muted-foreground">{C.reclaimWould(byteText(c.bytes))}</span>
                <Button size="sm" variant="secondary" data-reclaim={c.sessionId} onClick={() => { setError(''); setAsk({ sessionId: c.sessionId, paths: c.paths, bytes: c.bytes }); }}>{C.reclaim}</Button>
              </>
            ) : freed[c.sessionId] === undefined ? <span className="type-meta text-muted-foreground">{C.copiesRecent}</span> : null}
            <Button size="sm" variant="quiet" data-copy-remove={c.sessionId} onClick={() => { setError(''); setRemoveId(c.sessionId); }}>{K.remove}</Button>
          </div>
        </SettingRow>
      ))}
      {removeId ? (
        <Dialog open onOpenChange={(o) => { if (!o) setRemoveId(null); }} title={K.removeTitle} description={K.removeHelp}>
          <div className="flex flex-col gap-2 px-4 pb-4 type-ui" data-copy-remove-confirm={removeId}>
            {error ? <p className="text-error-foreground">{error}</p> : null}
            <p>{K.removeHelp}</p>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setRemoveId(null)}>{C.cancel}</Button>
              <Button variant="primary" data-copy-remove-go onClick={remove}>{K.removeConfirm}</Button>
            </div>
          </div>
        </Dialog>
      ) : null}
      {ask ? (
        <Dialog open onOpenChange={(o) => { if (!o) setAsk(null); }} title={C.reclaimTitle} description={C.reclaimHelp}>
          <div className="flex flex-col gap-2 px-4 pb-4 type-ui" data-reclaim-confirm={ask.sessionId}>
            {error ? <p className="text-error-foreground">{error}</p> : null}
            <p>{C.reclaimWould(byteText(ask.bytes))}</p>
            <ul data-reclaim-paths className="type-code">{ask.paths.map((p) => <li key={p}>{p}</li>)}</ul>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setAsk(null)}>{C.cancel}</Button>
              <Button variant="primary" data-reclaim-go disabled={going} onClick={go}>{C.reclaimConfirm}</Button>
            </div>
          </div>
        </Dialog>
      ) : null}
    </>
  );
}

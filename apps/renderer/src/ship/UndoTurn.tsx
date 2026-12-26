import { failToast } from '../ui/Toast';
import { FAIL_TITLE } from '@idx/protocol/config-plain-failure';
import { SNAPSHOTS } from '#config';
import { SHIP_UI } from '@idx/protocol/config-review';
import { useState } from 'react';
import { cn } from '../lib/cn';
import { projectRelative } from '../chat/paths';
import { errorMessage, useAsync } from '../lib/useAsync';
import { changedReason } from '../rewind/SnapshotRestore';
import { useClient, useIdx } from '../store/context';
import { Button, Check, Skeleton, toast, Truncate } from '../ui';
import { ShipConfirm } from './ShipConfirm';
import { markUndone, refreshShip } from './shipStore';

const C = SNAPSHOTS.copy;

/**
 * ticket 1166 (lane E, spec 2 "Actions"): "Undo this turn" under the card: the existing plan (`session.snapshotPlan`) as a Medium confirm, in the approval
 * card's frame. One row per file with Put back / Leave as it is; a file changed again since is named and never put back; while the chat works it
 * says so and does nothing. After it: the card says "Undone", and the toast offers "Undo the undo".
 */
export function UndoTurn({ sessionId, messageId, onClose }: { sessionId: string; messageId: string; onClose: () => void }) {
  const client = useClient();
  const working = useIdx((s) => { const st = s.sessions[sessionId]?.status; return st === 'working' || st === 'needs_you'; });
  const root = useIdx((s) => s.projects[s.sessions[sessionId]?.projectId ?? s.activeProjectId ?? '']?.path ?? '');
  const plan = useAsync(() => client.call('session.snapshotPlan', { sessionId, messageId }), [client, sessionId, messageId]);
  // ticket 1918: a file the turn's own edit tools did not write starts unticked; a tick or untick flips it.
  const [flipped, setFlipped] = useState<ReadonlySet<string>>(new Set());
  const p = plan.data;
  const left: ReadonlySet<string> = new Set((p?.files ?? []).filter((f) => flipped.has(f.path) !== (f.unsure === true)).map((f) => f.path));
  const chosen = (p?.files ?? []).filter((f) => f.status === 'ready' && !left.has(f.path)).map((f) => f.path);
  const toggle = (path: string): void => setFlipped((cur) => { const n = new Set(cur); if (!n.delete(path)) n.add(path); return n; });
  if (plan.status === 'error') return <p role="alert" data-testid="undo-error" className="mt-2 text-sm text-error-foreground">{plan.error}</p>;
  if (!p) return <div data-testid="undo-loading" aria-busy className="mt-2 flex flex-col gap-1"><Skeleton className="h-4 w-1/2" /><p className="type-caption text-muted-foreground">{C.checking}</p></div>;
  if (!p.available || p.files.length === 0) {
    return <p data-testid="undo-none" className="mt-2 text-sm text-muted-foreground">{p.reason ?? SHIP_UI.undoNone}</p>;
  }
  const restore = async (): Promise<void> => {
    const r = await client.call('session.snapshotRestore', { sessionId, messageId, paths: chosen });
    if (r.files > 0) markUndone(sessionId, messageId, { files: r.files, undoId: r.undoId });
    toast({
      title: r.files > 0 ? C.restored(r.files) : C.refusedAll, tone: r.files > 0 ? 'success' : 'warning',
      ...(r.files > 0 ? { action: { label: C.undo, onClick: () => { void client.call('session.snapshotUndo', { sessionId, messageId, undoId: r.undoId }).then(() => { markUndone(sessionId, messageId, null); }, (e: unknown) => failToast(FAIL_TITLE.putBack, e)); } } } : {}),
    });
  };
  return (
    <ShipConfirm id={`undo:${messageId}`} sessionId={sessionId} action="undo-turn" headline={SHIP_UI.undoHead} consequence={SHIP_UI.undoWhat} label={C.confirm(chosen.length)}
      disabled={working || chosen.length === 0} notNowLabel={C.cancel}
      detail={<p className="text-sm text-muted-foreground">{C.confirmTitle}</p>}
      onConfirm={restore} onNotNow={onClose} onDone={() => { onClose(); refreshShip(sessionId); }} describeError={errorMessage}>
      <ul data-testid="undo-files" className="mt-3 flex max-h-60 flex-col overflow-y-auto type-code">
        {p.files.map((f) => {
          const reason = changedReason(f) ?? (f.unsure ? C.unsure : null);
          const off = left.has(f.path);
          return (
            <li key={f.path} data-testid="undo-file" data-status={f.status} className="flex min-w-0 flex-col">
              <div className="flex h-row-slim min-w-0 items-center gap-2">
                {f.status === 'ready' ? <Check checked={!off} onChange={() => toggle(f.path)} aria-label={`${C.keep}: ${f.path}`} data-testid="undo-pick" /> : <span aria-hidden className="size-control-xs shrink-0" />}
                <Truncate text={projectRelative(root, f.path)} full={f.path} className={cn('flex-1', f.status === 'changed' && 'text-muted-foreground')} />
                <span className="shrink-0 font-sans text-muted-foreground">{off ? C.leave : C.effects[f.effect]}</span>
              </div>
              {reason ? <p data-testid="undo-reason" className="pl-8 font-sans text-muted-foreground">{reason}</p> : null}
            </li>
          );
        })}
      </ul>
      {working ? <p data-testid="undo-working" className="mt-2 text-sm text-muted-foreground">{C.working}</p> : null}
    </ShipConfirm>
  );
}

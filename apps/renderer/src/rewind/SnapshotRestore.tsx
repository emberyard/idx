import { SNAPSHOTS } from '#config';
import { useState } from 'react';
import { errorMessage, useAsync } from '../lib/useAsync';
import { useLab } from '../store/labs';
import { useClient, useIdx } from '../store/context';
import { Button, Skeleton } from '../ui';
import type { SnapshotPlan, SnapshotRestoreResult } from '../host/rpc';

const C = SNAPSHOTS.copy;
const timeOf = (ts: number): string => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/**
 * ticket 625 P1: "Restore files to before this turn" from the turn snapshots, inside the Rewind panel, for every CLI. Shown
 * only while Settings ▸ Labs ▸ Turn snapshots allows this chat's project. Lists what would change, asks once more, then
 * restores; the files as they were just before are saved first, so the result offers Undo (and so does the panel later).
 */
export function SnapshotRestore({ sessionId, messageId }: { sessionId: string; messageId: string }) {
  const projectId = useIdx((s) => s.sessions[sessionId]?.projectId ?? null);
  const lab = useLab(SNAPSHOTS.labId);
  if (!lab.allows({ projectId })) return null;
  return <Body sessionId={sessionId} messageId={messageId} />;
}

type Step = { kind: 'plan' } | { kind: 'confirm' } | { kind: 'busy' } | { kind: 'done'; result: SnapshotRestoreResult } | { kind: 'undone' } | { kind: 'error'; message: string };

function Body({ sessionId, messageId }: { sessionId: string; messageId: string }) {
  const client = useClient();
  const working = useIdx((s) => { const st = s.sessions[sessionId]?.status; return st === 'working' || st === 'needs_you'; });
  const [nonce, setNonce] = useState(0);
  const plan = useAsync(() => client.call('session.snapshotPlan', { sessionId, messageId }), [sessionId, messageId, nonce]);
  const [step, setStep] = useState<Step>({ kind: 'plan' });
  const restore = async () => {
    setStep({ kind: 'busy' });
    try { setStep({ kind: 'done', result: await client.call('session.snapshotRestore', { sessionId, messageId }) }); } catch (e) { setStep({ kind: 'error', message: errorMessage(e) }); }
  };
  const undo = async (undoId: string) => {
    setStep({ kind: 'busy' });
    try { await client.call('session.snapshotUndo', { sessionId, messageId, undoId }); setStep({ kind: 'undone' }); setNonce((n) => n + 1); } catch (e) { setStep({ kind: 'error', message: errorMessage(e) }); }
  };
  const p = plan.data;
  return (
    <section data-testid="snapshot-section" aria-label={C.title} className="flex flex-col gap-2 border-t border-border pt-3">
      <div className="flex items-baseline justify-between gap-2">
        <p className="font-medium">{C.restore}</p>
        {p?.snapshotAt ? <span className="shrink-0 text-xs text-muted-foreground">{C.taken(timeOf(p.snapshotAt))}</span> : null}
      </div>
      {step.kind === 'done' ? (
        <div data-testid="snapshot-result" className="flex items-center justify-between gap-2">
          <p>{C.restored(step.result.files)}{step.result.skipped.length > 0 ? ` ${C.skipped(step.result.skipped.length)}` : ''}</p>
          <Button size="sm" variant="outline" data-testid="snapshot-undo" onClick={() => void undo(step.result.undoId)}>{C.undo}</Button>
        </div>
      ) : step.kind === 'undone' ? (
        <p data-testid="snapshot-result">{C.undone}</p>
      ) : step.kind === 'error' ? (
        <p className="text-error-foreground">{step.message}</p>
      ) : plan.status === 'error' ? (
        <div className="flex items-center justify-between gap-2"><p className="text-error-foreground">{plan.error}</p><Button size="sm" variant="outline" onClick={plan.retry}>Try again</Button></div>
      ) : !p ? (
        <div aria-busy className="flex flex-col gap-1"><Skeleton className="h-4 w-1/2" /><p className="text-xs text-muted-foreground">{C.checking}</p></div>
      ) : !p.available ? (
        <p data-testid="snapshot-none" className="text-xs text-muted-foreground">{p.reason}</p>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">{C.restoreDetail}</p>
          <FileList plan={p} />
          {p.skipped.length > 0 ? <p className="text-xs text-muted-foreground">{C.skipped(p.skipped.length)}</p> : null}
          {working ? <p className="text-xs text-muted-foreground">{C.working}</p> : null}
          <div className="flex justify-end gap-2">
            {p.undo ? <Button size="sm" variant="outline" data-testid="snapshot-undo" disabled={working || step.kind === 'busy'} onClick={() => void undo(p.undo!.undoId)}>{C.undo}</Button> : null}
            {p.files.length === 0 ? null : step.kind === 'confirm' || step.kind === 'busy' ? (
              <>
                <Button size="sm" variant="outline" onClick={() => setStep({ kind: 'plan' })} disabled={step.kind === 'busy'}>{C.cancel}</Button>
                <Button size="sm" variant="destructive" data-testid="snapshot-confirm" disabled={working || step.kind === 'busy'} onClick={() => void restore()}>{C.confirm(p.files.length)}</Button>
              </>
            ) : (
              <Button size="sm" variant="destructive" data-testid="snapshot-restore" disabled={working} onClick={() => setStep({ kind: 'confirm' })}>{C.restore}</Button>
            )}
          </div>
          {step.kind === 'confirm' ? <p data-testid="snapshot-confirm-title" className="text-right text-xs text-muted-foreground">{C.confirmTitle}</p> : null}
        </>
      )}
    </section>
  );
}

function FileList({ plan }: { plan: SnapshotPlan }) {
  if (plan.files.length === 0) return <p className="text-xs text-muted-foreground">{C.nothing}</p>;
  const shown = plan.files.slice(0, SNAPSHOTS.previewFiles);
  const more = plan.files.length - shown.length;
  return (
    <ul data-testid="snapshot-files" className="flex flex-col gap-0.5 rounded-lg bg-well px-3 py-2 font-mono text-xs text-well-foreground">
      {shown.map((f) => (
        <li key={f.path} className="flex min-w-0 gap-2" title={f.path}>
          <span className="min-w-0 flex-1 truncate">{f.path}</span>
          <span className="shrink-0 font-sans text-muted-foreground">{C.effects[f.effect]}</span>
        </li>
      ))}
      {more > 0 ? <li className="font-sans text-muted-foreground">{C.more(more)}</li> : null}
    </ul>
  );
}

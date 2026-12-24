import { Inbox } from 'lucide-react';
import { SNAPSHOTS } from '#config';
import { useState } from 'react';
import { errorMessage, useAsync } from '../lib/useAsync';
import { cn } from '../lib/cn';
import { useLab } from '../store/labs';
import { useClient, useIdx } from '../store/context';
import { Button, Check, Skeleton, Truncate, EmptyState } from '../ui';
import { parsePatch } from '../panel/diff';
import { UnifiedLines } from '../panel/DiffLines';
import type { SnapshotPlan, SnapshotRestoreResult } from '../host/rpc';

const C = SNAPSHOTS.copy;
const timeOf = (ts: number): string => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
type PlanFile = SnapshotPlan['files'][number];

/** Why a file is not put back: a later turn (named), another chat's turn, or nothing recorded (by hand or another tool). */
export function changedReason(f: PlanFile): string | null {
  const by = f.changedBy;
  if (f.status !== 'changed') return null;
  if (by?.kind === 'turn') return by.chat ? C.changedByOtherChat(by.chat) : C.changedByTurn(by.turn ?? 0, by.prompt ?? '');
  return C.changedByHand;
}

/**
 * ticket 625 / 684: "Undo this turn" from the turn snapshots, inside the Rewind panel, for every CLI. Shown only while Settings ▸
 * Labs ▸ Turn snapshots allows this chat's project. Lists EVERY file the turn changed with its changes on request; a file changed
 * again since (by a later turn or by hand) is named and never put back; any other file can be left out one by one. Then asks once
 * more and puts the files back; the files as they were just before are saved first, so the result offers "Undo the undo".
 */
export function SnapshotRestore({ sessionId, messageId }: { sessionId: string; messageId: string }) {
  const projectId = useIdx((s) => s.sessions[sessionId]?.projectId ?? null);
  const lab = useLab(SNAPSHOTS.labId);
  if (!lab.allows({ projectId })) return null;
  return <Body sessionId={sessionId} messageId={messageId} />;
}

type Step = { kind: 'plan' } | { kind: 'confirm' } | { kind: 'busy' } | { kind: 'done'; result: SnapshotRestoreResult } | { kind: 'undone'; result: SnapshotRestoreResult } | { kind: 'error'; message: string };

function Body({ sessionId, messageId }: { sessionId: string; messageId: string }) {
  const client = useClient();
  const working = useIdx((s) => { const st = s.sessions[sessionId]?.status; return st === 'working' || st === 'needs_you'; });
  const [nonce, setNonce] = useState(0);
  const plan = useAsync(() => client.call('session.snapshotPlan', { sessionId, messageId }), [sessionId, messageId, nonce]);
  const [step, setStep] = useState<Step>({ kind: 'plan' });
  // ticket 1918: a file the turn's own edit tools did not write starts unticked; a tick or untick flips it.
  const [flipped, setFlipped] = useState<ReadonlySet<string>>(new Set());
  const p = plan.data;
  const left: ReadonlySet<string> = new Set((p?.files ?? []).filter((f) => flipped.has(f.path) !== (f.unsure === true)).map((f) => f.path));
  const chosen = (p?.files ?? []).filter((f) => f.status === 'ready' && !left.has(f.path)).map((f) => f.path);
  const restore = async () => {
    setStep({ kind: 'busy' });
    try { setStep({ kind: 'done', result: await client.call('session.snapshotRestore', { sessionId, messageId, paths: chosen }) }); } catch (e) { setStep({ kind: 'error', message: errorMessage(e) }); }
  };
  const undo = async (undoId: string) => {
    setStep({ kind: 'busy' });
    try { setStep({ kind: 'undone', result: await client.call('session.snapshotUndo', { sessionId, messageId, undoId }) }); setNonce((n) => n + 1); } catch (e) { setStep({ kind: 'error', message: errorMessage(e) }); }
  };
  const toggle = (path: string) => setFlipped((cur) => { const next = new Set(cur); if (!next.delete(path)) next.add(path); return next; });
  return (
    <section data-testid="snapshot-section" aria-label={C.title} className="flex flex-col gap-2 border-t border-border pt-3">
      <div className="flex items-baseline justify-between gap-2">
        <p className="font-medium">{C.restore}</p>
        {p?.snapshotAt ? <span className="shrink-0 text-xs text-muted-foreground">{C.taken(timeOf(p.snapshotAt))}</span> : null}
      </div>
      {step.kind === 'done' ? (
        <div data-testid="snapshot-result" className="flex items-center justify-between gap-2">
          <p>
            {step.result.files > 0 ? C.restored(step.result.files) : C.refusedAll}
            {step.result.refused.length > 0 && step.result.files > 0 ? ` ${C.refusedSome(step.result.refused.length)}` : ''}
            {step.result.skipped.length > 0 ? ` ${C.skipped(step.result.skipped.length)}` : ''}
          </p>
          {step.result.files > 0 ? <Button size="sm" variant="secondary" data-testid="snapshot-undo" onClick={() => void undo(step.result.undoId)}>{C.undo}</Button> : null}
        </div>
      ) : step.kind === 'undone' ? (
        <p data-testid="snapshot-result">{C.undone}{step.result.refused.length > 0 ? ` ${C.refusedSome(step.result.refused.length)}` : ''}</p>
      ) : step.kind === 'error' ? (
        <p className="text-error-foreground">{step.message}</p>
      ) : plan.status === 'error' ? (
        <div className="flex items-center justify-between gap-2"><p className="text-error-foreground">{plan.error}</p><Button size="sm" variant="secondary" onClick={plan.retry}>Try again</Button></div>
      ) : !p ? (
        <div aria-busy className="flex flex-col gap-1"><Skeleton className="h-4 w-1/2" /><p className="text-xs text-muted-foreground">{C.checking}</p></div>
      ) : !p.available ? (
        <>
          <p data-testid="snapshot-none" className="text-xs text-muted-foreground">{p.reason}</p>
          {p.undo ? <div className="flex justify-end"><Button size="sm" variant="secondary" data-testid="snapshot-undo" disabled={working || step.kind === 'busy'} onClick={() => void undo(p.undo!.undoId)}>{C.undo}</Button></div> : null}
        </>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">{C.restoreDetail}</p>
          <FileList sessionId={sessionId} messageId={messageId} plan={p} left={left} onToggle={toggle} disabled={step.kind === 'confirm' || step.kind === 'busy'} />
          {p.skipped.length > 0 ? <p className="text-xs text-muted-foreground">{C.skipped(p.skipped.length)}</p> : null}
          {working ? <p className="text-xs text-muted-foreground">{C.working}</p> : null}
          <div className="flex justify-end gap-2">
            {p.undo ? <Button size="sm" variant="secondary" data-testid="snapshot-undo" disabled={working || step.kind === 'busy'} onClick={() => void undo(p.undo!.undoId)}>{C.undo}</Button> : null}
            {p.files.length === 0 ? null : step.kind === 'confirm' || step.kind === 'busy' ? (
              <>
                <Button size="sm" variant="secondary" onClick={() => setStep({ kind: 'plan' })} disabled={step.kind === 'busy'}>{C.cancel}</Button>
                <Button size="sm" variant="danger" data-testid="snapshot-confirm" disabled={working || step.kind === 'busy' || chosen.length === 0} onClick={() => void restore()}>{C.confirm(chosen.length)}</Button>
              </>
            ) : (
              <Button size="sm" variant="secondary" data-testid="snapshot-restore" disabled={working || chosen.length === 0} onClick={() => setStep({ kind: 'confirm' })}>{C.restore}</Button>
            )}
          </div>
          {step.kind === 'confirm' ? <p data-testid="snapshot-confirm-title" className="text-right text-xs text-muted-foreground">{C.confirmTitle}</p> : null}
          {p.files.length > 0 && chosen.length === 0 && step.kind !== 'busy' ? <p className="text-right text-xs text-muted-foreground">{p.files.every((f) => f.status === 'changed') ? C.refusedAll : C.noneChosen}</p> : null}
        </>
      )}
    </section>
  );
}

function FileList({ sessionId, messageId, plan, left, onToggle, disabled }: { sessionId: string; messageId: string; plan: SnapshotPlan; left: ReadonlySet<string>; onToggle: (path: string) => void; disabled: boolean }) {
  if (plan.files.length === 0) return <EmptyState compact icon={Inbox} title={C.nothing} />;
  return (
    <ul data-testid="snapshot-files" className="flex max-h-72 flex-col gap-1 overflow-y-auto rounded-lg border border-well-border bg-well px-3 py-2 type-code text-well-foreground">
      {plan.files.map((f) => <FileRow key={f.path} sessionId={sessionId} messageId={messageId} file={f} left={left.has(f.path)} onToggle={() => onToggle(f.path)} disabled={disabled} />)}
    </ul>
  );
}

function FileRow({ sessionId, messageId, file, left, onToggle, disabled }: { sessionId: string; messageId: string; file: PlanFile; left: boolean; onToggle: () => void; disabled: boolean }) {
  const [open, setOpen] = useState(false);
  const reason = changedReason(file) ?? (file.unsure ? C.unsure : null);
  return (
    <li data-testid="snapshot-file" data-status={file.status} className="flex min-w-0 flex-col gap-0.5">
      <div className="flex min-w-0 items-center gap-2">
        {file.status === 'ready'
          ? <Check checked={!left} disabled={disabled} onChange={onToggle} aria-label={`${C.keep}: ${file.path}`} data-testid="snapshot-pick" />
          : <span aria-hidden className="size-control-xs shrink-0" />}
        <Truncate text={file.path} className={cn('min-w-0 flex-1', file.status === 'changed' && 'text-well-muted')} />
        <span className="shrink-0 font-sans text-muted-foreground">{left ? C.leave : C.effects[file.effect]}</span>
        <Button size="sm" variant="ghost" aria-expanded={open} data-testid="snapshot-show-diff" onClick={() => setOpen((o) => !o)}>{open ? C.hideDiff : C.showDiff}</Button>
      </div>
      {reason ? <p data-testid="snapshot-reason" className="pl-8 font-sans text-muted-foreground">{reason}</p> : null}
      {open ? <FileDiffView sessionId={sessionId} messageId={messageId} file={file} /> : null}
    </li>
  );
}

function FileDiffView({ sessionId, messageId, file }: { sessionId: string; messageId: string; file: PlanFile }) {
  const client = useClient();
  const diff = useAsync(() => client.call('session.snapshotFileDiff', { sessionId, messageId, path: file.path }), [sessionId, messageId, file.path]);
  const d = diff.data;
  if (diff.status === 'error') return <p className="pl-8 font-sans text-error-foreground">{diff.error}</p>;
  if (!d) return <p className="pl-8 font-sans text-muted-foreground">{C.diffLoading}</p>;
  if (d.binary) return <p className="pl-8 font-sans text-muted-foreground">{C.diffBinary}</p>;
  const hunks = parsePatch(d.patch);
  if (hunks.length === 0) return <p className="pl-8 font-sans text-muted-foreground">{C.diffNone}</p>;
  return (
    <div data-testid="snapshot-diff" aria-label={C.diffTitle} className="ml-8 max-h-64 overflow-auto rounded-md bg-well-raised">
      {hunks.map((h) => (
        <div key={h.header}>
          <div className="px-2 py-0.5 text-well-muted">{h.header}</div>
          <UnifiedLines lines={h.lines} />
        </div>
      ))}
      {d.truncated ? <p className="px-2 py-1 font-sans text-muted-foreground">{C.diffTruncated}</p> : null}
    </div>
  );
}

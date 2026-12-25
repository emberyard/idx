import { failToast } from '../ui/Toast';
import { FAIL_TITLE } from '@idx/protocol/config-plain-failure';
import { SNAPSHOTS } from '#config';
import { REVIEW } from '@idx/protocol/config-review';
import type { SnapshotPlan } from '@idx/protocol/schemas';
import { useRef } from 'react';
import { create } from 'zustand';
import type { HostClient } from '../host/rpc';
import { changedReason } from '../rewind/SnapshotRestore';
import { getShipUi, markUndone } from '../ship/shipStore';
import { labs } from '../store/labs';
import type { IdxStore } from '../store/store';
import { Button, Dialog, DialogFooter, toast, Truncate } from '../ui';
import { projectRelative } from './paths';

const C = REVIEW.copy.retry;

interface Ask { sessionId: string; messageId: string; plan: SnapshotPlan; root: string; done: (choice: 'back' | 'as-is' | null) => void }
const useRetryAsk = create<{ ask: Ask | null }>(() => ({ ask: null }));

/**
 * ticket 1934: a second run works on top of the files the reply changed, so every Retry asks first: put them back, or retry as they are.
 * Returns what to do before sending, or null when the turn has nothing to ask about (no wait, so a plain Retry sends at once).
 */
export function retryCheck(client: HostClient, store: IdxStore, sessionId: string, promptId: string): (() => Promise<boolean>) | null {
  const s = store.getState();
  const session = s.sessions[sessionId];
  if (!session || !labs.allows(SNAPSHOTS.labId, { projectId: session.projectId })) return null;
  const messages = s.messages[sessionId] ?? [];
  const from = messages.findIndex((m) => m.id === promptId);
  if (from < 0) return null;
  let changedId: string | null = null;
  let acted = false;
  for (const m of messages.slice(from + 1)) {
    if (m.role === 'user' && !m.parentToolUseId && !m.queued && m.paused === undefined && m.parts.some((p) => p.type === 'text')) break;
    for (const p of m.parts) {
      if (p.type === 'tool_use') acted = true;
      if (p.type === 'files_changed' && p.files.length > 0) changedId = m.id;
    }
  }
  if (!acted && changedId === null) return null;
  const messageId = changedId ?? promptId;
  if (getShipUi(sessionId).undone[messageId] !== undefined) return null;
  const root = s.projects[session.projectId ?? '']?.path ?? '';

  return async () => {
    try {
      const plan = await client.call('session.snapshotPlan', { sessionId, messageId }).catch((e: unknown) => { if (changedId === null) return null; throw e; });
      // Already undone (here or before a reload), or nothing changed that anyone knows of.
      if (plan == null || plan.undo !== null || (changedId === null && plan.files.length === 0 && plan.skipped.length === 0)) return true;
      const choice = await new Promise<'back' | 'as-is' | null>((done) => {
        useRetryAsk.getState().ask?.done(null);
        useRetryAsk.setState({ ask: { sessionId, messageId, plan, root, done } });
      });
      useRetryAsk.setState({ ask: null });
      if (choice !== 'back') return choice === 'as-is';
      const paths = ownFiles(plan).map((f) => f.path);
      const r = await client.call('session.snapshotRestore', { sessionId, messageId, paths });
      if (r.files > 0) markUndone(sessionId, messageId, { files: r.files, undoId: r.undoId });
      // A file changed between the look and the write: say so and send nothing.
      if (r.files < paths.length) { toast({ title: C.partial, tone: 'warning', sessionId }); return false; }
      toast({ title: SNAPSHOTS.copy.restored(r.files), tone: 'success', sessionId });
      return true;
    } catch (e) {
      failToast(FAIL_TITLE.sendAgain, e, { sessionId });
      return false;
    }
  };
}

/** ticket 1968: only what the reply's own edit tools wrote is put back. The rest may be the person's own work. */
const ownFiles = (plan: SnapshotPlan) => plan.files.filter((f) => !f.unsure);

/** The question itself, one per window. Every file is named; putting back is offered only when all of the reply's own can be. */
export function RetryAsk() {
  const ask = useRetryAsk((s) => s.ask);
  const cancel = useRef<HTMLButtonElement>(null);
  if (!ask) return null;
  const { plan, root, done } = ask;
  const own = ownFiles(plan);
  const canPutBack = plan.available && own.length > 0 && plan.skipped.length === 0 && own.every((f) => f.status === 'ready');
  const rows = [
    ...plan.files.map((f) => ({ path: f.path, reason: f.unsure ? C.left : changedReason(f) })),
    ...plan.skipped.map((path) => ({ path, reason: C.notSaved as string | null })),
  ];
  return (
    <Dialog open onOpenChange={(open) => { if (!open) done(null); }} title={C.title} description={C.about} initialFocusRef={cancel} variant="confirm">
      <ul data-testid="retry-files" className="mt-3 flex max-h-60 flex-col overflow-y-auto px-4 type-code">
        {rows.map((f) => (
          <li key={f.path} className="flex min-w-0 flex-col">
            <Truncate text={projectRelative(root, f.path)} full={f.path} />
            {f.reason ? <p className="pl-4 font-sans text-muted-foreground">{f.reason}</p> : null}
          </li>
        ))}
      </ul>
      {canPutBack ? null : <p role="status" className="mt-2 px-4 text-sm text-muted-foreground">{!plan.available ? plan.reason : own.length === 0 && plan.files.length > 0 ? C.noneOwn : C.blocked}</p>}
      <DialogFooter>
        <Button ref={cancel} variant="quiet" onClick={() => done(null)}>{C.cancel}</Button>
        <Button variant="secondary" onClick={() => done('as-is')}>{C.asIs}</Button>
        <Button variant="primary" disabled={!canPutBack} onClick={() => done('back')}>{C.back}</Button>
      </DialogFooter>
    </Dialog>
  );
}

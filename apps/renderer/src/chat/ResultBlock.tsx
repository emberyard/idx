import { SNAPSHOTS } from '#config';
import { CALM_SCREEN } from '@idx/protocol/config-calm-screen';
import { REVIEW } from '@idx/protocol/config-review';
import { Fragment, memo, useState } from 'react';
import { cn } from '../lib/cn';
import { DiffCounts } from '../ship/DiffCounts';
import { ShipAction, useShipState } from '../ship/ShipParts';
import { markUndone } from '../ship/shipStore';
import { UndoTurn } from '../ship/UndoTurn';
import { useActions, useClient, useIdx } from '../store/context';
import { useLab } from '../store/labs';
import { Button, toast, Tooltip } from '../ui';
import { lastSummaryId } from './MeasuredChip';
import type { Answer } from './timeline';
import { useAnswerResult } from './VerdictRows';

const C = CALM_SCREEN.copy;

/**
 * ticket 1918: the one result block under a finished answer: what the app saw itself (files, how each check ended) in one calm line, and the few things to
 * do about it. It is drawn with the reply from the turn's own rows, so nothing moves when the chat opens. No files and no checks: nothing.
 */
export const ResultBlock = memo(function ResultBlock({ sessionId, itemId, answer, latest }: { sessionId: string; itemId: string; answer: Answer; latest: boolean }) {
  const files = answer.changed?.files ?? [];
  if (files.length === 0 && !answer.checks) return null;
  return latest ? <Latest sessionId={sessionId} itemId={itemId} answer={answer} /> : <Block sessionId={sessionId} answer={answer} latest={false} />;
});

/** The newest answer also asks the Mac, which sees files written after a run (a later edit by hand or a command). The line keeps its place. */
function Latest({ sessionId, itemId, answer }: { sessionId: string; itemId: string; answer: Answer }) {
  const turn = useIdx((s) => lastSummaryId(s.messages[sessionId]));
  const { result } = useAnswerResult(sessionId, turn);
  const d = result?.replyId && itemId.startsWith(`${result.replyId}-`) ? result.detail : undefined;
  return <Block sessionId={sessionId} answer={d ? { ...answer, checks: { checks: d.checks, unproven: d.unproven ?? [] } } : answer} latest />;
}

function Block({ sessionId, answer, latest }: { sessionId: string; answer: Answer; latest: boolean }) {
  const actions = useActions();
  const client = useClient();
  const changed = answer.changed;
  const files = changed?.files ?? [];
  const messageId = changed?.messageId ?? '';
  const projectId = useIdx((s) => s.sessions[sessionId]?.projectId ?? null);
  const working = useIdx((s) => { const st = s.sessions[sessionId]?.status; return st === 'working' || st === 'needs_you'; });
  const snaps = useLab(SNAPSHOTS.labId).allows({ projectId });
  const ship = useShipState(sessionId, { ask: latest && files.length > 0 });
  const undone = ship.ui.undone[messageId] ?? null;
  const [undoOpen, setUndoOpen] = useState(false);
  const checks = answer.checks?.checks ?? [];
  const unproven = answer.checks?.unproven ?? [];
  const failed = checks.filter((c) => !c.ok).map((c) => c.label);
  const words = [
    ...checks.map((c) => ({ key: c.id, ok: c.ok as boolean | null, text: c.ok ? C.checkOk(c.label) : C.checkFailed(c.label) })),
    ...unproven.map((c) => ({ key: c.id, ok: null, text: C.checkUnproven(c.label, c.state) })),
    ...(checks.length === 0 && unproven.length === 0 ? [{ key: 'none', ok: null, text: C.noCheck }] : []),
  ];
  const add = files.reduce((n, f) => n + f.add, 0);
  const del = files.reduce((n, f) => n + f.del, 0);
  const undoTheUndo = (): void => {
    if (!undone?.undoId) { markUndone(sessionId, messageId, null); return; }
    void client.call('session.snapshotUndo', { sessionId, messageId, undoId: undone.undoId }).then(() => markUndone(sessionId, messageId, null), (e: unknown) => toast({ title: e instanceof Error ? e.message : String(e), tone: 'error' }));
  };
  const undo = (
    <Button size="sm" variant="quiet" data-testid="turn-end-undo" disabled={working} aria-expanded={undoOpen} {...(working ? { 'aria-description': SNAPSHOTS.copy.working } : {})} onClick={() => setUndoOpen((v) => !v)}>{C.undo}</Button>
  );
  return (
    <div data-testid="result-block" data-files={files.length} className="mt-2 flex min-w-0 flex-col gap-1">
      <div className="flex min-h-control-sm min-w-0 flex-wrap items-center gap-x-2 gap-y-1 type-meta text-muted-foreground">
        {files.length > 0 ? <span className="inline-flex items-center gap-2 text-foreground">{undone ? REVIEW.copy.answerChip.undone(undone.files) : C.filesChanged(files.length)}{undone ? null : <DiffCounts add={add} del={del} />}</span> : null}
        {words.map((w, i) => (
          <Fragment key={w.key}>
            {i > 0 || files.length > 0 ? <span aria-hidden>{'\u00b7'}</span> : null}
            <span data-check={w.key} className={cn(w.ok === false && 'text-danger-text')}>{w.text}</span>
          </Fragment>
        ))}
        <span className="ml-auto flex shrink-0 items-center gap-1">
          {failed.length > 0 && latest ? (
            <Tooltip label={C.askToFixHelp}><Button size="sm" variant="secondary" data-testid="answer-fix" onClick={() => actions.mentionInComposer(C.fixText(failed.join(', ')))}>{C.askToFix}</Button></Tooltip>
          ) : null}
          {files.length > 0 ? <Button size="sm" variant="quiet" data-testid="result-changes" onClick={() => actions.openDiff({ sessionId, messageId })}>{C.seeChanges}</Button> : null}
          {files.length > 0 && snaps && !undone ? (working ? <Tooltip label={SNAPSHOTS.copy.working}>{undo}</Tooltip> : undo) : null}
          {undone ? <Button size="sm" variant="quiet" data-testid="result-undo-the-undo" onClick={undoTheUndo}>{REVIEW.copy.card.undoTheUndo}</Button> : null}
          {latest && files.length > 0 && ship.state?.kind === 'changed' ? <ShipAction sessionId={sessionId} state={ship.state} fixSends={ship.review?.fixSends ?? 0} /> : null}
        </span>
      </div>
      {undoOpen && !undone ? <UndoTurn sessionId={sessionId} messageId={messageId} onClose={() => setUndoOpen(false)} /> : null}
    </div>
  );
}

import { LEAD } from '@idx/protocol/config-lead';
import { type ChildState } from '@idx/protocol/config-orchestration';
import { useState } from 'react';
import type { OrchRow } from '../host/rpc';
import { useActions, useClient, useIdx } from '../store/context';
import { Button, Input, Switch, toast } from '../ui';
import { useOrchBoard, useOrchestrationOn } from './useBoard';

const LIVE = new Set<ChildState>(['queued', 'working', 'needs_you', 'stuck']);

export function useWorkers(sessionId: string) {
  const on = useOrchestrationOn();
  const client = useClient();
  const { board, error, refresh } = useOrchBoard(sessionId, on);
  const fail = (title: string, e: unknown) => toast({ title, description: e instanceof Error ? e.message : String(e), tone: 'error' });
  const run = (title: string, work: Promise<unknown>) => { void work.then(refresh, (e: unknown) => fail(title, e)); };
  return {
    on, board, error, refresh,
    stop: (childId: string) => run(LEAD.stop, client.call('orchestration.stop', { childId })),
    stopAll: () => run(LEAD.stopAll, client.call('orchestration.stopAll', { mainId: sessionId })),
    rerun: (childId: string) => {
      void client.call('orchestration.rerun', { childId }).then((r) => {
        if (r.status === 'ask') toast({ title: LEAD.rerun, description: r.message });
        else refresh();
      }, (e: unknown) => fail(LEAD.rerun, e));
    },
    bringIn: (childId: string) => {
      void client.call('orchestration.bringIn', { childId }).then((r) => {
        toast({ title: r.message || LEAD.bringIn });
        refresh();
      }, (e: unknown) => fail(LEAD.bringIn, e));
    },
    note: (childId: string, text: string) => run(LEAD.sendNote, client.call('orchestration.note', { childId, text })),
  };
}

/** What can be done with one worker: open it, steer it, stop it, run it again, bring its work in. The row's facts are the roster row's (ticket 1574). */
export function WorkerActions({ row, w }: { row: OrchRow; w: Pick<ReturnType<typeof useWorkers>, 'stop' | 'rerun' | 'bringIn' | 'note'> }) {
  const actions = useActions();
  const projectId = useIdx((s) => s.sessions[row.mainId]?.projectId ?? '');
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const live = LIVE.has(row.state);
  const send = () => {
    const note = text.trim();
    if (!note) return;
    w.note(row.childId, note);
    setText('');
    setOpen(false);
  };
  return (
    <>
      <div className="flex flex-wrap items-center gap-1">
        {row.sessionId ? <Button size="sm" variant="quiet" onClick={() => { void actions.openChat(projectId, row.sessionId!); }}>{LEAD.open}</Button> : null}
        {row.sessionId ? <Button size="sm" variant="quiet" data-worker-steer aria-expanded={open} onClick={() => setOpen((v) => !v)}>{LEAD.steer}</Button> : null}
        {live ? <Button size="sm" variant="quiet" data-worker-stop onClick={() => w.stop(row.childId)}>{LEAD.stop}</Button> : null}
        {!live && row.state !== 'queued' ? <Button size="sm" variant="quiet" data-worker-rerun onClick={() => w.rerun(row.childId)}>{LEAD.rerun}</Button> : null}
        {row.result && !row.result.broughtIn ? <Button size="sm" variant="quiet" data-worker-bring onClick={() => w.bringIn(row.childId)}>{LEAD.bringIn}</Button> : null}
      </div>
      {open ? (
        <form className="flex items-center gap-1" onSubmit={(e) => { e.preventDefault(); send(); }}>
          <Input size="sm" aria-label={LEAD.notePlaceholder} placeholder={LEAD.notePlaceholder} value={text} maxLength={4000} onChange={(e) => setText(e.target.value)} />
          <Button size="sm" variant="quiet" type="submit" disabled={text.trim() === ''}>{LEAD.sendNote}</Button>
        </form>
      ) : null}
    </>
  );
}

/** Agents view, top: the switch, and the sentence when this agent cannot take the app's tools. One row. */
export function LeadChoice({ sessionId }: { sessionId: string }) {
  const client = useClient();
  const w = useWorkers(sessionId);
  if (!w.on || w.board?.child || (!w.board && !w.error)) return null;
  const leadOn = w.board?.leadOn !== false;
  const cannot = w.board?.via === 'hand' && w.board.cannot ? w.board.cannot : null;
  const setLead = (on: boolean) => {
    void client.call('orchestration.setLead', { mainId: sessionId, on }).then(w.refresh, (e: unknown) => {
      toast({ title: LEAD.switchLabel, description: e instanceof Error ? e.message : String(e), tone: 'error' });
    });
  };
  return (
    <div data-testid="lead-choice" data-lead-on={leadOn ? 'on' : 'off'} className="flex min-w-0 items-center gap-3 border-b border-border px-3 py-1.5">
      <label className="flex shrink-0 items-center gap-2 type-meta text-foreground">
        {LEAD.switchLabel}
        <Switch checked={leadOn} aria-label={LEAD.switchLabel} data-testid="lead-switch" onChange={(e) => setLead(e.target.checked)} />
      </label>
      {cannot ? <span data-testid="lead-cannot" className="min-w-0 text-pretty type-meta text-muted-foreground">{cannot}</span> : null}
    </div>
  );
}

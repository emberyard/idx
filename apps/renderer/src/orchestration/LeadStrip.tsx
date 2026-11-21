import { LEAD } from '@idx/protocol/config-lead';
import { ORCHESTRATION, boardCounts, type ChildState } from '@idx/protocol/config-orchestration';
import { useState } from 'react';
import type { OrchRow } from '../host/rpc';
import { useActions, useClient, useIdx } from '../store/context';
import { Button, Input, StatusGlyph, Switch, toast, type GlyphKind } from '../ui';
import { DelegateDialog } from './DelegateDialog';
import { useOrchBoard, useOrchestrationOn } from './useBoard';

const WORD = ORCHESTRATION.copy.state;
const ORDER = new Map(ORCHESTRATION.states.map((s, i) => [s, i]));
const LIVE = new Set<ChildState>(['queued', 'working', 'needs_you', 'stuck']);

/** Failed is the red word. Needs you is the amber word. */
function word(state: string): string {
  return state === 'failed' ? 'Failed' : (WORD[state] ?? state);
}

function glyph(state: ChildState): GlyphKind {
  if (state === 'needs_you') return 'input';
  if (state === 'failed') return 'error';
  if (state === 'done') return 'done';
  if (state === 'working' || state === 'stuck') return 'running';
  return 'idle';
}

function sortRows(rows: OrchRow[]): OrchRow[] {
  return [...rows].sort((a, b) => (ORDER.get(a.state) ?? ORCHESTRATION.unknownStateOrder) - (ORDER.get(b.state) ?? ORCHESTRATION.unknownStateOrder) || b.createdAt - a.createdAt);
}

function useWorkers(sessionId: string) {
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

/** One worker: state, what it is doing, and the actions for that one. */
export function WorkerRow({ row, onStop, onRerun, onBring, onNote }: {
  row: OrchRow;
  onStop: (id: string) => void;
  onRerun: (id: string) => void;
  onBring: (id: string) => void;
  onNote: (id: string, text: string) => void;
}) {
  const actions = useActions();
  const projectId = useIdx((s) => s.sessions[row.mainId]?.projectId ?? '');
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const live = LIVE.has(row.state);
  const stateClass = row.state === 'needs_you' ? 'text-attn-text' : row.state === 'failed' ? 'text-danger-text' : 'text-muted-foreground';
  const doing = row.doing || (live && row.lastLine ? row.lastLine : '');
  const send = () => {
    const note = text.trim();
    if (!note) return;
    onNote(row.childId, note);
    setText('');
    setOpen(false);
  };
  return (
    <div data-testid="worker-row" data-worker-row={row.childId} data-worker-state={row.state} className="flex flex-col gap-1 border-t border-border px-3 py-1.5">
      <div className="flex min-w-0 items-center gap-2">
        <StatusGlyph kind={glyph(row.state)} label={word(row.state)} />
        <span className="min-w-0 flex-1 truncate" title={row.task}>{row.task}</span>
        <span className={`shrink-0 type-meta ${stateClass}`}>{word(row.state)}</span>
      </div>
      {doing ? <p className="truncate pl-5 type-meta text-muted-foreground" data-worker-doing>{doing}</p> : null}
      <div className="flex flex-wrap items-center gap-1 pl-5">
        {row.sessionId ? <Button size="xs" variant="quiet" onClick={() => { void actions.openChat(projectId, row.sessionId!); }}>{LEAD.open}</Button> : null}
        {row.sessionId ? <Button size="xs" variant="quiet" data-worker-steer aria-expanded={open} onClick={() => setOpen((v) => !v)}>{LEAD.steer}</Button> : null}
        {live ? <Button size="xs" variant="quiet" data-worker-stop onClick={() => onStop(row.childId)}>{LEAD.stop}</Button> : null}
        {!live && row.state !== 'queued' ? <Button size="xs" variant="quiet" data-worker-rerun onClick={() => onRerun(row.childId)}>{LEAD.rerun}</Button> : null}
        {row.result && !row.result.broughtIn ? <Button size="xs" variant="quiet" data-worker-bring onClick={() => onBring(row.childId)}>{LEAD.bringIn}</Button> : null}
      </div>
      {open ? (
        <form className="flex items-center gap-1 pl-5" onSubmit={(e) => { e.preventDefault(); send(); }}>
          <Input size="sm" aria-label={LEAD.notePlaceholder} placeholder={LEAD.notePlaceholder} value={text} maxLength={4000} onChange={(e) => setText(e.target.value)} />
          <Button size="xs" variant="quiet" type="submit" disabled={text.trim() === ''}>{LEAD.sendNote}</Button>
        </form>
      ) : null}
    </div>
  );
}

function WorkerList({ w }: { w: ReturnType<typeof useWorkers> }) {
  const rows = sortRows(w.board?.rows ?? []);
  const live = rows.some((r) => LIVE.has(r.state));
  return (
    <>
      {w.error ? <p className="px-3 py-1 type-meta text-danger-text">{w.error}</p> : null}
      {rows.length === 0 && !w.error ? <p className="px-3 py-1 type-meta text-muted-foreground">{LEAD.empty}</p> : null}
      {rows.map((r) => <WorkerRow key={r.childId} row={r} onStop={w.stop} onRerun={w.rerun} onBring={w.bringIn} onNote={w.note} />)}
      {live ? (
        <div className="flex justify-end px-3 py-1">
          <Button size="xs" variant="quiet" data-worker-stop-all onClick={w.stopAll}>{LEAD.stopAll}</Button>
        </div>
      ) : null}
    </>
  );
}

/** The workers of one chat, in the Agents list. Hidden until the board has loaded, and on a worker chat. */
export function WorkerRows({ sessionId }: { sessionId: string }) {
  const w = useWorkers(sessionId);
  if (!w.on || w.board?.child || (!w.board && !w.error)) return null;
  return (
    <div data-testid="lead-workers" className="max-h-40 shrink-0 overflow-y-auto border-b border-border">
      <WorkerList w={w} />
    </div>
  );
}

/** Above the message box: the per-chat switch, Hand to workers, and the live rows. Hidden on a worker chat. */
export function LeadStrip({ sessionId }: { sessionId: string }) {
  const client = useClient();
  const w = useWorkers(sessionId);
  const [dialog, setDialog] = useState(false);
  if (!w.on || w.board?.child) return null;
  if (!w.board && !w.error) return null;
  const leadOn = w.board?.leadOn !== false;
  const counts = boardCounts((w.board?.rows ?? []).map((r) => r.state));
  const setLead = (on: boolean) => {
    void client.call('orchestration.setLead', { mainId: sessionId, on }).then(w.refresh, (e: unknown) => {
      toast({ title: LEAD.switchLabel, description: e instanceof Error ? e.message : String(e), tone: 'error' });
    });
  };
  return (
    <section data-testid="lead-strip" data-lead-on={leadOn ? 'on' : 'off'} className="mx-3 mb-2 flex max-h-48 shrink-0 flex-col overflow-hidden rounded-lg border border-border">
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5">
        <span className="type-meta text-muted-foreground" title={LEAD.switchHelp}>{LEAD.workersTitle}</span>
        <span className="min-w-0 flex-1 truncate type-meta text-muted-foreground">{ORCHESTRATION.copy.summary(counts.running, counts.needsYou, counts.queued)}</span>
        <label className="flex items-center gap-2 type-meta text-foreground">
          {LEAD.switchLabel}
          <Switch checked={leadOn} aria-label={LEAD.switchLabel} data-testid="lead-switch" data-lead-switch="" onChange={(e) => setLead(e.target.checked)} />
        </label>
        <Button size="sm" data-testid="lead-hand" data-lead-hand="" disabled={!leadOn} title={leadOn ? LEAD.hand : LEAD.switchOff} onClick={() => setDialog(true)}>{LEAD.hand}</Button>
      </div>
      {!leadOn ? <p className="px-3 type-meta text-muted-foreground">{LEAD.switchOff}</p> : null}
      {w.board?.via === 'hand' && w.board.cannot ? <p data-testid="lead-cannot" data-lead-cannot="" className="px-3 pb-1 type-meta text-muted-foreground">{w.board.cannot}</p> : null}
      <div className="min-h-0 overflow-y-auto">
        <WorkerList w={w} />
      </div>
      <DelegateDialog open={dialog} onOpenChange={setDialog} mainId={sessionId} onStarted={w.refresh} />
    </section>
  );
}

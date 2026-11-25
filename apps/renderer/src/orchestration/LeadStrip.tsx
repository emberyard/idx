import { LEAD } from '@idx/protocol/config-lead';
import { ORCHESTRATION, type ChildState } from '@idx/protocol/config-orchestration';
import { useState } from 'react';
import type { OrchRow } from '../host/rpc';
import { useActions, useClient, useIdx } from '../store/context';
import { Button, Input, StatusGlyph, Switch, toast, Truncate, type GlyphKind } from '../ui';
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
        <Truncate text={row.task} className="min-w-0 flex-1" />
        <span className={`shrink-0 type-meta ${stateClass}`}>{word(row.state)}</span>
      </div>
      {doing ? <p className="truncate pl-5 type-meta text-muted-foreground" data-worker-doing>{doing}</p> : null}
      <div className="flex flex-wrap items-center gap-1 pl-5">
        {row.sessionId ? <Button size="sm" variant="quiet" onClick={() => { void actions.openChat(projectId, row.sessionId!); }}>{LEAD.open}</Button> : null}
        {row.sessionId ? <Button size="sm" variant="quiet" data-worker-steer aria-expanded={open} onClick={() => setOpen((v) => !v)}>{LEAD.steer}</Button> : null}
        {live ? <Button size="sm" variant="quiet" data-worker-stop onClick={() => onStop(row.childId)}>{LEAD.stop}</Button> : null}
        {!live && row.state !== 'queued' ? <Button size="sm" variant="quiet" data-worker-rerun onClick={() => onRerun(row.childId)}>{LEAD.rerun}</Button> : null}
        {row.result && !row.result.broughtIn ? <Button size="sm" variant="quiet" data-worker-bring onClick={() => onBring(row.childId)}>{LEAD.bringIn}</Button> : null}
      </div>
      {open ? (
        <form className="flex items-center gap-1 pl-5" onSubmit={(e) => { e.preventDefault(); send(); }}>
          <Input size="sm" aria-label={LEAD.notePlaceholder} placeholder={LEAD.notePlaceholder} value={text} maxLength={4000} onChange={(e) => setText(e.target.value)} />
          <Button size="sm" variant="quiet" type="submit" disabled={text.trim() === ''}>{LEAD.sendNote}</Button>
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
      {null}
      {rows.map((r) => <WorkerRow key={r.childId} row={r} onStop={w.stop} onRerun={w.rerun} onBring={w.bringIn} onNote={w.note} />)}
      {live ? (
        <div className="flex justify-end px-3 py-1">
          <Button size="sm" variant="quiet" data-worker-stop-all onClick={w.stopAll}>{LEAD.stopAll}</Button>
        </div>
      ) : null}
    </>
  );
}

/**
 * The workers of one chat, in the Agents list. Nothing when there are none. Hidden on a worker chat. Above the sub-agent list it is not a
 * scroll box of its own (ticket 1408: a 160 px box cut a worker row in half against the filter chips); the pane scrolls as one column.
 */
export function WorkerRows({ sessionId, fill = false }: { sessionId: string; /** Nothing else is listed under it: take the room instead of a short box. */ fill?: boolean }) {
  const w = useWorkers(sessionId);
  const rows = w.board?.rows ?? [];
  if (!w.on || w.board?.child || (!w.board && !w.error) || (rows.length === 0 && !w.error)) return null;
  return (
    <div data-testid="lead-workers" className={fill ? 'min-h-0 flex-1 overflow-y-auto' : 'shrink-0 border-b border-border'}>
      <WorkerList w={w} />
    </div>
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

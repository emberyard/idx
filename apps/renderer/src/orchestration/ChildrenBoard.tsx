import { ORCHESTRATION, boardCounts, type ChildState } from '@idx/protocol/config-orchestration';
import { SUBAGENT_BOARD } from '#config';
import { GitBranch } from 'lucide-react';
import { useState } from 'react';
import type { OrchRow } from '../host/rpc';
import { cn } from '../lib/cn';
import { formatDuration } from '../lib/format';
import { useNow } from '../lib/useNow';
import { useActions, useClient, useIdx } from '../store/context';
import { Button, EmptyState, StatusGlyph, toast } from '../ui';
import { CliMark } from '../ui/CliMark';
import { DelegateDialog } from './DelegateDialog';
import { useOrchBoard, useOrchestrationOn } from './useBoard';

const C = ORCHESTRATION.copy;
const GLYPH: Record<ChildState, 'running' | 'done' | 'error' | 'idle'> = { queued: 'idle', working: 'running', needs_you: 'running', stuck: 'running', done: 'done', failed: 'error', stopped: 'idle' };
const ORDER = new Map(ORCHESTRATION.states.map((s, i) => [s, i]));
const live = (s: ChildState): boolean => s === 'queued' || s === 'working' || s === 'needs_you' || s === 'stuck';

/** Elapsed time of a child: from its start to its end, or to now while it runs. */
const elapsed = (r: OrchRow, now: number): string | null => (r.startedAt === null ? null : formatDuration(Math.max(0, (r.finishedAt ?? now) - r.startedAt)));

function Row({ row, now, onStop }: { row: OrchRow; now: number; onStop: (id: string) => void }) {
  const actions = useActions();
  const main = useIdx((s) => s.sessions[row.mainId]);
  const time = elapsed(row, now);
  // Only Needs you is amber, only a failure is red (the attention rules); Stuck is warning text on the state word, never a fill.
  const stateClass = row.state === 'needs_you' ? 'text-warning-foreground' : row.state === 'failed' ? 'text-error-foreground' : row.state === 'stuck' ? 'text-warning-foreground' : 'text-muted-foreground';
  return (
    <li data-orch-row={row.childId} data-orch-state={row.state} className="flex min-w-0 flex-col gap-px rounded-md px-3 py-1.5">
      <span className="flex min-w-0 items-center gap-2">
        <StatusGlyph kind={GLYPH[row.state]} label={C.state[row.state] ?? row.state} />
        <span data-orch-task title={row.task} className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{row.task}</span>
        <CliMark agent={row.cli === 'shell' ? 'claude' : row.cli} always size="sm" surface="panel" />
        <span data-orch-state-word className={cn('shrink-0 text-xs tabular-nums', stateClass)}>{C.state[row.state] ?? row.state}{time ? ` · ${time}` : ''}</span>
      </span>
      <span className="flex min-w-0 items-center gap-2 pl-6 text-xs text-muted-foreground">
        {row.model ? <span className="shrink-0">{row.model}</span> : null}
        {row.state === 'queued' && row.ahead !== undefined ? <span data-orch-queued>{C.queuedWhy(row.ahead)}</span> : null}
        {row.lastLine && row.state !== 'queued' ? <span data-orch-last title={row.lastLine} className="min-w-0 flex-1 truncate">{row.lastLine}</span> : <span className="flex-1" />}
        {row.tokens !== undefined ? <span className="shrink-0 tabular-nums">{row.tokens.toLocaleString()} tokens</span> : null}
      </span>
      {row.note ? <span data-orch-note className="pl-6 text-xs text-muted-foreground">{row.note}</span> : null}
      <span className="flex items-center gap-1 pl-6 pt-0.5">
        {row.sessionId ? <Button size="xs" variant="ghost-muted" onClick={() => { void actions.openChat(main?.projectId ?? '', row.sessionId!); }}>{C.open}</Button> : null}
        {live(row.state) ? <Button size="xs" variant="ghost-muted" data-orch-stop onClick={() => onStop(row.childId)}>{C.stop}</Button> : null}
        {row.result?.text ? <Button size="xs" variant="ghost-muted" onClick={() => { void navigator.clipboard?.writeText(row.result!.text); }}>{C.collect}</Button> : null}
      </span>
    </li>
  );
}

/**
 * ticket 729: the status board of the chat in front: its children (Needs you first, then Working, Queued, Stuck, Failed, Done, Stopped), one
 * line each with state, CLI, model, elapsed time and last line, and the Delegate… button. Shown only while Labs ▸ Orchestration is on and
 * only for a chat that is not itself a child; a quiet panel with no children says how to start one and starts nothing.
 */
export function ChildrenBoard({ mainId }: { mainId: string }) {
  const on = useOrchestrationOn();
  const client = useClient();
  const now = useNow(ORCHESTRATION.boardRefreshMs);
  const { board, error, refresh } = useOrchBoard(mainId, on);
  const [dialog, setDialog] = useState(false);
  if (!on) return null;
  const rows = [...(board?.rows ?? [])].sort((a, b) => (ORDER.get(a.state) ?? ORCHESTRATION.unknownStateOrder) - (ORDER.get(b.state) ?? ORCHESTRATION.unknownStateOrder) || b.createdAt - a.createdAt);
  const counts = boardCounts(rows.map((r) => r.state));
  const stop = (childId: string): void => { void client.call('orchestration.stop', { childId }).then(refresh, (e: unknown) => { toast({ title: C.stop, description: e instanceof Error ? e.message : String(e), tone: 'error' }); }); };
  return (
    <section data-testid="children-board" data-main-id={mainId} className="flex min-w-0 flex-col gap-1">
      <header className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 px-3">
        <GitBranch aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" />
        <h3 className="min-w-16 flex-1 truncate text-xs font-medium text-subtle-foreground">{C.boardTitle}</h3>
        <span data-orch-summary className="shrink-0 text-xs tabular-nums text-muted-foreground">{C.summary(counts.running, counts.needsYou, counts.queued)}</span>
        <Button size="xs" variant="outline" data-orch-delegate onClick={() => setDialog(true)}>{C.delegate}</Button>
      </header>
      {error ? <p className="px-3 text-xs text-error-foreground">{error}</p> : null}
      {rows.length === 0 ? (
        <EmptyState compact icon={GitBranch} title={C.none} description={C.noneHint} />
      ) : (
        <>
          <ul className="flex min-w-0 flex-col px-1">{rows.map((r) => <Row key={r.childId} row={r} now={now} onStop={stop} />)}</ul>
          <p data-orch-foot className="px-3 text-xs text-muted-foreground">
            {board ? C.capNote(board.perMain) : ''} {board?.tokens != null ? C.treeTotal(board.tokens.toLocaleString()) : C.treeTotalNone}
          </p>
        </>
      )}
      <DelegateDialog open={dialog} onOpenChange={setDialog} mainId={mainId} onStarted={refresh} />
      <span hidden>{SUBAGENT_BOARD.copy.title}</span>
    </section>
  );
}

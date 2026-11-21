import { workersLine } from '@idx/protocol/config-chatstd';
import { boardCounts } from '@idx/protocol/config-orchestration';
import { ChevronRight } from 'lucide-react';
import { useAgentsMemory } from '../agentruns/agentsMemory';
import { useOrchBoard, useOrchestrationOn } from '../orchestration/useBoard';
import { usePaneCommands } from '../panel/RightPanel';

/** One quiet line above the context row, only while this chat has a worker. Click opens Agents. */
export function WorkersLine({ sessionId }: { sessionId: string }) {
  const on = useOrchestrationOn();
  const { board } = useOrchBoard(sessionId, on);
  const panes = usePaneCommands();
  if (!on || !board || board.child || board.rows.length === 0) return null;
  const counts = boardCounts(board.rows.map((r) => r.state));
  const parts = workersLine(counts.running + counts.queued, counts.needsYou, board.rows.length);
  if (!parts) return null;
  const label = parts.needs ? `${parts.text} · ${parts.needs}` : parts.text;
  const open = () => { useAgentsMemory.getState().showAll(sessionId); panes.open('agents'); };
  return (
    <button type="button" data-testid="workers-line" aria-label={label} onClick={open}
      className="mb-1 flex w-full min-w-0 items-center gap-1 bg-transparent px-1 text-left type-meta text-muted-foreground focus-ring">
      <span className="min-w-0 truncate">{parts.text}</span>
      {parts.needs ? <><span aria-hidden>{' · '}</span><span className="shrink-0 text-attn-text">{parts.needs}</span></> : null}
      <ChevronRight aria-hidden className="size-icon-sm shrink-0" />
    </button>
  );
}

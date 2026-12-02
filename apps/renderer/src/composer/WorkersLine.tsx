import { ChevronRight } from 'lucide-react';
import { RosterLine } from '../agentruns/AgentsRoster';
import { useAgentsMemory } from '../agentruns/agentsMemory';
import { useChatRoster } from '../agentruns/useRoster';
import { rosterLine } from '../agentruns/roster';
import { usePaneCommands } from '../panel/RightPanel';
import { Button } from '../ui';

/**
 * One quiet line above the context row, only while this chat has an agent. Click opens Agents. ticket 1574: it says what the panel's footer says,
 * from the same roster (`rosterCounts`), so the two cannot differ.
 */
export function WorkersLine({ sessionId }: { sessionId: string }) {
  const { counts } = useChatRoster(sessionId);
  const panes = usePaneCommands();
  if (counts.total === 0) return null;
  const label = rosterLine(counts);
  const open = () => { useAgentsMemory.getState().showAll(sessionId); panes.open('agents'); };
  return (
    <Button look="text" variant="quiet" size="sm" data-testid="workers-line" aria-label={label} onClick={open}
      className="mb-1 w-full min-w-0 justify-start gap-1 text-left">
      <RosterLine counts={counts} className="min-w-0 truncate" />
      <ChevronRight aria-hidden className="size-icon-sm shrink-0" />
    </Button>
  );
}

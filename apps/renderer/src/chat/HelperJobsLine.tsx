import { STEP_ROWS } from '#config';
import { Bot } from 'lucide-react';
import { useAgentsMemory } from '../agentruns/agentsMemory';
import { usePaneCommands } from '../panel/RightPanel';
import { Button } from '../ui';

/**
 * ticket 1599: a helper's own commands are not rows of the lead chat. One quiet line says how many it ran and opens the Agents panel, where
 * they live under the helper ("Helper A ran 14 commands · see them in the Agents panel").
 */
export function HelperJobsLine({ title, sessionId }: { title: string; sessionId: string }) {
  const panes = usePaneCommands();
  const open = () => { useAgentsMemory.getState().showAll(sessionId); panes.open('agents'); };
  return (
    <div data-helper-jobs className="text-xs text-muted-foreground">
      <Button look="text" variant="quiet" size="sm" onClick={open} className="min-w-0 max-w-full justify-start gap-2 font-normal">
        <Bot aria-hidden className="size-icon-sm shrink-0" />
        <span className="min-w-0 truncate">{title}</span>
        <span className="shrink-0 underline">{STEP_ROWS.helperSee}</span>
      </Button>
    </div>
  );
}

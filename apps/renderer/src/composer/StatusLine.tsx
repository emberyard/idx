import { STEP_ROWS } from '#config';
import { Layers } from 'lucide-react';
import { openWork } from '../agentruns/agentsMemory';
import { hasRosterWork, idleBehindLine, rosterLine } from '../agentruns/roster';
import { useIdx } from '../store/context';
import { useChatRoster } from '../agentruns/useRoster';
import { usePaneCommands } from '../panel/RightPanel';
import { cn } from '../lib/cn';
import { Button } from '../ui';
import { RosterLine } from '../agentruns/AgentsRoster';

/**
 * ticket 1599: THE one status line above the message box: "3 helpers working · 1 needs you · 6 background jobs" and one Open control that opens
 * the Work tab of Details (ticket 1600: the Agents panel is the same list). It replaces five stacked lines (Waiting for N agents, the background strip, the limit warning, N agents · N working).
 * The numbers come from `useChatRoster` (`rosterCounts`), the same function the panel header and the sidebar badge read. Hidden when nothing
 * runs and nothing needs the person. The plan-limit warning is the account chip's own amber text, not a line here.
 */
export function StatusLine({ sessionId, inline = false }: { sessionId: string; /** ticket 1655: in a short window the line shares a strip with Next step: no row of its own. */ inline?: boolean }) {
  const { counts, entries, extraHelper } = useChatRoster(sessionId);
  const working = useIdx((s) => s.sessions[sessionId]?.status === 'working');
  const panes = usePaneCommands();
  // ticket 1796: background jobs are a chip in the chat header now; this line speaks only of helpers and what needs the person.
  const shown = { ...counts, jobs: 0 };
  if (!hasRosterWork(shown)) return null;
  // ticket 1643: the reply has ended but work still runs behind the chat (and nothing needs the person): say what, in words, calmly.
  const behind = !working && counts.needs === 0 ? idleBehindLine(entries, shown, extraHelper) : null;
  const label = behind ?? rosterLine(shown);
  const open = () => openWork({ openPanel: (t) => panes.open(t) }, sessionId);
  return (
    <div role="status" data-testid="status-line" aria-label={label} className={cn('flex min-w-0 items-center gap-2 rounded-lg bg-muted px-3 type-meta text-muted-foreground', inline ? 'shrink py-1' : 'mb-1 w-full py-1.5')}>
      <Layers aria-hidden className="size-icon-sm shrink-0" />
      {behind ? <span data-roster-line data-behind className="min-w-0 flex-1 truncate">{behind}</span> : <RosterLine counts={shown} className="min-w-0 flex-1 truncate" />}
      <Button look="text" variant="quiet" size="sm" data-status-open aria-label={STEP_ROWS.status.openLabel} onClick={open} className="shrink-0">{STEP_ROWS.status.open}</Button>
    </div>
  );
}

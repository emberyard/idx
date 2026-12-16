import { TASKS_CHIP } from '#config';
import { Layers } from 'lucide-react';
import { openWork } from '../agentruns/agentsMemory';
import { useChatRoster } from '../agentruns/useRoster';
import { usePaneCommands } from '../panel/RightPanel';
import { cn } from '../lib/cn';
import { Button, Tooltip } from '../ui';
import { useBackgroundCount, plainJobName } from './backgroundCount';

/**
 * ticket 1796: how many background jobs run behind this chat, as one quiet chip in the header's right group (it replaces the card above the
 * message box). The number is the roster's job count, the same one the Work tab and the sidebar say. A click opens Details at the Work list.
 * Hidden at 0. Always the calm colour: a failed job raises Needs you on its own, never through this chip. `compact` keeps the icon and number.
 */
export function JobsChip({ sessionId, compact = false, className }: { sessionId: string; compact?: boolean; className?: string }) {
  const { counts } = useChatRoster(sessionId);
  const bg = useBackgroundCount(sessionId);
  const panes = usePaneCommands();
  const n = counts.jobs;
  if (n <= 0) return null;
  const names = bg.runningNames.map((x) => plainJobName(x)).slice(0, TASKS_CHIP.jobsChip.namedInHover);
  const hover = TASKS_CHIP.jobsChip.hover(n, names, Math.max(0, n - names.length));
  return (
    <Tooltip label={hover}>
      <Button variant="quiet" size="sm" data-testid="jobs-chip" data-compact={compact ? '' : undefined} aria-label={hover}
        onClick={() => openWork({ openPanel: (t) => panes.open(t) }, sessionId)} className={cn('shrink-0 tabular-nums text-muted-foreground', className)}>
        <Layers aria-hidden />
        <span data-jobs-count>{compact ? n : TASKS_CHIP.jobsChip.label(n)}</span>
      </Button>
    </Tooltip>
  );
}

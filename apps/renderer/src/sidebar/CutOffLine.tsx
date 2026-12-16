import { RESTART_RESUME } from '#config';
import { useCutOff } from '../inbox/cutOff';
import { useActions } from '../store/context';
import { Button } from '../ui';

/**
 * IDX-1765: the one short sidebar line "3 chats cut off by the restart"; a click opens Home, where the list is. Nothing renders when the list is empty or
 * dismissed. It is not a section: it takes the line under Next up and goes with the list.
 */
export function CutOffLine() {
  const actions = useActions();
  const { rows } = useCutOff();
  if (rows.length === 0) return null;
  return (
    <div data-testid="cutoff-line-wrap" className="shrink-0 pr-2 pl-3 pt-1">
      <Button look="text" variant="quiet" size="sm" data-testid="cutoff-line" title={RESTART_RESUME.cutOff.lineHelp} onClick={() => actions.openHome()} className="h-control w-full min-w-0 justify-start">
        <span className="truncate text-sidebar-muted-foreground">{RESTART_RESUME.cutOff.line(rows.length)}</span>
      </Button>
    </div>
  );
}

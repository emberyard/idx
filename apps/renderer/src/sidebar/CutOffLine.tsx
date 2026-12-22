import { RESTART_RESUME } from '#config';
import { useRef } from 'react';
import { useCutOff } from '../inbox/cutOff';
import { useActions } from '../store/context';
import { Button, Tooltip } from '../ui';
import { useOverflowing } from '../ui/Truncate';

/**
 * ticket 1765: the one short sidebar line "3 chats cut off by the restart"; a click opens Home, where the list is. Nothing renders when the list is empty or
 * dismissed. It is not a section: it takes the line under Next up and goes with the list.
 */
export function CutOffLine() {
  const actions = useActions();
  const { rows } = useCutOff();
  const text = useRef<HTMLSpanElement>(null);
  const line = RESTART_RESUME.cutOff.line(rows.length);
  // ticket 1880: at the narrowest sidebar the line is cut (it used to push the sidebar sideways); the hover text then says all of it.
  const cut = useOverflowing([text], [line, rows.length > 0]);
  if (rows.length === 0) return null;
  return (
    <div data-testid="cutoff-line-wrap" className="shrink-0 pr-2 pl-3 pt-1">
      <Tooltip label={cut ? `${line}\n${RESTART_RESUME.cutOff.lineHelp}` : RESTART_RESUME.cutOff.lineHelp} className="max-w-full min-w-0">
      <Button look="text" variant="quiet" size="sm" data-testid="cutoff-line" onClick={() => actions.openHome()} className="w-full min-w-0 justify-start">
        <span ref={text} aria-description={cut ? line : undefined} className="min-w-0 truncate text-sidebar-muted-foreground">{line}</span>
      </Button>
      </Tooltip>
    </div>
  );
}

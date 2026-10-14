import { Lock, LockOpen } from 'lucide-react';
import { useActions, useIdx } from '../store/context';
import { projectLabel } from '../store/selectors';
import { Button, Dialog, IconButton, Tooltip } from '../ui';

/**
 * ticket 165: the opt-in lock. A locked window holds exactly its one project and never takes another; it is never locked
 * for you. The button shows only where it can act (one project in the window, or already locked).
 */
export function LockToggle() {
  const actions = useActions();
  const locked = useIdx((s) => s.dedicatedProjectId !== null);
  const canLock = useIdx((s) => s.windowKind !== 'view' && s.windowProjectIds.length === 1);
  if (!locked && !canLock) return null;
  const label = locked ? 'Unlock window (it can hold other projects again)' : 'Lock window to this project (it takes no other project)';
  return (
    <Tooltip label={label}>
      <IconButton label={label} size="sm" variant="ghost-muted" aria-pressed={locked} className="app-no-drag" onClick={() => void actions.setWindowLocked(!locked)}>
        {locked ? <Lock /> : <LockOpen />}
      </IconButton>
    </Tooltip>
  );
}

/** A move or Bring Here targeted this locked window: "Unlock this window to add it?" */
export function UnlockPrompt() {
  const actions = useActions();
  const projectId = useIdx((s) => s.unlockFor);
  const name = useIdx((s) => (s.unlockFor ? projectLabel(s.projects[s.unlockFor]) : ''));
  return (
    <Dialog open={projectId !== null} onOpenChange={(o) => { if (!o) actions.askUnlock(null); }} title="Unlock this window to add it?"
      description={`This window is locked to its project. Unlock it to bring ${name} in; you can lock it again any time.`}>
      <div className="flex justify-end gap-2 p-4 pt-2">
        <Button variant="outline" onClick={() => actions.askUnlock(null)}>Cancel</Button>
        <Button onClick={() => { if (projectId) void actions.unlockAndMove(projectId); }}>Unlock and move</Button>
      </div>
    </Dialog>
  );
}

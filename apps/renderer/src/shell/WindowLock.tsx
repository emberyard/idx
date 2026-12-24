import { Lock } from 'lucide-react';
import { useActions, useIdx } from '../store/context';
import { projectLabel } from '../store/selectors';
import { Button, Dialog, IconButton, Tooltip } from '../ui';

/**
 * ticket 165: the opt-in lock. A locked window holds exactly its one project and never takes another; it is never locked
 * for you. ticket 230: this padlock shows only while the window is locked (click = unlock); locking is in the Window menu.
 */
export function LockToggle() {
  const actions = useActions();
  const locked = useIdx((s) => s.dedicatedProjectId !== null);
  // ticket 230: an unlocked window offers the lock in the Window menu (one place); the padlock is the "this window is locked" state.
  if (!locked) return null;
  const label = 'Unlock window (it can hold other projects again)';
  return (
    <Tooltip label={label}>
      <IconButton label={label} size="sm" variant="quiet" aria-pressed={locked} className="app-no-drag" onClick={() => void actions.setWindowLocked(!locked)}>
        <Lock />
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
        <Button variant="secondary" onClick={() => actions.askUnlock(null)}>Cancel</Button>
        <Button variant="primary" onClick={() => { if (projectId) void actions.unlockAndMove(projectId); }}>Unlock and move</Button>
      </div>
    </Dialog>
  );
}

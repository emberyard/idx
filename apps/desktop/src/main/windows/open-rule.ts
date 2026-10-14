/**
 * IDX-165 THE open rule, pure (WindowManager.openPlace runs the decision; every surface goes through it).
 * A project lives in exactly ONE window, so every alternate MOVES it; nothing is ever opened twice.
 *
 *   default   open elsewhere → focus it there · open nowhere → a tab in the asking window, or a NEW window when the
 *             asking window is locked (or is not a project window)
 *   newWindow (⌘↵ / ⌘-click) open nowhere → new window · open elsewhere or here → moved to a new window
 *             (focused instead when it is already alone in its window)
 *   bringHere (⌥↵ / ⌥-click) open elsewhere → moved into the asking window (a locked window asks to unlock first)
 */
export type OpenMode = 'default' | 'newWindow' | 'bringHere';

export interface OpenFacts {
  mode: OpenMode;
  /** The window that holds the project now. */
  owner: string | undefined;
  /** The asking window, when it is a project window (a view window or no window = undefined). */
  from: string | undefined;
  fromLocked: boolean;
  /** How many projects the owner window holds. */
  ownerSize: number;
}

export type OpenDecision =
  | { do: 'here' }
  | { do: 'focus'; windowId: string }
  | { do: 'new-window' }
  | { do: 'move-to-new-window'; windowId: string }
  | { do: 'bring-here'; windowId: string }
  | { do: 'ask-unlock'; windowId: string };

export function decideOpen(f: OpenFacts): OpenDecision {
  const { mode, owner, from } = f;
  if (owner === undefined) {
    if (mode === 'newWindow') return { do: 'new-window' };
    return from !== undefined && !f.fromLocked ? { do: 'here' } : { do: 'new-window' };
  }
  if (mode === 'newWindow') return f.ownerSize > 1 ? { do: 'move-to-new-window', windowId: owner } : { do: 'focus', windowId: owner };
  if (owner === from) return { do: 'here' };
  if (mode === 'bringHere' && from !== undefined) return f.fromLocked ? { do: 'ask-unlock', windowId: from } : { do: 'bring-here', windowId: owner };
  return { do: 'focus', windowId: owner };
}

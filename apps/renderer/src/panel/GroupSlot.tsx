import { createContext, type ReactNode, useContext, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { PanelTab } from '../host/rpc';

/**
 * A group of panes (Browser, Terminal, Changes, Files) owns its header: the kind, its own tabs, and enlarge and close. The tabs themselves belong
 * to the view (it knows its pages, its shells, its files and how to close them), so a view draws its tab strip through `GroupTabs`, which puts it
 * in the group's header. Outside a group (a test, a popped-out window) the strip stays where the view drew it.
 */
export interface GroupContextValue {
  kind: PanelTab;
  /** The header's tab area; null until it is mounted. */
  slot: HTMLElement | null;
  /** Closes the whole group (its pane leaves; shells and pages keep running). */
  /** `emptied`: its last tab went (nobody pressed the group's ×). */
  closeGroup(emptied?: boolean): void;
  /** ticket 1930: a view of Files kept mounted behind the chosen one: it keeps its state, but nothing on screen may count on it. */
  hidden?: boolean;
  /** ticket 2034: the group's own expand, for a view that draws its button in its toolbar (Changes). */
  expand?: { expanded: boolean; blocked: string | null; toggle(): void };
}
export const GroupContext = createContext<GroupContextValue | null>(null);
export const useGroup = (): GroupContextValue | null => useContext(GroupContext);
/** False only for a view kept mounted behind the one on screen. */
export const useViewShown = (): boolean => !useContext(GroupContext)?.hidden;

/** The view's tab strip, drawn in its group's header when it has one. */
export function GroupTabs({ children }: { children: ReactNode }) {
  const g = useGroup();
  return g?.slot ? createPortal(children, g.slot) : <>{children}</>;
}

/** The last tab of a group was closed: the group closes too (a view with no tabs left is an empty room). `count` is how many tabs it has now. */
export function useCloseGroupWhenEmpty(count: number): void {
  const g = useGroup();
  const was = useRef(count);
  useEffect(() => {
    const before = was.current;
    was.current = count;
    if (before > 0 && count === 0) g?.closeGroup(true);
  }, [count]); // eslint-disable-line react-hooks/exhaustive-deps
}

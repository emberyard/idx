import { selectActiveSessionId } from './selectors';
import type { IdxState } from './store';

/**
 * ticket 53 (decision D3): ⌘W closes whatever has focus, like a browser or VS Code. Nothing is ever deleted: chats keep
 * running, ⌘⇧T reopens what was closed, and a terminal with a command running asks first.
 *
 * Where the focus is (`FocusPane`): the right panel, the terminal drawer, or anywhere else in the window ("main": the
 * chat, composer, sidebar, strip, or nothing focused). Keys pressed in a Browser page come from main as `panel`.
 *
 * One ⌘W = the first step that applies, in this order:
 *  1. a pop-out window: the window closes (its view docks back; a chat's process is not touched);
 *  2. Settings: back to the chat;
 *  3. focus in the panel: its Browser / Terminal tab (the panel goes too when that was its last tab); Files or Diff: the panel;
 *  4. focus in the drawer: the drawer hides (its shell keeps running);
 *  5. the chat in front: its view closes (back to the project's empty composer) and its CLI process stops unless the chat is busy
 *     (session.release, ticket 157); the chat stays in the list and the next message resumes it;
 *  6. the drawer, then the right panel, when open;
 *  7. the project tab (its idle chats' processes stop now, a busy chat's keeps running until idle; ticket 299); in a project's own window, when nothing else is left, the window;
 *  8. a main window on Projects (or New chat with no project): nothing (it never closes and never quits the app).
 */
export type FocusPane = 'panel' | 'drawer' | 'main';

export type CloseStep =
  | { do: 'window' }
  | { do: 'settings' }
  | { do: 'panelTab'; projectId: string; tab: 'browser' | 'terminal' }
  | { do: 'panel'; projectId: string | null }
  | { do: 'drawer'; projectId: string }
  | { do: 'column'; projectId: string; index: number }
  | { do: 'chat'; projectId: string; sessionId: string }
  | { do: 'project'; projectId: string; closeWindow: boolean }
  | { do: 'none' };

type ChainState = Pick<IdxState, 'windowKind' | 'view' | 'rightPanel' | 'drawer' | 'activeProjectId' | 'activeSessionByProject'
  | 'windowProjectIds' | 'dedicatedProjectId'> & Partial<Pick<IdxState, 'columns' | 'columnFit'>>;

export function nextClose(s: ChainState, pane: FocusPane): CloseStep {
  if (s.windowKind === 'view') return { do: 'window' };
  // Settings and the All chats page (ticket 112) are full pages: ⌘W goes back to the chat.
  // ticket 456: the Projects page is where a main window rests: ⌘W does nothing there (it never closes and never quits the app).
  if (s.view === 'projects') return { do: 'none' };
  if (s.view !== 'chat') return { do: 'settings' };
  const p = s.activeProjectId;
  if (pane === 'panel' && s.rightPanel.open) {
    const t = s.rightPanel.tab;
    return p && (t === 'browser' || t === 'terminal') ? { do: 'panelTab', projectId: p, tab: t } : { do: 'panel', projectId: p };
  }
  if (pane === 'drawer' && s.drawer.open && p) return { do: 'drawer', projectId: p };
  if (!p) {
    // A project's own window that holds nothing any more goes; a main window stays at Home.
    if (s.dedicatedProjectId !== null && s.windowProjectIds.length === 0) return { do: 'window' };
    return s.rightPanel.open ? { do: 'panel', projectId: null } : { do: 'none' };
  }
  // ticket 217: with chat columns on screen ⌘W closes the focused column (its CLI stops unless busy, like a closed chat); the last one closes the chat as before.
  const cols = s.columns?.[p];
  if (cols && cols.slots.length > 1 && (s.columnFit ?? 1) >= 2) return { do: 'column', projectId: p, index: cols.focus };
  const sessionId = selectActiveSessionId(s as IdxState);
  if (sessionId) return { do: 'chat', projectId: p, sessionId };
  if (s.drawer.open) return { do: 'drawer', projectId: p };
  if (s.rightPanel.open) return { do: 'panel', projectId: p };
  const left = s.windowProjectIds.filter((id) => id !== p);
  return { do: 'project', projectId: p, closeWindow: s.dedicatedProjectId !== null && left.length === 0 };
}

/**
 * What a panel tab closer did: `closed` a tab (others remain), `last` = it closed the panel's last tab (the panel goes
 * too), `none` = nothing to close (the panel goes), `pending` = it asked first (a confirm finishes the close).
 */
export type PanelCloseResult = 'closed' | 'last' | 'none' | 'pending';
type PanelCloser = () => Promise<PanelCloseResult>;

/** The Browser and Terminal panels own their current tab (and the terminal registry): they register how to close it. */
const closers = new Map<'browser' | 'terminal', PanelCloser[]>();

export function registerPanelCloser(tab: 'browser' | 'terminal', fn: PanelCloser): () => void {
  const list = closers.get(tab) ?? [];
  list.push(fn);
  closers.set(tab, list);
  return () => {
    const l = closers.get(tab) ?? [];
    const at = l.indexOf(fn);
    if (at >= 0) l.splice(at, 1);
  };
}

/** The most recently mounted closer for that tab, or `none` when that panel is not mounted. */
export async function closePanelTab(tab: 'browser' | 'terminal'): Promise<PanelCloseResult> {
  const fn = closers.get(tab)?.at(-1);
  return fn ? fn() : 'none';
}

/** The pane holding `el` (the focused element, else the last one clicked): see `data-close-pane`. */
export function paneOf(el: Element | null): FocusPane {
  const v = el?.closest('[data-close-pane]')?.getAttribute('data-close-pane');
  return v === 'panel' || v === 'drawer' ? v : 'main';
}

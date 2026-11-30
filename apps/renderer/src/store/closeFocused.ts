import type { PanelTab } from '../host/rpc';
import { selectActiveSessionId } from './selectors';
import type { IdxState } from './store';

/**
 * ticket 53 (decision D3), narrowed by ticket 633: ⌘W closes the focused item in the focused AREA only, like a browser or VS Code,
 * and never falls through to another area. Nothing is ever deleted: chats keep running, ⌘⇧T reopens what was closed, and a
 * terminal with a command running asks first.
 *
 * The area (`FocusPane`): the right panel (its Browser / Terminal tabs, or Files / Diff), the terminal drawer, the project tab
 * strip, or "main" (the chat, composer, sidebar, or nothing focused). It is the focused element's `data-close-pane`; when focus
 * is lost (the focused tab was just closed, so focus fell to <body>) the area stays the last one that had focus (`notePane`).
 * Keys pressed in a Browser page come from main as `panel`.
 *
 * One ⌘W, by area:
 *  - a pop-out window: the window closes (its view docks back; a chat's process is not touched);
 *  - the project strip: the project tab in focus (its idle chats' processes stop now, a busy chat's keeps running until idle;
 *    ticket 299); in a project's own window its last tab takes the window, as before;
 *  - Settings / All chats: back to the chat; the Projects page: nothing;
 *  - the panel: its Browser / Terminal / Opened tab (focus moves to the neighbour tab; the panel goes with its last Browser or Terminal tab,
 *    Opened shows its empty state first); Files or Diff: the panel;
 *  - the drawer: the drawer hides (its shell keeps running);
 *  - main: the focused chat column (ticket 217), else the chat in front (its view closes, back to the project's empty composer;
 *    its CLI stops unless busy, ticket 157).
 * When the area has nothing left: `none`, a quiet "Nothing to close" note. It never closes a project, the window, the panel or
 * the drawer from another area (ticket 633: before, an empty area fell through to the chat, then the project tab).
 */
export type FocusPane = 'panel' | 'drawer' | 'strip' | 'main';

export type CloseStep =
  | { do: 'window' }
  | { do: 'settings' }
  | { do: 'panelTab'; projectId: string; tab: PanelCloserTab }
  | { do: 'panel'; projectId: string | null }
  | { do: 'group'; projectId: string; kind: PanelTab }
  | { do: 'drawer'; projectId: string }
  | { do: 'column'; projectId: string; index: number }
  | { do: 'chat'; projectId: string; sessionId: string }
  | { do: 'project'; projectId: string; closeWindow: boolean }
  | { do: 'none' };

type ChainState = Pick<IdxState, 'windowKind' | 'view' | 'rightPanel' | 'drawer' | 'activeProjectId' | 'activeSessionByProject'
  | 'windowProjectIds' | 'dedicatedProjectId'> & Partial<Pick<IdxState, 'columns' | 'columnFit'>>;

/** `stripProjectId`: the project tab that has focus in the strip (else the active one). */
/** `kind`: the panel group in focus (`focusedKind`); without one the panel's last asked tab decides, as before pane groups. */
export function nextClose(s: ChainState, pane: FocusPane, stripProjectId?: string | null, kind?: PanelTab | null): CloseStep {
  if (s.windowKind === 'view') return { do: 'window' };
  // Settings and the All chats page (ticket 112) are full pages: ⌘W goes back to the chat, whatever had focus before.
  if (s.view !== 'chat' && s.view !== 'projects' && s.view !== 'home') return { do: 'settings' };
  if (pane === 'strip') {
    const id = stripProjectId ?? s.activeProjectId;
    if (!id || !s.windowProjectIds.includes(id)) return { do: 'none' };
    const left = s.windowProjectIds.filter((x) => x !== id);
    return { do: 'project', projectId: id, closeWindow: s.dedicatedProjectId !== null && left.length === 0 };
  }
  // ticket 456: the Projects page is where a main window rests: ⌘W does nothing there (it never closes and never quits the app).
  if (s.view === 'projects' || s.view === 'home') return { do: 'none' }; // ticket 727: Home rests a window like Projects
  const p = s.activeProjectId;
  if (pane === 'panel') {
    if (!s.rightPanel.open) return { do: 'none' };
    const t = kind ?? s.rightPanel.tab;
    if (p && (t === 'browser' || t === 'terminal' || t === 'details')) return { do: 'panelTab', projectId: p, tab: t };
    // A group with no tabs of its own (Files, Changes, …) closes; the other groups stay.
    return kind && p ? { do: 'group', projectId: p, kind } : { do: 'panel', projectId: p };
  }
  if (pane === 'drawer') return s.drawer.open && p ? { do: 'drawer', projectId: p } : { do: 'none' };
  if (!p) return { do: 'none' };
  // ticket 217: with chat columns on screen ⌘W closes the focused column (its CLI stops unless busy, like a closed chat); the last one closes the chat as before.
  const cols = s.columns?.[p];
  if (cols && cols.slots.length > 1 && (s.columnFit ?? 1) >= 2) return { do: 'column', projectId: p, index: cols.focus };
  const sessionId = selectActiveSessionId(s as IdxState);
  return sessionId ? { do: 'chat', projectId: p, sessionId } : { do: 'none' };
}

/**
 * What a panel tab closer did: `closed` a tab (others remain), `last` = it closed the panel's last tab (the panel goes
 * too), `none` = nothing to close (the panel goes), `pending` = it asked first (a confirm finishes the close).
 */
export type PanelCloseResult = 'closed' | 'last' | 'none' | 'pending';
type PanelCloser = () => Promise<PanelCloseResult>;

/** The Browser, Terminal and Opened (`details`, ticket 1338) panes own their current tab (and the terminal registry): they register how to close it. */
export type PanelCloserTab = 'browser' | 'terminal' | 'details';
const closers = new Map<PanelCloserTab, PanelCloser[]>();

export function registerPanelCloser(tab: PanelCloserTab, fn: PanelCloser): () => void {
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
export async function closePanelTab(tab: PanelCloserTab): Promise<PanelCloseResult> {
  const fn = closers.get(tab)?.at(-1);
  return fn ? fn() : 'none';
}

/**
 * The panel holds a group per kind of tool (Browser, Terminal, Files, Changes, Opened…), so "the panel" is not enough to know what ⌘W and ⌘T act
 * on: the group holding focus is (`data-pane` on its section). `rightPanel.tab` is only the last pane asked for, and stays put while focus moves
 * between groups.
 */
export function paneKindOf(el: Element | null): PanelTab | null {
  const v = el?.closest('[data-close-pane="panel"] [data-pane]')?.getAttribute('data-pane');
  return v ? (v as PanelTab) : null;
}

/** The pane holding `el` (the focused element, else the last one clicked): see `data-close-pane`. */
export function paneOf(el: Element | null): FocusPane {
  const v = el?.closest('[data-close-pane]')?.getAttribute('data-close-pane');
  return v === 'panel' || v === 'drawer' || v === 'strip' ? v : 'main';
}

/**
 * ticket 633: the area that last had focus. Closing the focused tab drops focus to <body>; the area must not change because of
 * that, or the next ⌘W / ⌘T lands in another area. Updated on every focus and click that lands on an element, and by ⌘W / ⌘T
 * themselves (a Browser page's keys arrive from main with their area).
 */
let lastPane: FocusPane = 'main';
let lastKind: PanelTab | null = null;
/** `kind`: the panel group that had focus (left as it was when not given, so a key's own note keeps the group). */
export function notePane(p: FocusPane, kind?: PanelTab | null): void {
  lastPane = p;
  if (kind !== undefined) lastKind = p === 'panel' ? kind : null;
}

const holds = (active: Element | null): active is Element =>
  !!active && active !== active.ownerDocument.body && active !== active.ownerDocument.documentElement;

/** The area ⌘W / ⌘T act on: the focused element's, else the last area that had focus. */
export function focusedArea(active: Element | null): FocusPane {
  return holds(active) ? paneOf(active) : lastPane;
}

/**
 * The panel group ⌘W / ⌘T act on: the focused element's group, else the last group that had focus (a closed tab, or a closed group, drops
 * focus out of it but the group keeps the key). Null outside the panel.
 */
export function focusedKind(active: Element | null): PanelTab | null {
  if (focusedArea(active) !== 'panel') return null;
  return (holds(active) ? paneKindOf(active) : null) ?? lastKind;
}

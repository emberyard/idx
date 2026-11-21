import { GROUPS, PANES } from '#config';
import { create } from 'zustand';
import { EMPTY_LAYOUT, type PaneLayout, parseLayout } from './paneLayout';

/**
 * The pane layout per CHAT, on this Mac (localStorage, like the Browser's own layout). Owner, 21 Nov: a chat owns its panes; its header
 * buttons light only its own, and switching chats shows that chat's panes (or none). A new chat with nothing open yet uses its project's
 * key until it has an id. A failed read or write only forgets the arrangement; the panes still open.
 */
function read(): Record<string, PaneLayout> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(PANES.storageKey) ?? '{}');
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
    return Object.fromEntries(Object.entries(raw as Record<string, unknown>).map(([k, v]) => [k, parseLayout(v)]));
  } catch {
    return {};
  }
}

function readHidden(): Record<string, true> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(GROUPS.hiddenKey) ?? '{}');
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
    return Object.fromEntries(Object.entries(raw as Record<string, unknown>).filter(([, v]) => v === true)) as Record<string, true>;
  } catch {
    return {};
  }
}

interface PaneStore {
  byChat: Record<string, PaneLayout>;
  /** The pane the person last pressed in (a new pane with no room joins its stack). */
  focused: string | null;
  get(key: string | null): PaneLayout;
  set(key: string, layout: PaneLayout): void;
  setFocused(kind: string | null): void;
  /** ticket 1273: chats whose panes the person put away (⌘J, the last button), so they stay away while another chat is focused. */
  hidden: Record<string, true>;
  setHidden(key: string, on: boolean): void;
  /** ticket 1273: the chat area is a row of two or more chat groups; each group draws its own panes and the window panel steps aside. */
  groupsOn: boolean;
  setGroupsOn(on: boolean): void;
}

export const usePaneStore = create<PaneStore>((set, get) => ({
  byChat: read(),
  focused: null,
  get: (key) => (key ? get().byChat[key] ?? EMPTY_LAYOUT : EMPTY_LAYOUT),
  set: (key, layout) => {
    if (get().byChat[key] === layout) return;
    // Closing the last pane forgets the chat's entry, so the store does not grow with every chat ever opened.
    const byChat = { ...get().byChat };
    if (layout.columns.length === 0) delete byChat[key]; else byChat[key] = layout;
    set({ byChat });
    try { localStorage.setItem(PANES.storageKey, JSON.stringify(byChat)); } catch { /* not remembered */ }
  },
  setFocused: (focused) => set({ focused }),
  hidden: readHidden(),
  setHidden: (key, on) => {
    const h = get().hidden;
    if (!!h[key] === on) return;
    const next = { ...h };
    if (on) next[key] = true; else delete next[key];
    set({ hidden: next });
    try { localStorage.setItem(GROUPS.hiddenKey, JSON.stringify(next)); } catch { /* not remembered */ }
  },
  groupsOn: false,
  setGroupsOn: (groupsOn) => { if (get().groupsOn !== groupsOn) set({ groupsOn }); },
}));

/** ticket 1273: the pane key of one chat group: its chat, or its project for a draft. */
export const groupKey = (chat: string | null, projectId: string | null): string | null => (chat ? `chat:${chat}` : projectId ? `project:${projectId}` : null);

/** The width an undragged workspace wants: each column it can show at `maxWidth` at its ideal (Details narrower), or null with no panes. */
export function idealWorkspaceWidth(layout: PaneLayout, maxWidth: number, colMin: number, colIdeal: number, infoIdeal: number, maxCols: number): number | null {
  if (layout.columns.length === 0) return null;
  const cols = Math.max(1, Math.min(maxCols, Math.floor(maxWidth / colMin), layout.columns.length));
  const shown = layout.columns.slice(0, cols);
  const folded = layout.columns.length > cols;
  return shown.reduce((n, c, i) => n + (c.stacks.length === 1 && c.stacks[0]!.tabs.length === 1 && c.stacks[0]!.tabs[0] === 'info' && !(folded && i === cols - 1) ? infoIdeal : colIdeal), 0);
}

/** Whose panes the workspace shows: the chat in front; a draft (no chat yet) uses its project. */
export function paneKey(s: { activeProjectId: string | null; activeSessionByProject: Record<string, string | null | undefined> }): string | null {
  const pid = s.activeProjectId;
  if (!pid) return null;
  const chat = s.activeSessionByProject[pid];
  return chat ? `chat:${chat}` : `project:${pid}`;
}

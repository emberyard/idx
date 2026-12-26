import { GROUPS, PANES } from '#config';
import { create } from 'zustand';
import { type FilesViewName, FILES_VIEWS, viewInSavedLayout } from './filesViews';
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

/** ticket 1930: the view Files shows, per chat. A layout saved before Files had views says which one it had open. */
function readFilesViews(): Record<string, FilesViewName> {
  const out: Record<string, FilesViewName> = {};
  try {
    const layouts: unknown = JSON.parse(localStorage.getItem(PANES.storageKey) ?? '{}');
    if (typeof layouts === 'object' && layouts !== null) for (const [k, v] of Object.entries(layouts)) { const view = viewInSavedLayout(v); if (view) out[k] = view; }
    const saved: unknown = JSON.parse(localStorage.getItem(PANES.filesViewKey) ?? '{}');
    if (typeof saved === 'object' && saved !== null) for (const [k, v] of Object.entries(saved)) if (FILES_VIEWS.includes(v as FilesViewName)) out[k] = v as FilesViewName;
    // Kept at once: the next save of a layout no longer holds the old pane names.
    if (Object.keys(out).length > 0) localStorage.setItem(PANES.filesViewKey, JSON.stringify(out));
  } catch { /* the panes still open, on the tree */ }
  return out;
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

/** ticket 2018: the panel tab asked for last in each chat, so a switch of chat brings the same side back to the front. */
function readFront(): Record<string, string> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(PANES.frontStore) ?? '{}');
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
    return Object.fromEntries(Object.entries(raw as Record<string, unknown>).filter(([, v]) => typeof v === 'string')) as Record<string, string>;
  } catch {
    return {};
  }
}

/** What the person dragged in one chat: the panes' width, and each divider's weights (see tiling.ts). */
export interface PaneSizes { panel?: number; weights?: Record<string, number> }

function readSizes(): Record<string, PaneSizes> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(PANES.sizesKey) ?? '{}');
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
    const out: Record<string, PaneSizes> = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof v !== 'object' || v === null) continue;
      const { panel, weights } = v as { panel?: unknown; weights?: unknown };
      const w: Record<string, number> = {};
      if (typeof weights === 'object' && weights !== null) for (const [wk, wv] of Object.entries(weights as Record<string, unknown>)) if (typeof wv === 'number' && Number.isFinite(wv) && wv > 0) w[wk] = wv;
      out[k] = { ...(typeof panel === 'number' && Number.isFinite(panel) && panel > 0 ? { panel } : {}), ...(Object.keys(w).length > 0 ? { weights: w } : {}) };
    }
    return out;
  } catch {
    return {};
  }
}

/** ticket 1403: the Details width the person dragged (one for the whole Mac), or null for the default. */
function readDetailsWidth(): number | null {
  try {
    const n = Number(localStorage.getItem(PANES.detailsWidthKey));
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

/** The Details column's width: what was dragged, kept inside its bounds, else the default. */
export const detailsWidthOf = (px: number | null): number => (px === null ? PANES.detailsWidth : Math.round(Math.min(PANES.detailsMax, Math.max(PANES.detailsMin, px))));

/** The Details column's width now (see detailsWidthOf). */
export const useDetailsWidth = (): number => usePaneStore((s) => detailsWidthOf(s.detailsWidth));

interface PaneStore {
  /** ticket 1403: the Details column's dragged width (null = the default), on this Mac. */
  detailsWidth: number | null;
  setDetailsWidth(px: number | null): void;
  /** Sizes the person dragged, per chat (the same key as the layout). */
  sizes: Record<string, PaneSizes>;
  setPanelWidth(key: string, px: number | null): void;
  setWeights(key: string, weights: Record<string, number>): void;
  /** Forget one divider (double-click) or every divider of a chat. */
  resetWeights(key: string, ids?: readonly string[]): void;
  byChat: Record<string, PaneLayout>;
  /** ticket 1930: what Files shows, per chat (the same key as the layout); none = the tree. */
  filesViews: Record<string, FilesViewName>;
  setFilesView(key: string, view: FilesViewName): void;
  /** The pane the person last pressed in (a new pane with no room joins its stack). */
  focused: string | null;
  get(key: string | null): PaneLayout;
  set(key: string, layout: PaneLayout): void;
  setFocused(kind: string | null): void;
  /** ticket 1273: chats whose panes the person put away (⌘J, the last button), so they stay away while another chat is focused. */
  hidden: Record<string, true>;
  setHidden(key: string, on: boolean): void;
  /** ticket 2018: the panel tab asked for last, per chat (the same key as the layout). */
  front: Record<string, string>;
  setFront(key: string, tab: string): void;
  /** ticket 1273: the chat area is a row of two or more chat groups; each group draws its own panes and the window panel steps aside. */
  groupsOn: boolean;
  setGroupsOn(on: boolean): void;
  /** The width (CSS px) the Files tree needs while it is the only thing Files shows; null = not measured, or a file is open. Not remembered. */
  filesWant: number | null;
  setFilesWant(px: number | null): void;
  /** ticket 1899: file viewers on screen now. While there is one, an undragged panel takes the larger share of the room. */
  viewers: number;
  viewer(delta: 1 | -1): void;
}

const saveSizes = (sizes: Record<string, PaneSizes>): void => {
  try { localStorage.setItem(PANES.sizesKey, JSON.stringify(sizes)); } catch { /* not remembered */ }
};

export const usePaneStore = create<PaneStore>((set, get) => ({
  viewers: 0,
  viewer: (delta) => set({ viewers: Math.max(0, get().viewers + delta) }),
  filesWant: null,
  setFilesWant: (px) => { const next = px === null ? null : Math.ceil(px); if (get().filesWant !== next) set({ filesWant: next }); },
  sizes: readSizes(),
  detailsWidth: readDetailsWidth(),
  setDetailsWidth: (px) => {
    const next = px === null ? null : detailsWidthOf(px);
    if (get().detailsWidth === next) return;
    set({ detailsWidth: next });
    try {
      if (next === null) localStorage.removeItem(PANES.detailsWidthKey);
      else localStorage.setItem(PANES.detailsWidthKey, String(next));
    } catch { /* not remembered */ }
  },
  setPanelWidth: (key, px) => {
    const cur = get().sizes[key] ?? {};
    if ((cur.panel ?? null) === px) return;
    const { panel: _drop, ...rest } = cur;
    const next = { ...get().sizes, [key]: px === null ? rest : { ...rest, panel: Math.round(px) } };
    set({ sizes: next });
    saveSizes(next);
  },
  setWeights: (key, weights) => {
    const cur = get().sizes[key] ?? {};
    const next = { ...get().sizes, [key]: { ...cur, weights: { ...cur.weights, ...weights } } };
    set({ sizes: next });
    saveSizes(next);
  },
  resetWeights: (key, ids) => {
    const cur = get().sizes[key];
    if (!cur?.weights) return;
    const weights = ids ? Object.fromEntries(Object.entries(cur.weights).filter(([k]) => !ids.includes(k))) : {};
    const { weights: _w, ...rest } = cur;
    const next = { ...get().sizes, [key]: Object.keys(weights).length > 0 ? { ...rest, weights } : rest };
    set({ sizes: next });
    saveSizes(next);
  },
  // Before `byChat`: it reads the layouts as they were saved.
  filesViews: readFilesViews(),
  setFilesView: (key, view) => {
    if ((get().filesViews[key] ?? 'files') === view) return;
    const next = { ...get().filesViews, [key]: view };
    set({ filesViews: next });
    try { localStorage.setItem(PANES.filesViewKey, JSON.stringify(next)); } catch { /* not remembered */ }
  },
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
  front: readFront(),
  setFront: (key, tab) => {
    if (get().front[key] === tab) return;
    const next = { ...get().front, [key]: tab };
    set({ front: next });
    try { localStorage.setItem(PANES.frontStore, JSON.stringify(next)); } catch { /* not remembered */ }
  },
  groupsOn: false,
  setGroupsOn: (groupsOn) => { if (get().groupsOn !== groupsOn) set({ groupsOn }); },
}));

/** The chat a pane key names; null for a draft's (its panes are kept per project). */
export const chatOfPaneKey = (key: string | null): string | null => (key?.startsWith('chat:') ? key.slice(5) : null);

export const filesViewOf = (key: string | null): FilesViewName => (key ? usePaneStore.getState().filesViews[key] ?? 'files' : 'files');

/** The view Files shows for this pane key. */
export const useFilesView = (key: string | null): FilesViewName => usePaneStore((s) => (key ? s.filesViews[key] ?? 'files' : 'files'));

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

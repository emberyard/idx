import { create } from 'zustand';
import { showInfoTab, useInfoTab } from '../info/infoTab';
import type { RunFilter } from './runs';

/** What the Agents group shows for one chat: the runs opened as tabs, the tab in front ('all' = the list), the list's filter, and Follow. In memory for this window. */
export interface AgentsView { tabs: readonly string[]; active: 'all' | string; filter: RunFilter; follow: boolean }
const EMPTY: AgentsView = Object.freeze({ tabs: Object.freeze([]) as readonly string[], active: 'all', filter: 'all', follow: false });

interface Store {
  byChat: Record<string, AgentsView>;
  get(chat: string | null): AgentsView;
  showAll(chat: string): void;
  open(chat: string, runId: string): void;
  activate(chat: string, tab: 'all' | string): void;
  close(chat: string, runId: string): void;
  setFilter(chat: string, filter: RunFilter): void;
  setFollow(chat: string, on: boolean): void;
}

export const useAgentsMemory = create<Store>((set, get) => {
  const put = (chat: string, patch: Partial<AgentsView>) => set((s) => ({ byChat: { ...s.byChat, [chat]: { ...(s.byChat[chat] ?? EMPTY), ...patch } } }));
  return {
    byChat: {},
    get: (chat) => (chat ? get().byChat[chat] ?? EMPTY : EMPTY),
    showAll: (chat) => put(chat, { active: 'all' }),
    open: (chat, runId) => { const v = get().get(chat); put(chat, { tabs: v.tabs.includes(runId) ? v.tabs : [...v.tabs, runId], active: runId }); },
    activate: (chat, tab) => put(chat, { active: tab }),
    close: (chat, runId) => {
      const v = get().get(chat);
      const tabs = v.tabs.filter((t) => t !== runId);
      put(chat, { tabs, active: v.active === runId ? (tabs[tabs.length - 1] ?? 'all') : v.active });
    },
    setFilter: (chat, filter) => put(chat, { filter }),
    setFollow: (chat, follow) => put(chat, { follow }),
  };
});

export const useAgentsView = (chat: string | null): AgentsView => useAgentsMemory((s) => (chat ? s.byChat[chat] ?? EMPTY : EMPTY));

/**
 * ticket 1600: which row of a chat's Work list shows its detail in place (one at a time). The Agents panel no longer lists the same helpers a
 * second time: every way to "open the Agents" opens the Work tab of Details instead, with that row's detail open when one was asked for.
 */
export const useWorkOpen = create<{ byChat: Record<string, string | null>; set(chat: string, key: string | null): void }>((set) => ({
  byChat: {},
  set: (chat, key) => set((s) => ({ byChat: { ...s.byChat, [chat]: key } })),
}));

/** Open the Work tab of Details for a chat (the one list of who works for it); with `runId`, that row's detail is open in place. */
export function openWork(actions: { openPanel(tab: 'info'): void }, chat: string, runId?: string): void {
  useWorkOpen.getState().set(chat, runId ?? null);
  // Asked for by a click, so a hidden Helpers tab comes back.
  showInfoTab('work');
  useInfoTab.getState().set('work');
  actions.openPanel('info');
}

/** Open the work list ("Open all": the block, Details, the header, the status line, the sidebar). */
export function showAllAgents(actions: { openPanel(tab: 'info'): void }, chat: string): void {
  openWork(actions, chat);
}

/** Open one run: its row in the Work list, with its detail open in place. */
export function showAgentRun(actions: { openPanel(tab: 'info'): void }, chat: string, runId: string): void {
  openWork(actions, chat, runId);
}

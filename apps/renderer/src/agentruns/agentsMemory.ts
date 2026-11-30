import { create } from 'zustand';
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

/** Open the group on the list ("Open all": the block, Details, the header button, the sidebar). */
export function showAllAgents(actions: { openPanel(tab: 'agents'): void }, chat: string): void {
  useAgentsMemory.getState().showAll(chat);
  actions.openPanel('agents');
}

/** Open one run in its own tab of the group. */
export function showAgentRun(actions: { openPanel(tab: 'agents'): void }, chat: string, runId: string): void {
  useAgentsMemory.getState().open(chat, runId);
  actions.openPanel('agents');
}

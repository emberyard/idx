import { CHAT_INFO } from '#config';
import { create } from 'zustand';

/**
 * ticket 1600: the chat column's open tab, remembered per window. One value for the window (every chat in it), kept in the window's own session
 * storage so a reload of that window keeps it and another window is not touched. A missing or unreadable store falls back to memory.
 */
export type InfoTab = 'work' | 'outputs' | 'usage' | 'context' | 'tools';
export const INFO_TABS = ['work', 'outputs', 'usage', 'context', 'tools'] as const satisfies readonly InfoTab[];

const isTab = (v: unknown): v is InfoTab => typeof v === 'string' && (INFO_TABS as readonly string[]).includes(v);

function read(): InfoTab {
  try { const v = sessionStorage.getItem(CHAT_INFO.tabs.memoryKey); if (isTab(v)) return v; } catch { /* no storage */ }
  return INFO_TABS[0];
}

export const useInfoTab = create<{ tab: InfoTab; set(tab: InfoTab): void }>((set) => ({
  tab: read(),
  set: (tab) => {
    try { sessionStorage.setItem(CHAT_INFO.tabs.memoryKey, tab); } catch { /* no storage */ }
    set({ tab });
  },
}));

/** Test hook: forget the window's tab. */
export const resetInfoTab = (): void => { try { sessionStorage.removeItem(CHAT_INFO.tabs.memoryKey); } catch { /* none */ } useInfoTab.setState({ tab: INFO_TABS[0] }); };

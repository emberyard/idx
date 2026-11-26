import { BROWSER_LOAD } from '#config';
import { create } from 'zustand';

/** ticket 659: how a project's Browser was last laid out: site tabs down the side, the panel at full width. */
export interface BrowserLayout { sideTabs?: boolean; full?: boolean; /** The side list's width in CSS px after a drag (none = the token default). */ sideWidth?: number | undefined }

function read(): Record<string, BrowserLayout> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(BROWSER_LOAD.tabs.layoutStorageKey) ?? '{}');
    return typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? raw as Record<string, BrowserLayout> : {};
  } catch {
    return {};
  }
}

/** Per project, per viewer (localStorage: a convenience; a failed read or write only forgets it). */
export const useBrowserLayout = create<{ byProject: Record<string, BrowserLayout>; set(projectId: string, patch: BrowserLayout): void }>((set, get) => ({
  byProject: read(),
  set: (projectId, patch) => {
    const cur = get().byProject[projectId] ?? {};
    if (Object.entries(patch).every(([k, v]) => cur[k as keyof BrowserLayout] === v)) return;
    const byProject = { ...get().byProject, [projectId]: { ...cur, ...patch } };
    set({ byProject });
    try { localStorage.setItem(BROWSER_LOAD.tabs.layoutStorageKey, JSON.stringify(byProject)); } catch { /* not remembered */ }
  },
}));

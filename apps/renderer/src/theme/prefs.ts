import { RENDERER } from '#config';
import { create } from 'zustand';
import type { PermissionMode } from '../host/rpc';

export type ChatWidth = 'normal' | 'wide' | 'full';
export interface Prefs {
  defaultMode: PermissionMode;
  defaultProfileId: string | null;
  chatWidth: ChatWidth;
  /** Last profile used for a new session, per project id. */
  profileByProject: Record<string, string>;
}
export const DEFAULT_PREFS: Prefs = { defaultMode: 'ask', defaultProfileId: null, chatWidth: 'normal', profileByProject: {} };

function load(): Prefs {
  try {
    return { ...DEFAULT_PREFS, ...(JSON.parse(localStorage.getItem(RENDERER.storage.prefs) ?? '{}') as Partial<Prefs>) };
  } catch {
    return DEFAULT_PREFS;
  }
}

export const usePrefs = create<Prefs & { update(p: Partial<Prefs>): void }>((set, get) => ({
  ...load(),
  update(p) {
    const { defaultMode, defaultProfileId, chatWidth, profileByProject } = { ...get(), ...p };
    const next: Prefs = { defaultMode, defaultProfileId, chatWidth, profileByProject };
    localStorage.setItem(RENDERER.storage.prefs, JSON.stringify(next));
    set(next);
  },
}));

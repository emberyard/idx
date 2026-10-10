import { RENDERER } from '#config';
import { create } from 'zustand';
import type { PermissionMode } from '../host/rpc';

export type ChatWidth = 'normal' | 'wide' | 'full';
export interface Prefs { defaultMode: PermissionMode; defaultProfileId: string | null; chatWidth: ChatWidth }
export const DEFAULT_PREFS: Prefs = { defaultMode: 'ask', defaultProfileId: null, chatWidth: 'normal' };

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
    const { defaultMode, defaultProfileId, chatWidth } = { ...get(), ...p };
    const next: Prefs = { defaultMode, defaultProfileId, chatWidth };
    localStorage.setItem(RENDERER.storage.prefs, JSON.stringify(next));
    set(next);
  },
}));

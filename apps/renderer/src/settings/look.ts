import { SETTINGS_LOOK, type LookId, type SettingsLookItem } from '@idx/protocol/config-settings-look';
import { create } from 'zustand';
import type { SettingsSection } from '../store/store';

interface LookState {
  /** Which list row is showing. Null until the dialog applies one. */
  lens: LookId | null;
  /** True only while the settings dialog is mounted. A page rendered on its own ignores the lens. */
  active: boolean;
  set(id: LookId): void;
  setActive(on: boolean): void;
  clear(): void;
}

export const useSettingsLook = create<LookState>((set) => ({
  lens: null,
  active: false,
  set: (id) => set({ lens: id }),
  setActive: (on) => set({ active: on }),
  clear: () => set({ lens: null, active: false }),
}));

const byId = new Map<LookId, SettingsLookItem>(SETTINGS_LOOK.items.map((item) => [item.id, item]));

export const lookById = (id: LookId): SettingsLookItem => byId.get(id) ?? byId.get('chats')!;

export const visibleLooks = (dev: boolean): readonly SettingsLookItem[] =>
  SETTINGS_LOOK.items.filter((item) => dev || !('devOnly' in item && item.devOnly));

const DEFAULTS: Partial<Record<SettingsSection, LookId>> = {
  capabilities: 'capabilities',
  general: 'chats', notifications: 'notifications', appearance: 'appearance', shortcuts: 'appearance',
  profiles: 'agents', connections: 'toolbox', phone: 'phone', rules: 'memory', permissions: 'privacy',
  data: 'privacy', labs: 'labs', diagnostics: 'updates', about: 'updates',
};

/** The list row a stored page opens on when nothing else was chosen. */
export function defaultLook(section: SettingsSection): LookId {
  return DEFAULTS[section] ?? 'chats';
}

/** True when this list row is allowed to stay while `section` is the stored page. */
export function lookFits(id: LookId | null, section: SettingsSection): boolean {
  if (!id) return false;
  const spec = lookById(id);
  return spec.section === section || (spec.also?.includes(section) ?? false);
}

/** The list row a search result should open. A section name wins when the same stored page is split. */
export function lookForHome(entry: SettingsSection, sectionName?: string): LookId {
  if (sectionName === 'Spend alerts' || sectionName === 'Usage limits') return 'limits';
  if (sectionName === 'Dictation') return 'voice';
  return defaultLook(entry);
}

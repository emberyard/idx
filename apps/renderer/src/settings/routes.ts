import type { ProjectsTab, SettingsSection } from '../store/store';

/**
 * ticket 1165 (wave 4): every old Settings id, and the places that left Settings, resolve to ONE target here. `actions.openSettings(...)` calls
 * `resolveSettingsTarget`, so every call site, palette command, guide link and stored id lands on the right entry.
 *
 * `reveal` scrolls a section (`section`) or a row (`key`, the `data-setting-key`) into view, ringed, once the page is shown.
 */
export type SettingsAlias = 'capabilities' | 'chats' | 'instructions' | 'context' | 'usage' | 'time' | 'archive' | 'notices';
export type SettingsTarget = SettingsSection | SettingsAlias;
export interface Reveal { section?: string; key?: string }

export type SettingsRoute =
  | { view: 'settings'; section: SettingsSection; sub?: 'notices'; reveal?: Reveal }
  | { view: 'activity'; region?: 'time' }
  | { view: 'chats'; filter: 'outside' }
  | { view: 'projects'; tab: ProjectsTab; query?: string };

/** The ids that are real entries or pages of Settings. */
const SAME: readonly SettingsSection[] = ['general', 'notifications', 'appearance', 'shortcuts', 'profiles', 'connections', 'phone', 'rules', 'permissions', 'data', 'mac', 'labs', 'diagnostics', 'about'];

export const SETTINGS_ROUTES: Readonly<Record<SettingsTarget, SettingsRoute>> = {
  general: { view: 'settings', section: 'general' },
  notifications: { view: 'settings', section: 'notifications' },
  appearance: { view: 'settings', section: 'appearance' },
  shortcuts: { view: 'settings', section: 'shortcuts' },
  profiles: { view: 'settings', section: 'profiles' },
  connections: { view: 'settings', section: 'connections' },
  phone: { view: 'settings', section: 'phone' },
  rules: { view: 'settings', section: 'rules' },
  permissions: { view: 'settings', section: 'permissions' },
  data: { view: 'settings', section: 'data' },
  mac: { view: 'settings', section: 'mac' },
  // Ticket 1680: the Labs page is gone; its switches sit in a Beta fold on the page each belongs to. The id opens Chats at the first Beta fold.
  labs: { view: 'settings', section: 'general', reveal: { section: 'Beta features' } },
  diagnostics: { view: 'settings', section: 'diagnostics' },
  about: { view: 'settings', section: 'about' },
  // Old ids that became aliases. ticket 1680: the "What it can do" page is gone; its id opens Agents, where the agent switches live.
  capabilities: { view: 'settings', section: 'profiles' },
  chats: { view: 'settings', section: 'general', reveal: { key: 'smartTitles' } },
  instructions: { view: 'settings', section: 'rules', reveal: { section: 'Shared instructions' } },
  context: { view: 'settings', section: 'rules', reveal: { section: 'Notes for agents' } },
  notices: { view: 'settings', section: 'about', sub: 'notices' },
  // Places: they leave Settings.
  usage: { view: 'activity' },
  time: { view: 'activity', region: 'time' },
  archive: { view: 'projects', tab: 'archived' },
};

/** An id of any age (a typed alias, a stored string) to its target. An unknown id lands on General. */
export function resolveSettingsTarget(id: string | undefined | null): SettingsRoute {
  if (id && Object.hasOwn(SETTINGS_ROUTES, id)) return SETTINGS_ROUTES[id as SettingsTarget];
  return SETTINGS_ROUTES.general;
}

/** The Settings entry an id lands in, or null when it leaves Settings (Activity, Projects). */
export function settingsSectionOf(id: string): SettingsSection | null {
  const r = resolveSettingsTarget(id);
  return r.view === 'settings' ? r.section : null;
}

/** A stored or legacy Projects tab id read as one of today's three. */
export function normalizeProjectsTab(tab: string | undefined | null): ProjectsTab {
  return tab === 'archived' ? tab : 'projects';
}

/** The ids that exist as Settings pages, for tests. */
export const SETTINGS_PAGE_IDS: readonly SettingsSection[] = SAME;

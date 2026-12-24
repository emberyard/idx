import { SETTINGS_PAGES } from '@idx/protocol/config-settings-look';
import { describe, expect, it } from 'vitest';
import { ABOUT, DATA_REMOVAL, GUIDE, LABS } from '#config';
import { createFakeHost } from '../test/fakeHost';
import { createActions } from '../store/actions';
import { createIdxStore } from '../store/store';
import { normalizeProjectsTab, resolveSettingsTarget, SETTINGS_PAGE_IDS, SETTINGS_ROUTES, type SettingsTarget } from './routes';

/**
 * IDX-1165 (wave 4, section 6): every old Settings id, palette command and deep link lands where the spec says. `SETTINGS_ROUTES` is the one table;
 * `actions.openSettings` reads it, so a call site that compiled before still lands on the right entry.
 */
const EXPECTED: Record<SettingsTarget, unknown> = {
  capabilities: { view: 'settings', section: 'profiles' },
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
  labs: { view: 'settings', section: 'general', reveal: { section: 'Beta features' } }, // IDX-1680: the Labs page is gone
  diagnostics: { view: 'settings', section: 'diagnostics' },
  about: { view: 'settings', section: 'about' },
  mac: { view: 'settings', section: 'mac' },
  chats: { view: 'settings', section: 'general', reveal: { key: 'smartTitles' } },
  instructions: { view: 'settings', section: 'rules', reveal: { section: 'Shared instructions' } },
  context: { view: 'settings', section: 'rules', reveal: { section: 'Notes for agents' } },
  notices: { view: 'settings', section: 'about', sub: 'notices' },
  usage: { view: 'activity' },
  time: { view: 'activity', region: 'time' },
  archive: { view: 'projects', tab: 'archived' },
};

describe('IDX-1165: SETTINGS_ROUTES', () => {
  it('every old id lands where section 6 says (21 ids)', () => {
    expect(Object.keys(SETTINGS_ROUTES).sort()).toEqual(Object.keys(EXPECTED).sort());
    for (const [id, route] of Object.entries(EXPECTED)) expect(resolveSettingsTarget(id), id).toEqual(route);
  });
  it('the stored pages are the ones the Settings list names (IDX-1441); an unknown id lands on General', () => {
    expect([...SETTINGS_PAGE_IDS].sort()).toEqual(Object.keys(SETTINGS_PAGES).sort());
    expect(resolveSettingsTarget('nope')).toEqual({ view: 'settings', section: 'general' });
    expect(resolveSettingsTarget(undefined)).toEqual({ view: 'settings', section: 'general' });
  });
  it('a stored Projects tab of an older build reads as one of today\'s three', () => {
    expect(['projects', 'noProject', 'found', 'past', 'archived', undefined].map(normalizeProjectsTab)).toEqual(['projects', 'projects', 'projects', 'past', 'archived', 'projects']);
  });
  it('every literal openSettings(\'id\') in the renderer is a key of the table (the CI grep, as a test)', () => {
    const sources = import.meta.glob(['../**/*.ts', '../**/*.tsx', '!../**/*.test.ts', '!../**/*.test.tsx'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    const seen = new Set<string>();
    let sites = 0;
    for (const src of Object.values(sources)) for (const m of src.matchAll(/openSettings\('([a-z]+)'/g)) { sites += 1; seen.add(m[1]!); }
    expect(sites).toBeGreaterThan(20);
    for (const id of seen) expect(Object.hasOwn(SETTINGS_ROUTES, id), id).toBe(true);
  });
  it('the guide, the Labs links and the menu commands name ids the table resolves', () => {
    for (const t of GUIDE.topics) expect(Object.hasOwn(SETTINGS_ROUTES, t.settings), t.settings).toBe(true);
    for (const l of LABS.links) expect(Object.hasOwn(SETTINGS_ROUTES, l.section), l.section).toBe(true);
    expect(ABOUT.menuCommand).toBeTruthy();
    expect(DATA_REMOVAL.menuCommand).toBeTruthy();
  });
});

describe('IDX-1165: opening each id through the store', () => {
  const setup = (view: 'chat' | 'home' | 'projects' | 'activity' = 'home') => {
    const store = createIdxStore('w1', { view, boot: { status: 'ready', error: null } });
    return { store, actions: createActions(createFakeHost(), store) };
  };
  it('every id lands on its target: Settings entries stay in Settings, usage and time open Activity, archive opens Projects \u25B8 Archived (21 ids)', () => {
    for (const [id, route] of Object.entries(SETTINGS_ROUTES)) {
      const { store, actions } = setup();
      actions.openSettings(id as SettingsTarget);
      const s = store.getState();
      if (route.view === 'settings') expect(s, id).toMatchObject({ view: 'settings', settingsSection: route.section, settingsSub: route.sub ?? null });
      else if (route.view === 'activity') expect(s, id).toMatchObject({ view: 'activity', activityRegion: route.region ?? null });
      else if (route.view === 'projects') expect(s, id).toMatchObject({ view: 'archive', projectsTab: route.tab });
    }
  });
  it('Esc, \u2318W and Back leave Settings for the view it was opened from, once, however many entries were visited', () => {
    for (const from of ['home', 'projects', 'activity', 'chat'] as const) {
      const { store, actions } = setup(from);
      actions.openSettings('data');
      actions.openSettings('about');
      actions.openSettings('notices');
      expect(store.getState().settingsReturn).toBe(from);
      actions.closeSettings();
      expect(store.getState()).toMatchObject({ view: from, settingsReturn: null });
    }
  });
  it('focusing the composer under the Settings dialog leaves Settings open', () => {
    const { store, actions } = setup('home');
    actions.openSettings('rules');
    actions.focusComposer();
    expect(store.getState()).toMatchObject({ view: 'settings', settingsSection: 'rules' });
    actions.closeSettings();
    actions.focusComposer();
    expect(store.getState().view).toBe('chat');
  });
  it('openArchive carries its query; openActivity(\'time\') asks for the Time region; a stored old section resolves through the table', () => {
    const { store, actions } = setup();
    actions.openArchive({ query: 'sandbox' });
    expect(store.getState()).toMatchObject({ view: 'archive', projectsTab: 'archived', archiveQuery: 'sandbox' });
    actions.openActivity('time');
    expect(store.getState()).toMatchObject({ view: 'activity', activityRegion: 'time' });
    actions.openSettings('instructions');
    expect(store.getState()).toMatchObject({ view: 'settings', settingsSection: 'rules' });
  });
});

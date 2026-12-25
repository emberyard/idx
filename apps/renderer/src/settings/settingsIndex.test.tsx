import { act, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeProject } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import type { SettingsSection } from '../store/store';
import { usePrefs } from '../theme/prefs';
import { useTheme } from '../theme/theme';
import { SETTING_HOMES } from '#config';
import { searchSettings, settingEntries } from './settingsIndex';
import { SettingsNav } from './SettingsNav';
import { useSettingsSearch } from './searchStore';
import { SettingsView } from './SettingsView';
import { useSettingReveal } from './reveal';

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });

/** Every page renders inside the frame; the rows that already carry a home key must belong to that page's entry. */
const PAGES: SettingsSection[] = ['general', 'notifications', 'appearance', 'shortcuts', 'profiles', 'connections', 'phone', 'rules', 'permissions', 'data', 'labs', 'diagnostics', 'about'];

async function keysOf(page: SettingsSection) {
  const client = createFakeHost({ 'mcp.status': () => ({ sessionId: null, servers: [] }) });
  const r = renderWithIdx(<SettingsView />, { client, state: { view: 'settings', settingsSection: page, projects: { p1: makeProject({ id: 'p1', name: 'demo' }) } } });
  await settle();
  for (const t of document.querySelectorAll<HTMLButtonElement>('[data-advanced-toggle][aria-expanded=false]')) await act(async () => { t.click(); });
  await settle();
  const keys = [...document.querySelectorAll<HTMLElement>('[data-setting-key]')].map((x) => x.dataset.settingKey!);
  r.unmount();
  return keys;
}

describe('ticket 935 / IDX-1165: the settings index is built from the homes', () => {
  it('every home of kind setting has an index entry, and a row with a key sits on its own entry', async () => {
    const entries = settingEntries();
    for (const [key, home] of Object.entries(SETTING_HOMES)) {
      if (home.kind !== 'setting') continue;
      expect(entries.some((e) => e.key === key && e.page === home.entry), key).toBe(true);
    }
    for (const page of PAGES) {
      for (const key of await keysOf(page)) {
        const home = SETTING_HOMES[key];
        expect({ page, key, entry: home?.kind === 'setting' ? home.entry : null }).toEqual({ page, key, entry: page });
      }
    }
  }, 60_000);
  it('ids are unique and every page of Settings has an entry', () => {
    const ids = settingEntries().map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const p of PAGES) expect(settingEntries().some((e) => e.isPage && e.page === p)).toBe(true);
  });
  it('places that left Settings are results that open them', () => {
    const top = (q: string) => searchSettings(settingEntries(), q, 3).map((r) => r.entry);
    expect(top('usage')[0]!.place?.route).toMatchObject({ view: 'activity' });
    expect(top('archive')[0]!.place?.route).toMatchObject({ view: 'chats', filter: 'archived' }); // ticket 1946: archived chats live in All chats
    expect(top('scheduled')[0]!.place?.route).toMatchObject({ view: 'activity' });
  });
});

describe('ticket 935: searching settings', () => {
  const top = (q: string) => searchSettings(settingEntries(), q, 5).map((r) => r.entry.title);
  it('finds a setting by its name and by plainer words', () => {
    expect(top('display size')[0]).toBe('Display size');
    expect(top('zoom')[0]).toBe('Display size');
    expect(top('font size')).toContain('Display size');
    expect(top('dark mode')[0]).toBe('Colour scheme');
    expect(top('theme')[0]).toBe('Colour scheme');
    expect(top('sound')[0]).toBe('Play a sound with notifications');
    expect(top('sleep')[0]).toBe('Keep the Mac awake while chats work');
    expect(top('appearance')[0]).toBe('Appearance');
    expect(top('qqqq')).toEqual([]);
  });
});

describe('ticket 935: the search box in Settings', () => {
  beforeEach(() => { useSettingsSearch.getState().clear(); });
  const ui = <><SettingsNav /><SettingsView /></>;
  it('lists matches with where they live and their value; Enter opens the page and rings the row, Esc clears', async () => {
    usePrefs.getState().update({ displaySize: 'large' });
    const { user, store } = renderWithIdx(ui, { state: { view: 'settings', settingsSection: 'general' } });
    const box = screen.getByRole('combobox', { name: 'Search settings' });
    await user.type(box, 'display size');
    const results = screen.getByTestId('settings-search-results');
    const first = within(results).getAllByRole('option')[0]!;
    expect(first).toHaveTextContent('Display size');
    expect(first).toHaveTextContent('Large');
    expect(first).toHaveTextContent('Appearance');
    expect(first).toHaveTextContent('Size');
    // IDX-1183 r2: the results fill the main pane; the rail keeps listing the pages
    expect(screen.getByRole('button', { name: 'Phone' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'General' })).toBeNull();
    await user.keyboard('{Enter}');
    expect(store.getState().settingsSection).toBe('appearance');
    await waitFor(() => expect(document.querySelector('[data-setting-reveal]')).not.toBeNull());
    expect(document.querySelector('[data-setting-reveal]')).toHaveAttribute('data-setting-key', 'displaySize');
    await user.click(box);
    await user.keyboard('{Escape}');
    expect(box).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Phone' })).toBeInTheDocument();
    usePrefs.getState().update({ displaySize: 'auto' });
  });
  it('a row folded under Advanced opens its fold and is ringed', async () => {
    const { user, store } = renderWithIdx(ui, { state: { view: 'settings', settingsSection: 'appearance' } });
    await user.type(screen.getByRole('combobox', { name: 'Search settings' }), 'terminal history');
    await user.keyboard('{Enter}');
    expect(store.getState().settingsSection).toBe('general');
    await waitFor(() => expect(document.querySelector('[data-setting-reveal]')).toHaveAttribute('data-setting-label', 'Terminal history'));
    expect(document.querySelector('[data-setting-reveal]')).toHaveAttribute('data-setting-reveal', 'row');
    expect(document.querySelector('[data-advanced-toggle="general"]')).toHaveAttribute('aria-expanded', 'true');
    expect(useSettingReveal.getState().target).toBeNull();
  });
  it('says so when nothing matches', async () => {
    const { user } = renderWithIdx(ui, { state: { view: 'settings' } });
    await user.type(screen.getByRole('combobox', { name: 'Search settings' }), 'qqqq');
    expect(screen.getByTestId('settings-search-empty')).toHaveTextContent('No setting matches “qqqq”');
  });
  it('shows the colour scheme in use', async () => {
    useTheme.getState().setPreference('dark');
    const { user } = renderWithIdx(ui, { state: { view: 'settings' } });
    await user.type(screen.getByRole('combobox', { name: 'Search settings' }), 'theme');
    expect(within(screen.getByTestId('settings-search-results')).getAllByRole('option')[0]).toHaveTextContent('Dark');
    useTheme.getState().setPreference('system');
  });
});

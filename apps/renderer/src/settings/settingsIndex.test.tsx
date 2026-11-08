import { act, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeProject } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import type { SettingsSection } from '../store/store';
import { usePrefs } from '../theme/prefs';
import { useTheme } from '../theme/theme';
import { searchSettings, settingEntries } from './settingsIndex';
import { SettingsNav } from './SettingsNav';
import { SettingsView } from './SettingsView';
import { useSettingReveal } from './reveal';

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });

/** The pages whose rows are settings (Shortcuts lists keys, which ⌘K already offers as commands; Diagnostics is read-outs). */
const PAGES: SettingsSection[] = ['general', 'chats', 'appearance', 'profiles', 'connections', 'phone', 'rules', 'context', 'permissions', 'data', 'about'];
/** Rows that only show a fact or a link, not a choice. */
const NOT_SETTINGS: Partial<Record<SettingsSection, string[]>> = {
  connections: ['Not connected.'],
  data: ['Messages'],
  about: ['IDX', 'Background service', 'Website', 'Terms of use', 'Privacy', 'Licence', 'Third-party notices', 'Chromium and Node.js'],
};

async function rowsOf(page: SettingsSection) {
  const client = createFakeHost({ 'mcp.status': () => ({ sessionId: null, servers: [] }) });
  const r = renderWithIdx(<SettingsView />, { client, state: { view: 'settings', settingsSection: page, projects: { p1: makeProject({ id: 'p1', name: 'demo' }) } } });
  await settle();
  for (const t of document.querySelectorAll<HTMLButtonElement>('[data-advanced-toggle][aria-expanded=false]')) await act(async () => { t.click(); });
  await settle();
  const labels = [...document.querySelectorAll<HTMLElement>('[data-setting-label]')].map((x) => x.dataset.settingLabel!);
  const headings = [...document.querySelectorAll('section > h2')].map((h) => h.textContent ?? '');
  r.unmount();
  return { labels, headings };
}

describe('ticket 935: the settings index matches the pages', () => {
  it('every row on a settings page is in the index, and every indexed row is on its page', async () => {
    const entries = settingEntries().filter((e) => !e.isPage);
    for (const page of PAGES) {
      const { labels, headings } = await rowsOf(page);
      const indexed = entries.filter((e) => e.page === page);
      const missing = labels.filter((l) => !(NOT_SETTINGS[page] ?? []).includes(l) && !indexed.some((e) => (e.row ?? e.title) === l));
      expect({ page, missing }).toEqual({ page, missing: [] });
      const gone = indexed.filter((e) => !e.sometimes && !(e.block ? headings.includes(e.block) : labels.includes(e.row ?? e.title)));
      expect({ page, gone: gone.map((e) => e.title) }).toEqual({ page, gone: [] });
    }
  }, 30_000);
  it('ids are unique and every page of Settings has an entry', () => {
    const ids = settingEntries().map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const p of [...PAGES, 'shortcuts', 'labs', 'diagnostics', 'usage', 'instructions'] as const) expect(settingEntries().some((e) => e.isPage && e.page === p)).toBe(true);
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
    // the sections give way to the results while the box has text
    expect(screen.queryByRole('button', { name: 'Phone' })).toBeNull();
    await user.keyboard('{Enter}');
    expect(store.getState().settingsSection).toBe('appearance');
    await waitFor(() => expect(document.querySelector('[data-setting-reveal]')).not.toBeNull());
    expect(document.querySelector('[data-setting-reveal=block] > h2')).toHaveTextContent('Display size');
    await user.click(box);
    await user.keyboard('{Escape}');
    expect(box).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Phone' })).toBeInTheDocument();
    usePrefs.getState().update({ displaySize: 'auto' });
  });
  it('a row folded under Advanced opens its fold and is ringed', async () => {
    const { user, store } = renderWithIdx(ui, { state: { view: 'settings', settingsSection: 'appearance' } });
    await user.type(screen.getByRole('combobox', { name: 'Search settings' }), 'scrollback');
    await user.keyboard('{Enter}');
    expect(store.getState().settingsSection).toBe('general');
    await waitFor(() => expect(document.querySelector('[data-setting-reveal]')).toHaveAttribute('data-setting-label', 'Terminal scrollback'));
    expect(document.querySelector('[data-setting-reveal]')).toHaveAttribute('data-setting-reveal', 'row');
    expect(document.querySelector('[data-advanced-toggle="general"]')).toHaveAttribute('aria-expanded', 'true');
    expect(useSettingReveal.getState().target).toBeNull();
  });
  it('says so when nothing matches', async () => {
    const { user } = renderWithIdx(ui, { state: { view: 'settings' } });
    await user.type(screen.getByRole('combobox', { name: 'Search settings' }), 'qqqq');
    expect(screen.getByTestId('settings-search-empty')).toHaveTextContent('No setting matches “qqqq”.');
  });
  it('shows the colour scheme in use', async () => {
    useTheme.getState().setPreference('dark');
    const { user } = renderWithIdx(ui, { state: { view: 'settings' } });
    await user.type(screen.getByRole('combobox', { name: 'Search settings' }), 'theme');
    expect(within(screen.getByTestId('settings-search-results')).getAllByRole('option')[0]).toHaveTextContent('Dark');
    useTheme.getState().setPreference('system');
  });
});

import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { DICTATION } from '@idx/protocol/config-voice';
import { createFakeHost } from '../test/fakeHost';
import { getPreloadMock } from '../test/preloadMock';
import { renderWithIdx } from '../test/render';
import { DEFAULT_PREFS, usePrefs } from '../theme/prefs';
import { SettingsShell } from './SettingsView';
import { useSettingsLook } from './look';

const ui = <SettingsShell />;

afterEach(() => {
  act(() => useSettingsLook.getState().clear());
  getPreloadMock().productName = 'IDX';
  usePrefs.getState().update({ ...DEFAULT_PREFS });
});

describe('Settings list', () => {
  it('orders the sections a person directing agents uses', () => {
    renderWithIdx(ui, { state: { view: 'settings' } });
    const nav = screen.getByRole('navigation', { name: 'Settings' });
    expect(within(nav).getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Agents and accounts', 'Safety', 'Chats', 'Notifications', 'Appearance', 'This Mac', 'Tools and memory', 'Phone', 'Data and about',
    ]);
    expect(nav.textContent ?? '').not.toMatch(/\b(MCP|CLI|bypass)\b/);
  });

  it('search by plain words opens Notifications and rings the spend row (IDX-1680: Limits is part of Notifications)', async () => {
    const client = createFakeHost({ 'settings.get': () => ({ sandboxCleanupDays: 0 }), 'settings.set': (p: unknown) => p } as never);
    const { user, store } = renderWithIdx(ui, { client, state: { view: 'settings' } });
    await user.type(screen.getByRole('combobox', { name: 'Search settings' }), 'daily limit');
    await user.keyboard('{Enter}');
    expect(store.getState().settingsSection).toBe('notifications');
    expect(screen.getByRole('heading', { name: 'Notifications' })).toBeInTheDocument();
    await waitFor(() => expect(document.querySelector('[data-setting-reveal]')).toHaveAttribute('data-setting-key', 'spendAlerts.dayUsd'));
  });

  it('a changed row shows Reset to default', async () => {
    usePrefs.getState().update({ chatColumns: false });
    const { user } = renderWithIdx(ui, { state: { view: 'settings', settingsSection: 'appearance' } });
    for (const t of document.querySelectorAll('[data-advanced-toggle][aria-expanded=false]')) await user.click(t); // IDX-1680: Chat columns sits in the closed Advanced fold
    const row = document.querySelector('[data-setting-key="chatColumns"]') as HTMLElement;
    const reset = within(row).getByRole('button', { name: 'Reset to default: Chat columns' });
    expect(reset).toHaveTextContent('Reset to default');
    expect(reset.className).not.toContain('opacity-0');
  });

  it('a destructive row is marked', () => {
    renderWithIdx(ui, { state: { view: 'settings', settingsSection: 'data' } });
    expect(document.querySelector('[data-setting-key="action:removeAllData"]')?.querySelector('[data-danger-mark]')).toHaveTextContent('Dangerous');
  });

  it('money and undo kinds are marked; a kind that only reaches outside is not', async () => {
    const { user } = renderWithIdx(ui, { state: { view: 'settings', settingsSection: 'permissions' } });
    await user.click(document.querySelector('[data-list-toggle="held"]')!); // IDX-1680: the kinds are the list of "What still asks me"
    expect(document.querySelector('[data-held-category="spend"]')?.querySelector('[data-danger-mark]')).toHaveTextContent('Dangerous');
    expect(document.querySelector('[data-held-category="force-push"]')?.querySelector('[data-danger-mark]')).toHaveTextContent('Dangerous');
    expect(document.querySelector('[data-held-category="write-outside"]')?.querySelector('[data-danger-mark]')).toBeNull();
  });

  it('IDX-1680: dictation is a section of Chats, with the rest of Chats beside it', async () => {
    const client = createFakeHost({ 'voice.config': () => ({ enabled: true, engine: 'auto', keyHint: null, modelPath: null, status: { ready: false, engine: null, reason: 'noEngine', maxSeconds: 300, maxBytes: 1, chunkBytes: 1 }, local: { binary: null, model: null } }) as never });
    const { user } = renderWithIdx(ui, { client, state: { view: 'settings' } });
    await user.click(screen.getByRole('button', { name: 'Chats' }));
    expect(screen.getByRole('heading', { name: 'Chats', level: 1 })).toBeInTheDocument();
    for (const t of document.querySelectorAll('[data-advanced-toggle][aria-expanded=false]')) await user.click(t); // IDX-1680: Dictation and Terminals sit in the Advanced fold
    expect(await screen.findByRole('heading', { name: DICTATION.copy.settings.title })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Terminals' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Voice' })).toBeNull();
  });

  it('IDX-1680: every settings home opens a section of the list (or Diagnostics), through the same table search and links use', async () => {
    const { SETTING_HOMES } = await import('@idx/protocol/config-settings-homes');
    const { lookForHome, lookById, visibleLooks } = await import('./look');
    const ids = new Set(visibleLooks().map((l) => l.id as string).concat(['diagnostics']));
    const lost: string[] = [];
    for (const [key, home] of Object.entries(SETTING_HOMES)) {
      if (home.kind !== 'setting') continue;
      const look = lookForHome(home.entry as never, home.section);
      const spec = lookById(look);
      const drawn = spec.section === home.entry || (spec.also as readonly string[] | undefined)?.includes(home.entry);
      if (!ids.has(look) || !drawn) lost.push(`${key} -> ${home.entry} -> ${look}`);
    }
    expect(lost).toEqual([]);
  });
});

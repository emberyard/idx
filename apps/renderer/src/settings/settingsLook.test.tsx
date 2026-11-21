import { appIdentity } from '#config';
import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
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
  it('orders the sections and hides Toolbox on the ordinary flavour', () => {
    renderWithIdx(ui, { state: { view: 'settings' } });
    const nav = screen.getByRole('navigation', { name: 'Settings' });
    expect(within(nav).getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Agents and accounts', 'Limits', 'Chats', 'Memory and instructions', 'Phone', 'Voice', 'Notifications', 'Appearance', 'Data and privacy', 'Labs', 'About and updates',
    ]);
    expect(nav.textContent ?? '').not.toMatch(/\b(MCP|CLI|bypass)\b/);
    expect(screen.queryByTestId('settings-nav-toolbox')).toBeNull();
  });

  it('shows Toolbox on the dev flavour', () => {
    getPreloadMock().productName = appIdentity('dev').productName;
    renderWithIdx(ui, { state: { view: 'settings' } });
    expect(screen.getByTestId('settings-nav-toolbox')).toHaveTextContent('Toolbox');
  });

  it('search by plain words opens Limits and rings the row', async () => {
    const client = createFakeHost({ 'settings.get': () => ({ sandboxCleanupDays: 0 }), 'settings.set': (p: unknown) => p } as never);
    const { user, store } = renderWithIdx(ui, { client, state: { view: 'settings' } });
    await user.type(screen.getByRole('combobox', { name: 'Search settings' }), 'daily limit');
    await user.keyboard('{Enter}');
    expect(store.getState().settingsSection).toBe('notifications');
    expect(screen.getByRole('heading', { name: 'Limits' })).toBeInTheDocument();
    await waitFor(() => expect(document.querySelector('[data-setting-reveal]')).toHaveAttribute('data-setting-key', 'spendAlerts.dayUsd'));
    expect(screen.queryByRole('switch', { name: 'Play a sound with notifications' })).toBeNull();
  });

  it('a changed row shows Reset to default', () => {
    usePrefs.getState().update({ chatColumns: false });
    renderWithIdx(ui, { state: { view: 'settings', settingsSection: 'appearance' } });
    const row = document.querySelector('[data-setting-key="chatColumns"]') as HTMLElement;
    const reset = within(row).getByRole('button', { name: 'Reset to default: Chat columns' });
    expect(reset).toHaveTextContent('Reset to default');
    expect(reset.className).not.toContain('opacity-0');
  });

  it('a destructive row is marked', () => {
    renderWithIdx(ui, { state: { view: 'settings', settingsSection: 'data' } });
    expect(document.querySelector('[data-setting-key="action:removeAllData"]')?.querySelector('[data-danger-mark]')).toHaveTextContent('Dangerous');
  });

  it('money and undo kinds are marked; a kind that only reaches outside is not', () => {
    renderWithIdx(ui, { state: { view: 'settings', settingsSection: 'permissions' } });
    expect(document.querySelector('[data-held-category="spend"]')?.querySelector('[data-danger-mark]')).toHaveTextContent('Dangerous');
    expect(document.querySelector('[data-held-category="force-push"]')?.querySelector('[data-danger-mark]')).toHaveTextContent('Dangerous');
    expect(document.querySelector('[data-held-category="write-outside"]')?.querySelector('[data-danger-mark]')).toBeNull();
  });

  it('Voice keeps dictation and leaves the rest of Chats off the page', async () => {
    const { user } = renderWithIdx(ui, { state: { view: 'settings' } });
    await user.click(screen.getByRole('button', { name: 'Voice' }));
    expect(screen.getByRole('heading', { name: 'Voice' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'New chats' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Links and files' })).toBeNull();
  });
});

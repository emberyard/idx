import { getPreloadMock as pm } from '../test/preloadMock';
import { act, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { UpdateStatus } from '../host/preload';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { usePrefs } from '../theme/prefs';
import { SettingsNav } from './SettingsNav';
import { SettingsView } from './SettingsView';

const ui = <><SettingsNav /><SettingsView /></>;

describe('Settings', () => {
  it('navigates sections and goes back', async () => {
    const { user, store } = renderWithIdx(ui, { state: { view: 'settings' } });
    expect(screen.getByRole('heading', { name: 'General' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Shortcuts' }));
    expect(screen.getByRole('heading', { name: 'Shortcuts' })).toBeInTheDocument();
    expect(screen.getByText('⌘K')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Back to chats' }));
    expect(store.getState().view).toBe('chat');
  });
  it('Shortcuts lists every row of the shared table, grouped: app, composer, permission cards, ⌘K', async () => {
    const { SHORTCUTS } = await import('#config');
    const { user } = renderWithIdx(ui, { state: { view: 'settings' } });
    await user.click(screen.getByRole('button', { name: 'Shortcuts' }));
    for (const g of ['Everywhere', 'Composer', 'Permission cards', 'In the ⌘K palette']) expect(screen.getByRole('heading', { name: g })).toBeInTheDocument();
    for (const s of SHORTCUTS) expect(screen.getByRole('group', { name: s.label })).toBeInTheDocument();
    for (const l of ['Redirect: stop the turn and send now', 'New line', 'Previous / next prompt', 'Allow once', 'Stop the running turn']) expect(screen.getByText(l)).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Stop the running turn' })).toHaveTextContent('⌘.Esc');
    // Compact rows (one line each, ~36px) instead of the 78px settings card rows.
    const row = screen.getByRole('group', { name: 'Stop the running turn' }).parentElement!;
    expect(row).toHaveClass('min-h-row-slim');
    expect(row).not.toHaveClass('min-h-session-card');
  });
  it('Open files in lists the installed editors plus System default; the first installed is the default (audit D4)', async () => {
    vi.mocked(pm().listEditors).mockResolvedValue(['vscode', 'zed', 'xcode']);
    const { user } = renderWithIdx(ui, { state: { view: 'settings' } });
    await user.click(await screen.findByRole('button', { name: 'Open files in: VS Code' }));
    expect(screen.getAllByRole('menuitemcheckbox').map((i) => i.textContent)).toEqual(['VS Code', 'Zed', 'Xcode', 'System default']);
    await user.click(screen.getByRole('menuitemcheckbox', { name: /Zed/ }));
    expect(usePrefs.getState().editor).toBe('zed');
    expect(JSON.parse(localStorage.getItem('idx.prefs') ?? '{}').editor).toBe('zed');
    expect(screen.getByRole('button', { name: 'Open files in: Zed' })).toBeInTheDocument();
  });
  it('general prefs persist', async () => {
    const { user } = renderWithIdx(ui, { state: { view: 'settings' } });
    await user.click(screen.getByRole('tab', { name: 'Wide' }));
    expect(usePrefs.getState().chatWidth).toBe('wide');
  });
  it('the session header can be hidden', async () => {
    const { user } = renderWithIdx(ui, { state: { view: 'settings' } });
    expect(usePrefs.getState().sessionHeader).toBe(true);
    await user.click(screen.getByRole('tab', { name: 'Hide' }));
    expect(usePrefs.getState().sessionHeader).toBe(false);
    expect(JSON.parse(localStorage.getItem('idx.prefs') ?? '{}').sessionHeader).toBe(false);
  });
  it('default permission mode offers every mode; Bypass confirms first', async () => {
    const { user } = renderWithIdx(ui, { state: { view: 'settings' } });
    await user.click(screen.getByRole('button', { name: 'Permissions' }));
    await user.click(screen.getByRole('button', { name: 'Default permission mode: Ask first' }));
    expect(screen.getAllByRole('menuitemcheckbox')).toHaveLength(6);
    await user.click(screen.getByRole('menuitemcheckbox', { name: /Accept edits/ }));
    expect(usePrefs.getState().defaultMode).toBe('accept-edits');
    await user.click(screen.getByRole('button', { name: 'Default permission mode: Accept edits' }));
    await user.click(screen.getByRole('menuitemcheckbox', { name: /Bypass/ }));
    expect(usePrefs.getState().defaultMode).toBe('accept-edits');
    await user.click(screen.getByRole('button', { name: 'Bypass' }));
    expect(usePrefs.getState().defaultMode).toBe('bypass');
    const bypass = screen.getByRole('button', { name: 'Default permission mode: Bypass' });
    expect(bypass).toHaveClass('text-error-foreground');
    expect(bypass).not.toHaveClass('text-foreground'); // cn() drops the variant's colour: no CSS-order fight
  });
  it('sandbox cleanup: shows the host setting and saves a new day count on blur; rejects junk', async () => {
    let days = 14;
    const client = createFakeHost({ 'settings.get': () => ({ sandboxCleanupDays: days }), 'settings.set': (p) => { days = p.sandboxCleanupDays ?? days; return { sandboxCleanupDays: days }; } });
    const { user } = renderWithIdx(ui, { client, state: { view: 'settings' } });
    expect(screen.getByText('Quick chat cleanup')).toBeInTheDocument();
    const input = screen.getByRole('spinbutton', { name: 'Archive quick chats idle for (days)' });
    await waitFor(() => expect(input).toHaveValue(14));
    await user.clear(input);
    await user.type(input, '0{Enter}');
    expect(client.calls.find((c) => c.method === 'settings.set')?.params).toEqual({ sandboxCleanupDays: 0 });
    await waitFor(() => expect(input).toHaveValue(0));
    await user.clear(input);
    await user.type(input, '1.5');
    await user.tab();
    expect(client.calls.filter((c) => c.method === 'settings.set')).toHaveLength(1);
    await waitFor(() => expect(input).toHaveValue(0));
  });
  it('appearance radio sets the theme', async () => {
    const { user } = renderWithIdx(ui, { state: { view: 'settings', settingsSection: 'appearance' } });
    await user.click(screen.getByRole('radio', { name: 'Light' }));
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(screen.getByRole('radio', { name: 'Light' })).toBeChecked();
  });
  it('accounts (ticket 68): built-ins and added accounts by CLI, metered badge, status from safe checks, Sign in only where a CLI login exists', async () => {
    const client = createFakeHost({
      'profile.list': () => [
        makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default', env: { API_KEY_21ST: '••••' } }),
        makeProfile({ id: 'b1', label: 'Bedrock', kind: 'claude-bedrock', metered: true, config: { awsProfile: 'work' } }),
        makeProfile({ id: 'gemini', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' }),
      ],
      'account.status': (p) => (p.id === 'b1'
        ? { id: 'b1', state: 'configured', detail: 'Bedrock · profile work', checkedAt: 1 }
        : { id: p.id, state: 'signed-in', detail: 'Claude Max', checkedAt: 1 }),
    });
    renderWithIdx(ui, { client, state: { view: 'settings', settingsSection: 'profiles' } });
    expect(await screen.findByRole('heading', { name: 'Accounts' })).toBeInTheDocument();
    const bedrock = await screen.findByText('Bedrock');
    const row = bedrock.closest('[data-account]') as HTMLElement;
    expect(within(row).getByText('Metered')).toBeInTheDocument();
    // ticket 82: "Bedrock" is already on the line above, so the status line does not repeat it.
    expect(await within(row).findByText(/Configured · profile work/)).toBeInTheDocument();
    expect(within(row).queryByRole('button', { name: /Sign in/ })).toBeNull(); // metered: no CLI login, details only
    // ticket 78 (v0.1.8 review): a signed-in account no longer offers "Sign in"; its menu has Switch account / Sign out.
    expect(await screen.findByRole('button', { name: 'Signed in: Personal' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sign in Personal' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Signed in: Gemini' })).toBeInTheDocument();
    expect(client.calls.filter((c) => c.method === 'account.status').map((c) => (c.params as { id: string }).id).sort()).toEqual(['b1', 'gemini', 'personal']);
  });
  it('about shows versions and drives updates', async () => {
    let push: (s: UpdateStatus) => void = () => {};
    vi.mocked(pm().update.onStatus).mockImplementation((cb) => { push = cb; return () => {}; });
    const { user } = renderWithIdx(ui, { state: { view: 'settings', settingsSection: 'about' } });
    expect(await screen.findByText('0.0.0-test')).toBeInTheDocument();
    expect(screen.getByText('0.1.0-test')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Check for updates' }));
    expect(pm().update.check).toHaveBeenCalled();
    act(() => push({ state: 'ready', version: '0.2.0' }));
    await user.click(screen.getByRole('button', { name: 'Restart to update' }));
    expect(pm().update.install).toHaveBeenCalled();
  });
});

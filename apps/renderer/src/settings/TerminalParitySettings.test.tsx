import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { HostSettings, Profile } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { usePrefs } from '../theme/prefs';
import { SettingsView } from './SettingsView';
import { PROFILE_ENV_HELP } from './ProfileEnv';

const openAdvanced = async (user: { click: (el: Element) => Promise<void> }, id = 'general') => {
  const toggle = document.querySelector(`[data-advanced-toggle="${id}"]`);
  if (toggle && toggle.getAttribute('aria-expanded') !== 'true') await user.click(toggle);
};

describe('ticket 63: Settings ▸ General ▸ Phone access for new chats', () => {
  it('"Follow Claude Code (on|off)" names the user\'s own setting; picking On saves phoneAccessDefault', async () => {
    let saved: Partial<HostSettings> = {};
    const client = createFakeHost({
      'claude.defaults': () => ({ permissionMode: null, remoteControlAtStartup: true, showThinkingSummaries: true }),
      'settings.get': () => ({ sandboxCleanupDays: 14, ...saved }),
      'settings.set': (p) => { saved = { ...saved, ...p }; return { sandboxCleanupDays: 14, ...saved }; },
    });
    const { user } = renderWithIdx(<SettingsView />, { client, state: { view: 'settings', settingsSection: 'phone' } });
    // Default is Off (nothing chosen yet), even though Claude Code's own setting is on.
    const trigger = await screen.findByRole('button', { name: 'Claude Remote Control for new chats: Off' });
    await user.click(trigger);
    expect(screen.getByRole('menuitemcheckbox', { name: 'Follow Claude Code (on)' })).toBeInTheDocument();
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'On' }));
    expect(client.calls).toContainEqual({ method: 'settings.set', params: { phoneAccessDefault: 'on' } });
    expect(await screen.findByRole('button', { name: 'Claude Remote Control for new chats: On' })).toBeInTheDocument();
  });
});

describe('Settings ▸ Accounts: extra environment variables of a Claude account', () => {
  const setup = () => {
    let profile: Profile = makeProfile({ id: 'personal', label: 'Personal', provider: 'claude', env: { OLD_KEY: '••••' } });
    const client = createFakeHost({
      'profile.list': () => [profile],
      'profile.setEnv': (p) => {
        const env = { ...profile.env };
        if (p.value === null) delete env[p.name]; else env[p.name] = '••••';
        profile = { ...profile, env };
        return profile;
      },
    });
    const r = renderWithIdx(<SettingsView />, { client, state: { view: 'settings', settingsSection: 'profiles' } });
    // ticket 68: an account's extra variables sit under its Edit.
    // ticket 1165: Edit… is in the row's ⋯ menu and opens a dialog; the variables sit under its Advanced fold.
    const open = async () => {
      await r.user.click(await screen.findByRole('button', { name: 'Personal: more' }));
      await r.user.click(await screen.findByRole('menuitem', { name: 'Edit…' }));
      const dlg = await screen.findByRole('dialog', { name: 'Edit Personal' });
      await r.user.click(within(dlg).getByRole('button', { name: /Advanced/ }));
    };
    return { ...r, open };
  };
  it('adds a variable (value never shown back) and the list refreshes', async () => {
    const { user, client, open } = setup();
    await open();
    const form = await screen.findByRole('form', { name: 'Add variable to Personal' });
    expect(screen.getByText(PROFILE_ENV_HELP)).toBeInTheDocument();
    const value = within(form).getByLabelText('Variable value');
    expect(value).toHaveAttribute('type', 'password');
    await user.type(within(form).getByLabelText('Variable name'), 'API_KEY_21ST');
    await user.type(value, 'sk-secret');
    await user.click(within(form).getByRole('button', { name: 'Save variable' }));
    expect(client.calls).toContainEqual({ method: 'profile.setEnv', params: { profileId: 'personal', name: 'API_KEY_21ST', value: 'sk-secret' } });
    expect(await screen.findByText('API_KEY_21ST=••••')).toBeInTheDocument();
    expect(screen.queryByText(/sk-secret/)).toBeNull();
    expect(within(form).getByLabelText('Variable value')).toHaveValue('');
  });
  it('rejects a bad name before anything is sent', async () => {
    const { user, client, open } = setup();
    await open();
    const form = await screen.findByRole('form', { name: 'Add variable to Personal' });
    await user.type(within(form).getByLabelText('Variable name'), '1BAD-NAME');
    await user.type(within(form).getByLabelText('Variable value'), 'x');
    expect(within(form).getByRole('button', { name: 'Save variable' })).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent('letters, digits and _');
    expect(client.calls.some((c) => c.method === 'profile.setEnv')).toBe(false);
  });
  it('Remove clears one (setEnv with null)', async () => {
    const { user, client, open } = setup();
    await open();
    await user.click(await screen.findByRole('button', { name: 'Remove OLD_KEY' }));
    expect(client.calls).toContainEqual({ method: 'profile.setEnv', params: { profileId: 'personal', name: 'OLD_KEY', value: null } });
    await waitFor(() => expect(screen.queryByText('OLD_KEY=••••')).toBeNull());
  });
});

describe('ticket 316: Settings ▸ General ▸ Terminal scrollback', () => {
  it('offers 5,000 / 20,000 / 50,000 with the memory note, and remembers the pick', async () => {
    const client = createFakeHost({ 'claude.defaults': () => ({ permissionMode: null, remoteControlAtStartup: false, showThinkingSummaries: true }), 'settings.get': () => ({ sandboxCleanupDays: 14 }) });
    const { user } = renderWithIdx(<SettingsView />, { client, state: { view: 'settings', settingsSection: 'general' } });
    await openAdvanced(user);
    await user.click(await screen.findByRole('button', { name: 'Terminal scrollback: 5,000' }));
    expect(screen.getAllByRole('menuitemcheckbox').map((t) => t.textContent)).toEqual(['5,000', '20,000', '50,000']);
    await user.click(screen.getByRole('menuitemcheckbox', { name: '20,000' }));
    expect(usePrefs.getState().terminalScrollback).toBe(20000);
    await user.click(within(document.querySelector('[data-setting-key="terminalScrollback"]') as HTMLElement).getByRole('button', { name: 'More' }));
    expect(screen.getByText(/about 15 MB per tab at 5,000 lines/)).toBeInTheDocument();
    usePrefs.getState().update({ terminalScrollback: 5000 });
  });
});

describe('ticket 322: Settings ▸ General ▸ Copy on select', () => {
  it('IDX-1593: is On by default and remembers Off', async () => {
    const client = createFakeHost({ 'claude.defaults': () => ({ permissionMode: null, remoteControlAtStartup: false, showThinkingSummaries: true }), 'settings.get': () => ({ sandboxCleanupDays: 14 }) });
    const { user } = renderWithIdx(<SettingsView />, { client, state: { view: 'settings', settingsSection: 'general' } });
    await openAdvanced(user);
    const sw = await screen.findByRole('switch', { name: 'Copy on select' });
    expect(sw).toBeChecked();
    await user.click(sw);
    expect(usePrefs.getState().terminalCopyOnSelect).toBe(false);
    usePrefs.getState().update({ terminalCopyOnSelect: true });
  });
});

import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ACCOUNTS, SECRETS } from '#config';
import type { Profile } from '../host/rpc';
import { getPreloadMock as pm } from '../test/preloadMock';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { SettingsView } from './SettingsView';

type Status = { state: 'keychain' | 'locked' | 'unavailable' | 'insecure'; message?: string; sealed: boolean; keyRequested: boolean };
function host(secrets: Status = { state: 'keychain', sealed: false, keyRequested: false }) {
  const list: Profile[] = [makeProfile({ kind: 'claude-default' }), makeProfile({ id: 'gemini', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' })];
  return createFakeHost({
    'profile.list': () => list,
    'secrets.status': () => secrets,
    'account.create': (p) => {
      const masked = p.config?.apiKey ? { apiKey: `••••${p.config.apiKey.slice(-2)}` } : {};
      const made = makeProfile({ id: 'new1', label: p.label, provider: 'gemini', kind: p.kind, metered: true, config: masked, consentedProjects: [] });
      list.push(made);
      return made;
    },
  });
}
const open = (client = host()) => renderWithIdx(<SettingsView />, { client, state: { view: 'settings', settingsSection: 'profiles' } });

/** Ticket 68: a Gemini API key is its own metered account (no longer a variable on the zero-setup Gemini account). */
describe('Settings ▸ Accounts ▸ Gemini API key (terms pass, Confluence 224723366)', () => {
  it('adds a Gemini API key account: the key goes to the host once, is never shown back, and the account is marked metered', async () => {
    const client = host();
    const { user } = open(client);
    await user.click(await screen.findByRole('button', { name: 'Add account' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add an account' });
    await user.click(within(dialog).getByRole('radio', { name: /^Gemini API key/ }));
    expect(within(dialog).getByText(/Never picked on its own/)).toBeInTheDocument();
    expect(within(dialog).getByText(SECRETS.copy.keychain)).toBeInTheDocument(); // where the key will live
    const key = within(dialog).getByLabelText('Gemini API key');
    expect(key).toHaveAttribute('type', 'password');
    await user.type(key, 'AIza-secret-56');
    await user.click(within(dialog).getByRole('button', { name: 'Add' }));
    expect(client.calls).toContainEqual({ method: 'account.create', params: { kind: 'gemini-api-key', label: 'Gemini API key', config: { apiKey: 'AIza-secret-56' } } });
    const row = (await screen.findByText('Gemini API key', { selector: '[data-account] p span' })).closest('[data-account]') as HTMLElement;
    expect(within(row).getByText(ACCOUNTS.copy.meteredBadge)).toBeInTheDocument();
    expect(screen.queryByText(/AIza-secret/)).toBeNull();
  });

  it('IDX-34: with no usable store a key cannot be saved and the reason is shown (fail closed)', async () => {
    const client = host({ state: 'unavailable', message: 'No keychain on this Mac', sealed: false, keyRequested: false });
    const { user } = open(client);
    expect(await screen.findByRole('alert')).toHaveTextContent('No keychain on this Mac');
    await user.click(screen.getByRole('button', { name: 'Add account' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add an account' });
    await user.click(within(dialog).getByRole('radio', { name: /^Gemini API key/ }));
    await user.type(within(dialog).getByLabelText('Gemini API key'), 'AIza-x');
    expect(within(dialog).getByRole('button', { name: 'Add' })).toBeDisabled();
    expect(client.calls.some((c) => c.method === 'account.create')).toBe(false);
  });

  it('IDX-34: a lost Keychain key shows the reason and Reset saved keys…; confirming resets through main', async () => {
    const client = host({ state: 'unavailable', message: SECRETS.copy.reasonKeyFileMissing, sealed: true, keyRequested: false });
    const { user } = open(client);
    expect(await screen.findByRole('alert')).toHaveTextContent(SECRETS.copy.resetLabel);
    // ticket 1165: Reset saved keys… sits in the page's Advanced fold.
    await user.click(await screen.findByRole('button', { name: /^Advanced/ }));
    await user.click(await screen.findByRole('button', { name: SECRETS.copy.resetLabel }));
    const dialog = await screen.findByRole('dialog', { name: SECRETS.copy.resetTitle });
    expect(dialog).toHaveTextContent(SECRETS.copy.resetBody);
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(pm().resetSavedKeys).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: SECRETS.copy.resetLabel }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: SECRETS.copy.resetConfirm }));
    expect(pm().resetSavedKeys).toHaveBeenCalledOnce();
    // The account list reloads (the key refs are gone on the host).
    await waitFor(() => expect(client.calls.filter((c) => c.method === 'profile.list').length).toBeGreaterThan(1));
    client.emit('secrets.changed', { state: 'locked', message: SECRETS.copy.locked, sealed: false, keyRequested: false });
    await waitFor(() => expect(screen.queryByRole('button', { name: SECRETS.copy.resetLabel })).toBeNull());
  });

  it('IDX-34: no Reset button when nothing is saved and the store is fine', async () => {
    const { user } = open();
    await screen.findByText('Gemini', { selector: '[data-testid="account-name"]' });
    await user.click(await screen.findByRole('button', { name: /^Advanced/ }));
    expect(screen.queryByRole('button', { name: SECRETS.copy.resetLabel })).toBeNull();
  });
});

import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { GEMINI_SIGN_IN, SECRETS } from '#config';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { usePrefs } from '../theme/prefs';
import { geminiSignIn } from './GeminiSignIn';
import { SettingsView } from './SettingsView';

const API = 'Gemini API key (recommended by Google)';
const AGY = 'Antigravity login — not supported by Google for third-party apps under consumer plans';

function host(env: Record<string, string> = {}, secrets: { state: 'keychain' | 'locked' | 'unavailable' | 'insecure'; message?: string } = { state: 'keychain' }) {
  let gemini = makeProfile({ id: 'gemini', label: 'Gemini', provider: 'gemini', env });
  return createFakeHost({
    'profile.list': () => [makeProfile(), gemini],
    'secrets.status': () => secrets,
    'profile.setEnv': (p) => {
      const next = { ...gemini.env };
      if (p.value === null) delete next[p.name]; else next[p.name] = '••••56';
      gemini = { ...gemini, env: next };
      return gemini;
    },
  });
}
const open = (client = host()) => renderWithIdx(<SettingsView />, { client, state: { view: 'settings', settingsSection: 'profiles' } });

describe('Settings ▸ Profiles ▸ Gemini sign-in (terms pass, Confluence 224723366)', () => {
  it('the API key is the default selection; agy is offered second with Google\'s caveat', async () => {
    expect(geminiSignIn(undefined)).toBe('api-key');
    expect(GEMINI_SIGN_IN.methods.map((m) => m.label)).toEqual([API, AGY]);
    open();
    const group = await screen.findByRole('radiogroup', { name: 'Gemini sign-in' });
    const radios = within(group).getAllByRole('radio');
    expect(radios.map((r) => r.getAttribute('aria-label'))).toEqual([API, AGY]);
    expect(within(group).getByRole('radio', { name: API })).toBeChecked();
    expect(within(group).getByRole('radio', { name: AGY })).not.toBeChecked();
    expect(screen.getByLabelText('Gemini API key')).toHaveAttribute('type', 'password');
    // Only the Gemini profile gets the picker.
    expect(screen.getAllByRole('radiogroup')).toHaveLength(1);
  });

  it('saving a key sends GEMINI_API_KEY to the host and shows only the masked value', async () => {
    const client = host();
    const { user } = open(client);
    expect(await screen.findByText(SECRETS.copy.keychain)).toBeInTheDocument();
    await user.type(await screen.findByLabelText('Gemini API key'), 'AIza-secret-123456');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(client.calls.find((c) => c.method === 'profile.setEnv')?.params).toEqual({ profileId: 'gemini', name: 'GEMINI_API_KEY', value: 'AIza-secret-123456' });
    expect(await screen.findByLabelText('Saved API key')).toHaveTextContent('GEMINI_API_KEY=••••56');
    expect(screen.queryByText(/AIza-secret/)).toBeNull();
  });

  it('picking the Antigravity login is remembered; a saved key must be removed to use it', async () => {
    const client = host({ GEMINI_API_KEY: '••••ab' });
    const { user } = open(client);
    await user.click(await screen.findByRole('radio', { name: AGY }));
    expect(usePrefs.getState().geminiSignIn).toEqual({ gemini: 'agy' });
    expect(screen.getByText(/Remove it to use the Antigravity login/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Remove key' }));
    expect(client.calls.filter((c) => c.method === 'profile.setEnv').map((c) => c.params)).toEqual([{ profileId: 'gemini', name: 'GEMINI_API_KEY', value: null }]);
    await waitFor(() => expect(screen.queryByText(/Remove it to use the Antigravity login/)).toBeNull());
  });

  it('IDX-34: says "Stored in your Keychain" under the key field', async () => {
    open();
    const field = await screen.findByLabelText('Gemini API key');
    expect(await screen.findByText(SECRETS.copy.keychain)).toBeInTheDocument();
    expect(field).toBeEnabled();
  });

  it('IDX-34: with no secure store the key cannot be saved and the reason is shown (fail closed)', async () => {
    const message = `${SECRETS.copy.unavailable} ${SECRETS.copy.reasonBasicText}`;
    const client = host({}, { state: 'unavailable', message });
    const { user } = open(client);
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(screen.getByLabelText('Gemini API key')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(screen.queryByText(SECRETS.copy.keychain)).toBeNull();
    // The app unlocks the host later: the field comes alive without a reload.
    client.emit('secrets.changed', { state: 'keychain' });
    expect(await screen.findByText(SECRETS.copy.keychain)).toBeInTheDocument();
    await user.type(screen.getByLabelText('Gemini API key'), 'AIza-later-000001');
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
  });
});

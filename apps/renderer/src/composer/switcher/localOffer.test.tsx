import { ACCOUNTS } from '#config';
import { waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ModelInfo, Profile } from '../../host/rpc';
import { createFakeHost } from '../../test/fakeHost';
import { makeProfile, makeProject } from '../../test/fixtures';
import { openModelTray, trayRows } from '../../test/modelTray';
import { renderWithIdx } from '../../test/render';
import { sanitizePrefs, usePrefs } from '../../theme/prefs';
import { Composer } from '../Composer';

/** IDX-1371 zero setup: Ollama running with no account for it is offered in the picker; picking a model adds the account and uses it. Invented names. */

beforeEach(() => usePrefs.setState(sanitizePrefs({})));

const LOCAL: ModelInfo[] = [
  { value: 'lumen-chat:70b-instruct-q4_K_M', displayName: 'lumen-chat:70b-instruct-q4_K_M', facts: { local: true, parameterSize: '70.6B', quantization: 'Q4_K_M' } },
  { value: 'tidewater-coder:30b', displayName: 'tidewater-coder:30b', facts: { local: true } },
];
const BASE = 'http://127.0.0.1:11434';
const state = (profiles: Profile[]) => ({
  activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', path: '/work/idx' }) }, activeSessionByProject: { p1: null }, sessions: {},
  profiles, draft: { model: null, mode: 'ask' as const, profileId: 'personal' },
});

function host(offer: ModelInfo[]) {
  const profiles: Profile[] = [makeProfile({ id: 'personal', label: 'Personal' })];
  const client = createFakeHost({
    'account.localOffer': () => (offer.length > 0 ? { models: offer, baseUrl: BASE } : { models: [] }),
    'account.create': (p: { kind: string; label: string; config: Record<string, string> }) => {
      const created = makeProfile({ id: 'ollama-1', label: p.label, kind: 'claude-custom' as never, metered: false, config: p.config as never });
      profiles.push(created);
      return created;
    },
    'profile.list': () => [...profiles],
    'account.models': (p: { id: string }) => (p.id === 'ollama-1' ? { models: LOCAL, source: 'configured' } : { models: [{ value: 'sonnet', displayName: 'Sonnet 5.5' }], source: 'cli' }),
    'session.models': (p: { profileId?: string }) => (p.profileId === 'ollama-1' ? LOCAL : [{ value: 'sonnet', displayName: 'Sonnet 5.5' }]),
  } as never);
  return { client, profiles };
}

describe('IDX-1371 local models with zero setup', () => {
  it('Ollama answering: an "Ollama (local)" account with its models; picking one adds the account (Ollama preset) and uses it', async () => {
    const { client, profiles } = host(LOCAL);
    const { user, store } = renderWithIdx(<Composer />, { client, state: state([...profiles]) });
    const tray = await openModelTray(user);
    // Ticket 1402: the Claude chip shows its account row, the offer among the accounts; choosing it shows its models (nothing is created).
    await user.click(within(tray).getByRole('button', { name: 'Claude' }));
    const offer = await within(tray).findByRole('button', { name: new RegExp(`^${ACCOUNTS.custom.localOffer.label.replace(/[()]/g, '\\$&')}`) });
    expect(offer.closest('[data-account-row]')).not.toBeNull();
    await user.click(offer);
    expect(client.calls.some((c) => c.method === 'account.create')).toBe(false); // nothing created by looking
    const row = trayRows(tray).find((r) => r.textContent?.includes('lumen-chat:70b'))!;
    await user.click(row);
    await waitFor(() => expect(client.calls.find((c) => c.method === 'account.create')?.params).toEqual({
      kind: 'claude-custom', label: ACCOUNTS.custom.localOffer.label,
      config: { baseUrl: BASE, authToken: 'ollama', endpointMode: 'local', authHeader: 'bearer', models: 'lumen-chat:70b-instruct-q4_K_M' },
    }));
    await waitFor(() => expect(store.getState().draft.profileId).toBe('ollama-1'));
    await waitFor(() => expect(store.getState().draft.model).toBe('lumen-chat:70b-instruct-q4_K_M'));
    expect(client.calls.filter((c) => c.method === 'account.localOffer')).toHaveLength(1); // one quick check per opening
  });

  it('nothing answering (or the setting off, which the host reports the same way): nothing is shown', async () => {
    const { client, profiles } = host([]);
    const { user } = renderWithIdx(<Composer />, { client, state: state([...profiles]) });
    const tray = await openModelTray(user);
    await waitFor(() => expect(client.calls.some((c) => c.method === 'account.localOffer')).toBe(true));
    expect(within(tray).queryByRole('button', { name: /Ollama/ })).toBeNull();
  });
});

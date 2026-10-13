import { MODELS } from '#config';
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { Profile } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { Composer } from './Composer';
import { customModelNote, nextCustomList } from './CustomModelDialog';
import { savedCustomModels } from './models';

/** The brand word from config: names come from the id's shape (IDX-92), never a list in IDX. */
const B = MODELS.gemini.brands[0]![0];
const GEM_LIST = [
  { value: MODELS.autoAlias, displayName: 'Auto', description: 'Let the CLI decide' },
  ...[`${B}-3.1-pro-preview`, `${B}-3-flash-preview`, `${B}-2.5-pro`, `${B}-3.8-flash`, `${B}-3.5-flash-lite`].map((v) => ({ value: v, displayName: v })),
];

function setup(account: Profile) {
  let profile = account;
  const client = createFakeHost({
    'account.models': () => ({ models: GEM_LIST, source: 'acp' }),
    'session.models': () => GEM_LIST,
    'account.update': (p: { id: string; config?: Record<string, string | null> }) => {
      const models = p.config?.models;
      profile = { ...profile, config: { ...profile.config, ...(models ? { models } : {}) } };
      if (models === null) { const { models: _m, ...rest } = profile.config ?? {}; profile = { ...profile, config: rest }; }
      return profile;
    },
  });
  const state = {
    activeProjectId: 'p1',
    projects: { p1: makeProject({ id: 'p1', path: '/work/idx' }) },
    activeSessionByProject: { p1: 's1' },
    sessions: { s1: makeSession({ id: 's1', projectId: 'p1', kind: 'gemini', profileId: account.id, model: MODELS.autoAlias }) },
    profiles: [makeProfile({ id: 'personal', label: 'Personal' }), account],
    draft: { model: null, mode: 'ask' as const, profileId: account.id },
  };
  return { ...renderWithIdx(<Composer />, { client, state }), client };
}

const keyAccount = makeProfile({ id: 'gk', label: 'AI Studio key', provider: 'gemini', kind: 'gemini-api-key', metered: true });

describe('Gemini model menu (IDX-92 names, IDX-97 custom ids)', () => {
  it('lists friendly names in tier order with the raw id as secondary text', async () => {
    const { user } = setup(keyAccount);
    await user.click(await screen.findByRole('button', { name: 'Model: Auto' }));
    const rows = screen.getAllByRole('menuitemcheckbox').map((e) => e.firstElementChild?.textContent ?? '');
    expect(rows.slice(1)).toEqual([
      'Gemini 3.1 Pro · Preview', 'Gemini 2.5 Pro', 'Gemini 3.8 Flash', 'Gemini 3 Flash · Preview', 'Gemini 3.5 Flash-Lite',
    ].map((n) => expect.stringContaining(n) as unknown as string));
    expect(screen.getByRole('menuitemcheckbox', { name: /Gemini 3\.1 Pro · Preview/ })).toHaveTextContent('Most capable');
    expect(screen.getByRole('menuitemcheckbox', { name: /Gemini 2\.5 Pro/ })).not.toHaveTextContent('Most capable');
    expect(screen.getByRole('menuitemcheckbox', { name: /Gemini 2\.5 Pro/ })).toHaveTextContent(`${B}-2.5-pro`);
  });

  it('a typed id is checked, saved on the account and picked exactly like a listed model', async () => {
    const { user, client, store } = setup(keyAccount);
    await user.click(await screen.findByRole('button', { name: 'Model: Auto' }));
    await user.click(screen.getByRole('menuitem', { name: MODELS.custom.menuItem }));
    const dialog = await screen.findByRole('dialog', { name: MODELS.custom.dialogTitle });
    expect(within(dialog).getByTestId('custom-model-note')).toHaveTextContent(MODELS.custom.note.apiKey);
    const input = within(dialog).getByTestId('custom-model-input');
    await user.type(input, 'my new model');
    await user.click(within(dialog).getByTestId('custom-model-save'));
    expect(within(dialog).getByRole('alert')).toHaveTextContent(MODELS.custom.errors.spaces);
    expect(client.calls.some((c) => c.method === 'account.update')).toBe(false);
    await user.clear(input);
    await user.type(input, '  my-new-model-x  ');
    await user.click(within(dialog).getByTestId('custom-model-save'));
    expect(client.calls).toContainEqual({ method: 'account.update', params: { id: 'gk', config: { models: 'my-new-model-x' } } });
    expect(client.calls.at(-1)).toEqual({ method: 'session.setModel', params: { sessionId: 's1', model: 'my-new-model-x' } });
    expect(savedCustomModels(store.getState().profiles.find((p) => p.id === 'gk'))).toEqual(['my-new-model-x']);
    // It stays in the menu, under Custom, for this account.
    await user.click(await screen.findByRole('button', { name: /^Model: / }));
    expect(screen.getByRole('menuitemcheckbox', { name: /my-new-model-x/ })).toBeInTheDocument();
  });

  it('IDX-94: a started Gemini quick chat names its account on the fixed account chip', async () => {
    const gem = makeProfile({ id: 'gemini', label: 'Gemini (your setup)', provider: 'gemini', kind: 'gemini-default' });
    const client = createFakeHost({ 'account.models': () => ({ models: GEM_LIST, source: 'acp' }) });
    renderWithIdx(<Composer />, { client, state: {
      activeProjectId: 'q1', projects: { q1: makeProject({ id: 'q1', kind: 'sandbox', name: 'Quick chat' }) }, activeSessionByProject: { q1: 's9' },
      sessions: { s9: makeSession({ id: 's9', projectId: 'q1', kind: 'gemini', profileId: 'gemini' }) },
      profiles: [makeProfile({ id: 'personal', label: 'Personal' }), gem],
      draft: { model: null, mode: 'ask' as const, profileId: 'personal' },
    } });
    const chip = await screen.findByRole('button', { name: /^Account: Gemini \(your setup\)/ });
    expect(chip).toBeDisabled();
    expect(chip.querySelector('[data-picker-label]')).toHaveTextContent('Gemini (your setup)');
  });

  it('Claude chats get no custom id item', async () => {
    const client = createFakeHost({ 'session.models': () => [{ value: 'default', displayName: 'Default', isDefault: true }] });
    const { user } = renderWithIdx(<Composer />, { client, state: {
      activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1' }) }, activeSessionByProject: { p1: 's1' },
      sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }) }, profiles: [makeProfile({ id: 'personal', label: 'Personal' })],
      draft: { model: null, mode: 'ask' as const, profileId: 'personal' },
    } });
    await user.click(await screen.findByRole('button', { name: /^Model: / }));
    expect(screen.queryByRole('menuitem', { name: MODELS.custom.menuItem })).toBeNull();
  });

  it('helpers: billing note by account type; list edits keep order and drop duplicates', () => {
    expect(customModelNote({ provider: 'gemini', kind: 'gemini-api-key' })).toBe(MODELS.custom.note.apiKey);
    expect(customModelNote({ provider: 'gemini', kind: 'gemini-vertex' })).toBe(MODELS.custom.note.cloud);
    expect(customModelNote({ provider: 'gemini', kind: 'gemini-google' })).toBe(MODELS.custom.note.other);
    expect(nextCustomList(['a', 'b'], { add: 'a' })).toEqual(['a', 'b']);
    expect(nextCustomList(['a', 'b'], { add: 'c' })).toEqual(['a', 'b', 'c']);
    expect(nextCustomList(['a', 'b'], { remove: 'a' })).toEqual(['b']);
    expect(savedCustomModels({ provider: 'gemini', config: { models: 'x, y,x' } })).toEqual(['x', 'y']);
    expect(savedCustomModels({ provider: 'claude', config: { models: 'x' } })).toEqual([]);
  });
});

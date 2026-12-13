import { MODELS } from '#config';
import { screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { preferredModel, rememberModel } from '../composer/modelPrefs';
import { ModelPicker, ModePicker, ProfilePicker } from '../composer/Pickers';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { sanitizePrefs, usePrefs } from '../theme/prefs';
import { createActions } from './actions';
import { modeForProject, rememberMode } from './modes';
import { profileForProject, rememberProfile } from './profiles';
import { createIdxStore } from './store';

const personal = makeProfile({ id: 'personal', label: 'Personal', provider: 'claude' });
const work = makeProfile({ id: 'work', label: 'Work', provider: 'claude' });
const profiles = [personal, work];
const models = [
  { value: 'default', displayName: 'Default (recommended)', resolvedModel: 'fam-a-5-5', isDefault: true },
  { value: 'fam-a', displayName: 'Fam A 5.5', resolvedModel: 'fam-a-5-5' },
  { value: 'fam-b', displayName: 'Fam B 4.6', resolvedModel: 'fam-b-4-6' },
];

beforeEach(() => usePrefs.setState(sanitizePrefs({})));

describe('new-session preselection: global last → project pick → default (ticket 1720)', () => {
  it('model: agent default, then the last used anywhere (the project pick is only a fallback)', () => {
    expect(preferredModel('p1')).toBeNull(); // CLI default
    rememberModel('p2', 'fam-b');
    expect(preferredModel('p1')).toBe('fam-b'); // last used anywhere
    rememberModel('p1', 'fam-a');
    rememberModel('p3', 'fam-b');
    expect(preferredModel('p1')).toBe('fam-b'); // ticket 1720: the last use anywhere wins over p1's own pick
    expect(preferredModel(null)).toBe('fam-b');
  });
  it('mode: Settings default, then the last used anywhere (the project pick is only a fallback)', () => {
    usePrefs.getState().update({ defaultMode: 'plan' });
    expect(modeForProject('p1')).toBe('plan');
    rememberMode('p2', 'accept-edits');
    expect(modeForProject('p1')).toBe('accept-edits');
    rememberMode('p1', 'auto');
    rememberMode('p3', 'dont-ask');
    expect(modeForProject('p1')).toBe('dont-ask'); // ticket 1720
  });
  it('profile: Settings default, then the last used anywhere (only existing ids)', () => {
    usePrefs.getState().update({ defaultProfileId: 'personal' });
    expect(profileForProject(profiles, 'p1')).toBe('personal');
    rememberProfile('p2', 'work');
    expect(profileForProject(profiles, 'p1')).toBe('work');
    rememberProfile('p1', 'personal');
    rememberProfile('p3', 'work');
    expect(profileForProject(profiles, 'p1')).toBe('work'); // ticket 1720: p3 was the latest use
    expect(profileForProject([personal], 'p4')).toBe('personal'); // a vanished global last falls through
  });
  it('a session started with an explicit model/mode/profile updates the global last', async () => {
    const host = createFakeHost({
      'project.open': () => makeProject({ id: 'p9' }),
      'session.create': (p) => makeSession({ id: 'n1', projectId: p.projectId, profileId: p.profileId, ...(p.model ? { model: p.model } : {}), ...(p.permissionMode ? { permissionMode: p.permissionMode } : {}) }),
    });
    const store = createIdxStore('w1', {
      activeProjectId: 'p1', windowProjectIds: ['p1'], profiles,
      draft: { model: 'fam-b', mode: 'plan', profileId: 'work' }, boot: { status: 'ready', error: null },
    });
    const actions = createActions(host, store);
    await actions.send({ text: 'hi', attachments: [], mode: 'send' });
    expect(usePrefs.getState()).toMatchObject({ lastModel: 'fam-b', lastMode: 'plan', lastProfileId: 'work' });
    await actions.openProject('p9'); // never used: falls back to the global last
    expect(store.getState().draft).toMatchObject({ model: 'fam-b', mode: 'plan', profileId: 'work' });
    actions.dispose();
  });
  it('stored prefs: the global-last fields survive a reload and junk is dropped', () => {
    expect(sanitizePrefs({ lastModel: 'fam-b', lastMode: 'auto', lastProfileId: 'work' })).toMatchObject({ lastModel: 'fam-b', lastMode: 'auto', lastProfileId: 'work' });
    expect(sanitizePrefs({ lastModel: 7, lastMode: 'yolo', lastProfileId: '' })).toMatchObject({ lastModel: null, lastMode: null, lastProfileId: null });
  });
});

describe('the pickers show the preselected choice as checked', () => {
  const state = (draft: { model: string | null; mode: 'ask' | 'plan'; profileId: string }) => ({
    activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1' }) }, profiles, models, draft,
  });
  it('model', async () => {
    const { user } = renderWithIdx(<ModelPicker />, { state: state({ model: 'fam-b', mode: 'ask', profileId: 'personal' }) });
    await user.click(screen.getByRole('button', { name: 'Model: Fam B 4.6' }));
    expect(screen.getByRole('menuitemcheckbox', { name: /Fam B 4.6/ })).toHaveAttribute('aria-checked', 'true');
  });
  it('model falls back to Auto when nothing was ever picked', async () => {
    const { user } = renderWithIdx(<ModelPicker />, { state: state({ model: null, mode: 'ask', profileId: 'personal' }) });
    await user.click(screen.getByRole('button', { name: /^Model:/ }));
    expect(screen.getByRole('menuitemcheckbox', { name: new RegExp(`^${MODELS.autoLabel}`) })).toHaveAttribute('aria-checked', 'true');
  });
  it('mode and profile', async () => {
    const { user } = renderWithIdx(<><ModePicker /><ProfilePicker /></>, { state: state({ model: null, mode: 'plan', profileId: 'work' }) });
    await user.click(screen.getByRole('button', { name: 'Mode: Plan only' }));
    expect(screen.getByRole('menuitemcheckbox', { name: /Plan only/ })).toHaveAttribute('aria-checked', 'true');
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Agent: Claude · Work' }));
    expect(screen.getByRole('menuitemcheckbox', { name: /^Work/ })).toHaveAttribute('aria-checked', 'true');
  });
});

describe('IDX-78: the model picker reads the per-account model API', () => {
  const state = (profileId: string) => ({ activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1' }) }, profiles, models: [], draft: { model: null, mode: 'ask' as const, profileId } });
  it("asks account.models for the draft's account and lists that account's models", async () => {
    const client = createFakeHost({
      'account.models': (p) => ({ models: p.id === 'work' ? [{ value: 'gw-x', displayName: 'Gateway X' }] : [], source: 'configured' as const }),
    });
    const { user } = renderWithIdx(<ModelPicker />, { client, state: state('work') });
    await user.click(await screen.findByRole('button', { name: /^Model:/ }));
    expect(await screen.findByRole('menuitemcheckbox', { name: /Gateway X/ })).toBeInTheDocument();
    expect(client.calls.find((c) => c.method === 'account.models')?.params).toEqual({ id: 'work' });
    expect(client.calls.some((c) => c.method === 'session.models')).toBe(false);
  });
  it('falls back to session.models when the account has no list yet', async () => {
    const client = createFakeHost({ 'session.models': () => models });
    renderWithIdx(<ModelPicker />, { client, state: state('personal') });
    await screen.findByRole('button', { name: /^Model:/ });
    await vi.waitFor(() => expect(client.calls.some((c) => c.method === 'session.models')).toBe(true));
  });
});

describe('ticket 1699: a remembered model is judged against its own account\'s list', () => {
  const claude = makeProfile({ id: 'claude-1', label: 'Claude', provider: 'claude' });
  const oc = makeProfile({ id: 'oc-1', label: 'OpenCode', provider: 'opencode', kind: 'opencode-default' });
  const venice = 'venice/deepseek-v4-1-flash-1017-uncensored';
  it('switching the draft to OpenCode keeps its Venice model while the store holds Claude\'s list', () => {
    rememberModel('p1', venice, 'opencode');
    const store = createIdxStore('w1', {
      activeProjectId: 'p1', windowProjectIds: ['p1'], profiles: [claude, oc],
      models, modelsAccount: 'claude-1',
      draft: { model: null, mode: 'ask', profileId: 'claude-1' }, boot: { status: 'ready', error: null },
    });
    const actions = createActions(createFakeHost({}), store);
    actions.setDraftProfile('oc-1');
    expect(store.getState().draft.model).toBe(venice);
    expect(store.getState().draft.switchNote ?? '').not.toMatch(/not offered any more/);
    actions.dispose();
  });
  it('a model really missing from the OpenCode list is still dropped, with the note', () => {
    rememberModel('p1', venice, 'opencode');
    const store = createIdxStore('w1', {
      activeProjectId: 'p1', windowProjectIds: ['p1'], profiles: [claude, oc],
      models: [{ value: 'opencode/big-pickle', displayName: 'Big Pickle' }], modelsAccount: 'oc-1',
      draft: { model: null, mode: 'ask', profileId: 'claude-1' }, boot: { status: 'ready', error: null },
    });
    const actions = createActions(createFakeHost({}), store);
    actions.setDraftProfile('oc-1');
    expect(store.getState().draft.model).toBeNull();
    expect(store.getState().draft.switchNote).toMatch(/not offered any more/);
    actions.dispose();
  });
});

import { beforeEach, describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { createActions } from './actions';
import { carryChips, chipsOf } from './draftCarry';
import { draftMemory, resetRestoreMemoryForTests } from './restoreMemory';
import { createIdxStore, type Draft } from './store';
import { usePrefs } from '../theme/prefs';

/** A new chat starts exactly the CLI, mode and model the pickers show, whichever way the draft got to where it is sent from. */
const PROFILES = [makeProfile({ id: 'personal', provider: 'claude' }), makeProfile({ id: 'grok', label: 'Grok', provider: 'grok' })];

function setup(front: string | null, homeIn: string | null | undefined) {
  const store = createIdxStore('w1', {
    activeProjectId: front, windowProjectIds: ['p1'], projects: { p1: makeProject({ id: 'p1', kind: 'repo', name: 'alpha' }) },
    activeSessionByProject: { p1: null }, homeIn, view: 'chat', profiles: PROFILES,
    draft: { model: null, mode: 'ask', profileId: 'personal' },
    boot: { status: 'ready', error: null },
  });
  const host = createFakeHost({
    'session.create': (p) => makeSession({ id: 'new', projectId: p.projectId, kind: p.kind, profileId: p.profileId, permissionMode: p.permissionMode }),
    'session.quickStart': (p) => ({
      project: makeProject({ id: 'q1', kind: 'sandbox', quick: true }),
      session: makeSession({ id: 'quick', projectId: 'q1', profileId: p.profileId ?? 'personal', permissionMode: p.permissionMode }),
    }),
    'session.send': () => undefined,
  });
  return { store, host, actions: createActions(host, store) };
}
const pick = (store: ReturnType<typeof setup>['store'], d: Partial<Draft>) => store.setState((s) => ({ draft: { ...s.draft, ...d } }));
const created = (host: ReturnType<typeof setup>['host'], method: 'session.create' | 'session.quickStart') =>
  host.calls.filter((c) => c.method === method).map((c) => c.params as Record<string, unknown>);

beforeEach(() => {
  resetRestoreMemoryForTests();
  usePrefs.setState({ bypassConfirmed: {}, alwaysBypass: false, trustByProject: {} });
});

describe('carryChips', () => {
  const picked = { profileId: 'grok', model: 'fast', mode: 'plan' as const, chatOptions: { effort: 'high' as const }, modelAgent: undefined };
  const fresh = { profileId: 'personal', model: null, mode: 'ask' as const, chatOptions: undefined, modelAgent: undefined };
  it('keeps every picked chip when the draft moves', () => {
    expect(carryChips(picked, fresh, PROFILES, false)).toEqual(picked);
  });
  it('uses the place defaults when the picked account is gone', () => {
    expect(carryChips({ ...picked, profileId: 'removed' }, fresh, PROFILES, false)).toEqual(fresh);
  });
  it('keeps Bypass only where Bypass was already confirmed', () => {
    expect(carryChips({ ...picked, mode: 'bypass' }, fresh, PROFILES, false).mode).toBe('ask');
    expect(carryChips({ ...picked, mode: 'bypass' }, fresh, PROFILES, true).mode).toBe('bypass');
  });
  it('chipsOf reads only the picker values', () => {
    expect(chipsOf({ profileId: 'grok', model: 'm', mode: 'plan', surface: 'terminal', switchNote: 'x' })).toEqual({ profileId: 'grok', model: 'm', mode: 'plan', chatOptions: undefined, modelAgent: undefined });
  });
});

describe('new chat starts what the pickers show', () => {
  it('the first send on the New chat page goes to the In project with the picked CLI and mode (owner report 20 Nov)', async () => {
    const { store, host, actions } = setup(null, 'p1');
    pick(store, { profileId: 'grok', mode: 'plan' });
    await actions.send({ text: 'hi', attachments: [], mode: 'send' });
    expect(created(host, 'session.create')).toEqual([expect.objectContaining({ projectId: 'p1', profileId: 'grok', kind: 'grok', permissionMode: 'plan', asPicked: true })]);
  });
  it('the In chip moving a draft into a project keeps the picked CLI, mode and model', async () => {
    const { store, actions } = setup(null, null);
    pick(store, { profileId: 'grok', mode: 'plan', model: 'grok-fast' });
    actions.placeNewChat('p1');
    await Promise.resolve(); await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
    expect(store.getState().activeProjectId).toBe('p1');
    expect(store.getState().draft).toMatchObject({ profileId: 'grok', mode: 'plan', model: 'grok-fast' });
  });
  it('the In chip moving a draft to No project keeps the picks, and the chat starts with them', async () => {
    const { store, host, actions } = setup('p1', 'p1');
    pick(store, { profileId: 'grok', mode: 'plan' });
    actions.placeNewChat(null);
    expect(store.getState()).toMatchObject({ activeProjectId: null, draft: { profileId: 'grok', mode: 'plan' } });
    await actions.send({ text: 'hi', attachments: [], mode: 'send' });
    expect(created(host, 'session.quickStart')).toEqual([expect.objectContaining({ profileId: 'grok', permissionMode: 'plan', asPicked: true })]);
  });
  it('a moved draft never carries Bypass into a place that has not confirmed it', () => {
    const { store, actions } = setup('p1', 'p1');
    pick(store, { profileId: 'grok', mode: 'bypass' });
    actions.placeNewChat(null);
    expect(store.getState().draft.mode).not.toBe('bypass');
  });
  it('the In chip takes what is typed with it and empties the place it left', () => {
    const { actions } = setup('p1', 'p1');
    draftMemory.set('', { text: 'old text from an earlier draft', attachments: [] }, true);
    draftMemory.set('p1', { text: 'typed in alpha', attachments: [] }, true);
    actions.placeNewChat(null);
    expect(draftMemory.get('')?.text).toBe('typed in alpha');
    expect(draftMemory.get('p1')).toBeNull();
  });
  it('a chat in a project is created as picked (nothing filled from the CLI last-used memory)', async () => {
    const { store, host, actions } = setup('p1', 'p1');
    pick(store, { profileId: 'grok', mode: 'ask', model: null });
    await actions.send({ text: 'hi', attachments: [], mode: 'send' });
    const [p] = created(host, 'session.create');
    expect(p).toMatchObject({ profileId: 'grok', kind: 'grok', permissionMode: 'ask', asPicked: true });
    expect(p).not.toHaveProperty('model');
  });
});

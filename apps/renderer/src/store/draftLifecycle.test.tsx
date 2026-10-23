import { LIFECYCLE } from '#config';
import { chipModel } from '../composer/models';
import { screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { Composer } from '../composer/Composer';
import { modelForProject } from '../composer/modelPrefs';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { usePrefs } from '../theme/prefs';
import { createActions } from './actions';
import { createIdxStore } from './store';

/** ticket 166: a new chat is a draft until the first send. */
const profiles = [makeProfile({ id: 'personal', label: 'Personal' }), makeProfile({ id: 'gem', label: 'Gem', provider: 'gemini', kind: 'gemini-default' })];
const setup = () => {
  const host = createFakeHost({
    'session.create': (p) => makeSession({ id: 'n1', projectId: p.projectId, profileId: p.profileId, kind: p.kind, ...(p.model ? { model: p.model } : {}), permissionMode: p.permissionMode }),
    'project.open': () => makeProject({ id: 'p1', kind: 'repo' }),
  });
  const store = createIdxStore('w1', {
    activeProjectId: 'p1', windowProjectIds: ['p1', 'p2'], profiles, boot: { status: 'ready', error: null },
    projects: { p1: makeProject({ id: 'p1', kind: 'repo' }), p2: makeProject({ id: 'p2', kind: 'repo' }) },
    draft: { model: null, mode: 'ask', profileId: 'personal' },
  });
  return { host, store, actions: createActions(host, store) };
};
const methods = (host: { calls: Array<{ method: string }> }) => host.calls.map((c) => c.method).filter((m) => m.startsWith('session.') && !m.startsWith('session.messages') && m !== 'session.models' && m !== 'session.commands' && m !== 'session.list');
beforeEach(() => { localStorage.clear(); usePrefs.getState().update({ profileByProject: {}, modeByProject: {}, lastProfileId: null, lastModel: null, lastMode: null }); });

describe('ticket 166: draft lifecycle', () => {
  it('create: New chat opens a blank draft and starts nothing', async () => {
    const { host, store, actions } = setup();
    await actions.newSession();
    expect(store.getState().activeSessionByProject.p1 ?? null).toBeNull();
    expect(methods(host)).toEqual([]);
    expect(Object.keys(store.getState().sessions)).toEqual([]);
  });

  it('edit chips: agent, model and mode change freely, touch no host session, and are remembered per project', async () => {
    const { host, store, actions } = setup();
    await actions.newSession();
    actions.setDraftProfile('gem');
    await actions.setModel('gemini-x');
    await actions.setMode('plan');
    actions.setDraftProfile('personal');
    await actions.setModel('fam-b');
    actions.setDraftProfile('gem');
    expect(methods(host)).toEqual([]);
    expect(store.getState().draft).toMatchObject({ profileId: 'gem', model: 'gemini-x', mode: 'plan' }); // IDX-471: the other agent's model never carries over; Gemini's own remembered pick is what it starts with
    expect(modelForProject('p1', 'gemini')).toBe('gemini-x');
    expect(modelForProject('p1')).toBe('fam-b'); // each agent keeps its own pick
  });

  it('abandon: leaving the draft (another project, another New chat) leaves nothing on the host or in the lists', async () => {
    const { host, store, actions } = setup();
    await actions.newSession();
    actions.setDraftProfile('gem');
    await actions.openProject('p2');
    await actions.openProject('p1');
    await actions.newSession();
    expect(methods(host)).toEqual([]);
    expect(Object.keys(store.getState().sessions)).toEqual([]);
  });

  it('the next New chat starts from the last choice in that project, not from another chat', async () => {
    const { store, actions } = setup();
    await actions.newSession();
    actions.setDraftProfile('gem');
    await actions.setModel('gemini-x');
    await actions.setMode('plan');
    await actions.openProject('p2'); // p2 has no memory of its own: the draft follows the global last
    await actions.openProject('p1');
    await actions.newSession();
    expect(store.getState().draft).toMatchObject({ profileId: 'gem', model: 'gemini-x', mode: 'plan' });
  });

  it('send: one session, created with exactly the chips values', async () => {
    const { host, store, actions } = setup();
    await actions.newSession();
    actions.setDraftProfile('gem');
    await actions.setModel('gemini-x');
    await actions.setMode('plan');
    await actions.send({ text: 'hello', attachments: [], mode: 'send' });
    const creates = host.calls.filter((c) => c.method === 'session.create');
    expect(creates).toHaveLength(1);
    expect(creates[0]?.params).toMatchObject({ projectId: 'p1', profileId: 'gem', kind: 'gemini', model: 'gemini-x', permissionMode: 'plan' });
    expect(host.calls.find((c) => c.method === 'session.send')?.params).toMatchObject({ sessionId: 'n1', text: 'hello' });
    expect(store.getState().activeSessionByProject.p1).toBe('n1');
  });

  it('ticket 176: Claude draft with a remembered model, switched to Gemini, sent: the started chat shows its own model (Auto), and Full access maps to the mode', async () => {
    const { host, store, actions } = setup();
    usePrefs.getState().update({ trustByProject: { p1: 'full' } });
    await actions.openProject('p1');
    await actions.setModel('sonnet'); // Claude's remembered pick in this project
    actions.setDraftProfile('gem');
    expect(store.getState().draft).toMatchObject({ profileId: 'gem', model: null, mode: 'bypass' });
    await actions.send({ text: 'hi', attachments: [], mode: 'send' });
    const params = host.calls.find((c) => c.method === 'session.create')?.params as Record<string, unknown>;
    expect(params).toMatchObject({ kind: 'gemini', permissionMode: 'bypass' });
    expect(params).not.toHaveProperty('model'); // nothing from Claude reaches Gemini
    const s = store.getState();
    expect(chipModel(s)).toBe('auto'); // the draft still says "sonnet" for Claude; the started chat does not read it
    expect(s.draft.model).toBeNull();
  });

  it('persist text: what was typed in the draft is written, comes back on the next mount, and the draft is no chat', async () => {
    const state = { activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', kind: 'repo' }) }, profiles, draft: { model: null, mode: 'ask' as const, profileId: 'personal' } };
    const first = renderWithIdx(<Composer />, { state });
    await first.user.type(screen.getByRole('textbox', { name: 'Message' }), 'half a thou');
    expect(Object.keys(first.store.getState().sessions)).toEqual([]);
    first.unmount(); // a relaunch finds it in storage under the project's key
    expect(JSON.parse(localStorage.getItem(`${LIFECYCLE.draftKeyPrefix}p1`) ?? '{}').v.text).toBe('half a thou');
    renderWithIdx(<Composer />, { state });
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('half a thou');
  });
});

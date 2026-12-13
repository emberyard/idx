import { beforeEach, describe, expect, it } from 'vitest';
import { chatOptionsForProject } from '../composer/chatOptionsPrefs';
import { preferredModel, rememberModel } from '../composer/modelPrefs';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { resolveSurface, rememberSurface, sanitizePrefs, usePrefs } from '../theme/prefs';
import { createActions } from './actions';
import { modeForProject } from './modes';
import { profileForProject, rememberProfile, setProjectDefaultAccount } from './profiles';
import { createIdxStore } from './store';

const personal = makeProfile({ id: 'personal', label: 'Personal', provider: 'claude' });
const work = makeProfile({ id: 'work', label: 'Work', provider: 'claude' });
const profiles = [personal, work];

beforeEach(() => { localStorage.clear(); usePrefs.setState(sanitizePrefs({})); });

describe('ticket 1720: a new chat starts with what was last used on any chat', () => {
  it('model + effort + fast mode chosen in project A beat what project B remembered', async () => {
    // B remembered the old choices first, A was used last.
    rememberModel('B', 'model-y');
    const store = createIdxStore('w1', { activeProjectId: 'B', windowProjectIds: ['A', 'B'], profiles, draft: { model: null, mode: 'ask', profileId: 'personal' }, boot: { status: 'ready', error: null } });
    const actions = createActions(createFakeHost({}), store);
    await actions.setChatOptions({ effort: 'low' });
    await actions.openProject('A').catch(() => undefined);
    store.setState({ activeProjectId: 'A' });
    await actions.setModel('model-x');
    await actions.setChatOptions({ effort: 'high', fastMode: true });
    expect(preferredModel('B')).toBe('model-x');
    expect(preferredModel(null)).toBe('model-x');
    expect(chatOptionsForProject('B')).toEqual({ effort: 'high', fastMode: true });
    expect(chatOptionsForProject(null)).toEqual({ effort: 'high', fastMode: true });
    actions.dispose();
  });

  it('changing the model mid-chat in a running chat is picked up by the next new chat (⌘N)', async () => {
    rememberModel('p1', 'old-model');
    const host = createFakeHost({ 'session.setModel': () => ({}) as never });
    const store = createIdxStore('w1', {
      activeProjectId: 'p1', windowProjectIds: ['p1'], profiles, projects: { p1: makeProject({ id: 'p1' }) },
      sessions: { s1: makeSession({ id: 's1', projectId: 'p1', profileId: 'personal', model: 'old-model' }) },
      activeSessionByProject: { p1: 's1' },
      draft: { model: null, mode: 'ask', profileId: 'personal' }, boot: { status: 'ready', error: null },
    });
    const actions = createActions(host, store);
    await actions.setModel('new-model');
    expect(host.calls.some((c) => c.method === 'session.setModel')).toBe(true);
    expect(preferredModel('p1')).toBe('new-model');
    expect(preferredModel('other')).toBe('new-model');
    actions.dispose();
  });

  it('sending in a running chat writes that chat\'s account, model, mode and effort as the last used', async () => {
    const host = createFakeHost({ 'session.send': () => ({}) as never });
    const store = createIdxStore('w1', {
      activeProjectId: 'p1', windowProjectIds: ['p1'], profiles, projects: { p1: makeProject({ id: 'p1' }) },
      sessions: { s1: makeSession({ id: 's1', projectId: 'p1', profileId: 'work', model: 'sess-model', permissionMode: 'plan', chatOptions: { effort: 'xhigh' } }) },
      activeSessionByProject: { p1: 's1' },
      draft: { model: null, mode: 'ask', profileId: 'personal' }, boot: { status: 'ready', error: null },
    });
    const actions = createActions(host, store);
    const r = await actions.send({ text: 'hello', attachments: [], mode: 'send' });
    expect(r.sent).toBe(true);
    expect(usePrefs.getState()).toMatchObject({ lastProfileId: 'work', lastMode: 'plan' });
    expect(preferredModel('elsewhere')).toBe('sess-model');
    expect(chatOptionsForProject(null)).toEqual({ effort: 'xhigh' });
    expect(profileForProject(profiles, null)).toBe('work');
    expect(modeForProject('elsewhere')).toBe('plan');
    actions.dispose();
  });

  it('account: the last used anywhere wins over the project\'s own memory; a pinned project default still wins', () => {
    rememberProfile('B', 'personal');
    rememberProfile('A', 'work');
    expect(profileForProject(profiles, 'B')).toBe('work');
    expect(profileForProject(profiles, null)).toBe('work');
    setProjectDefaultAccount('B', 'personal');
    expect(profileForProject(profiles, 'B')).toBe('personal');
    expect(profileForProject(profiles, 'A')).toBe('work');
  });

  it('mode: the last used mode wins over a project\'s own; Bypass only travels into a project that confirmed it', () => {
    usePrefs.getState().update({ lastMode: 'plan', modeByProject: { B: 'accept-edits' } });
    expect(modeForProject('B')).toBe('plan');
    usePrefs.getState().update({ lastMode: 'bypass', defaultMode: 'ask', modeByProject: { B: 'accept-edits' } });
    expect(modeForProject('B')).toBe('accept-edits'); // B never confirmed Bypass: falls through to its own memory
    expect(modeForProject(null)).toBe('ask');
    usePrefs.getState().update({ bypassConfirmed: { B: true } });
    expect(modeForProject('B')).toBe('bypass');
  });

  it('surface: "same as last time" follows the last chat or terminal opened anywhere; a project rule still wins', () => {
    rememberSurface('A', 'terminal');
    expect(resolveSurface(usePrefs.getState(), 'B')).toEqual({ surface: 'terminal', source: 'last' });
    expect(resolveSurface(usePrefs.getState(), null).surface).toBe('terminal');
    rememberSurface('B', 'chat');
    expect(resolveSurface(usePrefs.getState(), 'A').surface).toBe('chat');
    usePrefs.getState().update({ chatSurfaceByProject: { A: 'terminal' } });
    expect(resolveSurface(usePrefs.getState(), 'A')).toEqual({ surface: 'terminal', source: 'project' });
  });
});

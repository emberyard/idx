import { describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { usePrefs } from '../theme/prefs';
import { createActions } from './actions';
import { hydrate } from './hydrate';
import { profileForProject, sortProfiles } from './profiles';
import { createIdxStore } from './store';

const gemini = makeProfile({ id: 'gemini', label: 'Gemini', provider: 'gemini' });
const bedrock = makeProfile({ id: 'bedrock', label: 'Bedrock', provider: 'claude' });
const personal = makeProfile({ id: 'personal', label: 'Personal', provider: 'claude' });

describe('profiles', () => {
  it('sorts personal first, then Claude, then others', () => {
    expect(sortProfiles([gemini, bedrock, personal]).map((p) => p.id)).toEqual(['personal', 'bedrock', 'gemini']);
  });

  it('defaults a new session to personal even when the host lists gemini first', async () => {
    const host = createFakeHost({
      'project.list': () => [makeProject({ id: 'p1' })],
      'profile.list': () => [gemini, bedrock, personal],
    });
    const store = createIdxStore('w1');
    await hydrate(host, store);
    expect(store.getState().profiles.map((p) => p.id)).toEqual(['personal', 'bedrock', 'gemini']);
    expect(store.getState().draft.profileId).toBe('personal');
  });

  it('remembers the last-used profile per project (persisted) and restores it on project switch', async () => {
    const host = createFakeHost({ 'session.create': (p) => makeSession({ id: 'new', projectId: p.projectId, profileId: p.profileId }) });
    const store = createIdxStore('w1', {
      activeProjectId: 'p1', windowProjectIds: ['p1', 'p2'], profiles: [personal, bedrock, gemini],
      draft: { model: null, mode: 'ask', profileId: 'personal' }, boot: { status: 'ready', error: null },
    });
    const actions = createActions(host, store);
    actions.setDraftProfile('gemini');
    expect(usePrefs.getState().profileByProject).toEqual({ p1: 'gemini' });
    expect(JSON.parse(localStorage.getItem('idx.prefs') ?? '{}').profileByProject).toEqual({ p1: 'gemini' });

    await actions.openProject('p2');
    expect(store.getState().draft.profileId).toBe('gemini'); // no pick in p2 yet: the last one used anywhere
    actions.setDraftProfile('bedrock');
    await actions.newSession();
    await actions.send({ text: 'hi', attachments: [], mode: 'send' });
    expect(host.calls.find((c) => c.method === 'session.create')?.params).toMatchObject({ projectId: 'p2', profileId: 'bedrock' });

    await actions.openProject('p1');
    expect(store.getState().draft.profileId).toBe('bedrock'); // ticket 1720: the account last used on any chat, not p1's own memory
    expect(profileForProject([personal], 'p1')).toBe('personal'); // a vanished profile falls back
  });
});

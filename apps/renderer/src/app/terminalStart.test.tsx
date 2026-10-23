import { afterEach, describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { createIdxStore } from '../store/store';
import { createActions } from '../store/actions';
import { DEFAULT_PREFS, usePrefs } from '../theme/prefs';

const claude = makeProfile();
const gem = makeProfile({ id: 'gem', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' });
const grok = makeProfile({ id: 'grok', label: 'Grok', provider: 'grok', kind: 'grok-default' });
const cur = makeProfile({ id: 'cur', label: 'Cursor', provider: 'cursor', kind: 'cursor-default' });
const base = (profileId: string) => ({
  profiles: [claude, gem, grok, cur], draft: { model: null, mode: 'ask' as const, profileId }, activeProjectId: 'p1', windowProjectIds: ['p1'],
  projects: { p1: makeProject({ id: 'p1', kind: 'repo' }) },
});
const creates = (c: { calls: Array<{ method: string; params?: unknown }> }) => c.calls.filter((x) => x.method === 'session.create');
afterEach(() => { usePrefs.getState().update({ ...DEFAULT_PREFS }); });

describe('ticket 476: New chat in terminal (⌥⌘T) for Grok and Cursor', () => {
  it('opens on the CLI last started in a terminal, creates nothing, and does not change the project chat CLI', async () => {
    usePrefs.getState().update({ lastTerminalProfileId: 'grok' });
    const client = createFakeHost({});
    const store = createIdxStore('w1', base('personal'));
    const actions = createActions(client, store);
    await actions.newTerminalChat();
    expect(store.getState().draft).toMatchObject({ surface: 'terminal', profileId: 'grok' });
    expect(creates(client)).toHaveLength(0);
    expect(usePrefs.getState().profileByProject).toEqual({});
    actions.dispose();
  });

  it('with no terminal start yet it keeps a capable draft CLI, and a Gemini draft moves to Claude (Gemini has no terminal chat)', async () => {
    const client = createFakeHost({});
    const a = createActions(client, createIdxStore('w1', base('cur')));
    const s1 = createIdxStore('w1', base('cur')); const a1 = createActions(client, s1);
    await a1.newTerminalChat();
    expect(s1.getState().draft.profileId).toBe('cur');
    const s2 = createIdxStore('w1', base('gem')); const a2 = createActions(client, s2);
    await a2.newTerminalChat();
    expect(s2.getState().draft).toMatchObject({ surface: 'terminal', profileId: 'personal' });
    a.dispose(); a1.dispose(); a2.dispose();
  });

  for (const [id, kind] of [['grok', 'grok'], ['cur', 'cursor']] as const) {
    it(`Start creates one deferred ${kind} session with the chips' mode and remembers it as the terminal CLI only`, async () => {
      const client = createFakeHost({ 'session.create': (p) => makeSession({ id: 'n1', projectId: p.projectId, kind: p.kind, profileId: p.profileId }) });
      const store = createIdxStore('w1', base(id));
      const actions = createActions(client, store);
      await actions.newTerminalChat();
      await actions.startTerminal();
      expect(creates(client)).toHaveLength(1);
      expect(creates(client)[0]?.params).toMatchObject({ projectId: 'p1', kind, profileId: id, deferStart: true });
      expect(store.getState().terminals.p1).toHaveLength(1);
      expect(usePrefs.getState().lastTerminalProfileId).toBe(id);
      expect(usePrefs.getState().profileByProject.p1).toBeUndefined(); // D4: not the project's chat CLI
      actions.dispose();
    });
  }

  it('a plain new chat on a Grok draft is still a chat-view draft, never a terminal one', async () => {
    const client = createFakeHost({});
    const store = createIdxStore('w1', base('grok'));
    const actions = createActions(client, store);
    await actions.newSession();
    expect(store.getState().draft.surface).toBeUndefined();
    actions.dispose();
  });
});

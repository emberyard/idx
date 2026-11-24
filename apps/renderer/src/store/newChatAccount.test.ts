import { AGENT_PRESENCE } from '#config';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Profile } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject } from '../test/fixtures';
import { sanitizePrefs, usePrefs } from '../theme/prefs';
import { hydrate } from './hydrate';
import { newChatAccount, profileForProject } from './profiles';
import { createIdxStore } from './store';

/**
 * Ticket 1384: the agent a new chat starts on is never one that is missing on this Mac. The last one used was Codex, then Codex was
 * uninstalled (the host marks its account `available: false`): the new chat starts on an agent that runs, and the composer says so once.
 */
const claude = makeProfile({ id: 'personal', label: 'Personal' });
const gemini = makeProfile({ id: 'gm', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' });
const codex = (extra: Partial<Profile> = {}) => makeProfile({ id: 'cx', label: 'Codex', provider: 'codex' as never, kind: 'codex-default' as never, ...extra });

beforeEach(() => usePrefs.setState(sanitizePrefs({})));

describe('the account a new chat starts on', () => {
  it('skips the last-used agent when it is gone, and names it', () => {
    usePrefs.getState().update({ lastProfileId: 'cx' });
    const list = [claude, gemini, codex({ available: false })];
    expect(profileForProject(list, 'p1')).toBe('personal');
    const r = newChatAccount(list, 'p1');
    expect(r.id).toBe('personal');
    expect(r.gone?.id).toBe('cx');
  });
  it('keeps the last-used agent while it is there (or not looked at yet)', () => {
    usePrefs.getState().update({ lastProfileId: 'cx' });
    expect(newChatAccount([claude, codex()], 'p1')).toEqual({ id: 'cx' });
  });
  it('a pinned project default on a gone agent falls through too; Claude gone leaves Gemini', () => {
    usePrefs.getState().update({ defaultAccountByProject: { p1: 'cx' } });
    expect(profileForProject([claude, gemini, codex({ available: false })], 'p1')).toBe('personal');
    expect(profileForProject([{ ...claude, available: false }, gemini], 'p1')).toBe('gm');
  });
});

describe('a new chat in front when its agent goes missing', () => {
  it('profiles.changed moves the draft to an agent that runs, with one line saying why', async () => {
    usePrefs.getState().update({ lastProfileId: 'cx' });
    const host = createFakeHost({ 'profile.list': () => [claude, gemini, codex()], 'project.list': () => [makeProject({ id: 'p1', kind: 'repo' })], 'window.list': () => [] } as never);
    const store = createIdxStore('w1');
    const off = await hydrate(host, store);
    store.setState({ draft: { ...store.getState().draft, profileId: 'cx' } });
    host.emit('profiles.changed', { profiles: [claude, gemini, codex({ available: false })] });
    expect(store.getState().draft.profileId).toBe('personal');
    expect(store.getState().draft.switchNote).toBe(AGENT_PRESENCE.fellBack('Codex', 'Claude'));
    expect(store.getState().profiles.find((p) => p.id === 'cx')?.available).toBe(false);
    off();
  });
  it('profiles.changed for an agent that is not in front changes nothing else', async () => {
    const host = createFakeHost({ 'profile.list': () => [claude, codex()], 'project.list': () => [], 'window.list': () => [] } as never);
    const store = createIdxStore('w1');
    const off = await hydrate(host, store);
    store.setState({ draft: { ...store.getState().draft, profileId: 'personal', switchNote: undefined } });
    host.emit('profiles.changed', { profiles: [claude, codex({ available: false })] });
    expect(store.getState().draft.profileId).toBe('personal');
    expect(store.getState().draft.switchNote).toBeUndefined();
    off();
  });
});

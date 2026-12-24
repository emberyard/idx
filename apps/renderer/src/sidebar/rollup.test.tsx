import { describe, expect, it } from 'vitest';
import { makeProject, makeSession } from '../test/fixtures';
import { attentionByProject, chatAttention, rollupOf } from '../store/attention';
const now = Date.now();
const ready = { recentLoad: { status: 'ready' as const, error: null } };
const projects = {
  p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo', path: '/code/idx', lastOpenedAt: 30, quick: false }),
  p2: makeProject({ id: 'p2', name: 'website', kind: 'repo', path: '/code/website', lastOpenedAt: 20, quick: false }),
  p3: makeProject({ id: 'p3', name: 'notes', kind: 'repo', path: '/code/notes', lastOpenedAt: 10, quick: false }),
};
const sessions = {
  a: makeSession({ id: 'a', projectId: 'p1', title: 'Fix login', lastEventAt: now - 1000 }),
  b: makeSession({ id: 'b', projectId: 'p2', title: 'Hero copy', lastEventAt: now - 5000 }),
  c: makeSession({ id: 'c', projectId: 'p3', title: 'Meeting notes', lastEventAt: now - 2000 }),
  d: makeSession({ id: 'd', projectId: 'p3', title: 'Agenda', lastEventAt: now - 3000 }),
};
const state = { ...ready, projects, sessions, activeProjectId: 'p1', windowProjectIds: ['p1', 'p2', 'p3'], activeSessionByProject: { p1: 'a' } };

describe('rollupOf / attentionByProject', () => {
  const st = (state: 'needs_you' | 'running' | 'parked' | 'new_reply' | 'quiet') => ({ state });
  it('needs you wins, then new reply, then nothing; running, parked and quiet add nothing', () => {
    expect(rollupOf([st('new_reply'), st('needs_you'), st('new_reply')])).toMatchObject({ state: 'needs_you', count: 1 });
    expect(rollupOf([st('new_reply'), st('running'), st('new_reply')])).toMatchObject({ state: 'new_reply', count: 2 });
    expect(rollupOf([st('running'), st('parked'), st('quiet')])).toBeNull();
    expect(rollupOf([])).toBeNull();
  });
  it('reads the same facts as a chat row: a parked or working chat with an unread reply shows no dot, so neither does its project', () => {
    const s = { a: makeSession({ id: 'a', projectId: 'p1' }), w: makeSession({ id: 'w', projectId: 'p1', status: 'working' }), z: makeSession({ id: 'z', projectId: 'p1', archived: true }) };
    const by = attentionByProject({ sessions: s, pendingArchive: {}, waiting: new Map(), unread: new Set(['a', 'w', 'z']), parked: { a: 1 } });
    expect(by.get('p1')!.map((x) => x.state)).toEqual(['parked', 'running']);
    expect(chatAttention({ session: s.a, unread: true, parked: false }).state).toBe('new_reply');
  });
});


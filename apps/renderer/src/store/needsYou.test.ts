import { describe, expect, it } from 'vitest';
import { makeAttention, makePermission, makeProject, makeSession } from '../test/fixtures';
import { isProjectBusy, projectInfos, projectSummary, windowTitle } from './selectors';
import { nextWaiting, prevWaiting, waitingByProject, waitingChats, waitingCount } from './needsYou';

// IDX-410: these tests pin the ONE definition of "waiting for you"; every surface reads it.
const base = {
  projects: { p1: makeProject({ id: 'p1', name: 'alpha', kind: 'repo' }), p2: makeProject({ id: 'p2', name: 'beta', kind: 'repo' }) },
  sessions: {
    a: makeSession({ id: 'a', projectId: 'p1', status: 'idle' }),
    b: makeSession({ id: 'b', projectId: 'p1', status: 'error' }),
    c: makeSession({ id: 'c', projectId: 'p2', status: 'idle' }),
    d: makeSession({ id: 'd', projectId: 'p2', status: 'done' }),
  },
  pendingArchive: {},
  permissions: {},
};

describe('what waits on you', () => {
  it('an urgent attention item (permission, question, error) on a listed chat', () => {
    const attention = [makeAttention({ sessionId: 'a', projectId: 'p1', kind: 'permission', since: 3 }), makeAttention({ sessionId: 'b', projectId: 'p1', kind: 'error', since: 1 }), makeAttention({ sessionId: 'c', projectId: 'p2', kind: 'question', since: 2 })];
    expect(waitingChats({ ...base, attention }).map((w) => [w.sessionId, w.cause])).toEqual([['b', 'error'], ['c', 'question'], ['a', 'permission']]);
  });
  it('IDX-1481: a question asked with the question tool waits on you even in Run without asking; the same question as plain reply text does not', () => {
    // The working rule "Do not interrupt with questions" relies on this: the card is what Needs you, the Dock badge and banners count.
    const sessions = { ...base.sessions, r: makeSession({ id: 'r', projectId: 'p1', status: 'working', permissionMode: 'bypassPermissions' } as never), t: makeSession({ id: 't', projectId: 'p1', status: 'done' }) };
    const permissions = { r: [makePermission({ id: 'q1', sessionId: 'r', ts: 7, tool: 'AskUserQuestion', isQuestion: true, input: { questions: [] } })] };
    // 't' ended its reply with "Which port should I use?": a finished reply (IDX-101), never parsed.
    const attention = [makeAttention({ sessionId: 't', projectId: 'p1', kind: 'done', since: 6 })];
    expect(waitingChats({ ...base, sessions, attention, permissions }).map((w) => [w.sessionId, w.cause])).toEqual([['r', 'question']]);
  });
  it('a pending request counts even before the host reports attention', () => {
    const permissions = { a: [makePermission({ id: 'r1', sessionId: 'a', ts: 5 })] };
    expect(waitingChats({ ...base, attention: [], permissions }).map((w) => w.sessionId)).toEqual(['a']);
  });
  it('a status with no item behind it never counts: a dismissed error clears from the count', () => {
    const state = { ...base, attention: [makeAttention({ sessionId: 'b', projectId: 'p1', kind: 'error' })] };
    expect(waitingCount(state)).toBe(1);
    expect(waitingCount({ ...state, attention: [] })).toBe(0); // dismissed: status stays 'error', the count does not
  });
  it('IDX-1159: a chat whose status is needs_you waits on you even with no item and no request (never drawn idle); once the status moves on it stops', () => {
    const sessions = { g: makeSession({ id: 'g', projectId: 'p1', status: 'needs_you' }) };
    const w = waitingChats({ ...base, sessions, attention: [] });
    expect(w.map((x) => [x.sessionId, x.cause])).toEqual([['g', 'question']]);
    expect(waitingCount({ ...base, sessions: { g: { ...sessions.g, status: 'idle' } }, attention: [] })).toBe(0);
    expect(waitingCount({ ...base, sessions: { g: { ...sessions.g, archived: true } }, attention: [] })).toBe(0);
  });
  it('IDX-1159: a chat whose status is needs_you waits on you even with no item and no request (never drawn idle); once the status moves on it stops', () => {
    const sessions = { g: makeSession({ id: 'g', projectId: 'p1', status: 'needs_you' }) };
    const w = waitingChats({ ...base, sessions, attention: [] });
    expect(w.map((x) => [x.sessionId, x.cause])).toEqual([['g', 'question']]);
    expect(waitingCount({ ...base, sessions: { g: { ...sessions.g, status: 'idle' } }, attention: [] })).toBe(0);
    expect(waitingCount({ ...base, sessions: { g: { ...sessions.g, archived: true } }, attention: [] })).toBe(0);
  });
  it('ticket 822: a working chat in Bypass with a failed step, a stale error item and no request is not waiting; a pending request still is', () => {
    const sessions = { w: makeSession({ id: 'w', projectId: 'p1', status: 'working', permissionMode: 'bypass' }) };
    const attention = [makeAttention({ sessionId: 'w', projectId: 'p1', kind: 'error' }), makeAttention({ sessionId: 'w', projectId: 'p1', kind: 'permission' })];
    expect(waitingCount({ ...base, sessions, attention })).toBe(0);
    expect(waitingCount({ ...base, sessions, attention: [], permissions: { w: [makePermission({ id: 'r1', sessionId: 'w', ts: 5 })] } })).toBe(1);
    expect(waitingCount({ ...base, sessions: { w: { ...sessions.w, status: 'error' } }, attention })).toBe(1); // stopped on the error: Dismiss / Retry are there
  });
  it('a finished reply (done) never waits on you', () => {
    expect(waitingCount({ ...base, attention: [makeAttention({ sessionId: 'd', projectId: 'p2', kind: 'done' })] })).toBe(0);
  });
  it('archived, mid-Undo and shell chats never count', () => {
    const sessions = { ...base.sessions, x: makeSession({ id: 'x', projectId: 'p1', archived: true }), y: makeSession({ id: 'y', projectId: 'p1' }), z: makeSession({ id: 'z', projectId: 'p1', kind: 'shell' }) };
    const attention = ['x', 'y', 'z'].map((id) => makeAttention({ sessionId: id, projectId: 'p1', kind: 'permission' }));
    expect(waitingCount({ ...base, sessions, attention, pendingArchive: { y: true } })).toBe(0);
  });
  it('an item for a chat the app does not know cannot be opened, so it is not counted', () => {
    expect(waitingCount({ ...base, attention: [makeAttention({ sessionId: 'ghost', projectId: 'p1', kind: 'permission' })] })).toBe(0);
  });
  it('the unit is the chat: three requests and an item in one chat are one', () => {
    const permissions = { a: [1, 2, 3].map((n) => makePermission({ id: `r${n}`, sessionId: 'a', ts: n })) };
    const state = { ...base, permissions, attention: [makeAttention({ sessionId: 'a', projectId: 'p1', kind: 'permission' })] };
    expect(waitingCount(state)).toBe(1);
    expect(waitingChats(state)[0]!.requests.map((r) => r.id)).toEqual(['r3', 'r2', 'r1']); // newest request first
  });
  it('cycles oldest first and wraps; nothing waiting = null', () => {
    const attention = [makeAttention({ sessionId: 'a', projectId: 'p1', kind: 'permission', since: 3 }), makeAttention({ sessionId: 'c', projectId: 'p2', kind: 'question', since: 2 })];
    expect(nextWaiting({ ...base, attention }, null)?.sessionId).toBe('c');
    expect(nextWaiting({ ...base, attention }, 'c')?.sessionId).toBe('a');
    expect(nextWaiting({ ...base, attention }, 'a')?.sessionId).toBe('c');
    expect(nextWaiting({ ...base, attention: [] }, null)).toBeNull();
    expect(prevWaiting({ ...base, attention }, null)?.sessionId).toBe('a');
    expect(prevWaiting({ ...base, attention }, 'c')?.sessionId).toBe('a');
    expect(prevWaiting({ ...base, attention }, 'a')?.sessionId).toBe('c');
    expect(prevWaiting({ ...base, attention: [] }, null)).toBeNull();
  });
});

describe('every surface agrees (sidebar badge, tab, Projects page, rail, window title)', () => {
  it('shows the same number and the same chats everywhere, with a status-only leftover in the mix', () => {
    const attention = [
      makeAttention({ sessionId: 'a', projectId: 'p1', kind: 'permission' }),
      makeAttention({ sessionId: 'c', projectId: 'p2', kind: 'question' }),
      makeAttention({ sessionId: 'd', projectId: 'p2', kind: 'done' }),
    ];
    const state = { ...base, attention, permissions: { a: [makePermission({ id: 'r1', sessionId: 'a' })] } };
    // 'b' is status 'error' with its item dismissed: nowhere.
    expect(waitingCount(state)).toBe(2);
    expect(projectSummary(state, base.projects.p1).waiting).toBe(1);
    expect(projectSummary(state, base.projects.p2).waiting).toBe(1);
    expect(projectInfos(state).map((i) => [i.project.id, i.waiting]).sort()).toEqual([['p1', 1], ['p2', 1]]);
    expect(Object.fromEntries(waitingByProject(state))).toEqual({ p1: 1, p2: 1 });
    expect(isProjectBusy(state as never, 'p1')).toBe('needs_you');
    expect(isProjectBusy(state as never, 'p2')).toBe('needs_you');
    // IDX-577: the window title is the same number as the rail (a finished unread reply is not waiting), whatever projects the window holds.
    const title = (ids: string[]) => windowTitle({ ...state, activeProjectId: 'p1', activeSessionByProject: {}, windowProjectIds: ids }, 'App');
    expect(title(['p1', 'p2'])).toMatch(/^\(2\) alpha/);
    expect(title(['p1'])).toMatch(/^\(2\) alpha/);
  });
});

describe('IDX-1644: a chat a restart cut off and did not carry on waits for you', () => {
  const held = (id: string, h: string, status = 'idle') => makeSession({ id, projectId: 'p1', status, restartInterrupt: { at: 9, was: 'working', held: h } } as never);
  it('counts for every reason except off, stopped by you and a limit wait; never while working', () => {
    const sessions = { ...base.sessions, l: held('l', 'app-loop'), f: held('f', 'failed'), o: held('o', 'off'), s: held('s', 'stopped'), m: held('m', 'limit'), w: held('w', 'app-loop', 'working') };
    expect(waitingChats({ ...base, sessions, attention: [] }).map((w) => [w.sessionId, w.cause]).sort()).toEqual([['f', 'error'], ['l', 'error']]);
  });
});

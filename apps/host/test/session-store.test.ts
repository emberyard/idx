import { afterEach, describe, expect, it } from 'vitest';
import { GEMINI_TERMINAL } from '@idx/protocol/config';
import { methods } from '@idx/protocol/schemas';
import { SessionStore } from '../src/sessions/session-store.js';
import { makeTestEnv, seedProject, sessionFixture, type TestEnv } from './helpers.js';

let env: TestEnv;
afterEach(() => env.cleanup());

function setup(): SessionStore {
  env = makeTestEnv();
  seedProject(env.deps.db, 'p1');
  seedProject(env.deps.db, 'p2', '/tmp/p2');
  return new SessionStore(env.deps.db);
}

describe('SessionStore sessions', () => {
  it('round-trips and omits null optionals', () => {
    const store = setup();
    store.insertSession(sessionFixture());
    expect(store.getSession('s1')).toEqual(sessionFixture());
    store.insertSession(sessionFixture({ id: 's2', providerSessionId: 'prov', model: 'default', permissionMode: 'plan' }));
    expect(store.getSession('s2')).toMatchObject({ providerSessionId: 'prov', model: 'default', permissionMode: 'plan' });
  });

  it('patches only given keys and writes NULL for explicit undefined', () => {
    const store = setup();
    store.insertSession(sessionFixture({ lastError: 'x', model: 'm' }));
    const s = store.updateSession('s1', { status: 'error', lastError: undefined, archived: true });
    expect(s.status).toBe('error');
    expect(s.archived).toBe(true);
    expect(s.model).toBe('m');
    expect('lastError' in s).toBe(false);
  });

  it('filters, orders and picks recent resumable sessions', () => {
    const store = setup();
    store.insertSession(sessionFixture({ id: 'a', lastEventAt: 10, providerSessionId: 'pa' }));
    store.insertSession(sessionFixture({ id: 'b', lastEventAt: 30, providerSessionId: 'pb', projectId: 'p2' }));
    store.insertSession(sessionFixture({ id: 'c', lastEventAt: 20 }));
    store.insertSession(sessionFixture({ id: 'd', lastEventAt: 40, providerSessionId: 'pd', archived: true }));
    store.insertSession(sessionFixture({ id: 'e', lastEventAt: 50, providerSessionId: 'pe', kind: 'shell' }));
    expect(store.listSessions({}).map((s) => s.id)).toEqual(['e', 'b', 'c', 'a']);
    expect(store.listSessions({ projectId: 'p1', includeArchived: true }).map((s) => s.id)).toEqual(['e', 'd', 'c', 'a']);
    expect(store.recentResumable('claude', 8).map((s) => s.id)).toEqual(['b', 'a']);
    expect(store.recentResumable('claude', 1).map((s) => s.id)).toEqual(['b']);
  });
});

describe('SessionStore messages and permissions', () => {
  it('upserts messages keeping the first ts and pages newest-first', () => {
    const store = setup();
    store.insertSession(sessionFixture());
    store.upsertMessage({ id: 'm1', sessionId: 's1', role: 'assistant', parts: [{ type: 'text', text: 'he' }], ts: 5 });
    const m = store.upsertMessage({ id: 'm1', sessionId: 's1', role: 'assistant', parts: [{ type: 'text', text: 'hello' }], ts: 9 });
    expect(m).toEqual({ id: 'm1', sessionId: 's1', role: 'assistant', parts: [{ type: 'text', text: 'hello' }], ts: 5 });
    for (let i = 0; i < 5; i++) store.upsertMessage({ id: `n${i}`, sessionId: 's1', role: 'user', parts: [], ts: 10 + i });
    expect(store.listMessages('s1', { limit: 3 }).map((x) => x.id)).toEqual(['n2', 'n3', 'n4']);
    expect(store.listMessages('s1', { beforeTs: 12, limit: 10 }).map((x) => x.id)).toEqual(['m1', 'n0', 'n1']);
  });

  it('IDX-941: a context reading moves to the newest time so a long chat history page still holds it', () => {
    const store = setup();
    store.insertSession(sessionFixture());
    store.upsertMessage({ id: 'gemini-context', sessionId: 's1', role: 'system', parts: [{ type: 'context', usedTokens: 1, maxTokens: 10, percentage: 10 }], ts: 1 });
    for (let i = 0; i < 5; i++) store.upsertMessage({ id: `n${i}`, sessionId: 's1', role: 'user', parts: [], ts: 10 + i });
    const m = store.upsertMessage({ id: 'gemini-context', sessionId: 's1', role: 'system', parts: [{ type: 'context', usedTokens: 5, maxTokens: 10, percentage: 50 }], ts: 99 });
    expect(m.ts).toBe(99);
    expect(store.listMessages('s1', { limit: 2 }).map((x) => x.id)).toContain('gemini-context');
  });

  it('IDX-943: each Gemini chat keeps its own context reading (live 4 Nov: one shared id was refused for every chat but the first)', () => {
    const store = setup();
    store.insertSession(sessionFixture());
    store.insertSession(sessionFixture({ id: 's2' }));
    const reading = (sessionId: string, used: number) => ({ id: `${GEMINI_TERMINAL.contextMessageId}:${sessionId}`, sessionId, role: 'system' as const, parts: [{ type: 'context' as const, usedTokens: used, maxTokens: 10, percentage: used * 10 }], ts: used });
    store.upsertMessage(reading('s1', 1));
    expect(() => store.upsertMessage(reading('s2', 2))).not.toThrow();
    expect(() => store.upsertMessage({ ...reading('s2', 3), id: GEMINI_TERMINAL.contextMessageId })).not.toThrow();
    expect(() => store.upsertMessage({ ...reading('s1', 4), id: GEMINI_TERMINAL.contextMessageId })).toThrow(/collision/);
    expect(store.listMessages('s2', { limit: 5 }).map((x) => x.id)).toContain(`${GEMINI_TERMINAL.contextMessageId}:s2`);
  });

  it('pages bottom-first in exact pages with a (ts, insertion order) cursor; equal timestamps never skip or repeat', () => {
    const store = setup();
    store.insertSession(sessionFixture());
    // 7 messages, ts collide across page boundaries: [1,2,2,2,2,3,4]
    const ts = [1, 2, 2, 2, 2, 3, 4];
    ts.forEach((t, i) => store.upsertMessage({ id: `x${i}`, sessionId: 's1', role: 'user', parts: [], ts: t }));
    const page1 = store.listMessages('s1', { limit: 3 });
    expect(page1.map((x) => x.id)).toEqual(['x4', 'x5', 'x6']);
    const page2 = store.listMessages('s1', { beforeTs: page1[0]!.ts, beforeId: page1[0]!.id, limit: 3 });
    expect(page2.map((x) => x.id)).toEqual(['x1', 'x2', 'x3']);
    const page3 = store.listMessages('s1', { beforeTs: page2[0]!.ts, beforeId: page2[0]!.id, limit: 3 });
    expect(page3.map((x) => x.id)).toEqual(['x0']);
    expect([...page3, ...page2, ...page1].map((x) => x.id)).toEqual(ts.map((_, i) => `x${i}`));
  });

  it('a cursor id from another session (or unknown) falls back to ts only', () => {
    const store = setup();
    store.insertSession(sessionFixture());
    [1, 2, 3].forEach((t, i) => store.upsertMessage({ id: `y${i}`, sessionId: 's1', role: 'user', parts: [], ts: t }));
    expect(store.listMessages('s1', { beforeTs: 3, beforeId: 'nope', limit: 10 }).map((x) => x.id)).toEqual(['y0', 'y1']);
  });

  it('copies messages to a fork with new ids', () => {
    const store = setup();
    store.insertSession(sessionFixture());
    store.insertSession(sessionFixture({ id: 's2' }));
    store.upsertMessage({ id: 'm1', sessionId: 's1', role: 'user', parts: [{ type: 'text', text: 'hi' }], ts: 5 });
    store.copyMessages('s1', 's2');
    expect(store.listMessages('s2', { limit: 10 })).toEqual([{ id: 's2:m1', sessionId: 's2', role: 'user', parts: [{ type: 'text', text: 'hi' }], ts: 5 }]);
  });

  it('tracks pending and resolved permissions', () => {
    const store = setup();
    store.insertSession(sessionFixture());
    store.insertPermission({ id: 'x', sessionId: 's1', tool: 'Bash', input: { cmd: 'ls' }, ts: 1 });
    store.insertPermission({ id: 'y', sessionId: 's1', tool: 'Edit', input: null, suggestions: ['a'], ts: 2 });
    expect(store.pendingPermissions('s1').map((p) => p.id)).toEqual(['x', 'y']);
    expect(store.resolvePermission('x', 'always')).toMatchObject({ id: 'x', resolvedAs: 'always', input: { cmd: 'ls' } });
    expect(store.pendingPermissions('s1').map((p) => p.id)).toEqual(['y']);
    expect(store.getPermission('y')).toEqual({ id: 'y', sessionId: 's1', tool: 'Edit', input: null, suggestions: ['a'], ts: 2 });
  });

  it('attaches a checkpoint to a message and keeps it across upserts; forks do not inherit it', () => {
    const store = setup();
    store.insertSession(sessionFixture());
    store.insertSession(sessionFixture({ id: 's2' }));
    store.upsertMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [], ts: 5 });
    expect(store.setCheckpoint('u1', 'cp1')?.checkpointId).toBe('cp1');
    expect(store.setCheckpoint('missing', 'cp2')).toBeUndefined();
    expect(store.upsertMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [{ type: 'text', text: 'x' }], ts: 6 }).checkpointId).toBe('cp1');
    store.copyMessages('s1', 's2');
    expect('checkpointId' in store.listMessages('s2', { limit: 1 })[0]!).toBe(false);
  });

  it('round-trips driver permission detail and the cancelled resolution', () => {
    const store = setup();
    store.insertSession(sessionFixture());
    const rich = { id: 'q', sessionId: 's1', tool: 'AskUserQuestion', input: {}, ts: 1, toolUseId: 'tu', title: 'Pick one', allowAlways: false, defaultToNo: false, isQuestion: true };
    store.insertPermission(rich);
    expect(store.getPermission('q')).toEqual(rich);
    expect(store.resolvePermission('q', 'cancelled').resolvedAs).toBe('cancelled');
  });
});


describe('SessionStore full-text search (audit Later)', () => {
  const text = (t: string) => ({ type: 'text' as const, text: t });
  it('matches user and assistant text case-insensitively, newest first, one hit per message, with a snippet', () => {
    const store = setup();
    store.insertSession(sessionFixture({ id: 'a' }));
    store.insertSession(sessionFixture({ id: 'b', projectId: 'p2' }));
    store.upsertMessage({ id: 'm1', sessionId: 'a', role: 'user', parts: [text('Please add RETRY logic to the uploader')], ts: 10 });
    store.upsertMessage({ id: 'm2', sessionId: 'b', role: 'assistant', parts: [text('Done. '), text(`${'x'.repeat(80)} retry with backoff ${'y'.repeat(80)}`)], ts: 20 });
    store.upsertMessage({ id: 'm3', sessionId: 'a', role: 'assistant', parts: [{ type: 'thinking', text: 'retry in thinking only' }, { type: 'tool_use', id: 't', name: 'Bash', input: { command: 'retry' } }], ts: 30 });
    store.upsertMessage({ id: 'm4', sessionId: 'a', role: 'system', parts: [text('retry from system')], ts: 40 });
    const hits = store.searchMessages('retry', { limit: 10, radius: 10 });
    expect(hits.map((h) => h.messageId)).toEqual(['m2', 'm1']);
    expect(hits[0]).toMatchObject({ sessionId: 'b', projectId: 'p2', role: 'assistant', ts: 20 });
    const h = hits[0]!;
    expect(h.snippet).toBe('…xxxxxxxxx retry with back…');
    expect(h.snippet.slice(h.matchStart, h.matchStart + h.matchLength)).toBe('retry');
    expect(hits[1]!.snippet.slice(hits[1]!.matchStart, hits[1]!.matchStart + hits[1]!.matchLength)).toBe('RETRY');
    expect(store.searchMessages('retry', { limit: 1, radius: 10 }).map((x) => x.messageId)).toEqual(['m2']);
  });
  it('skips archived sessions and sessions of archived projects; LIKE wildcards are literal', () => {
    const store = setup();
    store.insertSession(sessionFixture({ id: 'a' }));
    store.insertSession(sessionFixture({ id: 'b', archived: true }));
    store.insertSession(sessionFixture({ id: 'c', projectId: 'p2' }));
    store.upsertMessage({ id: 'm1', sessionId: 'a', role: 'user', parts: [text('100% done_now')], ts: 1 });
    store.upsertMessage({ id: 'm2', sessionId: 'b', role: 'user', parts: [text('100% done_now')], ts: 2 });
    store.upsertMessage({ id: 'm3', sessionId: 'c', role: 'user', parts: [text('100% done_now')], ts: 3 });
    store.upsertMessage({ id: 'm4', sessionId: 'a', role: 'user', parts: [text('1000 doneXnow')], ts: 4 });
    env.deps.db.prepare('UPDATE projects SET archived = 1 WHERE id = ?').run('p2');
    expect(store.searchMessages('0% done_', { limit: 10, radius: 10 }).map((x) => x.messageId)).toEqual(['m1']);
  });
});

describe('SessionStore preview (IDX-76)', () => {
  it('backfills a preview from the first user text on list, stores it, and leaves chats without a prompt unset', () => {
    const store = setup();
    store.insertSession(sessionFixture({ id: 'a', title: 'hi' }));
    store.insertSession(sessionFixture({ id: 'b', title: 'hi' }));
    store.upsertMessage({ id: 'm0', sessionId: 'a', role: 'assistant', parts: [{ type: 'text', text: 'ignored' }], ts: 1 });
    store.upsertMessage({ id: 'm1', sessionId: 'a', role: 'user', parts: [{ type: 'text', text: '  fix   the\nlogin bug ' }], ts: 2 });
    store.upsertMessage({ id: 'm2', sessionId: 'a', role: 'user', parts: [{ type: 'text', text: 'later' }], ts: 3 });
    const list = store.listSessions({});
    expect(list.find((x) => x.id === 'a')?.preview).toBe('fix the login bug');
    expect('preview' in list.find((x) => x.id === 'b')!).toBe(false);
    expect(store.getSession('a')?.preview).toBe('fix the login bug');
  });

  it('setPreview collapses whitespace and cuts long prompts', () => {
    const store = setup();
    store.insertSession(sessionFixture({ id: 'a' }));
    store.setPreview('a', `hello ${'word '.repeat(100)}`);
    const p = store.getSession('a')!.preview!;
    expect(p.startsWith('hello word')).toBe(true);
    expect(p.endsWith('…')).toBe(true);
    store.setPreview('a', '   ');
    expect(store.getSession('a')!.preview).toBe(p);
  });
});

describe('IDX-80: a context reading with missing numbers never breaks loading the chat', () => {
  it('drops the malformed part on read; the page still validates as a session.messages result', () => {
    const store = setup();
    store.insertSession(sessionFixture());
    store.upsertMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [{ type: 'text', text: 'hi' }], ts: 1 });
    // What an older build stored: NaN numbers serialise to null.
    store.upsertMessage({ id: 'context:r1', sessionId: 's1', role: 'system', ts: 2,
      parts: [{ type: 'context', usedTokens: Number.NaN, maxTokens: Number.NaN, percentage: Number.NaN }] });
    store.upsertMessage({ id: 'a1', sessionId: 's1', role: 'assistant', ts: 3,
      parts: [{ type: 'text', text: 'hello' }, { type: 'context', usedTokens: undefined, maxTokens: 200 } as never] });
    const page = store.listMessages('s1', { limit: 50 });
    expect(page.map((m) => m.id)).toEqual(['u1', 'context:r1', 'a1']);
    expect(page.find((m) => m.id === 'context:r1')?.parts).toEqual([]);
    expect(page.find((m) => m.id === 'a1')?.parts).toEqual([{ type: 'text', text: 'hello' }]);
    expect(methods['session.messages'].result.safeParse({ messages: page, pendingPermissions: [] }).success).toBe(true);
  });
  it('keeps a valid context reading as is', () => {
    const store = setup();
    store.insertSession(sessionFixture());
    const part = { type: 'context' as const, usedTokens: 62000, maxTokens: 200000, percentage: 31 };
    store.upsertMessage({ id: 'context:r2', sessionId: 's1', role: 'system', ts: 1, parts: [part] });
    expect(store.listMessages('s1', { limit: 5 })[0]?.parts).toEqual([part]);
  });
});

describe('IDX-370 lastAnswerAt: the account\'s newest REAL reply, in any of its chats', () => {
  it('skips plan-limit messages, sub-agent replies and tool rows; other accounts do not count', () => {
    const store = setup();
    store.insertSession(sessionFixture());
    store.insertSession(sessionFixture({ id: 's2', profileId: 'gemini' }));
    const say = (id: string, sessionId: string, ts: number, text: string, extra: Partial<Parameters<SessionStore['upsertMessage']>[0]> = {}) =>
      store.upsertMessage({ id, sessionId, role: 'assistant', ts, parts: [{ type: 'text', text }], ...extra });
    expect(store.lastAnswerAt('personal')).toBeUndefined();
    say('m1', 's1', 100, 'Done, here is the plan');
    say('m2', 's1', 200, "You've hit your limit · resets 3:30pm");
    say('m3', 's1', 300, 'a sub-agent said this', { parentToolUseId: 'tu1' });
    say('m4', 's2', 400, 'another account answered');
    expect(store.lastAnswerAt('personal')).toBe(100);
    say('m5', 's1', 500, 'Next answer');
    expect(store.lastAnswerAt('personal')).toBe(500);
  });
});

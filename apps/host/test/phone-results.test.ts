import { describe, expect, it } from 'vitest';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { ChatResult, type Attention } from '@idx/protocol/schemas';
import { checkPush, makeReceiver, subscriptionFor } from '../../../scripts/live/fake-push.mjs';
import { openDatabase, type Db } from '../src/db/database.js';
import { ChatResultReader, type ResultSession } from '../src/recap/chat-result.js';
import { MacPresence } from '../src/phone/mac-presence.js';
import { PhonePush } from '../src/phone/phone-push.js';
import { PhoneStore } from '../src/phone/phone-store.js';
import { guardCall } from '../src/phone/guard.js';
import type { PushRequest } from '../src/phone/web-push.js';

/** IDX-674 P0: results for the phone (summary, files, catch-up), the read-only changes call, and quiet alerts while you are at the Mac. */

const P1 = '11111111-1111-4111-8111-111111111111';
let seq = 0;
const add = (db: Db, sessionId: string, role: string, parts: unknown, ts: number): string => {
  const id = `m${++seq}`;
  db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run(id, sessionId, role, JSON.stringify(parts), ts);
  return id;
};
const text = (t: string) => [{ type: 'text', text: t }];
function seed(): Db {
  const db = openDatabase(':memory:');
  db.prepare("INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES (?, 'idx', '/a', 'repo', 1, 1)").run(P1);
  const s = db.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at, archived) VALUES (?, ?, 'personal', 'claude', ?, 'idle', 1, 1, ?, 0)");
  for (const [id, at] of [['a', 30], ['b', 60], ['c', 90]] as const) s.run(id, P1, `Chat ${id}`, at);
  return db;
}
const S = (id: string, over: Partial<ResultSession & { lastEventAt: number }> = {}) => ({ id, projectId: P1, status: 'idle' as const, kind: 'claude' as const, archived: false, lastEventAt: 100, ...over });

describe('chat results (IDX-674 P0)', () => {
  it('the latest answer: spoken summary from the last reply, files and time from the turn summary, the diff id', () => {
    const db = seed();
    add(db, 'a', 'user', text('Fix the login bug'), 10);
    add(db, 'a', 'assistant', text('Looking.'), 11);
    add(db, 'a', 'user', [{ type: 'tool_result', id: 't1', output: 'ok', isError: false }], 12); // a tool result is not an ask
    const reply = add(db, 'a', 'assistant', text('Fixed the login bug in `session.ts`. Added a test.\n\n```ts\nconst x = 1;\n```'), 13);
    const summary = add(db, 'a', 'system', [{ type: 'worked', durationMs: 42_000, toolCount: 3 }, { type: 'files_changed', files: [{ path: 'session.ts', add: 5, del: 2 }, { path: 'session.test.ts', add: 20, del: 0 }], diff: true }], 14);
    const r = new ChatResultReader(db).result(S('a'))!;
    expect(ChatResult.parse(r)).toEqual(r);
    expect(r).toMatchObject({ replyId: reply, summaryId: summary, spokenSummary: 'Fixed the login bug in session.ts. Added a test.', finishedAt: 14, outcome: 'done', workedMs: 42_000, steps: 3 });
    expect(r.files).toEqual({ count: 2, add: 25, del: 2, diff: true, list: [{ path: 'session.ts', add: 5, del: 2 }, { path: 'session.test.ts', add: 20, del: 0 }] });
  });

  it('nothing while a turn runs, for a new ask with no answer yet, or for a shell; failed after an error', () => {
    const db = seed();
    add(db, 'b', 'assistant', text('Done.'), 20);
    add(db, 'b', 'user', text('now the next thing'), 21);
    const reader = new ChatResultReader(db);
    expect(reader.result(S('b'))).toBeNull();
    add(db, 'b', 'assistant', text('Could not reach the server.'), 22);
    expect(reader.result(S('b', { status: 'working' }))).toBeNull();
    expect(reader.result(S('b', { kind: 'shell' }))).toBeNull();
    expect(reader.result(S('b', { status: 'error' }))).toMatchObject({ outcome: 'failed', summaryId: null, spokenSummary: 'Could not reach the server.', files: { count: 0, diff: false } });
  });

  it('catch-up: the latest answer of each live chat since a time, newest first, capped', () => {
    const db = seed();
    add(db, 'a', 'user', text('one'), 10); add(db, 'a', 'assistant', text('First answer.'), 30);
    add(db, 'b', 'user', text('two'), 40); add(db, 'b', 'assistant', text('Second answer.'), 60);
    add(db, 'c', 'user', text('three'), 70); add(db, 'c', 'assistant', text('Third answer.'), 90);
    const reader = new ChatResultReader(db);
    const all = [S('a', { lastEventAt: 30 }), S('b', { lastEventAt: 60 }), S('c', { lastEventAt: 90 }), S('d', { lastEventAt: 95, archived: true })];
    expect(reader.results(all, 50, 10).map((r) => r.sessionId)).toEqual(['c', 'b']);
    expect(reader.results(all, 0, 1).map((r) => r.sessionId)).toEqual(['c']);
    expect(reader.results([S('c', { lastEventAt: 90, status: 'working' })], 0, 10)).toEqual([]);
  });

  it('IDX-746 P7: the detailed summary only when asked, with the turn\'s checks from its shell calls', () => {
    const db = seed();
    add(db, 'a', 'user', text('Fix the crop'), 10);
    add(db, 'a', 'assistant', [{ type: 'tool_use', id: 'u1', name: 'Bash', input: { command: 'pnpm test' } }], 11);
    add(db, 'a', 'user', [{ type: 'tool_result', id: 'u1', output: 'fail', isError: true }], 12);
    add(db, 'a', 'assistant', [{ type: 'tool_use', id: 'u2', name: 'Bash', input: { command: 'pnpm test' } }, { type: 'tool_use', id: 'u3', name: 'Read', input: { path: 'a.ts' } }, { type: 'tool_use', id: 'u4', name: 'Bash', input: { command: 'pnpm build' } }], 13);
    add(db, 'a', 'user', [{ type: 'tool_result', id: 'u2', output: 'ok', isError: false }, { type: 'tool_result', id: 'u3', output: 'x', isError: false }], 14); // u4 never answered: not a run
    add(db, 'a', 'assistant', text('Fixed the crop because faces were cut off.\n\n- Not done: the OG image.\n\nShould I change it?'), 15);
    const reader = new ChatResultReader(db);
    expect(reader.result(S('a'))!.detail).toBeUndefined();
    const r = reader.result(S('a'), { detail: true })!;
    expect(ChatResult.parse(r)).toEqual(r);
    expect(r.detail).toEqual({
      happened: [], why: ['Fixed the crop because faces were cut off.'], notDone: ['Not done: the OG image.'], question: 'Should I change it?',
      checks: [{ id: 'tests', label: 'Tests', ok: true }],
      unproven: [{ id: 'build', label: 'Build', state: 'unfinished', ok: false }],
    });
  });

  it('IDX-1530: a phone may ask for the one fresh read of one account, and nothing wider (no all-accounts Re-check, reason forced)', async () => {
    expect(PHONE_REMOTE.methods as readonly string[]).toContain('usage.recheck');
    const ctx = { folders: async () => [] as string[] };
    expect(await guardCall('usage.recheck', { accountId: 'a1', reason: 'other', extra: 1 }, ctx)).toEqual({ ok: true, params: { accountId: 'a1', reason: 'details' } });
    expect((await guardCall('usage.recheck', {}, ctx)).ok).toBe(false);
  });

  it('IDX-746 P7: usage, models and Labs are read-only for a phone; models only of an account a phone may start', async () => {
    for (const m of ['account.usage', 'account.models', 'labs.get']) expect(PHONE_REMOTE.methods as readonly string[]).toContain(m);
    for (const m of ['labs.set', 'account.details', 'usage.export']) expect(PHONE_REMOTE.methods as readonly string[]).not.toContain(m);
    const accounts: Record<string, { provider: string; kind?: string; metered?: boolean }> = {
      ok: { provider: 'claude' }, billed: { provider: 'claude', metered: true }, agy: { provider: 'gemini', kind: 'antigravity-google' },
    };
    const ctx = { folders: async () => [] as string[], account: (id: string | undefined) => (id ? accounts[id] ?? null : null) };
    expect((await guardCall('account.models', { id: 'ok' }, ctx)).ok).toBe(true);
    expect((await guardCall('account.models', { id: 'billed' }, ctx)).ok).toBe(false);
    expect((await guardCall('account.models', { id: 'agy' }, ctx)).ok).toBe(false);
    expect((await guardCall('account.models', { id: 'nope' }, ctx)).ok).toBe(false);
  });

  it('the phone may read results and a turn\'s diff, never revert', async () => {
    const ctx = { folders: async () => [] as string[] };
    for (const m of ['session.result', 'session.results', 'session.diff']) expect(PHONE_REMOTE.methods as readonly string[]).toContain(m);
    expect((await guardCall('session.diff', { sessionId: 's', messageId: 'm' }, ctx)).ok).toBe(true);
    expect((await guardCall('session.revert', { sessionId: 's', messageId: 'm', path: 'a' }, ctx)).ok).toBe(false);
  });

  it('the phone may take back its own queued message (Edit / Remove), with the host\'s own params', async () => {
    const ctx = { folders: async () => [] as string[] };
    expect(PHONE_REMOTE.methods as readonly string[]).toContain('session.cancelQueued');
    expect(await guardCall('session.cancelQueued', { id: 's', messageId: 'm' }, ctx)).toEqual({ ok: true, params: { id: 's', messageId: 'm' } });
    // Reordering or sending a queued message now stays Mac-only.
    expect((await guardCall('session.promoteQueued', { id: 's', messageId: 'm' }, ctx)).ok).toBe(false);
  });

  it('IDX-746 P6: the phone reads the Labs switches (labs.get) and can never set one', async () => {
    const ctx = { folders: async () => [] as string[] };
    expect((await guardCall('labs.get', {}, ctx)).ok).toBe(true);
    expect((await guardCall('labs.set', { id: 'phone.chat-v2', state: 'on' }, ctx)).ok).toBe(false);
  });
});

describe('at the Mac (IDX-674 P0)', () => {
  it('fresh input, unlocked and awake = at the Mac; idle, locked, asleep, stale or never reported = away; changes fire once', () => {
    let t = 1_000_000;
    const m = new MacPresence(() => t);
    const flips: boolean[] = [];
    m.onChange((v) => flips.push(v));
    expect(m.atMac()).toBe(false);
    m.report({ idleMs: 5_000, locked: false, asleep: false });
    expect(m.atMac()).toBe(true);
    m.report({ idleMs: 6_000, locked: false, asleep: false });
    t += PHONE_REMOTE.quiet.idleMs;
    m.check();
    expect(m.atMac()).toBe(false);
    m.report({ idleMs: 0, locked: true, asleep: false });
    expect(m.atMac()).toBe(false);
    m.report({ idleMs: 0, locked: false, asleep: false });
    t += PHONE_REMOTE.quiet.staleMs + 1;
    m.check();
    expect(flips).toEqual([true, false, true, false]);
  });
});

describe('quiet alerts while you are at the Mac (IDX-674 P0)', () => {
  const APPLE = 'https://web.push.apple.com/quiet-test';
  function setup() {
    const db = openDatabase(':memory:');
    const store = new PhoneStore(db);
    let t = 5_000_000;
    let atMac = true;
    const sent: PushRequest[] = [];
    const push = new PhonePush({
      store, now: () => t, log: () => undefined, describe: () => ({ project: 'idx', chat: 'Fix login' }), badge: () => 1, initialAttention: [],
      transport: async (req) => { sent.push(req); return { status: 201, body: '' }; },
      atMac: () => atMac,
    });
    const phone = makeReceiver();
    const { device } = store.add('iPhone', t)!;
    push.subscribe(device.id, 'webpush', subscriptionFor(phone, APPLE), 'https://mac.ts.net');
    const item = (sessionId: string, kind: Attention['kind']): Attention => ({ sessionId, projectId: P1, kind, since: t } as Attention);
    return { push, sent, phone, item, away: () => { atMac = false; }, back: () => { atMac = true; }, later: (ms: number) => { t += ms; }, now: () => t };
  }

  it('holds alerts while you are at the Mac, then sends only those that still apply when you step away', async () => {
    const s = setup();
    s.push.observe('attention.changed', { items: [s.item('s1', 'permission'), s.item('s2', 'done'), s.item('s3', 'permission')] });
    s.push.observe('chat.finished', { sessionId: 's2' });
    await s.push.idle();
    expect(s.sent).toHaveLength(0);
    expect(s.push.heldCount()).toBe(3);
    // s3's approval was answered on the Mac before you left: no alert for it.
    s.push.observe('attention.changed', { items: [s.item('s1', 'permission'), s.item('s2', 'done')] });
    s.away();
    s.push.releaseHeld();
    await s.push.idle();
    const kinds = s.sent.map((r) => checkPush({ url: r.url, headers: r.headers, body: r.body }, s.phone, s.now()).payload as { sessionId: string; kind: string });
    expect(kinds.map((k) => `${k.sessionId}:${k.kind}`).sort()).toEqual(['s1:approval', 's2:finished']);
    expect(s.push.heldCount()).toBe(0);
  });

  it('away from the Mac every alert goes at once; a finished reply held too long is dropped', async () => {
    const s = setup();
    s.away();
    s.push.observe('attention.changed', { items: [s.item('s1', 'permission')] });
    await s.push.idle();
    expect(s.sent).toHaveLength(1);
    s.back();
    s.push.observe('attention.changed', { items: [s.item('s1', 'permission'), s.item('s2', 'done')] });
    s.push.observe('chat.finished', { sessionId: 's2' });
    s.later(PHONE_REMOTE.quiet.holdMs + 1);
    s.away();
    s.push.releaseHeld();
    await s.push.idle();
    expect(s.sent).toHaveLength(1);
  });
});

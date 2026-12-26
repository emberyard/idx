import { afterEach, describe, expect, it, vi } from 'vitest';
import { PassingRetry, type PassingRetryDeps } from '../src/sessions/passing-retry.js';
import { SENDING } from '@idx/protocol/config';
import { pickStops } from '../src/sessions/chat-lifecycle.js';
import { promptTaken } from '../src/sessions/message-record.js';
import { makeSessionEnv, pausedMessages, type SessionEnv } from './session-env.js';

// Ticket 1915: nothing lost, repeated or left stale when the engine or a turn fails.
let env: SessionEnv;
afterEach(async () => { vi.useRealTimers(); if (env) { await env.sessions.stopAll(); env.cleanup(); env = undefined as never; } });

const sent = (): string[] => env.made.flatMap((d) => d.calls.filter((c) => c.method === 'send').map((c) => (c.args[0] as { text: string }).text));
const chat = () => env.sessions.create({ projectId: env.projectId, kind: 'claude' });

describe('a message typed around a restart runs exactly once, in order', () => {
  it('one written to a cut-off chat before the carry-on goes after what was already waiting', async () => {
    // An agent whose waiting messages the engine holds itself (no mid-turn input).
    env = makeSessionEnv({ holdPrefix: '!hold', gemini: true });
    env.sessions.snapshots.beginTurn = () => undefined;
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'gemini' });
    await env.sessions.send(s.id, { text: '!hold long job' });
    await env.sessions.send(s.id, { text: 'first' });
    await env.sessions.stopAll();
    env.sessions.settleOrphans();
    const before = sent().length;
    await env.sessions.send(s.id, { text: 'second' });
    env.lastDriver().events.emit('status', { status: 'working' });
    env.lastDriver().events.emit('status', { status: 'done' });
    await vi.waitFor(() => expect(sent().slice(before)).toEqual(['first', 'second']));
    expect(await env.sessions.restart.autoContinue()).toEqual([]);
    expect(sent().slice(before)).toEqual(['first', 'second']);
  });

  it('one a dead engine only wrote down is run by the window resending it, once', async () => {
    env = makeSessionEnv();
    const s = await chat();
    env.deps.db.prepare(`INSERT INTO outbox (id, session_id, text, images, delivery, held_by, state, reason, created_at, client_id)
      VALUES ('row1', ?, 'hello', '[]', 'queue', 'host', 'accepted', NULL, ?, 'c1')`).run(s.id, env.deps.now());
    env.sessions.settleOrphans();
    expect(pausedMessages(env.sessions, s.id)).toHaveLength(1);
    await env.sessions.send(s.id, { text: 'hello', clientId: 'c1' });
    await env.sessions.send(s.id, { text: 'hello', clientId: 'c1' });
    expect(sent()).toEqual(['hello']);
    expect(pausedMessages(env.sessions, s.id)).toEqual([]);
  });
});

describe('a failed turn with its CLI still up', () => {
  it('still takes model and mode changes and is counted', async () => {
    env = makeSessionEnv({ configure: (d) => { Object.defineProperty(d, 'running', { get: () => true }); } });
    const s = await chat();
    env.lastDriver().events.emit('status', { status: 'working' });
    env.lastDriver().events.emit('status', { status: 'error', attention: 'error', detail: 'overloaded' });
    await env.sessions.setMode(s.id, 'plan');
    expect(env.lastDriver().calls.filter((c) => c.method === 'setMode')).toHaveLength(1);
    expect(env.sessions.liveIds()).toContain(s.id);
  });

  it('is not started again by itself, so its error stays', async () => {
    env = makeSessionEnv();
    const s = await chat();
    await env.sessions.send(s.id, { text: 'hi' });
    env.deps.db.prepare("UPDATE sessions SET status = 'error' WHERE id = ?").run(s.id);
    expect(env.sessions.resumeOrder(5, [s.id])).toEqual([]);
  });

  it('is the first idle chat to stop over the limit', () => {
    const c = (id: string, lastUsed: number, failed = false) => ({ id, lastUsed, idleMs: 0, failed });
    expect(pickStops([c('old', 1), c('bad', 9, true)], { idleStopMs: 0, maxLive: 1 }).overCap).toEqual(['bad']);
  });
});

describe('a promised carry-on', () => {
  it('survives a restart with its count, and Stop forgets it', () => {
    vi.useFakeTimers();
    let kept: string | undefined;
    const carried: string[] = [];
    const deps: PassingRetryDeps = { now: () => Date.now(), log: () => undefined, stillWanted: () => true, carryOn: async (id) => { carried.push(id); }, changed: () => undefined, gaveUp: () => undefined, read: () => kept, write: (v) => { kept = v; } };
    const first = new PassingRetry(deps);
    first.failed('a', 'overloaded');
    first.dispose(); // the engine goes
    const next = new PassingRetry(deps);
    next.restore();
    expect(next.list()).toHaveLength(1);
    vi.advanceTimersByTime(60 * 60_000);
    expect(carried).toEqual(['a']);
    next.failed('a', 'overloaded');
    next.stop('a');
    expect(kept).toBeUndefined();
  });
});

describe('"already read" is decided by identity or by a later row, never by words alone', () => {
  const at = 1_000_000;
  const row = (id: string, text: string, ts: number) => ({ id, text, ts });
  const ask = (prompts: ReturnType<typeof row>[], ...ids: string[]) => {
    const used = new Set<ReturnType<typeof row>>();
    const known = new Set(['sent-before']);
    return ids.map((id) => promptTaken(prompts, { id, text: 'continue', at }, used, (x) => known.has(x)).taken);
  };

  it('the same word sent twice: one row answers one of them', () => {
    expect(ask([row('other', 'continue', at + 5)], 'a', 'b')).toEqual(['yes', 'no']);
    expect(ask([row('b', 'continue', at + 5)], 'b', 'a')).toEqual(['yes', 'no']);
  });

  it('sent once before the outage and queued once during it: the earlier row proves nothing', () => {
    expect(ask([row('sent-before', 'continue', at + 1)], 'a')).toEqual(['no']);
    expect(ask([row('typed-in-terminal', 'continue', at - 1)], 'a')).toEqual(['no']);
    expect(ask([row('no-time', 'continue', 0)], 'a')).toEqual(['unsure']);
  });

  it('a true duplicate is kept in the chat as sent; one that cannot be proven stays, paused', async () => {
    const rows: Array<Record<string, unknown>> = [];
    env = makeSessionEnv({ holdPrefix: '!hold', claudeSessions: { getSessionMessages: async () => rows, getSessionInfo: async () => undefined } as never });
    env.sessions.snapshots.beginTurn = () => undefined;
    const s = await chat();
    await env.sessions.send(s.id, { text: '!hold long job' });
    const read = (await env.sessions.send(s.id, { text: 'continue' })).messageId;
    const unsure = (await env.sessions.send(s.id, { text: 'yes' })).messageId;
    rows.push({ type: 'user', uuid: read, message: { content: 'continue' } }, { type: 'user', uuid: 'x', message: { content: 'yes' } });
    await env.sessions.stopAll();
    env.sessions.settleOrphans();
    const before = sent().length;
    await (env.sessions as unknown as { checkAgentQueue(id: string): Promise<void> }).checkAgentQueue(s.id);
    expect(env.sessions.messages(s.id).messages.find((m) => m.id === read)).toMatchObject({ delivered: true });
    expect(pausedMessages(env.sessions, s.id)).toMatchObject([{ messages: [{ id: unsure, text: 'yes', reason: SENDING.returned.unsure }] }]);
    expect(sent()).toHaveLength(before);
  });
});

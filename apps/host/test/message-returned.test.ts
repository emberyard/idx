import { afterEach, describe, expect, it } from 'vitest';
import { SENDING } from '@idx/protocol/config';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

let env: SessionEnv;
afterEach(async () => { await env.sessions.stopAll(); env.cleanup(); });

const users = (id: string) => env.sessions.messages(id).messages.filter((m) => m.role === 'user' && !m.paused).map((m) => m.parts.map((p) => (p.type === 'text' ? p.text : '')).join(''));

async function steered() {
  env = makeSessionEnv({ holdPrefix: '!hold' });
  const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
  await env.sessions.send(s.id, { text: '!hold build it' });
  const driver = env.lastDriver();
  const row = (id: string, role: 'user' | 'assistant' | 'tool', text: string, ts: number) =>
    driver.events.emit('message', { id, sessionId: s.id, role, ts, parts: [{ type: 'text', text }] });
  const now = Date.now();
  row('late', 'user', 'never mind', now);
  const paused = () => env.sessions.messages(s.id).messages.filter((m) => m.paused);
  const giveBack = (id = 'late') => driver.events.emit('messageReturned', { id, text: 'never mind', images: [] });
  return { id: s.id, row, giveBack, now, paused };
}

describe('ticket 1869 a shown message the agent never took', () => {
  it('stays in its place, paused', async () => {
    const t = await steered();
    expect(users(t.id)).toContain('never mind');
    t.giveBack();
    expect(users(t.id)).not.toContain('never mind');
    expect(t.paused()).toMatchObject([{ id: 'late', ts: t.now, queued: true, paused: { reason: SENDING.returned.stopped }, parts: [{ type: 'text', text: 'never mind' }] }]);
    expect(env.eventsOf('session.event').some((e) => e.event.type === 'message' && e.event.message.id === 'late' && e.event.message.paused !== undefined)).toBe(true);
  });

  it('a result for an earlier step is not a reply: still handed back', async () => {
    const t = await steered();
    t.row('tool:earlier', 'tool', 'ok', t.now + 5);
    t.giveBack();
    expect(users(t.id)).not.toContain('never mind');
  });

  it('a refused message comes back even when the agent went on writing before the Stop', async () => {
    const t = await steered();
    t.row('a1', 'assistant', 'still on the first task', t.now + 5);
    t.giveBack();
    expect(users(t.id)).not.toContain('never mind');
    expect(t.paused().map((m) => m.id)).toEqual(['late']);
  });

  it('takes only the person\'s own row', async () => {
    const t = await steered();
    t.row('tool:x', 'tool', 'ok', t.now + 5);
    t.giveBack('tool:x');
    expect(env.sessions.messages(t.id).messages.some((m) => m.id === 'tool:x')).toBe(true);
    expect(t.paused()).toEqual([]);
  });

  it('another chat\'s id or an assistant row deletes nothing and adds nothing to the outbox', async () => {
    const t = await steered();
    t.row('a1', 'assistant', 'about that', t.now - 5);
    const { store } = env.sessions as unknown as { store: { returnMessage(e: object): boolean; outboxGet(id: string): unknown } };
    const entry = { images: [], delivery: 'queue', heldBy: 'cli', state: 'returned', createdAt: t.now, text: 'x' };
    expect(store.returnMessage({ ...entry, id: 'late', sessionId: 'another-chat' })).toBe(false);
    expect(store.returnMessage({ ...entry, id: 'a1', sessionId: t.id })).toBe(false);
    expect(env.sessions.messages(t.id).messages.map((m) => m.id)).toEqual(expect.arrayContaining(['late', 'a1']));
    expect(store.outboxGet('late')).toBeUndefined();
    expect(store.outboxGet('a1')).toBeUndefined();
  });

  it('leaves the row in place when the outbox cannot be written', async () => {
    const t = await steered();
    const store = (env.sessions as unknown as { store: { outboxAdd(e: unknown): void } }).store;
    store.outboxAdd = () => { throw new Error('disk full'); };
    t.giveBack();
    expect(users(t.id)).toContain('never mind');
    expect(env.eventsOf('session.event').some((e) => e.event.type === 'message_removed')).toBe(false);
  });
});

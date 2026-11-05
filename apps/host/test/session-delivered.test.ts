import { afterEach, describe, expect, it } from 'vitest';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

let env: SessionEnv;
afterEach(async () => { await env.sessions.stopAll(); env.cleanup(); });

const users = (id: string) => env.sessions.messages(id).messages.filter((m) => m.role === 'user');
const text = (m: { parts: Array<{ type: string; text?: string }> }) => m.parts.map((p) => p.text ?? '').join('');

/** IDX-739: a message sent while the agent worked says "Delivered" once the CLI has it, and that survives a reload. */
describe('IDX-739 delivered chip: the host marks a mid-run message once the agent has it', () => {
  it('Claude: queued first (no flag), then delivered and stored with the flag; a plain first message never gets it', async () => {
    env = makeSessionEnv({ holdPrefix: '!hold' });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: '!hold build it' });
    const { messageId } = await env.sessions.send(s.id, { text: 'also check the tests' });
    expect(users(s.id).find((m) => m.id === messageId)).toMatchObject({ queued: true });
    expect(users(s.id).find((m) => m.id === messageId)?.delivered).toBeUndefined();
    await env.sessions.interrupt(s.id, true); // a redirect (not a stop): the fake CLI reads what was queued
    const mid = users(s.id).find((m) => m.id === messageId)!;
    expect(mid.queued).toBeUndefined();
    expect(mid.delivered).toBe(true);
    expect(users(s.id).find((m) => text(m).startsWith('!hold'))?.delivered).toBeUndefined();
    // stored: a fresh read of history (a reload) still has it
    const stored = env.deps.db.prepare('SELECT delivered FROM messages WHERE id = ?').get(messageId) as { delivered: number | null };
    expect(stored.delivered).toBe(1);
  });

  it('Gemini (IDX holds it until the turn ends): delivered the moment the agent takes it, not before', async () => {
    env = makeSessionEnv({ holdPrefix: '!hold', gemini: true });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'gemini' });
    await env.sessions.send(s.id, { text: '!hold long job' });
    const { messageId } = await env.sessions.send(s.id, { text: 'and then this' });
    expect(users(s.id).find((m) => m.id === messageId)).toMatchObject({ queued: true, heldBy: 'host' });
    env.events.length = 0;
    env.lastDriver().setStatus({ status: 'idle' }); // the turn ends (IDX-839: a Stop would hand it back instead)
    await new Promise((r) => setTimeout(r, 30));
    const delivered = users(s.id).find((m) => text(m) === 'and then this')!;
    expect(delivered.queued).toBeUndefined();
    expect(delivered.delivered).toBe(true);
    const events = env.eventsOf('session.event').map((e) => e.event).filter((e) => e.type === 'message' && e.message.delivered);
    expect(events).toHaveLength(1);
  });
});

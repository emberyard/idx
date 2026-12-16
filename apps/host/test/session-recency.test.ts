import { afterEach, describe, expect, it } from 'vitest';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

// ticket 1762: a chat's recency (lastEventAt / lastActivityAt) moves only on real work, never on a metadata change.
let env: SessionEnv;
afterEach(async () => { await env.sessions.stopAll(); env.cleanup(); });

const stamps = (id: string) => { const s = env.sessions.get(id); return { event: s.lastEventAt, activity: s.lastActivityAt }; };

describe('chat recency (ticket 1762)', () => {
  it('rename, pin, mode, model, archive and restore leave recency alone', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    env.lastDriver().events.emit('message', { id: 'u1', sessionId: s.id, role: 'user', parts: [{ type: 'text', text: 'hello' }], ts: env.deps.now() });
    const before = stamps(s.id);
    expect(before.activity).toBeDefined();
    env.tick(60_000);
    env.sessions.rename(s.id, 'Another name');
    env.sessions.setPinned(s.id, true);
    env.sessions.setPinned(s.id, false);
    await env.sessions.setMode(s.id, 'bypass');
    await env.sessions.setModel(s.id, 'sonnet');
    expect(stamps(s.id)).toEqual(before);
    await env.sessions.archive(s.id);
    env.tick(60_000);
    env.sessions.unarchive(s.id);
    expect(stamps(s.id)).toEqual(before);
  });

  it('a message does move recency', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    const first = stamps(s.id);
    env.tick(60_000);
    env.lastDriver().events.emit('message', { id: 'u2', sessionId: s.id, role: 'user', parts: [{ type: 'text', text: 'hi' }], ts: env.deps.now() });
    const after = stamps(s.id);
    expect(after.event).toBeGreaterThan(first.event);
    expect(after.activity).toBe(env.deps.now());
  });

  it('seeing a finished chat (back to idle) is not work', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    env.lastDriver().events.emit('status', { status: 'done', attention: 'done' });
    const before = stamps(s.id);
    env.tick(60_000);
    env.lastDriver().events.emit('status', { status: 'idle' });
    expect(env.sessions.get(s.id).status).toBe('idle');
    expect(stamps(s.id)).toEqual(before);
  });
});

import { afterEach, describe, expect, it } from 'vitest';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

let env: SessionEnv;
afterEach(async () => { await env.sessions.stopAll(); env.cleanup(); });

const launches = () => env.made.flatMap((d) => d.calls.filter((c) => c.method === 'start' || c.method === 'resume'))
  .map((c) => (c.args[0] as { chatOptions?: { autoCompactWindow?: number } }).chatOptions?.autoCompactWindow);

describe('ticket 2009: when older messages are summarised', () => {
  it('a new choice restarts an idle CLI before the next message, once, and the default leaves it out again', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.setChatOptions(s.id, { autoCompactWindow: 200_000 });
    expect(launches()).toEqual([undefined]); // choosing alone starts and stops nothing
    await env.sessions.send(s.id, { text: 'one' });
    expect(launches()).toEqual([undefined, 200_000]);
    env.lastDriver().events.emit('status', { status: 'idle' });
    await env.sessions.send(s.id, { text: 'two' });
    expect(launches()).toEqual([undefined, 200_000]);
    env.lastDriver().events.emit('status', { status: 'idle' });
    await env.sessions.setChatOptions(s.id, { autoCompactWindow: null });
    expect(env.sessions.get(s.id).chatOptions).toBeUndefined();
    await env.sessions.send(s.id, { text: 'three' });
    expect(launches()).toEqual([undefined, 200_000, undefined]);
  });

  it('never restarts under a running turn', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    env.lastDriver().events.emit('status', { status: 'working' });
    await env.sessions.setChatOptions(s.id, { autoCompactWindow: 100_000 });
    await env.sessions.send(s.id, { text: 'while it works' });
    expect(launches()).toEqual([undefined]);
  });

  it('is kept over a restart of the app, for Claude chats only', async () => {
    env = makeSessionEnv({ gemini: true });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.setChatOptions(s.id, { autoCompactWindow: 300_000 });
    await env.sessions.stopAll();
    await env.sessions.send(s.id, { text: 'back' });
    expect(launches().at(-1)).toBe(300_000);
    const g = await env.sessions.create({ projectId: env.projectId, kind: 'gemini' });
    await expect(env.sessions.setChatOptions(g.id, { autoCompactWindow: 200_000 })).rejects.toThrow();
  });
});

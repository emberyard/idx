import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

let env: SessionEnv;
afterEach(async () => { await env.sessions.stopAll(); env.cleanup(); });

describe('IDX-699 the host counts work for keep-awake', () => {
  it('a Working chat counts, a finished one does not, and every status change nudges the keep-awake service', async () => {
    const workChanged = vi.fn();
    env = makeSessionEnv({ holdPrefix: '!hold', workChanged });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    expect(env.sessions.workingCount()).toBe(0);
    await env.sessions.send(s.id, { text: '!hold build it' });
    expect(env.sessions.get(s.id).status).toBe('working');
    expect(env.sessions.workingCount()).toBe(1);
    expect(workChanged).toHaveBeenCalled();
    const before = workChanged.mock.calls.length;
    await env.sessions.interrupt(s.id);
    expect(env.sessions.workingCount()).toBe(0);
    expect(workChanged.mock.calls.length).toBeGreaterThan(before);
  });

  it('any CLI counts: a Gemini chat and a Grok chat working are work too', async () => {
    env = makeSessionEnv({ holdPrefix: '!hold', gemini: true, grok: true });
    const g = await env.sessions.create({ projectId: env.projectId, kind: 'gemini' });
    const k = await env.sessions.create({ projectId: env.projectId, kind: 'grok' });
    await env.sessions.send(g.id, { text: '!hold a' });
    await env.sessions.send(k.id, { text: '!hold b' });
    expect(env.sessions.workingCount()).toBe(2);
  });

  it('a chat waiting on the person is not work', async () => {
    env = makeSessionEnv({ permissionPrefix: '!ask' });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: '!ask rm x' });
    expect(env.sessions.get(s.id).status).toBe('needs_you');
    expect(env.sessions.workingCount()).toBe(0);
  });

  it('no background jobs on a fresh host', () => {
    env = makeSessionEnv();
    expect(env.sessions.jobsRunning()).toBe(0);
  });
});

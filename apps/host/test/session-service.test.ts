import { afterEach, describe, expect, it } from 'vitest';
import { RpcErrorCode } from '@idx/protocol/rpc';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

let env: SessionEnv;
afterEach(async () => { await env.sessions.stopAll(); env.cleanup(); });

describe('SessionService core', () => {
  it('creates a session, starts its driver in the project cwd with the profile env', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude', model: 'default' });
    expect(s).toMatchObject({ projectId: env.projectId, profileId: 'personal', kind: 'claude', title: 'New chat', status: 'idle', permissionMode: 'ask', model: 'default', providerSessionId: `fake-${s.id}` });
    expect(env.lastDriver().sessionId).toBe(s.id);
    expect(env.lastDriver().started).toEqual({ cwd: env.root, mode: 'ask', model: 'default', profileEnv: {}, envUnset: [], thinkingDisplay: 'summarized', rulesAppend: expect.stringContaining('You are working in the project') });
    expect(env.sessions.isLive(s.id)).toBe(true);
    expect(env.eventsOf('session.event').every((e) => e.sessionId === s.id && (e.event.type === 'session' || e.event.type === 'live'))).toBe(true);
  });

  it('omits the model when none was chosen (the SDK default applies)', async () => {
    env = makeSessionEnv();
    await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    expect(env.lastDriver().started).toEqual({ cwd: env.root, mode: 'ask', profileEnv: {}, envUnset: [], thinkingDisplay: 'summarized', rulesAppend: expect.stringContaining('You are working in the project') });
  });

  it('refuses kinds without a registered driver and inserts nothing', async () => {
    env = makeSessionEnv();
    await expect(env.sessions.create({ projectId: env.projectId, kind: 'gemini' })).rejects.toMatchObject({ code: RpcErrorCode.InvalidParams });
    expect(env.sessions.list()).toEqual([]);
  });

  it('marks the session errored when the driver fails to start', async () => {
    env = makeSessionEnv({ configure: (d) => { d.failStart = new Error('cli missing'); } });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    expect(s).toMatchObject({ status: 'error', lastError: 'Start failed: cli missing' });
    expect(env.sessions.isLive(s.id)).toBe(false);
    expect(env.attention.list()).toEqual([expect.objectContaining({ sessionId: s.id, kind: 'error' })]);
  });

  it('renames, archives (stopping the driver) and lists', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    expect(env.sessions.rename(s.id, '  Fix login  ').title).toBe('Fix login');
    const archived = await env.sessions.archive(s.id);
    expect(archived).toMatchObject({ archived: true, status: 'idle' });
    expect(env.lastDriver().calls.at(-1)?.method).toBe('stop');
    expect(env.sessions.list()).toEqual([]);
    expect(env.sessions.list({ includeArchived: true })).toHaveLength(1);
  });

  it('serves history pages through the (beforeTs, beforeId) cursor', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    const d = env.lastDriver();
    for (let i = 0; i < 5; i++) d.events.emit('message', { id: `h${i}`, sessionId: s.id, role: 'assistant', parts: [], ts: 7 });
    const first = env.sessions.messages(s.id, { limit: 2 }).messages;
    expect(first.map((m) => m.id)).toEqual(['h3', 'h4']);
    const older = env.sessions.messages(s.id, { beforeTs: 7, beforeId: 'h3', limit: 2 }).messages;
    expect(older.map((m) => m.id)).toEqual(['h1', 'h2']);
  });

  it('pins and unpins (persisted, emitted as a session event); 404s unknown sessions', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    expect(env.sessions.setPinned(s.id, true).pinned).toBe(true);
    expect(env.sessions.list().find((x) => x.id === s.id)?.pinned).toBe(true);
    expect(env.sessions.setPinned(s.id, false).pinned).toBe(false);
    expect(() => env.sessions.setPinned('nope', true)).toThrow();
  });

  it('returns history and pending permissions; 404s unknown sessions', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    expect(env.sessions.messages(s.id)).toEqual({ messages: [], pendingPermissions: [] });
    expect(() => env.sessions.get('nope')).toThrow(expect.objectContaining({ code: RpcErrorCode.NotFound }));
  });
});

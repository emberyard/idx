import { afterEach, describe, expect, it } from 'vitest';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

let env: SessionEnv;
afterEach(async () => { await env.sessions.stopAll(); env.cleanup(); });

const stoppedRows = (id: string) => env.sessions.messages(id).messages.filter((m) => m.parts.some((p) => p.type === 'notice' && p.kind === 'stopped'));

describe('IDX-221: a turn the user stopped says so, once', () => {
  for (const kind of ['claude', 'gemini'] as const) {
    it(`${kind}: Stop while working adds one "Stopped by you" row after the turn ends; the partial turn stays`, async () => {
      env = makeSessionEnv({ holdPrefix: '!hold', gemini: true });
      const s = await env.sessions.create({ projectId: env.projectId, kind });
      await env.sessions.send(s.id, { text: '!hold build it' });
      expect(env.sessions.get(s.id).status).toBe('working');
      await env.sessions.interrupt(s.id);
      expect(env.sessions.get(s.id).status).toBe('idle');
      const rows = stoppedRows(s.id);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ role: 'system', parts: [{ type: 'notice', kind: 'stopped', title: 'Stopped by you' }] });
      const all = env.sessions.messages(s.id).messages;
      // Nothing is thrown away: the prompt, the tool call and its (interrupted) result are still there, before the row.
      expect(all.map((m) => m.role)).toEqual(['user', 'assistant', 'tool', 'system']);
    });
  }
  it('a redirect (Stop + new message) and a turn that ended by itself add no row; a stale request does not mark the next turn', async () => {
    env = makeSessionEnv({ holdPrefix: '!hold' });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: '!hold one' });
    await env.sessions.interrupt(s.id, true);
    expect(stoppedRows(s.id)).toHaveLength(0);
    // Stop while idle: nothing to stop, nothing remembered.
    await env.sessions.interrupt(s.id);
    await env.sessions.send(s.id, { text: '!hold two' });
    env.lastDriver().events.emit('status', { status: 'done', attention: 'done' });
    expect(stoppedRows(s.id)).toHaveLength(0);
  });
  it('queued messages run next after a stop (like the CLI); a withdrawn one never runs', async () => {
    env = makeSessionEnv({ holdPrefix: '!hold' });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: '!hold one' });
    await env.sessions.send(s.id, { text: 'then this' });
    await env.sessions.interrupt(s.id);
    const users = env.sessions.messages(s.id).messages.filter((m) => m.role === 'user' && !m.queued);
    expect(users).toHaveLength(2);
  });
});

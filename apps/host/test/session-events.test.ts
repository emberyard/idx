import { afterEach, describe, expect, it } from 'vitest';
import { homedir } from 'node:os';
import { PERF } from '@idx/protocol/config';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

let env: SessionEnv;
afterEach(async () => { await env.sessions.stopAll(); env.cleanup(); });

async function started() {
  env = makeSessionEnv();
  const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
  env.events.length = 0;
  return { s, d: env.lastDriver() };
}

const sessionEvents = () => env.eventsOf('session.event').map((e) => e.event);
const labels = () => sessionEvents().map((e) => (e.type === 'status' ? `status:${e.status}` : e.type));

describe('driver events', () => {
  it('broadcasts partial messages without persisting, then persists the final one', async () => {
    const { s, d } = await started();
    d.events.emit('message', { id: 'm1', sessionId: s.id, role: 'assistant', parts: [{ type: 'text', text: 'Hel' }], ts: 1003, partial: true });
    expect(env.sessions.messages(s.id).messages).toEqual([]);
    d.events.emit('message', { id: 'm1', sessionId: s.id, role: 'assistant', parts: [{ type: 'text', text: 'Hello' }], ts: 1003 });
    expect(env.sessions.messages(s.id).messages).toEqual([{ id: 'm1', sessionId: s.id, role: 'assistant', parts: [{ type: 'text', text: 'Hello' }], ts: 1003 }]);
    expect(labels()).toEqual(['message', 'message', 'session']); // IDX-653: the final reply with text is activity: one session update after it (lastActivityAt)
  });

  it('IDX-653: only a message you sent or a reply with text is activity; a partial, a tool step, a tool result or a status change is not', async () => {
    const { s, d } = await started();
    const at = () => env.sessions.get(s.id).lastActivityAt;
    const before = at();
    d.events.emit('message', { id: 'p', sessionId: s.id, role: 'assistant', parts: [{ type: 'text', text: 'Hel' }], ts: 1, partial: true });
    d.events.emit('message', { id: 't', sessionId: s.id, role: 'assistant', parts: [{ type: 'tool_use', id: 'u', name: 'Bash', input: { command: 'ls' } }], ts: 2 });
    d.events.emit('message', { id: 'r', sessionId: s.id, role: 'user', parts: [{ type: 'tool_result', toolUseId: 'u', content: 'a', isError: false }], ts: 3 } as never);
    d.events.emit('status', { status: 'working' });
    d.events.emit('status', { status: 'idle' });
    expect(at()).toBe(before);
    d.events.emit('message', { id: 'y', sessionId: s.id, role: 'user', parts: [{ type: 'text', text: 'go' }], ts: 4 });
    expect(at()).toBeTypeOf('number');
    expect(at()).not.toBe(before);
  });

  it('forwards streaming deltas, coalesced per batch window', async () => {
    const { d } = await started();
    d.events.emit('delta', { messageId: 'm1', kind: 'text', text: 'Hel' });
    d.events.emit('delta', { messageId: 'm1', kind: 'text', text: 'lo' });
    expect(sessionEvents()).toEqual([]);
    await new Promise((r) => setTimeout(r, PERF.deltaBatchMs * 3));
    expect(sessionEvents()).toEqual([{ type: 'delta', messageId: 'm1', kind: 'text', text: 'Hello' }]);
  });

  it('flushes pending deltas before any other event of the session (order holds)', async () => {
    const { s, d } = await started();
    d.events.emit('delta', { messageId: 'm1', kind: 'text', text: 'Hel' });
    d.events.emit('message', { id: 'm1', sessionId: s.id, role: 'assistant', parts: [{ type: 'text', text: 'Hello' }], ts: 1003 });
    expect(labels()).toEqual(['delta', 'message', 'session']); // IDX-653: lastActivityAt follows the message
  });

  it('flushes pending deltas when the driver stops', async () => {
    const { s, d } = await started();
    d.events.emit('delta', { messageId: 'm1', kind: 'text', text: 'tail' });
    await env.sessions.archive(s.id);
    expect(labels()[0]).toBe('delta');
  });

  it('turns a permission into a row, needs_you and permission attention', async () => {
    const { s, d } = await started();
    d.setStatus({ status: 'working' });
    d.requestPermission({ id: 'perm1', tool: 'Bash', input: { cmd: 'rm -rf x' } });
    expect(env.sessions.get(s.id).status).toBe('needs_you');
    expect(env.sessions.messages(s.id).pendingPermissions).toEqual([{
      id: 'perm1', sessionId: s.id, tool: 'Bash', input: { cmd: 'rm -rf x' }, suggestions: [], ts: 1000,
      toolUseId: 'tu-perm1', allowAlways: true, defaultToNo: false, isQuestion: false,
      // IDX-1212: the folder the card judges in goes with the request; home is only ever a `~` marker, never the Mac's path.
      judgeCwd: expect.any(String), judgeHome: '~',
    }]);
    expect(JSON.stringify(env.sessions.messages(s.id).pendingPermissions)).not.toContain(homedir());
    expect(env.attention.list()).toEqual([expect.objectContaining({ sessionId: s.id, kind: 'permission' })]);
    expect(labels()).toEqual(['status:working', 'permission', 'status:needs_you']);
  });

  it('resolves rows from permissionResolved (including cancelled)', async () => {
    const { s, d } = await started();
    d.requestPermission({ id: 'p1', tool: 'Bash' });
    d.events.emit('permissionResolved', { id: 'p1', resolvedAs: 'cancelled' });
    expect(env.sessions.messages(s.id).pendingPermissions).toEqual([]);
    const last = sessionEvents().filter((e) => e.type === 'permission').at(-1);
    expect(last).toMatchObject({ permission: { id: 'p1', resolvedAs: 'cancelled' } });
  });

  it('maps status events straight through, attention included', async () => {
    const { s, d } = await started();
    d.setStatus({ status: 'working' });
    d.setStatus({ status: 'done', attention: 'done' });
    expect(env.sessions.get(s.id).status).toBe('done');
    expect(env.attention.list()[0]?.kind).toBe('done');
    d.setStatus({ status: 'working' });
    expect(env.attention.list()).toEqual([]);
    d.setStatus({ status: 'needs_you', attention: 'question' });
    expect(env.attention.list()[0]?.kind).toBe('question');
  });

  it('records failures as error with the detail', async () => {
    const { s, d } = await started();
    d.crash('Claude process exited unexpectedly');
    expect(env.sessions.get(s.id)).toMatchObject({ status: 'error', lastError: 'Claude process exited unexpectedly' });
    expect(env.attention.list()[0]?.kind).toBe('error');
    expect(env.sessions.isLive(s.id)).toBe(true); // kept: resume retries on the same instance
  });

  it('goes idle when the driver pauses for a terminal handoff', async () => {
    const { s, d } = await started();
    d.setStatus({ status: 'working' });
    d.events.emit('paused', { providerSessionId: `fake-${s.id}`, command: 'claude', args: ['--resume', `fake-${s.id}`], cwd: env.root });
    expect(env.sessions.get(s.id).status).toBe('idle');
  });

  it('persists provider session changes and attaches checkpoints to messages', async () => {
    const { s, d } = await started();
    d.events.emit('providerSession', { providerSessionId: 'adopted' });
    expect(env.sessions.get(s.id).providerSessionId).toBe('adopted');
    const { messageId } = await d.send({ text: 'hi' });
    d.events.emit('checkpoint', { messageId, checkpointId: 'cp1' });
    expect(env.sessions.messages(s.id).messages[0]?.checkpointId).toBe('cp1');
  });

  it('survives a bad driver event', async () => {
    const { s, d } = await started();
    d.requestPermission({ id: 'dup', tool: 'Bash' });
    expect(() => d.requestPermission({ id: 'dup', tool: 'Bash' })).not.toThrow();
    expect(env.sessions.get(s.id).status).toBe('needs_you');
  });

  it('stops listening once the driver is stopped', async () => {
    const { s, d } = await started();
    await env.sessions.stopAll();
    d.setStatus({ status: 'working' });
    expect(env.sessions.get(s.id).status).toBe('idle');
  });
});

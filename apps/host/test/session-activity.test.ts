import { afterEach, describe, expect, it } from 'vitest';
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
const task = (status: 'running' | 'completed') => ({ type: 'task' as const, taskId: 'b1', taskType: 'local_bash', description: 'npm test', status, background: true, startedAt: 1 });

describe('IDX-62 agent activity in the host', () => {
  it('persists a subagent step with its parent Agent call, and pages it back', async () => {
    const { s, d } = await started();
    d.events.emit('message', { id: 'tool:toolu_x', sessionId: s.id, role: 'tool', ts: 1003, parentToolUseId: 'toolu_agent', parts: [{ type: 'tool_result', id: 'toolu_x', output: 'ok', isError: false }] });
    expect(env.sessions.messages(s.id).messages[0]).toMatchObject({ id: 'tool:toolu_x', parentToolUseId: 'toolu_agent' });
    const ev = sessionEvents()[0];
    expect(ev?.type === 'message' && ev.message.parentToolUseId).toBe('toolu_agent');
  });

  it('ticket 271: a tool result that comes back again with its saved pictures replaces the first (same id), in the record and in the live event', async () => {
    const { s, d } = await started();
    const part = { type: 'tool_result' as const, id: 'toolu_img', output: '[image]', isError: false };
    d.events.emit('message', { id: 'tool:toolu_img', sessionId: s.id, role: 'tool', ts: 1003, parts: [part] });
    d.events.emit('message', { id: 'tool:toolu_img', sessionId: s.id, role: 'tool', ts: 1004, parts: [{ ...part, images: [{ path: '/data/screenshots/abc.png', mime: 'image/png' }] }] });
    const msgs = env.sessions.messages(s.id).messages.filter((m) => m.id === 'tool:toolu_img');
    expect(msgs).toHaveLength(1);
    expect(msgs[0]!.parts[0]).toMatchObject({ images: [{ path: '/data/screenshots/abc.png', mime: 'image/png' }] });
    const last = sessionEvents().at(-1);
    expect(last?.type === 'message' && last.message.parts[0]).toMatchObject({ images: [{ mime: 'image/png' }] });
  });

  it('upserts task state in place and keeps its first position', async () => {
    const { s, d } = await started();
    d.events.emit('message', { id: 'task:b1', sessionId: s.id, role: 'system', ts: 1003, parts: [task('running')] });
    d.events.emit('message', { id: 'm2', sessionId: s.id, role: 'assistant', ts: 1004, parts: [{ type: 'text', text: 'later' }] });
    d.events.emit('message', { id: 'task:b1', sessionId: s.id, role: 'system', ts: 1009, parts: [task('completed')] });
    const msgs = env.sessions.messages(s.id).messages;
    expect(msgs.map((m) => m.id)).toEqual(['task:b1', 'm2']);
    expect(msgs[0]).toMatchObject({ ts: 1003, parts: [{ status: 'completed' }] });
  });

  it('broadcasts transient activity without persisting it', async () => {
    const { s, d } = await started();
    d.events.emit('activity', { kind: 'retry', attempt: 2, maxRetries: 10, delayMs: 500 });
    expect(sessionEvents()).toEqual([{ type: 'activity', activity: { kind: 'retry', attempt: 2, maxRetries: 10, delayMs: 500 } }]);
    expect(env.sessions.messages(s.id).messages).toEqual([]);
  });

  it('stops a task through the driver', async () => {
    const { s, d } = await started();
    await env.sessions.stopTask(s.id, 'b1');
    expect(d.calls.at(-1)).toEqual({ method: 'stopTask', args: ['b1'] });
  });

  it('archiving a chat persists what its driver writes while stopping (tasks marked stopped)', async () => {
    const { s, d } = await started();
    d.events.emit('message', { id: 'task:b1', sessionId: s.id, role: 'system', ts: 1003, parts: [task('running')] });
    const realStop = d.stop.bind(d);
    d.stop = async () => {
      d.events.emit('message', { id: 'task:b1', sessionId: s.id, role: 'system', ts: 1010, parts: [{ ...task('running'), status: 'stopped' }] });
      await realStop();
    };
    await env.sessions.archive(s.id);
    expect(env.sessions.messages(s.id).messages[0]?.parts[0]).toMatchObject({ status: 'stopped' });
  });

  it('a fork does not inherit running tasks', async () => {
    const { s, d } = await started();
    d.events.emit('message', { id: 'task:b1', sessionId: s.id, role: 'system', ts: 1003, parts: [task('running')] });
    d.events.emit('message', { id: 'u1', sessionId: s.id, role: 'user', ts: 1001, parts: [{ type: 'text', text: 'go' }] });
    d.events.emit('providerSession', { providerSessionId: 'prov-1' });
    const fork = await env.sessions.fork(s.id);
    const copied = env.sessions.messages(fork.id).messages.find((m) => m.id.endsWith('task:b1'));
    expect(copied?.parts[0]).toMatchObject({ status: 'stopped' });
  });

  it('search skips subagent steps', async () => {
    const { s, d } = await started();
    d.events.emit('message', { id: 'sub1', sessionId: s.id, role: 'assistant', ts: 1003, parentToolUseId: 'toolu_A', parts: [{ type: 'text', text: 'needle-in-subagent' }] });
    expect(env.sessions.search('needle-in-subagent', 10)).toEqual([]);
  });

  it('a host restart marks tasks left running as stopped', async () => {
    const { s, d } = await started();
    d.events.emit('message', { id: 'task:b1', sessionId: s.id, role: 'system', ts: 1003, parts: [task('running')] });
    await env.sessions.stopAll();
    env.events.length = 0;
    env.sessions.settleOrphans();
    expect(env.sessions.messages(s.id).messages[0]?.parts[0]).toMatchObject({ status: 'stopped', error: 'IDX restarted' });
    expect(sessionEvents()[0]).toMatchObject({ type: 'message', message: { id: 'task:b1' } });
  });
});

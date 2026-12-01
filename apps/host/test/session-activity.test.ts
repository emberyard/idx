import { afterEach, describe, expect, it } from 'vitest';
import { COMPACT_ROW, TASK_ENDS } from '@idx/protocol/config';
import { waitFor } from './helpers.js';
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

describe('IDX-1564 one compaction at a time', () => {
  it('a typed /compact while the conversation is compacting is refused in words and never reaches the CLI', async () => {
    const { s, d } = await started();
    d.events.emit('activity', { kind: 'compacting' });
    await expect(env.sessions.send(s.id, { text: '/compact' })).rejects.toThrow(COMPACT_ROW.alreadyRunning);
    await expect(env.sessions.send(s.id, { text: '/compact  keep the plan' })).rejects.toThrow(COMPACT_ROW.alreadyRunning);
    expect(env.sessions.get(s.id).status).not.toBe('error');
  });

  it('a normal message still goes during a compaction, and /compact goes again once it ends', async () => {
    const { s, d } = await started();
    d.events.emit('activity', { kind: 'compacting' });
    await expect(env.sessions.send(s.id, { text: 'hello' })).resolves.toBeDefined();
    d.events.emit('activity', { kind: 'none' });
    await expect(env.sessions.send(s.id, { text: '/compact' })).resolves.toBeDefined();
  });
});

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

  it('IDX-1163: a working chat carries turnStartedAt (get, list and later session events); an idle one carries none', async () => {
    const { s, d } = await started();
    expect(env.sessions.get(s.id).turnStartedAt).toBeUndefined();
    d.events.emit('status', { status: 'working' });
    const at = env.sessions.get(s.id).turnStartedAt;
    expect(typeof at).toBe('number');
    expect(env.sessions.list().find((x) => x.id === s.id)?.turnStartedAt).toBe(at);
    d.events.emit('status', { status: 'idle' });
    expect(env.sessions.get(s.id).turnStartedAt).toBeUndefined();
  });

  it('a working chat carries its latest tool step in present tense; an idle one carries none', async () => {
    const { s, d } = await started();
    d.events.emit('status', { status: 'working' });
    expect(env.sessions.get(s.id).activity).toBeUndefined();
    d.events.emit('message', { id: 'a1', sessionId: s.id, role: 'assistant', ts: 1100, parts: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'pnpm test' } }] });
    expect(env.sessions.get(s.id).activity?.step).toBe('Running pnpm test');
    expect(env.sessions.list().find((x) => x.id === s.id)?.activity?.step).toBe('Running pnpm test');
    d.events.emit('status', { status: 'idle' });
    expect(env.sessions.get(s.id).activity).toBeUndefined();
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

  it('IDX-945: when a chat\'s CLI stops, its subagents and background shells stop with it (no task left "running" for hours)', async () => {
    const { s, d } = await started();
    d.events.emit('message', { id: 'task:b1', sessionId: s.id, role: 'system', ts: 1003, parts: [task('running')] });
    env.events.length = 0;
    await env.sessions.release(s.id, { force: true });
    expect(env.sessions.messages(s.id).messages[0]?.parts[0]).toMatchObject({ status: 'stopped', error: TASK_ENDS.cliEnded });
    expect(sessionEvents().some((e) => e.type === 'message' && e.message.id === 'task:b1' && e.message.parts[0]?.type === 'task' && e.message.parts[0].status === 'stopped')).toBe(true);
  });

  it('IDX-945: a finished task is left as it ended when the CLI stops', async () => {
    const { s, d } = await started();
    d.events.emit('message', { id: 'task:b1', sessionId: s.id, role: 'system', ts: 1003, parts: [task('completed')] });
    await env.sessions.release(s.id, { force: true });
    expect(env.sessions.messages(s.id).messages[0]?.parts[0]).toMatchObject({ status: 'completed' });
  });

  it('a host restart marks tasks left running as stopped', async () => {
    const { s, d } = await started();
    d.events.emit('message', { id: 'task:b1', sessionId: s.id, role: 'system', ts: 1003, parts: [task('running')] });
    env.events.length = 0;
    await env.sessions.stopAll();
    env.sessions.settleOrphans();
    // IDX-945: quitting stops the CLI first, and its tasks end with it (a restart then finds none left running).
    expect(env.sessions.messages(s.id).messages[0]?.parts[0]).toMatchObject({ status: 'stopped', error: TASK_ENDS.cliEnded });
    expect(sessionEvents().find((e) => e.type === 'message')).toMatchObject({ type: 'message', message: { id: 'task:b1' } });
  });
});

describe('IDX-398 / IDX-403 background jobs through the session service', () => {
  it('a background shell that FAILS is a Needs-you error naming the job; one that finishes is only the quiet done mark', async () => {
    const { s, d } = await started();
    d.events.emit('message', { id: 'task:b1', sessionId: s.id, role: 'system', ts: 1003, parts: [{ ...task('running'), description: 'cd /x && python3 /x/pull2.py' }] });
    expect(env.attention.list()).toEqual([]);
    d.events.emit('message', { id: 'task:b1', sessionId: s.id, role: 'system', ts: 1009, parts: [{ ...task('running'), description: 'cd /x && python3 /x/pull2.py', status: 'failed' }] });
    expect(env.attention.list()).toMatchObject([{ sessionId: s.id, kind: 'error', summary: 'Background job failed: python3 pull2.py' }]);
    env.attention.dismiss(s.id);
    d.events.emit('message', { id: 'task:b2', sessionId: s.id, role: 'system', ts: 1010, parts: [{ ...task('running'), taskId: 'b2' }] });
    d.events.emit('message', { id: 'task:b2', sessionId: s.id, role: 'system', ts: 1011, parts: [{ ...task('completed'), taskId: 'b2' }] });
    expect(env.attention.list()).toMatchObject([{ sessionId: s.id, kind: 'done' }]);
    expect(env.attention.list()[0]!.summary).toBeUndefined();
  });

  it('IDX-686: a failed job\'s Needs-you item and error badge clear once a later send finishes a normal turn', async () => {
    const { s, d } = await started();
    d.events.emit('message', { id: 'task:b1', sessionId: s.id, role: 'system', ts: 1003, parts: [{ ...task('running'), description: 'cat > cf.py' }] });
    d.events.emit('message', { id: 'task:b1', sessionId: s.id, role: 'system', ts: 1009, parts: [{ ...task('running'), description: 'cat > cf.py', status: 'failed' }] });
    expect(env.attention.list()).toMatchObject([{ sessionId: s.id, kind: 'error', summary: 'Background job failed: cat > cf.py' }]);
    d.events.emit('status', { status: 'working' });
    d.events.emit('status', { status: 'done' });
    expect(env.attention.list().some((a) => a.kind === 'error')).toBe(false);
    expect(env.sessions.get(s.id).status).toBe('done');
    // The failure stays in the transcript as history.
    expect(env.sessions.messages(s.id).messages.find((m) => m.id === 'task:b1')?.parts[0]).toMatchObject({ status: 'failed' });
  });

  it('a detached `… &` job whose process is already gone gets a row (ended, exit unknown) and the quiet ended line', async () => {
    const { s, d } = await started();
    d.events.emit('message', { id: 'a-1', sessionId: s.id, role: 'assistant', ts: 1003, parts: [{ type: 'tool_use', id: 'tu_d', name: 'Bash', input: { command: 'nohup ./idx-no-such-job-398.sh > job.log 2>&1 &' } }] });
    d.events.emit('message', { id: 'tool:tu_d', sessionId: s.id, role: 'tool', ts: 1004, parts: [{ type: 'tool_result', id: 'tu_d', output: '', isError: false }] });
    // IDX-690: the host checks the real process list (`ps -axo`) first; on a busy Mac that alone took over the 300 ms this
    // once slept. Wait for the ended line itself (returns as soon as it is written; the cap only bounds a hang).
    const msgs = await waitFor(() => { const m = env.sessions.messages(s.id).messages; return m.some((x) => x.id === 'job-ended:job:tu_d:0') ? m : undefined; }, 8000);
    expect(msgs.find((m) => m.id === 'job:tu_d:0')?.parts[0]).toMatchObject({ type: 'task', status: 'completed', exitUnknown: true, detached: true });
    expect(msgs.find((m) => m.id === 'job-ended:job:tu_d:0')?.parts[0]).toMatchObject({ title: 'Background job ended: idx-no-such-job-398.sh' });
  }, 15000);
});

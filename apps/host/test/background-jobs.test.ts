import { MASTER_CHAT } from '@idx/protocol/config-master';
import { describe, expect, it } from 'vitest';
import { Message as MessageSchema, type Message } from '@idx/protocol/schemas';
import type { JobCpuRow } from '@idx/protocol/jobs';
import { BackgroundJobs, etimeMs, parsePs, type ProcRow } from '../src/sessions/background-jobs.js';

/**
 * IDX-398 / IDX-399 / IDX-403 with fakes. Every fake rejects a wrong shape: a row the jobs module stores must parse as a protocol Message,
 * a process row must be a ProcRow, and a path read must be absolute; so a test passes only on the shapes the real host sees.
 */
function rig(o: { alive?: Set<number>; ps?: ProcRow[]; psCpu?: JobCpuRow[]; files?: Record<string, string>; folder?: string } = {}) {
  let now = 10_000;
  const stored = new Map<string, Message>();
  const ended: Array<{ sessionId: string; taskId: string; outcome: string }> = [];
  const killed: number[] = [];
  const reads: string[] = [];
  const logs: string[] = [];
  const alive = o.alive ?? new Set<number>();
  const folder = o.folder ?? '/work/proj';
  const jobs = new BackgroundJobs({
    now: () => now,
    put: (_sessionId, m) => { stored.set(m.id, MessageSchema.parse(m) as Message); },
    folder: () => folder,
    getMessage: (id) => stored.get(id),
    recentMessages: () => [...stored.values()],
    onEnded: (sessionId, task, outcome) => { ended.push({ sessionId, taskId: task.taskId, outcome }); },
    log: (msg) => { logs.push(msg); },
    home: '/Users/me',
    alive: (pid) => { if (!Number.isInteger(pid) || pid <= 0) throw new Error(`bad pid ${pid}`); return alive.has(pid); },
    ps: async () => (o.ps ?? []).map((r) => { if (typeof r.pid !== 'number' || typeof r.pgid !== 'number' || typeof r.elapsedMs !== 'number' || typeof r.args !== 'string') throw new Error('bad ps row'); return r; }),
    psCpu: async () => (o.psCpu ?? []).map((r) => { if (typeof r.pid !== 'number' || typeof r.pgid !== 'number' || typeof r.cpu !== 'number') throw new Error('bad cpu row'); return r; }),
    readTail: (path, bytes) => { if (!path.startsWith('/')) throw new Error(`relative read ${path}`); expect(bytes).toBeGreaterThan(0); reads.push(path); return o.files?.[path] ?? null; },
    realpath: (p) => { if (!(p in (o.files ?? {}))) throw new Error('ENOENT'); return p; },
    kill: (t) => { killed.push(t.pid); alive.delete(t.pid); },
    setInterval: () => 1,
    clearInterval: () => undefined,
  });
  const msg = (m: Omit<Message, 'sessionId'>): Message => MessageSchema.parse({ sessionId: 's1', ...m }) as Message;
  const bash = (id: string, command: string, extra: Record<string, unknown> = {}) => jobs.observe('s1', msg({ id: `a-${id}`, role: 'assistant', ts: now, parts: [{ type: 'tool_use', id, name: 'Bash', input: { command, ...extra } }] }));
  const result = (id: string, output: string, isError = false) => jobs.observe('s1', msg({ id: `tool:${id}`, role: 'tool', ts: now, parts: [{ type: 'tool_result', id, output, isError }] }));
  const task = (id: string) => [...stored.values()].flatMap((m) => m.parts).find((p) => p.type === 'task' && p.taskId === id) as Extract<Message['parts'][number], { type: 'task' }> | undefined;
  const flush = () => new Promise((r) => setTimeout(r, 0));
  return { jobs, stored, ended, killed, reads, logs, alive, bash, result, task, flush, advance: (ms: number) => { now += ms; }, msg };
}

describe('IDX-398 detached shell jobs', () => {
  it('a `nohup … &` call that printed its pid becomes a running job row with its log; when the process goes, it ends (exit unknown) with a quiet row', async () => {
    const r = rig({ alive: new Set([4242]) });
    r.bash('tu1', 'cd sub && nohup python3 pull2.py > upload.log 2>&1 & echo $!');
    r.result('tu1', '4242\n');
    await r.flush();
    const t = r.task('detached-tu1-0');
    expect(t).toMatchObject({ status: 'running', taskType: 'detached_shell', detached: true, pid: 4242, background: true, outputFile: '/work/proj/sub/upload.log', toolUseId: 'tu1' });
    expect(r.stored.has('job:tu1:0')).toBe(true);
    r.jobs.tick();
    expect(r.task('detached-tu1-0')?.status).toBe('running');
    r.alive.delete(4242);
    r.advance(5000);
    r.jobs.tick();
    expect(r.task('detached-tu1-0')).toMatchObject({ status: 'completed', exitUnknown: true, endedAt: 15_000 });
    const notice = r.stored.get('job-ended:job:tu1:0')?.parts[0];
    expect(notice).toMatchObject({ type: 'notice', kind: 'task_done', title: 'Background task ended: python3 pull2.py', tone: 'info' });
    expect(r.ended).toEqual([{ sessionId: 's1', taskId: 'detached-tu1-0', outcome: 'ended' }]);
  });

  it('IDX-1404: the call\'s own sentence is kept on the job (it names the row and the ended line, not "python3 pull2.py")', async () => {
    const r = rig({ alive: new Set([4243]) });
    r.bash('tu7', 'nohup python3 pull2.py > upload.log 2>&1 & echo $!', { description: 'Upload the raw files' });
    r.result('tu7', '4243\n');
    await r.flush();
    expect(r.task('detached-tu7-0')).toMatchObject({ purpose: 'Upload the raw files', description: expect.stringContaining('pull2.py') });
    r.alive.delete(4243);
    r.jobs.tick();
    const notice = r.stored.get('job-ended:job:tu7:0')?.parts[0] as { title?: string } | undefined;
    expect(notice?.title).toContain('Upload the raw files');
  });
  it('IDX-758: the liveness poll samples that pid and, when it leads the group, the group; a busy job is not quiet', async () => {
    const r = rig({ alive: new Set([4242]), psCpu: [
      { pid: 4242, pgid: 4242, cpu: 0 },
      { pid: 4243, pgid: 4242, cpu: 40 },
    ] });
    r.bash('tu1', 'nohup node spin.mjs > spin.log 2>&1 & echo $!');
    r.result('tu1', '4242\n');
    await r.flush();
    r.jobs.tick();
    await r.flush();
    expect(r.jobs.tail('s1', 'detached-tu1-0').cpu).toEqual({ pct: 40, quietMs: 0 });
    r.advance(60_000);
    r.jobs.tick();
    await r.flush();
    expect(r.jobs.tail('s1', 'detached-tu1-0').cpu).toEqual({ pct: 40, quietMs: 0 });
  });

  it('IDX-758: ~0 processor use keeps one quiet-since mark across polls; a pid in another group is not charged that group', async () => {
    const rows: JobCpuRow[] = [{ pid: 50, pgid: 9, cpu: 0 }];
    const r = rig({ alive: new Set([50]), psCpu: rows });
    r.bash('tu1', 'nohup node quiet.mjs > quiet.log 2>&1 & echo $!');
    r.result('tu1', '50\n');
    await r.flush();
    r.jobs.tick();
    await r.flush();
    expect(r.jobs.tail('s1', 'detached-tu1-0').cpu).toEqual({ pct: 0, quietMs: 0 });
    r.advance(30_000);
    r.jobs.tick();
    await r.flush();
    expect(r.jobs.tail('s1', 'detached-tu1-0').cpu).toEqual({ pct: 0, quietMs: 30_000 });
    rows[0] = { pid: 50, pgid: 9, cpu: 25 };
    r.jobs.tick();
    await r.flush();
    expect(r.jobs.tail('s1', 'detached-tu1-0').cpu).toEqual({ pct: 25, quietMs: 0 });
  });

  it('IDX-758: a processor row of the wrong shape is refused and the job is left without a sample', async () => {
    const r = rig({ alive: new Set([50]), psCpu: [{ pid: 50, pgid: 'nope' as never, cpu: 0 }] });
    r.bash('tu1', 'nohup node quiet.mjs > quiet.log 2>&1 & echo $!');
    r.result('tu1', '50\n');
    await r.flush();
    r.jobs.tick();
    await r.flush();
    expect(r.jobs.tail('s1', 'detached-tu1-0').cpu).toBeUndefined();
    expect(r.logs.join('\n')).toMatch(/bad cpu row/);
  });

  it('no pid printed: the process is matched by program, first argument and start time; none found = it already ended', async () => {
    const r = rig({ alive: new Set([777]), ps: [
      { pid: 555, pgid: 1, elapsedMs: 3_600_000, args: 'node server.js' }, // too old: started long before the call
      { pid: 777, pgid: 1, elapsedMs: 1000, args: '/usr/bin/node /work/proj/server.js --port 3000' },
    ] });
    r.bash('tu2', 'node server.js --port 3000 &');
    r.result('tu2', '');
    await r.flush();
    expect(r.task('detached-tu2-0')).toMatchObject({ status: 'running', pid: 777 });
    r.bash('tu3', 'nohup ./gone.sh &');
    r.result('tu3', '');
    await r.flush();
    expect(r.task('detached-tu3-0')).toMatchObject({ status: 'completed', exitUnknown: true });
    expect(r.ended.map((e) => e.taskId)).toEqual(['detached-tu3-0']);
  });

  it('never a job: run_in_background (the SDK tracks it), a failed call, a command with no lone &', async () => {
    const r = rig();
    r.bash('tu4', 'npm run dev &', { run_in_background: true });
    r.result('tu4', '');
    r.bash('tu5', 'npm run dev &');
    r.result('tu5', 'boom', true);
    r.bash('tu6', 'make && make test 2>&1');
    r.result('tu6', '');
    await r.flush();
    expect([...r.stored.keys()]).toEqual([]);
  });

  it('Stop sends SIGTERM to that pid only and marks it stopped; adopt() re-watches running rows after a restart', async () => {
    const r = rig({ alive: new Set([901, 902]), ps: [{ pid: 901, pgid: 50, elapsedMs: 1000, args: 'a.sh' }, { pid: 902, pgid: 50, elapsedMs: 1000, args: 'b.sh' }] });
    r.bash('tu7', 'a.sh & b.sh & echo started', {});
    r.result('tu7', '[1] 901\n[2] 902\n');
    await r.flush();
    expect(r.jobs.isDetached('s1', 'detached-tu7-1')).toBe(true);
    expect(await r.jobs.stop('s1', 'detached-tu7-1')).toBe(true);
    expect(r.killed).toEqual([902]);
    expect(r.task('detached-tu7-1')).toMatchObject({ status: 'stopped', error: 'Stopped by you' });
    expect(await r.jobs.stop('s1', 'not-a-job')).toBe(false);
    const fresh = rig({ alive: new Set() });
    for (const [id, m] of r.stored) fresh.stored.set(id, m);
    fresh.jobs.adopt([...r.stored.values()]);
    // 901 is not alive in the new rig: adopting it ends it at once (exit unknown); the stopped one is left alone.
    expect(fresh.task('detached-tu7-0')).toMatchObject({ status: 'completed', exitUnknown: true });
  });
});

describe('IDX-399 job output tail', () => {
  it('reads the last lines of the SDK output file named in the tool result (scratch), or a detached job log (project)', async () => {
    const out = '/private/tmp/claude-501/x/tasks/b1.output';
    const r = rig({ alive: new Set([31]), files: { [out]: 'a\nb\n 10%\r 55% ETA 1m\n', '/work/proj/up.log': 'one\ntwo\nthree\nfour\n' } });
    r.jobs.observe('s1', r.msg({ id: 'tool:toolu_b1', role: 'tool', ts: 1, parts: [{ type: 'tool_result', id: 'toolu_b1', output: `Command running in background with ID: b1. Output is being written to: ${out}`, isError: false }] }));
    r.jobs.observe('s1', r.msg({ id: 'task:b1', role: 'system', ts: 1, parts: [{ type: 'task', taskId: 'b1', toolUseId: 'toolu_b1', taskType: 'local_bash', description: 'x', status: 'running', background: true, startedAt: 1 }] }));
    r.stored.set('task:b1', r.msg({ id: 'task:b1', role: 'system', ts: 1, parts: [{ type: 'task', taskId: 'b1', toolUseId: 'toolu_b1', taskType: 'local_bash', description: 'x', status: 'running', background: true, startedAt: 1 }] }));
    r.stored.set('tool:toolu_b1', r.msg({ id: 'tool:toolu_b1', role: 'tool', ts: 1, parts: [{ type: 'tool_result', id: 'toolu_b1', output: `Output is being written to: ${out}`, isError: false }] }));
    expect(r.jobs.tail('s1', 'b1')).toEqual({ lines: ['a', 'b', ' 55% ETA 1m'] });
    r.bash('tu8', 'nohup ./up.sh > up.log 2>&1 & echo $!');
    r.result('tu8', '31');
    await r.flush();
    expect(r.jobs.tail('s1', 'detached-tu8-0')).toEqual({ lines: ['two', 'three', 'four'] });
  });

  it('refuses a credential file or a path outside the project and scratch folders; says when there is no file', async () => {
    const r = rig({ alive: new Set([41, 42]), files: { '/Users/me/.ssh/out.log': 'secret', '/etc/out.log': 'x' } });
    r.bash('tu9', 'nohup x > ~/.ssh/out.log & echo $!');
    r.result('tu9', '41');
    r.bash('tu10', 'nohup y > /etc/out.log & echo $!');
    r.result('tu10', '42');
    await r.flush();
    expect(r.jobs.tail('s1', 'detached-tu9-0')).toEqual({ lines: [], reason: 'refused' });
    expect(r.jobs.tail('s1', 'detached-tu10-0')).toEqual({ lines: [], reason: 'refused' });
    expect(r.reads).toEqual([]);
    expect(r.jobs.tail('s1', 'nope')).toEqual({ lines: [], reason: 'no_file' });
  });
});

describe('IDX-403 a background job ending is reported once, on the edge', () => {
  it('SDK shell tasks: running -> failed / completed report; a replayed finished row, a foreground task and a sub-agent do not', () => {
    const r = rig();
    const t = (taskId: string, status: string, extra: Record<string, unknown> = {}) => r.jobs.observe('s1', r.msg({ id: `task:${taskId}`, role: 'system', ts: 1, parts: [{ type: 'task', taskId, taskType: 'local_bash', description: 'python3 pull2.py', status, background: true, startedAt: 1, ...extra } as never] }));
    t('x', 'running'); t('x', 'failed');
    t('y', 'running'); t('y', 'completed'); t('y', 'completed');
    t('z', 'completed');
    t('f', 'running', { background: false }); t('f', 'completed', { background: false });
    t('g', 'running', { taskType: 'local_agent' }); t('g', 'failed', { taskType: 'local_agent' });
    expect(r.ended).toEqual([{ sessionId: 's1', taskId: 'x', outcome: 'failed' }, { sessionId: 's1', taskId: 'y', outcome: 'completed' }]);
  });
});

describe('ps parsing', () => {
  it('reads pid, elapsed and args; skips junk', () => {
    expect(etimeMs('01:02')).toBe(62_000);
    expect(etimeMs('1-02:03:04')).toBe(((24 + 2) * 3600 + 3 * 60 + 4) * 1000);
    expect(parsePs('  12 12 00:05 node a.js\nbad line\n 99 7 2-00:00:00 /bin/sh -c x\n')).toEqual([{ pid: 12, pgid: 12, elapsedMs: 5000, args: 'node a.js' }, { pid: 99, pgid: 7, elapsedMs: 172_800_000, args: '/bin/sh -c x' }]);
  });
});

describe('IDX-699 running count (keeps the Mac awake)', () => {
  const taskMsg = (r: ReturnType<typeof rig>, id: string, status: string, over: Record<string, unknown> = {}) =>
    r.jobs.observe('s1', r.msg({ id: `t-${id}-${status}`, role: 'system', ts: 1, parts: [{ type: 'task', taskId: id, taskType: 'local_bash', description: 'sleep 99', status, background: true, startedAt: 1, ...over }] } as never));

  it('counts a running detached job until its process goes, and reports each change', async () => {
    const alive = new Set([4242]);
    const r = rig({ alive });
    expect(r.jobs.runningCount()).toBe(0);
    r.bash('tu1', 'nohup python3 pull2.py > upload.log 2>&1 & echo $!');
    r.result('tu1', '4242\n');
    await r.flush();
    expect(r.jobs.runningCount()).toBe(1);
    alive.delete(4242);
    r.jobs.tick();
    expect(r.jobs.runningCount()).toBe(0);
  });

  it('counts an SDK background task while running and drops it when it ends or fails', () => {
    const r = rig();
    taskMsg(r, 'a', 'running');
    taskMsg(r, 'b', 'running');
    expect(r.jobs.runningCount()).toBe(2);
    taskMsg(r, 'a', 'completed');
    taskMsg(r, 'b', 'failed');
    expect(r.jobs.runningCount()).toBe(0);
  });

  it('a foreground (not background) task is the turn itself, never counted', () => {
    const r = rig();
    taskMsg(r, 'f', 'running', { background: false });
    expect(r.jobs.runningCount()).toBe(0);
  });

  it('a job reported by a chat whose CLI is gone is not counted, and the host is told each time the set changes', () => {
    const live = new Set(['s1']);
    const changes: string[] = [];
    const stored = new Map<string, Message>();
    const jobs = new BackgroundJobs({
      now: () => 1, put: (_s, m) => { stored.set(m.id, m); }, folder: () => '/w', getMessage: (id) => stored.get(id), recentMessages: () => [],
      onEnded: () => undefined, log: () => undefined, changed: () => { changes.push('c'); }, isLive: (id) => live.has(id),
      setInterval: () => 1, clearInterval: () => undefined,
    });
    const part = (status: string) => MessageSchema.parse({ id: `m-${status}`, sessionId: 's1', role: 'system', ts: 1, parts: [{ type: 'task', taskId: 'x', taskType: 'local_bash', description: 'd', status, background: true, startedAt: 1 }] }) as Message;
    jobs.observe('s1', part('running'));
    expect(jobs.runningCount()).toBe(1);
    expect(changes).toHaveLength(1);
    live.delete('s1');
    expect(jobs.runningCount()).toBe(0);
    jobs.observe('s1', part('completed'));
    expect(changes).toHaveLength(2);
  });
});

describe('IDX-1587 what counts as running', () => {
  const mk = (alivePids: Set<number>, clock: { t: number }) => {
    const stored = new Map<string, Message>();
    const jobs = new BackgroundJobs({
      now: () => clock.t, put: (_s, m) => { stored.set(m.id, m); }, folder: () => '/w', getMessage: (id) => stored.get(id), recentMessages: () => [],
      onEnded: () => undefined, log: () => undefined, changed: () => undefined, isLive: () => true, alive: (pid) => alivePids.has(pid),
      setInterval: () => 1, clearInterval: () => undefined,
    });
    const task = (id: string) => MessageSchema.parse({ id: `m-${id}`, sessionId: 's1', role: 'system', ts: 1, parts: [{ type: 'task', taskId: id, taskType: 'local_bash', description: 'd', status: 'running', background: true, startedAt: 1 }] });
    return { jobs, task };
  };
  it('an SDK job seen lately is live; unconfirmed for a while it is a leftover; for a day it is stale. Neither of the last two is live', () => {
    const clock = { t: 1_000 };
    const { jobs, task } = mk(new Set(), clock);
    jobs.observe('s1', task('a'));
    expect(jobs.runningBySession().get('s1')).toEqual({ live: 1, leftover: 0, stale: 0, helpers: 0 });
    clock.t += MASTER_CHAT.unconfirmedJobMs + 1;
    expect(jobs.runningBySession().get('s1')).toEqual({ live: 0, leftover: 1, stale: 0, helpers: 0 });
    clock.t += MASTER_CHAT.staleAfterMs;
    expect(jobs.runningBySession().get('s1')).toEqual({ live: 0, leftover: 0, stale: 1, helpers: 0 });
  });
  it('IDX-1620: a live sub-agent (task_type local_agent) is counted as a helper, a shell as a job', () => {
    const clock = { t: 1_000 };
    const { jobs, task } = mk(new Set(), clock);
    const agent = (id: string) => MessageSchema.parse({ id: `m-${id}`, sessionId: 's1', role: 'system', ts: 1, parts: [{ type: 'task', taskId: id, taskType: 'local_agent', description: 'd', status: 'running', background: true, startedAt: 1 }] });
    jobs.observe('s1', task('sh'));
    jobs.observe('s1', agent('ag1'));
    jobs.observe('s1', agent('ag2'));
    expect(jobs.runningBySession().get('s1')).toEqual({ live: 3, leftover: 0, stale: 0, helpers: 2 });
  });
});

describe('IDX-1410 the full log for Details', () => {
  it('`full` reads the same job file under the same rules: blank lines kept, \\r progress shown as its last state, and says when only the end was read', async () => {
    const out = '/private/tmp/claude-501/x/tasks/b85740z0m.output';
    const r = rig({ files: { [out]: 'start\n\nstep 1\r step 2\nend\n' } });
    r.stored.set('task:b8', r.msg({ id: 'task:b8', role: 'system', ts: 1, parts: [{ type: 'task', taskId: 'b8', toolUseId: 'toolu_b8', taskType: 'local_bash', description: 'x', status: 'running', background: true, startedAt: 1, outputFile: out }] }));
    expect(r.jobs.tail('s1', 'b8', true)).toEqual({ lines: ['start', '', ' step 2', 'end'] });
    // The 3-line row tail is unchanged.
    expect(r.jobs.tail('s1', 'b8')).toEqual({ lines: ['start', ' step 2', 'end'] });
  });

  it('a log longer than one view is cut to its end and marked truncated; a read that filled the byte window drops its cut first line', async () => {
    const out = '/work/proj/big.log';
    const many = Array.from({ length: 2500 }, (_, i) => `line ${i}`).join('\n');
    const r = rig({ files: { [out]: many } });
    r.stored.set('task:big', r.msg({ id: 'task:big', role: 'system', ts: 1, parts: [{ type: 'task', taskId: 'big', taskType: 'local_bash', description: 'x', status: 'completed', background: true, startedAt: 1, outputFile: out }] }));
    const full = r.jobs.tail('s1', 'big', true);
    expect(full.truncated).toBe(true);
    expect(full.lines).toHaveLength(2000);
    expect(full.lines[full.lines.length - 1]).toBe('line 2499');
  });

  it('refuses a credential or outside path with `full` exactly as the row tail does (no wider access)', async () => {
    const r = rig({ alive: new Set([51]), files: { '/Users/me/.ssh/out.log': 'secret' } });
    r.bash('tu51', 'nohup x > ~/.ssh/out.log & echo $!');
    r.result('tu51', '51');
    await r.flush();
    expect(r.jobs.tail('s1', 'detached-tu51-0', true)).toEqual({ lines: [], reason: 'refused' });
    expect(r.reads).toEqual([]);
    expect(r.jobs.tail('s1', 'nope', true)).toEqual({ lines: [], reason: 'no_file' });
  });

  it('a detached job that has ended keeps a viewable log (found from its row in the chat)', async () => {
    const r = rig({ alive: new Set([61]), files: { '/work/proj/up.log': 'one\ntwo\n' } });
    r.bash('tu61', 'nohup ./up.sh > up.log 2>&1 & echo $!');
    r.result('tu61', '61');
    await r.flush();
    r.alive.delete(61);
    r.advance(5000);
    r.jobs.tick();
    expect(r.task('detached-tu61-0')?.status).toBe('completed');
    expect(r.jobs.tail('s1', 'detached-tu61-0', true)).toEqual({ lines: ['one', 'two'] });
  });
});

describe('IDX-1604 the running list reads the watcher', () => {
  const mk = (alivePids: Set<number>, clock: { t: number }, live = true) => {
    const stored = new Map<string, Message>();
    const jobs = new BackgroundJobs({
      now: () => clock.t, put: (_s, m) => { stored.set(m.id, m); }, folder: () => '/w', getMessage: (id) => stored.get(id), recentMessages: () => [],
      onEnded: () => undefined, log: () => undefined, changed: () => undefined, isLive: () => live, alive: (pid) => alivePids.has(pid),
      setInterval: () => 1, clearInterval: () => undefined,
    });
    const task = (id: string, extra: Record<string, unknown> = {}) => MessageSchema.parse({ id: `m-${id}`, sessionId: 's1', role: 'system', ts: 1, parts: [{ type: 'task', taskId: id, taskType: 'local_bash', description: 'npm run dev', purpose: 'Start the dev server', status: 'running', background: true, startedAt: 500, tokens: 1200, ...extra }] });
    return { jobs, task };
  };

  it('snapshot: an SDK task seen lately is proven with its plain name, start and tokens; unseen for a while it is a record only; a helper is told apart', () => {
    const clock = { t: 1_000 };
    const { jobs, task } = mk(new Set(), clock);
    jobs.observe('s1', task('a'));
    jobs.observe('s1', task('h', { taskType: 'local_agent', purpose: undefined, description: 'Explore the repo' }));
    const snap = () => jobs.snapshot();
    expect(snap().find((j) => j.id === 'a')).toMatchObject({ kind: 'sdk', helper: false, name: 'Start the dev server', startedAt: 500, tokens: 1200, proven: true, sessionId: 's1' });
    expect(snap().find((j) => j.id === 'h')).toMatchObject({ helper: true, name: 'Explore the repo' });
    clock.t += MASTER_CHAT.unconfirmedJobMs + 1;
    expect(snap().every((j) => !j.proven)).toBe(true);
  });

  it('snapshot: a task of a chat whose CLI is gone is a record only (the leftover that used to show as live work)', () => {
    const clock = { t: 1_000 };
    const { jobs, task } = mk(new Set(), clock, false);
    jobs.observe('s1', task('a'));
    expect(jobs.snapshot()).toEqual([expect.objectContaining({ id: 'a', proven: false })]);
  });

  it('clearRecord removes a stale SDK record and nothing else; an unknown id is refused; the list no longer has it', () => {
    const clock = { t: 1_000 };
    const { jobs, task } = mk(new Set(), clock, false);
    jobs.observe('s1', task('a'));
    expect(jobs.clearRecord('nope')).toBe(false);
    expect(jobs.clearRecord('a')).toBe(true);
    expect(jobs.snapshot()).toEqual([]);
    expect(jobs.runningBySession().size).toBe(0);
  });
});

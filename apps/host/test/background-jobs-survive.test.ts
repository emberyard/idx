import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { Message as MessageSchema, type Message } from '@idx/protocol/schemas';
import { BACKGROUND_JOBS } from '@idx/protocol/config';
import { migrate } from '../src/db/database.js';
import { BackgroundJobs, type ProcRow } from '../src/sessions/background-jobs.js';
import { JobLedger } from '../src/sessions/job-ledger.js';

/**
 * IDX-566: detached jobs survive an app restart (always on). A real in-memory database holds the ledger, so the
 * migration is tested too; the "host" is a BackgroundJobs built twice over the same stored messages and ledger. Every fake rejects a
 * wrong shape (messages parse as protocol Messages, pids are positive integers, reads are absolute paths), and `kill` must never run.
 */
const FOLDER = '/work/proj';
const LOG = `${FOLDER}/up.log`;

function world() {
  const db = new Database(':memory:');
  migrate(db);
  const ledger = new JobLedger(db);
  const stored = new Map<string, Message>();
  const killed: Array<{ pid: number; group: boolean }> = [];
  const ended: Array<{ taskId: string; outcome: string }> = [];
  const adopted: Array<{ sessionId: string; name: string; state: string }> = [];
  const state = { now: 100_000, alive: new Set<number>(), ps: [] as ProcRow[], psFails: false, files: { [LOG]: 'a\nb\nc\nd\ne\nf\ng\n' } as Record<string, string> };
  const host = () => new BackgroundJobs({
    now: () => state.now,
    put: (_s, m) => { stored.set(m.id, MessageSchema.parse(m) as Message); },
    folder: () => FOLDER,
    getMessage: (id) => stored.get(id),
    recentMessages: () => [...stored.values()],
    onEnded: (_s, t, outcome) => { ended.push({ taskId: t.taskId, outcome }); },
    log: () => undefined,
    home: '/Users/me',
    alive: (pid) => { if (!Number.isInteger(pid) || pid <= 0) throw new Error(`bad pid ${pid}`); return state.alive.has(pid); },
    ps: async () => { if (state.psFails) return []; return state.ps; },
    readTail: (path) => { if (!path.startsWith('/')) throw new Error(`relative read ${path}`); return state.files[path] ?? null; },
    realpath: (p) => { if (!(p in state.files)) throw new Error('ENOENT'); return p; },
    kill: (t) => { killed.push(t); },
    setInterval: () => 1,
    clearInterval: () => undefined,
    ledger,
    adopted: (sessionId, t, st) => { adopted.push({ sessionId, name: t.name, state: st }); },
  });
  const start = async (jobs: BackgroundJobs, pid = 4242, opts: { pgid?: number } = {}) => {
    state.alive.add(pid);
    state.ps = [{ pid, pgid: opts.pgid ?? 777, elapsedMs: 2000, args: 'python3 pull2.py' }, { pid: process.pid, pgid: 1, elapsedMs: 9e6, args: 'idx host' }];
    jobs.observe('s1', MessageSchema.parse({ id: 'a1', sessionId: 's1', role: 'assistant', ts: state.now, parts: [{ type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: `nohup python3 pull2.py > up.log 2>&1 & echo $!` } }] }) as Message);
    jobs.observe('s1', MessageSchema.parse({ id: 't1', sessionId: 's1', role: 'tool', ts: state.now, parts: [{ type: 'tool_result', id: 'tu1', output: `${pid}\n`, isError: false }] }) as Message);
    await new Promise((r) => setTimeout(r, 0));
  };
  const row = () => stored.get('job:tu1:0')!.parts.find((p) => p.type === 'task') as Extract<Message['parts'][number], { type: 'task' }>;
  const notice = () => stored.get('job-ended:job:tu1:0')?.parts[0] as { detail?: string } | undefined;
  return { db, ledger, stored, killed, ended, adopted, state, host, start, row, notice };
}
const settle = () => new Promise((r) => setTimeout(r, 0));

describe('IDX-566 background work survives a restart', () => {
  it('migration v49 makes the table with its process group column', () => {
    const w = world();
    const cols = w.db.prepare("SELECT name FROM pragma_table_info('background_jobs')").all().map((c) => (c as { name: string }).name);
    expect(cols).toEqual(expect.arrayContaining(['pid', 'pgid', 'proc_started_at']));
  });

  it('The job is recorded with pid, process group, command, folder, start, owner chat and the process start time', async () => {
    const w = world();
    await w.start(w.host());
    expect(w.ledger.running()).toEqual([expect.objectContaining({
      id: 'detached-tu1-0', sessionId: 's1', pid: 4242, cwd: FOLDER, logPath: LOG, startedAt: 100_000, procStartedAt: 98_000, pgid: 777, status: 'running',
      command: expect.stringContaining('python3 pull2.py'),
    })]);
  });

  it('a restart with the same process still running watches it again; it is not signalled and not ended', async () => {
    const w = world();
    await w.start(w.host());
    w.state.now += 3_600_000; // IDX was closed for an hour; ps says the same process has now run for an hour + 2 s
    w.state.ps = [{ pid: 4242, pgid: 777, elapsedMs: 3_602_000, args: 'python3 pull2.py' }];
    const next = w.host();
    next.adopt([...w.stored.values()]);
    await settle();
    expect(next.runningCount()).toBe(1);
    expect(w.row().status).toBe('running');
    expect(w.ledger.running()).toHaveLength(1);
    expect(w.killed).toEqual([]);
  });

  it('a restart after the process ended: finished, with the last output of its log, kept in the record', async () => {
    const w = world();
    await w.start(w.host());
    w.state.alive.clear();
    w.state.now += 60_000;
    const next = w.host();
    next.adopt([...w.stored.values()]);
    await settle();
    expect(w.row()).toMatchObject({ status: 'completed', exitUnknown: true });
    const rec = w.ledger.get('detached-tu1-0')!;
    expect(rec).toMatchObject({ status: 'ended', endReason: BACKGROUND_JOBS.survive.copy.goneAfterRestart, lastOutput: 'c\nd\ne\nf\ng' });
    expect(w.notice()?.detail).toContain('Last output: c / d / e / f / g');
    expect(w.notice()?.detail).toContain(BACKGROUND_JOBS.survive.copy.goneAfterRestart);
    expect(w.ended).toEqual([{ taskId: 'detached-tu1-0', outcome: 'ended' }]);
    expect(next.runningCount()).toBe(0);
    expect(w.killed).toEqual([]);
  });

  it('a reused pid (another program started later) is not adopted and not killed: the job is finished', async () => {
    const w = world();
    await w.start(w.host());
    w.state.now += 3_600_000;
    w.state.ps = [{ pid: 4242, pgid: 777, elapsedMs: 5_000, args: '/Applications/Other.app/Contents/MacOS/Other' }]; // new program, 5 s old
    const next = w.host();
    next.adopt([...w.stored.values()]);
    await settle();
    expect(next.runningCount()).toBe(0);
    expect(w.ledger.get('detached-tu1-0')).toMatchObject({ status: 'ended', endReason: BACKGROUND_JOBS.survive.copy.pidReused });
    expect(w.row().status).toBe('completed');
    expect(w.killed).toEqual([]);
  });

  it('a process list that could not be read keeps watching (it never ends a job it could not check)', async () => {
    const w = world();
    await w.start(w.host());
    w.state.psFails = true;
    const next = w.host();
    next.adopt([...w.stored.values()]);
    await settle();
    expect(next.runningCount()).toBe(1);
    expect(w.row().status).toBe('running');
  });

  it('Stop marks the record stopped; pruning drops old finished rows only, never a running one', async () => {
    const w = world();
    const jobs = w.host();
    await w.start(jobs);
    expect(await jobs.stop('s1', 'detached-tu1-0')).toBe(true);
    expect(w.killed).toEqual([{ pid: 4242, group: false }]); // the person's own Stop is the only kill
    expect(w.ledger.get('detached-tu1-0')).toMatchObject({ status: 'stopped', endReason: BACKGROUND_JOBS.copy.stoppedByYou });
    w.ledger.record({ id: 'live', sessionId: 's1', messageId: 'job:x:0', pid: 9, command: 'sleep 9', cwd: null, logPath: null, startedAt: 1, procStartedAt: null, pgid: null });
    expect(w.ledger.prune(w.state.now + 1)).toBe(1);
    expect(w.ledger.running().map((j) => j.id)).toEqual(['live']);
  });

  it('Stop signals the whole group only when the job leads its own group', async () => {
    const w = world();
    const jobs = w.host();
    await w.start(jobs, 4242, { pgid: 4242 });
    expect(await jobs.stop('s1', 'detached-tu1-0')).toBe(true);
    expect(w.killed).toEqual([{ pid: 4242, group: true }]);
  });

  it('Stop never signals a pid that now belongs to another program, or when the process list cannot be read', async () => {
    const reused = world();
    const a = reused.host();
    await reused.start(a, 4242, { pgid: 4242 });
    reused.state.now += 3_600_000;
    reused.state.ps = [{ pid: 4242, pgid: 4242, elapsedMs: 5_000, args: 'Other' }];
    expect(await a.stop('s1', 'detached-tu1-0')).toBe(true);
    expect(reused.killed).toEqual([]);
    expect(reused.ledger.get('detached-tu1-0')).toMatchObject({ status: 'stopped' });

    const blind = world();
    const b = blind.host();
    await blind.start(b);
    blind.state.psFails = true;
    await expect(b.stop('s1', 'detached-tu1-0')).rejects.toThrow(BACKGROUND_JOBS.copy.cannotCheck);
    expect(blind.killed).toEqual([]);
    expect(blind.row().status).toBe('running');
  });

  it('Stop never signals a group that is IDX\'s own', async () => {
    const w = world();
    const jobs = w.host();
    await w.start(jobs, 4242, { pgid: 4242 });
    w.state.ps = [{ pid: 4242, pgid: 4242, elapsedMs: 2000, args: 'python3 pull2.py' }, { pid: process.pid, pgid: 4242, elapsedMs: 9e6, args: 'idx host' }];
    await jobs.stop('s1', 'detached-tu1-0');
    expect(w.killed).toEqual([{ pid: 4242, group: false }]);
  });

  it('IDX-1644: a survivor is reported as running, a job that died with the restart as cut (for the restart note; nothing is re-run)', async () => {
    const live = world();
    await live.start(live.host());
    live.state.now += 3_600_000;
    live.state.ps = [{ pid: 4242, pgid: 777, elapsedMs: 3_602_000, args: 'python3 pull2.py' }];
    live.host().adopt([...live.stored.values()]);
    await settle();
    expect(live.adopted).toEqual([{ sessionId: 's1', name: expect.stringContaining('pull2.py'), state: 'running' }]);

    const dead = world();
    await dead.start(dead.host());
    dead.state.alive.clear();
    dead.host().adopt([...dead.stored.values()]);
    await settle();
    expect(dead.adopted).toEqual([{ sessionId: 's1', name: expect.stringContaining('pull2.py'), state: 'cut' }]);
    expect(dead.killed).toEqual([]);
  });
});

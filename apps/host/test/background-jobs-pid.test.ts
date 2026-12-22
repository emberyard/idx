import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { detectDetached } from '@idx/protocol/jobs';
import { Message as MessageSchema, type Message } from '@idx/protocol/schemas';
import { migrate } from '../src/db/database.js';
import { BackgroundJobs, signalJob, type ProcRow } from '../src/sessions/background-jobs.js';
import { JobLedger } from '../src/sessions/job-ledger.js';

/** IDX-1861: a job's pid is only ever the process the job started. Every signal and process check is a fake. */
const NOW = 10_000_000;
const flush = () => new Promise((r) => setTimeout(r, 0));
type Task = Extract<Message['parts'][number], { type: 'task' }>;

function world(ps: ProcRow[] = [], alive: number[] = []) {
  const db = new Database(':memory:');
  migrate(db);
  const ledger = new JobLedger(db);
  const stored = new Map<string, Message>();
  const killed: Array<{ pid: number; group: boolean }> = [];
  const state = { now: NOW, ps, alive: new Set(alive) };
  const host = () => new BackgroundJobs({
    now: () => state.now,
    put: (_s, m) => { stored.set(m.id, MessageSchema.parse(m) as Message); },
    folder: () => '/work/proj',
    getMessage: (id) => stored.get(id),
    recentMessages: () => [...stored.values()],
    onEnded: () => undefined,
    log: () => undefined,
    home: '/Users/me',
    alive: (pid) => { if (pid <= 1) throw new Error(`asked about pid ${pid}`); return state.alive.has(pid); },
    ps: async () => state.ps,
    psCpu: async () => [],
    readTail: () => null,
    realpath: (p) => p,
    kill: (t) => { killed.push(t); },
    setInterval: () => 1,
    clearInterval: () => undefined,
    ledger,
  });
  const run = async (jobs: BackgroundJobs, command: string, output: string) => {
    jobs.observe('s1', MessageSchema.parse({ id: 'a1', sessionId: 's1', role: 'assistant', ts: state.now, parts: [{ type: 'tool_use', id: 'tu1', name: 'Bash', input: { command } }] }) as Message);
    jobs.observe('s1', MessageSchema.parse({ id: 't1', sessionId: 's1', role: 'tool', ts: state.now, parts: [{ type: 'tool_result', id: 'tu1', output, isError: false }] }) as Message);
    await flush();
  };
  const row = () => stored.get('job:tu1:0')!.parts[0] as Task;
  /** A running row as an earlier build stored it, with its ledger record. */
  const seed = (pid: number, procStartedAt: number | null, record = true) => {
    // Unparsed on purpose: the database holds rows with pid 0, which the schema refuses.
    stored.set('job:tu1:0', { id: 'job:tu1:0', sessionId: 's1', role: 'system', ts: NOW, parts: [{ type: 'task', taskId: 'detached-tu1-0', toolUseId: 'tu1', taskType: 'detached_shell', description: 'nohup node srv.mjs', status: 'running', background: true, startedAt: NOW, detached: true, pid }] } as Message);
    if (record) ledger.record({ id: 'detached-tu1-0', sessionId: 's1', messageId: 'job:tu1:0', pid, command: 'nohup node srv.mjs', cwd: '/work/proj', logPath: null, startedAt: NOW, procStartedAt, pgid: null });
  };
  return { stored, killed, state, host, run, row, seed, ledger };
}
const proc = (pid: number, ageMs: number, args = 'node srv.mjs'): ProcRow => ({ pid, pgid: pid, elapsedMs: ageMs, args });
const chrome = proc(71551, 27 * 60_000, 'Google Chrome Helper --type=utility');

describe('IDX-1861 which printed number is a pid', () => {
  const pidsOf = (command: string, output: string) => detectDetached(command, output).map((j) => j.pid);
  it('lsof -t output and curl\'s 000 are not pids', () => {
    expect(pidsOf('lsof -ti :8190; nohup node srv.mjs > s.log 2>&1 &', '71551\n79405\n')).toEqual([undefined]);
    expect(pidsOf('nohup node srv.mjs & curl -s -o /dev/null -w "%{http_code}" localhost', '000')).toEqual([undefined]);
  });
  it('echo $!, a variable holding it, job-control lines and "pid: N" still give the pid', () => {
    expect(pidsOf('nohup node srv.mjs & echo $!', '4242\n')).toEqual([4242]);
    expect(pidsOf('nohup node srv.mjs & echo "${!}"', '4242\n')).toEqual([4242]);
    expect(pidsOf('nohup node srv.mjs & P=$!; sleep 1; echo "$P"', '4242\n')).toEqual([4242]);
    expect(pidsOf('nohup node srv.mjs &', '[1] 4242\n')).toEqual([4242]);
    expect(pidsOf('nohup node srv.mjs &', 'started, PID: 4242\n')).toEqual([4242]);
  });
  it('0 and 1 are never pids, in any shape', () => {
    for (const out of ['000', '1', '[1] 00', 'pid: 01', 'pid=00']) expect(pidsOf('nohup node srv.mjs & echo $!', out)).toEqual([undefined]);
  });
});

describe('IDX-1861 recording a job', () => {
  it('a printed number that names a process older than the call is not tracked, and nothing is signalled', async () => {
    const w = world([chrome], [71551]);
    const jobs = w.host();
    await w.run(jobs, 'nohup node srv.mjs & echo $!', '71551\n');
    expect(w.row()).toMatchObject({ status: 'completed', exitUnknown: true });
    expect(w.row().pid).toBeUndefined();
    expect(jobs.runningCount()).toBe(0);
    expect(await jobs.stop('s1', 'detached-tu1-0')).toBe(false);
    expect(w.killed).toEqual([]);
  });
  it('an echo $! job that started with the call runs and can be stopped', async () => {
    const w = world([proc(4242, 1000)], [4242]);
    const jobs = w.host();
    await w.run(jobs, 'nohup node srv.mjs & echo $!', '4242\n');
    expect(w.row()).toMatchObject({ status: 'running', pid: 4242 });
    await jobs.stop('s1', 'detached-tu1-0');
    expect(w.killed).toEqual([{ pid: 4242, group: true }]);
  });
});

describe('IDX-1861 rows already stored with a wrong pid', () => {
  const cases: Array<[string, number, number | null, ProcRow[], boolean]> = [
    ['pid 0 from curl', 0, null, [], true],
    ['pid 0 with no record', 0, null, [], false],
    ['pid 1', 1, null, [proc(1, 9e8, 'launchd')], true],
    ['a process recorded as started before the call', 71551, NOW - 27 * 60_000, [chrome], true],
    ['the same, process list unreadable', 71551, NOW - 27 * 60_000, [], true],
    ['an older process, no record', 71551, null, [chrome], false],
    ['a process that started hours after the job, no record', 71551, null, [proc(71551, 1000)], false],
  ];
  it.each(cases)('%s: settles as ended on load', async (_name, pid, procStartedAt, ps, record) => {
    const w = world(ps, pid > 1 ? [pid] : []);
    w.seed(pid, procStartedAt, record);
    w.state.now += 3 * 3_600_000;
    w.state.ps = ps.map((r) => ({ ...r, elapsedMs: r.elapsedMs + (r.elapsedMs > 1000 ? 3 * 3_600_000 : 0) }));
    const jobs = w.host();
    jobs.adopt([...w.stored.values()]);
    await flush();
    expect(w.row()).toMatchObject({ status: 'completed', exitUnknown: true });
    expect(w.row().pid).toBeUndefined();
    expect(jobs.runningCount()).toBe(0);
    expect(jobs.watchedPids()).toEqual([]);
    expect(w.ledger.running()).toEqual([]);
    expect(await jobs.stop('s1', 'detached-tu1-0')).toBe(false);
    expect(w.killed).toEqual([]);
  });
});

describe('IDX-1861 the last guard before a signal', () => {
  it('refuses pid 0 and 1 (group or not) and passes a real pid through', () => {
    const sent: number[] = [];
    const kill = (pid: number) => { sent.push(pid); };
    for (const pid of [0, 1, -1]) for (const group of [true, false]) expect(() => signalJob({ pid, group }, kill)).toThrow(/refusing/);
    expect(sent).toEqual([]);
    signalJob({ pid: 4242, group: true }, kill);
    signalJob({ pid: 4243, group: false }, kill);
    expect(sent).toEqual([-4242, 4243]);
  });
});

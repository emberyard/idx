import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRpcClient } from '@idx/protocol/rpc';
import { Message as MessageSchema, type Message } from '@idx/protocol/schemas';
import { WebSocket } from 'ws';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/database.js';
import { BackgroundJobs } from '../src/sessions/background-jobs.js';
import { FakeDriver } from '../src/sessions/fake-driver.js';
import { startHost, type RunningHost } from '../src/start-host.js';
import { DiagHistory } from '../src/time/history.js';
import { TimeLedger } from '../src/time/time-ledger.js';
import { hermeticClis } from './helpers.js';

const MIN = 60_000;
const T0 = new Date(2026, 9, 31, 9).getTime();

function makeHistory(on = () => true) {
  const db = openDatabase(':memory:');
  const clock = { t: T0 };
  const h = new DiagHistory({ db, now: () => clock.t, log: () => undefined, enabled: on });
  return { db, h, clock };
}

describe('DiagHistory (IDX-732 P5)', () => {
  it('jobs: start, end once, newest first; survives a restart; jobs left open end at the last heartbeat as interrupted; a watched-again job resumes', () => {
    const { db, h, clock } = makeHistory();
    db.exec("PRAGMA foreign_keys = OFF");
    db.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES ('s1', 'p1', 'personal', 'claude', 't', 'idle', 1, 1, 1)").run();
    h.jobStart({ id: 'j1', sessionId: 's1', kind: 'detached', taskType: 'detached_shell', at: T0, stuck: null });
    h.jobStart({ id: 'j2', sessionId: 's1', kind: 'sdk', taskType: 'local_bash', at: T0 + MIN, stuck: 'self-match' });
    h.jobStart({ id: 'j2', sessionId: 's1', kind: 'sdk', taskType: 'local_bash', at: T0 + 5 * MIN, stuck: null }); // a replay: changes nothing
    h.jobEnd('j1', 'completed', T0 + 3 * MIN);
    h.jobEnd('j1', 'failed', T0 + 9 * MIN); // only the first end counts
    expect(h.jobs(10).map((j) => [j.id, j.kind, j.end, j.outcome, j.stuck, j.projectId])).toEqual([
      ['j2', 'sdk', null, null, 'self-match', 'p1'],
      ['j1', 'detached', T0 + 3 * MIN, 'completed', null, 'p1'],
    ]);
    // the host stops with j2 open; the next start closes it at the last heartbeat
    db.prepare('UPDATE time_state SET heartbeat_ts = ?').run(T0 + 30 * MIN);
    clock.t = T0 + 120 * MIN;
    expect(h.recover(clock.t)).toBe(1);
    expect(h.jobs(10)[0]).toMatchObject({ id: 'j2', end: T0 + 30 * MIN, outcome: 'interrupted', closedByRestart: true });
    // IDX finds the process still alive and watches it again: it is running, not interrupted
    h.jobResume('j2');
    expect(h.jobs(10)[0]).toMatchObject({ id: 'j2', end: null, outcome: null, closedByRestart: false });
    h.jobResume('j1'); // an ordinarily finished job is left alone
    expect(h.jobs(10)[1]).toMatchObject({ outcome: 'completed' });
  });

  it('releases: a version is kept when it changes (with an installed row naming where it came from); update steps once each; download and restart times', () => {
    const { db, h, clock } = makeHistory();
    h.release('started', '0.1.56', undefined, clock.t);
    h.release('started', '0.1.56', undefined, clock.t + MIN); // same version again (every reconnect): nothing
    clock.t += 10 * MIN; h.release('found', '0.1.57', undefined, clock.t);
    h.release('found', '0.1.57', undefined, clock.t + 1); // the same step twice in a row: nothing
    clock.t += 4 * MIN; h.release('ready', '0.1.57', undefined, clock.t);
    clock.t += 50 * MIN; h.release('restart', '0.1.57', undefined, clock.t);
    clock.t += MIN; h.release('started', '0.1.57', undefined, clock.t);
    clock.t += 60 * MIN; h.release('failed', '0.1.58', 'Could not reach the update server', clock.t);
    const r = h.releases(30);
    expect(r.map((x) => [x.kind, x.version, x.fromVersion])).toEqual([
      ['failed', '0.1.58', null], ['installed', '0.1.57', '0.1.56'], ['started', '0.1.57', '0.1.56'], ['restart', '0.1.57', null], ['ready', '0.1.57', null], ['found', '0.1.57', null], ['started', '0.1.56', null],
    ]);
    expect(r.find((x) => x.kind === 'ready')?.tookMs).toBe(4 * MIN);
    expect(r.find((x) => x.kind === 'installed')?.tookMs).toBe(MIN);
    expect(r[0]).toMatchObject({ detail: 'Could not reach the update server' });
    expect(db.prepare('SELECT COUNT(*) AS n FROM release_events').get()).toEqual({ n: 7 });
  });

  it('the switch: off records nothing new; reset clears both tables', () => {
    let on = true;
    const { db, h, clock } = makeHistory(() => on);
    h.jobStart({ id: 'j1', sessionId: 's1', kind: 'sdk', taskType: null, at: T0, stuck: null });
    on = false;
    h.jobStart({ id: 'j2', sessionId: 's1', kind: 'sdk', taskType: null, at: T0, stuck: null });
    h.release('started', '0.1.56', undefined, clock.t);
    expect(h.jobs(10).map((j) => j.id)).toEqual(['j1']);
    expect(h.releases(10)).toEqual([]);
    h.reset();
    expect(db.prepare('SELECT COUNT(*) AS n FROM job_history').get()).toEqual({ n: 0 });
  });
});

describe('BackgroundJobs feed the history (IDX-732 P5)', () => {
  function rig() {
    let now = 10_000;
    const stored = new Map<string, Message>();
    const events: string[] = [];
    const alive = new Set<number>([4242]);
    const jobs = new BackgroundJobs({
      now: () => now,
      put: (_s, m) => { stored.set(m.id, MessageSchema.parse(m) as Message); },
      folder: () => '/work/proj', getMessage: (id) => stored.get(id), recentMessages: () => [...stored.values()],
      onEnded: () => undefined, log: () => undefined, home: '/Users/me',
      alive: (pid) => alive.has(pid), ps: async () => [], setInterval: () => 1, clearInterval: () => undefined,
      history: {
        jobStart: (j) => { events.push(`start ${j.id} ${j.kind} ${j.stuck ?? '-'} ${j.at}`); },
        jobEnd: (id, outcome, at) => { events.push(`end ${id} ${outcome} ${at}`); },
        jobResume: (id) => { events.push(`resume ${id}`); },
      },
    });
    const msg = (m: Omit<Message, 'sessionId'>): Message => MessageSchema.parse({ sessionId: 's1', ...m }) as Message;
    return { jobs, events, alive, stored, msg, advance: (ms: number) => { now += ms; } };
  }

  it('a detached job: start with its call time, end when its process goes', async () => {
    const r = rig();
    r.jobs.observe('s1', r.msg({ id: 'a1', role: 'assistant', ts: 9_000, parts: [{ type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'cd sub && nohup python3 pull2.py > upload.log 2>&1 & echo $!' } }] }));
    r.jobs.observe('s1', r.msg({ id: 't1', role: 'tool', ts: 9_000, parts: [{ type: 'tool_result', id: 'tu1', output: '4242\n', isError: false }] }));
    await new Promise((x) => setTimeout(x, 0));
    expect(r.events).toEqual(['start detached-tu1-0 detached - 9000']);
    r.alive.delete(4242);
    r.advance(5_000);
    r.jobs.tick();
    expect(r.events.at(-1)).toBe('end detached-tu1-0 ended 15000');
  });

  it('an SDK background task: start when it first runs (not a sub-agent), end on the running -> done edge, never twice', () => {
    const r = rig();
    const task = (status: 'running' | 'completed' | 'failed', taskType: string, taskId: string) => r.msg({ id: `task:${taskId}`, role: 'system', ts: 1, parts: [{ type: 'task', taskId, taskType, description: 'until pgrep -f "build x" > /dev/null; do sleep 5; done', status, background: true, startedAt: 2_000 }] });
    r.jobs.observe('s1', task('running', 'local_bash', 'b1'));
    r.jobs.observe('s1', task('running', 'local_bash', 'b1')); // a repeat of the same row
    r.jobs.observe('s1', task('running', 'local_agent', 'a1')); // a sub-agent is the turn itself, not a job
    r.advance(1_000);
    r.jobs.observe('s1', task('failed', 'local_bash', 'b1'));
    r.jobs.observe('s1', task('failed', 'local_bash', 'b1'));
    r.jobs.observe('s1', task('completed', 'local_agent', 'a1'));
    expect(r.events).toEqual(['start b1 sdk self-match 2000', 'end b1 failed 11000']);
  });
});

describe('time.insights and release.event through the real host', () => {
  let host: RunningHost | undefined;
  let dir = '';
  afterEach(async () => { await host?.close(); host = undefined; rmSync(dir, { recursive: true, force: true }); });

  // Two real host boots plus polls for a permission and a span. vitest's 5s default is the whole budget; a parallel
  // host run spends that on startup before the assertions run. port: 0, so this is not a fixed-port collision.
  it('turns, waits (Mac vs phone), jobs that survive a restart, releases, coverage, and the ticket address setting', async () => {
    dir = mkdtempSync(join(tmpdir(), 'idx-diag-'));
    const clock = { t: T0 };
    const boot = () => startHost({ dataDir: dir, port: 0, eagerResume: 0, insecureSecrets: true, now: () => clock.t, ...hermeticClis(), drivers: { claude: (id) => new FakeDriver(id, { autoReply: true, permissionPrefix: '!perm', now: () => clock.t }) }, timeExportDir: () => join(dir, 'dl') });
    host = await boot();
    let client = createRpcClient(new WebSocket(host.url));
    await client.ready;
    const { mkdirSync } = await import('node:fs');
    mkdirSync(join(dir, 'proj'), { recursive: true });
    const p = await client.call('project.create', { path: join(dir, 'proj') });
    const s = await client.call('session.create', { projectId: p.id, kind: 'claude', profileId: 'personal', title: 'Build IDX-732 history' });
    await client.call('time.presence', { idleMs: 0, locked: false, asleep: false, appFocused: true });
    await client.call('approvals.focus', { windowId: 'w1', focused: true, sessionId: s.id });
    await client.call('session.send', { id: s.id, input: { text: '!perm ls' } });
    for (let i = 0; i < 200 && !(await client.call('attention.list', {})).some((a) => a.kind === 'permission'); i++) await new Promise((r) => setTimeout(r, 20));
    clock.t += 3 * MIN;
    await client.call('time.presence', { idleMs: 0, locked: false, asleep: false, appFocused: true });
    const pid = (await client.call('session.messages', { id: s.id })).pendingPermissions[0]!.id;
    await client.call('session.answerPermission', { id: s.id, permissionId: pid, decision: 'allow' });
    // a chat whose title has no key but whose IDX-702 label does: the span carries the label's ticket
    const s2 = await client.call('session.create', { projectId: p.id, kind: 'claude', profileId: 'personal', title: 'No key in this title' });
    host.context.deps.db.prepare('UPDATE sessions SET labels = ? WHERE id = ?').run(JSON.stringify({ ticket: 'IDX-9' }), s2.id);
    await client.call('session.send', { id: s2.id, input: { text: 'hello' } });
    for (let i = 0; i < 200 && !host.context.deps.db.prepare("SELECT 1 FROM time_spans WHERE kind = 'agent' AND session_id = ?").get(s2.id); i++) await new Promise((r) => setTimeout(r, 20));
    expect(host.context.deps.db.prepare("SELECT ticket_key AS k FROM time_spans WHERE kind = 'agent' AND session_id = ?").get(s2.id)).toEqual({ k: 'IDX-9' });
    // release steps
    await client.call('release.event', { kind: 'started', version: '0.1.56' });
    await client.call('release.event', { kind: 'found', version: '0.1.57' });
    clock.t += 2 * MIN;
    await client.call('release.event', { kind: 'ready', version: '0.1.57' });
    // a detached job the host knows about, left open
    host.context.deps.db.prepare("INSERT INTO job_history (id, session_id, project_id, kind, task_type, start_ts) VALUES ('jx', ?, ?, 'sdk', 'local_bash', ?)").run(s.id, p.id, T0);
    clock.t += 5 * MIN;
    const ins = await client.call('time.insights', { from: T0 - 24 * 60 * MIN, to: T0 + 24 * 60 * MIN });
    expect(ins.turns.find((t) => t.sessionId === s.id)).toMatchObject({ ticketKey: 'IDX-732', cli: 'claude' });
    expect(ins.waits.total.n).toBe(1);
    expect(ins.waits.byWhere.mac.n + ins.waits.byWhere.auto.n).toBe(1);
    expect(ins.waits.byCause.permission.median).toBeGreaterThanOrEqual(3 * MIN);
    expect(ins.releases.map((r) => r.kind)).toEqual(['ready', 'found', 'started']);
    expect(ins.releases[0]!.tookMs).toBe(2 * MIN);
    expect(ins.jobs.map((j) => j.id)).toEqual(['jx']);
    expect(ins.coverage[0]!.elapsed).toBeGreaterThan(0);
    // ticket address
    expect((await client.call('settings.get', {})).trackerBaseUrl).toBeUndefined();
    await client.call('settings.set', { trackerBaseUrl: 'https://t.example/browse/' });
    expect((await client.call('settings.get', {})).trackerBaseUrl).toBe('https://t.example/browse/');
    // restart: the job left open ends at the last heartbeat (interrupted), the history is still there
    client.close();
    await host.close();
    host = undefined;
    clock.t += 60 * MIN;
    host = await boot();
    client = createRpcClient(new WebSocket(host.url));
    await client.ready;
    const after = await client.call('time.insights', { from: T0 - 24 * 60 * MIN, to: T0 + 24 * 60 * MIN });
    expect(after.jobs[0]).toMatchObject({ id: 'jx', outcome: 'interrupted', closedByRestart: true });
    expect(after.releases.map((r) => r.kind)).toEqual(['ready', 'found', 'started']);
    expect((await client.call('time.reset', {})).deleted).toBeGreaterThan(0);
    const cleared = await client.call('time.insights', { from: T0 - 24 * 60 * MIN, to: T0 + 24 * 60 * MIN });
    expect(cleared.jobs).toEqual([]);
    expect(cleared.releases).toEqual([]);
    client.close();
  }, 30_000);
});

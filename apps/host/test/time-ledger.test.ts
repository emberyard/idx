import { createRpcClient } from '@idx/protocol/rpc';
import { WebSocket } from 'ws';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { TIME_LEDGER } from '@idx/protocol/config-time-ledger';
import { openDatabase, type Db } from '../src/db/database.js';
import { TimeLedger } from '../src/time/time-ledger.js';
import { startHost, type RunningHost } from '../src/start-host.js';
import { FakeDriver } from '../src/sessions/fake-driver.js';
import { hermeticClis } from './helpers.js';

const T0 = new Date(2026, 9, 31, 9).getTime();
const MIN = 60_000;

function make(db: Db = openDatabase(':memory:'), opts: { on?: () => boolean; clock?: { t: number } } = {}) {
  const clock = opts.clock ?? { t: T0 };
  const dir = mkdtempSync(join(tmpdir(), 'idx-time-'));
  const logs: string[] = [];
  const ledger = new TimeLedger({
    db, now: () => clock.t, log: (m) => { logs.push(m); }, timers: false,
    settings: { get: () => ({ usageTracking: opts.on ? opts.on() : true }) },
    chat: (id) => ({ projectId: 'p1', cli: 'claude', ticketKey: 'IDX-732', basis: 'exact' as const, ...(id === 'gone' ? {} : {}) }),
    exportDir: () => dir,
  });
  const rows = () => db.prepare('SELECT * FROM time_spans ORDER BY start_ts, kind').all() as Array<Record<string, unknown>>;
  /** Time passes like in the app: a presence sample (input just now) and a tick every 15 s. */
  const advance = (ms: number) => {
    for (let left = ms; left > 0; left -= TIME_LEDGER.presenceTickMs) {
      clock.t += Math.min(left, TIME_LEDGER.presenceTickMs);
      ledger.presence({ idleMs: 0, locked: false, asleep: false, appFocused: true });
      ledger.tick();
    }
  };
  return { db, ledger, clock, dir, logs, rows, advance };
}

describe('TimeLedger (IDX-732)', () => {
  const dirs: string[] = [];
  afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

  it('a crash: open spans close at their last heartbeat (closed by restart), and the time IDX was down is one "IDX closed" gap', () => {
    const db = openDatabase(':memory:');
    const a = make(db); dirs.push(a.dir);
    a.ledger.start();
    a.ledger.presence({ idleMs: 0, locked: false, asleep: false, appFocused: true });
    a.ledger.focus('w1', true, 's1');
    a.ledger.observe('session.event', { sessionId: 's2', event: { type: 'status', status: 'working' } });
    a.advance(2 * MIN); // heartbeats at T0 + 1 min and T0 + 2 min
    a.clock.t = T0 + 2 * MIN + 30_000; // ... then the host is SIGKILLed: no close()
    // next start, 1 h later
    const b = make(db, { clock: { t: T0 + 62 * MIN } }); dirs.push(b.dir);
    b.ledger.start();
    const rows = b.rows();
    const focus = rows.find((r) => r['kind'] === 'focus')!;
    const agent = rows.find((r) => r['kind'] === 'agent')!;
    expect(focus).toMatchObject({ start_ts: T0, end_ts: T0 + 2 * MIN, closed_by_restart: 1, session_id: 's1', ticket_key: 'IDX-732' });
    expect(agent).toMatchObject({ start_ts: T0, end_ts: T0 + 2 * MIN, closed_by_restart: 1 });
    expect(rows.find((r) => r['kind'] === 'gap' && r['cause'] === 'closed')).toMatchObject({ start_ts: T0 + 2 * MIN, end_ts: T0 + 62 * MIN });
    expect(b.logs.some((l) => /closed 2 span/.test(l))).toBe(true);
    // the summary says it: 1 h of "IDX closed", not zero; the 2 restart-closed spans are counted
    const s = b.ledger.summary(T0, T0 + 62 * MIN);
    expect(s.totals.focus).toBe(2 * MIN);
    expect(s.totals.gaps.closed).toBe(60 * MIN);
    expect(s.totals.restartClosed).toBe(2);
  });

  it('a graceful close ends spans now; the next start writes the gap from there', () => {
    const db = openDatabase(':memory:');
    const a = make(db); dirs.push(a.dir);
    a.ledger.start();
    a.ledger.presence({ idleMs: 0, locked: false, asleep: false, appFocused: true });
    a.ledger.focus('w1', true, 's1');
    a.advance(5 * MIN);
    a.ledger.close();
    const b = make(db, { clock: { t: T0 + 10 * MIN } }); dirs.push(b.dir);
    b.ledger.start();
    const rows = b.rows();
    expect(rows.find((r) => r['kind'] === 'focus')).toMatchObject({ end_ts: T0 + 5 * MIN, closed_by_restart: 0 });
    expect(rows.find((r) => r['cause'] === 'closed')).toMatchObject({ start_ts: T0 + 5 * MIN, end_ts: T0 + 10 * MIN });
  });

  it('the switch is the usage ledger\'s: off writes one "off" gap and nothing else; Reset deletes every span; Export JSON and CSV (0600)', () => {
    let on = true;
    const m = make(openDatabase(':memory:'), { on: () => on }); dirs.push(m.dir);
    m.ledger.start();
    m.ledger.presence({ idleMs: 0, locked: false, asleep: false, appFocused: true });
    m.ledger.focus('w1', true, 's1');
    on = false;
    m.clock.t = T0 + MIN;
    m.ledger.focus('w1', true, 's2');
    m.ledger.observe('session.event', { sessionId: 's3', event: { type: 'status', status: 'working' } });
    expect(m.rows().map((r) => [r['kind'], r['cause'], r['end_ts']])).toEqual([['focus', null, T0 + MIN], ['gap', 'off', null]]);
    expect(m.ledger.status()).toMatchObject({ enabled: false, rows: 2, open: 1 });
    on = true;
    m.advance(MIN);
    expect(m.rows().find((r) => r['cause'] === 'off')!['end_ts']).toBe(T0 + MIN + TIME_LEDGER.presenceTickMs); // the first input after the switch came back
    const json = m.ledger.export('json');
    const csv = m.ledger.export('csv');
    for (const f of [json, csv]) { expect(existsSync(f.path)).toBe(true); expect(statSync(f.path).mode & 0o777).toBe(0o600); }
    expect(JSON.parse(readFileSync(json.path, 'utf8'))).toMatchObject({ schema: 1, table: 'time_spans', idleLimitMs: TIME_LEDGER.idleLimitMs });
    expect(readFileSync(csv.path, 'utf8').split('\n')[0]).toBe('id,kind,start_ts,end_ts,hb_ts,day,project_id,session_id,cli,ticket_key,window_id,basis,cause,end_cause,closed_by_restart');
    expect(m.ledger.reset()).toBeGreaterThan(0);
    // what is true now starts again (the focused chat, the working agent)
    expect(m.rows().every((r) => r['start_ts'] === T0 + 2 * MIN && r['end_ts'] === null)).toBe(true);
  });

  it('a write that fails is logged, never thrown', () => {
    const m = make(); dirs.push(m.dir);
    m.ledger.start();
    m.db.exec('DROP TABLE time_spans');
    expect(() => m.ledger.focus('w1', true, 's1')).not.toThrow();
    m.ledger.presence({ idleMs: 0, locked: false, asleep: false });
    expect(m.logs).toContain('time ledger write failed');
  });

  it('a frozen host between ticks (the Mac slept unreported) becomes an asleep gap', () => {
    const m = make(); dirs.push(m.dir);
    m.ledger.start();
    m.ledger.observe('session.event', { sessionId: 's2', event: { type: 'status', status: 'working' } });
    m.advance(15_000);
    m.clock.t = T0 + 90 * MIN;
    m.ledger.tick();
    const gap = m.rows().find((r) => r['cause'] === 'asleep')!;
    expect(gap).toMatchObject({ start_ts: T0 + 15_000, end_ts: T0 + 90 * MIN });
    expect(m.ledger.summary(T0, T0 + 90 * MIN).totals.agent).toBe(15_000);
  });
});

describe('time.* RPC through the real host (focus report, presence, a permission wait, the switch)', () => {
  let host: RunningHost | undefined;
  let dir = '';
  afterEach(async () => { await host?.close(); host = undefined; rmSync(dir, { recursive: true, force: true }); });

  it('records your focus, the agent turn, the wait from request to answer and the review; summary and session totals agree', async () => {
    dir = mkdtempSync(join(tmpdir(), 'idx-time-rpc-'));
    const clock = { t: T0 };
    const boot = () => startHost({ dataDir: dir, port: 0, eagerResume: 0, insecureSecrets: true, now: () => clock.t, ...hermeticClis(), drivers: { claude: (id) => new FakeDriver(id, { autoReply: true, permissionPrefix: '!perm', now: () => clock.t }) }, timeExportDir: () => join(dir, 'dl') });
    host = await boot();
    const client = createRpcClient(new WebSocket(host.url));
    await client.ready;
    const { mkdirSync } = await import('node:fs');
    mkdirSync(join(dir, 'proj'), { recursive: true });
    const p = await client.call('project.create', { path: join(dir, 'proj') });
    const s = await client.call('session.create', { projectId: p.id, kind: 'claude', profileId: 'personal', title: 'Build IDX-732 time ledger' });
    await client.call('time.presence', { idleMs: 0, locked: false, asleep: false, appFocused: true });
    await client.call('approvals.focus', { windowId: 'w1', focused: true, sessionId: s.id });
    const pass = async (ms: number) => { clock.t += ms; await client.call('time.presence', { idleMs: 0, locked: false, asleep: false, appFocused: true }); };
    await pass(MIN);
    await client.call('session.send', { id: s.id, input: { text: '!perm ls' } });
    const waitFor = async (what: string, pred: () => Promise<boolean>) => {
      for (let i = 0; i < 200; i++) { if (await pred()) return; await new Promise((r) => setTimeout(r, 20)); }
      throw new Error(`timed out waiting for ${what}`);
    };
    await waitFor('permission item', async () => (await client.call('attention.list', {})).some((a) => a.kind === 'permission'));
    await pass(2 * MIN); // two minutes waiting on you (presence every 15 s in the app; one sample is enough here)
    const pid = (await client.call('session.messages', { id: s.id })).pendingPermissions[0]!.id;
    await client.call('session.answerPermission', { id: s.id, permissionId: pid, decision: 'allow' });
    await waitFor('review', async () => host!.context.time.snapshot().review !== null);
    await pass(MIN); // a minute reading the reply
    const sum = await client.call('time.summary', { from: T0 - MIN, to: T0 + 10 * MIN });
    expect(sum.totals.focus).toBe(4 * MIN);
    expect(sum.totals.wait).toBe(2 * MIN);
    expect(sum.totals.waits).toBe(1);
    expect(sum.totals.review).toBe(MIN);
    expect(sum.totals.gaps.before).toBe(MIN); // the minute before recording began is "not measured", never 0
    expect(sum.tickets.map((t: { ticketKey: string | null }) => t.ticketKey)).toEqual(['IDX-732']);
    const one = await client.call('time.session', { sessionId: s.id });
    expect(one).toMatchObject({ focus: 4 * MIN, wait: 2 * MIN, review: MIN, waits: 1 });
    const waitRow = host.context.deps.db.prepare("SELECT * FROM time_spans WHERE kind = 'wait'").get() as Record<string, unknown>;
    expect(waitRow).toMatchObject({ cause: 'permission', end_cause: 'answered', start_ts: T0 + MIN });
    // switch off through the usage ledger's setting
    await client.call('settings.set', { usageTracking: false } as never);
    await pass(MIN);
    await client.call('approvals.focus', { windowId: 'w1', focused: true, sessionId: null });
    expect(await client.call('time.status', {})).toMatchObject({ enabled: false, idleLimitMs: TIME_LEDGER.idleLimitMs });
    expect(host.context.time.snapshot()).toMatchObject({ running: false, gap: 'off', focus: null });
    const out = await client.call('time.export', { format: 'csv' });
    expect(existsSync(out.path)).toBe(true);
    expect(readFileSync(out.path, 'utf8')).not.toMatch(/!perm|ls\b/); // ids and times only, never what was typed
    expect((await client.call('time.reset', {})).deleted).toBeGreaterThan(0);
    client.close();
  });
});

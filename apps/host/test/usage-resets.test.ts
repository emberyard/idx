import { beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type Db } from '../src/db/database.js';
import { UsageResets, clusterWindows } from '../src/usage/usage-resets.js';
import { UsageSamples } from '../src/usage/usage-samples.js';

// IDX-1595: one row per account per plan window at every reset. Hand-written readings only.
const H = 3_600_000;
const T0 = Date.UTC(2026, 10, 20, 0, 0, 0);
let db: Db;
let now = T0 + 40 * H;
let on = true;
const log = (): void => undefined;

beforeEach(() => { db = openDatabase(':memory:'); now = T0 + 40 * H; on = true; });

const resets = (): UsageResets => new UsageResets({ db, now: () => now, enabled: () => on, log });
const samples = (hook?: (a: string, w: string) => void): UsageSamples => new UsageSamples({ db, now: () => now, enabled: () => on, log, onRollover: hook });
const win = (percent: number | undefined, resetsAt: number | undefined) => [{ id: 'five_hour', ...(percent === undefined ? {} : { percent }), ...(resetsAt === undefined ? {} : { resetsAt }) }];

describe('limit reset rows', () => {
  it('writes the closed window\'s row when a reading shows the window rolled over', () => {
    const r = resets();
    const s = samples((a, w) => { r.onRollover(a, w); });
    const reset1 = T0 + 5 * H;
    s.record('acct', win(20, reset1), 'sdk-usage', T0 + 1 * H);
    s.record('acct', win(61, reset1), 'sdk-usage', T0 + 3 * H + 30 * 60_000);
    expect(r.list({})).toHaveLength(0); // still running
    now = T0 + 6 * H;
    s.record('acct', win(2, reset1 + 5 * H), 'sdk-usage', reset1 + H);
    const rows = r.list({});
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ accountId: 'acct', windowId: 'five_hour', resetAt: reset1, lastPercent: 61, readings: 2, atLeast: true, source: 'live', windowStart: reset1 - 5 * H });
    expect(rows[0]!.lastReadAt).toBe(T0 + 3 * H + 30 * 60_000);
  });

  it('a last reading within the hour before the reset is not an "at least"', () => {
    const r = resets();
    const s = samples((a, w) => { r.onRollover(a, w); });
    const reset1 = T0 + 5 * H;
    s.record('acct', win(88, reset1), 'sdk-usage', reset1 - 20 * 60_000);
    now = reset1 + H;
    s.record('acct', win(1, reset1 + 5 * H), 'sdk-usage', reset1 + 10 * 60_000);
    expect(r.list({})[0]).toMatchObject({ lastPercent: 88, atLeast: false });
  });

  it('a window with no percent in any reading keeps lastPercent null, never 0', () => {
    const r = resets();
    const s = samples((a, w) => { r.onRollover(a, w); });
    s.record('acct', win(undefined, T0 + 5 * H), 'chat-event', T0 + H);
    now = T0 + 7 * H;
    s.record('acct', win(3, T0 + 10 * H), 'sdk-usage', T0 + 6 * H);
    expect(r.list({})[0]).toMatchObject({ lastPercent: null, lastReadAt: null, atLeast: false, readings: 1 });
  });

  it('the backfill rebuilds rows from stored readings (also windows nobody saw roll over), and a second run adds nothing', () => {
    const s = samples();
    for (let w = 0; w < 3; w++) {
      const reset = T0 + (w + 1) * 5 * H;
      s.record('a1', win(10 * (w + 1), reset), 'sdk-usage', reset - 2 * H);
      s.record('a2', win(50 + w, reset), 'sdk-usage', reset - 30 * 60_000);
    }
    now = T0 + 20 * H;
    const r = resets();
    expect(r.sweep()).toBe(6);
    expect(r.sweep()).toBe(0);
    const a1 = r.list({ accountId: 'a1' });
    expect(a1.map((x) => x.lastPercent)).toEqual([30, 20, 10]);
    expect(a1.every((x) => x.source === 'backfill' && x.atLeast)).toBe(true);
    expect(r.list({ accountId: 'a2' }).every((x) => !x.atLeast)).toBe(true);
    expect(r.list({ windowId: 'seven_day' })).toHaveLength(0);
  });

  it('ticket 1998: the sliced sweep writes the same rows as the one-go sweep, across pages and equal times', async () => {
    const ins = db.prepare("INSERT INTO usage_samples (account_id, window_id, percent, resets_at, source, basis, measured_at) VALUES (?, ?, ?, ?, 'chat-event', 'measured', ?)");
    for (let i = 0; i < 1800; i++) ins.run(`a${i % 3}`, 'five_hour', i % 100, T0 + (Math.floor(i / 300) + 1) * H, T0 + Math.floor(i / 6) * 1000);
    const rows = (): unknown => db.prepare('SELECT account_id, window_id, reset_at, last_percent, last_read_at, readings, at_least FROM usage_resets ORDER BY 1, 2, 3').all();
    const n = resets().sweep();
    const whole = rows();
    resets().reset();
    expect(await resets().sweepSliced()).toBe(n);
    expect(rows()).toEqual(whole);
    expect(n).toBeGreaterThan(0);
  });

  it('a window still running at the time is not a reset yet', () => {
    const s = samples();
    s.record('a1', win(10, now + H), 'sdk-usage', now - H);
    expect(resets().sweep()).toBe(0);
  });

  it('Off writes nothing', () => {
    const s = samples();
    s.record('a1', win(10, T0 + 5 * H), 'sdk-usage', T0 + H);
    on = false;
    expect(resets().sweep()).toBe(0);
    expect(resets().onRollover('a1', 'five_hour')).toBe(0);
    expect(db.prepare('SELECT COUNT(*) AS n FROM usage_resets').get()).toEqual({ n: 0 });
  });

  it('readings with no reset time join the window still open at their time', () => {
    const c = clusterWindows([
      { percent: 10, resets_at: T0 + 5 * H, measured_at: T0 + H },
      { percent: 40, resets_at: null, measured_at: T0 + 4 * H },
      { percent: 5, resets_at: T0 + 10 * H, measured_at: T0 + 6 * H },
    ]);
    expect(c).toHaveLength(2);
    expect(c[0]).toMatchObject({ lastPercent: 40, readings: 2 });
  });
});

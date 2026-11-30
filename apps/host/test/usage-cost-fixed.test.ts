import { describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/database.js';
import { queryActivity } from '../src/usage/usage-activity.js';
import { SessionStore } from '../src/sessions/session-store.js';

// IDX-1519: rows written before the fix hold, for the first reply after each resume, the whole running total. The page recomputes
// each reply's cost from the totals the chat stored, so those rows read correctly with no migration.
const NOW = Date.now();
const H = 3_600_000;

function seed() {
  const db = openDatabase(':memory:');
  db.prepare(`INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('p1', 'p', '/x/p1', 'repo', 1, 1)`).run();
  const chat = (id: string, kind: string) => db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES (?, 'p1', 'personal', ?, ?, 'idle', 1, 1, 1)`).run(id, kind, id);
  chat('c1', 'claude'); chat('c2', 'claude'); chat('g1', 'grok');
  let n = 0;
  // `total` is what the CLI's running total showed; `stored` is what the OLD code booked into the ledger.
  const reply = (session: string, cli: string, total: number | null, stored: number | null, minsAgo: number) => {
    const id = `m${n += 1}`; const ts = NOW - minsAgo * 60_000;
    const part = { type: 'usage', inputTokens: 1, outputTokens: 1, durationMs: 1, costUsd: stored, totalCostUsd: total, totalTokens: 2 };
    db.prepare(`INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, 'system', ?, ?)`).run(id, session, JSON.stringify([{ type: 'worked', durationMs: 1, toolCount: 1 }, part]), ts);
    db.prepare(`INSERT INTO usage_events (id, kind, ts, day, cli, origin, account_id, metered, in_total, out, cost_usd, cost_source, session_id, project_id)
      VALUES (?, 'turn', ?, '2026-11-04', ?, 'chat', 'acct', 1, 1, 1, ?, ?, ?, 'p1')`).run(`turn:${id}`, ts, cli, stored, stored === null ? 'none' : 'cli', session);
  };
  // c1: three replies in one process (0.5, 1.2, 2.0), then a resume where the CLI restored 2.0 and old code booked 2.4 and 3.1
  reply('c1', 'claude', 0.5, 0.5, 60); reply('c1', 'claude', 1.2, 0.7, 50); reply('c1', 'claude', 2.0, 0.8, 40);
  reply('c1', 'claude', 2.4, 2.4, 30); reply('c1', 'claude', 3.1, 0.7, 20);
  // c2: every reply after its own resume (old code booked each running total): 100, 100.5, 101.2
  reply('c2', 'claude', 100, 100, 15); reply('c2', 'claude', 100.5, 100.5, 10); reply('c2', 'claude', 101.2, 101.2, 5);
  // a reply that reported no cost, a Grok reply whose total is its own turn cost, a claude row whose message is gone
  reply('c1', 'claude', null, null, 2);
  reply('g1', 'grok', 4, 4, 3);
  db.prepare(`INSERT INTO usage_events (id, kind, ts, day, cli, origin, account_id, metered, in_total, out, cost_usd, cost_source, session_id, project_id)
    VALUES ('turn:gone', 'turn', ?, '2026-11-04', 'claude', 'chat', 'acct', 1, 1, 1, 9, 'cli', 'c1', 'p1')`).run(NOW - 1 * 60_000);
  return db;
}
const rowsBy = (db: ReturnType<typeof seed>, groupBy: 'cli' | 'chat') => queryActivity(db, { sinceMs: NOW - 2 * 24 * H, groupBy } as never, NOW);

describe('Activity cost reads each reply once (IDX-1519)', () => {
  it('a chat sums to its final running total, resumes included', () => {
    const db = seed();
    const r = rowsBy(db, 'chat');
    const chat = (k: string) => r.rows.find((x) => x.label === k || x.key === k);
    expect(chat('c1')!.costCliUsd).toBeCloseTo(3.1 + 9, 6); // 3.1 from the totals + the row whose message is gone, kept as stored
    expect(chat('c2')!.costCliUsd).toBeCloseTo(101.2, 6);   // was 301.7 before
  });
  it('other CLIs and rows with no stored total keep what they have; a reply with no cost stays not reported', () => {
    const db = seed();
    const byCli = rowsBy(db, 'cli');
    expect(byCli.rows.find((x) => x.key === 'grok')!.costCliUsd).toBe(4);
    expect(byCli.totals.costCliUsd).toBeCloseTo(3.1 + 9 + 101.2 + 4, 6);
    expect(byCli.totals.unpricedTurns).toBe(1);
  });
  it('the stored rows are untouched in the database (read-time only)', () => {
    const db = seed();
    rowsBy(db, 'cli');
    const stored = db.prepare(`SELECT SUM(cost_usd) AS s FROM usage_events WHERE session_id = 'c2'`).get() as { s: number };
    expect(stored.s).toBeCloseTo(301.7, 6);
  });
  it('store.lastTotalCost returns the newest stored running total, undefined when none', () => {
    const db = seed();
    const store = new SessionStore(db as never);
    expect(store.lastTotalCost('c1')).toBeCloseTo(3.1, 6);
    expect(store.lastTotalCost('c2')).toBeCloseTo(101.2, 6);
    expect(store.lastTotalCost('nope')).toBeUndefined();
  });
});

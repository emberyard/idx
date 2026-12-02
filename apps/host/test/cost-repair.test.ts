import { describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { chatCostTotal, correctedReplyCosts, withCorrectedCosts } from '@idx/protocol/measured';
import { localDay } from '@idx/protocol/observability';
import type { Part } from '@idx/protocol/schemas';
import { migrate, migrations, openDatabase, type Db } from '../src/db/database.js';
import { CostRepair, planChat } from '../src/usage/cost-repair.js';
import { UsageLedger } from '../src/usage/usage-ledger.js';
import { queryActivity } from '../src/usage/usage-activity.js';
import { USAGE_EVENTS_FIXED, usageEventsFixed } from '../src/usage/usage-cost-fixed.js';
import { fixedEvents, forgetFixedEvents } from '../src/usage/usage-cost-cache.js';
import { appendFileSync } from 'node:fs';
import { SupervisorService } from '../src/supervisor/supervisor-service.js';

// IDX-1519: the one-time repair of stored cost figures. `total` is the CLI's running total a reply reported, `stored` what the OLD driver booked.
const NOW = Date.now();
type Reply = { total: number | null; stored: number | null; model?: string };

function emptyDb(): Db {
  const db = openDatabase(':memory:');
  db.prepare(`INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('p1', 'p', '/x/p1', 'repo', 1, 1)`).run();
  return db;
}

let seq = 0;
function addChat(db: Db, id: string, kind: string, replies: readonly Reply[], opts: { ledger?: boolean; start?: number } = {}): string[] {
  db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES (?, 'p1', 'personal', ?, ?, 'idle', 1, 1, 1)`).run(id, kind, id);
  const ids: string[] = [];
  replies.forEach((r, i) => {
    const mid = `m${seq += 1}`;
    ids.push(mid);
    const ts = (opts.start ?? NOW - 3_600_000) + i * 1000;
    const part = { type: 'usage', inputTokens: 100 + i, outputTokens: 10 + i, durationMs: 5, costUsd: r.stored, totalCostUsd: r.total, totalTokens: 110, cacheReadTokens: 7, ...(r.model ? { model: r.model } : {}) };
    db.prepare(`INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, 'system', ?, ?)`).run(mid, id, JSON.stringify([{ type: 'worked', durationMs: 1, toolCount: 1 }, part]), ts);
    if (opts.ledger !== false) {
      db.prepare(`INSERT INTO usage_events (id, kind, ts, day, cli, origin, account_id, metered, in_total, out, cost_usd, cost_source, session_id, project_id)
        VALUES (?, 'turn', ?, ?, ?, 'chat', 'personal', 1, ?, ?, ?, ?, ?, 'p1')`).run(`turn:${mid}`, ts, localDay(ts), kind, 100 + i, 10 + i, r.stored !== null && r.stored > 0 ? r.stored : null, r.stored !== null && r.stored > 0 ? 'cli' : 'none', id);
    }
  });
  return ids;
}

const partOf = (db: Db, mid: string): Record<string, unknown> => (JSON.parse((db.prepare('SELECT parts FROM messages WHERE id = ?').get(mid) as { parts: string }).parts) as Array<Record<string, unknown>>).find((p) => p.type === 'usage')!;
const evOf = (db: Db, mid: string) => db.prepare('SELECT e.cost_usd, f.cost_usd_first, e.cost_source FROM usage_events e LEFT JOIN cost_repair_events f ON f.event_id = e.id WHERE e.id = ?').get(`turn:${mid}`) as { cost_usd: number | null; cost_usd_first: number | null; cost_source: string } | undefined;
const costs = (db: Db, ids: readonly string[]): Array<number | null> => ids.map((id) => partOf(db, id)['costUsd'] as number | null);
const snapshot = (db: Db) => ({
  messages: db.prepare('SELECT id, parts FROM messages ORDER BY id').all(),
  events: db.prepare('SELECT * FROM usage_events ORDER BY id').all(),
});

// c1: three replies in one process (0.5, 1.2, 2.0 total), a resume that restored 2.0 (old code booked the whole 2.4, real 0.4) and another reply (3.1)
const C1: Reply[] = [{ total: 0.5, stored: 0.5 }, { total: 1.2, stored: 0.7 }, { total: 2.0, stored: 0.8 }, { total: 2.4, stored: 2.4 }, { total: 3.1, stored: 0.7 }];

describe('the repair rewrites old stored costs with the shared rule (IDX-1519)', () => {
  it('a resume jump is charged its own share; the chat sums to its final running total; tokens and totals are untouched', () => {
    const db = emptyDb();
    const ids = addChat(db, 'c1', 'claude', C1);
    const before = ids.map((id) => partOf(db, id));
    expect(costs(db, ids).reduce<number>((n, c) => n + (c ?? 0), 0)).toBeCloseTo(5.1, 6);
    new CostRepair(db).runAll();
    expect(costs(db, ids)).toEqual([0.5, 0.7, 0.8, 0.4, 0.7]);
    expect(costs(db, ids).reduce<number>((n, c) => n + (c ?? 0), 0)).toBeCloseTo(3.1, 6);
    ids.forEach((id, i) => {
      const { costUsd: _c, costAsStoredUsd: _a, ...now } = partOf(db, id);
      const { costUsd: _b, ...was } = before[i]!;
      expect(now).toEqual(was); // every other field, tokens and totalCostUsd included, is exactly as it was
    });
  });

  it('keeps the first stored figure beside the corrected one, on the message and on the ledger row, only where it changed', () => {
    const db = emptyDb();
    const ids = addChat(db, 'c1', 'claude', C1);
    const r = new CostRepair(db);
    r.runAll();
    expect(partOf(db, ids[3]!)['costAsStoredUsd']).toBe(2.4);
    expect(evOf(db, ids[3]!)).toEqual({ cost_usd: 0.4, cost_usd_first: 2.4, cost_source: 'cli' });
    for (const k of [0, 1, 2, 4]) {
      expect('costAsStoredUsd' in partOf(db, ids[k]!)).toBe(false);
      expect(evOf(db, ids[k]!)!.cost_usd_first).toBeNull();
    }
    expect(r.status()).toEqual({ pending: 0, done: 1, changed: 1 });
    // undo: the audit field is enough to put every figure back
    for (const id of ids) {
      const p = partOf(db, id);
      expect(p['costAsStoredUsd'] ?? p['costUsd']).toBe(C1[ids.indexOf(id)]!.stored);
    }
  });

  it('a total that went down started over and counts whole; a reply with no total, a null cost or a zero stays as it was', () => {
    const db = emptyDb();
    const ids = addChat(db, 'c2', 'claude', [
      { total: 8, stored: 8 }, { total: 50, stored: 40 }, { total: 3, stored: 3 } /* /clear: the total started over */, { total: 3.5, stored: 0.5 },
      { total: null, stored: null }, { total: 0, stored: 0 }, { total: null, stored: 0.25 }, { total: 4, stored: 0.5 },
    ]);
    new CostRepair(db).runAll();
    // 3.5 -> 4 after the unreported ones: the change is 0.5, which is what it stored
    expect(costs(db, ids)).toEqual([8, 42, 3, 0.5, null, 0, 0.25, 0.5]);
    expect(evOf(db, ids[4]!)).toMatchObject({ cost_usd: null, cost_source: 'none' }); // not reported stays not reported, never 0
    expect(evOf(db, ids[5]!)).toMatchObject({ cost_usd: null, cost_source: 'none' }); // 0 stays 0 / none, never a figure
    expect(partOf(db, ids[4]!)['costUsd']).toBeNull();
    expect(partOf(db, ids[5]!)['costUsd']).toBe(0);
  });

  it('other agents keep what they stored; a Gemini 0 (no cost field) becomes not reported; a Grok 0 is left (it cannot be told from a reported 0)', () => {
    const db = emptyDb();
    // Grok restarts its own sum at 0 on every launch: 7 after 5 is a new 7, never "a change of 2".
    const grok = addChat(db, 'g1', 'grok', [{ total: 5, stored: 5 }, { total: 7, stored: 7 }, { total: 0, stored: 0 }]);
    const gem = addChat(db, 'm1', 'gemini', [{ total: 0, stored: 0 }, { total: 0, stored: 0 }], { ledger: true });
    new CostRepair(db).runAll();
    expect(costs(db, grok)).toEqual([5, 7, 0]);
    expect(costs(db, gem)).toEqual([null, null]);
    expect(partOf(db, gem[0]!)).toMatchObject({ costUsd: null, totalCostUsd: null, costAsStoredUsd: 0 });
    expect(partOf(db, gem[0]!)['inputTokens']).toBe(100);
    // the ledger already held null for a 0 cost: it stays null and "none"
    expect(evOf(db, gem[0]!)).toMatchObject({ cost_usd: null, cost_source: 'none' });
  });

  it('is idempotent: a second run, and a run after the chat was repaired, change nothing', () => {
    const db = emptyDb();
    addChat(db, 'c1', 'claude', C1);
    addChat(db, 'c2', 'claude', [{ total: 100, stored: 100 }, { total: 100.5, stored: 100.5 }]);
    addChat(db, 'm1', 'gemini', [{ total: 0, stored: 0 }]);
    const r = new CostRepair(db);
    r.runAll();
    const once = snapshot(db);
    r.runAll();
    expect(snapshot(db)).toEqual(once);
    // even with the marker rows dropped (a lost table), the already corrected rows are recomputed to the same figures
    db.prepare('DELETE FROM cost_repair').run();
    new CostRepair(db).runAll();
    expect(snapshot(db)).toEqual(once);
  });

  it('a chat with a message that is not valid JSON, and a chat with no usage, are skipped without stopping the rest', () => {
    const db = emptyDb();
    addChat(db, 'c1', 'claude', C1);
    db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES ('empty', 'p1', 'personal', 'claude', 'e', 'idle', 1, 1, 1)`).run();
    db.prepare(`INSERT INTO messages (id, session_id, role, parts, ts) VALUES ('bad', 'c1', 'system', '[{"type":"usage" broken', ?)`).run(NOW);
    expect(new CostRepair(db).runAll()).toMatchObject({ pending: 0, done: 2, changed: 1 });
  });

  it('works in chunks, one chat per transaction: a failing chat is rolled back whole and the others still complete', () => {
    const db = emptyDb();
    const a = addChat(db, 'a', 'claude', C1);
    const b = addChat(db, 'b', 'claude', C1);
    const c = addChat(db, 'c', 'claude', C1);
    const r = new CostRepair(db);
    expect(r.runChunk(0)).toBe(false); // a zero budget still does one chat, then gives the loop back
    expect(r.status().done).toBe(1);
    // a chat whose ledger write fails: nothing of it is kept, and it is not marked done
    db.exec(`CREATE TRIGGER fail_b BEFORE UPDATE ON usage_events WHEN NEW.id = 'turn:${b[3]!}' BEGIN SELECT RAISE(ABORT, 'disk full'); END;`);
    const done = new Set((db.prepare('SELECT session_id FROM cost_repair').all() as Array<{ session_id: string }>).map((x) => x.session_id));
    for (let i = 0; i < 5; i++) { try { r.runChunk(0); } catch { /* the failing chat */ } }
    expect(done.size).toBe(1);
    expect(costs(db, b)).toEqual(C1.map((x) => x.stored)); // rolled back whole
    expect(db.prepare(`SELECT 1 FROM cost_repair WHERE session_id = 'b'`).get()).toBeUndefined();
    db.exec('DROP TRIGGER fail_b');
    expect(r.runChunk(1000)).toBe(true);
    expect(r.status()).toMatchObject({ pending: 0, done: 3 });
    for (const ids of [a, b, c]) expect(costs(db, ids)).toEqual([0.5, 0.7, 0.8, 0.4, 0.7]);
  });

  it('runs in the background after start and finishes without blocking the caller', async () => {
    const db = emptyDb();
    addChat(db, 'c1', 'claude', C1);
    addChat(db, 'c2', 'claude', C1);
    const r = new CostRepair(db, { startDelayMs: 1, pauseMs: 1, chunkMs: 0 });
    r.start();
    expect(r.status().pending).toBe(2); // start() returns at once; nothing was done in the caller's turn
    for (let i = 0; i < 200 && r.status().pending > 0; i++) await new Promise((res) => setTimeout(res, 5));
    r.stop();
    expect(r.status()).toMatchObject({ pending: 0, done: 2 });
  });
});

describe('nothing is corrected twice (IDX-1519)', () => {
  it('the read-side rule passes repaired replies through and gives the same figures on repaired and unrepaired rows', () => {
    const db = emptyDb();
    const ids = addChat(db, 'c1', 'claude', C1);
    const load = (): Array<{ parts: Part[] }> => (db.prepare('SELECT parts FROM messages WHERE session_id = ? ORDER BY ts, rowid').all('c1') as Array<{ parts: string }>).map((r) => ({ parts: JSON.parse(r.parts) as Part[] }));
    const fromRaw = withCorrectedCosts(load(), 'claude'); // before the repair: the read side corrects
    new CostRepair(db).runAll();
    const stored = load();
    expect(withCorrectedCosts(stored, 'claude')).toBe(stored); // after: same array, no second correction
    const pick = (l: ReadonlyArray<{ parts: Part[] }>) => l.map((m) => (m.parts.find((p) => p.type === 'usage') as { costUsd: number }).costUsd);
    expect(pick(stored)).toEqual(pick(fromRaw));
    expect(ids.length).toBe(5);
  });

  it('the ledger read (SQL) passes a repaired chat through and agrees with the stored rows', () => {
    const db = emptyDb();
    addChat(db, 'c1', 'claude', C1);
    addChat(db, 'c2', 'claude', [{ total: 100, stored: 100 }, { total: 100.5, stored: 100.5 }, { total: 101.2, stored: 101.2 }]);
    const sum = (sql: string): number => (db.prepare(`SELECT SUM(cost_usd) AS s FROM ${sql}`).get() as { s: number }).s;
    expect(sum('usage_events')).toBeCloseTo(5.1 + 301.7, 6);
    expect(sum(usageEventsFixed())).toBeCloseTo(3.1 + 101.2, 6); // before the repair: corrected on read
    new CostRepair(db).runAll();
    expect(sum('usage_events')).toBeCloseTo(3.1 + 101.2, 6); // after: the stored rows are right
    expect(sum(usageEventsFixed())).toBeCloseTo(3.1 + 101.2, 6); // and the read does not correct them again
    // the Activity page reads the same
    const act = queryActivity(db, { sinceMs: NOW - 2 * 24 * 3_600_000, groupBy: 'chat' } as never, NOW);
    expect(act.totals.costCliUsd).toBeCloseTo(3.1 + 101.2, 6);
  });

  it('parity: the SQL read and the shared JS rule give the same cost for every reply of random chats', () => {
    let s = 7;
    const rnd = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
    const db = emptyDb();
    const all: Array<{ id: string; expected: number | null }> = [];
    for (let c = 0; c < 20; c++) {
      let total = 0;
      const replies: Reply[] = [];
      for (let i = 0; i < 12; i++) {
        const roll = rnd();
        if (roll < 0.12) { replies.push({ total: null, stored: null }); continue; }
        const real = Math.round(rnd() * 500) / 100;
        const resumed = roll < 0.3; // the old driver booked the whole total
        const down = roll > 0.95; // the CLI's total started over
        total = down ? real : Math.round((total + real) * 1e6) / 1e6;
        replies.push({ total, stored: resumed || down ? total : real });
      }
      const ids = addChat(db, `r${c}`, 'claude', replies);
      const expected = correctedReplyCosts(replies.map((r) => ({ cost: r.stored, total: r.total })), 'claude');
      ids.forEach((id, i) => all.push({ id, expected: expected[i]! }));
    }
    const rows = db.prepare(`SELECT id, cost_usd FROM ${usageEventsFixed()} WHERE kind = 'turn'`).all() as Array<{ id: string; cost_usd: number | null }>;
    const by = new Map(rows.map((r) => [r.id, r.cost_usd]));
    for (const a of all) {
      const got = by.get(`turn:${a.id}`) ?? null;
      const want = a.expected === null || a.expected <= 0 ? null : a.expected;
      expect(got === null ? null : Math.round(got * 1e6) / 1e6).toBe(want === null ? null : Math.round(want * 1e6) / 1e6);
    }
    // and the repair writes exactly those figures
    new CostRepair(db).runAll();
    for (const a of all) {
      const p = partOf(db, a.id)['costUsd'] as number | null;
      expect(p).toBe(a.expected);
    }
  });
});

describe('alerts read each reply once (IDX-1519)', () => {
  const ledgerOf = (db: Db) => new UsageLedger({ db, now: () => NOW, settings: { get: () => ({ usageTracking: true }) }, log: () => undefined, exportDir: () => '/nowhere' });

  it('the spend alert lines count a resumed chat once, before and after the repair', () => {
    const db = emptyDb();
    addChat(db, 'c1', 'claude', C1, { start: NOW - 60_000 });
    const l = ledgerOf(db);
    const day = (): number => l.spend('c1').dayUsd;
    // the ledger rows say the chat is metered
    expect(day()).toBeCloseTo(3.1, 6); // not the 5.1 the stored rows add up to
    expect(l.spend('c1').chatUsd).toBeCloseTo(3.1, 6);
    new CostRepair(db).runAll();
    expect(day()).toBeCloseTo(3.1, 6);
    expect(l.spend('c1').chatUsd).toBeCloseTo(3.1, 6);
  });

  it('the whole-chat figure the Supervisor reads is the corrected one; unreported is null, no rows is undefined', () => {
    const db = emptyDb();
    addChat(db, 'c1', 'claude', C1);
    addChat(db, 'n1', 'gemini', [{ total: null, stored: null }]);
    const l = ledgerOf(db);
    expect(l.chatCost('c1')).toBeCloseTo(3.1, 6);
    new CostRepair(db).runAll();
    expect(l.chatCost('c1')).toBeCloseTo(3.1, 6);
    expect(l.chatCost('n1')).toBeNull();
    expect(l.chatCost('nothing')).toBeUndefined();
  });

  it('the Supervisor budget rule reads the corrected chat total, not the sum of stored costs', () => {
    const raised: string[] = [];
    const msgs = (cost: number[], total: number[]) => cost.map((c, i) => ({ id: `m${i}`, sessionId: 's1', role: 'system' as const, ts: NOW - 5000 + i, parts: [{ type: 'usage' as const, inputTokens: 1, outputTokens: 1, durationMs: 1, costUsd: c, totalCostUsd: total[i]!, totalTokens: 2 }] }));
    const make = (chatCost: (id: string) => number | null | undefined, budget: number) => new SupervisorService({
      now: () => NOW, log: () => undefined, allowed: () => true,
      chats: () => [{ id: 's1', kind: 'claude', status: 'working', lastEventAt: NOW - 1000, who: 'Claude' }],
      messages: () => msgs([9.7, 10.1, 7.6], [9.7, 10.1, 17.7]) as never,
      chatCost, settings: () => ({ off: [], limits: {}, budgetUsd: budget }), names: () => ({ project: 'P', chat: 'C' }), time: () => null,
      raised: (f) => { raised.push(f.rule); },
    });
    // the ledger says 17.7 was spent: a $20 budget is not crossed (the stored costs add up to 27.4)
    expect(make(() => 17.7, 20).list().chats).toEqual([]);
    expect(make(() => 17.7, 15).list().chats[0]?.flags.map((f) => f.rule)).toEqual(['budget']);
    // with no ledger figure the rows themselves are read with the shared rule: 17.7 again
    expect(make(() => undefined, 20).list().chats).toEqual([]);
    expect(make(() => undefined, 15).list().chats[0]?.stats.costUsd).toBeCloseTo(17.7, 6);
  });
});

describe('migration from the previous schema (IDX-1519)', () => {
  it('adds the audit and repair tables to a database one version behind, keeps its rows, and the repair then runs on it', () => {
    const db = new Database(':memory:');
    db.pragma('foreign_keys = OFF');
    for (let v = 0; v < migrations.length - 1; v++) { db.exec(migrations[v]!); db.pragma(`user_version = ${v + 1}`); }
    db.pragma('foreign_keys = ON');
    expect(db.pragma('user_version', { simple: true })).toBe(migrations.length - 1);
    db.prepare(`INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('p1', 'p', '/x/p1', 'repo', 1, 1)`).run();
    addChat(db as Db, 'c1', 'claude', C1);
    const before = (db.prepare('SELECT COUNT(*) AS n, SUM(cost_usd) AS s FROM usage_events').get() as { n: number; s: number });
    expect(() => db.prepare('SELECT cost_usd_first FROM usage_events').all()).toThrow();
    expect(migrate(db as Db)).toBe(migrations.length);
    expect(db.pragma('user_version', { simple: true })).toBe(migrations.length);
    const cols = (db.prepare('PRAGMA table_info(cost_repair_events)').all() as Array<{ name: string }>).map((c) => c.name);
    expect(cols).toContain('cost_usd_first');
    expect((db.prepare('PRAGMA table_info(usage_events)').all() as Array<{ name: string }>).map((c) => c.name)).not.toContain('cost_usd_first'); // no column added to a shipped table
    expect(db.prepare('SELECT COUNT(*) AS n FROM cost_repair').get()).toEqual({ n: 0 });
    // the migration itself rewrote nothing (that is the background repair's job, after the backup)
    expect(db.prepare('SELECT COUNT(*) AS n, SUM(cost_usd) AS s FROM usage_events').get()).toEqual(before);
    expect(db.prepare('SELECT COUNT(*) AS n FROM cost_repair_events').get()).toEqual({ n: 0 });
    new CostRepair(db as Db).runAll();
    expect((db.prepare('SELECT SUM(cost_usd) AS s FROM usage_events').get() as { s: number }).s).toBeCloseTo(3.1, 6);
  });
});

describe('planChat reads only', () => {
  it('lists what would change and writes nothing', () => {
    const db = emptyDb();
    addChat(db, 'c1', 'claude', C1);
    const before = snapshot(db);
    const plan = planChat(db, 'c1', 'claude');
    expect(plan.replies).toBe(5);
    expect(plan.changes).toHaveLength(1);
    expect(plan.changes[0]).toMatchObject({ from: 2.4, to: 0.4 });
    expect(snapshot(db)).toEqual(before);
    expect(chatCostTotal([], 'claude')).toBeNull();
  });
});

describe('the Activity cost cache and the repair (IDX-1519)', () => {
  it('before the repair the cache equals the shared rule; after it the cache passes the final rows through (no second correction, no join)', () => {
    const db = emptyDb();
    addChat(db, 'c1', 'claude', C1);
    addChat(db, 'c2', 'claude', [{ total: 100, stored: 100 }, { total: 100.5, stored: 100.5 }, { total: 101.2, stored: 101.2 }]);
    const sum = (from: string): number => (db.prepare(`SELECT SUM(cost_usd) AS s FROM ${from} e`).get() as { s: number }).s;
    forgetFixedEvents(db);
    expect(sum(fixedEvents(db))).toBeCloseTo(3.1 + 101.2, 6);
    expect(db.prepare(`SELECT id, cost_usd FROM ${fixedEvents(db)} e ORDER BY id`).all()).toEqual(db.prepare(`SELECT id, cost_usd FROM ${USAGE_EVENTS_FIXED} e ORDER BY id`).all());
    new CostRepair(db).runAll();
    forgetFixedEvents(db);
    expect(fixedEvents(db)).toBe('usage_events'); // every Claude chat repaired: nothing left to correct
    expect(sum(fixedEvents(db))).toBeCloseTo(3.1 + 101.2, 6);
    // a chat that is not repaired yet (a new one) is still corrected, and a repaired one is not touched again
    addChat(db, 'c3', 'claude', [{ total: 1, stored: 1 }, { total: 5, stored: 5 }]);
    forgetFixedEvents(db);
    expect(fixedEvents(db)).not.toBe('usage_events');
    expect(sum(fixedEvents(db))).toBeCloseTo(3.1 + 101.2 + 5, 6);
  });

  it('on a database of the real shape the repair gives the thread back in short turns (longest block measured)', async () => {
    const db = openDatabase(':memory:');
    db.prepare(`INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('p1', 'p', '/x/p1', 'repo', 1, 1)`).run();
    const filler = 'x'.repeat(1800);
    db.transaction(() => {
      for (let c = 0; c < 240; c++) {
        db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES (?, 'p1', 'personal', 'claude', 't', 'idle', 1, 1, ?)`).run(`b${c}`, c);
        let total = 0;
        for (let i = 0; i < 420; i++) {
          const id = `bm${c}_${i}`; const ts = NOW - (240 - c) * 60_000 + i;
          if (i % 23 === 0) {
            total += 0.4;
            const stored = i % 69 === 0 ? total : 0.4; // every third reply after a resume holds the whole total
            db.prepare(`INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, 'system', ?, ?)`).run(id, `b${c}`, JSON.stringify([{ type: 'usage', inputTokens: 1, outputTokens: 1, durationMs: 1, costUsd: stored, totalCostUsd: total, totalTokens: 2 }]), ts);
            db.prepare(`INSERT INTO usage_events (id, kind, ts, day, cli, origin, account_id, metered, in_total, out, cost_usd, cost_source, session_id, project_id) VALUES (?, 'turn', ?, '2026-12-01', 'claude', 'chat', 'personal', 1, 1, 1, ?, 'cli', ?, 'p1')`).run(`turn:${id}`, ts, stored, `b${c}`);
          } else db.prepare(`INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)`).run(id, `b${c}`, i % 2 ? 'assistant' : 'user', JSON.stringify([{ type: 'text', text: filler }]), ts);
        }
      }
    })();
    await new Promise((res) => setTimeout(res, 500)); // let the build of the fixture settle (its garbage collection is not the repair)
    let gap = 0; let last = Date.now();
    const iv = setInterval(() => { const n = Date.now(); gap = Math.max(gap, n - last - 5); last = n; }, 5);
    const r = new CostRepair(db, { startDelayMs: 1, pauseMs: 1 });
    const t0 = Date.now();
    r.start();
    for (let i = 0; i < 2000 && r.status().pending > 0; i++) await new Promise((res) => setTimeout(res, 10));
    r.stop(); clearInterval(iv);
    appendFileSync('/tmp/idx1519-gap.txt', `repair of 240 chats / 100,800 messages: ${Date.now() - t0} ms wall, longest timer lateness ${gap} ms\n`);
    expect(r.status()).toMatchObject({ pending: 0, done: 240 });
    expect(gap).toBeLessThan(250);
  }, 120_000);
});

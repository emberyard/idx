import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/database.js';
import { forgetFixedEvents, warmFixedEvents } from '../src/usage/usage-cost-cache.js';
import { queryActivity } from '../src/usage/usage-activity.js';
import { UsageResets } from '../src/usage/usage-resets.js';

/**
 * ticket 1602: the two host questions of the Activity tabs. (1) the Usage tab's "by thread of work" breakdown, (2) the Limits tab's "Used before each
 * reset". Each is checked for its answer, then for a time budget at the owner's size (about 150,000 stored messages, thousands of usage replies,
 * tens of thousands of stored readings), as host-freeze.test.ts does: a synchronous task over a second or two makes the host miss its pings.
 */
const NOW = Date.UTC(2026, 11, 3, 12, 0, 0);
const DAY = 86_400_000;
const HOUR = 3_600_000;

async function withGap<T>(fn: () => Promise<T> | T): Promise<{ value: T; ms: number; gap: number }> {
  let gap = 0;
  let last = Date.now();
  const iv = setInterval(() => { const n = Date.now(); gap = Math.max(gap, n - last - 5); last = n; }, 5);
  const t = Date.now();
  try {
    const value = await fn();
    await new Promise((r) => setTimeout(r, 15));
    return { value, ms: Date.now() - t, gap };
  } finally { clearInterval(iv); }
}

/** ticket 1867: closed and removed at the end, whether the tests pass or fail. */
const made: Array<{ dir: string; db: { close(): void } }> = [];
afterAll(() => {
  for (const { dir, db } of made.splice(0)) {
    try { db.close(); } catch { /* already closed */ }
    rmSync(dir, { recursive: true, force: true });
  }
});

const fresh = () => {
  const dir = mkdtempSync(join(tmpdir(), 'idx-acttabs-'));
  const db = openDatabase(join(dir, 'idx.db'));
  made.push({ dir, db });
  db.pragma('foreign_keys = OFF');
  return db;
};

describe('usage.activity grouped by thread of work', () => {
  const db = fresh();
  db.prepare(`INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('p1', 'p', '/x/p1', 'repo', 1, 1)`).run();
  const addChat = db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES (?, 'p1', 'personal', 'claude', ?, 'idle', 1, 1, 1)`);
  const addEv = db.prepare(`INSERT INTO usage_events (id, kind, ts, day, cli, origin, account_id, metered, in_total, out, cost_usd, cost_source, session_id, project_id) VALUES (?, 'turn', ?, '2026-12-02', 'claude', 'chat', 'acct', 0, 100, ?, 1, 'cli', ?, 'p1')`);
  for (const [id, title] of [['a', 'A'], ['b', 'B'], ['c', 'C'], ['d', 'D']] as const) addChat.run(id, title);
  db.prepare(`INSERT INTO work_items (id, project_id, title, created_at, updated_at) VALUES ('w1', 'p1', 'Redesign Home', 1, 1)`).run();
  db.prepare(`INSERT INTO work_item_chats (work_item_id, session_id, role, added_at) VALUES ('w1', 'a', 'owner', 1), ('w1', 'b', 'helper', 1)`).run();
  addEv.run('e1', NOW - 1000, 10, 'a'); addEv.run('e2', NOW - 900, 30, 'b'); addEv.run('e3', NOW - 800, 5, 'c'); addEv.run('e4', NOW - 700, 5, 'd');
  const q = { sinceMs: NOW - DAY, groupBy: 'work', scope: 'app' } as never;

  it('a chat and its helper are one row named by the item; chats in no item are the one unknown row; the totals cover both', () => {
    const r = queryActivity(db, q, NOW);
    const by = new Map(r.rows.map((x) => [x.key, x]));
    expect(by.get('w1')).toMatchObject({ label: 'Redesign Home', out: 40, turns: 2, chats: 2 });
    expect(by.get('')).toMatchObject({ label: null, out: 10, turns: 2, chats: 2 });
    expect(r.totals.out).toBe(50);
    expect(r.rowCount).toBe(2);
  });

  it('the other groupings are unchanged by the join', () => {
    const r = queryActivity(db, { ...(q as object), groupBy: 'account' } as never, NOW);
    expect(r.totals.out).toBe(50);
    expect(r.rows).toHaveLength(1);
  });
});

describe('usage.resets (the stored reset history, IDX-1595) as the Limits tab reads it', () => {
  const db = fresh();
  const resets = new UsageResets({ db, now: () => NOW, enabled: () => true, log: () => undefined });
  const ins = db.prepare('INSERT INTO usage_samples (account_id, window_id, percent, resets_at, source, basis, measured_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
  const reset1 = NOW - 10 * DAY;
  const reset2 = NOW - 3 * DAY;
  ins.run('a', 'seven_day', 40, reset1 + 4000, 'sdk-usage', 'measured', reset1 - 2 * DAY);
  ins.run('a', 'seven_day', 82, reset1, 'sdk-usage', 'measured', reset1 - 3 * HOUR);
  ins.run('a', 'seven_day', 91, reset2, 'chat-event', 'measured', reset2 - 20 * 60_000);
  ins.run('a', 'five_hour', 99, reset2, 'sdk-usage', 'measured', reset2 - HOUR);
  ins.run('a', 'seven_day', 50, NOW + 2 * DAY, 'sdk-usage', 'measured', NOW - HOUR);
  resets.sweep();

  it('one row per ended weekly window with the last percent before the reset; "at least" for a reading more than an hour early; an open week has none', () => {
    const rows = resets.list({ accountId: 'a', windowId: 'seven_day', sinceMs: NOW - 8 * 7 * DAY });
    expect(rows.map((r) => [Math.round(r.resetAt / 60_000) * 60_000, r.lastPercent, r.atLeast])).toEqual([[reset2, 91, false], [reset1, 82, true]]);
    expect(resets.list({ accountId: 'a', windowId: 'five_hour' })).toHaveLength(1);
  });
});

describe('budgets at the owner\'s size', () => {
  const db = fresh();
  db.prepare(`INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('p1', 'p', '/x/p1', 'repo', 1, 1)`).run();
  const chats = 240, perChat = 625, usagePer = 25; // 150,000 messages, 6,000 usage replies
  const filler = 'x'.repeat(1800);
  db.transaction(() => {
    const addChat = db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES (?, 'p1', 'personal', 'claude', 't', 'idle', 1, 1, 1)`);
    const addMsg = db.prepare(`INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)`);
    const addEv = db.prepare(`INSERT INTO usage_events (id, kind, ts, day, cli, origin, account_id, metered, in_total, out, cost_usd, cost_source, session_id, project_id) VALUES (?, 'turn', ?, '2026-12-02', 'claude', 'chat', 'acct', 0, 1, 1, 0.4, 'cli', ?, 'p1')`);
    const addItem = db.prepare(`INSERT INTO work_items (id, project_id, title, created_at, updated_at) VALUES (?, 'p1', ?, 1, 1)`);
    const link = db.prepare(`INSERT INTO work_item_chats (work_item_id, session_id, role, added_at) VALUES (?, ?, 'owner', 1)`);
    for (let c = 0; c < chats; c++) {
      const sid = `c${c}`;
      addChat.run(sid);
      if (c % 3 === 0) { addItem.run(`w${c}`, `Thread ${c}`); link.run(`w${c}`, sid); }
      for (let i = 0; i < perChat; i++) {
        const id = `m${c}_${i}`; const ts = NOW - (chats - c) * 60_000 + i;
        if (i % Math.round(perChat / usagePer) === 0) { addMsg.run(id, sid, 'system', JSON.stringify([{ type: 'usage', inputTokens: 1, outputTokens: 1, costUsd: 0.4, totalCostUsd: 0.4, totalTokens: 2 }]), ts); addEv.run(`turn:${id}`, ts, sid); }
        else addMsg.run(id, sid, i % 2 ? 'assistant' : 'user', JSON.stringify([{ type: 'text', text: filler }]), ts);
      }
    }
    // 12 accounts x 3 windows x 8 weeks of readings every 5 minutes, about 80,000 stored readings.
    const addS = db.prepare('INSERT INTO usage_samples (account_id, window_id, percent, resets_at, source, basis, measured_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
    for (let a = 0; a < 12; a++) for (const w of ['seven_day', 'five_hour', 'seven_day_sonnet']) for (let t = 0; t < 8 * 7 * 24 * 12 / 3; t++) {
      const at = NOW - t * 15 * 60_000;
      addS.run(`acct${a}`, w, (t % 100), at - (at % (7 * DAY)) + 7 * DAY, 'sdk-usage', 'measured', at);
    }
  })();

  it('the thread-of-work breakdown answers inside 1.5 s after the warm-up, with the thread given back in short turns', async () => {
    forgetFixedEvents(db);
    const warm = await withGap(() => warmFixedEvents(db));
    expect(warm.gap).toBeLessThan(250);
    const asked = await withGap(() => queryActivity(db, { sinceMs: NOW - 30 * DAY, groupBy: 'work', scope: 'app' } as never, NOW));
    expect(asked.value.rows.length).toBeGreaterThan(50);
    expect(asked.ms).toBeLessThan(1500);
    expect(asked.gap).toBeLessThan(1500);
  }, 120_000);

  it('the stored reset history answers inside 800 ms at the owner\'s size (eight weeks of readings of twelve accounts, already swept)', async () => {
    const resets = new UsageResets({ db, now: () => NOW, enabled: () => true, log: () => undefined });
    resets.sweep();
    const r = await withGap(() => ['seven_day', 'weekly'].flatMap((windowId) => resets.list({ windowId, sinceMs: NOW - 8 * 7 * DAY, limit: 2000 })));
    expect(r.value.length).toBeGreaterThan(20);
    expect(r.ms).toBeLessThan(800);
    expect(r.gap).toBeLessThan(800);
  }, 120_000);
});

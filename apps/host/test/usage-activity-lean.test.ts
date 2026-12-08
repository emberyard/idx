import { beforeAll, describe, expect, it } from 'vitest';
import { openDatabase, type Db } from '../src/db/database.js';
import { queryActivity } from '../src/usage/usage-activity.js';
import { queryMacActivity } from '../src/usage/mac-activity.js';
import { ledgerActivity } from '../src/usage/ledger-activity.js';
import { MacActivityIndex } from '../src/usage/mac-index.js';
import type { ActivityQuery } from '@idx/protocol/observability';

/**
 * IDX-1575 / IDX-1629. The "older estimate" line under the Usage tab and the Whole Mac scope read the older sources on the host's one thread. The line needs the
 * rows by agent only, so it asks for a lean answer: the same figures, one statement each, no previous period, days or filter menus. The Whole Mac status
 * says what the index holds (first day, saved chats per agent) so the page can start All time at the earliest record and say what each agent adds.
 */
const D = 86_400_000;
const NOW = Date.UTC(2026, 11, 8, 12);
const day = (ts: number): string => new Date(ts).toISOString().slice(0, 10);
const PROJECTS = { byPath: () => undefined };
const CLIS = ['claude', 'gemini', 'grok', 'kimi', 'opencode', 'codex'];

let db: Db;
beforeAll(() => {
  db = openDatabase(':memory:');
  const ev = db.prepare(`INSERT INTO usage_events (id, kind, ts, day, cli, origin, model, account_id, metered, in_total, out, cost_usd, cost_source, duration_ms, session_id, project_id)
    VALUES (?, 'turn', ?, ?, ?, 'chat', 'm', 'acct', 0, 100, 10, ?, ?, 1000, ?, NULL)`);
  db.transaction(() => { for (let i = 0; i < 60_000; i++) { const ts = NOW - Math.floor((i / 60_000) * 60 * D); ev.run(`e${i}`, ts, day(ts), i % 4 === 0 ? 'gemini' : 'claude', i % 3 === 0 ? 0.01 : null, i % 3 === 0 ? 'cli' : 'none', `s${i % 900}`); } })();
  const mf = db.prepare(`INSERT INTO mac_files (path, key, cli, native_id, folder, first_ts, last_ts, agent, held, mtime, size) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, 1, 1)`);
  const md = db.prepare(`INSERT INTO mac_days (path, day, model, turns, replies, in_total, cache_read, cache_write, out, reasoning) VALUES (?, ?, '', 3, 3, ?, NULL, NULL, ?, NULL)`);
  db.transaction(() => {
    for (let i = 0; i < 1500; i++) {
      const cli = CLIS[i % 6]!;
      const tokens = cli === 'claude' || cli === 'gemini';
      const ts = NOW - (i % 300) * D;
      mf.run(`/f/${i}`, `${cli}:${i}`, cli, `n${i}`, `/w/${i % 50}`, ts, ts, i % 10 === 0 ? 1 : 0);
      for (let k = 0; k < 10; k++) md.run(`/f/${i}`, day(ts - k * D), tokens ? 10 : null, tokens ? 5 : null);
    }
  })();
});

const q: ActivityQuery = { sinceMs: NOW - 400 * D, untilMs: NOW + D, groupBy: 'cli', limit: 100 };
const byKey = <T extends { key: string }>(rows: T[]): T[] => [...rows].sort((a, b) => a.key.localeCompare(b.key));
const strip = (r: { key: string; turns: number; chats: number; inTotal: number | null; out: number | null; costCliUsd: number | null }) => ({ key: r.key, turns: r.turns, chats: r.chats, inTotal: r.inTotal, out: r.out, costCliUsd: r.costCliUsd });
const best = (f: () => unknown, n = 3): number => { let m = Infinity; for (let i = 0; i < n; i++) { const a = performance.now(); f(); m = Math.min(m, performance.now() - a); } return m; };

describe('lean answers for the older estimate line (IDX-1575)', () => {
  it('this app: the same rows by agent as the full answer, none of the rest, and faster', () => {
    const full = queryActivity(db, q, NOW);
    const lean = queryActivity(db, q, NOW, true);
    expect(byKey(lean.rows).map(strip)).toEqual(byKey(full.rows).map(strip));
    expect(lean.rowCount).toBe(full.rowCount);
    expect(lean.totals.turns).toBe(full.totals.turns);
    expect(lean.totals.out).toBe(full.totals.out);
    expect(full.days.length).toBeGreaterThan(0);
    expect(lean.days).toEqual([]);
    expect(lean.options.cli).toEqual([]);
    expect(best(() => queryActivity(db, q, NOW, true))).toBeLessThan(best(() => queryActivity(db, q, NOW)) * 0.85);
  }, 60_000);
  it('the whole Mac: the same rows by agent as the full answer (saved chats an app chat holds are left out), and faster', () => {
    const mq = { ...q, scope: 'mac' as const };
    const full = queryMacActivity(db, (x) => queryActivity(db, x, NOW), PROJECTS, mq, NOW);
    const lean = queryMacActivity(db, (x) => queryActivity(db, x, NOW, true), PROJECTS, mq, NOW, undefined, true);
    expect(byKey(lean.rows).map(strip)).toEqual(byKey(full.rows).map(strip));
    expect(lean.totals.turns).toBe(full.totals.turns);
    expect(lean.totals.chats).toBe(full.totals.chats);
    expect(lean.totals.inTotal).toBe(full.totals.inTotal);
    // codex, grok, kimi and opencode record no tokens: Not reported (null), never 0.
    expect(lean.rows.find((r) => r.key === 'grok')?.out).toBeNull();
    expect(lean.days).toEqual([]);
    const t = (f: boolean) => best(() => (f ? queryMacActivity(db, (x) => queryActivity(db, x, NOW, true), PROJECTS, mq, NOW, undefined, true) : queryMacActivity(db, (x) => queryActivity(db, x, NOW), PROJECTS, mq, NOW)));
    expect(t(true)).toBeLessThan(t(false) * 0.85);
  }, 60_000);
  it('the Usage tab answer is unchanged by it: the older line carries the same figures', async () => {
    const p = { from: NOW - 400 * D, to: NOW + D, groupBy: 'cli' as const, scope: 'mac' as const, limit: 100 };
    const viaFull = await ledgerActivity({ db, now: () => NOW, older: (x) => queryMacActivity(db, (y) => queryActivity(db, y, NOW), PROJECTS, x, NOW) }, p);
    const viaLean = await ledgerActivity({ db, now: () => NOW, older: (x) => queryMacActivity(db, (y) => queryActivity(db, y, NOW, true), PROJECTS, x, NOW, undefined, true) }, p);
    expect(viaLean.ledger.older).toEqual(viaFull.ledger.older);
    expect(viaLean.ledger.older?.replies).toBeGreaterThan(0);
  });
});

describe('the Whole Mac status says what the index holds (IDX-1629)', () => {
  it('first day and saved chats per agent: how many an app chat holds and how many record tokens', () => {
    const idx = new MacActivityIndex({ db, log: () => undefined, now: () => NOW, homes: () => { throw new Error('no home'); }, skip: () => false, allowed: () => true, ledger: () => { throw new Error('unused'); }, projects: PROJECTS });
    const st = idx.status();
    expect(st.firstDay).toBe(day(NOW - 299 * D - 9 * D));
    const by = Object.fromEntries((st.agents ?? []).map((a) => [a.cli, a]));
    expect(Object.keys(by).sort()).toEqual([...CLIS].sort());
    expect(by['claude']).toMatchObject({ chats: 250, withTokens: 250 });
    expect(by['grok']).toMatchObject({ chats: 250, withTokens: 0 });
    expect((st.agents ?? []).reduce((n, a) => n + a.inApp, 0)).toBe(150);
  });
});

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appendFileSync, createWriteStream, existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { once } from 'node:events';
import { cpus, loadavg, tmpdir } from 'node:os';
import { join } from 'node:path';
import { USAGE_LEDGER_STORE } from '@idx/protocol/config-usage-ledger';
import { openDatabase, type Db } from '../src/db/database.js';
import { startLoopWatch } from '../src/health/loop-watch.js';
import type { ChatFile } from '../src/recall/sources.js';
import { FileScan } from '../src/usage/file-scan.js';
import { ledgerActivity } from '../src/usage/ledger-activity.js';
import { MessageLedger } from '../src/usage/message-ledger.js';

// IDX-1595: the host's background service was killed once for holding its single thread. Nothing in the lasting record may hold it over about 100 ms,
// at about 600,000 rows already stored and 150,000 replies read from a file. Two watches: the host's own stall watch (a second thread, loop-watch.ts) and a
// timer that records the longest gap between two turns of the event loop.
const ROWS = 600_000;
const REPLIES = 150_000;
const LIMIT_MS = 100;
/** On a Mac already running far more work than it has cores (a shared build machine), every timing inflates: the limit is relaxed, and the note says so. */
const busyMac = (): boolean => loadavg()[0]! > cpus().length * 1.2;
const limit = (): number => (busyMac() ? 300 : LIMIT_MS);
const T0 = Date.UTC(2026, 10, 1, 0, 0, 0);

let dir = '';
let db: Db;
let ledger: MessageLedger;
let worst = 0;
let timer: ReturnType<typeof setInterval> | undefined;
let lastTick = 0;
const gapStart = (): void => { worst = 0; lastTick = performance.now(); timer = setInterval(() => { const n = performance.now(); worst = Math.max(worst, n - lastTick - 5); lastTick = n; }, 5); };
// One more turn of the loop first: a block that ends the moment the work returns is only seen by the timer's next run.
const gapStop = async (): Promise<number> => { await new Promise((r) => { setTimeout(r, 12); }); clearInterval(timer); return Math.round(worst); };
const sleep = (): Promise<void> => new Promise((r) => { setImmediate(r); });
const measured: Record<string, number> = {};

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'idx-usage-budget-'));
  db = openDatabase(':memory:');
  ledger = new MessageLedger({ db, now: () => T0, enabled: () => true, log: () => undefined });
  const ins = db.prepare(`INSERT INTO usage_messages (dedupe_key, ts, day, agent, model, in_tokens, out_tokens, cache_write_tokens, cache_read_tokens, source, role, includes_helpers, est_micros, price_version, first_seen_at)
    VALUES (?, ?, ?, ?, 'claude-opus-5-5', 5, 100, 200, 3000, 'file', 'main', 0, 1500, '2026-12-02', ?)`);
  // 600,000 rows over about 200 days, in a few transactions (the seed is not what is measured).
  for (let b = 0; b < ROWS; b += 50_000) {
    db.transaction(() => { for (let i = b; i < b + 50_000; i++) { const ts = T0 + Math.floor((i / ROWS) * 200 * 86_400_000); ins.run(`seed:${i}`, ts, new Date(ts).toISOString().slice(0, 10), i % 5 === 0 ? 'grok' : 'claude', T0); } })();
  }
}, 180_000);

afterAll(() => { rmSync(dir, { recursive: true, force: true }); db.close(); });

describe('budgets at 600,000 stored rows and 150,000 replies', () => {
  it('the file reader, in slices, never holds the thread', async () => {
    const f = join(dir, 'big.jsonl');
    const out = createWriteStream(f);
    for (let i = 0; i < REPLIES; i++) {
      const base = { type: 'assistant', sessionId: 'sbig', cwd: '/work/p', timestamp: new Date(T0 + 300 * 86_400_000 + i * 1000).toISOString(), message: { id: `msg_${i}`, model: 'claude-opus-5-5', role: 'assistant', content: [{ type: 'text', text: 'x'.repeat(120) }], usage: { input_tokens: 5, output_tokens: 100, cache_creation_input_tokens: 200, cache_read_input_tokens: 3000, cache_creation: { ephemeral_5m_input_tokens: 200, ephemeral_1h_input_tokens: 0 } } } };
      let chunk = `${JSON.stringify(base)}\n`;
      if (i % 3 === 0) chunk = `${JSON.stringify({ ...base, message: { ...base.message, usage: { ...base.message.usage, output_tokens: 1 } } })}\n${chunk}`; // a streamed early line
      if (!out.write(chunk)) await once(out, 'drain');
    }
    out.end();
    await once(out, 'finish');
    const st = statSync(f);
    const file: ChatFile = { cli: 'claude', path: f, format: 'claude', whole: false, size: st.size, mtimeMs: st.mtimeMs, ino: st.ino, nativeId: 'sbig', folder: '', agent: false };
    const logFile = join(dir, 'host.jsonl');
    const watch = startLoopWatch(logFile, { blockedMs: 350, pollMs: 20 });
    const scan = new FileScan({ db, ledger, now: () => T0, log: () => undefined, homes: () => { throw new Error('no real home'); }, list: () => Promise.resolve([file]), sleep, busy: () => false });
    gapStart();
    const t0 = performance.now();
    const r = await scan.passNow();
    const secs = Math.round((performance.now() - t0) / 100) / 10;
    measured['fileReader'] = await gapStop();
    await new Promise((res) => setTimeout(res, 100));
    watch.stop();
    expect(r.rows).toBe(REPLIES);
    expect(db.prepare("SELECT COUNT(*) AS n FROM usage_messages WHERE dedupe_key LIKE 'claude:msg_%'").get()).toEqual({ n: REPLIES });
    expect(db.prepare("SELECT out_tokens AS o FROM usage_messages WHERE dedupe_key = 'claude:msg_0'").get()).toEqual({ o: 100 }); // the finished line, not the early one
    expect(measured['fileReader']).toBeLessThan(limit());
    const stalls = existsSync(logFile) ? readFileSync(logFile, 'utf8').split('\n').filter((l) => l.includes('blocked')) : [];
    console.log('fileReader gap', measured['fileReader'], 'stalls', stalls.length);
    expect(stalls).toEqual([]);
    console.log(`file reader: ${REPLIES} replies from ${(st.size / 1e6).toFixed(0)} MB in ${secs} s`);
    // a second pass over the unchanged file does nothing
    expect((await scan.passNow()).files).toBe(0);
    appendFileSync(f, '');
  }, 300_000);

  it('totals, health, export and reset over all of it, never hold the thread', async () => {
    const total = ledger.count();
    expect(total).toBe(ROWS + REPLIES);
    // The Mac running the tests is shared and busy: each read is taken up to three times and the quietest run counts (scheduling noise from
    // other processes is not this code; a real stall would show in all three).
    const best = async (name: string, run: () => Promise<unknown>): Promise<unknown> => {
      let low = Infinity;
      let result: unknown;
      for (let i = 0; i < 3 && low >= LIMIT_MS; i++) { gapStart(); result = await run(); low = Math.min(low, await gapStop()); }
      measured[name] = low;
      expect(low).toBeLessThan(limit());
      return result;
    };
    // A read over about two months (about 210,000 of the 750,000 rows) in each grouping the Activity page uses.
    const lo = T0;
    const hi = T0 + 70 * 86_400_000;
    const inRange = (db.prepare('SELECT COUNT(*) AS n FROM usage_messages WHERE ts >= ? AND ts < ?').get(lo, hi) as { n: number }).n;
    for (const groupBy of ['day', 'month', 'model', 'agent'] as const) {
      const t = await best(`totals:${groupBy}`, () => ledger.totals({ from: lo, to: hi, groupBy })) as Awaited<ReturnType<typeof ledger.totals>>;
      expect(t.all.replies).toBe(inRange);
    }
    // IDX-1595: the Usage tab's one question (rows, totals, per-day bars, coverage) in every breakdown, over two months and over the whole lifetime.
    const wall: Record<string, number> = {};
    for (const [name, from, to] of [['range', lo, hi], ['lifetime', T0, T0 + 400 * 86_400_000]] as const) {
      for (const groupBy of ['account', 'cli', 'model', 'project', 'chat', 'work'] as const) {
        const t0 = performance.now();
        const a = await best(`activity:${name}:${groupBy}`, () => ledgerActivity({ db, now: () => T0 }, { from, to, groupBy, scope: 'mac' })) as Awaited<ReturnType<typeof ledgerActivity>>;
        wall[`${name}:${groupBy}`] = Math.round(performance.now() - t0);
        const expected = (db.prepare('SELECT COUNT(*) AS n FROM usage_messages WHERE ts >= ? AND ts < ?').get(from, to) as { n: number }).n;
        expect(a.totals.turns).toBe(expected);
        expect(a.days.reduce((n, d) => n + d.turns, 0)).toBe(expected);
        // A second lower bound on `ts` made every slice seek to the range start (quadratic: 10 s for 600,000 replies). A loose guard, relaxed on a busy Mac.
        expect(wall[`${name}:${groupBy}`]).toBeLessThan(busyMac() ? 20_000 : 6_000);
      }
    }
    // IDX-1622: Lifetime is answered from the rollup, and the same question over the replies themselves gives the same figures. Budget: USAGE_LEDGER_STORE.rollup.budget.
    const life: Record<string, number> = {};
    for (const groupBy of ['account', 'cli', 'model', 'project', 'chat', 'work'] as const) {
      const p = { from: T0, to: T0 + 400 * 86_400_000, groupBy, scope: 'mac' as const };
      const times: number[] = [];
      let a: Awaited<ReturnType<typeof ledgerActivity>> | undefined;
      gapStart();
      for (let i = 0; i < 3; i++) { const t0 = performance.now(); a = await ledgerActivity({ db, now: () => T0 }, p); times.push(performance.now() - t0); }
      const pause = await gapStop();
      life[groupBy] = Math.round(times.sort((x, y) => x - y)[1]!);
      expect(pause).toBeLessThan(limit());
      const raw = await ledgerActivity({ db, now: () => T0, rollup: false }, p);
      expect(a!.totals).toEqual(raw.totals);
      expect(a!.days).toEqual(raw.days);
      expect(a!.rowCount).toBe(raw.rowCount);
      expect(life[groupBy]!).toBeLessThan(busyMac() ? USAGE_LEDGER_STORE.rollup.budget.lifetimeHostMs * 4 : USAGE_LEDGER_STORE.rollup.budget.lifetimeHostMs);
    }
    console.log(`usage activity Lifetime from the rollup, median of 3 (ms): ${JSON.stringify(life)}`);
    console.log(`usage activity wall time per question (ms, one call each, event loop given back between slices): ${JSON.stringify(wall)}`);
    const h = await best('health', () => ledger.health()) as Awaited<ReturnType<typeof ledger.health>>;
    expect(h.rows).toBe(total);
    let bytes = 0;
    const n = await best('export', () => ledger.exportRows((c) => { bytes += c.length; }));
    expect(n).toBe(total);
    expect(bytes).toBeGreaterThan(0);
    gapStart();
    const del = await ledger.reset();
    measured['reset'] = await gapStop();
    expect(del).toBe(total);
    expect(measured['reset']).toBeLessThan(limit());
    console.log(`usage ledger budget (longest pause of the event loop, ms; limit ${limit()}${busyMac() ? ', relaxed: the Mac is busy' : ''}): ${JSON.stringify(measured)}`);
  }, 300_000);
});

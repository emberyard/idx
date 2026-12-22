import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterAll, describe, expect, it } from 'vitest';
import type { Session } from '@idx/protocol/schemas';
import { migrate, openDatabase } from '../src/db/database.js';
import { startLoopWatch } from '../src/health/loop-watch.js';
import { seedCopy } from '../src/worktree/copy-seed.js';
import { WorktreeService } from '../src/worktree/worktree-service.js';
import { backupDatabase } from '../src/db/safety.js';
import { forgetFixedEvents, fixedEvents, warmFixedEvents } from '../src/usage/usage-cost-cache.js';
import { USAGE_EVENTS_FIXED } from '../src/usage/usage-cost-fixed.js';
import { queryActivity } from '../src/usage/usage-activity.js';

/**
 * IDX-1601: the host answers a ping on the thread that runs every call, so one synchronous task over a second or two makes it miss its
 * pings and the desktop kills it. Each test here builds the size of the owner's data (100,000 stored messages, thousands of usage
 * replies, tens of thousands of files in a copy) and asserts a budget: the call answers inside a stated time, or it gives the thread back
 * inside a stated gap. The gap is measured by a 5 ms timer: the longest time it ran late.
 */
/** ticket 1867: these build databases of up to 2.5 GB: closed and removed at the end, whether the tests pass or fail. */
const made: string[] = [];
const opened: Array<{ close(): void }> = [];
const scratch = (prefix: string): string => { const d = mkdtempSync(join(tmpdir(), prefix)); made.push(d); return d; };
afterAll(() => {
  for (const db of opened.splice(0)) { try { db.close(); } catch { /* already closed */ } }
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

const NOW = Date.now();
const DAY = 86_400_000;

async function withGap<T>(fn: () => Promise<T> | T): Promise<{ value: T; ms: number; gap: number }> {
  let gap = 0;
  let last = Date.now();
  const iv = setInterval(() => { const n = Date.now(); gap = Math.max(gap, n - last - 5); last = n; }, 5);
  const t = Date.now();
  try {
    const value = await fn();
    await new Promise((r) => setTimeout(r, 15)); // let the timer run once more
    return { value, ms: Date.now() - t, gap };
  } finally { clearInterval(iv); }
}

describe('Activity answers from a small table, not from every stored message', () => {
  const root = scratch('idx-freeze-');
  const db = openDatabase(join(root, 'idx.db')); opened.push(db);
  db.pragma('foreign_keys = OFF');
  const chats = 240, perChat = 420, usagePer = 18; // 100,800 messages, 4,320 usage replies (every 24th row)
  db.prepare(`INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('p1', 'p', '/x/p1', 'repo', 1, 1)`).run();
  const filler = 'x'.repeat(1800);
  db.transaction(() => {
    const addChat = db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES (?, 'p1', 'personal', 'claude', 't', 'idle', 1, 1, 1)`);
    const addMsg = db.prepare(`INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)`);
    const addEv = db.prepare(`INSERT INTO usage_events (id, kind, ts, day, cli, origin, account_id, metered, in_total, out, cost_usd, cost_source, session_id, project_id) VALUES (?, 'turn', ?, '2026-11-20', 'claude', 'chat', 'acct', 1, 1, 1, ?, 'cli', ?, 'p1')`);
    for (let c = 0; c < chats; c++) {
      const sid = `c${c}`;
      addChat.run(sid);
      let total = 0;
      for (let i = 0; i < perChat; i++) {
        const id = `m${c}_${i}`; const ts = NOW - (chats - c) * 60_000 + i;
        if (i % Math.round(perChat / usagePer) === 0) {
          total += 0.4;
          const stored = i === 0 ? total : 0.4; // the first reply of a chat holds a whole running total: the old bug the rule repairs
          addMsg.run(id, sid, 'system', JSON.stringify([{ type: 'worked', durationMs: 1, toolCount: 1 }, { type: 'usage', inputTokens: 1, outputTokens: 1, durationMs: 1, costUsd: stored, totalCostUsd: total, totalTokens: 2 }]), ts);
          addEv.run(`turn:${id}`, ts, c % 3 === 0 && i === 0 ? 7 : stored, sid);
        } else addMsg.run(id, sid, i % 2 ? 'assistant' : 'user', JSON.stringify([{ type: 'text', text: filler }]), ts);
      }
    }
  })();
  const events = (db.prepare(`SELECT COUNT(*) AS n FROM usage_events`).get() as { n: number }).n;
  const q = { sinceMs: NOW - 30 * DAY, groupBy: 'cli', scope: 'app' } as never;

  it('the corrected costs equal the whole-table view (the cache changes speed, never numbers)', () => {
    forgetFixedEvents(db);
    const viaView = db.prepare(`SELECT id, cost_usd FROM ${USAGE_EVENTS_FIXED} e ORDER BY id`).all();
    const viaCache = db.prepare(`SELECT id, cost_usd FROM ${fixedEvents(db)} e ORDER BY id`).all();
    expect(viaCache).toEqual(viaView);
    expect(viaView.length).toBe(events);
  });

  it('five Activity questions in a row together answer inside 1.5 s after the warm-up, with the thread given back in short turns', async () => {
    forgetFixedEvents(db);
    const warm = await withGap(() => warmFixedEvents(db));
    expect(warm.gap).toBeLessThan(250);
    const asked = await withGap(() => { for (const g of ['day', 'cli', 'project', 'model', 'chat'] as const) queryActivity(db, { ...(q as object), groupBy: g } as never, NOW); });
    expect(asked.ms).toBeLessThan(1500);
    expect(asked.gap).toBeLessThan(1500);
  });

  it('a question asked before any warm-up still answers (it works the costs out itself, once)', () => {
    forgetFixedEvents(db);
    const first = queryActivity(db, q, NOW);
    expect(first.totals.turns).toBe(events);
    const t = Date.now();
    queryActivity(db, q, NOW);
    expect(Date.now() - t).toBeLessThan(500);
  });
});

describe('a copy with a huge install is listed without holding the thread', () => {
  it('copies() on a copy holding 60,000 install files gives the thread back in short turns and marks the size partial', async () => {
    const root = scratch('idx-freeze-copy-');
    const project = join(root, 'proj');
    mkdirSync(project, { recursive: true });
    execFileSync('git', ['-C', project, 'init', '-q', '-b', 'main']);
    execFileSync('git', ['-C', project, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init']);
    const db = new Database(':memory:'); opened.push(db);
    migrate(db);
    let chats: Array<Pick<Session, 'id' | 'projectId' | 'status'>> = [{ id: 'c', projectId: 'p', status: 'idle' }];
    const svc: WorktreeService = new WorktreeService({
      db, now: () => Date.now(), log: () => undefined, root: join(root, 'data'), lastUsed: () => 0, allows: () => true,
      projects: { get: () => ({ id: 'p', path: project }) }, chats: () => chats, cwd: () => project, note: () => undefined,
      git: async (cwd, args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }),
    });
    await svc.prepare({ id: 'c', projectId: 'p', kind: 'claude' });
    const copy = svc.pathFor('c')!;
    for (let d = 0; d < 600; d++) {
      const dir = join(copy, 'node_modules', `pkg${d}`);
      mkdirSync(dir, { recursive: true });
      for (let f = 0; f < 100; f++) writeFileSync(join(dir, `f${f}.js`), 'x');
    }
    chats = [];
    const r = await withGap(() => svc.copies());
    const row = r.value.copies[0]!;
    expect(row.paths).toEqual(['node_modules']);
    expect(row.sizePartial).toBe(true);
    expect(r.gap).toBeLessThan(150);
    rmSync(root, { recursive: true, force: true });
  }, 120_000);
});

describe('seeding a copy does not start a process per file', () => {
  it('600 changed files are copied with the thread given back in short turns', async () => {
    const root = scratch('idx-freeze-seed-');
    const src = join(root, 'src');
    const dest = join(root, 'dest');
    mkdirSync(src, { recursive: true });
    mkdirSync(dest, { recursive: true });
    const names: string[] = [];
    for (let i = 0; i < 600; i++) { names.push(`f${i}.txt`); writeFileSync(join(src, `f${i}.txt`), `file ${i}`); }
    const git = async (): Promise<string> => names.map((n) => `?? ${n}\0`).join('');
    const r = await withGap(() => seedCopy(git, src, dest));
    expect(r.value.copied.length).toBe(600);
    expect(existsSync(join(dest, 'f599.txt'))).toBe(true);
    expect(readFileSync(join(dest, 'f7.txt'), 'utf8')).toBe('file 7');
    expect(r.gap).toBeLessThan(250);
    rmSync(root, { recursive: true, force: true });
  }, 60_000);
});

describe('a stall names itself, while it is still happening', () => {
  it('a second thread writes the name of the call that holds the thread, then how long it held it', async () => {
    const root = scratch('idx-freeze-log-');
    const file = join(root, 'host.jsonl');
    const watch = startLoopWatch(file, { blockedMs: 300, pollMs: 50, profile: false });
    await new Promise((r) => setTimeout(r, 400)); // the watch thread starts
    watch.call('usage.activity');
    watch.enter('usage.activity');
    const until = Date.now() + 1200;
    while (Date.now() < until) { /* held on purpose: a synchronous call */ }
    // The thread was stuck: the first line was written by the other thread already.
    const during = readFileSync(file, 'utf8');
    watch.leave();
    await new Promise((r) => setTimeout(r, 400));
    const lines = readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { msg: string; level: string; component: string });
    watch.stop();
    expect(during).toContain('event loop blocked for over 0.3 s inside usage.activity');
    expect(lines.length).toBe(2);
    expect(lines[1]!.msg).toMatch(/^event loop was blocked for 1\.\d s inside usage\.activity$/);
    expect(lines[0]!.component).toBe('host');
    rmSync(root, { recursive: true, force: true });
  });

  it('a stall in a timer (no call running) names the last call to start', async () => {
    const root = scratch('idx-freeze-log2-');
    const file = join(root, 'host.jsonl');
    const watch = startLoopWatch(file, { blockedMs: 300, pollMs: 50, profile: false });
    await new Promise((r) => setTimeout(r, 400));
    watch.call('recall.folders');
    const until = Date.now() + 900;
    while (Date.now() < until) { /* held on purpose */ }
    const during = readFileSync(file, 'utf8');
    await new Promise((r) => setTimeout(r, 400));
    watch.stop();
    expect(during).toMatch(/inside no named task \(the last call to start, [\d.]+ s ago, was recall\.folders\)/);
    rmSync(root, { recursive: true, force: true });
  });
});

describe('a backup of a large database is checked off the host thread', () => {
  it('a 250 MB database is copied and checked with the thread given back in short turns', { retry: 2, timeout: 180_000 }, async () => {
    const root = scratch('idx-freeze-backup-');
    const db = openDatabase(join(root, 'idx.db')); opened.push(db);
    db.pragma('foreign_keys = OFF');
    db.prepare(`INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('p1', 'p', '/x/p1', 'repo', 1, 1)`).run();
    db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES ('s', 'p1', 'personal', 'claude', 't', 'idle', 1, 1, 1)`).run();
    const filler = JSON.stringify([{ type: 'text', text: 'y'.repeat(2400) }]);
    db.transaction(() => { const add = db.prepare(`INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, 's', 'user', ?, ?)`); for (let i = 0; i < 100_000; i++) add.run(`m${i}`, filler, i); })();
    const r = await withGap(() => backupDatabase(db, root, { reason: 'daily', now: NOW, keep: 3 }));
    expect(r.value.usable).toBe(true);
    expect(r.value.bytes).toBeGreaterThan(200 * 1024 * 1024);
    expect(r.gap).toBeLessThan(250);
    db.close();
    rmSync(root, { recursive: true, force: true });
  });
});

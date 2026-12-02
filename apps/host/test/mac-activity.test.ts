import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { migrate } from '../src/db/database.js';
import { readdir, stat } from 'node:fs/promises';
import type { RecallHomes } from '../src/recall/sources.js';
import { MacActivityIndex } from '../src/usage/mac-index.js';
import { emptyActivity } from '../src/usage/usage-activity.js';
import type { ActivityQuery, ActivityResult } from '@idx/protocol/observability';
import { MAC_IDS, writeEverywhereFixture, writeMacUsageFixture } from '../../../scripts/live/outside-fixture.mjs';

/**
 * Ticket 1526 / 1559: the whole-Mac Activity index. Every store is a hand-written fixture under a scratch home (scripts/live/outside-fixture.mjs);
 * no real transcript, no real home, no real database.
 */

let root: string, home: string, cwd: string;
let db: Database.Database;
let idx: MacActivityIndex;
let allowed = true;
let off = new Set<string>();
let ledgerRows: ActivityResult = emptyActivity();
const reads: string[] = [];
const homes = (): RecallHomes => ({
  home, claude: join(home, '.claude'), codex: join(home, '.codex'), gemini: home, grok: join(home, '.grok'), cursor: join(home, '.cursor'), kimi: join(home, '.kimi-code'), opencode: join(home, '.local', 'share'),
  fs: { readdir: async (d) => { reads.push(d); return readdir(d); }, stat: async (f) => { reads.push(f); return stat(f); } },
});
const q = (over: Partial<ActivityQuery> = {}): ActivityQuery => ({ sinceMs: Date.parse('2026-11-01T00:00:00Z'), untilMs: Date.parse('2026-12-02T00:00:00Z'), groupBy: 'cli', scope: 'mac', ...over });
const make = (extra: Partial<ConstructorParameters<typeof MacActivityIndex>[0]> = {}): MacActivityIndex => new MacActivityIndex({
  db, log: () => undefined, now: () => Date.parse('2026-12-02T00:00:00Z'), homes, skip: (c) => off.has(c), allowed: () => allowed, busy: () => false, tickGapMs: 1,
  ledger: () => ledgerRows, projects: { byPath: (f) => (f === cwd ? { id: 'proj-1', name: 'Fixture project' } : undefined) }, ...extra,
});

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'idx-mac-'));
  home = join(root, 'home');
  cwd = join(root, 'work', 'proj');
  mkdirSync(cwd, { recursive: true });
  db = new Database(':memory:');
  migrate(db);
  db.pragma('foreign_keys = OFF');
  allowed = true; off = new Set(); ledgerRows = emptyActivity(); reads.length = 0;
  idx = make();
});
afterEach(() => { idx.stop(); db.close(); rmSync(root, { recursive: true, force: true }); });

const row = (res: ActivityResult, key: string) => res.rows.find((r) => r.key === key);

describe('index and query', () => {
  it('counts Claude replies once, folds the sub-agent into its chat, skips synthetic replies, keeps Codex and Grok tokens NULL', async () => {
    writeMacUsageFixture(home, cwd);
    await idx.drain();
    const res = idx.query(q());
    const claude = row(res, 'claude')!;
    // Two chats (the second is the one an app chat holds later): 2 + 1 prompts. msg_one counts once with its last figures (40 out), plus msg_two, the sub-agent and the other chat's 900.
    expect(claude).toMatchObject({ turns: 3, chats: 2, out: 40 + 7 + 11 + 900, outside: true });
    expect(claude.inTotal).toBe(5 + 100 + 10 + 2 + 1 + 9);
    expect(row(res, 'codex')).toMatchObject({ turns: 1, chats: 1, out: null, inTotal: null });
    expect(row(res, 'grok')).toMatchObject({ turns: 1, chats: 1, out: null });
    expect(row(res, 'gemini')).toMatchObject({ turns: 1, chats: 1, out: 8, inTotal: 50, cacheRead: 20, reasoning: 4 });
    expect(res.totals.costCliUsd).toBeNull();
    expect(res.mac?.withoutTokens).toMatchObject({ codex: 1, grok: 1 });
  });

  it('counts a chat the app ran once: a held saved chat is left to the ledger', async () => {
    writeMacUsageFixture(home, cwd);
    await idx.drain();
    const before = row(idx.query(q()), 'claude')!;
    db.prepare(`INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('proj-1', 'P', ?, 'repo', 1, 1)`).run(cwd);
    db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at) VALUES ('s1', 'proj-1', 'pr-1', 'claude', 't', 'idle', ?, 1, 1, 1)`).run(MAC_IDS.claudeHeld);
    const after = row(idx.query(q()), 'claude')!;
    expect(before.chats).toBe(2);
    expect(after.chats).toBe(1);
    expect(after.out).toBe(40 + 7 + 11);
  });

  it('merges with the ledger: figures add, NULL on one side keeps the other, saved rows carry the outside mark', async () => {
    writeMacUsageFixture(home, cwd);
    await idx.drain();
    db.prepare(`INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('proj-1', 'P', ?, 'repo', 1, 1)`).run(cwd);
    db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at) VALUES ('s1', 'proj-1', 'pr-1', 'claude', 't', 'idle', ?, 1, 1, 1)`).run(MAC_IDS.claudeHeld);
    ledgerRows = { ...emptyActivity(), rows: [{ key: 'claude', label: null, lastTs: 5, turns: 4, chats: 3, inTotal: 10, cacheRead: null, cacheWrite: null, out: 100, reasoning: null, costCliUsd: 1.5, unpricedTurns: 0, durationMs: 9, errorChats: 0 }], totals: { turns: 4, chats: 3, inTotal: 10, cacheRead: null, cacheWrite: null, out: 100, reasoning: null, costCliUsd: 1.5, unpricedTurns: 0, durationMs: 9, errorChats: 0 } };
    const res = idx.query(q());
    expect(row(res, 'claude')).toMatchObject({ turns: 6, chats: 4, out: 158, costCliUsd: 1.5, outsideChats: 1 });
    expect(row(res, 'codex')).toMatchObject({ outside: true, costCliUsd: null });
    expect(res.totals.costCliUsd).toBe(1.5);
    expect(res.totals.outsideChats).toBe(4);
  });

  it('groups by day, project and chat; a project filter keeps only that folder; a ledger-only filter leaves saved chats out', async () => {
    writeMacUsageFixture(home, cwd);
    await idx.drain();
    const days = idx.query(q({ groupBy: 'day' })).rows.map((r) => r.key);
    expect(days).toEqual(['2026-11-21', '2026-11-20']);
    const proj = idx.query(q({ groupBy: 'project' }));
    expect(row(proj, 'proj-1')).toMatchObject({ projectName: 'Fixture project' });
    const chats = idx.query(q({ groupBy: 'chat' }));
    expect(chats.rows.every((r) => r.outside === true && r.key.startsWith('outside:'))).toBe(true);
    expect(idx.query(q({ projectId: ['nope'] })).totals.chats).toBe(0);
    expect(idx.query(q({ billing: 'metered' })).totals.chats).toBe(0);
    expect(idx.query(q({ cli: ['gemini'] })).totals.chats).toBe(1);
  });

  it('keeps a store with no figures NULL, never 0 (Antigravity: chat only)', async () => {
    writeEverywhereFixture(home, [{ path: cwd, chats: [{ cli: 'claude', title: 'a', ageH: 1 }, { cli: 'kimi', title: 'k', ageH: 2 }] }]);
    await idx.drain();
    const res = idx.query(q({ sinceMs: 0, untilMs: Date.parse('2027-01-01T00:00:00Z') }));
    const kimi = row(res, 'kimi')!;
    expect(kimi.chats).toBe(1);
    expect(kimi.out).toBeNull();
    expect(row(res, 'claude')!.out).toBe(1);
  });
});

describe('scan rules', () => {
  it('never opens a Cursor folder', async () => {
    writeEverywhereFixture(home, [{ path: cwd, chats: [{ cli: 'cursor', title: 'c', ageH: 1 }, { cli: 'claude', title: 'a', ageH: 1 }] }]);
    await idx.drain();
    expect(reads.filter((r) => r.includes(`${join(home, '.cursor')}`))).toEqual([]);
    expect(idx.query(q({ sinceMs: 0, untilMs: Date.parse('2027-01-01T00:00:00Z') })).options.cli).not.toContain('cursor');
  });

  it('reads nothing while the Labs switch is off, and nothing of an agent that is off', async () => {
    writeMacUsageFixture(home, cwd);
    allowed = false;
    idx.ensureStarted();
    await idx.drain();
    expect(idx.status().state).toBe('labs-off');
    expect(db.prepare('SELECT COUNT(*) AS n FROM mac_files').get()).toEqual({ n: 0 });
    expect(reads).toEqual([]);
    allowed = true; off = new Set(['gemini', 'codex']);
    await idx.drain();
    const res = idx.query(q());
    expect(res.options.cli).not.toContain('gemini');
    expect(row(res, 'codex')).toBeUndefined();
    expect(row(res, 'claude')).toBeDefined();
  });

  it('is incremental: an unchanged file is not read again, a grown file is, a removed file is forgotten', async () => {
    writeMacUsageFixture(home, cwd);
    await idx.drain();
    const sizes = (): number => (db.prepare('SELECT COUNT(*) AS n FROM mac_files').get() as { n: number }).n;
    const total = sizes();
    const file = join(home, '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${MAC_IDS.claude}.jsonl`);
    db.prepare('UPDATE mac_days SET out = 99999 WHERE path = ?').run(file);
    await idx.drain();
    expect(row(idx.query(q()), 'claude')!.out).toBeGreaterThan(90000); // untouched file: the row was not re-read
    appendFileSync(file, `${JSON.stringify({ sessionId: MAC_IDS.claude, cwd, type: 'user', uuid: 'u9', timestamp: '2026-11-22T10:00:00.000Z', message: { role: 'user', content: 'fixture prompt three' } })}\n`);
    utimesSync(file, new Date(), new Date());
    await idx.drain();
    const res = idx.query(q());
    expect(row(res, 'claude')).toMatchObject({ turns: 4 });
    expect(row(res, 'claude')!.out).toBeLessThan(90000);
    rmSync(file);
    await idx.drain();
    expect(sizes()).toBe(total - 1);
  });

  it('a tick reads at most perTick files and shows progress; the page can ask for more figures while it runs', async () => {
    writeEverywhereFixture(home, [{ path: cwd, chats: Array.from({ length: 6 }, (_, i) => ({ cli: 'claude' as const, title: `c${i}`, ageH: i + 1 })) }]);
    const small = make({ perTick: 2 });
    small.ensureStarted();
    await small.tick();
    const mid = small.status();
    expect(mid).toMatchObject({ state: 'reading', total: 6, done: 2 });
    expect((small.query(q({ sinceMs: 0, untilMs: Date.parse('2027-01-01T00:00:00Z') })).totals.chats)).toBe(2);
    await small.drain();
    expect(small.status()).toMatchObject({ state: 'ready', total: 6, done: 6 });
    small.stop();
  });

  it('stops at the next file when stopped, and pauses on a busy Mac', async () => {
    writeEverywhereFixture(home, [{ path: cwd, chats: Array.from({ length: 4 }, (_, i) => ({ cli: 'claude' as const, title: `c${i}`, ageH: i + 1 })) }]);
    let calls = 0;
    const busy = make({ busy: () => { calls++; return calls <= 1; } });
    await busy.tick();
    expect(calls).toBeGreaterThan(1); // looked again after waiting
    busy.stop();
    await busy.tick();
    expect(busy.status().total).toBe(4);
  }, 15_000);

  it('stores no message text or title', async () => {
    writeMacUsageFixture(home, cwd);
    await idx.drain();
    const dump = JSON.stringify([db.prepare('SELECT * FROM mac_files').all(), db.prepare('SELECT * FROM mac_days').all()]);
    expect(dump).not.toMatch(/fixture (prompt|reply|gemini|codex|grok|held|sub)/);
  });
});

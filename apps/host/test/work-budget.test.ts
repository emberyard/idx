import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cpus, loadavg } from 'node:os';
import { MASTER_CHAT as M } from '@idx/protocol/config-master';
import { openDatabase, type Db } from '../src/db/database.js';
import { SessionStore } from '../src/sessions/session-store.js';
import { WorkService, type WorkNeed } from '../src/work/work-service.js';

// IDX-1622: the work list at 3,000 chats and 200 items. Each call is one synchronous turn of the host's thread: none may hold it over the budget
// (20 ms; relaxed on a Mac that is already far over its cores), and calls that land together read the chats once.
const CHATS = 3_000;
const ITEMS = 200;
const BUDGET_MS = 20;
const busyMac = (): boolean => loadavg()[0]! > cpus().length * 1.2;
const NOW = Date.UTC(2026, 11, 3, 12, 0, 0);
let db: Db;
let store: SessionStore;
let svc: WorkService;
let reads = 0;
const needs = new Map<string, WorkNeed>();

beforeAll(() => {
  db = openDatabase(':memory:');
  for (let p = 0; p < 60; p++) db.prepare("INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES (?, ?, ?, 'repo', 1, 1)").run(`p${p}`, `P${p}`, `/p${p}`);
  db.transaction(() => {
    const ins = db.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at, preview) VALUES (?, ?, 'personal', 'claude', ?, ?, 1, 1, ?, 'x')");
    for (let i = 0; i < CHATS; i++) ins.run(`c${i}`, `p${i % 60}`, `Chat ${i}`, i % 75 === 0 ? 'working' : 'idle', NOW - (i % 400) * 3_600_000);
    const wi = db.prepare("INSERT INTO work_items (id, project_id, title, closed, priority, priority_by, created_at, updated_at, created_by) VALUES (?, ?, ?, ?, 'normal', 'person', 1, 1, 'person')");
    const wc = db.prepare("INSERT INTO work_item_chats (work_item_id, session_id, role, added_at) VALUES (?, ?, 'owner', 1)");
    for (let w = 0; w < ITEMS; w++) { wi.run(`w${w}`, `p${w % 6}`, `Item ${w}`, w % 4 === 0 ? 1 : 0); wc.run(`w${w}`, `c${w + 1}`); }
  })();
  for (let i = 100; i < 112; i++) needs.set(`c${i}`, 'answer');
  store = new SessionStore(db);
  svc = new WorkService({
    db, now: () => NOW, log: () => undefined, allowed: () => true, session: (id) => store.getSession(id), needs: () => needs, finished: () => new Set(['c500', 'c501']),
    chats: (pid) => { reads++; return store.listWorkSessions(pid ?? undefined); }, busy: () => ({ helpers: 0, jobs: 0 }), did: () => null, searchChats: () => [], changed: () => undefined,
  });
});
afterAll(() => { db.close(); });

const turn = (run: () => unknown): number => { const t = performance.now(); run(); return performance.now() - t; };
const best = (run: () => unknown, times = 5): number => Math.min(...Array.from({ length: times }, () => turn(run)));

describe('the work list at 3,000 chats', () => {
  it('every call is one short turn, and the chats are read once for calls that land together', () => {
    const limit = busyMac() ? BUDGET_MS * 4 : BUDGET_MS;
    const cold = (run: () => unknown): number => best(() => { svc.observe('attention.changed', {}); return run(); });
    const timings = {
      list: cold(() => svc.list({ all: true, withChats: true })),
      counts: cold(() => svc.counts({ withChats: true })),
      byProject: cold(() => svc.countsByProject()),
      listProject: cold(() => svc.list({ projectId: 'p1', withChats: true })),
    };
    console.log(`work list at ${CHATS} chats, one call, nothing kept (ms): ${JSON.stringify(Object.fromEntries(Object.entries(timings).map(([k, v]) => [k, Math.round(v * 10) / 10])))}`);
    for (const [k, v] of Object.entries(timings)) expect(v, k).toBeLessThan(limit);
    // calls that land together: one read of the chats
    svc.observe('attention.changed', {});
    const before = reads;
    svc.list({ all: true, withChats: true });
    svc.counts({ withChats: true });
    svc.countsByProject();
    svc.list({ all: true, withChats: true });
    expect(reads - before).toBeLessThanOrEqual(2); // the list and the counts share the all-projects rows; the per-project cards ask for the same scope
    expect(best(() => svc.list({ all: true, withChats: true }))).toBeLessThan(limit);
    expect(M.chatRowsKeepMs).toBeGreaterThan(0);
  });
});

import { RpcErrorCode } from '@idx/protocol/rpc';
import { MASTER_CHAT as M } from '@idx/protocol/config-master';
import { ORCHESTRATION } from '@idx/protocol/config-orchestration';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { migrations } from '../src/db/database.js';
import { ChatSearchIndex } from '../src/search/chat-search-index.js';
import { WorkService, type WorkNeed, type WorkSession } from '../src/work/work-service.js';
import { makeTestEnv, seedProject, type TestEnv } from './helpers.js';

/** IDX-1587: the work list. A real database, the real chat search index; the host's own sources (attention, sessions) are small stand-ins. */

const text = (t: string): string => JSON.stringify([{ type: 'text', text: t }]);

describe('migration v64 (IDX-1587)', () => {
  it('adds the three work tables from the previous schema and nothing else', () => {
    const db = new Database(':memory:');
    const WORK = migrations.findIndex((m) => m.includes('CREATE TABLE IF NOT EXISTS work_items'));
    for (let v = 0; v < WORK; v++) db.exec(migrations[v]!);
    const tables = () => (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as Array<{ name: string }>).map((t) => t.name);
    const before = tables();
    db.exec(migrations[WORK]!);
    expect(tables().filter((t) => !before.includes(t))).toEqual(['work_item_chats', 'work_items', 'work_updates']);
    const cols = (t: string) => (db.prepare(`PRAGMA table_info(${t})`).all() as Array<{ name: string }>).map((c) => c.name);
    expect(cols('work_items')).toEqual(['id', 'project_id', 'title', 'closed', 'priority', 'priority_by', 'ticket', 'created_at', 'updated_at', 'closed_at', 'created_by']);
    expect(cols('work_item_chats')).toEqual(['work_item_id', 'session_id', 'role', 'added_at']);
    // No foreign keys: a chat or a project that is not there never blocks a row.
    for (const t of ['work_items', 'work_item_chats', 'work_updates']) expect(db.prepare(`PRAGMA foreign_key_list(${t})`).all()).toEqual([]);
    // One owner per item (a second owner is refused by the database too).
    db.prepare("INSERT INTO work_item_chats VALUES ('i', 'a', 'owner', 1)").run();
    expect(() => db.prepare("INSERT INTO work_item_chats VALUES ('i', 'b', 'owner', 1)").run()).toThrow();
    db.close();
  });

  it('v66 (finish): a thread name, the item a worker joins and a review update kind; old updates and rows are kept', () => {
    const db = new Database(':memory:');
    const V66 = 66; // index of the v67 migration (a later one may follow)
    for (let v = 0; v < V66; v++) db.exec(migrations[v]!);
    db.prepare("INSERT INTO work_items (id, title, created_at, updated_at) VALUES ('i1', 'Old', 1, 1)").run();
    db.prepare("INSERT INTO work_updates (id, item_id, kind, at, project_id, session_id, title) VALUES ('u1', 'i1', 'needs_you', 5, NULL, NULL, 'Old')").run();
    expect(() => db.prepare("INSERT INTO work_updates (id, item_id, kind, at, title) VALUES ('u2', 'i1', 'review', 6, 'x')").run()).toThrow();
    db.exec(migrations[V66]!);
    const cols = (t: string) => (db.prepare(`PRAGMA table_info(${t})`).all() as Array<{ name: string }>).map((c) => c.name);
    expect(cols('work_items')).toContain('grp');
    expect(cols('orch_child_items')).toEqual(['child_id', 'work_item_id']);
    expect(cols('orch_children')).not.toContain('work_item_id'); // the 0.1.86 tables keep every column
    expect(db.prepare("SELECT grp FROM work_items WHERE id = 'i1'").get()).toEqual({ grp: null });
    expect(db.prepare('SELECT id, kind FROM work_updates').all()).toEqual([{ id: 'u1', kind: 'needs_you' }]);
    db.prepare("INSERT INTO work_updates (id, item_id, kind, at, title) VALUES ('u2', 'i1', 'review', 6, 'x')").run();
    expect(() => db.prepare("INSERT INTO work_updates (id, item_id, kind, at, title) VALUES ('u3', 'i1', 'nonsense', 6, 'x')").run()).toThrow();
    db.close();
  });

  it('is additive: rows of an older schema are untouched', () => {
    const db = new Database(':memory:');
    for (let v = 0; v < migrations.length - 1; v++) db.exec(migrations[v]!);
    db.prepare("INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('p1', 'a', '/a', 'repo', 1, 1)").run();
    db.exec(migrations[migrations.length - 1]!);
    expect((db.prepare('SELECT COUNT(*) AS n FROM projects').get() as { n: number }).n).toBe(1);
    db.close();
  });
});

describe('WorkService', () => {
  let env: TestEnv;
  afterEach(() => { vi.useRealTimers(); env.cleanup(); });

  const make = () => {
    env = makeTestEnv();
    const db = env.deps.db;
    seedProject(db, 'p1');
    seedProject(db, 'p2');
    const sessions = new Map<string, WorkSession>();
    const needs = new Map<string, WorkNeed>();
    const dids = new Map<string, string>();
    const finished = new Set<string>();
    const busy = new Map<string, { helpers: number; jobs: number; leftover?: number; stale?: number }>();
    const state = { allowed: true };
    const changed: Array<{ itemIds: string[]; at: number }> = [];
    const idx = new ChatSearchIndex(db);
    const svc = new WorkService({
      db, now: env.deps.now, log: () => undefined, allowed: () => state.allowed,
      session: (id) => sessions.get(id), needs: () => needs, finished: () => finished, chats: (pid) => [...sessions.values()].filter((x) => pid === undefined || x.projectId === pid), busy: (id) => busy.get(id) ?? { helpers: 0, jobs: 0 }, did: (id) => dids.get(id) ?? null,
      searchChats: (q, projectId, limit) => idx.search(q, { limit, ...(projectId ? { projectId } : {}) }),
      changed: (e) => changed.push(e),
    });
    const chat = (id: string, o: Partial<WorkSession> = {}): WorkSession => {
      const s: WorkSession = { id, projectId: 'p1', title: `Chat ${id}`, kind: 'claude', status: 'idle', archived: false, createdAt: 1, lastEventAt: env.deps.now(), ...o };
      sessions.set(id, s);
      db.prepare("INSERT OR REPLACE INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES (?, ?, 'personal', 'claude', ?, 'idle', 1, 1, 1)").run(id, s.projectId, s.title);
      return s;
    };
    const say = (id: string, sessionId: string, role: string, t: string, ts = 10): void => {
      db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run(id, sessionId, role, text(t), ts);
    };
    return { svc, chat, say, sessions, needs, dids, finished, busy, state, changed, db };
  };

  describe('state derivation (never stored)', () => {
    it('open, working, stuck, needs_you and done, from the linked chats', () => {
      const { svc, chat, needs } = make();
      const a = chat('a');
      const row = svc.create({ title: 'Thread', ownerChatId: 'a' });
      expect(row.state).toBe('open');
      a.status = 'working';
      a.lastEventAt = env.deps.now();
      expect(svc.get(row.id).state).toBe('working');
      // The same stuck rule the orchestration board uses.
      env.tick(ORCHESTRATION.stuckMs);
      expect(svc.get(row.id).state).toBe('stuck');
      needs.set('a', 'approve');
      expect(svc.get(row.id)).toMatchObject({ state: 'needs_you', needs: 'approve' });
      needs.set('a', 'error');
      expect(svc.get(row.id)).toMatchObject({ state: 'needs_you', needs: 'error' });
      needs.clear();
      expect(svc.get(row.id).state).toBe('stuck');
      svc.update({ id: row.id, closed: true });
      expect(svc.get(row.id)).toMatchObject({ state: 'done', closed: true, needs: null });
      // There is no stored state column.
      expect((svc as unknown as { d: { db: Database.Database } }).d.db.prepare('PRAGMA table_info(work_items)').all().map((c) => (c as { name: string }).name)).not.toContain('state');
    });

    it('priority across chats: needs_you > stuck > working > open; closed is done whatever the chats do', () => {
      const { svc, chat, needs } = make();
      chat('idle');
      chat('busy', { status: 'working' });
      chat('old', { status: 'working', lastEventAt: 1 });
      chat('ask');
      const row = svc.create({ title: 'Many', ownerChatId: 'idle' });
      expect(svc.get(row.id).state).toBe('open');
      svc.link({ id: row.id, sessionId: 'busy' });
      expect(svc.get(row.id).state).toBe('working');
      env.tick(ORCHESTRATION.stuckMs); // `old` is silent; `busy` too now, so refresh it
      chat('busy', { status: 'working', lastEventAt: env.deps.now() });
      svc.link({ id: row.id, sessionId: 'old' });
      expect(svc.get(row.id).state).toBe('stuck');
      svc.link({ id: row.id, sessionId: 'ask' });
      needs.set('ask', 'answer');
      expect(svc.get(row.id).state).toBe('needs_you');
      svc.update({ id: row.id, closed: true });
      expect(svc.get(row.id).state).toBe('done');
      svc.update({ id: row.id, closed: false });
      expect(svc.get(row.id).state).toBe('needs_you');
    });

    it('an archived or missing chat never makes an item busy; a missing chat is shown as missing, not guessed', () => {
      const { svc, chat, sessions } = make();
      chat('x', { status: 'working', archived: true });
      chat('gone', { status: 'working' });
      const row = svc.create({ title: 'T', ownerChatId: 'gone' });
      svc.link({ id: row.id, sessionId: 'x' });
      expect(svc.get(row.id).state).toBe('working');
      sessions.delete('gone');
      const after = svc.get(row.id);
      expect(after.state).toBe('open');
      expect(after.owner).toEqual({ sessionId: 'gone', missing: true, title: null, kind: null, model: null });
      expect(after.chats.find((c) => c.sessionId === 'gone')).toMatchObject({ missing: true, state: null });
    });

    it('the model is as reported: null when the chat reports none, never empty or guessed', () => {
      const { svc, chat } = make();
      chat('m', { model: 'some-model', kind: 'gemini' });
      chat('n');
      chat('e', { model: '' });
      expect(svc.create({ title: 'A', ownerChatId: 'm' }).owner).toMatchObject({ kind: 'gemini', model: 'some-model', title: 'Chat m' });
      expect(svc.create({ title: 'B', ownerChatId: 'n' }).owner?.model).toBeNull();
      expect(svc.create({ title: 'C', ownerChatId: 'e' }).owner?.model).toBeNull();
    });

    it('carries the last activity and the one line of what it did (null when none)', () => {
      const { svc, chat, dids } = make();
      chat('a', { lastEventAt: 500, lastActivityAt: 900 });
      const row = svc.create({ title: 'T', ownerChatId: 'a' });
      expect(svc.get(row.id)).toMatchObject({ lastActivityAt: 900, did: null });
      dids.set('a', `It fixed the login.\n${'x'.repeat(500)}`);
      const d = svc.get(row.id).did!;
      expect(d.startsWith('It fixed the login. xxx')).toBe(true);
      expect(d.length).toBeLessThanOrEqual(M.limits.didChars);
      expect(svc.create({ title: 'No chats' }).lastActivityAt).toBeNull();
    });

    it('list: needs you first, then priority, then newest; project filter, no-project, includeDone and limit', () => {
      const { svc, chat, needs } = make();
      chat('n', { projectId: 'p1' });
      chat('w', { status: 'working', projectId: 'p1' });
      const low = svc.create({ title: 'low', priority: 'low', projectId: 'p1' });
      const high = svc.create({ title: 'high', priority: 'high', projectId: 'p1' });
      const work = svc.create({ title: 'working', ownerChatId: 'w' });
      const need = svc.create({ title: 'needs', ownerChatId: 'n' });
      const loose = svc.create({ title: 'no project', projectId: null });
      const dead = svc.create({ title: 'closed', projectId: 'p2' });
      svc.update({ id: dead.id, closed: true });
      needs.set('n', 'approve');
      expect(svc.list({}).map((r) => r.title)).toEqual(['needs', 'working', 'high', 'no project', 'low', 'closed']);
      expect(svc.list({ includeDone: false }).map((r) => r.title)).not.toContain('closed');
      expect(svc.list({ projectId: 'p1' }).map((r) => r.id).sort()).toEqual([high.id, low.id, work.id, need.id].sort());
      expect(svc.list({ projectId: null }).map((r) => r.id)).toEqual([loose.id]);
      expect(svc.list({ all: true, limit: 2 })).toHaveLength(2);
    });
  });

  describe('counts', () => {
    it('open, needsYou (inside open) and done, from one function, per project or everywhere', () => {
      const { svc, chat, needs } = make();
      chat('n');
      chat('w', { status: 'working' });
      svc.create({ title: 'a', ownerChatId: 'n' });
      svc.create({ title: 'b', ownerChatId: 'w' });
      svc.create({ title: 'c', projectId: 'p2' });
      const d = svc.create({ title: 'd', projectId: 'p2' });
      svc.update({ id: d.id, closed: true });
      expect(svc.counts({})).toEqual({ open: 3, needsYou: 0, done: 1 });
      needs.set('n', 'answer');
      expect(svc.counts({})).toEqual({ open: 3, needsYou: 1, done: 1 });
      expect(svc.counts({ projectId: 'p2' })).toEqual({ open: 1, needsYou: 0, done: 1 });
      expect(svc.counts({ projectId: 'p1' })).toEqual({ open: 2, needsYou: 1, done: 0 });
      expect(svc.counts({ projectId: null })).toEqual({ open: 0, needsYou: 0, done: 0 });
    });
  });

  describe('find', () => {
    it('finds an item by its title or ticket, a linked chat by its text (as the item), and a chat that has no item', () => {
      const { svc, chat, say } = make();
      chat('a');
      chat('b');
      chat('lonely', { projectId: 'p2' });
      const item = svc.create({ title: 'Reconnect backoff', ticket: 'IDX-42', ownerChatId: 'a' });
      svc.create({ title: 'Unrelated', ownerChatId: 'b' });
      say('m1', 'a', 'assistant', 'the websocket reconnect now backs off after three tries', 20);
      say('m2', 'b', 'user', 'please tidy the sidebar', 21);
      say('m3', 'lonely', 'assistant', 'the websocket library has a leak', 22);
      // title
      const byTitle = svc.find({ query: 'backoff' });
      expect(byTitle).toHaveLength(1);
      expect(byTitle[0]).toMatchObject({ kind: 'item', id: item.id, matchedOn: 'title', excerpt: null, excerptAt: null });
      expect(svc.find({ query: 'idx-42' })[0]).toMatchObject({ id: item.id });
      // chat text: the item comes back with the quote and its time
      const byText = svc.find({ query: 'websocket' });
      expect(byText.map((r) => [r.kind, r.id])).toEqual(expect.arrayContaining([['item', item.id], ['chat', null]]));
      const hit = byText.find((r) => r.id === item.id)!;
      expect(hit).toMatchObject({ matchedOn: 'text', excerptAt: 20, excerptSessionId: 'a', state: 'open' });
      expect(hit.excerpt).toContain('websocket');
      expect(hit.matches.length).toBeGreaterThan(0);
      // the chat without an item
      const lone = byText.find((r) => r.kind === 'chat')!;
      expect(lone).toMatchObject({ id: null, title: 'Chat lonely', projectId: 'p2', priority: 'normal', closed: false, excerptSessionId: 'lonely', owner: { sessionId: 'lonely', kind: 'claude' } });
      expect(lone.excerptAt).toBe(22);
      // project filter, and a one-letter query is nothing
      expect(svc.find({ query: 'websocket', projectId: 'p2' }).map((r) => r.kind)).toEqual(['chat']);
      expect(svc.find({ query: 'websocket', projectId: null })).toEqual([]);
      expect(svc.find({ query: 'w' })).toEqual([]);
      expect(svc.find({ query: 'websocket', limit: 1 })).toHaveLength(1);
    });

    it('IDX-1587: a chat with no work item is also found by a word in its TITLE (no text hit needed); a chat on an item is found as the item', () => {
      const { svc, chat, say } = make();
      chat('lonely');
      chat('owned');
      chat('mixed');
      const item = svc.create({ title: 'Plain item', ownerChatId: 'owned' });
      say('m1', 'mixed', 'assistant', 'the Zephyr module is done', 30);
      const byTitle = svc.find({ query: 'lonely' });
      expect(byTitle).toHaveLength(1);
      expect(byTitle[0]).toMatchObject({ kind: 'chat', id: null, matchedOn: 'title', title: 'Chat lonely', excerpt: null, owner: { sessionId: 'lonely' } });
      // a chat on an item is found through the item, not twice
      expect(svc.find({ query: 'owned' }).filter((r) => r.kind === 'chat')).toEqual([]);
      expect(svc.find({ query: 'plain' })[0]).toMatchObject({ id: item.id, matchedOn: 'title' });
      // a chat found by its title AND its text keeps the quote
      const both = svc.find({ query: 'mixed' });
      expect(both).toHaveLength(1);
      expect(both[0]).toMatchObject({ kind: 'chat', matchedOn: 'title' });
      expect(svc.find({ query: 'zephyr' })[0]).toMatchObject({ kind: 'chat', matchedOn: 'text', excerptSessionId: 'mixed' });
      // scope: another project does not match
      expect(svc.find({ query: 'lonely', projectId: 'p2' })).toEqual([]);
    });

    it('is read-only and never lists a chat that is gone', () => {
      const { svc, chat, say, sessions, db } = make();
      chat('a');
      say('m1', 'a', 'user', 'findable phrase here');
      sessions.delete('a');
      const rows = () => (db.prepare('SELECT COUNT(*) AS n FROM work_items').get() as { n: number }).n + (db.prepare('SELECT COUNT(*) AS n FROM work_updates').get() as { n: number }).n;
      const before = rows();
      expect(svc.find({ query: 'findable' })).toEqual([]);
      expect(rows()).toBe(before);
    });
  });

  describe('links', () => {
    it('one owner per item (a new owner demotes the old one), unlink, a chat that is not there is refused, and a cap', () => {
      const { svc, chat } = make();
      chat('a');
      chat('b');
      const row = svc.create({ title: 'T', ownerChatId: 'a' });
      expect(svc.link({ id: row.id, sessionId: 'b', role: 'owner' }).chats.map((c) => [c.sessionId, c.role])).toEqual([['b', 'owner'], ['a', 'helper']]);
      expect(svc.unlink({ id: row.id, sessionId: 'a' }).chats.map((c) => c.sessionId)).toEqual(['b']);
      expect(() => svc.link({ id: row.id, sessionId: 'nope' })).toThrow(M.copy.chatNotFound);
      expect(() => svc.create({ title: 'x', ownerChatId: 'nope' })).toThrow(M.copy.chatNotFound);
      expect(() => svc.update({ id: 'nope', closed: true })).toThrow(M.copy.notFound);
      for (let i = 0; i < M.limits.chatsPerItem; i++) { chat(`h${i}`); if (i < M.limits.chatsPerItem - 1) svc.link({ id: row.id, sessionId: `h${i}` }); }
      expect(() => svc.link({ id: row.id, sessionId: `h${M.limits.chatsPerItem - 1}` })).toThrow(M.copy.tooManyChats);
    });

    it('priority records who set it; a new item made by the master is the master\'s', () => {
      const { svc } = make();
      const a = svc.create({ title: 'a', priority: 'high', by: 'master' });
      expect(a).toMatchObject({ priority: 'high', priorityBy: 'master', createdBy: 'master' });
      expect(svc.update({ id: a.id, priority: 'low' })).toMatchObject({ priority: 'low', priorityBy: 'person' });
      expect(svc.create({ title: 'b' })).toMatchObject({ priority: 'normal', priorityBy: 'person', createdBy: 'person' });
    });
  });

  describe('the attention rule (work.updates)', () => {
    it('interim states (working, stuck, idle, retrying) record nothing; needs_you, failed and done each record once', () => {
      const { svc, chat, needs } = make();
      const a = chat('a');
      const row = svc.create({ title: 'Thread', ownerChatId: 'a' });
      svc.tick();
      const since = 0;
      const n = () => svc.updates({ since }).groups.flatMap((g) => g.updates).map((u) => u.kind);
      a.status = 'working';
      a.lastEventAt = env.deps.now();
      svc.tick();
      env.tick(ORCHESTRATION.stuckMs + 1);
      svc.tick(); // stuck now
      expect(svc.get(row.id).state).toBe('stuck');
      a.status = 'idle';
      svc.tick();
      a.status = 'working';
      a.lastEventAt = env.deps.now();
      svc.tick();
      expect(n()).toEqual([]);
      needs.set('a', 'approve');
      svc.tick();
      svc.tick(); // looking again records nothing new
      expect(n()).toEqual(['needs_you']);
      needs.set('a', 'answer'); // still waiting on the person: not a new update
      svc.tick();
      expect(n()).toEqual(['needs_you']);
      needs.set('a', 'error'); // the worker ended in error
      svc.tick();
      expect(n()).toEqual(['needs_you', 'failed']);
      needs.clear();
      a.status = 'working'; // retrying
      svc.tick();
      expect(n()).toEqual(['needs_you', 'failed']);
      svc.update({ id: row.id, closed: true });
      expect(n()).toEqual(['needs_you', 'failed', 'done']);
      expect(svc.updates({ since: 0 }).groups[0]!.updates[0]).toMatchObject({ itemId: row.id, title: 'Thread', projectId: 'p1', sessionId: 'a', kind: 'needs_you' });
    });

    it('what is already true at start is not an update, and neither is making, linking or editing an item', () => {
      const { svc, chat, needs, db, state } = make();
      chat('a');
      needs.set('a', 'approve');
      const first = svc.create({ title: 'Made while it waits', ownerChatId: 'a' });
      svc.tick();
      svc.link({ id: first.id, sessionId: 'a', role: 'owner' });
      svc.update({ id: first.id, title: 'Renamed', priority: 'high', ticket: 'IDX-1' });
      expect(svc.updates({ since: 0 }).groups).toEqual([]);
      // A fresh service over the same rows (a restart) seeds quietly too.
      const again = new WorkService({ db, now: env.deps.now, log: () => undefined, allowed: () => state.allowed, session: (id) => (id === 'a' ? { id: 'a', projectId: 'p1', title: 't', kind: 'claude', status: 'needs_you', archived: false, createdAt: 1, lastEventAt: 1 } : undefined), needs: () => needs, did: () => null, searchChats: () => [], changed: () => undefined });
      again.tick();
      expect(again.updates({ since: 0 }).groups).toEqual([]);
    });

    it('three terminal events inside the window come back as ONE group; a later one is a second group; since is exclusive; project filter', () => {
      const { svc, chat, needs } = make();
      chat('a');
      chat('b', { projectId: 'p2' });
      const i1 = svc.create({ title: 'one', ownerChatId: 'a' });
      const i2 = svc.create({ title: 'two', ownerChatId: 'b' });
      const i3 = svc.create({ title: 'three', projectId: 'p1' });
      svc.tick();
      needs.set('a', 'approve');
      svc.tick();
      env.tick(M.digestWindowMs - 1);
      needs.set('b', 'error');
      svc.tick();
      env.tick(M.digestWindowMs - 1); // each one is inside the window of the one before it
      svc.update({ id: i3.id, closed: true });
      const t3 = env.deps.now();
      const one = svc.updates({ since: 0 });
      expect(one.groups).toHaveLength(1);
      expect(one.groups[0]!.updates.map((u) => [u.itemId, u.kind])).toEqual([[i1.id, 'needs_you'], [i2.id, 'failed'], [i3.id, 'done']]);
      expect(one.groups[0]).toMatchObject({ to: t3 });
      // a gap longer than the window starts a new group
      env.tick(M.digestWindowMs + 1);
      svc.update({ id: i3.id, closed: false });
      svc.update({ id: i3.id, closed: true });
      const two = svc.updates({ since: 0 });
      expect(two.groups).toHaveLength(2);
      expect(two.groups[1]!.updates.map((u) => u.kind)).toEqual(['done']);
      expect(svc.updates({ since: t3 }).groups).toHaveLength(1); // exclusive of `since`
      expect(svc.updates({ since: 0, projectId: 'p2' }).groups.flatMap((g) => g.updates.map((u) => u.itemId))).toEqual([i2.id]);
    });

    it('keeps the feed capped, newest kept', () => {
      const { svc } = make();
      const row = svc.create({ title: 'flip' });
      for (let i = 0; i < M.updatesKeep + 20; i++) { env.tick(); svc.update({ id: row.id, closed: true }); env.tick(); svc.update({ id: row.id, closed: false }); }
      const all = svc.updates({ since: 0 }).groups.flatMap((g) => g.updates);
      expect(all).toHaveLength(M.updatesKeep);
      expect(all.at(-1)!.at).toBeGreaterThan(all[0]!.at);
    });
  });

  describe('the switch (Labs master.chat)', () => {
    it('IDX-1646 Off: the tools still list, find, add, update and link; nothing runs by itself (no updates, no Home counts), rows stay; On again records nothing for what happened meanwhile', () => {
      const { svc, chat, needs, state, db } = make();
      chat('a');
      const row = svc.create({ title: 'Kept', ownerChatId: 'a' });
      state.allowed = false;
      const count = (t: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n;
      expect(svc.list({}).map((r) => r.title)).toEqual(['Kept']);
      expect(svc.counts({})).toMatchObject({ open: 1 });
      expect(svc.get(row.id)).toMatchObject({ title: 'Kept' });
      const added = svc.create({ title: 'Added while off' });
      expect(svc.update({ id: added.id, title: 'Renamed', closed: false })).toMatchObject({ title: 'Renamed' });
      expect(svc.link({ id: added.id, sessionId: 'a' }).chats.map((c) => c.sessionId)).toContain('a');
      expect(svc.find({ query: 'Renamed' }).length).toBeGreaterThan(0);
      // by itself: nothing
      expect(svc.updates({ since: 0 })).toEqual({ asOf: env.deps.now(), groups: [] });
      expect(svc.countsByProject()).toEqual([{ projectId: null, open: 0, needsYou: 0, done: 0, working: 0, workingChats: [] }]);
      needs.set('a', 'approve');
      svc.tick();
      svc.observe('attention.changed', { items: [] });
      expect(count('work_items')).toBe(2);
      expect(count('work_updates')).toBe(0);
      state.allowed = true;
      svc.tick();
      expect(svc.get(row.id)).toMatchObject({ title: 'Kept', state: 'needs_you' });
      expect(count('work_updates')).toBe(0); // already true when it came back on: not news
    });
  });

  describe('work.changed', () => {
    it('is folded: many writes inside the debounce make one event listing the items; a derived state change sends one too', () => {
      vi.useFakeTimers();
      const { svc, chat, needs, changed } = make();
      chat('a');
      const a = svc.create({ title: 'a', ownerChatId: 'a' });
      const b = svc.create({ title: 'b' });
      svc.update({ id: b.id, priority: 'high' });
      expect(changed).toEqual([]);
      vi.advanceTimersByTime(M.changedDebounceMs + 1);
      expect(changed).toHaveLength(1);
      expect(changed[0]!.itemIds.sort()).toEqual([a.id, b.id].sort());
      needs.set('a', 'approve');
      svc.observe('attention.changed', { items: [] });
      vi.advanceTimersByTime(M.changedDebounceMs + 1);
      expect(changed).toHaveLength(2);
      expect(changed[1]!.itemIds).toEqual([a.id]);
      // nothing moved: no event
      svc.observe('attention.changed', { items: [] });
      vi.advanceTimersByTime(M.changedDebounceMs + 1);
      expect(changed).toHaveLength(2);
    });

    it('a status event of a chat that is in no item costs nothing and sends nothing; one of a linked chat looks again', () => {
      vi.useFakeTimers();
      const { svc, chat, changed } = make();
      const a = chat('a');
      chat('free');
      const row = svc.create({ title: 'a', ownerChatId: 'a' });
      vi.advanceTimersByTime(M.changedDebounceMs + 1);
      changed.length = 0;
      svc.observe('session.event', { sessionId: 'free', event: { type: 'status', status: 'working' } });
      svc.observe('session.event', { sessionId: 'a', event: { type: 'delta', messageId: 'x', kind: 'text', text: 'hi' } });
      vi.advanceTimersByTime(M.changedDebounceMs + 1);
      expect(changed).toEqual([]);
      a.status = 'working';
      a.lastEventAt = env.deps.now();
      svc.observe('session.event', { sessionId: 'a', event: { type: 'status', status: 'working' } });
      vi.advanceTimersByTime(M.changedDebounceMs + 1);
      expect(changed).toHaveLength(1);
      expect(changed[0]!.itemIds).toEqual([row.id]);
    });

    it('a timer starts and stops cleanly', () => {
      vi.useFakeTimers();
      const { svc } = make();
      const before = vi.getTimerCount();
      svc.start();
      expect(vi.getTimerCount()).toBeGreaterThan(before);
      svc.stop();
      expect(vi.getTimerCount()).toBe(before);
    });
  });

  describe('input limits', () => {
    it('refuses a blank title and trims the rest', () => {
      const { svc } = make();
      expect(() => svc.create({ title: '   ' })).toThrow(M.copy.titleBlank);
      expect(svc.create({ title: '  trimmed  ' }).title).toBe('trimmed');
    });
  });

  describe('IDX-1587 finish: thread name, Ready for review, a worker\'s item', () => {
    it('a thread name is optional, set at create and by update, cleared with null, and rides the row and work.changed', () => {
      const { svc, chat, changed } = make();
      chat('a');
      const row = svc.create({ title: 'Counters', group: 'Landing page', ownerChatId: 'a' });
      expect(row.group).toBe('Landing page');
      expect(svc.create({ title: 'Plain' }).group).toBeNull();
      changed.length = 0;
      expect(svc.update({ id: row.id, group: 'Home page' }).group).toBe('Home page');
      svc.flush();
      expect(changed.flatMap((c) => c.itemIds)).toContain(row.id);
      expect(svc.update({ id: row.id, group: null }).group).toBeNull();
    });

    it('Ready for review: an owner chat that finished its turn with nothing pending is ONE update, and it does not close the item', () => {
      const { svc, chat, finished, sessions } = make();
      chat('a');
      const row = svc.create({ title: 'Export', ownerChatId: 'a' });
      svc.tick();
      finished.add('a');
      svc.tick();
      const u = svc.updates({ since: 0 }).groups.flatMap((g) => g.updates);
      expect(u).toHaveLength(1);
      expect(u[0]).toMatchObject({ kind: 'review', itemId: row.id, sessionId: 'a' });
      const after = svc.get(row.id);
      expect(after.closed).toBe(false);
      expect(after.state).not.toBe('done');
      svc.tick(); svc.tick();
      expect(svc.updates({ since: 0 }).groups.flatMap((g) => g.updates)).toHaveLength(1); // no repeat while it stays finished
      // the person reads it (the host drops its `done` item), the chat answers again: a new episode, a new update
      finished.delete('a'); svc.tick();
      sessions.get('a')!.status = 'working'; svc.tick();
      sessions.get('a')!.status = 'idle'; finished.add('a'); svc.tick();
      expect(svc.updates({ since: 0 }).groups.flatMap((g) => g.updates).filter((x) => x.kind === 'review')).toHaveLength(2);
    });

    it('no Ready for review while the chat works or waits on the person, for a helper chat, or for a state that was already true at start', () => {
      const { svc, chat, finished, needs } = make();
      chat('w', { status: 'working' });
      chat('n');
      chat('h');
      svc.create({ title: 'Working', ownerChatId: 'w' });
      svc.create({ title: 'Waits', ownerChatId: 'n' });
      const mixed = svc.create({ title: 'Mixed' });
      svc.link({ id: mixed.id, sessionId: 'h', role: 'helper' });
      svc.tick();
      needs.set('n', 'answer');
      finished.add('w'); finished.add('n'); finished.add('h');
      svc.tick();
      expect(svc.updates({ since: 0 }).groups.flatMap((g) => g.updates).filter((x) => x.kind === 'review')).toHaveLength(0);
    });

    it('closing is still its own update (Done) after Ready for review', () => {
      const { svc, chat, finished } = make();
      chat('a');
      const row = svc.create({ title: 'Ship', ownerChatId: 'a' });
      svc.tick(); finished.add('a'); svc.tick();
      svc.update({ id: row.id, closed: true });
      expect(svc.updates({ since: 0 }).groups.flatMap((g) => g.updates).map((x) => x.kind)).toEqual(['review', 'done']);
    });

    it('work.create for an owner that already owns an open item is refused (Conflict): no second item, nothing existing is touched; a closed item frees the owner', () => {
      const { svc, chat } = make();
      chat('a');
      const one = svc.create({ title: 'First line', ownerChatId: 'a', by: 'master' });
      try { svc.create({ title: 'Another title', ownerChatId: 'a', by: 'master' }); expect.unreachable(); } catch (e) { expect((e as { code: number }).code).toBe(RpcErrorCode.Conflict); expect((e as Error).message).toBe(M.copy.ownerHasItem); }
      expect(svc.list({ all: true })).toHaveLength(1);
      svc.update({ id: one.id, closed: true });
      expect(svc.create({ title: 'Next', ownerChatId: 'a' }).id).not.toBe(one.id);
    });

    it('adoptWorker: a new item titled by the task\'s first line (cut), the worker as owner, made by the master, no update recorded', () => {
      const { svc, chat } = make();
      chat('w');
      const long = `${'Add counters to the landing page '.repeat(20)}\nsecond line is not the title`;
      const row = svc.adoptWorker({ sessionId: 'w', projectId: 'p1', task: long })!;
      expect(row.title.length).toBeLessThanOrEqual(M.limits.titleChars);
      expect(row.title.startsWith('Add counters')).toBe(true);
      expect(row.title).not.toContain('second line');
      expect(row).toMatchObject({ createdBy: 'master', projectId: 'p1', owner: { sessionId: 'w' } });
      svc.tick();
      expect(svc.updates({ since: 0 }).groups).toEqual([]);
    });

    it('adoptWorker with a named item of the project: the worker joins; an owner the item has is NEVER replaced (the worker is a helper); a free item or a gone owner gives it the owner place', () => {
      const { svc, chat, sessions } = make();
      chat('old'); chat('w'); chat('w2');
      const item = svc.create({ title: 'Landing', ownerChatId: 'old' });
      const joined = svc.adoptWorker({ sessionId: 'w', projectId: 'p1', task: 'More work', itemId: item.id })!;
      expect(joined.id).toBe(item.id);
      expect(joined.owner?.sessionId).toBe('old');
      expect(joined.chats.find((c) => c.sessionId === 'w')?.role).toBe('helper');
      const empty = svc.create({ title: 'No owner yet' });
      expect(svc.adoptWorker({ sessionId: 'w2', projectId: 'p1', task: 'x', itemId: empty.id })!.owner?.sessionId).toBe('w2');
      sessions.delete('old'); // the owner chat is gone
      chat('w3');
      expect(svc.adoptWorker({ sessionId: 'w3', projectId: 'p1', task: 'y', itemId: item.id })!.owner?.sessionId).toBe('w3');
    });

    it('adoptWorker never joins an item of another project, an item with no project, or a closed item: it makes a new one instead', () => {
      const { svc, chat } = make();
      chat('x'); chat('y'); chat('z');
      const other = svc.create({ title: 'Elsewhere', projectId: 'p2' });
      const none = svc.create({ title: 'No project', projectId: null });
      const closed = svc.create({ title: 'Closed' });
      svc.update({ id: closed.id, closed: true });
      for (const [sid, it] of [['x', other], ['y', none], ['z', closed]] as const) {
        const made = svc.adoptWorker({ sessionId: sid, projectId: 'p1', task: `Task ${sid}`, itemId: it.id })!;
        expect(made.id).not.toBe(it.id);
        expect(made.owner?.sessionId).toBe(sid);
        expect(svc.get(it.id).chats.some((c) => c.sessionId === sid)).toBe(false);
      }
    });

    it('adoptWorker with the switch off writes nothing and never throws', () => {
      const { svc, chat, state } = make();
      chat('w');
      state.allowed = false;
      expect(svc.adoptWorker({ sessionId: 'w', projectId: 'p1', task: 'x' })).toBeNull();
      state.allowed = true;
      expect(svc.list({ all: true })).toEqual([]);
    });
  });

  describe('IDX-1587 finish: the list is not opt-in (chats on no work item)', () => {
    const DAY = 24 * 60 * 60 * 1000;
    it('the owner\'s case: a project of existing chats, none on the work list, one running helpers and jobs: the list shows real work at once', () => {
      const { svc, chat, busy, needs, finished } = make();
      const now = env.deps.now();
      chat('busy', { status: 'idle', lastEventAt: now - 10 * DAY });          // idle, old, but helpers and a job run inside it
      chat('working', { status: 'working', lastEventAt: now });
      chat('asks', { lastEventAt: now - 5 * DAY });                           // waits on the person
      chat('reply', { lastEventAt: now - 9 * DAY });                          // a finished reply nobody looked at
      chat('recent', { lastEventAt: now - 3_600_000 });
      chat('old', { lastEventAt: now - 30 * DAY });                           // nothing going on
      chat('elsewhere', { projectId: 'p2', status: 'working' });
      busy.set('busy', { helpers: 3, jobs: 1 });
      needs.set('asks', 'answer');
      finished.add('reply');
      expect(svc.list({ projectId: 'p1' })).toEqual([]);                        // the old behaviour (items only) is the default
      const rows = svc.list({ projectId: 'p1', withChats: true });
      expect(rows.map((r) => r.id).sort()).toEqual(['chat:asks', 'chat:busy', 'chat:recent', 'chat:reply', 'chat:working']);
      const by = (id: string) => rows.find((r) => r.id === `chat:${id}`)!;
      expect(rows.every((r) => r.onList === false && !r.closed)).toBe(true);
      expect(by('busy')).toMatchObject({ state: 'working', running: { helpers: 3, jobs: 1 }, owner: { sessionId: 'busy' } }); // never idle while helpers run
      expect(by('asks')).toMatchObject({ state: 'needs_you', needs: 'answer' });
      expect(by('reply')).toMatchObject({ state: 'open', newReply: true });      // "New reply", not Needs you
      expect(by('working').state).toBe('working');
      expect(rows[0]!.state).toBe('needs_you');                                  // the same order as items: what needs the person first
      // the header counts come from the one counts function and include these rows
      expect(svc.counts({ projectId: 'p1' })).toEqual({ open: 0, needsYou: 0, done: 0 });
      expect(svc.counts({ projectId: 'p1', withChats: true })).toEqual({ open: 5, needsYou: 1, done: 0 });
    });

    it('IDX-1622: the rows of the chats on no item are read once for calls that land together, and again after an event, a work write or the keep time', () => {
      const { svc, chat, sessions, needs, finished, busy } = make();
      const now = env.deps.now();
      chat('a', { lastEventAt: now });
      chat('b', { status: 'working', lastEventAt: now });
      const reads = vi.spyOn(sessions, 'values');
      const ids = (): string[] => svc.list({ projectId: 'p1', withChats: true }).map((r) => r.id).sort();
      expect(ids()).toEqual(['chat:a', 'chat:b']);
      svc.counts({ projectId: 'p1', withChats: true });
      svc.list({ projectId: 'p1', withChats: true });
      expect(reads).toHaveBeenCalledTimes(1);                                    // the list, the counts and the list again: one read of the chats
      // a chat that waits on the person, a finished reply and a job that starts are seen once the host says so (attention, status), never later than that
      needs.set('a', 'answer'); finished.add('b'); busy.set('a', { helpers: 1, jobs: 0 });
      svc.observe('attention.changed', {});
      const rows = svc.list({ projectId: 'p1', withChats: true });
      expect(reads).toHaveBeenCalledTimes(2);
      expect(rows.find((r) => r.id === 'chat:a')).toMatchObject({ state: 'needs_you', needs: 'answer' });
      expect(rows.find((r) => r.id === 'chat:b')).toMatchObject({ state: 'working', newReply: false });   // still working: not "New reply"
      // a chat's status or row changing drops them; a streamed word does not
      sessions.get('b')!.status = 'idle';
      svc.observe('session.event', { sessionId: 'b', event: { type: 'delta' } });
      svc.list({ projectId: 'p1', withChats: true });
      expect(reads).toHaveBeenCalledTimes(2);
      svc.observe('session.event', { sessionId: 'b', event: { type: 'status', status: 'idle' } });
      expect(svc.list({ projectId: 'p1', withChats: true }).find((r) => r.id === 'chat:b')).toMatchObject({ state: 'open', newReply: true }); // finished and unseen
      expect(reads).toHaveBeenCalledTimes(3);
      // the keep time (the clock matters for Stuck and the active-days window)
      env.tick(M.chatRowsKeepMs + 1);
      svc.list({ projectId: 'p1', withChats: true });
      expect(reads).toHaveBeenCalledTimes(4);
      // a different scope or asking chat is its own answer
      svc.list({ projectId: 'p1', withChats: true, exceptChatId: 'a' });
      expect(reads).toHaveBeenCalledTimes(5);
    });

    it('IDX-1587: a job record nothing confirms never makes a chat Working; it is a separate count. A live job still does', () => {
      const { svc, chat, busy } = make();
      const now = env.deps.now();
      chat('dead', { status: 'idle', lastEventAt: now });
      chat('live', { status: 'idle', lastEventAt: now });
      busy.set('dead', { helpers: 0, jobs: 0, leftover: 1, stale: 3 });
      busy.set('live', { helpers: 0, jobs: 1 });
      const rows = svc.list({ projectId: 'p1', withChats: true });
      const by = (id: string) => rows.find((r) => r.id === `chat:${id}`)!;
      expect(by('dead')).toMatchObject({ state: 'open', running: { helpers: 0, jobs: 0, leftover: 1, stale: 3 } });
      expect(by('live').state).toBe('working');
    });

    it('never the asking chat, a master chat, a shell, an archived chat, or a chat of another project; a chat on an open item is its item\'s row, not a second one', () => {
      const { svc, chat } = make();
      chat('self', { role: 'master' as const, status: 'working' });
      chat('asker', { status: 'working' });
      chat('sh', { kind: 'shell' as never, status: 'working' });
      chat('gone', { archived: true, status: 'working' });
      chat('owned', { status: 'working' });
      chat('after', { status: 'working' });
      const item = svc.create({ title: 'Thread', ownerChatId: 'owned' });
      const ids = svc.list({ projectId: 'p1', withChats: true, exceptChatId: 'asker' }).map((r) => r.id);
      expect(ids.sort()).toEqual([item.id, 'chat:after'].sort());
      svc.update({ id: item.id, closed: true });
      expect(svc.list({ projectId: 'p1', withChats: true, exceptChatId: 'asker' }).map((r) => r.id)).toContain('chat:owned'); // a closed item no longer stands for its chat
      expect(svc.counts({ projectId: 'p1', withChats: true, exceptChatId: 'asker' }).open).toBe(2);
    });

    it('an item whose chat has helpers or jobs running is working, not open; its row counts them; a finished unread reply is New reply on the item row too', () => {
      const { svc, chat, busy, finished } = make();
      chat('a');
      const row = svc.create({ title: 'Export', ownerChatId: 'a' });
      expect(svc.get(row.id)).toMatchObject({ state: 'open', running: { helpers: 0, jobs: 0 }, newReply: false });
      busy.set('a', { helpers: 0, jobs: 2 });
      expect(svc.get(row.id)).toMatchObject({ state: 'working', running: { helpers: 0, jobs: 2 } });
      busy.delete('a');
      finished.add('a');
      expect(svc.get(row.id)).toMatchObject({ state: 'open', newReply: true });
    });

    it('the Home cards count the chats on no work item too (per project), by the same rule', () => {
      const { svc, chat, needs } = make();
      chat('a', { status: 'working' }); chat('b', { projectId: 'p2', status: 'working' }); chat('c', { projectId: 'p2' });
      needs.set('c', 'answer');
      const by = (id: string | null) => svc.countsByProject().find((r) => r.projectId === id);
      expect(by('p1')).toMatchObject({ open: 1, needsYou: 0, working: 1, workingChats: ['a'] });
      expect(by('p2')).toMatchObject({ open: 2, needsYou: 1, working: 1, workingChats: ['b'] });
      expect(by(null)).toBeDefined();
    });

    it('a failing busy lookup never breaks the list (the count reads as none)', () => {
      const { svc, chat } = make();
      chat('a', { status: 'working' });
      (svc as unknown as { d: { busy: () => never } }).d.busy = () => { throw new Error('not ready'); };
      expect(svc.list({ projectId: 'p1', withChats: true })).toHaveLength(1);
    });
  });

  describe('IDX-1587 budget: the list does not grow the work of every event with the number of chats', () => {
    it('work.list and work.counts over 3,000 chats stay inside a budget, read what a chat did only for returned rows, and an event touches no chat that is not linked', () => {
      const { svc, sessions, dids, busy, needs, finished, chat } = make();
      const now = env.deps.now();
      env.tick(200 * 24 * 60 * 60 * 1000);
      const t = env.deps.now();
      for (let i = 0; i < 3000; i++) {
        sessions.set(`c${i}`, { id: `c${i}`, projectId: 'p1', title: `Chat ${i}`, kind: 'claude', status: i % 50 === 0 ? 'working' : 'idle', archived: false, createdAt: 1, lastEventAt: i % 7 === 0 ? t - 1000 : t - 90 * 24 * 60 * 60 * 1000 });
        if (i % 40 === 0) busy.set(`c${i}`, { helpers: 1, jobs: 0 });
        if (i % 97 === 0) needs.set(`c${i}`, 'answer');
        if (i % 61 === 0) finished.add(`c${i}`);
      }
      chat('owner'); svc.create({ title: 'An item', ownerChatId: 'owner' });
      let didReads = 0; let busyReads = 0;
      const d = (svc as unknown as { d: { did: (id: string) => string | null; busy: (id: string) => { helpers: number; jobs: number } } }).d;
      const realDid = d.did; d.did = (id) => { didReads += 1; return realDid(id) ?? dids.get(id) ?? null; };
      const realBusy = d.busy; d.busy = (id) => { busyReads += 1; return realBusy(id); };
      const t0 = performance.now();
      const rows = svc.list({ projectId: 'p1', withChats: true });
      const listMs = performance.now() - t0;
      const t1 = performance.now();
      const counts = svc.counts({ projectId: 'p1', withChats: true });
      const countsMs = performance.now() - t1;
      expect(rows).toHaveLength(M.limits.listDefault);
      expect(counts.open).toBeGreaterThan(300);
      expect(didReads).toBeLessThanOrEqual(M.limits.listDefault + 5); // what a chat did: only for the rows returned
      expect(busyReads).toBeLessThanOrEqual(4 * 3001);               // list + counts: a constant number of lookups per chat each, never a scan per chat
      expect(listMs).toBeLessThan(1000);
      expect(countsMs).toBeLessThan(1000);
      // An event (a chat's status or attention changed) works on the work items only: no chat lookup grows with the 3,000 chats.
      busyReads = 0;
      const t2 = performance.now();
      for (let i = 0; i < 50; i++) svc.observe('attention.changed', {});
      expect(performance.now() - t2).toBeLessThan(1000);
      expect(busyReads).toBeLessThanOrEqual(50 * 3);
    });
  });
});

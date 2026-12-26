import { createRpcClient, RpcErrorCode, type RpcClient } from '@idx/protocol/rpc';
import { SNOOZE } from '@idx/protocol/config';
import type { EventPayload, Session, Snooze } from '@idx/protocol/schemas';
import Database from 'better-sqlite3';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AttentionService } from '../src/attention/attention-service.js';
import { migrations } from '../src/db/database.js';
import { SnoozeService } from '../src/snooze/snooze-service.js';
import { startHost, type RunningHost } from '../src/start-host.js';
import { FakeDriver } from '../src/sessions/fake-driver.js';
import { makeTestEnv, seedProject, sessionFixture, waitFor, type TestEnv } from './helpers.js';

/** IDX-698: snoozed chats in the host. The service on a real database, then the whole host over RPC across a restart. */
const HOUR = 3_600_000;

describe('migration v29 (IDX-698)', () => {
  it('adds chat_snoozes and nothing else', () => {
    expect(migrations.length).toBeGreaterThanOrEqual(29);
    const db = new Database(':memory:');
    for (let v = 0; v < 28; v++) db.exec(migrations[v]!);
    const tables = () => (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as Array<{ name: string }>).map((t) => t.name);
    const before = tables();
    db.exec(migrations[28]!);
    expect(tables().filter((t) => !before.includes(t))).toEqual(['chat_snoozes']);
    expect((db.prepare('PRAGMA table_info(chat_snoozes)').all() as Array<{ name: string }>).map((c) => c.name)).toEqual(['session_id', 'project_id', 'wake_at', 'since']);
    db.close();
  });
});

describe('SnoozeService', () => {
  let env: TestEnv;
  afterEach(() => env.cleanup());
  const make = (sessions: Partial<Session>[] = [{}]) => {
    env = makeTestEnv();
    seedProject(env.deps.db);
    const byId = new Map(sessions.map((o) => { const s = sessionFixture(o); return [s.id, s]; }));
    for (const s of byId.values()) env.deps.db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES (?, 'p1', 'personal', 'claude', 't', 'idle', 1, 1, 1)`).run(s.id);
    const attention = new AttentionService(env.deps);
    const heard: Snooze[][] = [];
    const svc = new SnoozeService({
      db: env.deps.db, now: env.deps.now, session: (id) => byId.get(id), markNewReply: (s) => { attention.raise(s, 'done'); }, changed: (items) => heard.push(items),
    });
    return { svc, attention, heard, byId };
  };

  it('arms the timer even when the opening check throws', () => {
    vi.useFakeTimers();
    try {
      env = makeTestEnv();
      seedProject(env.deps.db);
      const s = sessionFixture({});
      env.deps.db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES (?, 'p1', 'personal', 'claude', 't', 'idle', 1, 1, 1)`).run(s.id);
      const now = env.deps.now();
      env.deps.db.prepare('INSERT INTO chat_snoozes (session_id, project_id, wake_at, since) VALUES (?, ?, ?, ?)').run(s.id, 'p1', now - 1, now);
      const svc = new SnoozeService({
        db: env.deps.db, now: env.deps.now, session: () => s,
        markNewReply: () => { throw new Error('mark failed'); },
        changed: () => { throw new Error('changed failed'); },
      });
      const before = vi.getTimerCount();
      expect(() => svc.start()).not.toThrow();
      expect(vi.getTimerCount()).toBeGreaterThan(before);
      svc.stop();
      expect(vi.getTimerCount()).toBe(before);
    } finally { vi.useRealTimers(); }
  });

  it('keeps one row per chat, newest wins, and announces every change', () => {
    const { svc, heard } = make();
    const now = env.deps.now();
    expect(svc.set('s1', now + HOUR)).toEqual([{ sessionId: 's1', projectId: 'p1', wakeAt: now + HOUR, since: now }]);
    svc.set('s1', null);
    expect(svc.list()).toEqual([{ sessionId: 's1', projectId: 'p1', wakeAt: null, since: now }]);
    expect(heard).toHaveLength(2);
  });

  it('refuses a time in the past, a time too far away, a missing or archived chat', () => {
    const { svc } = make([{}, { id: 's2', archived: true }]);
    const now = env.deps.now();
    expect(() => svc.set('s1', now - 5)).toThrow(SNOOZE.copy.pickPast);
    expect(() => svc.set('s1', now + 30_000)).toThrow(SNOOZE.copy.pickPast);
    expect(() => svc.set('s1', now + (SNOOZE.maxDays + 1) * 86_400_000)).toThrow(/within/);
    expect(() => svc.set('nope', now + HOUR)).toThrow(/not here/);
    expect(() => svc.set('s2', now + HOUR)).toThrow(/not here/);
    expect(svc.list()).toEqual([]);
  });

  it('a time that has passed wakes the chat with the New reply mark; one that has not stays', () => {
    const { svc, attention, byId } = make([{}, { id: 's2' }]);
    const now = env.deps.now();
    svc.set('s1', now + HOUR);
    svc.set('s2', now + 3 * HOUR);
    expect(svc.tick()).toEqual([]);
    env.tick(HOUR + 1);
    expect(svc.tick()).toEqual(['s1']);
    expect(svc.list().map((x) => x.sessionId)).toEqual(['s2']);
    expect(attention.list()).toEqual([expect.objectContaining({ sessionId: 's1', kind: 'done' })]);
    expect(byId.get('s2')?.status).toBe('idle');
  });

  it('Wake now brings the chat back at once with the dot; quiet (Undo) does not add the dot; waking nothing does nothing', () => {
    const { svc, attention, heard } = make([{}, { id: 's2' }]);
    const now = env.deps.now();
    svc.set('s1', now + HOUR);
    svc.set('s2', null);
    expect(svc.wake('s1')).toBe(true);
    expect(attention.list().map((a) => a.sessionId)).toEqual(['s1']);
    expect(svc.wake('s2', true)).toBe(true);
    expect(attention.list().map((a) => a.sessionId)).toEqual(['s1']);
    const n = heard.length;
    expect(svc.wake('s2')).toBe(false);
    expect(heard).toHaveLength(n);
  });

  it('Until it replies wakes when a turn ends, not before; a timed snooze ignores the turn', () => {
    const { svc, attention } = make([{}, { id: 's2' }]);
    const now = env.deps.now();
    svc.set('s1', null);
    svc.set('s2', now + HOUR);
    svc.turnEnded('s2');
    expect(svc.list().map((x) => x.sessionId)).toEqual(['s1', 's2']);
    expect(attention.list()).toEqual([]);
    svc.turnEnded('s1');
    expect(svc.list().map((x) => x.sessionId)).toEqual(['s2']);
    expect(attention.list()).toEqual([expect.objectContaining({ sessionId: 's1', kind: 'done' })]);
  });

  it('a chat that is working when its time comes gets no mark yet (its turn end will mark it); archiving forgets the snooze', () => {
    const { svc, attention } = make([{ status: 'working' }, { id: 's2' }]);
    const now = env.deps.now();
    svc.set('s1', now + HOUR);
    svc.set('s2', now + HOUR);
    env.tick(HOUR + 1);
    svc.forget('s2');
    svc.tick();
    expect(svc.list()).toEqual([]);
    expect(attention.list()).toEqual([]);
  });
});

describe('snooze.* over the host', () => {
  let host: RunningHost | undefined;
  let dir = '';
  const clients: RpcClient[] = [];
  afterEach(async () => { for (const c of clients.splice(0)) c.close?.(); await host?.close(); host = undefined; if (dir) rmSync(dir, { recursive: true, force: true }); });
  const boot = async () => {
    host = await startHost({ dataDir: dir, port: 0, eagerResume: 0, insecureSecrets: true, log: () => undefined, drivers: { claude: (id) => new FakeDriver(id, { autoReply: true }) } });
    return host;
  };
  const connect = async (h: RunningHost): Promise<RpcClient> => { const c = createRpcClient(new WebSocket(h.url)); clients.push(c); await c.ready; return c; };

  it('persists across a restart; a time that passed while the app was closed wakes on the next start with the New reply mark; Until it replies wakes at the turn end', async () => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'idx-snooze-')));
    let h = await boot();
    let a = await connect(h);
    const heard: EventPayload<'snooze.changed'>[] = [];
    a.on('snooze.changed', (p) => heard.push(p));
    const project = await a.call('project.createSandbox', { name: 'Snooze' });
    const timed = await a.call('session.create', { projectId: project.id, kind: 'claude' });
    const reply = await a.call('session.create', { projectId: project.id, kind: 'claude' });
    const later = Date.now() + 5 * HOUR;
    await a.call('snooze.set', { sessionId: timed.id, wakeAt: later });
    await new Promise((r) => { setTimeout(r, 5); }); // the list stands by when each was snoozed; the same millisecond would fall back to the chat id
    const list = await a.call('snooze.set', { sessionId: reply.id, wakeAt: null });
    expect(list.map((x) => [x.sessionId, x.wakeAt])).toEqual([[timed.id, later], [reply.id, null]]);
    await waitFor(() => (heard.length >= 2 ? true : undefined));
    // wrong shapes and past times are refused
    await expect(a.call('snooze.set', { sessionId: timed.id, wakeAt: Date.now() - 1000 })).rejects.toMatchObject({ code: RpcErrorCode.InvalidParams });
    await expect(a.call('snooze.set', { sessionId: timed.id, wakeAt: 'soon' } as never)).rejects.toThrow();
    await expect(a.call('snooze.set', { sessionId: 'nope', wakeAt: later })).rejects.toMatchObject({ code: RpcErrorCode.NotFound });
    expect(await a.call('snooze.list', {})).toHaveLength(2);

    // Restart: both are still there.
    clients.splice(0).forEach((c) => c.close?.());
    await h.close();
    h = await boot();
    a = await connect(h);
    expect((await a.call('snooze.list', {})).map((x) => x.sessionId)).toEqual([timed.id, reply.id]);

    // Close it, let the time pass while closed (edit the file the way a long absence would), start again: it wakes at start.
    clients.splice(0).forEach((c) => c.close?.());
    await h.close();
    const raw = new Database(h.paths.db);
    raw.prepare('UPDATE chat_snoozes SET wake_at = ? WHERE session_id = ?').run(Date.now() - 1000, timed.id);
    raw.close();
    h = await boot();
    a = await connect(h);
    expect((await a.call('snooze.list', {})).map((x) => x.sessionId)).toEqual([reply.id]);
    expect(await a.call('attention.list', {})).toEqual([expect.objectContaining({ sessionId: timed.id, kind: 'done' })]);

    // Until it replies: the turn ends (the fake agent answers a question), the chat is back with the dot.
    await a.call('session.send', { id: reply.id, input: { text: 'ready?' } });
    const left = await pollList(a, (l) => l.length === 0);
    expect(left).toEqual([]);
    expect((await a.call('attention.list', {})).map((x) => x.sessionId).sort()).toEqual([timed.id, reply.id].sort());

    // Wake now on nothing is fine.
    expect(await a.call('snooze.wake', { sessionId: reply.id })).toEqual({ ok: true });
  });
});

async function pollList(c: RpcClient, ok: (l: Snooze[]) => boolean): Promise<Snooze[]> {
  const until = Date.now() + 4000;
  for (;;) {
    const l = await c.call('snooze.list', {});
    if (ok(l) || Date.now() > until) return l;
    await new Promise((r) => setTimeout(r, 25));
  }
}

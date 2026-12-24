import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DB_SAFETY } from '@idx/protocol/config-db-safety';
import { DISK_SPACE } from '@idx/protocol/config-disk-space';
import type { Session } from '@idx/protocol/schemas';
import { migrate, openDatabase } from '../src/db/database.js';
import { backupsDir } from '../src/db/recovery-files.js';
import { readMaintenanceNote } from '../src/db/retention.js';
import { BackupService } from '../src/db/safety.js';
import { DiskWatch, groupSizes, type DiskNotice } from '../src/health/disk-watch.js';
import { ResourceBudget } from '../src/proc/resource-budget.js';
import { FileArchive } from '../src/usage/file-archive.js';
import { WorktreeService, type Git } from '../src/worktree/worktree-service.js';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

const dirs: string[] = [];
const temp = (): string => { const d = mkdtempSync(join(tmpdir(), 'idx-disk-')); dirs.push(d); return d; };
let env: SessionEnv | undefined;
afterEach(async () => {
  if (env) { await env.sessions.stopAll(); env.cleanup(); env = undefined; }
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const full = (code: string) => Object.assign(new Error(`${code}: database or disk is full`), { code });

describe('ticket 1867: the low-disk check', () => {
  it('says nothing with room, then low, then very low, measuring the app folder once', async () => {
    let free = 50e9;
    const sent: DiskNotice[] = [];
    const measure = vi.fn(async () => groupSizes({ sandboxes: 50e9, 'usage-archive': 19e9, backups: 11e9, snapshots: 9e9, other: 1e9 }));
    const disk = new DiskWatch({ dataDir: '/x', now: () => 1, log: () => undefined, broadcast: (n) => sent.push(n), free: () => free, measure });
    await disk.check();
    expect(sent).toHaveLength(0);
    expect(disk.low()).toBe(false);
    free = 12e9;
    await disk.check();
    free = 2e9;
    await disk.check();
    expect(sent.map((n) => n.level)).toEqual(['low', 'very-low']);
    expect(sent[0]!.appBytes).toBe(90e9);
    expect(sent[0]!.parts.map((p) => p.label)).toEqual(['scratch folders', 'saved chat files', 'backups']);
    expect(measure).toHaveBeenCalledTimes(1);
    expect(disk.low()).toBe(true);
  });
});

describe('ticket 1867: a message that cannot be stored', () => {
  for (const code of ['SQLITE_FULL', 'ENOSPC']) {
    it(`${code}: the window still gets it, marked not saved, and the send says so`, async () => {
      env = makeSessionEnv({ autoReply: true });
      const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
      const inner = env.sessions as unknown as { store: { upsertMessage(m: unknown): unknown }; deps: { onWriteFailed?: () => void } };
      const failed = vi.fn();
      inner.deps.onWriteFailed = failed;
      inner.store.upsertMessage = () => { throw full(code); };
      env.events.length = 0;
      const sent = await env.sessions.send(s.id, { text: 'keep me' });
      expect(sent.saved).toBe(false);
      const shown = env.eventsOf('session.event').map((e) => e.event).flatMap((e) => (e.type === 'message' ? [e.message] : []));
      const mine = shown.find((m) => m.id === sent.messageId)!;
      expect(mine.parts).toContainEqual({ type: 'notice', kind: 'info', tone: 'warning', title: DISK_SPACE.copy.notSaved });
      await vi.waitFor(() => expect(env!.eventsOf('session.event').map((e) => e.event).some((e) => e.type === 'message' && e.message.role === 'assistant'
        && e.message.parts.some((p) => p.type === 'notice' && p.title === DISK_SPACE.copy.notSaved))).toBe(true));
      expect(failed).toHaveBeenCalled();
    });
  }
});

describe('ticket 1867: a failed daily backup', () => {
  it('is kept for Settings, asks for a disk check, and clears after a good one', async () => {
    const dir = temp();
    const db = openDatabase(join(dir, 'idx.db'));
    const failed = vi.fn();
    const svc = new BackupService({ db, dataDir: dir, now: () => 1_700_000_000_000, log: () => undefined, onWriteFailed: failed });
    // The quiet-file clone (IDX-1902) takes no space, so a full disk is only met on the page-by-page copy: force that path.
    const pragma = db.pragma.bind(db);
    const busy = vi.spyOn(db, 'pragma').mockImplementation((sql, opts) => (sql.startsWith('wal_checkpoint') ? [{ busy: 1 }] : pragma(sql, opts)));
    const spy = vi.spyOn(db, 'backup').mockRejectedValue(full('ENOSPC'));
    expect(await svc.dailyIfDue()).toBeNull();
    expect(svc.status().dailyFailed?.message).toContain('ENOSPC');
    expect(failed).toHaveBeenCalled();
    spy.mockRestore();
    busy.mockRestore();
    await svc.backupNow();
    expect(svc.status().dailyFailed).toBeNull();
    await svc.stop();
    db.close();
  });
});

describe('ticket 1867: maintenance', () => {
  const run = async (old: boolean) => {
    const dir = temp();
    const db = openDatabase(join(dir, 'idx.db'));
    const now = 1_900_000_000_000;
    if (old) {
      db.pragma('foreign_keys = OFF');
      const put = db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)');
      for (const id of ['a', 'b']) put.run(id, 's', 'assistant', JSON.stringify([{ type: 'tool_result', id, output: 'x'.repeat(DB_SAFETY.retention.minBytes + 1) }]), id === 'a' ? 1 : 2);
    }
    const svc = new BackupService({ db, dataDir: dir, now: () => now, log: () => undefined });
    await svc.maintainIfDue();
    const spare = join(backupsDir(dir), DB_SAFETY.retention.maintenanceFile);
    const first = readMaintenanceNote(dir);
    await svc.stop();
    db.close();
    return { spare, first };
  };
  it('nothing shortened: no compact copy', async () => {
    const r = await run(false);
    expect(existsSync(r.spare)).toBe(false);
    expect(r.first).toMatchObject({ compact: false, messages: 0 });
  });
  it('something shortened: the copy is written', async () => {
    const r = await run(true);
    expect(r.first).toMatchObject({ compact: true, messages: 1 });
    expect(existsSync(r.spare)).toBe(true);
  });
});

describe('ticket 1867: the chat-file archive', () => {
  it('copies nothing new while disk space is low, and says so', async () => {
    const dir = temp();
    const db = openDatabase(join(dir, 'idx.db'));
    const file = join(dir, 's.jsonl');
    writeFileSync(file, 'hello\n');
    let low = true;
    const ar = new FileArchive({
      db, dataDir: dir, now: () => 1, log: () => undefined, enabled: () => true, capBytes: () => 1e12, lowSpace: () => low,
      homes: () => { throw new Error('no real home'); }, sleep: async () => undefined, busy: () => false,
      list: async () => [{ cli: 'claude' as const, path: file, size: statSync(file).size, mtimeMs: 1 } as never],
    });
    expect((await ar.passNow()).files).toBe(0);
    expect(ar.capLine()).toBe(DISK_SPACE.copy.archivePaused);
    low = false;
    expect((await ar.passNow()).files).toBe(1);
    expect(ar.capLine()).toBeNull();
    db.close();
  });
});

describe('ticket 1867: an old empty index.lock in a chat copy', () => {
  const git = (cwd: string, args: string[]): string => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });
  const setup = async (busy: boolean) => {
    const project = temp();
    git(project, ['init', '-q', '-b', 'main']);
    for (const [k, v] of [['user.name', 'IDX'], ['user.email', 'idx@localhost'], ['commit.gpgsign', 'false']]) git(project, ['config', k!, v!]);
    git(project, ['commit', '-q', '--allow-empty', '-m', 'init']);
    const db = new Database(':memory:');
    migrate(db);
    const logs: string[] = [];
    const gitFn: Git = async (cwd, args) => git(cwd, [...args]);
    const chats: Array<Pick<Session, 'id' | 'projectId' | 'status'>> = [{ id: 'chat-1', projectId: 'p', status: 'idle' }];
    let now = Date.now();
    const svc: WorktreeService = new WorktreeService({
      db, now: () => now, log: (m) => logs.push(m), root: temp(), allows: () => true, git: gitFn, lastUsed: () => 1,
      projects: { get: () => ({ id: 'p', path: project }) }, chats: () => chats, cwd: () => project, note: () => undefined, gitBusy: async () => busy,
    });
    await svc.prepare({ id: 'chat-1', projectId: 'p', kind: 'claude' });
    const path = svc.pathFor('chat-1')!;
    const lock = join(resolve(path, git(path, ['rev-parse', '--git-dir']).trim()), 'index.lock');
    writeFileSync(lock, '');
    now += 100 * 24 * 60 * 60 * 1000;
    return { svc, path, lock, logs, age: () => { utimesSync(lock, new Date(0), new Date(0)); } };
  };
  it('a fresh lock stays and the skip is logged once across sweeps', async () => {
    const t = await setup(false);
    utimesSync(t.lock, new Date(), new Date());
    // the service clock is far ahead: make the lock as new as that clock
    const later = new Date(Date.now() + 100 * 24 * 60 * 60 * 1000);
    utimesSync(t.lock, later, later);
    expect(await t.svc.sweep()).toBe(0);
    expect(await t.svc.sweep()).toBe(0);
    expect(existsSync(t.lock)).toBe(true);
    expect(t.logs.filter((m) => m === 'copy sweep skipped one')).toHaveLength(1);
  });
  it('an old empty lock with no git process is cleared and the copy is removed', async () => {
    const t = await setup(false);
    t.age();
    expect(await t.svc.sweep()).toBe(1);
    expect(existsSync(t.path)).toBe(false);
  });
  it('an old lock stays while a git process works in the copy', async () => {
    const t = await setup(true);
    t.age();
    expect(await t.svc.sweep()).toBe(0);
    expect(existsSync(t.lock)).toBe(true);
  });
});

describe('ticket 1867: the chat budget log line', () => {
  it('is a normal line only when the limit or the pressure changes', async () => {
    const info: string[] = [];
    const debug: string[] = [];
    let available = 50e9;
    let pressure: 'normal' | 'critical' = 'normal';
    const budget = new ResourceBudget({
      log: Object.assign((m: string) => { info.push(m); }, { debug: (m: string) => { debug.push(m); } }),
      machine: async () => ({ totalBytes: 64e9, availableBytes: available, pressure, cpuCount: 8 }), chats: async () => [],
    });
    await budget.refresh();
    available = 56e9;
    await budget.refresh();
    expect(info).toHaveLength(1);
    expect(debug).toHaveLength(1);
    pressure = 'critical';
    await budget.refresh();
    expect(info).toHaveLength(2);
  });
});

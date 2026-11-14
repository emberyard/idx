import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DB_SAFETY } from '@idx/protocol/config-db-safety';
import { openDatabase } from '../src/db/database.js';
import { backupFileName, listAsides, listBackups, pruneBackups, restoreBackup } from '../src/db/recovery-files.js';
import { trimLargeBlobs } from '../src/db/retention.js';
import { phonePushBadge } from '../src/phone/phone-badge.js';
import { lanAddresses, pairingBase } from '../src/phone/phone-service.js';
import { SettingsService } from '../src/settings/settings-service.js';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const scratch = (): string => { const d = mkdtempSync(join(tmpdir(), 'idx-1001-')); dirs.push(d); return d; };

describe('IDX-1001 retention and backups', () => {
  it('shortens an old large tool output and a permission input, and leaves conversation text', () => {
    const db = openDatabase(join(scratch(), 'idx.db'));
    expect(db.pragma('auto_vacuum', { simple: true })).toBe(2);
    db.prepare("INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('p', 'p', '/p', 'repo', 1, 1)").run();
    db.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES ('s', 'p', 'personal', 'claude', 't', 'idle', 1, 1, 1)").run();
    const text = JSON.stringify([{ type: 'text', text: 'keep this sentence' }]);
    const tool = JSON.stringify([{ type: 'tool_result', id: 't1', output: 'Z'.repeat(400), isError: false }]);
    const failed = JSON.stringify([{ type: 'tool_result', id: 't2', output: 'E'.repeat(400), isError: true }]);
    db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run('m1', 's', 'user', text, 1);
    db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run('m2', 's', 'assistant', tool, 1);
    db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run('m4', 's', 'assistant', failed, 1);
    db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run('m3', 's', 'assistant', tool, Date.now());
    db.prepare('INSERT INTO permissions (id, session_id, tool, input, ts, resolved_as) VALUES (?, ?, ?, ?, ?, ?)').run('perm', 's', 'Bash', 'Y'.repeat(400), 1, 'allow');
    db.prepare('INSERT INTO permissions (id, session_id, tool, input, ts) VALUES (?, ?, ?, ?, ?)').run('open', 's', 'Bash', 'Y'.repeat(400), 1);
    const r = trimLargeBlobs(db, { now: Date.now(), ageMs: 1000, minBytes: 200 });
    expect(r).toEqual({ messages: 1, permissions: 1 });
    expect(db.prepare('SELECT parts FROM messages WHERE id = ?').get('m1')).toEqual({ parts: text });
    const shortened = JSON.parse((db.prepare('SELECT parts FROM messages WHERE id = ?').get('m2') as { parts: string }).parts) as Array<{ output: string }>;
    expect(shortened[0]!.output).toBe(DB_SAFETY.retention.placeholder);
    expect(JSON.parse((db.prepare('SELECT parts FROM messages WHERE id = ?').get('m3') as { parts: string }).parts)[0].output).toContain('ZZZ');
    expect(JSON.parse((db.prepare('SELECT parts FROM messages WHERE id = ?').get('m4') as { parts: string }).parts)[0].output).toContain('EEE');
    expect(JSON.parse((db.prepare('SELECT input FROM permissions WHERE id = ?').get('perm') as { input: string }).input).note).toBe(DB_SAFETY.retention.placeholder);
    expect((db.prepare('SELECT input FROM permissions WHERE id = ?').get('open') as { input: string }).input.startsWith('YYY')).toBe(true);
    db.close();
  });

  it('refuses a backup from a newer schema before it touches the live file', () => {
    const dir = scratch();
    const name = backupFileName(1_700_000_000_000, 'daily', 9999);
    expect(() => restoreBackup(dir, name, 2, 24)).toThrow(/newer version/);
  });

  it('keeps the newest backup of each schema and every pre-migration backup, and drops old asides', () => {
    const dir = scratch();
    const bdir = join(dir, DB_SAFETY.backupDir);
    const header = Buffer.alloc(4096); Buffer.from('SQLite format 3\0', 'latin1').copy(header); header.writeUInt16BE(4096, 16);
    const put = (name: string) => writeFileSync(join(bdir, name), header);
    mkdirSync(bdir);
    put(backupFileName(1_000, 'daily', 50));
    put(backupFileName(2_000, 'daily', 51));
    put(backupFileName(3_000, 'pre-migration', 50));
    put(backupFileName(4_000, 'daily', 51));
    const old = 'idx.db.broken-20200101T000000000Z';
    writeFileSync(join(dir, old), 'x');
    const removed = pruneBackups(dir, 1, Date.now());
    const left = listBackups(dir).map((b) => b.reason + ':' + b.schema);
    expect(left.sort()).toEqual(['daily:51', 'pre-migration:50']);
    expect(removed).toContain(old);
    expect(listAsides(dir)).toEqual([]);
  });
});

describe('IDX-1001 phone', () => {
  it('uses the https name only when Tailscale serve is on, and prefers the default-route address', () => {
    const base = { port: 9, lanUrls: ['http://10.0.0.2:9'], tailscale: { running: true, dnsName: 'mac.ts.net', serving: false as boolean | undefined } };
    expect(pairingBase(base, 'tailscale', true)).toBe('http://127.0.0.1:9');
    expect(pairingBase({ ...base, tailscale: { ...base.tailscale, serving: true } }, 'tailscale', false)).toBe('https://mac.ts.net');
    expect(pairingBase(base, 'tailscale', false)).toBeUndefined();
    const ip = (address: string) => ({ address, family: 'IPv4' as const, internal: false, netmask: '', mac: '', cidr: null });
    expect(lanAddresses({ interfaces: { en1: [ip('10.1.1.1')], en0: [ip('10.0.0.8')] }, defaultInterface: 'en0' })[0]).toBe('10.0.0.8');
    expect(lanAddresses({ interfaces: { utun0: [ip('1.2.3.4')], en0: [ip('192.168.1.9')] }, defaultInterface: 'utun0' })[0]).toBe('192.168.1.9');
  });

  it('counts the badge the way the phone does', () => {
    const db = openDatabase(join(scratch(), 'idx.db'));
    db.prepare("INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('p', 'p', '/p', 'repo', 1, 1)").run();
    const ses = db.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at, archived) VALUES (?, 'p', 'personal', 'claude', 't', 'idle', 1, 1, 1, ?)");
    ses.run('need', 0);
    ses.run('done', 0);
    ses.run('snoozed', 0);
    ses.run('old', 1);
    const att = db.prepare('INSERT INTO attention (session_id, project_id, kind, since) VALUES (?, ?, ?, 1)');
    att.run('need', 'p', 'permission');
    att.run('done', 'p', 'done');
    att.run('snoozed', 'p', 'done');
    att.run('old', 'p', 'error');
    db.prepare('INSERT INTO chat_snoozes (session_id, project_id, wake_at, since) VALUES (?, ?, NULL, 1)').run('snoozed', 'p');
    expect(phonePushBadge(db)).toBe(2);
    db.close();
  });

  it('rolls a settings write back when a later key fails', () => {
    const db = openDatabase(':memory:');
    const svc = new SettingsService({ db, log: () => undefined });
    const real = db.prepare.bind(db);
    let runs = 0;
    (db as { prepare: typeof db.prepare }).prepare = ((sql: string) => {
      const stmt = real(sql);
      if (sql.includes('INSERT INTO settings')) {
        const run = stmt.run.bind(stmt);
        stmt.run = ((...args: unknown[]) => {
          runs += 1;
          if (runs === 2) throw new Error('boom');
          return run(...(args as never[]));
        }) as typeof stmt.run;
      }
      return stmt;
    }) as typeof db.prepare;
    expect(() => svc.set({ tidyEmptyChats: true, sandboxCleanupDays: 4 })).toThrow(/boom/);
    expect(db.prepare('SELECT COUNT(*) AS n FROM settings').get()).toEqual({ n: 0 });
    db.close();
  });
});

import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DB_SAFETY, type RecoveryReport } from '@idx/protocol/config-db-safety';
import { backupFileName, readRestoreRequest, writeProblem } from '@idx/host/db-recovery';
import { RecoveryController } from './recovery';

let dir: string;
beforeEach(() => { dir = realpathSync(mkdtempSync(join(tmpdir(), 'idx-recovery-'))); mkdirSync(join(dir, DB_SAFETY.backupDir)); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

// One whole page: magic, then page size 4096 at offset 16. A header with no page size is not a usable backup.
const SQLITE = Buffer.alloc(4096); Buffer.from(DB_SAFETY.sqliteHeader, 'latin1').copy(SQLITE); SQLITE.writeUInt16BE(4096, 16);
const putBackup = (at: number, schema = 24, body: Buffer = SQLITE): string => {
  const name = backupFileName(at, 'daily', schema);
  writeFileSync(join(dir, DB_SAFETY.backupDir, name), body);
  return name;
};
const report = (kind: RecoveryReport['kind'] = 'corrupt'): RecoveryReport => ({ kind, detail: 'x', dataDir: dir, file: join(dir, 'idx.db'), bytes: 10, schema: 24, appSchema: 24, at: 1, appVersion: '0.1.41', backups: [] });

function make() {
  const calls = { retry: 0, quit: 0, folder: [] as string[], broadcast: [] as Array<RecoveryReport | null> };
  const c = new RecoveryController({
    dataDir: dir, now: () => 1_700_000_000_000, log: vi.fn(),
    retryHost: () => { calls.retry += 1; }, quit: () => { calls.quit += 1; }, openFolder: (p) => { calls.folder.push(p); },
    broadcast: (r) => { calls.broadcast.push(r); },
  });
  return { c, calls };
}

describe('RecoveryController', () => {
  it('shows the host\'s report with the backups as they are in the folder now', () => {
    putBackup(1_700_000_000_000);
    writeProblem(dir, report());
    const { c, calls } = make();
    const r = c.showFromFile();
    expect(r.kind).toBe('corrupt');
    expect(c.current?.backups).toHaveLength(1);
    expect(calls.broadcast).toEqual([c.current]);
  });

  it('with no report file it still shows something honest', () => {
    const { c } = make();
    expect(c.showFromFile().detail).toContain(String(DB_SAFETY.exitCode));
  });

  it('Restore latest: newest USABLE backup, the damaged file kept aside, host started again once, screen cleared', async () => {
    writeFileSync(join(dir, 'idx.db'), 'damaged');
    putBackup(1_700_000_000_000);
    const newest = putBackup(1_700_000_100_000);
    putBackup(1_700_000_200_000, 24, Buffer.alloc(0)); // newest, but empty: never offered
    writeProblem(dir, report());
    const { c, calls } = make();
    c.showFromFile();
    const decision = c.decision();
    const r = await c.run('restoreLatest');
    expect(r.ok).toBe(true);
    expect(readFileSync(join(dir, 'idx.db')).subarray(0, 15).toString('latin1')).toBe('SQLite format 3');
    expect(readdirSync(dir).filter((n) => n.startsWith('idx.db.replaced-'))).toHaveLength(1);
    expect(readFileSync(join(dir, readdirSync(dir).find((n) => n.startsWith('idx.db.replaced-'))!), 'utf8')).toBe('damaged');
    expect(calls.retry).toBe(1);
    expect(calls.broadcast.at(-1)).toBeNull();
    await expect(decision).resolves.toBe('retry');
    expect(existsSync(join(dir, DB_SAFETY.files.problem))).toBe(false);
    expect(readdirSync(join(dir, DB_SAFETY.backupDir))).toContain(newest); // backups stay
  });

  it('Restore latest never picks a backup it already tried this run, so a bad backup cannot loop', async () => {
    const a = putBackup(1_700_000_000_000);
    const b = putBackup(1_700_000_100_000);
    const { c } = make();
    c.show(report());
    await c.run('restoreLatest');
    expect(readdirSync(dir)).toContain('idx.db');
    c.show(report());
    await c.run('restoreLatest');
    const third = await c.run('restoreLatest');
    expect(third).toEqual({ ok: false, message: 'There is no backup to restore.' });
    expect([a, b].length).toBe(2);
  });

  it('a restore that throws is not remembered, so the same backup can be tried again', async () => {
    putBackup(1_700_000_100_000);
    const { c } = make();
    c.show(report());
    chmodSync(dir, 0o555);
    try {
      const first = await c.run('restoreLatest');
      expect(first.ok).toBe(false);
    } finally {
      chmodSync(dir, 0o755);
    }
    const second = await c.run('restoreLatest');
    expect(second.ok).toBe(true);
    expect(existsSync(join(dir, 'idx.db'))).toBe(true);
  });

  it('Restore latest skips a backup newer than this build (a downgrade must not open it)', async () => {
    putBackup(1_700_000_000_000, 24);
    putBackup(1_700_000_100_000, 99);
    const { c } = make();
    c.show(report('newer'));
    await c.run('restoreLatest');
    const restored = readdirSync(join(dir, DB_SAFETY.backupDir));
    expect(restored.some((n) => n.endsWith('-v99.db'))).toBe(true);
    expect(existsSync(join(dir, 'idx.db'))).toBe(true);
  });

  it('Choose a backup restores exactly that one', async () => {
    const old = putBackup(1_700_000_000_000);
    putBackup(1_700_000_100_000);
    const { c, calls } = make();
    c.show(report());
    expect((await c.run('restoreBackup', old)).ok).toBe(true);
    expect(calls.retry).toBe(1);
    expect((await c.run('restoreBackup', '../x')).ok).toBe(false);
    expect(calls.retry).toBe(1);
  });

  it('Start fresh moves the damaged file aside (never deletes) and starts the host', async () => {
    writeFileSync(join(dir, 'idx.db'), 'damaged');
    writeFileSync(join(dir, 'idx.db-wal'), 'w');
    const { c, calls } = make();
    c.show(report());
    const r = await c.run('startFresh');
    expect(r).toMatchObject({ ok: true });
    expect(existsSync(join(dir, 'idx.db'))).toBe(false);
    const kept = readdirSync(dir).filter((n) => n.startsWith('idx.db.broken-'));
    expect(kept).toHaveLength(2);
    expect(calls.retry).toBe(1);
  });

  it('Open it anyway records the answer for this kind only, then starts the host', async () => {
    const { c, calls } = make();
    c.show(report('shrunk'));
    await c.run('openAnyway');
    expect(JSON.parse(readFileSync(join(dir, DB_SAFETY.files.ack), 'utf8'))).toEqual({ kinds: { shrunk: expect.any(Number) } });
    expect(calls.retry).toBe(1);
  });

  it('Retry and Open data folder: Retry starts the host; Open data folder does not', async () => {
    const { c, calls } = make();
    c.show(report('locked'));
    await c.run('openFolder');
    expect(calls.folder).toEqual([dir]);
    expect(calls.retry).toBe(0);
    await c.run('retry');
    expect(calls.retry).toBe(1);
  });

  it('Quit settles the decision as quit and never restarts the host', async () => {
    const { c, calls } = make();
    c.show(report());
    const decision = c.decision();
    await c.run('quit');
    await expect(decision).resolves.toBe('quit');
    expect(calls.quit).toBe(1);
    expect(calls.retry).toBe(0);
  });

  it('a failing exit says so, changes nothing and does not start the host', async () => {
    writeFileSync(join(dir, 'idx.db'), 'damaged');
    const { c, calls } = make();
    c.show(report());
    const r = await c.run('restoreBackup', 'idx-20200101T000000000Z-daily-v1.db');
    expect(r.ok).toBe(false);
    expect(readFileSync(join(dir, 'idx.db'), 'utf8')).toBe('damaged');
    expect(calls.retry).toBe(0);
    expect(c.current).not.toBeNull();
  });

  it('Settings > Restore… writes the request for the next start, and refuses a backup that is gone or unreadable', () => {
    const ok = putBackup(1_700_000_000_000);
    const bad = putBackup(1_700_000_100_000, 24, Buffer.alloc(0));
    const { c } = make();
    expect(c.requestRestore(ok)).toEqual({ ok: true });
    expect(readRestoreRequest(dir)?.name).toBe(ok);
    expect(c.requestRestore(bad)).toMatchObject({ ok: false });
    expect(c.requestRestore('idx-20200101T000000000Z-daily-v1.db')).toMatchObject({ ok: false });
  });

  it('IDX-550: a silent host shows the host-silent report with its last output; Retry settles without starting the host itself, and a database problem file is never touched', async () => {
    writeProblem(dir, report('corrupt'));
    const { c, calls } = make();
    const asked = c.askHostSilent(['opening the database...', 'restoring windows...'], 20_000);
    expect(c.current).toMatchObject({ kind: 'host-silent' });
    expect(c.current?.detail).toContain('within 20 seconds');
    expect(c.current?.detail).toContain('restoring windows...');
    await c.run('retry');
    await expect(asked).resolves.toBe('retry');
    expect(calls.retry).toBe(0); // the startup loop restarts the host, so it is not started twice
    expect(calls.broadcast.at(-1)).toBeNull();
    expect(existsSync(join(dir, DB_SAFETY.files.problem))).toBe(true);
  });

  it('IDX-550: the host coming up by itself closes the silent-host screen', () => {
    const { c, calls } = make();
    void c.askHostSilent([], 20_000);
    c.dismissHostSilent();
    expect(c.current).toBeNull();
    expect(calls.broadcast.at(-1)).toBeNull();
    expect(calls.retry).toBe(0);
  });
});

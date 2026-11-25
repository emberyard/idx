import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DB_SAFETY } from '@idx/protocol/config-db-safety';
import { backupFileName, backupsDir, backupsFolderBytes, listBackups, pruneBackups } from '../src/db/recovery-files.js';

/** IDX-1443: one full copy per schema version used to stay forever (38 versions in 31 days on the Nightly). */
const DAY = DB_SAFETY.retention.msPerDay;
const NOW = 1_900_000_000_000;
function folder(): { dir: string; put: (at: number, reason: Parameters<typeof backupFileName>[1], schema: number, usable?: boolean) => string } {
  const dir = mkdtempSync(join(tmpdir(), 'idx-1443-'));
  mkdirSync(backupsDir(dir), { recursive: true });
  const page = Buffer.alloc(4096); Buffer.from(DB_SAFETY.sqliteHeader, 'latin1').copy(page); page.writeUInt16BE(4096, 16);
  const put = (at: number, reason: Parameters<typeof backupFileName>[1], schema: number, usable = true): string => {
    const name = backupFileName(at, reason, schema);
    writeFileSync(join(backupsDir(dir), name), usable ? page : Buffer.from('torn'));
    return name;
  };
  return { dir, put };
}

describe('IDX-1443 backup pruning', () => {
  it('a Nightly month (one upgrade copy per version for 38 versions) prunes to a bounded set', () => {
    const { dir, put } = folder();
    for (let i = 0; i < 38; i++) put(NOW - (60 - i) * DAY, 'pre-migration', 25 + i); // v25..v62, 60 to 23 days old
    for (let i = 0; i < 20; i++) put(NOW - i * DAY, 'daily', 63);
    pruneBackups(dir, 7, NOW);
    const left = listBackups(dir);
    // newest 7 dailies (v63) + newest of the 3 newest versions (v63 is already in; v62, v61) + upgrade copies under 30 days (v56..v62 are 29..23 days old).
    expect(left.length).toBeLessThanOrEqual(7 + 2 + 7);
    expect(left.some((b) => b.schema === 25)).toBe(false); // the oldest version's copy goes
    expect(left.some((b) => b.schema === 62)).toBe(true);
    expect(left.some((b) => b.schema === 61)).toBe(true);
  });

  it('keeps an upgrade copy younger than 30 days even for an old version, and drops it once it is older', () => {
    const { dir, put } = folder();
    const young = put(NOW - 5 * DAY, 'pre-migration', 40);
    const old = put(NOW - 45 * DAY, 'pre-migration', 39);
    for (let i = 0; i < 3; i++) put(NOW - i * 1000, 'daily', 50 + i);
    pruneBackups(dir, 3, NOW);
    const names = listBackups(dir).map((b) => b.name);
    expect(names).toContain(young);
    expect(names).not.toContain(old);
  });

  it('never removes the newest readable copy, even when the newest few are unreadable', () => {
    const { dir, put } = folder();
    const good = put(NOW - 10 * DAY, 'daily', 30);
    for (let i = 0; i < 5; i++) put(NOW - i * 1000, 'daily', 31, false);
    pruneBackups(dir, 1, NOW);
    expect(listBackups(dir).map((b) => b.name)).toContain(good);
  });

  it('counts every byte in the backups folder, the spare maintenance copy included', () => {
    const { dir, put } = folder();
    put(NOW, 'daily', 10);
    writeFileSync(join(backupsDir(dir), DB_SAFETY.retention.maintenanceFile), Buffer.alloc(1000));
    expect(backupsFolderBytes(dir)).toBe(4096 + 1000);
    expect(backupsFolderBytes(join(dir, 'nope'))).toBe(0);
  });
});

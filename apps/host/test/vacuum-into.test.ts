import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DB_SAFETY } from '@idx/protocol/config-db-safety';
import { openDatabase } from '../src/db/database.js';
import { backupsDir } from '../src/db/recovery-files.js';
import { vacuumInto } from '../src/db/retention.js';

describe('vacuumInto', () => {
  const dirs: string[] = [];
  afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

  it('keeps the previous spare when publishing the new copy throws', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-vac-'));
    dirs.push(dir);
    const db = openDatabase(join(dir, 'idx.db'));
    try {
      const dest = join(backupsDir(dir), DB_SAFETY.retention.maintenanceFile);
      mkdirSync(backupsDir(dir), { recursive: true });
      writeFileSync(dest, 'PREVIOUS-GOOD-SPARE');
      expect(await vacuumInto(db, dir, () => { throw new Error('disk full'); })).toBeNull();
      expect(readFileSync(dest, 'utf8')).toBe('PREVIOUS-GOOD-SPARE');
      expect(existsSync(`${dest}.partial`)).toBe(false);
      expect(existsSync(`${dest}.partial-wal`)).toBe(false);
      expect(existsSync(`${dest}.partial-shm`)).toBe(false);
    } finally {
      db.close();
    }
  });
});

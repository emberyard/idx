import { chmodSync, closeSync, existsSync, openSync } from 'node:fs';
import Database from 'better-sqlite3';
import { DATA_PERMISSIONS } from '@idx/protocol/config';
import { migrations } from './migrations.js';

export type Db = Database.Database;
export { migrations };

export function migrate(db: Db): number {
  const current = db.pragma('user_version', { simple: true }) as number;
  if (current > migrations.length) {
    throw new Error(`Database schema v${current} is newer than this build (v${migrations.length})`);
  }
  if (current === migrations.length) return current;
  // Table rebuilds (v4) must run with foreign keys off, or DROP TABLE cascades into child rows. The pragma is a
  // no-op inside a transaction, so it is switched per run; every migration then proves the keys still hold.
  const fk = db.pragma('foreign_keys', { simple: true }) as number;
  db.pragma('foreign_keys = OFF');
  try {
    for (let v = current; v < migrations.length; v++) {
      const sql = migrations[v]!;
      db.transaction(() => {
        db.exec(sql);
        const broken = db.pragma('foreign_key_check') as unknown[];
        if (broken.length > 0) throw new Error(`Migration v${v + 1} broke ${broken.length} foreign key(s)`);
        db.pragma(`user_version = ${v + 1}`);
      })();
    }
  } finally {
    if (fk === 1) db.pragma('foreign_keys = ON');
  }
  return migrations.length;
}

/** SQLite gives `-wal` / `-shm` the database file's mode, so the file is created 0600 before SQLite opens it. */
const SIDE_FILES = ['', '-wal', '-shm', '-journal'] as const;

/** Owner-only database files; also tightens a file an older build left 0644. A missing side file is skipped. */
export function restrictDatabaseFiles(file: string): void {
  for (const suffix of SIDE_FILES) {
    const f = `${file}${suffix}`;
    if (existsSync(f)) chmodSync(f, DATA_PERMISSIONS.fileMode);
  }
}

export function openDatabase(file: string): Db {
  if (file !== ':memory:' && !existsSync(file)) closeSync(openSync(file, 'a', DATA_PERMISSIONS.fileMode));
  if (file !== ':memory:') restrictDatabaseFiles(file);
  const db = new Database(file);
  try {
    // Incremental auto_vacuum only takes effect before the first page is used. An existing chats file is left as it is
    // (changing it needs a full rewrite of the live file). New files reclaim free pages after a trim.
    if ((db.pragma('user_version', { simple: true }) as number) === 0 && (db.pragma('page_count', { simple: true }) as number) === 0) {
      db.pragma('auto_vacuum = INCREMENTAL');
    }
    db.pragma('journal_mode = WAL');
    if (file !== ':memory:') restrictDatabaseFiles(file);
    // Freed pages are zeroed, so a replaced or migrated secret leaves no plaintext behind in the file (IDX-34).
    db.pragma('secure_delete = ON');
    db.pragma('foreign_keys = ON');
    db.pragma('busy_timeout = 5000');
    migrate(db);
    return db;
  } catch (err) {
    // A newer schema (or a pragma that throws) must not leave the native handle open for the life of the process.
    try { db.close(); } catch { /* already closed */ }
    throw err;
  }
}

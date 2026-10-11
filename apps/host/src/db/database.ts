import Database from 'better-sqlite3';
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

export function openDatabase(file: string): Db {
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  // Freed pages are zeroed, so a replaced or migrated secret leaves no plaintext behind in the file (IDX-34).
  db.pragma('secure_delete = ON');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  migrate(db);
  return db;
}

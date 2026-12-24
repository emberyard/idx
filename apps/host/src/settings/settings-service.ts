import { PHONE_ACCESS, SANDBOX_CLEANUP_DEFAULT_DAYS } from '@idx/protocol/config';
import { HostSettings } from '@idx/protocol/schemas';
import type { HostDeps } from '../context.js';
import type { Db } from '../db/database.js';

const DEFAULTS: HostSettings = { sandboxCleanupDays: SANDBOX_CLEANUP_DEFAULT_DAYS, claudePath: '', phoneAccessDefault: PHONE_ACCESS.defaultChoice, tidyEmptyChats: true, agentProgressSummaries: true };
type Key = keyof HostSettings;

const KEYS = Object.keys(HostSettings.shape) as Key[];

/**
 * IDX-1900: counts the writes to the settings table, whoever makes them. About fifteen places write rows of their own straight to that table, so
 * a "clear the cache" call in each would be one forgotten line away from a stale safety setting. Instead the database itself says so: a trigger
 * on this connection (TEMP: nothing is stored in the file) runs on every insert, update and delete.
 */
const writes = new WeakMap<Db, { n: number }>();
function writesOf(db: Db): { n: number } {
  let w = writes.get(db);
  if (!w) {
    const mine = { n: 0 };
    db.function('idx_settings_written', { deterministic: false }, () => { mine.n += 1; return null; });
    for (const op of ['INSERT', 'UPDATE', 'DELETE']) db.exec(`CREATE TEMP TRIGGER idx_settings_${op.toLowerCase()} AFTER ${op} ON main.settings BEGIN SELECT idx_settings_written(); END`);
    writes.set(db, mine);
    w = mine;
  }
  return w;
}

/** Host-applied settings, one JSON value per key in the `settings` table; unknown or invalid rows fall back to defaults. */
export class SettingsService {
  constructor(private readonly deps: Pick<HostDeps, 'db' | 'log'>) {}

  /** The settings as last read, with the write count and SQLite's own data version (another connection's writes) of that moment. */
  private kept: { value: HostSettings; writes: number; version: number } | null = null;

  /** Asked many times a second. The table is read again only after a write to it; the caller gets a copy of its own. */
  get(): HostSettings {
    const { db } = this.deps;
    const w = writesOf(db);
    const version = db.pragma('data_version', { simple: true }) as number;
    if (this.kept && this.kept.writes === w.n && this.kept.version === version) return copyOf(this.kept.value);
    const value = this.read();
    // Inside a transaction the rows may still be rolled back: never kept.
    this.kept = db.inTransaction ? null : { value, writes: w.n, version };
    return copyOf(value);
  }

  /** Only the known settings: the table also holds a row per chat and other records that are not settings. */
  private read(): HostSettings {
    const rows = this.deps.db.prepare(`SELECT key, value FROM settings WHERE key IN (${KEYS.map(() => '?').join(',')})`).all(...KEYS) as Array<{ key: string; value: string }>;
    const stored: Record<string, unknown> = {};
    for (const r of rows) {
      try {
        stored[r.key] = JSON.parse(r.value) as unknown;
      } catch {
        this.deps.log(`ignoring unreadable setting ${r.key}`);
      }
    }
    const out: HostSettings = { ...DEFAULTS };
    // Every schema key, not just those with a default: optional ones (geminiPath, IDX-38) must read back too.
    for (const key of KEYS) {
      const parsed = HostSettings.shape[key].safeParse(stored[key]);
      if (parsed.success && parsed.data !== undefined) (out as Record<Key, unknown>)[key] = parsed.data;
    }
    return out;
  }

  /** IDX-192: true the first time it is asked for `name`, false ever after (a one-time migration marker in the settings table). */
  firstTime(name: string): boolean {
    const key = `once:${name}`;
    const inserted = this.deps.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING').run(key, 'true');
    return inserted.changes === 1;
  }

  /** IDX-932: back to the default: the stored rows go, so `get` falls back to DEFAULTS or "absent". */
  reset(keys: readonly Key[]): HostSettings {
    const del = this.deps.db.prepare('DELETE FROM settings WHERE key = ?');
    this.deps.db.transaction(() => {
      for (const key of keys) if (Object.hasOwn(HostSettings.shape, key)) del.run(key);
    })();
    return this.get();
  }

  set(patch: { [K in Key]?: HostSettings[K] | undefined }): HostSettings {
    const defined = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) as Partial<HostSettings>;
    const upsert = this.deps.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
    return this.deps.db.transaction(() => {
      const next = HostSettings.parse({ ...this.get(), ...defined });
      for (const key of Object.keys(defined) as Key[]) upsert.run(key, JSON.stringify(next[key]));
      return next;
    })();
  }
}

/** A copy whose lists and objects are the caller's own, so nothing a caller does to its answer reaches the next one. */
function copyOf(s: HostSettings): HostSettings {
  const out = { ...s } as Record<string, unknown>;
  for (const k in out) if (typeof out[k] === 'object' && out[k] !== null) out[k] = structuredClone(out[k]);
  return out as HostSettings;
}

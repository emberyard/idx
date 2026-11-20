import { PHONE_ACCESS, SANDBOX_CLEANUP_DEFAULT_DAYS, UNITS } from '@idx/protocol/config';
import { AWAY_ANSWER } from '@idx/protocol/config-away';
import { HostSettings } from '@idx/protocol/schemas';
import type { HostDeps } from '../context.js';

const DEFAULTS: HostSettings = { sandboxCleanupDays: SANDBOX_CLEANUP_DEFAULT_DAYS, claudePath: '', phoneAccessDefault: PHONE_ACCESS.defaultChoice, tidyEmptyChats: false, agentProgressSummaries: true };
type Key = keyof HostSettings;

/** Host-applied settings, one JSON value per key in the `settings` table; unknown or invalid rows fall back to defaults. */
export class SettingsService {
  constructor(private readonly deps: Pick<HostDeps, 'db' | 'log'>) {}

  get(): HostSettings {
    const rows = this.deps.db.prepare('SELECT key, value FROM settings').all() as Array<{ key: string; value: string }>;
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
    for (const key of Object.keys(HostSettings.shape) as Key[]) {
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

  /**
   * One time: the old seconds timer ("allow a safe request after N s") becomes the one wait the Trust row shows, in whole minutes
   * (never below `unansweredFloor`), and the seconds timer is cleared, so what Settings shows is what runs. A wait the person already
   * chose in minutes wins. Returns true when it changed anything.
   */
  migrateUnansweredWait(): boolean {
    if (!this.firstTime('unanswered-wait')) return false;
    const s = this.get();
    const sec = s.approvalTimeoutSec ?? 0;
    if (sec <= 0) return false;
    const away = s.approvalAwayMinutes ?? AWAY_ANSWER.offMinutes;
    const minutes = away > AWAY_ANSWER.offMinutes ? away : Math.max(AWAY_ANSWER.unansweredFloor, Math.round(sec / UNITS.secondsPerMinute));
    this.set({ approvalAwayMinutes: minutes, approvalTimeoutSec: 0 });
    return true;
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

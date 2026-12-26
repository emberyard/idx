import { applyChange, cleanPicks, unionPicks, type ModelPicks, type PickChange } from '@idx/protocol/model-picks';
import type { Db } from '../db/database.js';

/** Its own row in the settings table: not a host setting, so neither `settings.*` nor a tool reaches it. */
const KEY = 'modelPicks';

/** IDX-2057: the person's starred models and uncensored marks. Every change is one read and one write, so two devices cannot undo each other. */
export class ModelPicksService {
  constructor(private readonly deps: { db: Db; log: (m: string) => void; changed: (picks: ModelPicks) => void }) {}

  get(): ModelPicks {
    const row = this.deps.db.prepare('SELECT value FROM settings WHERE key = ?').get(KEY) as { value: string } | undefined;
    if (!row) return { starred: {}, marks: {}, imported: false };
    try {
      const raw = JSON.parse(row.value) as { starred?: unknown; marks?: unknown; imported?: unknown };
      return { ...cleanPicks(raw), imported: raw.imported === true };
    } catch {
      // Never write over something that cannot be read: it is kept beside, once, and the list starts again.
      this.deps.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING').run(`${KEY}.unreadable`, row.value);
      this.deps.log('favourite models could not be read; the stored text is kept');
      return { starred: {}, marks: {}, imported: false };
    }
  }

  change(c: PickChange): ModelPicks {
    return this.write((cur) => applyChange(cur, c));
  }

  /** A union: what the host already holds stays, what the window kept is added. */
  import(more: { starred: Record<string, string[]>; marks: Record<string, boolean> }): ModelPicks {
    return this.write((cur) => ({ ...unionPicks(cur, cleanPicks(more)), imported: true }));
  }

  private write(next: (cur: ModelPicks) => ModelPicks): ModelPicks {
    const { db } = this.deps;
    const { value, changed } = db.transaction(() => {
      const cur = this.get();
      const value = next(cur);
      const changed = JSON.stringify(value) !== JSON.stringify(cur);
      if (changed) db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(KEY, JSON.stringify(value));
      return { value, changed };
    })();
    if (changed) this.deps.changed(value);
    return value;
  }
}

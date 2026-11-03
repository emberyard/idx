import { LAST_USED } from '@idx/protocol/config';
import type { ChatOptions, PermissionMode } from '@idx/protocol/schemas';
import type { Db } from '../db/database.js';

/** IDX-827: what a CLI was last used with. Every field is optional: nothing is invented for a CLI that was never used. */
export interface LastUsed {
  model?: string | undefined;
  mode?: PermissionMode | undefined;
  effort?: NonNullable<ChatOptions['effort']> | undefined;
}

const rowKey = (kind: string): string => `${LAST_USED.rowPrefix}${kind}`;

/** One JSON row per CLI in the `settings` table, so the memory survives a restart and is shared by every window and the phone. */
export class LastUsedStore {
  constructor(private readonly db: Pick<Db, 'prepare'>) {}

  get(kind: string): LastUsed {
    try {
      const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(rowKey(kind)) as { value: string } | undefined;
      if (!row) return {};
      const raw = JSON.parse(row.value) as Record<string, unknown>;
      return {
        ...(typeof raw.model === 'string' && raw.model !== '' ? { model: raw.model } : {}),
        ...(typeof raw.mode === 'string' && raw.mode !== '' ? { mode: raw.mode as PermissionMode } : {}),
        ...(typeof raw.effort === 'string' && raw.effort !== '' ? { effort: raw.effort as NonNullable<ChatOptions['effort']> } : {}),
      };
    } catch {
      return {};
    }
  }

  /** Merges the given fields; `null` forgets one (effort back to the CLI's default). */
  put(kind: string, patch: { model?: string | null | undefined; mode?: PermissionMode | null | undefined; effort?: LastUsed['effort'] | null }): void {
    const next: Record<string, unknown> = { ...this.get(kind) };
    for (const [k, v] of Object.entries(patch)) { if (v === null) delete next[k]; else if (v !== undefined) next[k] = v; }
    this.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(rowKey(kind), JSON.stringify(next));
  }
}

/**
 * The remembered model, or undefined (the CLI's own default) when it is not on the CLI's current list. An empty list means "not known":
 * the pick is kept, since the CLI itself will refuse a model it does not have. The CLI's own default aliases are always kept.
 */
export function modelIfListed(model: string | undefined, listed: readonly string[], aliases: readonly string[]): string | undefined {
  if (model === undefined) return undefined;
  if (aliases.includes(model) || listed.length === 0) return model;
  return listed.includes(model) ? model : undefined;
}

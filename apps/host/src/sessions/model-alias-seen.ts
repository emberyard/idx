/** ticket 1860: keeps, per account and alias, the exact model that last answered (a settings row; no schema migration). */
import { aliasKey, noteAnswer, type ModelSeen } from '@idx/protocol/model-alias';
import type { HostSettings } from '@idx/protocol/schemas';
import type { HostDeps } from '../context.js';

interface Store { get(): HostSettings; set?(patch: Pick<HostSettings, 'modelSeen'>): unknown }
interface Turn { profileId: string; requested: string | undefined; model: string; messageId: string; now: number }

/** How far back the first read looks. */
const SEED_ROWS = 200;

function add(seen: ModelSeen, t: Turn): string | undefined {
  const alias = aliasKey(t.requested);
  if (alias === null) return undefined;
  const next = noteAnswer(seen[t.profileId]?.[alias], alias, t.model, t.now, t.messageId);
  if (!next) return undefined;
  seen[t.profileId] = { ...seen[t.profileId], [alias]: next };
  return next.change?.messageId === t.messageId ? next.change.was : undefined;
}

/** Once: the newest stored turns fill the record. History is never announced as news. */
export function seedModelAliases(db: HostDeps['db'], settings: Store, log: HostDeps['log']): void {
  try {
    if (!settings.set || settings.get().modelSeen !== undefined) return;
    const rows = db.prepare(`SELECT m.id AS id, m.parts AS parts, m.ts AS ts, s.profile_id AS profileId FROM messages m JOIN sessions s ON s.id = m.session_id
      WHERE s.kind = 'claude' AND instr(m.parts, '"requestedModel"') > 0 ORDER BY m.rowid DESC LIMIT ${SEED_ROWS}`).all() as Array<{ id: string; parts: string; ts: number; profileId: string }>;
    const seen: ModelSeen = {};
    for (const row of rows.reverse()) {
      for (const p of JSON.parse(row.parts) as Array<{ type?: string; model?: string; requestedModel?: string; profileId?: string }>) {
        if (p.type === 'usage' && p.model) add(seen, { profileId: p.profileId ?? row.profileId, requested: p.requestedModel, model: p.model, messageId: row.id, now: row.ts });
      }
    }
    for (const byAlias of Object.values(seen)) for (const record of Object.values(byAlias)) delete record.change;
    settings.set({ modelSeen: seen });
  } catch (err) {
    log('reading past model names failed', err);
  }
}

/** One finished turn. Returns the id the alias answered as before, only on the turn where it moved to a newer model. */
export function noteModelAlias(db: HostDeps['db'], settings: Store, t: Turn & { log?: HostDeps['log'] }): string | undefined {
  try {
    if (!settings.set) return undefined;
    seedModelAliases(db, settings, t.log ?? (() => undefined));
    const seen: ModelSeen = settings.get().modelSeen ?? {};
    const was = add(seen, t);
    settings.set({ modelSeen: seen });
    return was;
  } catch {
    return undefined; // a name is never worth losing a reply over
  }
}

import { finishedLab, LAB_STATES, LABS, ROLLBACK, type LabFeature, type LabState } from '@idx/protocol/config';
import { labAllows } from '@idx/protocol/labs';
import type { LabRow, LabsSetParams, LabsSnapshot, RollbackLosses } from '@idx/protocol/schemas';
import type { Db } from '../db/database.js';

interface Stored { state?: LabState; projects?: string[]; cap?: number | null }
const isState = (v: unknown): v is LabState => typeof v === 'string' && (LAB_STATES as readonly string[]).includes(v);

/**
 * IDX-708: Settings ▸ Data and about ▸ Labs, owned by the host. Each switch is one row of the `settings` table (`lab:<id>` = JSON
 * `{ state, projects, cap }`), so no migration is needed and an older build opens the file unchanged. Only registered
 * features are listed or stored (`LABS.features`; tests may add their own). Moving a switch never touches the feature's
 * data: Off only stops new work. Every change is broadcast (`labs.changed`) and handed to host listeners at once, so a
 * feature follows its switch without a restart.
 */
export class LabsService {
  private readonly features: readonly LabFeature[];
  private readonly listeners = new Set<(s: LabsSnapshot) => void>();

  constructor(private readonly deps: { db: Db; log: (m: string, e?: unknown) => void; features?: readonly LabFeature[]; /** ticket 1628: the app's build (stable, nightly or dev); a feature with `shipsOn` for it starts On. */ channel?: 'stable' | 'nightly' | 'dev'; changed?: (s: LabsSnapshot) => void }) {
    this.features = deps.features ?? LABS.features;
  }

  /** Where a feature starts when the person has not chosen: `ships`, or On on a build its `shipsOn` names. */
  private startsAs(f: LabFeature): LabState {
    const ch = this.deps.channel;
    return f.shipsOn && ch && ch !== 'stable' && f.shipsOn.includes(ch) ? 'on' : f.ships;
  }

  get(): LabsSnapshot {
    return { features: this.features.map((f) => this.rowOf(f)) };
  }

  /** The one row, or undefined for an id that is not registered. */
  row(id: string): LabRow | undefined {
    const f = this.features.find((x) => x.id === id);
    return f ? this.rowOf(f) : undefined;
  }

  /** `labs.get(id)` for host code: the position now; an unknown feature reads Off. */
  state(id: string): LabState { return finishedLab(id) ? 'on' : (this.row(id)?.state ?? 'off'); }

  /** May the feature act here, now? A finished feature has no switch. */
  allows(id: string, ctx: { projectId?: string | null; count?: number } = {}): boolean {
    if (finishedLab(id)) return true;
    return labAllows(this.row(id), ctx);
  }

  /** Follow every change in this host (a feature stops or starts its own work here). Returns the unsubscribe. */
  subscribe(cb: (s: LabsSnapshot) => void): () => void {
    this.listeners.add(cb);
    return () => { this.listeners.delete(cb); };
  }

  set(p: LabsSetParams): LabsSnapshot {
    const f = this.features.find((x) => x.id === p.id);
    if (!f) {
      if (finishedLab(p.id)) return this.get();
      throw new Error(`Unknown Labs feature: ${p.id}`);
    }
    const cur = this.read(f.id);
    const next: Stored = {
      state: p.state ?? cur.state ?? this.startsAs(f),
      projects: p.projects !== undefined ? [...new Set(p.projects)].slice(0, LABS.maxProjects) : (cur.projects ?? []),
      cap: p.cap !== undefined ? p.cap : (cur.cap ?? null),
    };
    this.deps.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(`${LABS.settingsKeyPrefix}${f.id}`, JSON.stringify(next));
    const snap = this.get();
    this.deps.changed?.(snap);
    for (const cb of this.listeners) {
      try { cb(snap); } catch (err) { this.deps.log(`labs listener failed for ${f.id}`, err); } // a feature's bug never blocks the switch
    }
    return snap;
  }

  private read(id: string): Stored {
    const r = this.deps.db.prepare('SELECT value FROM settings WHERE key = ?').get(`${LABS.settingsKeyPrefix}${id}`) as { value: string } | undefined;
    if (!r) return {};
    try {
      const v = JSON.parse(r.value) as Record<string, unknown>;
      return {
        ...(isState(v.state) ? { state: v.state } : {}),
        ...(Array.isArray(v.projects) ? { projects: v.projects.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= LABS.idMaxChars) } : {}),
        ...(Number.isInteger(v.cap) ? { cap: v.cap as number } : {}),
      };
    } catch {
      this.deps.log(`ignoring unreadable Labs row ${id}`);
      return {};
    }
  }

  private rowOf(f: LabFeature): LabRow {
    const s = this.read(f.id);
    return {
      id: f.id, name: f.name, what: f.what, writes: f.writes, since: f.since, ships: this.startsAs(f),
      limited: f.limited.kind === 'projects' ? { kind: 'projects' } : { kind: 'cap', unit: f.limited.unit, default: f.limited.default, min: f.limited.min, max: f.limited.max },
      ...(f.retired ? { retired: true as const } : {}),
      // A retired feature is always Off, whatever was stored.
      state: f.retired ? 'off' : (s.state ?? this.startsAs(f)),
      projects: s.projects ?? [],
      cap: s.cap ?? null,
    };
  }
}

/**
 * IDX-708 rollback: what putting back a backup taken at `since` loses, read from the live database. Chats created after it
 * are gone; older chats that got messages after it lose those messages. Read only.
 */
export function rollbackLosses(db: Db, since: number): RollbackLosses {
  const started = db.prepare('SELECT id, title FROM sessions WHERE created_at > ? ORDER BY created_at DESC').all(since) as Array<{ id: string; title: string }>;
  const touched = db.prepare(`SELECT s.id, s.title, MAX(m.ts) AS last FROM sessions s JOIN messages m ON m.session_id = s.id
    WHERE s.created_at <= ? AND m.ts > ? GROUP BY s.id ORDER BY last DESC`).all(since, since) as Array<{ id: string; title: string }>;
  const titles = [...started, ...touched].map((r) => r.title).filter((t) => t.trim() !== '').slice(0, ROLLBACK.lossTitlesMax);
  return { chatsStarted: started.length, chatsWithNewMessages: touched.length, titles };
}

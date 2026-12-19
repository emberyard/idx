import { existsSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { INCIDENTS, incidentCode, type IncidentKind } from '@idx/protocol/config-incidents';
import type { IncidentRow } from '@idx/protocol/schemas';
import type { HostSettings } from '@idx/protocol/schemas';
import type { Db } from '../db/database.js';

export interface IncidentDeps {
  db: Db;
  now: () => number;
  settings: { get(): Pick<HostSettings, 'usageTracking'> };
  appVersion: string;
  /** The data folder: the desktop appends to `<root>/incidents-pending.jsonl` while the host is busy or down. */
  root: string;
  log: (msg: string, err?: unknown) => void;
}

export interface IncidentCtx { sessionId?: string | undefined; projectId?: string | undefined }

interface Row { id: number; kind: IncidentKind; code: string; count: number; first_ts: number; last_ts: number; app_version: string | null; session_id: string | null; project_id: string | null }

const KINDS = new Set<string>(INCIDENTS.kinds);

/**
 * IDX-1846: the incident record. Local SQLite only; a kind, a time, the app version, ids and one checked short code. Never text: a code that
 * does not match `INCIDENTS.codePattern` is stored as `unknown`. The same kind + code + chat inside the dedupe window is one row with a
 * count. Follows `usageTracking`. A write that fails is logged and dropped: recording must never break the thing that failed.
 */
export class IncidentService {
  constructor(private readonly d: IncidentDeps) {}

  enabled(): boolean { return this.d.settings.get().usageTracking !== false; }

  record(kind: IncidentKind, code: unknown, ctx: IncidentCtx = {}, ts: number = this.d.now(), version: string = this.d.appVersion): void {
    if (!this.enabled() || !KINDS.has(kind)) return;
    try {
      const c = incidentCode(code);
      const sid = ctx.sessionId ?? null;
      const hit = this.d.db.prepare(`SELECT id FROM incidents WHERE kind = ? AND code = ? AND session_id IS ? AND last_ts >= ? ORDER BY last_ts DESC LIMIT 1`)
        .get(kind, c, sid, ts - INCIDENTS.dedupeWindowMs) as { id: number } | undefined;
      if (hit) {
        this.d.db.prepare(`UPDATE incidents SET count = count + 1, last_ts = MAX(last_ts, ?) WHERE id = ?`).run(ts, hit.id);
        return;
      }
      this.d.db.prepare(`INSERT INTO incidents (kind, code, count, first_ts, last_ts, app_version, session_id, project_id) VALUES (?, ?, 1, ?, ?, ?, ?, ?)`)
        .run(kind, c, ts, ts, version.slice(0, 32), sid, ctx.projectId ?? null);
      this.d.db.prepare(`DELETE FROM incidents WHERE id <= (SELECT id FROM incidents ORDER BY id DESC LIMIT 1 OFFSET ?)`).run(INCIDENTS.maxRows);
    } catch (err) { this.d.log('incident not recorded', err); }
  }

  /** Off = nothing is read or returned (the rows stay; they are never deleted by the switch). `projectId` limits to that project's rows only. */
  list(p: { kind?: IncidentKind | undefined; since?: number | undefined; limit?: number | undefined; projectId?: string | undefined } = {}): { on: boolean; total: number; incidents: IncidentRow[] } {
    if (!this.enabled()) return { on: false, total: 0, incidents: [] };
    this.drain();
    const limit = Math.min(p.limit ?? INCIDENTS.list.defaultRows, INCIDENTS.list.maxRows);
    const where = [p.kind ? 'kind = ?' : '1=1', p.since !== undefined ? 'last_ts >= ?' : '1=1', p.projectId !== undefined ? 'project_id = ?' : '1=1'].join(' AND ');
    const args: (string | number)[] = [...(p.kind ? [p.kind] : []), ...(p.since !== undefined ? [p.since] : []), ...(p.projectId !== undefined ? [p.projectId] : [])];
    const rows = this.d.db.prepare(`SELECT * FROM incidents WHERE ${where} ORDER BY last_ts DESC, id DESC LIMIT ?`).all(...args, limit) as Row[];
    const total = (this.d.db.prepare(`SELECT COUNT(*) AS n FROM incidents WHERE ${where}`).get(...args) as { n: number }).n;
    return {
      on: this.enabled(), total,
      incidents: rows.map((r) => ({ id: r.id, kind: r.kind, code: r.code, count: r.count, firstTs: r.first_ts, lastTs: r.last_ts, appVersion: r.app_version, sessionId: r.session_id, projectId: r.project_id })),
    };
  }

  /**
   * Reads what the desktop appended while the host was busy or down (host restarts, missed pings, window errors) and removes the file.
   * Each line is `{ kind, code, ts, v }`; a line that does not parse or names an unknown kind is skipped. Off = lines are dropped.
   */
  drain(): number {
    const file = join(this.d.root, INCIDENTS.pendingFile);
    if (!existsSync(file)) return 0;
    const taking = `${file}.taking`;
    try { renameSync(file, taking); } catch { return 0; }
    let n = 0;
    try {
      if (statSync(taking).size <= INCIDENTS.pendingMaxBytes * 2) {
        for (const line of readFileSync(taking, 'utf8').split('\n')) {
          if (!line) continue;
          try {
            const o = JSON.parse(line) as { kind?: unknown; code?: unknown; ts?: unknown; v?: unknown };
            if (typeof o.kind !== 'string' || !KINDS.has(o.kind)) continue;
            this.record(o.kind as IncidentKind, o.code, {}, typeof o.ts === 'number' && Number.isFinite(o.ts) ? o.ts : this.d.now(), typeof o.v === 'string' ? o.v : this.d.appVersion);
            n += 1;
          } catch { /* a bad line is skipped */ }
        }
      }
    } catch (err) { this.d.log('incident file not read', err); }
    try { rmSync(taking, { force: true }); } catch { /* left for the next pass */ }
    return n;
  }
}

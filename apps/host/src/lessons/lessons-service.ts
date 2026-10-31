import { randomUUID } from 'node:crypto';
import { LESSONS } from '@idx/protocol/config';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import type { Lesson, LessonAddParams, LessonEvidence, LessonSearchParams } from '@idx/protocol/schemas';
import type { Db } from '../db/database.js';

interface Row {
  id: string; title: string; symptom: string; fix: string; project_id: string | null; cli: string | null; status: Lesson['status'];
  evidence: string; session_id: string | null; by_id: string | null; created_at: number; updated_at: number;
}

const parseEvidence = (raw: string): LessonEvidence[] => { try { const v = JSON.parse(raw) as unknown; return Array.isArray(v) ? (v as LessonEvidence[]) : []; } catch { return []; } };
const toLesson = (r: Row): Lesson => ({
  id: r.id, title: r.title, symptom: r.symptom, fix: r.fix, projectId: r.project_id, cli: r.cli, status: r.status,
  evidence: parseEvidence(r.evidence), sessionId: r.session_id, byId: r.by_id, createdAt: r.created_at, updatedAt: r.updated_at,
});
const escapeLike = (w: string): string => w.replace(/[\\%_]/g, (c) => `\\${c}`);
/** Active first, then disputed, superseded, false (the order of `LESSONS.statuses`), newest first inside a status. */
const STATUS_ORDER = `CASE status ${LESSONS.statuses.map((s, i) => `WHEN '${s}' THEN ${i}`).join(' ')} END`;

/**
 * IDX-522: the lessons ledger (`lessons`, migration v39). Rules only, no model. Nothing here deletes a row: a wrong lesson is marked `false`,
 * an outdated one `superseded`, and an older active one that a newer lesson contradicts becomes `disputed` (pointing at the newer one). Every
 * call checks the Labs switch at the moment it acts (`allowed`), so Off works at once and keeps the data. Never injected into a chat.
 */
export class LessonsService {
  constructor(private readonly deps: {
    db: Db;
    now: () => number;
    /** Labs ▸ Lessons (`labs.allows(LESSONS.labId, { projectId })`). */
    allowed: (projectId: string | null) => boolean;
    changed: (lesson: Lesson) => void;
  }) {}

  private gate(projectId: string | null): void {
    if (!this.deps.allowed(projectId)) throw new RpcError(RpcErrorCode.Conflict, LESSONS.copy.off);
  }

  private get(id: string): Row {
    const r = this.deps.db.prepare('SELECT * FROM lessons WHERE id = ?').get(id) as Row | undefined;
    if (!r) throw new RpcError(RpcErrorCode.NotFound, 'That lesson is not here');
    return r;
  }

  search(p: LessonSearchParams): Lesson[] {
    this.gate(p.projectId ?? null);
    const where: string[] = [];
    const args: unknown[] = [];
    for (const w of (p.query ?? '').toLowerCase().split(/\s+/).filter(Boolean).slice(0, LESSONS.limits.queryWords)) {
      where.push("(lower(title) LIKE ? ESCAPE '\\' OR lower(symptom) LIKE ? ESCAPE '\\' OR lower(fix) LIKE ? ESCAPE '\\')");
      const like = `%${escapeLike(w)}%`;
      args.push(like, like, like);
    }
    if (p.projectId) { where.push('project_id = ?'); args.push(p.projectId); }
    if (p.cli) { where.push('cli = ?'); args.push(p.cli); }
    if (p.status) { where.push('status = ?'); args.push(p.status); }
    const sql = `SELECT * FROM lessons${where.length > 0 ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY ${STATUS_ORDER}, created_at DESC, id LIMIT ?`;
    return (this.deps.db.prepare(sql).all(...args, p.limit ?? LESSONS.limits.listDefault) as Row[]).map(toLesson);
  }

  add(p: LessonAddParams): Lesson {
    const projectId = p.projectId ?? null;
    this.gate(projectId);
    const total = (this.deps.db.prepare('SELECT COUNT(*) AS n FROM lessons').get() as { n: number }).n;
    if (total >= LESSONS.limits.maxRows) throw new RpcError(RpcErrorCode.Conflict, 'The lessons ledger is full');
    const olds = (p.contradicts ?? []).map((id) => this.get(id));
    const now = this.deps.now();
    const id = randomUUID();
    const db = this.deps.db;
    db.transaction(() => {
      db.prepare(`INSERT INTO lessons (id, title, symptom, fix, project_id, cli, status, evidence, session_id, by_id, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, NULL, ?, ?)`)
        .run(id, p.title, p.symptom, p.fix, projectId, p.cli ?? null, JSON.stringify(p.evidence ?? []), p.sessionId ?? null, now, now);
      // A newer lesson that contradicts an older ACTIVE one disputes it; a superseded or false one is already settled.
      for (const o of olds) if (o.status === 'active') db.prepare("UPDATE lessons SET status = 'disputed', by_id = ?, updated_at = ? WHERE id = ?").run(id, now, o.id);
    })();
    for (const o of olds) if (o.status === 'active') this.deps.changed(toLesson(this.get(o.id)));
    const made = toLesson(this.get(id));
    this.deps.changed(made);
    return made;
  }

  update(p: { id: string; title?: string | undefined; symptom?: string | undefined; fix?: string | undefined; evidence?: LessonEvidence[] | undefined }): Lesson {
    const cur = this.get(p.id);
    this.gate(cur.project_id);
    this.deps.db.prepare('UPDATE lessons SET title = ?, symptom = ?, fix = ?, evidence = ?, updated_at = ? WHERE id = ?')
      .run(p.title ?? cur.title, p.symptom ?? cur.symptom, p.fix ?? cur.fix, p.evidence ? JSON.stringify(p.evidence) : cur.evidence, this.deps.now(), p.id);
    const out = toLesson(this.get(p.id));
    this.deps.changed(out);
    return out;
  }

  /** Mark a lesson active / disputed / superseded / false. `byId` (a newer lesson) is kept for disputed and superseded and cleared otherwise. */
  setStatus(p: { id: string; status: Lesson['status']; byId?: string | undefined }): Lesson {
    const cur = this.get(p.id);
    this.gate(cur.project_id);
    if (p.byId !== undefined) { this.get(p.byId); if (p.byId === p.id) throw new RpcError(RpcErrorCode.InvalidParams, 'A lesson cannot replace itself'); }
    const keepBy = p.status === 'disputed' || p.status === 'superseded';
    this.deps.db.prepare('UPDATE lessons SET status = ?, by_id = ?, updated_at = ? WHERE id = ?')
      .run(p.status, keepBy ? (p.byId ?? cur.by_id) : null, this.deps.now(), p.id);
    const out = toLesson(this.get(p.id));
    this.deps.changed(out);
    return out;
  }
}

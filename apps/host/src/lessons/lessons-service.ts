import { randomUUID } from 'node:crypto';
import { LESSONS } from '@idx/protocol/config';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import { findContradictions, formatLessonsContext, rankLessons } from '@idx/protocol/lessons-rank';
import type { Lesson, LessonAddParams, LessonCheckParams, LessonConflict, LessonContextParams, LessonContextResult, LessonEvidence, LessonSearchParams } from '@idx/protocol/schemas';
import type { Db } from '../db/database.js';

interface Row {
  id: string; title: string; symptom: string; fix: string; project_id: string | null; cli: string | null; status: Lesson['status'];
  evidence: string; tags: string; session_id: string | null; by_id: string | null; created_at: number; updated_at: number;
}

const parseEvidence = (raw: string): LessonEvidence[] => { try { const v = JSON.parse(raw) as unknown; return Array.isArray(v) ? (v as LessonEvidence[]) : []; } catch { return []; } };
const parseTags = (raw: string): string[] => { try { const v = JSON.parse(raw) as unknown; return Array.isArray(v) ? v.filter((t): t is string => typeof t === 'string') : []; } catch { return []; } };
/** Trimmed, no repeats (case-insensitive), at most `LESSONS.tags.max`. */
const cleanTags = (tags: readonly string[] | undefined): string[] => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of tags ?? []) { const k = t.trim(); if (k && !seen.has(k.toLowerCase())) { seen.add(k.toLowerCase()); out.push(k); } }
  return out.slice(0, LESSONS.tags.max);
};
const toLesson = (r: Row): Lesson => ({
  id: r.id, title: r.title, symptom: r.symptom, fix: r.fix, projectId: r.project_id, cli: r.cli, status: r.status,
  evidence: parseEvidence(r.evidence), tags: parseTags(r.tags), sessionId: r.session_id, byId: r.by_id, createdAt: r.created_at, updatedAt: r.updated_at,
});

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

  /** Ranked (BM25 over title, text and tags, newer and active a little higher). No words = active first, newest first. */
  search(p: LessonSearchParams): Lesson[] {
    this.gate(p.projectId ?? null);
    const where: string[] = [];
    const args: unknown[] = [];
    if (p.projectId) { where.push('project_id = ?'); args.push(p.projectId); }
    if (p.cli) { where.push('cli = ?'); args.push(p.cli); }
    if (p.status) { where.push('status = ?'); args.push(p.status); }
    const rows = (this.deps.db.prepare(`SELECT * FROM lessons${where.length > 0 ? ` WHERE ${where.join(' AND ')}` : ''}`).all(...args) as Row[]).map(toLesson);
    return rankLessons(rows, p.query ?? '', this.deps.now()).slice(0, p.limit ?? LESSONS.limits.listDefault).map((r) => r.item);
  }

  /** Active and disputed lessons a new lesson in this project could contradict: the project's own and the ones tied to no project. */
  private comparable(projectId: string | null): Lesson[] {
    const rows = (projectId
      ? this.deps.db.prepare("SELECT * FROM lessons WHERE status IN ('active','disputed') AND (project_id = ? OR project_id IS NULL)").all(projectId)
      : this.deps.db.prepare("SELECT * FROM lessons WHERE status IN ('active','disputed')").all()) as Row[];
    return rows.map(toLesson);
  }

  /** Read-only: which saved lessons look like the same subject but say the opposite of this one. Rules only; nothing is sent anywhere. */
  check(p: LessonCheckParams): LessonConflict[] {
    const projectId = p.projectId ?? null;
    this.gate(projectId);
    const all = this.comparable(projectId);
    const byId = new Map(all.map((l) => [l.id, l] as const));
    return findContradictions({ title: p.title, symptom: p.symptom, fix: p.fix, tags: cleanTags(p.tags) }, all)
      .map((h) => ({ lesson: byId.get(h.id)!, score: h.score, kind: h.kind, ...(h.words ? { words: h.words } : {}) }));
  }

  /** "Copy as context": the best ACTIVE lessons for these words in this project (and the ones tied to no project), as text. Read-only. */
  context(p: LessonContextParams): LessonContextResult {
    const projectId = p.projectId ?? null;
    this.gate(projectId);
    const pool = this.comparable(projectId).filter((l) => l.status === 'active');
    const top = rankLessons(pool, p.query ?? '', this.deps.now()).slice(0, p.limit ?? LESSONS.context.top).map((r) => r.item);
    const C = LESSONS.copy;
    return { text: formatLessonsContext(top, { header: C.contextHeader, problem: C.contextProblem, fix: C.contextFix, evidence: C.contextEvidence }), ids: top.map((l) => l.id) };
  }

  add(p: LessonAddParams): Lesson {
    const projectId = p.projectId ?? null;
    this.gate(projectId);
    const total = (this.deps.db.prepare('SELECT COUNT(*) AS n FROM lessons').get() as { n: number }).n;
    if (total >= LESSONS.limits.maxRows) throw new RpcError(RpcErrorCode.Conflict, 'The lessons ledger is full');
    const olds = (p.contradicts ?? []).map((id) => this.get(id));
    const replaced = (p.supersedes ?? []).map((id) => this.get(id));
    const now = this.deps.now();
    const id = randomUUID();
    const db = this.deps.db;
    db.transaction(() => {
      db.prepare(`INSERT INTO lessons (id, title, symptom, fix, project_id, cli, status, evidence, tags, session_id, by_id, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, NULL, ?, ?)`)
        .run(id, p.title, p.symptom, p.fix, projectId, p.cli ?? null, JSON.stringify(p.evidence ?? []), JSON.stringify(cleanTags(p.tags)), p.sessionId ?? null, now, now);
      // A lesson the person chose to replace: kept, marked superseded, pointing at this one.
      for (const o of replaced) if (o.status === 'active' || o.status === 'disputed') db.prepare("UPDATE lessons SET status = 'superseded', by_id = ?, updated_at = ? WHERE id = ?").run(id, now, o.id);
      // A newer lesson that contradicts an older ACTIVE one disputes it; a superseded or false one is already settled.
      for (const o of olds) if (o.status === 'active') db.prepare("UPDATE lessons SET status = 'disputed', by_id = ?, updated_at = ? WHERE id = ?").run(id, now, o.id);
    })();
    for (const o of olds) if (o.status === 'active') this.deps.changed(toLesson(this.get(o.id)));
    for (const o of replaced) if (o.status === 'active' || o.status === 'disputed') this.deps.changed(toLesson(this.get(o.id)));
    const made = toLesson(this.get(id));
    this.deps.changed(made);
    return made;
  }

  update(p: { id: string; title?: string | undefined; symptom?: string | undefined; fix?: string | undefined; evidence?: LessonEvidence[] | undefined; tags?: string[] | undefined }): Lesson {
    const cur = this.get(p.id);
    this.gate(cur.project_id);
    this.deps.db.prepare('UPDATE lessons SET title = ?, symptom = ?, fix = ?, evidence = ?, tags = ?, updated_at = ? WHERE id = ?')
      .run(p.title ?? cur.title, p.symptom ?? cur.symptom, p.fix ?? cur.fix, p.evidence ? JSON.stringify(p.evidence) : cur.evidence, p.tags ? JSON.stringify(cleanTags(p.tags)) : cur.tags, this.deps.now(), p.id);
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

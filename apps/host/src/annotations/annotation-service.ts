import { randomUUID } from 'node:crypto';
import { ANNOTATE, annotationPageKey, type AnnotationTarget } from '@idx/protocol/config';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import type { Annotation } from '@idx/protocol/schemas';
import type { Db } from '../db/database.js';
import type { LabsService } from '../labs/labs-service.js';
import { decodeRows } from '../util/tolerant.js';

interface Row {
  id: string; project_id: string; page_key: string; url: string; title: string; kind: string; note: string;
  target: string; status: string; created_at: number; resolved_at: number | null;
}

function toAnnotation(r: Row): Annotation {
  return {
    id: r.id, projectId: r.project_id, pageKey: r.page_key, url: r.url, title: r.title, kind: r.kind as Annotation['kind'], note: r.note,
    target: JSON.parse(r.target) as AnnotationTarget, status: r.status === 'resolved' ? 'resolved' : 'open', createdAt: r.created_at, resolvedAt: r.resolved_at,
  };
}

/**
 * IDX-516: comments left on pages of the Browser panel (Labs ▸ Annotate). One row per comment in `page_annotations` (migration v44), grouped
 * by `annotationPageKey(url)`. Only the IDX database is written. Reading and resolving keep working with the switch Off (nothing is hidden or
 * deleted by a switch); only adding is refused.
 */
export class AnnotationService {
  constructor(private readonly deps: { db: Db; now: () => number; labs?: Pick<LabsService, 'allows'> | undefined }) {}

  list(projectId: string, pageKey?: string): Annotation[] {
    const rows = pageKey === undefined
      ? this.deps.db.prepare('SELECT * FROM page_annotations WHERE project_id = ? ORDER BY created_at ASC, id ASC').all(projectId)
      : this.deps.db.prepare('SELECT * FROM page_annotations WHERE project_id = ? AND page_key = ? ORDER BY created_at ASC, id ASC').all(projectId, pageKey);
    return decodeRows('page_annotations', rows as Row[], toAnnotation);
  }

  add(p: { projectId: string; url: string; title: string; kind: Annotation['kind']; note: string; target: AnnotationTarget }): Annotation {
    if (this.deps.labs && !this.deps.labs.allows(ANNOTATE.labId, { projectId: p.projectId })) throw new RpcError(RpcErrorCode.Conflict, 'Annotate is turned off in Settings > Chats > Beta features');
    const pageKey = annotationPageKey(p.url);
    if (!pageKey) throw new RpcError(RpcErrorCode.InvalidParams, 'Only web and local file pages can be annotated');
    const n = (this.deps.db.prepare('SELECT COUNT(*) AS n FROM page_annotations WHERE project_id = ? AND page_key = ?').get(p.projectId, pageKey) as { n: number }).n;
    if (n >= ANNOTATE.limits.perPage) throw new RpcError(RpcErrorCode.Conflict, `This page already has ${ANNOTATE.limits.perPage} comments`);
    const row: Row = {
      id: randomUUID(), project_id: p.projectId, page_key: pageKey, url: p.url, title: p.title, kind: p.kind, note: p.note,
      target: JSON.stringify(p.target), status: 'open', created_at: this.deps.now(), resolved_at: null,
    };
    this.deps.db.prepare(`INSERT INTO page_annotations (id, project_id, page_key, url, title, kind, note, target, status, created_at, resolved_at)
      VALUES (@id, @project_id, @page_key, @url, @title, @kind, @note, @target, @status, @created_at, @resolved_at)`).run(row);
    return toAnnotation(row);
  }

  resolve(id: string, resolved: boolean): Annotation {
    const at = resolved ? this.deps.now() : null;
    const r = this.deps.db.prepare('UPDATE page_annotations SET status = ?, resolved_at = ? WHERE id = ?').run(resolved ? 'resolved' : 'open', at, id);
    if (r.changes === 0) throw new RpcError(RpcErrorCode.NotFound, 'That comment is not here any more');
    return toAnnotation(this.deps.db.prepare('SELECT * FROM page_annotations WHERE id = ?').get(id) as Row);
  }

  remove(id: string): void {
    this.deps.db.prepare('DELETE FROM page_annotations WHERE id = ?').run(id);
  }
}

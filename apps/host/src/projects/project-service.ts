import { statSync } from 'node:fs';
import { basename, isAbsolute, resolve } from 'node:path';
import type { Project, ProjectKind } from '@idx/protocol/schemas';
import type { HostDeps } from '../context.js';
import { invalid, notFound } from '../errors.js';
import { newId } from '../util/ids.js';
import { isSandboxPath } from './sandbox.js';

interface ProjectRow {
  id: string; name: string; path: string; kind: ProjectKind;
  created_at: number; last_opened_at: number; pinned: number; archived: number;
}

const toProject = (r: ProjectRow): Project => ({
  id: r.id,
  name: r.name,
  path: r.path,
  kind: r.kind,
  createdAt: r.created_at,
  lastOpenedAt: r.last_opened_at,
  pinned: r.pinned === 1,
  archived: r.archived === 1,
});

export class ProjectService {
  constructor(protected readonly deps: HostDeps) {}

  list(opts: { includeArchived?: boolean | undefined } = {}): Project[] {
    const where = opts.includeArchived ? '' : 'WHERE archived = 0';
    const rows = this.deps.db.prepare(`SELECT * FROM projects ${where} ORDER BY pinned DESC, last_opened_at DESC, rowid DESC`).all() as ProjectRow[];
    return rows.map(toProject);
  }

  get(id: string): Project {
    const row = this.deps.db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as ProjectRow | undefined;
    if (!row) throw notFound('project', id);
    return toProject(row);
  }

  findByPath(path: string): Project | undefined {
    const row = this.deps.db.prepare('SELECT * FROM projects WHERE path = ?').get(path) as ProjectRow | undefined;
    return row ? toProject(row) : undefined;
  }

  create(params: { path: string; name?: string | undefined }): Project {
    if (!isAbsolute(params.path)) throw invalid('Project path must be absolute');
    const path = resolve(params.path);
    if (!statSync(path, { throwIfNoEntry: false })?.isDirectory()) throw invalid(`Not a folder: ${path}`);
    const existing = this.findByPath(path);
    if (existing) return this.open(existing.id);
    const kind: ProjectKind = isSandboxPath(path, this.deps.paths.sandboxes) ? 'sandbox' : 'repo';
    return this.insert({ name: params.name?.trim() || basename(path), path, kind });
  }

  open(id: string): Project {
    this.get(id);
    this.deps.db.prepare('UPDATE projects SET last_opened_at = ?, archived = 0 WHERE id = ?').run(this.deps.now(), id);
    return this.changed(id);
  }

  archive(id: string): Project {
    this.get(id);
    this.deps.db.prepare('UPDATE projects SET archived = 1 WHERE id = ?').run(id);
    return this.changed(id);
  }

  protected insert(p: { name: string; path: string; kind: ProjectKind }): Project {
    const id = newId();
    const now = this.deps.now();
    this.deps.db
      .prepare('INSERT INTO projects (id, name, path, kind, created_at, last_opened_at, pinned, archived) VALUES (?, ?, ?, ?, ?, ?, 0, 0)')
      .run(id, p.name, p.path, p.kind, now, now);
    return this.changed(id);
  }

  protected changed(id: string): Project {
    const project = this.get(id);
    this.deps.broadcast('project.changed', { project });
    return project;
  }
}

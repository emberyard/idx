import { execFile } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import type { Project, ProjectKind } from '@idx/protocol/schemas';
import type { HostDeps } from '../context.js';
import { conflict, invalid, notFound } from '../errors.js';
import { newId } from '../util/ids.js';
import { defaultSandboxName, isSandboxPath, moveDir, sandboxSlug, uniqueChildPath } from './sandbox.js';

const execFileAsync = promisify(execFile);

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

  async createSandbox(params: { name?: string | undefined } = {}): Promise<Project> {
    const displayName = params.name?.trim() || defaultSandboxName(this.deps.now());
    const dir = uniqueChildPath(
      this.deps.paths.sandboxes,
      sandboxSlug(displayName),
      (p) => existsSync(p) || this.findByPath(p) !== undefined,
    );
    await mkdir(dir, { recursive: true });
    try {
      await execFileAsync('git', ['init', '--quiet'], { cwd: dir });
    } catch (err) {
      this.deps.log(`git init failed in ${dir}`, err);
    }
    return this.insert({ name: displayName, path: dir, kind: 'sandbox' });
  }

  async promote(params: { id: string; destDir: string }): Promise<Project> {
    const project = this.get(params.id);
    const root = this.deps.paths.sandboxes;
    if (project.kind !== 'sandbox' || !isSandboxPath(project.path, root)) {
      throw conflict('Only sandbox projects can be promoted');
    }
    if (!isAbsolute(params.destDir)) throw invalid('Destination must be an absolute path');
    const destDir = resolve(params.destDir);
    if (isSandboxPath(destDir, root) || destDir.toLowerCase() === root.toLowerCase()) {
      throw conflict('Destination must be outside the sandboxes folder');
    }
    if (!statSync(destDir, { throwIfNoEntry: false })?.isDirectory()) {
      throw invalid(`Destination folder does not exist: ${destDir}`);
    }
    const dest = join(destDir, basename(project.path));
    if (existsSync(dest)) throw conflict(`Already exists: ${dest}`);
    await moveDir(project.path, dest);
    this.deps.db.prepare("UPDATE projects SET path = ?, kind = 'repo' WHERE id = ?").run(dest, project.id);
    return this.changed(project.id);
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

import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DATA_PERMISSIONS, INTEL_POINTERS } from '@idx/protocol/config';
import { buildProjectManifest, buildRootManifest, type IntelProjectManifest, type IntelRootManifest } from '@idx/protocol/intel-manifest';
import { estimateTokens, planAgentsFile, removeAgentsBlock, renderAgentsBlock, renderRootStub, type FilePlan } from '@idx/protocol/intel-render';
import type { HostSettings, IntelFilePlan, IntelPreview, IntelRemoveResult, Project } from '@idx/protocol/schemas';
import type { HostDeps } from '../context.js';
import { conflict, invalid } from '../errors.js';
import type { ProjectService } from '../projects/project-service.js';

const P = INTEL_POINTERS;
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
type Settings = { get(): HostSettings; set(patch: Partial<HostSettings>): HostSettings };
type Written = NonNullable<HostSettings['intelFiles']>[string];

const readText = (path: string): string | null => {
  try { return readFileSync(path, 'utf8'); } catch { return null; }
};

/**
 * Ticket 487: opt-in pointer files. Writes only inside a project folder (one AGENTS.md block) and inside the app's own data folder
 * (manifests, root stub), only for a project the person chose while the master switch is on. Never touches another CLI's own
 * folders or settings, never replaces text it did not write, and removal takes back only what it added.
 */
export class IntelService {
  constructor(private readonly deps: Pick<HostDeps, 'paths' | 'now' | 'log'> & { settings: Settings; projects: Pick<ProjectService, 'get'> }) {}

  private get dir(): string { return join(this.deps.paths.root, P.dataDir); }
  private manifestRel(id: string): string { return `${P.projectManifestDir}/${id}.json`; }
  private written(): Record<string, Written> { return { ...(this.deps.settings.get().intelFiles ?? {}) }; }

  /** Why the project's AGENTS.md cannot be touched (a link, a folder, an unreadable file), or `null` when it can. */
  private unsafe(project: Project, file: string): string | null {
    const st = statSync(project.path, { throwIfNoEntry: false });
    if (!st?.isDirectory()) return 'the project folder is missing';
    const target = join(project.path, file);
    const l = lstatSync(target, { throwIfNoEntry: false });
    if (!l) return null;
    if (l.isSymbolicLink()) return `${file} is a link; the app does not write through links`;
    if (!l.isFile()) return `${file} is not a regular file`;
    return null;
  }

  private toPlan(where: 'project' | 'data', path: string, p: FilePlan, text: string): IntelFilePlan {
    return { where, path, action: p.action, ...(p.reason ? { reason: p.reason } : {}), removed: p.removed, added: p.added, tokens: p.action === 'unchanged' || p.action === 'blocked' ? 0 : estimateTokens(text) };
  }

  /** The data files this project's write would produce: [path, text]. The root lists every opted-in project, this one included. */
  private dataFiles(project: Project, extra: boolean): { projectManifest: IntelProjectManifest; manifest: [string, string]; root: [string, string]; stub: [string, string]; rootManifest: IntelRootManifest } {
    const now = this.deps.now();
    const manifest = buildProjectManifest({ id: project.id, name: project.name, now, exists: (rel) => this.exists(project, rel) });
    const rootManifest = this.rootManifest(extra ? project : undefined);
    return {
      projectManifest: manifest,
      manifest: [join(this.dir, this.manifestRel(project.id)), `${JSON.stringify(manifest, null, 2)}\n`],
      root: [join(this.dir, P.rootManifestName), `${JSON.stringify(rootManifest, null, 2)}\n`],
      stub: [join(this.dir, P.rootStubName), renderRootStub(rootManifest, this.dir)],
      rootManifest,
    };
  }

  private exists(project: Project, rel: string): boolean {
    const st = statSync(join(project.path, rel.replace(/\/$/, '')), { throwIfNoEntry: false });
    return rel.endsWith('/') ? st?.isDirectory() === true : st?.isFile() === true;
  }

  private rootManifest(add?: Project): IntelRootManifest {
    const rows = new Map<string, { id: string; name: string; folder: string; manifest: string }>();
    for (const id of Object.keys(this.written())) {
      try { const p = this.deps.projects.get(id); rows.set(id, { id, name: p.name, folder: p.path, manifest: this.manifestRel(id) }); } catch { /* project gone: not listed */ }
    }
    if (add) rows.set(add.id, { id: add.id, name: add.name, folder: add.path, manifest: this.manifestRel(add.id) });
    return buildRootManifest({ now: this.deps.now(), projects: [...rows.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)) });
  }

  /** A JSON file counts as unchanged when only its timestamp differs. */
  private planData(path: string, text: string): FilePlan {
    const old = readText(path);
    if (old === null) return planWhole(null, text);
    const norm = (t: string): string => { try { const o = JSON.parse(t) as Record<string, unknown>; delete o.generatedAt; return JSON.stringify(o); } catch { return t; } };
    if (path.endsWith('.json') ? norm(old) === norm(text) : old === text) return { action: 'unchanged', after: old, removed: [], added: [] };
    return planWhole(old, text);
  }

  private plan(project: Project): { preview: IntelPreview; agents: FilePlan; data: Array<[string, string, FilePlan]> } {
    const f = this.dataFiles(project, true);
    const block = renderAgentsBlock(f.projectManifest, { manifest: f.manifest[0], rootStub: f.stub[0] });
    const bad = this.unsafe(project, P.file);
    const existing = bad ? null : readText(join(project.path, P.file));
    const agents: FilePlan = bad ? { action: 'blocked', reason: bad, after: '', removed: [], added: [] } : planAgentsFile(existing, block);
    const data = ([f.manifest, f.root, f.stub] as Array<[string, string]>).map(([path, text]) => [path, text, this.planData(path, text)] as [string, string, FilePlan]);
    const blocked = agents.action === 'blocked';
    return {
      agents, data,
      preview: {
        projectId: project.id, name: project.name, blocked,
        files: [this.toPlan('project', P.file, agents, block), ...data.map(([path, text, p]) => this.toPlan('data', path, blocked ? { ...p, action: 'blocked', reason: 'nothing is written while AGENTS.md is blocked', removed: [], added: [] } : p, text))],
      },
    };
  }

  preview(projectId: string): IntelPreview {
    return this.plan(this.project(projectId)).preview;
  }

  private project(id: string): Project {
    if (!SAFE_ID.test(id)) throw invalid('Not a project id');
    return this.deps.projects.get(id);
  }

  apply(projectId: string): IntelPreview {
    if (this.deps.settings.get().intelFilesEnabled !== true) throw conflict('Context pointers are switched off in Settings');
    const project = this.project(projectId);
    const { preview, agents, data } = this.plan(project);
    if (preview.blocked) throw conflict(`Nothing written: ${agents.reason ?? 'the project file is blocked'}`);
    const prev = this.written()[project.id];
    try {
      for (const [path, text, p] of data) if (p.action !== 'unchanged') this.writeData(path, text);
      if (agents.action !== 'unchanged') this.writeProject(join(project.path, P.file), agents);
    } catch (e) {
      this.syncRoot();
      throw e;
    }
    const created = agents.action === 'create' ? true : (prev?.created ?? false);
    this.deps.settings.set({ intelFiles: { ...this.written(), [project.id]: { file: P.file, created, at: this.deps.now() } } });
    return this.plan(project).preview;
  }

  /** Takes back what was added for one project, or for every project when no id is given. */
  remove(projectId?: string): IntelRemoveResult {
    const ids = projectId ? [projectId] : Object.keys(this.written());
    const out: IntelRemoveResult = { projects: [], notes: [] };
    for (const id of ids) {
      const rec = this.written()[id];
      if (!rec) continue;
      let name = id;
      let keep = false;
      try {
        const project = this.project(id);
        name = project.name;
        const file = join(project.path, rec.file);
        const l = lstatSync(file, { throwIfNoEntry: false });
        if (l?.isSymbolicLink() || (l && !l.isFile())) {
          out.notes.push(`${name}: ${rec.file} is not a regular file, left alone`);
        } else if (l) {
          const text = readText(file) ?? '';
          const r = removeAgentsBlock(text, rec.created);
          if (r.blocked) { out.notes.push(`${name}: ${r.blocked}`); keep = true; }
          else if (r.changed && r.deleteFile) unlinkSync(file);
          else if (r.changed) {
            this.replaceFile(file, r.text);
            if (rec.created) out.notes.push(`${name}: ${rec.file} kept, it now holds your own text`);
          }
        }
      } catch (e) {
        out.notes.push(`${name}: ${e instanceof Error ? e.message : String(e)}`);
        keep = true;
      }
      if (keep) continue;
      const rest = this.written();
      delete rest[id];
      this.deps.settings.set({ intelFiles: rest });
      try { unlinkSync(join(this.dir, this.manifestRel(id))); } catch { /* already gone */ }
      out.projects.push(name);
    }
    this.syncRoot();
    return out;
  }

  /** Rewrites the root manifest and stub for the projects still recorded; removes them (and empty folders) when none are. */
  private syncRoot(): void {
    const left = Object.keys(this.written());
    const rootPath = join(this.dir, P.rootManifestName);
    const stubPath = join(this.dir, P.rootStubName);
    if (left.length === 0) {
      for (const p of [rootPath, stubPath]) { try { unlinkSync(p); } catch { /* already gone */ } }
      for (const d of [join(this.dir, P.projectManifestDir), this.dir]) { try { rmdirSync(d); } catch { /* not empty or gone */ } }
      return;
    }
    const root = this.rootManifest();
    this.writeData(rootPath, `${JSON.stringify(root, null, 2)}\n`);
    this.writeData(stubPath, renderRootStub(root, this.dir));
  }

  private writeData(path: string, text: string): void {
    mkdirSync(dirname(path), { recursive: true, mode: DATA_PERMISSIONS.dirMode });
    writeFileSync(path, text, { mode: DATA_PERMISSIONS.fileMode });
    chmodSync(path, DATA_PERMISSIONS.fileMode);
  }

  private writeProject(path: string, p: FilePlan): void {
    if (p.action === 'create') {
      writeFileSync(path, p.after, { flag: 'wx', mode: P.projectFileMode }); // 'wx': never replaces a file that appeared meanwhile
      return;
    }
    this.replaceFile(path, p.after);
  }

  /** Same-folder temp file then rename, keeping the file's permission bits. */
  private replaceFile(path: string, text: string): void {
    const mode = existsSync(path) ? statSync(path).mode & P.permBits : P.projectFileMode;
    const tmp = join(dirname(path), `.${P.file}.${process.pid}.${this.deps.now()}.tmp`);
    writeFileSync(tmp, text, { flag: 'wx', mode });
    renameSync(tmp, path);
  }
}

function planWhole(old: string | null, text: string): FilePlan {
  const lines = (t: string): string[] => t.replace(/\n$/, '').split('\n');
  return old === null ? { action: 'create', after: text, removed: [], added: lines(text) } : { action: 'update', after: text, removed: lines(old), added: lines(text) };
}

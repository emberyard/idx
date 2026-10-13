/**
 * IDX-114 Pick projects from Yantra: the ONE entry point. TEMPORARY by design: once Rahul is fully off Yantra, delete
 * this folder and its line in start-host.ts, `packages/protocol/src/schemas/yantra-import.ts` (+ its spread in
 * methods.ts and export in schemas/index.ts), `YANTRA_IMPORT` in config.ts and `apps/renderer/src/yantra-import/` (+ its
 * three entry points). Projects it added are ordinary IDX projects and stay.
 *
 * Read-only on Yantra: only its project list is read. A picked folder becomes a normal IDX project in place (nothing is
 * copied, moved, scanned or written inside it); folders are checked by existence only.
 */
import { statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { YANTRA_IMPORT } from '@idx/protocol/config';
import type { RpcServer } from '@idx/protocol/rpc/server';
import type { Project, YantraProject } from '@idx/protocol/schemas';
import type { ProjectService } from '../projects/project-service.js';
import { readYantraProjects } from './read-yantra.js';

export interface YantraImportDeps {
  projects: Pick<ProjectService, 'create' | 'findByPath'>;
  log: (message: string, extra?: unknown) => void;
  home?: string | undefined;
  env?: Readonly<Record<string, string | undefined>> | undefined;
}

/** Existence only: never walks or sizes a folder (some are hundreds of GB). */
const isDir = (p: string): boolean => {
  try { return statSync(p).isDirectory(); } catch { return false; }
};
const isFile = (p: string): boolean => {
  try { return statSync(p).isFile(); } catch { return false; }
};

export class YantraImport {
  constructor(private readonly d: YantraImportDeps) {}

  dataDir(): string {
    const fromEnv = (this.d.env ?? process.env)[YANTRA_IMPORT.envDir];
    return fromEnv && isAbsolute(fromEnv) ? resolve(fromEnv) : join(this.d.home ?? homedir(), YANTRA_IMPORT.dataDir);
  }

  detect(): { found: boolean } {
    const dir = this.dataDir();
    return { found: [YANTRA_IMPORT.libraryFile, `${YANTRA_IMPORT.libraryFile}${YANTRA_IMPORT.backupSuffix}`].some((f) => isFile(join(dir, f))) };
  }

  async projects(): Promise<{ found: boolean; projects: YantraProject[] }> {
    const entries = await readYantraProjects(this.dataDir());
    if (!entries) return { found: false, projects: [] };
    return {
      found: true,
      projects: entries.map((e) => {
        const held = this.d.projects.findByPath(e.path);
        return {
          path: e.path, name: e.name, customName: e.name !== basename(e.path), sandbox: e.sandbox,
          ...(e.lastOpenedAt ? { lastOpenedAt: e.lastOpenedAt } : {}),
          missing: !isDir(e.path),
          ...(held ? { inIdx: held.id } : {}),
        };
      }),
    };
  }

  /** Only paths that are in Yantra's list are taken (the renderer cannot add arbitrary folders through this). */
  async add(paths: readonly string[]): Promise<{ added: Project[]; already: Project[]; skipped: Array<{ path: string; reason: string }> }> {
    const entries = await readYantraProjects(this.dataDir());
    const byPath = new Map((entries ?? []).map((e) => [e.path, e]));
    const out = { added: [] as Project[], already: [] as Project[], skipped: [] as Array<{ path: string; reason: string }> };
    for (const path of new Set(paths)) {
      const e = byPath.get(path);
      if (!e) { out.skipped.push({ path, reason: "Not in Yantra's project list" }); continue; }
      const held = this.d.projects.findByPath(path);
      if (held) { out.already.push(held); continue; }
      if (!isAbsolute(path) || !isDir(path)) { out.skipped.push({ path, reason: 'Folder missing' }); continue; }
      try {
        out.added.push(this.d.projects.create({ path, name: e.name }));
      } catch (err) {
        this.d.log(`yantra: adding ${path} failed`, err);
        out.skipped.push({ path, reason: err instanceof Error ? err.message : String(err) });
      }
    }
    this.d.log(`yantra: added ${out.added.length}, already ${out.already.length}, skipped ${out.skipped.length}`);
    return out;
  }
}

export function registerYantraImport(server: Pick<RpcServer, 'handle'>, deps: YantraImportDeps): YantraImport {
  const y = new YantraImport(deps);
  server.handle('yantra.detect', () => y.detect());
  server.handle('yantra.projects', () => y.projects());
  server.handle('yantra.add', (p) => y.add(p.paths));
  return y;
}

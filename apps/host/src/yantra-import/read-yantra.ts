/**
 * IDX-114 (temporary): reads Yantra's project list. READ-ONLY by construction: this file only ever calls `readFile` on
 * Yantra's two JSON state files (never write, rename, unlink, mkdir or an open-for-write), and never looks inside a
 * project folder. A file that fails to parse (Yantra mid-rewrite) is read from its newest backup instead.
 */
import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { YANTRA_IMPORT } from '@idx/protocol/config';

export interface YantraEntry {
  path: string;
  /** Rahul's label (Yantra's displayName for the project, else its library name, else the folder name). */
  name: string;
  sandbox: boolean;
  lastOpenedAt?: number | undefined;
}

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined);
const time = (v: unknown): number | undefined => {
  const t = typeof v === 'number' ? v : typeof v === 'string' ? Date.parse(v) : Number.NaN;
  return Number.isFinite(t) && t > 0 ? Math.round(t) : undefined;
};

async function readJson(dir: string, file: string): Promise<unknown> {
  for (const name of [file, `${file}${YANTRA_IMPORT.backupSuffix}`]) {
    try {
      return JSON.parse(await readFile(join(dir, name), 'utf8')) as unknown;
    } catch {
      /* absent or mid-write: try the backup */
    }
  }
  return undefined;
}

/** Yantra's project library (sandboxes included), most recently opened first; `undefined` when it can't be read. */
export async function readYantraProjects(dataDir: string): Promise<YantraEntry[] | undefined> {
  const [library, state] = await Promise.all([readJson(dataDir, YANTRA_IMPORT.libraryFile), readJson(dataDir, YANTRA_IMPORT.stateFile)]);
  if (!Array.isArray(library)) return undefined;
  const live = isObj(state) && isObj(state.projects) ? state.projects : {};
  const out = new Map<string, YantraEntry>();
  for (const e of library) {
    if (!isObj(e)) continue;
    const path = str(e.normalizedPath);
    if (!path || out.has(path)) continue;
    const open = live[path];
    out.set(path, {
      path,
      name: str(isObj(open) ? open.displayName : undefined) ?? str(e.name) ?? basename(path),
      sandbox: e.isSandbox === true,
      lastOpenedAt: time(e.lastOpenedAt),
    });
  }
  return [...out.values()].sort((a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0));
}

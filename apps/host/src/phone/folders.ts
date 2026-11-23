import { existsSync, lstatSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { PHONE_REMOTE } from '@idx/protocol/config';
import type { PhoneFolder } from '@idx/protocol/schemas';
import { LINK_SYSTEM_ROOTS, realFolder, safeLinkTarget, within } from '@idx/protocol/safe-path';

/** Folders of the home directory that never hold code (macOS). */
const SKIP_IN_HOME = new Set(['Applications', 'Desktop', 'Documents', 'Downloads', 'Library', 'Movies', 'Music', 'Pictures', 'Public']);

/**
 * IDX-624: the folders a phone may add as a project: the subfolders of the folders that already hold the user's projects
 * (most-used parents first), minus the ones that already are projects. Never the whole disk, never hidden folders.
 */
export function listPhoneFolders(projectPaths: readonly string[], home: string, systemRoots: readonly string[] = LINK_SYSTEM_ROOTS): PhoneFolder[] {
  const { maxParents, maxFolders } = PHONE_REMOTE.folders;
  const counts = new Map<string, number>();
  for (const p of projectPaths) {
    const parent = dirname(p);
    if (parent === '/' || parent === dirname(home)) continue;
    counts.set(parent, (counts.get(parent) ?? 0) + 1);
  }
  const parents = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, maxParents).map(([parent]) => parent);
  const taken = new Set(projectPaths);
  const out: PhoneFolder[] = [];
  for (const parent of parents) {
    let names: string[];
    try {
      names = readdirSync(parent);
    } catch {
      continue;
    }
    for (const name of names) {
      if (name.startsWith('.') || (parent === home && SKIP_IN_HOME.has(name))) continue;
      const path = join(parent, name);
      if (taken.has(path)) continue;
      try {
        // IDX-1366: a link is offered when it lands beside the folders it is listed with, or on other code such as an external drive
        // (review P-5: a security fix keeps that ability). One to `/`, home, this parent or above, a system, hidden or app-data
        // folder is never offered.
        if (lstatSync(path).isSymbolicLink()) {
          const target = realpathSync(path);
          const base = realFolder(parent);
          if (!within(base, target) && !safeLinkTarget(target, [base], realFolder(home), systemRoots)) continue;
        }
        const st = statSync(path);
        if (!st.isDirectory()) continue;
        out.push({ path, name, parent: basename(parent), git: existsSync(join(path, '.git')), modifiedAt: Math.round(st.mtimeMs) });
      } catch {
        // unreadable: not offered
      }
    }
  }
  return out.sort((a, b) => b.modifiedAt - a.modifiedAt).slice(0, maxFolders);
}

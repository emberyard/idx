import { copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, readdirSync, realpathSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { appIdentity } from '@idx/protocol/config';

export class CopyStableError extends Error {}

/**
 * IDX-1113: copy the stable data folder into the nightly folder. Copies only. Never renames or deletes the source.
 * Refuses when the two folders are the same, nested, or the destination is not the nightly data folder.
 * A symlink is judged by its real path, so a link named like the nightly folder cannot point into the stable one.
 */
/** Canonical path. A missing dest still canonicalises its parent, so a symlink dest is not hidden by its link path. */
function canonical(p: string): string {
  const abs = resolve(p).replace(/[/\\]+$/, '');
  try { return realpathSync(abs); } catch {
    try { return join(realpathSync(dirname(abs)), basename(abs)); } catch { return abs; }
  }
}

export function assertCopyStable(source: string, dest: string): { source: string; dest: string } {
  const from = canonical(source);
  const to = canonical(dest);
  const nightlyName = appIdentity('nightly').dataDirName;
  const stableName = appIdentity('prod').dataDirName;
  if (from === to || from.startsWith(to + sep) || to.startsWith(from + sep)) {
    throw new CopyStableError('Source and destination must be separate folders');
  }
  if (!from.endsWith(`${sep}${stableName}`)) throw new CopyStableError(`Source must be the ${stableName} folder`);
  if (!to.endsWith(`${sep}${nightlyName}`)) throw new CopyStableError(`Destination must be the ${nightlyName} folder`);
  if (!existsSync(from)) throw new CopyStableError('Stable data folder does not exist');
  return { source: from, dest: to };
}

/** Copy every entry. Existing destination files are left in place unless `replace` is set, and even then the source is never moved. */
export function copyStableData(source: string, dest: string, replace = false): { copied: string[]; kept: string[] } {
  const plan = assertCopyStable(source, dest);
  mkdirSync(plan.dest, { recursive: true });
  const copied: string[] = [];
  const kept: string[] = [];
  for (const name of readdirSync(plan.source)) {
    const from = join(plan.source, name);
    const to = join(plan.dest, name);
    if (existsSync(to) && !replace) { kept.push(name); continue; }
    if (lstatSync(from).isSymbolicLink()) {
      let target: string;
      try { target = realpathSync(from); } catch { throw new CopyStableError(`${name} is a broken link`); }
      if (lstatSync(target).isDirectory()) throw new CopyStableError(`${name} is a linked folder`);
      // cpSync refuses a symlink unless recursive is set, and then it would copy a linked folder. copyFile follows a file link.
      copyFileSync(from, to);
      copied.push(name);
      continue;
    }
    cpSync(from, to, { recursive: true, dereference: false });
    copied.push(name);
  }
  if (!existsSync(plan.source)) throw new CopyStableError('Stable data folder disappeared during the copy');
  return { copied, kept };
}

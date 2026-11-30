import { chmodSync, copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readlinkSync, realpathSync, renameSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { DATA_PERMISSIONS, appIdentity } from '@idx/protocol/config';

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

const BACKUP_RE = /^idx-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(\d{3})Z-[a-z-]+-v\d+\.db$/;

/** Newest stable backup (name and time from the name), or null. Lists the folder only. */
export function newestStableBackup(names: readonly string[]): { name: string; at: number } | null {
  let best: { name: string; at: number } | null = null;
  for (const name of names) {
    const m = BACKUP_RE.exec(name);
    if (!m) continue;
    const at = Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!, +m[7]!);
    if (!best || at > best.at) best = { name, at };
  }
  return best;
}

/**
 * Is the stable app open? Electron keeps `SingletonLock` as a symlink to `<host>-<pid>` while it runs. Reads the link only.
 * Unknown (a link we cannot read) counts as open, so the copy then takes the backup, never the live database.
 */
export function stableAppOpen(stableDir: string, alive: (pid: number) => boolean): boolean {
  const lock = join(stableDir, 'SingletonLock');
  let target: string;
  try { target = readlinkSync(lock); } catch (err) { return (err as NodeJS.ErrnoException).code !== 'ENOENT'; }
  const pid = Number(/-(\d+)$/.exec(target)?.[1]);
  return !Number.isFinite(pid) || pid <= 0 ? true : alive(pid);
}

export interface SeedResult { source: 'backup' | 'live'; name: string; at: number; files: string[]; setAside: string | null }

/**
 * IDX-1113 (21 Nov): bring the stable app's projects, chats and settings into Nightly, one way.
 * - The stable folder is only read: files are copied byte for byte, no database is opened there, nothing is created there.
 * - Stable app open: the database comes from its newest backup (a finished, consistent file). Closed: from idx.db (+ its -wal).
 * - What Nightly had before is moved into `replaced-<stamp>/` inside the Nightly folder, never deleted.
 */
export function seedFromStable(source: string, dest: string, o: { now: number; alive: (pid: number) => boolean; settingsFiles: readonly string[] }): SeedResult {
  const plan = assertCopyStable(source, dest);
  const open = stableAppOpen(plan.source, o.alive);
  let from: string[];
  let name: string;
  let at: number;
  let kind: SeedResult['source'];
  if (open) {
    let names: string[] = [];
    try { names = readdirSync(join(plan.source, 'backups')); } catch { /* none */ }
    const b = newestStableBackup(names);
    if (!b) throw new CopyStableError('The stable app is open and has no backup yet. Quit it once, then copy again.');
    from = [join(plan.source, 'backups', b.name)];
    name = b.name; at = b.at; kind = 'backup';
  } else {
    const db = join(plan.source, 'idx.db');
    if (!existsSync(db)) throw new CopyStableError('The stable app has no chats database yet.');
    from = [db, ...(existsSync(`${db}-wal`) ? [`${db}-wal`] : [])];
    name = 'idx.db'; at = statSync(db).mtimeMs; kind = 'live';
  }
  mkdirSync(plan.dest, { recursive: true, mode: DATA_PERMISSIONS.dirMode });
  const stamp = new Date(o.now).toISOString().replace(/[-:.]/g, '');
  const aside = join(plan.dest, `replaced-${stamp}`);
  let setAside: string | null = null;
  const moveAside = (file: string): void => {
    const p = join(plan.dest, file);
    if (!existsSync(p)) return;
    mkdirSync(aside, { recursive: true, mode: DATA_PERMISSIONS.dirMode });
    renameSync(p, join(aside, file));
    setAside = aside;
  };
  for (const side of ['idx.db', 'idx.db-wal', 'idx.db-shm', 'db-marker.json', ...o.settingsFiles]) moveAside(side);
  // Copy to a temporary name first, then rename, so a half copy is never opened as the chats database.
  const tmp = join(plan.dest, `idx.db.seeding-${stamp}`);
  copyFileSync(from[0]!, tmp);
  if (from[1]) copyFileSync(from[1], `${tmp}-wal`);
  if (from[1]) renameSync(`${tmp}-wal`, join(plan.dest, 'idx.db-wal'));
  renameSync(tmp, join(plan.dest, 'idx.db'));
  chmodSync(join(plan.dest, 'idx.db'), DATA_PERMISSIONS.fileMode);
  const files = ['idx.db'];
  for (const f of o.settingsFiles) {
    const p = join(plan.source, f);
    try { if (!lstatSync(p).isFile()) continue; } catch { continue; }
    copyFileSync(p, join(plan.dest, f));
    files.push(f);
  }
  if (!existsSync(plan.source)) throw new CopyStableError('Stable data folder disappeared during the copy');
  return { source: kind, name, at, files, setAside };
}

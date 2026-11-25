import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, sep } from 'node:path';
import { SYNCED_FOLDER, type SyncedFolderInfo } from '@idx/protocol/config-db-safety';

/**
 * IDX-1444: is the data folder in a place that copies or shares files behind SQLite's back? iCloud Drive, Dropbox,
 * Google Drive, OneDrive and Box sync the file while it is open (a half-copied -wal next to an older idx.db is a damaged
 * database), and on a network volume the instance lock (fcntl) and WAL's shared memory do not hold across machines.
 * Reads only: the real path, the mount table, and whether a few known folders exist. Never throws.
 */

export interface Mount { point: string; type: string }

const under = (path: string, root: string): boolean => path === root || path.startsWith(root.endsWith(sep) ? root : root + sep);

/** Pure: which service, if any, holds `real` (an already resolved path). */
export function classifySyncedPath(real: string, o: { home: string; mounts: readonly Mount[]; exists: (p: string) => boolean }): Pick<SyncedFolderInfo, 'service' | 'network'> | null {
  const S = SYNCED_FOLDER;
  const icloud = join(o.home, ...S.icloudRoot);
  if (under(real, icloud)) return { service: S.services.icloud, network: false };
  const cloudStorage = join(o.home, ...S.cloudStorageRoot);
  if (under(real, cloudStorage)) {
    const first = real.slice(cloudStorage.length + 1).split(sep)[0] ?? '';
    const hit = S.providers.find((p) => first.startsWith(p.prefix));
    return { service: hit ? hit.service : S.services.other, network: false };
  }
  for (const p of S.providers) for (const name of p.homeFolders) if (under(real, join(o.home, name))) return { service: p.service, network: false };
  // iCloud "Desktop & Documents Folders": ~/Desktop and ~/Documents are synced when iCloud Drive holds a folder of the same name.
  for (const name of S.icloudDesktopFolders) if (under(real, join(o.home, name)) && o.exists(join(icloud, ...S.icloudDrive, name))) return { service: S.services.icloud, network: false };
  // The deepest mount point that holds the path decides its file system.
  const mount = [...o.mounts].filter((m) => under(real, m.point)).sort((a, b) => b.point.length - a.point.length)[0];
  if (mount && (S.networkTypes as readonly string[]).includes(mount.type.toLowerCase())) return { service: S.services.network, network: true };
  return null;
}

/** `/dev/disk3s1 on /System/Volumes/Data (apfs, local, journaled)` and `//me@nas/share on /Volumes/share (smbfs, nodev)` → point + type. */
export function parseMounts(text: string): Mount[] {
  const out: Mount[] = [];
  for (const line of text.split('\n')) {
    const m = / on (.+) \(([^,)]+)[,)]/.exec(line);
    if (m) out.push({ point: m[1]!, type: m[2]!.trim() });
  }
  return out;
}

function readMounts(): Mount[] {
  if (process.platform !== 'darwin') return [];
  try { return parseMounts(execFileSync('/sbin/mount', [], { encoding: 'utf8', timeout: SYNCED_FOLDER.mountTimeoutMs })); } catch { return []; }
}

/** The data folder's place when it is synced or on a network volume, else null. */
export function syncedDataFolder(dataDir: string, o: { home?: string; mounts?: readonly Mount[] } = {}): SyncedFolderInfo | null {
  let real = dataDir;
  try { real = realpathSync(dataDir); } catch { /* not made yet: judge the path as given */ }
  let home = o.home ?? homedir();
  try { home = realpathSync(home); } catch { /* keep as given */ }
  let linked = false;
  try { linked = lstatSync(dataDir).isSymbolicLink(); } catch { /* none */ }
  const hit = classifySyncedPath(real, { home, mounts: o.mounts ?? readMounts(), exists: existsSync });
  return hit ? { ...hit, realPath: real, linked } : null;
}

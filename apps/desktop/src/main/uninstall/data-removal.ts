import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { isAbsolute, join, normalize, sep } from 'node:path';
import { DATA_REMOVAL } from '@idx/protocol/config-desktop';
import type { DataPlan } from '../../shared/bridge';

/**
 * IDX-51: "Remove all IDX data…". Every place IDX writes on disk (docs/uninstall.md has the sources): the data folder
 * (userData: idx.db, logs, sandboxes, turn snapshots, caches, screenshots, secrets.key, Chromium storage incl. the
 * per-project browser partitions), the Library items macOS and the updater keep per bundle id, and the safeStorage
 * Keychain item. The app bundle is left alone. Deletion runs in a detached shell after IDX has quit, so nothing
 * holds the database open and nothing re-creates a file on the way out.
 */
export interface DataIdentity {
  home: string;
  /** userData (resolveDataDir); can be IDX_DATA_DIR. */
  dataDir: string;
  appId: string;
  productName: string;
  /** The flavour's default data-folder name (`IDX`, `IDX-dev`). */
  dataDirName: string;
}

export interface Bins { sh: string; security: string; defaults: string }

export class UnsafeDataPathError extends Error {}

/** The exact list removal acts on. `exists` is filled by the caller (fs), so this stays pure. */
export function dataPlan(id: DataIdentity, exists: (p: string) => boolean = existsSync): DataPlan {
  const fill = (p: string) => p.replaceAll('{appId}', id.appId).replaceAll('{productName}', id.productName)
    .replaceAll('{updaterCacheDir}', DATA_REMOVAL.updaterCacheDir);
  const items = [
    { path: id.dataDir, label: 'Data folder: chats, sandboxes, settings, logs, browser data' },
    ...DATA_REMOVAL.libraryPaths.map((l) => ({ path: join(id.home, fill(l.path)), label: l.label })),
  ];
  for (const item of items) assertRemovable(item.path, id);
  return {
    productName: id.productName,
    paths: items.map((i) => ({ ...i, exists: exists(i.path) })),
    keychain: { service: DATA_REMOVAL.keychainService(id.productName), account: DATA_REMOVAL.keychainAccount(id.productName) },
  };
}

/**
 * Refuses anything that is not clearly an IDX path: relative, `..`, the home folder or a parent of it, or a path that
 * names neither the product, the bundle id nor the updater cache. A wrong IDX_DATA_DIR must never become `rm -rf ~`.
 */
export function assertRemovable(p: string, id: DataIdentity): void {
  const trim = (x: string) => (x.length > 1 ? x.replace(/\/+$/, '') : x);
  const n = trim(normalize(p));
  const home = trim(normalize(id.home));
  if (!isAbsolute(p) || n !== trim(p) || p.split(sep).includes('..')) throw new UnsafeDataPathError(`not a plain absolute path: ${p}`);
  if (n === '/' || n === home || home.startsWith(n + sep)) throw new UnsafeDataPathError(`refusing to remove ${p}`);
  const leaf = (n.split(sep).at(-1) ?? '').toLowerCase();
  const ours = [id.productName, id.dataDirName, id.appId, DATA_REMOVAL.updaterCacheDir].some((k) => leaf.includes(k.toLowerCase()));
  if (!ours) throw new UnsafeDataPathError(`not an ${id.productName} path: ${p}`);
}

const q = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;

/**
 * The detached cleanup: waits for `pid` (IDX's main process) to exit, gives up without deleting anything if it is
 * still alive after DATA_REMOVAL.quitWaitSeconds (the user cancelled the quit), then removes the paths, the
 * preferences domain (cfprefsd caches it) and every Keychain item with the IDX service name.
 */
export function cleanupScript(plan: DataPlan, o: { pid: number; appId: string; bins?: Bins; quitWaitSeconds?: number }): string {
  const bins = o.bins ?? DATA_REMOVAL.bins;
  const polls = Math.ceil((o.quitWaitSeconds ?? DATA_REMOVAL.quitWaitSeconds) / DATA_REMOVAL.pollSeconds);
  return [
    'set -u',
    `n=0; while kill -0 ${o.pid} 2>/dev/null; do n=$((n+1)); [ "$n" -gt ${polls} ] && exit 3; sleep ${DATA_REMOVAL.pollSeconds}; done`,
    `${q(bins.defaults)} delete ${q(o.appId)} >/dev/null 2>&1`,
    ...plan.paths.map((p) => `rm -rf -- ${q(p.path)}`),
    `i=0; while [ "$i" -lt ${DATA_REMOVAL.keychainMaxItems} ] && ${q(bins.security)} delete-generic-password -s ${q(plan.keychain.service)} >/dev/null 2>&1; do i=$((i+1)); done`,
    'exit 0',
  ].join('\n');
}

/** Starts the cleanup detached (it outlives IDX). Returns the child pid; the caller then quits the app. */
export function startCleanup(script: string, bins: Bins = DATA_REMOVAL.bins, spawnFn: typeof spawn = spawn): number | undefined {
  const child = spawnFn(bins.sh, ['-c', script], { detached: true, stdio: 'ignore' });
  child.unref();
  return child.pid;
}

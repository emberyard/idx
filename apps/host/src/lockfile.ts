import { chmodSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import Database from 'better-sqlite3';
import { HOST_LOCKFILE_MODE, PRODUCT_NAME } from '@idx/protocol/config';
import { HostLock } from '@idx/protocol/schemas';

export class HostAlreadyRunningError extends Error {
  /** The lock on disk, or null when this process has reserved the data dir but not written host.json yet. */
  readonly lock: HostLock | null;
  constructor(lock: HostLock | null, why?: string) {
    super(why ?? (lock
      ? `${PRODUCT_NAME} host already running (pid ${lock.pid}, port ${lock.port})`
      : `${PRODUCT_NAME} host already starting in this process`));
    this.name = 'HostAlreadyRunningError';
    this.lock = lock;
  }
}

/**
 * Lockfiles this process currently holds: path → the identity of the lock we wrote (null = reserved, not yet written).
 * A same-pid lock is only "ours" if it is in here; otherwise it is stale. IDX-1334: the identity is pid + port + start time, not the
 * token (the lockfile no longer carries the full token).
 */
const held = new Map<string, string | null>();
const identity = (lock: HostLock): string => `${lock.pid}:${lock.port}:${String(lock.startedAt)}:${lock.token ?? ''}:${lock.bridgeToken ?? ''}`;

export function readLock(file: string): HostLock | null {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    // Unreadable is not "no lock": replacing it could take over a live host whose lock we failed to read.
    if (code === 'EACCES' || code === 'EPERM') throw new HostAlreadyRunningError(null, `${PRODUCT_NAME} host lock file cannot be read (${code})`);
    return null;
  }
  try {
    const parsed = HostLock.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch {
    return null; // torn or corrupt JSON
  }
}

export function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * Throws when a live host holds `file`: any live pid on disk (a same-pid lock counts only if this
 * process currently holds it), or a reservation/lock held by this process.
 */
export function assertNoLiveHost(file: string, alive: (pid: number) => boolean = isPidAlive): void {
  const existing = readLock(file);
  if (held.has(file)) throw new HostAlreadyRunningError(existing);
  if (existing && existing.pid !== process.pid && alive(existing.pid)) throw new HostAlreadyRunningError(existing);
}

/**
 * IDX-1334: the OS-level claim on a data folder, held for the host's whole life: an exclusive SQLite lock (fcntl) on `<data>/host.lock`, taken
 * before idx.db is opened. The OS drops it when the process dies, however it dies, so a crashed host never blocks the next one; a second live
 * host cannot take it and stops with a plain message. host.json can be lost, unreadable or rewritten by an older build; this cannot.
 */
export const INSTANCE_LOCK_FILE = 'host.lock';
const instances = new Map<string, Database.Database>();

export function takeInstanceLock(root: string): void {
  if (instances.has(root)) throw new HostAlreadyRunningError(null);
  const file = join(root, INSTANCE_LOCK_FILE);
  const db = new Database(file, { timeout: 0 });
  try {
    db.pragma('locking_mode = EXCLUSIVE');
    db.exec('BEGIN EXCLUSIVE');
  } catch {
    db.close();
    throw new HostAlreadyRunningError(null, `Another ${PRODUCT_NAME} host already has this data folder open (${root}). This one stops so the two never share the database.`);
  }
  try { chmodSync(file, HOST_LOCKFILE_MODE); } catch { /* best effort */ }
  instances.set(root, db);
}

export function releaseInstanceLock(root: string): void {
  const db = instances.get(root);
  instances.delete(root);
  try { db?.close(); } catch { /* already closed */ }
}

/** Claims `file` for this process before anything is opened; pair with `writeLock` then `releaseLock`. Also takes the folder's OS lock. */
export function reserveLock(file: string, alive: (pid: number) => boolean = isPidAlive): void {
  if (held.has(file)) throw new HostAlreadyRunningError(readLock(file));
  // IDX-1420: the OS lock is the proof. Taken first: when it is free, a host.json written by a build that takes it (it has `bridgeToken`)
  // names no live host, even if its pid is alive now (pids are reused after a crash or a restart). Only an older build's lock (no
  // `bridgeToken`; it never took the OS lock) still falls back to the pid check.
  takeInstanceLock(dirname(file));
  try {
    assertNoLiveHost(file, (pid) => (readLock(file)?.bridgeToken !== undefined ? false : alive(pid)));
  } catch (err) {
    releaseInstanceLock(dirname(file));
    throw err;
  }
  held.set(file, null);
}

export function writeLock(file: string, lock: HostLock, alive: (pid: number) => boolean = isPidAlive): void {
  const reservedByCaller = held.has(file) && held.get(file) === null;
  if (!reservedByCaller) assertNoLiveHost(file, alive);
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(lock), { mode: HOST_LOCKFILE_MODE });
  renameSync(tmp, file);
  held.set(file, identity(lock));
}

/** Drops this process's claim and removes host.json only if it is still the exact lock we wrote. */
export function releaseLock(file: string): void {
  const mine = held.get(file);
  const reserved = held.has(file);
  held.delete(file);
  if (reserved) releaseInstanceLock(dirname(file));
  if (!mine) return;
  try {
    const onDisk = readLock(file);
    if (onDisk && identity(onDisk) === mine) rmSync(file, { force: true });
  } catch { /* unreadable: do not delete a lock we cannot identify */ }
}

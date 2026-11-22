import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { HOST_LOCKFILE_MODE, PRODUCT_NAME } from '@idx/protocol/config';
import { HostLock } from '@idx/protocol/schemas';

export class HostAlreadyRunningError extends Error {
  /** The lock on disk, or null when this process has reserved the data dir but not written host.json yet. */
  readonly lock: HostLock | null;
  constructor(lock: HostLock | null) {
    super(lock
      ? `${PRODUCT_NAME} host already running (pid ${lock.pid}, port ${lock.port})`
      : `${PRODUCT_NAME} host already starting in this process`);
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
  try {
    const parsed = HostLock.safeParse(JSON.parse(readFileSync(file, 'utf8')));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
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

/** Claims `file` for this process before anything is opened; pair with `writeLock` then `releaseLock`. */
export function reserveLock(file: string, alive: (pid: number) => boolean = isPidAlive): void {
  assertNoLiveHost(file, alive);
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
  held.delete(file);
  const onDisk = readLock(file);
  if (mine && onDisk && identity(onDisk) === mine) rmSync(file, { force: true });
}

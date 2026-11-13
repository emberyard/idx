import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { HOST_LOCKFILE_MODE, PRODUCT_NAME } from '@idx/protocol/config';
import { HostLock } from '@idx/protocol/schemas';

export class HostAlreadyRunningError extends Error {
  /** The lock on disk, or null when this process has reserved the data dir but not written host.json yet. */
  readonly lock: HostLock | null;
  constructor(lock: HostLock | null, detail?: string) {
    super(detail ?? (lock
      ? `${PRODUCT_NAME} host already running (pid ${lock.pid}, port ${lock.port})`
      : `${PRODUCT_NAME} host already starting in this process`));
    this.name = 'HostAlreadyRunningError';
    this.lock = lock;
  }
}

/**
 * Lockfiles this process currently holds: path → token we wrote (null = reserved, not yet written).
 * A same-pid lock is only "ours" if it is in here; otherwise it is stale.
 */
const held = new Map<string, string | null>();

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
  held.set(file, lock.token);
}

/** Drops this process's claim and removes host.json only if it is still the exact lock we wrote. */
export function releaseLock(file: string): void {
  const token = held.get(file);
  held.delete(file);
  if (!token) return;
  try {
    if (readLock(file)?.token === token) rmSync(file, { force: true });
  } catch { /* unreadable: do not delete a lock we cannot identify */ }
}

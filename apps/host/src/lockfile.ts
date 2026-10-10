import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { PRODUCT_NAME } from '@idx/protocol/config';
import { HostLock } from '@idx/protocol/schemas';

export class HostAlreadyRunningError extends Error {
  readonly lock: HostLock;
  constructor(lock: HostLock) {
    super(`${PRODUCT_NAME} host already running (pid ${lock.pid}, port ${lock.port})`);
    this.name = 'HostAlreadyRunningError';
    this.lock = lock;
  }
}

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

export function assertNoLiveHost(file: string, alive: (pid: number) => boolean = isPidAlive): void {
  const existing = readLock(file);
  if (existing && existing.pid !== process.pid && alive(existing.pid)) throw new HostAlreadyRunningError(existing);
}

export function writeLock(file: string, lock: HostLock, alive: (pid: number) => boolean = isPidAlive): void {
  assertNoLiveHost(file, alive);
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(lock), { mode: 0o600 });
  renameSync(tmp, file);
}

export function releaseLock(file: string): void {
  if (readLock(file)?.pid === process.pid) rmSync(file, { force: true });
}

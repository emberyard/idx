import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { HostAlreadyRunningError, assertNoLiveHost, isPidAlive, readLock, releaseLock, writeLock } from '../src/lockfile.js';

const dir = mkdtempSync(join(tmpdir(), 'idx-lock-'));
const file = join(dir, 'host.json');
const lock = (pid: number) => ({ pid, port: 4100, token: 'x'.repeat(64), version: '0.1.0', protocol: 1, startedAt: 1 });
afterEach(() => rmSync(file, { force: true }));

describe('lockfile', () => {
  it('writes atomically with 0600 and reads back', () => {
    writeLock(file, lock(process.pid));
    expect(readLock(file)).toEqual(lock(process.pid));
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  it('treats missing or corrupt files as no lock', () => {
    expect(readLock(file)).toBeNull();
    writeFileSync(file, '{nope');
    expect(readLock(file)).toBeNull();
  });

  it('refuses when another live host holds the lock, overwrites stale ones', () => {
    writeFileSync(file, JSON.stringify(lock(999_999)));
    expect(() => assertNoLiveHost(file, () => true)).toThrow(HostAlreadyRunningError);
    writeLock(file, lock(process.pid), () => false);
    expect(readLock(file)?.pid).toBe(process.pid);
  });

  it('releases only its own lock', () => {
    writeFileSync(file, JSON.stringify(lock(999_999)));
    releaseLock(file);
    expect(existsSync(file)).toBe(true);
    writeLock(file, lock(process.pid), () => false);
    releaseLock(file);
    expect(existsSync(file)).toBe(false);
  });

  it('detects liveness of this process', () => {
    expect(isPidAlive(process.pid)).toBe(true);
  });
});

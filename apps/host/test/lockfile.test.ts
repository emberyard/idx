import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { HostAlreadyRunningError, assertNoLiveHost, isPidAlive, readLock, releaseLock, reserveLock, writeLock } from '../src/lockfile.js';

const dir = mkdtempSync(join(tmpdir(), 'idx-lock-'));
const file = join(dir, 'host.json');
const lock = (pid: number) => ({ pid, port: 4100, token: 'x'.repeat(64), version: '0.1.0', protocol: 1, startedAt: 1 });
afterEach(() => { releaseLock(file); rmSync(file, { force: true }); });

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

  it('treats a lock this process holds as live, but a same-pid lock it does not hold as stale', () => {
    writeLock(file, lock(process.pid));
    expect(() => assertNoLiveHost(file)).toThrow(HostAlreadyRunningError);
    releaseLock(file);
    writeFileSync(file, JSON.stringify(lock(process.pid)));
    expect(() => assertNoLiveHost(file)).not.toThrow();
  });

  it('a reservation blocks a second claim before host.json exists', () => {
    reserveLock(file);
    expect(() => reserveLock(file)).toThrow(HostAlreadyRunningError);
    releaseLock(file);
    expect(() => reserveLock(file)).not.toThrow();
  });

  it('IDX-1420: a host.json from a lock-taking build whose pid is alive but whose OS lock is free is stale (pid reused): start goes on', () => {
    // pid 1 (launchd) is always alive and is never an IDX host.
    writeFileSync(file, JSON.stringify({ ...lock(1), bridgeToken: 'b'.repeat(64) }));
    expect(() => reserveLock(file)).not.toThrow();
    releaseLock(file);
  });

  it('IDX-1420: an older build\'s host.json (no bridgeToken, never took the OS lock) with a live pid still blocks', () => {
    writeFileSync(file, JSON.stringify(lock(1)));
    expect(() => reserveLock(file)).toThrow(HostAlreadyRunningError);
    // the refused start leaves the OS lock free
    rmSync(file, { force: true });
    expect(() => reserveLock(file)).not.toThrow();
    releaseLock(file);
  });

  it('release does not delete a lock someone else rewrote', () => {
    writeLock(file, lock(process.pid));
    writeFileSync(file, JSON.stringify({ ...lock(process.pid), token: 'y'.repeat(64) }));
    releaseLock(file);
    expect(existsSync(file)).toBe(true);
  });
});


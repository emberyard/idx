import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { keepAliveCode, killTracked, track } from '../../../scripts/live/fake-lifeline.mjs';
import { HostAlreadyRunningError, INSTANCE_LOCK_FILE, releaseLock, reserveLock } from '../src/lockfile.js';

/**
 * IDX-1334: one host per data folder at the OS level. A host takes an exclusive lock on <data>/host.lock before idx.db is opened and holds
 * it for life. Another PROCESS that holds it (here a plain node child, as a second host would) makes reserveLock refuse with a plain message;
 * once that process dies, however it dies, the lock is free again.
 */
const req = createRequire(import.meta.url);
const sqlite = req.resolve('better-sqlite3');
const dirs: string[] = [];
afterEach(() => { killTracked(); for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); }); // ticket 1377: no holder outlives its test

/** A child process that takes the same OS lock, says "held", and keeps it until killed. */
function holder(dir: string): Promise<{ kill: () => Promise<void> }> {
  const code = keepAliveCode(`const D = require(${JSON.stringify(sqlite)}); const db = new D(${JSON.stringify(join(dir, INSTANCE_LOCK_FILE))}, { timeout: 0 }); db.pragma('locking_mode = EXCLUSIVE'); db.exec('BEGIN EXCLUSIVE'); console.log('held');`);
  const child = track(spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'ignore'] }));
  return new Promise((resolve, reject) => {
    child.stdout.on('data', (b: Buffer) => { if (b.toString().includes('held')) resolve({ kill: () => new Promise<void>((r) => { child.once('exit', () => r()); child.kill('SIGKILL'); }) }); });
    child.once('exit', (c) => reject(new Error(`holder exited ${String(c)}`)));
  });
}

describe('IDX-1334 OS-level single host per data folder', () => {
  it('a folder another process holds is refused with a plain message; after that process is SIGKILLed it is free', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-instance-'));
    dirs.push(dir);
    const file = join(dir, 'host.json');
    const h = await holder(dir);
    let err: unknown;
    try { reserveLock(file); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(HostAlreadyRunningError);
    expect(String((err as Error).message)).toMatch(/already has this data folder open/);
    await h.kill();
    expect(() => reserveLock(file)).not.toThrow();
    releaseLock(file);
  });

  it('while this process holds it, a second process cannot take it; releasing frees it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-instance-'));
    dirs.push(dir);
    const file = join(dir, 'host.json');
    reserveLock(file);
    await expect(holder(dir)).rejects.toThrow(/holder exited/);
    releaseLock(file);
    const h = await holder(dir);
    await h.kill();
  });
});

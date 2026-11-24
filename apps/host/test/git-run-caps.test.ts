import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { reportedMissing, runHostCommand, takeCapped } from '../src/git/git-run.js';

describe('takeCapped', () => {
  it('copies only the bytes it keeps and ignores a chunk once full', () => {
    const chunk = Buffer.alloc(1_000_000, 0x61);
    const out = takeCapped(Buffer.alloc(0), chunk, 8);
    expect(out.toString()).toBe('aaaaaaaa');
    expect(out.length).toBe(8);
    // A view of the whole chunk (concat then subarray) would keep the million-byte buffer alive.
    expect(out.buffer).not.toBe(chunk.buffer);
    expect(out.buffer.byteLength).toBeLessThan(64 * 1024);
    expect(takeCapped(out, chunk, 8)).toBe(out);
  });
});

describe('reportedMissing', () => {
  it('is true only when the program itself is absent', () => {
    expect(reportedMissing('/bin/sh', 'ENOENT')).toBe(false);
    expect(reportedMissing('/no/such/git-binary-xyz', 'ENOENT')).toBe(true);
    expect(reportedMissing('/no/such/git-binary-xyz', 'EACCES')).toBe(false);
  });
});

describe('runHostCommand', () => {
  it('a missing working directory is a failed run, not a missing program', async () => {
    const r = await runHostCommand('/bin/sh', ['-c', 'echo hi'], '/no/such/cwd-idx-1196', {}, {}, 2000);
    expect(r.missing).toBe(false);
    expect(r.code).toBe(-1);
  });

  it('a missing program is missing', async () => {
    const r = await runHostCommand('/no/such/git-binary-xyz', ['status'], tmpdir(), {}, {}, 2000);
    expect(r.missing).toBe(true);
  });

  it('a deadline still resolves when a grandchild inherited the pipes', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-git-to-'));
    const pidfile = join(dir, 'pid');
    const pending = runHostCommand('/bin/sh', ['-c', `sleep 30 & echo $! > '${pidfile}'; wait`], dir, {}, { timeoutMs: 400 }, 5000);
    try {
      const r = await Promise.race([
        pending,
        new Promise<never>((_, reject) => { setTimeout(() => reject(new Error('hung')), 3000); }),
      ]);
      expect(r.timedOut).toBe(true);
    } finally {
      try {
        const pid = Number(readFileSync(pidfile, 'utf8'));
        if (pid > 1) process.kill(pid, 'SIGKILL');
      } catch { /* the grandchild is already gone */ }
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

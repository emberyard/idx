import { execFileSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import { children, groupAlive, killGroup, procContext, spawnGroup } from '../src/proc.js';

/** pids of every process in a group (ps), so the test sees grandchildren too. */
const members = (pgid: number): number[] => execFileSync('ps', ['-axo', 'pid=,pgid='], { encoding: 'utf8' })
  .split('\n').map((l) => l.trim().split(/\s+/).map(Number)).filter(([, g]) => g === pgid).map(([p]) => p!);
const until = async (fn: () => boolean, ms = 5000): Promise<boolean> => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (fn()) return true; await new Promise((r) => setTimeout(r, 25)); }
  return fn();
};

describe('IDX-158 spawnGroup', () => {
  const started: number[] = [];
  afterEach(async () => { for (const p of started.splice(0)) await killGroup(p, 200); });

  it('runs the CLI in its own group, tracked with its chat label; kill() takes grandchildren with it', async () => {
    const child = procContext.run({ sessionId: 's-1', kind: 'gemini' }, () => spawnGroup('/bin/sh', ['-c', 'sleep 30 & sleep 30 & wait'], { stdio: 'ignore' }));
    const pid = child.pid!;
    started.push(pid);
    expect(await until(() => members(pid).length === 3)).toBe(true); // sh + two sleeps (the "grandchildren")
    expect(children.get(pid)).toMatchObject({ pid, kind: 'gemini', sessionId: 's-1', file: '/bin/sh' });
    child.kill('SIGTERM');
    expect(await until(() => !groupAlive(pid))).toBe(true);
    expect(members(pid)).toEqual([]);
    expect(await until(() => children.get(pid) === undefined)).toBe(true);
  });

  it('when the leader exits on its own, what it left in its group is swept', async () => {
    // The leader starts a background sleep and exits at once (like gemini's parent dying under its relaunched child).
    const child = spawnGroup('/bin/sh', ['-c', 'sleep 30 & exit 0'], { stdio: 'ignore' });
    const pid = child.pid!;
    started.push(pid);
    expect(await until(() => !groupAlive(pid), 8000)).toBe(true);
    expect(await until(() => children.get(pid) === undefined)).toBe(true);
  });

  it('killGroup escalates to SIGKILL for a group that ignores SIGTERM', async () => {
    const child = spawnGroup('/bin/sh', ['-c', "trap '' TERM; sleep 30 & wait; sleep 30"], { stdio: 'ignore' });
    const pid = child.pid!;
    started.push(pid);
    await until(() => members(pid).length >= 2);
    const t0 = Date.now();
    await killGroup(pid, 300);
    expect(await until(() => !groupAlive(pid))).toBe(true);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(250);
  });
});

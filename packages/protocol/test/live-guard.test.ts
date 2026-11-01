// IDX-776: the live runner must stay small enough for this Mac. Fakes only: no Electron, no real suites.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = new URL('../../../', import.meta.url);
const load = async (name: string) => (await import(new URL(`scripts/live/${name}`, ROOT).href)) as any;
const slots = await load('slots.mjs');
const lock = await load('runner-lock.mjs');
const guard = await load('load-guard.mjs');
const stop = await load('stop-all.mjs');
const LIVE = fileURLToPath(new URL('scripts/live', ROOT));
function fileURLToPath(url: URL) {
  return decodeURIComponent(url.pathname);
}

describe('slot count', () => {
  const conf = 'SLOTS=6\n';
  it('uses the conf when the environment is empty', () => {
    expect(slots.slotCount({}, conf)).toBe(6);
  });
  it('IDX_LIVE_SLOTS and SLOTS both beat the conf', () => {
    expect(slots.slotCount({ IDX_LIVE_SLOTS: '2', SLOTS: '4' }, conf)).toBe(2);
    expect(slots.slotCount({ SLOTS: '3' }, conf)).toBe(3);
    expect(slots.slotCount({ IDX_LIVE_SLOTS: '', SLOTS: '4' }, conf)).toBe(4);
  });
  it('rejects zero and words', () => {
    expect(() => slots.slotCount({ SLOTS: '0' }, conf)).toThrow(/positive number/);
    expect(() => slots.slotCount({ IDX_LIVE_SLOTS: 'many' }, conf)).toThrow(/positive number/);
  });
});

describe('bounded pool', () => {
  it('never has more than the pool size in flight, and keeps input order', async () => {
    let active = 0;
    let peak = 0;
    const results = await slots.runBounded([1, 2, 3, 4, 5], 2, async (n: number) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 20));
      active -= 1;
      return n * 10;
    });
    expect(peak).toBe(2);
    expect(results).toEqual([10, 20, 30, 40, 50]);
  });
});

describe('runner lock', () => {
  it('a second runner is refused with the owner pid', async () => {
    const base = mkdtempSync(join(tmpdir(), 'idx-runner-'));
    const alive = new Set([111]);
    const first = await lock.acquireRunner({ base, pid: 111, queue: false, isAlive: (p: number) => alive.has(p), sleep: async () => {} });
    expect(first.ok).toBe(true);
    const second = await lock.acquireRunner({ base, pid: 222, queue: false, isAlive: (p: number) => alive.has(p), sleep: async () => {} });
    expect(second).toEqual({ ok: false, pid: 111 });
    lock.releaseRunner(base, 111);
    rmSync(base, { recursive: true, force: true });
  });

  it('a lock whose owner is dead is reaped and can be taken', async () => {
    const base = mkdtempSync(join(tmpdir(), 'idx-runner-'));
    mkdirSync(lock.runnerDir(base));
    writeFileSync(join(lock.runnerDir(base), 'owner'), '999999\n');
    expect(lock.reapStaleRunner(base, () => false)).toBeNull();
    const taken = await lock.acquireRunner({ base, pid: 5, queue: false, isAlive: (p: number) => p === 5, sleep: async () => {} });
    expect(taken.ok).toBe(true);
    lock.releaseRunner(base, 5);
    rmSync(base, { recursive: true, force: true });
  });
});

describe('load guard', () => {
  it('waits while load is above the cap, and stops after 60 s above 3x', async () => {
    let t = 0;
    const loads = [20, 20, 40, 40];
    let i = 0;
    await expect(guard.waitForLoad({
      max: 12,
      load: () => loads[Math.min(i++, loads.length - 1)],
      sleep: async (ms: number) => { t += ms; },
      now: () => t,
    })).rejects.toMatchObject({ code: guard.LOAD_ABORT });
    expect(t).toBeGreaterThanOrEqual(60_000);
  });

  it('returns once the load drops to the cap', async () => {
    const loads = [30, 12];
    let i = 0;
    const got = await guard.waitForLoad({
      max: 12,
      load: () => loads[i++],
      sleep: async () => {},
      now: () => 0,
    });
    expect(got).toBe(12);
  });
});

describe('stop-all pids', () => {
  it('kills the owner tree and orphans of this worktree, and nothing else', () => {
    const rows = stop.parsePs(`
  10 1 node select-suites.mjs --run
  11 10 bash live-lock.sh search
  12 11 node search-check.mjs
  20 1 node /tmp/other/app.js
  30 1 node /work/idx/scripts/live/orphan.mjs
  31 30 node /work/idx/scripts/live/child-of-orphan.mjs
`);
    expect(stop.collectStopPids({ ownerPid: 10, rows, worktree: '/work/idx' })).toEqual([10, 11, 12, 30, 31]);
  });
});

describe('live-lock env beats the conf', () => {
  it('SLOTS=3 wins over the conf value of 6', () => {
    const state = mkdtempSync(join(tmpdir(), 'idx-slots-'));
    const out = execFileSync('bash', [join(LIVE, 'live-lock.sh'), '--status'], {
      encoding: 'utf8',
      env: { ...process.env, SLOTS: '3', IDX_LIVE_SLOTS: '', IDX_LIVE_STATE_DIR: state },
    });
    expect(out).toMatch(/slots: 3 /);
    expect(out).not.toMatch(/seq /);
    rmSync(state, { recursive: true, force: true });
  });
});

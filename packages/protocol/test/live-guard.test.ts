// IDX-776: the live runner must stay small enough for this Mac. Fakes only: no Electron, no real suites.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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

  it('a live pid whose command is sleep is not the runner (pid reuse)', () => {
    const kill = () => {};
    expect(lock.pidAlive(4242, { kill, commandOf: () => 'sleep 30' })).toBe(false);
    expect(lock.pidAlive(4242, { kill, commandOf: () => 'node scripts/live/select-suites.mjs --run' })).toBe(true);
    expect(lock.pidAlive(4242, { kill, commandOf: () => 'pnpm live:affected --queue' })).toBe(true);
    expect(lock.pidAlive(4242, { kill, commandOf: () => 'node scripts/live/land.mjs' })).toBe(true);
    expect(lock.pidAlive(4242, { kill, commandOf: () => 'node scripts/live/batch-affected.mjs' })).toBe(true);
    expect(lock.pidAlive(4242, { kill, commandOf: () => 'pnpm live:batch 1 2' })).toBe(true);
    const dead = () => { const err = new Error('gone'); (err as NodeJS.ErrnoException).code = 'ESRCH'; throw err; };
    expect(lock.pidAlive(4242, { kill: dead, commandOf: () => 'node scripts/live/select-suites.mjs' })).toBe(false);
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

  it('names the queue tickets and slot dirs of the pids it killed', () => {
    const owned = stop.pathsForKilledPids({
      queueNames: ['1-100-11', '1-100-99', '0-50-12'],
      slots: [{ name: 'slot-1', pid: 11 }, { name: 'slot-2', pid: 40 }],
      pids: [10, 11, 12],
    });
    expect(owned.tickets).toEqual(['1-100-11', '0-50-12']);
    expect(owned.slots).toEqual(['slot-1']);
  });

  it('removes those tickets and slots after the kill', async () => {
    const base = mkdtempSync(join(tmpdir(), 'idx-stop-'));
    mkdirSync(join(base, 'queue'));
    writeFileSync(join(base, 'queue', '1-1-11'), 'search \n');
    writeFileSync(join(base, 'queue', '1-1-99'), 'other \n');
    mkdirSync(join(base, 'slot-1'));
    writeFileSync(join(base, 'slot-1', 'owner'), '11 search\n');
    mkdirSync(join(base, 'slot-2'));
    writeFileSync(join(base, 'slot-2', 'owner'), '40 keep\n');
    const rows = stop.parsePs('  11 1 bash /work/idx/scripts/live/live-lock.sh search\n');
    await stop.stopAll({
      repo: '/work/idx',
      env: { IDX_LIVE_STATE_DIR: base },
      kill: () => {},
      list: () => rows,
      pause: async () => {},
    });
    expect(existsSync(join(base, 'queue', '1-1-11'))).toBe(false);
    expect(existsSync(join(base, 'queue', '1-1-99'))).toBe(true);
    expect(existsSync(join(base, 'slot-1'))).toBe(false);
    expect(existsSync(join(base, 'slot-2'))).toBe(true);
    rmSync(base, { recursive: true, force: true });
  });
});

describe('live-lock queue pid reuse', () => {
  it('a ticket whose live pid is sleep does not block the next run', async () => {
    const state = mkdtempSync(join(tmpdir(), 'idx-queue-'));
    const sleeper = spawn('sleep', ['30'], { stdio: 'ignore' });
    const pid = sleeper.pid!;
    mkdirSync(join(state, 'queue'));
    const ticket = join(state, 'queue', `1-1-${pid}`);
    writeFileSync(ticket, 'stale \n');
    mkdirSync(join(state, 'slot-1'));
    writeFileSync(join(state, 'slot-1', 'owner'), `${pid} stale 00:00:00\n`);
    const ran = spawnSync('bash', [join(LIVE, 'live-lock.sh'), 'next', 'true'], {
      encoding: 'utf8',
      env: { ...process.env, IDX_LIVE_SLOTS: '1', IDX_LIVE_STATE_DIR: state },
    });
    const text = `${ran.stdout}\n${ran.stderr}`;
    expect(text).toMatch(/running in slot 1\/1/);
    expect(existsSync(ticket)).toBe(false);
    expect(existsSync(join(state, 'slot-1'))).toBe(false);
    try { process.kill(pid, 'SIGKILL'); } catch { /* already gone */ }
    rmSync(state, { recursive: true, force: true });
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

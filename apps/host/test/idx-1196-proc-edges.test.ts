import { spawn } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CHAT_PROCESSES } from '@idx/protocol/config';
import { children } from '@idx/protocol/proc';
import type { PtyExit, PtyLike, SpawnFn, SpawnRequest } from '@idx/salvage-pty';
import { trackedPtySpawn } from '../src/proc/child-registry.js';
import { computeBudget, defaultBudgetConfig, type MachineState } from '../src/proc/resource-budget.js';

const req = (cwd: string, file = '/bin/zsh'): SpawnRequest => ({
  file, args: ['--login'], cwd, cols: 80, rows: 24, env: { IDX_TERMINAL_ID: 't-1196' },
});

/** Pids this file pretends to own. `alive` is mutated when a fake child dies without an exit event. */
function installKillStub(own: Set<number>, alive: Set<number>): { calls: Array<{ pid: number; signal: NodeJS.Signals | number | undefined }> } {
  const orig = process.kill;
  const calls: Array<{ pid: number; signal: NodeJS.Signals | number | undefined }> = [];
  process.kill = ((pid: number, signal?: NodeJS.Signals | number) => {
    if (!own.has(Math.abs(pid))) return signal === undefined ? orig.call(process, pid) : orig.call(process, pid, signal);
    calls.push({ pid, signal });
    if (!alive.has(Math.abs(pid))) {
      const err = new Error(`ESRCH ${pid}`) as NodeJS.ErrnoException;
      err.code = 'ESRCH';
      throw err;
    }
    return true;
  }) as typeof process.kill;
  restoreKill = () => { process.kill = orig; };
  return { calls };
}

function controllable(pid: number, kill: () => void = () => undefined): { pty: PtyLike; fire: (code?: number) => void } {
  const exits = new Set<(e: PtyExit) => void>();
  return {
    pty: {
      pid,
      write: () => undefined,
      resize: () => undefined,
      kill,
      onData: () => ({ dispose: () => undefined }),
      onExit: (cb) => { exits.add(cb); return { dispose: () => { exits.delete(cb); } }; },
    },
    fire: (code = 0) => { for (const cb of [...exits]) cb({ exitCode: code }); },
  };
}

const esrch = (): never => {
  const err = new Error('kill ESRCH') as NodeJS.ErrnoException;
  err.code = 'ESRCH';
  throw err;
};

const tracked: number[] = [];
const offs: Array<() => void> = [];
let restoreKill: (() => void) | null = null;

afterEach(() => {
  vi.useRealTimers();
  restoreKill?.();
  restoreKill = null;
  for (const off of offs.splice(0)) off();
  for (const pid of tracked.splice(0)) children.remove(pid);
});

describe('IDX-1196 process spawn and cleanup edges', () => {
  it('duplicate exit events unregister a pty once and do not SIGKILL', async () => {
    vi.useFakeTimers();
    const pid = 880_011;
    tracked.push(pid);
    const { calls } = installKillStub(new Set([pid]), new Set([pid]));
    let changes = 0;
    const on = (): void => { changes += 1; };
    children.on('change', on);
    offs.push(() => { children.off('change', on); });
    const fake = controllable(pid, esrch);
    const pty = trackedPtySpawn(() => fake.pty, 250)(req('/tmp'));
    expect(children.get(pid)).toMatchObject({ kind: 'pty', file: '/bin/zsh', terminalId: 't-1196' });
    expect(changes).toBe(1); // register
    fake.fire(0);
    expect(children.get(pid)).toBeUndefined();
    expect(changes).toBe(2); // one unregister
    fake.fire(0); // duplicate exit, second unregister
    expect(children.get(pid)).toBeUndefined();
    expect(changes).toBe(2);
    expect(() => pty.kill()).not.toThrow();
    await vi.advanceTimersByTimeAsync(250);
    expect(calls.filter((c) => c.signal === 'SIGKILL')).toEqual([]);
  });

  it('exit before the exit listener is attached does not leave a dead pid registered', () => {
    const missed = 880_012;
    const synced = 880_013;
    tracked.push(missed, synced);
    // `missed` is already gone and its pty will not replay the exit. `synced` fires inside onExit while still "alive".
    installKillStub(new Set([missed, synced]), new Set([synced]));
    const silent: SpawnFn = () => ({
      pid: missed,
      write: () => undefined,
      resize: () => undefined,
      kill: () => undefined,
      onData: () => ({ dispose: () => undefined }),
      onExit: () => ({ dispose: () => undefined }),
    });
    trackedPtySpawn(silent, 50)(req('/tmp'));
    expect(children.get(missed)).toBeUndefined();

    const replay: SpawnFn = () => ({
      pid: synced,
      write: () => undefined,
      resize: () => undefined,
      kill: () => undefined,
      onData: () => ({ dispose: () => undefined }),
      onExit: (cb) => { cb({ exitCode: 1 }); return { dispose: () => undefined }; },
    });
    trackedPtySpawn(replay, 50)(req('/tmp'));
    expect(children.get(synced)).toBeUndefined();
  });

  it('a child that exits between register and kill is not SIGKILLed, and kill of an already-dead pid still unregisters', async () => {
    vi.useFakeTimers();
    const raced = 880_021;
    const dead = 880_022;
    tracked.push(raced, dead);
    const alive = new Set([raced, dead]);
    const { calls } = installKillStub(new Set([raced, dead]), alive);
    const early = controllable(raced, esrch);
    const racedPty = trackedPtySpawn(() => early.pty, 400)(req('/tmp'));
    expect(children.get(raced)).toBeDefined();
    early.fire(0); // exits after register, before kill
    expect(children.get(raced)).toBeUndefined();
    expect(() => racedPty.kill()).not.toThrow();
    await vi.advanceTimersByTimeAsync(400);
    expect(calls.filter((c) => c.signal === 'SIGKILL')).toEqual([]);

    const lost = controllable(dead, esrch);
    const deadPty = trackedPtySpawn(() => lost.pty, 400)(req('/tmp'));
    expect(children.get(dead)).toBeDefined();
    alive.delete(dead); // dies with no exit event at all
    expect(() => deadPty.kill()).not.toThrow();
    await vi.advanceTimersByTimeAsync(400);
    expect(children.get(dead)).toBeUndefined();
    expect(calls.filter((c) => Math.abs(c.pid) === dead && c.signal === 'SIGKILL').map((c) => c.pid)).toEqual([-dead, dead]);
  });

  it('permission denied launching a non-executable is not tracked, even from a unicode cwd', async () => {
    const root = mkdtempSync(join(tmpdir(), 'idx-1196-'));
    const cwd = mkdtempSync(join(root, '資料-'));
    const file = join(root, 'noexec.sh');
    writeFileSync(file, '#!/bin/sh\nexit 0\n', { mode: 0o644 });
    chmodSync(file, 0o644);
    let seen = '';
    try {
      const inner: SpawnFn = (r) => {
        seen = r.cwd;
        const child = spawn(r.file, [], { cwd: r.cwd, stdio: 'ignore' });
        child.on('error', () => undefined);
        if (child.pid !== undefined) {
          try { child.kill('SIGKILL'); } catch { /* gone */ }
          throw new Error(`expected EACCES but spawned pid ${child.pid}`);
        }
        const err = new Error('spawn EACCES') as NodeJS.ErrnoException;
        err.code = 'EACCES';
        throw err;
      };
      expect(() => trackedPtySpawn(inner)(req(cwd, file))).toThrow(/EACCES/);
      expect(seen).toBe(cwd);
      expect(children.list().filter((c) => c.file === file)).toEqual([]);
      await new Promise((r) => setTimeout(r, 30));

      for (const pid of [0, -1, Number.NaN]) {
        const pty = trackedPtySpawn(() => ({
          pid,
          write: () => undefined,
          resize: () => undefined,
          kill: () => undefined,
          onData: () => ({ dispose: () => undefined }),
          onExit: () => ({ dispose: () => undefined }),
        }))(req(cwd, file));
        expect(pty.pid).toBe(pid);
      }
      expect(children.list().some((c) => c.file === file || c.pid <= 0)).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('resource budget maxLive is the exact cap and does not grow one byte past it', () => {
    // Reserve and the RAM share are zeroed so one byte of `available` is one byte of room. floorChats is 1 so a halved warn limit is not masked by the default floor of 4.
    const cfg = { ...defaultBudgetConfig(), keepFreePct: 0, minFreeGb: 0, usePct: 1, floorChats: 1, floorChatsSmall: 1 }; // IDX-1445: these tiny machines take the small-Mac floor
    const per = 1_000;
    const ceiling = CHAT_PROCESSES.budget.ceilingChats;
    const budget = (total: number, available: number, pressure: MachineState['pressure'] = 'normal') => computeBudget({
      machine: { totalBytes: total, availableBytes: available, pressure, cpuCount: 32 },
      liveChats: [],
      perChatBytes: per,
    }, cfg);

    const roomy = Math.max(1_000_000, ceiling * per);
    const exact = budget(roomy, 8 * per);
    expect(exact.maxLive).toBe(8);
    expect(exact.maxBytes).toBe(8 * per);
    expect(budget(roomy, 8 * per + 1).maxLive).toBe(8); // one byte past this cap is still 8
    expect(budget(roomy, 8 * per - 1).maxLive).toBe(7);
    expect(budget(roomy, ceiling * per).maxLive).toBe(ceiling);
    expect(budget(roomy, ceiling * per + 1).maxLive).toBe(ceiling);

    // Warn is ignored exactly on the free-share line and applied one byte under it.
    const on = budget(40_000, 10_000, 'warn');
    const under = budget(40_000, 9_999, 'warn');
    expect(on.pressure).toBe('normal');
    expect(on.maxLive).toBe(10);
    expect(under.pressure).toBe('warn');
    expect(under.maxLive).toBe(4);
    expect(under.maxLive).toBeLessThan(on.maxLive);
  });
});

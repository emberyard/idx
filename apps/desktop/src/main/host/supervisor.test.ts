import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HostSupervisor, type ChildLike, type SupervisorDeps, type SupervisorOptions } from './supervisor';

type FakeChild = ChildLike & { signals: string[]; crash(code: number): void; fail(err: Error): void };

function fakeChild(pid: number): FakeChild {
  const ee = new EventEmitter();
  const signals: string[] = [];
  const child: FakeChild = {
    pid,
    signals,
    kill(signal = 'SIGTERM') {
      signals.push(signal);
      queueMicrotask(() => ee.emit('exit', null, signal));
      return true;
    },
    once(event, cb) { ee.once(event, cb); return child; },
    crash(code) { ee.emit('exit', code, null); },
    fail(err) { ee.emit('error', err); },
  };
  return child;
}

function setup(overrides: Partial<SupervisorDeps> = {}, opts: Partial<SupervisorOptions> = {}) {
  const children: FakeChild[] = [];
  let nextPid = 100;
  let clock = 0;
  const command = vi.fn(() => ({ command: 'node', args: ['host.js'], env: { IDX_DATA_DIR: '/d' } }));
  const deps: SupervisorDeps = {
    command,
    spawn: () => { const c = fakeChild(nextPid++); children.push(c); return c; },
    readLock: async () => null,
    waitForLock: async (pid) => (pid === undefined ? null : { pid, port: 4000 + pid, token: `t${pid}` }),
    isPidAlive: () => false,
    killPid: vi.fn(),
    proveHost: async () => true,
    isHostPid: async () => true,
    ping: async () => true,
    now: () => clock,
    log: () => {},
    ...overrides,
  };
  const sup = new HostSupervisor(deps, { baseMs: 500, maxMs: 30_000, stableResetMs: 60_000, pingIntervalMs: 5_000, pingMaxMisses: 3, stopGraceMs: 5_000, resumeGraceMs: 30_000, clockJumpMs: 30_000, suspendMaxAwakeMs: 120_000, ...opts });
  return { sup, deps, children, command, tick: (ms: number) => { clock += ms; } };
}

/** host.json as the old host left it on the first read; later reads (the new host's lockfile) are not in this fake. */
function staleOnce<T>(lock: T): () => Promise<T | null> { let first = true; return async () => { if (first) { first = false; return lock; } return null; }; }

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('HostSupervisor', () => {
  it('ticket 2023: a restart asked for by the person kills only a host that fails a ping', async () => {
    let answers = true;
    const { sup, children } = setup({ ping: async () => answers });
    await sup.start();
    await expect(sup.restartSilent()).resolves.toBe(false);
    expect(children[0]!.signals).toEqual([]);
    answers = false;
    await expect(sup.restartSilent()).resolves.toBe(true);
    expect(children[0]!.signals).toEqual(['SIGKILL']);
    await sup.stop();
  });

  it('adopts a live, answering host from the lockfile without spawning', async () => {
    const ping = vi.fn(async () => true);
    const { sup, children } = setup({ readLock: async () => ({ pid: 42, port: 4200, token: 'tk' }), isPidAlive: () => true, ping });
    await expect(sup.start()).resolves.toEqual({ port: 4200, token: 'tk' });
    expect(ping).toHaveBeenCalledWith({ port: 4200, token: 'tk' });
    expect(children).toHaveLength(0);
    expect(sup.currentEndpoint).toEqual({ port: 4200, token: 'tk' });
  });

  it('IDX-1334: a spawned host is reached with the token this desktop gave it, not one from the lockfile', async () => {
    const { sup } = setup({ hostToken: () => 'mine', proveHost: async () => true, waitForLock: async (pid) => (pid === undefined ? null : { pid, port: 4000 + pid }) });
    await expect(sup.start()).resolves.toEqual({ port: 4100, token: 'mine' });
  });

  it('IDX-1334: a live host from an earlier run whose token is not on disk is stopped (TERM, then KILL after the grace) and a new one spawned', async () => {
    let alive = true;
    const killPid = vi.fn((_pid: number, signal: string) => { if (signal === 'SIGKILL') alive = false; });
    const ping = vi.fn(async () => false);
    const { sup, children } = setup({
      hostToken: () => 'mine', proveHost: async () => true, readLock: staleOnce({ pid: 42, port: 4200 }), isPidAlive: (pid) => (pid === 42 ? alive : false), killPid, ping,
      waitForLock: async (pid) => (pid === undefined ? null : { pid, port: 4000 + pid }),
    });
    const started = sup.start();
    await vi.advanceTimersByTimeAsync(7_000); // IDX-1420: 2 more pings 500 ms apart, then the stop grace
    await expect(started).resolves.toEqual({ port: 4100, token: 'mine' });
    expect(ping).toHaveBeenCalledWith({ port: 4200, token: 'mine' });
    expect(ping).toHaveBeenCalledTimes(3);
    expect(killPid.mock.calls.map((c) => c[1])).toEqual(['SIGTERM', 'SIGKILL']);
    expect(children).toHaveLength(1);
  });

  it('IDX-1420: a proven host that misses one ping (busy) is asked again and adopted, not stopped', async () => {
    const killPid = vi.fn();
    let n = 0;
    const ping = vi.fn(async () => (++n >= 2));
    const { sup, children } = setup({ hostToken: () => 'mine', proveHost: async () => true, readLock: async () => ({ pid: 42, port: 4200 }), isPidAlive: (pid) => pid === 42, killPid, ping });
    const started = sup.start();
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(started).resolves.toEqual({ port: 4200, token: 'mine' });
    expect(killPid).not.toHaveBeenCalled();
    expect(children).toHaveLength(0);
  });

  it('IDX-1411: a listener that cannot prove it holds the token never gets the token: not pinged, not adopted, replaced', async () => {
    let alive = true;
    const killPid = vi.fn((_pid: number, signal: string) => { if (signal === 'SIGKILL') alive = false; });
    const ping = vi.fn(async () => true);
    const { sup, children } = setup({
      hostToken: () => 'mine', proveHost: async (port) => port !== 4200, readLock: staleOnce({ pid: 42, port: 4200 }), isPidAlive: (pid) => (pid === 42 ? alive : false), killPid, ping,
      waitForLock: async (pid) => (pid === undefined ? null : { pid, port: 4000 + pid }),
    });
    const started = sup.start();
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(started).resolves.toEqual({ port: 4100, token: 'mine' });
    expect(ping).not.toHaveBeenCalled();
    expect(children).toHaveLength(1);
  });

  it('ticket 1926: a busy IDX host that misses the first proof is asked again, not replaced', async () => {
    let asked = 0;
    const killPid = vi.fn();
    const { sup } = setup({ hostToken: () => 'mine', proveHost: async () => ++asked > 2, readLock: async () => ({ pid: 42, port: 4200 }), isPidAlive: (pid) => pid === 42, killPid });
    const done = sup.start();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await done).toMatchObject({ port: 4200 });
    expect(killPid).not.toHaveBeenCalled();
  });

  it('IDX-1411: no proveHost wired means no adoption with this desktop\'s own token', async () => {
    const ping = vi.fn(async () => true);
    const { sup } = setup({ hostToken: () => 'mine', proveHost: undefined, readLock: async () => ({ pid: 42, port: 4200 }), isPidAlive: (pid) => pid === 42, killPid: () => undefined, ping, waitForLock: async (pid) => (pid === undefined ? null : { pid, port: 4000 + pid }) });
    void sup.start();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(ping).not.toHaveBeenCalled();
  });

  it('IDX-1411: a host with an old-style token in its lockfile is not adopted without proof: stopped and replaced', async () => {
    let alive = true;
    const killPid = vi.fn((_pid: number, signal: string) => { if (signal === 'SIGKILL') alive = false; });
    const ping = vi.fn(async () => true);
    const proveHost = vi.fn(async (port: number) => port !== 4200);
    const { sup } = setup({ hostToken: () => 'mine', proveHost, readLock: staleOnce({ pid: 42, port: 4200, token: 'legacy' }), isPidAlive: (pid) => (pid === 42 ? alive : false), killPid, ping, waitForLock: async (pid) => (pid === undefined ? null : { pid, port: 4000 + pid }) });
    const started = sup.start();
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(started).resolves.toEqual({ port: 4100, token: 'mine' });
    expect(killPid).toHaveBeenCalledWith(42, 'SIGTERM');
    expect(proveHost).toHaveBeenCalledWith(4200, 42, 'mine');
    expect(ping).not.toHaveBeenCalledWith({ port: 4200, token: 'legacy' });
  });

  it('IDX-1411: a lockfile written by a forger for the child pid is never trusted: no proof, no token sent, child killed', async () => {
    const proveHost = vi.fn(async () => false);
    const ping = vi.fn(async () => true);
    const { sup, children } = setup({ hostToken: () => 'mine', proveHost, ping, waitForLock: async (pid) => (pid === undefined ? null : { pid, port: 9999, token: 'x' }) });
    let ready = false;
    sup.onReady(() => { ready = true; });
    void sup.start();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(proveHost).toHaveBeenCalledWith(9999, 100, 'mine');
    expect(proveHost.mock.calls.length).toBeGreaterThan(1); // retried until the deadline
    expect(ready).toBe(false);
    expect(ping).not.toHaveBeenCalled();
    expect(children[0]?.signals).toContain('SIGKILL');
  });

  it('IDX-1411: a spawn proof that never answers stops at a wall-clock deadline (not attempts x timeout) and kills the child', async () => {
    const proveHost = vi.fn(() => new Promise<boolean>(() => undefined));
    const { sup, children } = setup({ hostToken: () => 'mine', proveHost, waitForLock: async (pid) => (pid === undefined ? null : { pid, port: 4321 }) });
    void sup.start();
    await vi.advanceTimersByTimeAsync(10_500);
    expect(children[0]?.signals).toContain('SIGKILL');
    expect(proveHost.mock.calls.length).toBeLessThanOrEqual(2); // one per child (the restart spawns a second child at 10.5 s)
  });

  it('IDX-1411: each spawn proof attempt re-reads host.json (the host may rewrite it) and checks the child pid', async () => {
    let reads = 0;
    const readLock = vi.fn(async () => { reads += 1; return reads === 1 ? null : reads === 2 ? { pid: 777, port: 1111 } : { pid: 100, port: 2222 }; });
    const proveHost = vi.fn(async (port: number) => port === 2222);
    const { sup } = setup({ hostToken: () => 'mine', readLock, proveHost, waitForLock: async (pid) => (pid === undefined ? null : { pid, port: 1111 }) });
    const started = sup.start();
    await vi.advanceTimersByTimeAsync(2_000);
    await expect(started).resolves.toEqual({ port: 2222, token: 'mine' });
    expect(proveHost).not.toHaveBeenCalledWith(1111, 777, 'mine'); // a lock naming another pid is never proven for the child
  });

  it('IDX-1411: a pid from host.json that is not an IDX host is never signalled; the lock is stale and a host is spawned', async () => {
    const killPid = vi.fn();
    const { sup } = setup({ hostToken: () => 'mine', proveHost: async (port) => port !== 4200, isHostPid: async () => false, readLock: staleOnce({ pid: 42, port: 4200 }), isPidAlive: (pid) => pid === 42, killPid, waitForLock: async (pid) => (pid === undefined ? null : { pid, port: 4000 + pid }) });
    const started = sup.start();
    await vi.advanceTimersByTimeAsync(2_000);
    await expect(started).resolves.toEqual({ port: 4100, token: 'mine' });
    expect(killPid).not.toHaveBeenCalled();
  });

  it('IDX-1411: a spawned host that proves itself is used with this desktop\'s token, not the lockfile\'s', async () => {
    let tries = 0;
    const proveHost = vi.fn(async () => ++tries >= 3);
    const { sup } = setup({ hostToken: () => 'mine', proveHost, waitForLock: async (pid) => (pid === undefined ? null : { pid, port: 4321, token: 'forged' }) });
    const started = sup.start();
    await vi.advanceTimersByTimeAsync(2_000);
    await expect(started).resolves.toEqual({ port: 4321, token: 'mine' });
    expect(proveHost).toHaveBeenLastCalledWith(4321, 100, 'mine');
  });

  it('spawns when the lockfile host is dead and resolves with the new lockfile endpoint', async () => {
    const { sup, children } = setup({ readLock: staleOnce({ pid: 42, port: 4200, token: 'old' }) });
    await expect(sup.start()).resolves.toEqual({ port: 4100, token: 't100' });
    expect(children).toHaveLength(1);
  });

  it('restarts after a crash with exponential backoff and announces the new endpoint', async () => {
    const { sup, children, command } = setup();
    const ready = vi.fn();
    await sup.start();
    sup.onReady(ready);
    children[0]!.crash(1);
    await vi.advanceTimersByTimeAsync(499);
    expect(children).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(children).toHaveLength(2);
    expect(command).toHaveBeenCalledTimes(2);
    expect(ready).toHaveBeenCalledWith({ port: 4101, token: 't101' });
    children[1]!.crash(1);
    await vi.advanceTimersByTimeAsync(999);
    expect(children).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(children).toHaveLength(3);
  });

  it('resets backoff after a stable run', async () => {
    const { sup, children, tick } = setup();
    await sup.start();
    children[0]!.crash(1);
    await vi.advanceTimersByTimeAsync(500);
    tick(60_000);
    children[1]!.crash(1);
    await vi.advanceTimersByTimeAsync(500);
    expect(children).toHaveLength(3);
  });

  it('kills and restarts a host that writes no lockfile in time', async () => {
    let first = true;
    const { sup, children } = setup({
      waitForLock: async (pid) => {
        if (first) { first = false; return null; }
        return pid === undefined ? null : { pid, port: 4000 + pid, token: 't' };
      },
    });
    const started = sup.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(children[0]!.signals).toEqual(['SIGKILL']);
    await vi.advanceTimersByTimeAsync(500);
    await expect(started).resolves.toEqual({ port: 4101, token: 't' });
  });

  it('stop() SIGKILLs an adopted host that ignores SIGTERM, and not one that exits', async () => {
    const alive = new Set([42]);
    const signals: string[] = [];
    const hung = setup({
      readLock: async () => ({ pid: 42, port: 4200, token: 'tk' }),
      isPidAlive: (pid) => alive.has(pid),
      ping: async () => true,
      killPid: (_pid, sig) => { signals.push(sig); if (sig === 'SIGKILL') alive.delete(42); },
    });
    await hung.sup.start();
    let settled = false;
    const stopping = hung.sup.stop().then(() => { settled = true; });
    await vi.advanceTimersByTimeAsync(4_999);
    expect(settled).toBe(false);
    expect(signals).toEqual(['SIGTERM']);
    await vi.advanceTimersByTimeAsync(50);
    await stopping;
    expect(signals).toEqual(['SIGTERM', 'SIGKILL']);

    const quick: string[] = [];
    const gone = new Set([42]);
    const fast = setup({
      readLock: async () => ({ pid: 42, port: 4200, token: 'tk' }),
      isPidAlive: (pid) => gone.has(pid),
      ping: async () => true,
      killPid: (_pid, sig) => { quick.push(sig); if (sig === 'SIGTERM') gone.delete(42); },
    });
    await fast.sup.start();
    await fast.sup.stop();
    expect(quick).toEqual(['SIGTERM']);
  });

  it('a ping still in flight when the host exits does not kill the replacement', async () => {
    let releasePing: (ok: boolean) => void = () => {};
    let pings = 0;
    const releaseLock: { fn: () => void } = { fn: () => {} };
    const { sup, children } = setup({
      ping: () => {
        pings += 1;
        if (pings < 3) return Promise.resolve(false);
        return new Promise<boolean>((resolve) => { releasePing = resolve; });
      },
      waitForLock: async (pid) => {
        const lock = { pid: pid ?? 0, port: 4000 + (pid ?? 0), token: 't' };
        if (pid === 100) return lock;
        return new Promise<typeof lock>((resolve) => { releaseLock.fn = () => resolve(lock); });
      },
    });
    await sup.start();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(pings).toBe(2);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(pings).toBe(3);
    children[0]!.crash(1);
    await vi.advanceTimersByTimeAsync(500);
    expect(children).toHaveLength(2);
    releasePing(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(children[1]!.signals).toEqual([]);
    releaseLock.fn();
    await vi.advanceTimersByTimeAsync(0);
  });

  it('stop() still resolves when SIGTERM throws because the pid is already gone', async () => {
    const { sup, children } = setup({
      spawn: () => {
        const c = fakeChild(100);
        c.kill = (signal = 'SIGTERM') => { c.signals.push(signal); if (signal === 'SIGTERM') throw new Error('ESRCH'); return true; };
        children.push(c);
        return c;
      },
    });
    await sup.start();
    await expect(sup.stop()).resolves.toBeUndefined();
    await expect(sup.stop()).resolves.toBeUndefined();
  });

  it('stop() terminates and never restarts', async () => {
    const { sup, children } = setup();
    await sup.start();
    await sup.stop();
    expect(children[0]!.signals).toEqual(['SIGTERM']);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(children).toHaveLength(1);
  });

  it('recycles a host that misses consecutive pings', async () => {
    const { sup, children } = setup({ ping: async () => false });
    await sup.start();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(children[0]!.signals).toContain('SIGKILL');
    await vi.advanceTimersByTimeAsync(500);
    expect(children).toHaveLength(2);
  });

  it('a spawn error (no exit event) restarts with backoff and does not double-schedule', async () => {
    const { sup, children } = setup();
    await sup.start();
    children[0]!.fail(new Error('spawn ENOENT'));
    children[0]!.crash(1); // late exit after error must be ignored
    await vi.advanceTimersByTimeAsync(500);
    expect(children).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(children).toHaveLength(2);
  });

  it('IDX-1890: a slow start on a busy Mac is waited for, not killed; a start that never comes is still replaced', async () => {
    let calls = 0;
    const slow = setup({ waitForLock: async (pid) => { calls += 1; return calls < 5 || pid === undefined ? null : { pid, port: 4000 + pid, token: 't' }; } }, { startExtraWaits: 7 });
    void slow.sup.start();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(slow.children).toHaveLength(1);
    await expect(slow.sup.ready()).resolves.toMatchObject({ token: 't' });
    let never = 0;
    const dead = setup({ waitForLock: async () => { never += 1; return null; } }, { startExtraWaits: 2 });
    void dead.sup.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(never).toBe(3);
    await vi.advanceTimersByTimeAsync(500);
    expect(dead.children.length).toBeGreaterThan(1);
  });

  it('aborts the lockfile poll when the child dies before writing it', async () => {
    const signals: AbortSignal[] = [];
    const { sup, children } = setup({
      waitForLock: (_pid, signal) => {
        signals.push(signal);
        return new Promise((resolve) => { signal.addEventListener('abort', () => resolve(null)); });
      },
    });
    void sup.start();
    await vi.advanceTimersByTimeAsync(0);
    children[0]!.crash(1);
    expect(signals[0]!.aborted).toBe(true);
  });

  it('ready() resolves with the first endpoint; retryNow() skips the backoff wait', async () => {
    let fail = true;
    const { sup, children } = setup({
      waitForLock: async (pid) => (fail || pid === undefined ? null : { pid, port: 4000 + pid, token: 't' }),
    });
    void sup.start();
    await vi.advanceTimersByTimeAsync(0); // no lock → SIGKILL → restart scheduled in 500ms
    fail = false;
    await vi.advanceTimersByTimeAsync(0);
    expect(children).toHaveLength(1);
    sup.retryNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(children).toHaveLength(2);
    await expect(sup.ready()).resolves.toEqual({ port: 4101, token: 't' });
  });

  it('a fatal exit code (the host refused a database that needs the person) is not restarted; retryNow starts it again (IDX-549)', async () => {
    const fatal: number[] = [];
    const { sup, children } = setup({
      isFatalExit: (c) => c === 78, onFatal: (c) => { fatal.push(c); },
      waitForLock: async (pid, signal) => (signal.aborted || pid === undefined ? null : new Promise((r) => { signal.addEventListener('abort', () => r(null)); })),
    });
    const next = sup.fatalNext();
    void sup.start();
    await vi.advanceTimersByTimeAsync(0);
    children[0]!.crash(78);
    await expect(next).resolves.toBe(78);
    expect(fatal).toEqual([78]);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(children).toHaveLength(1); // no blind restart loop
    sup.retryNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(children).toHaveLength(2);
  });

  it('an ordinary crash code still restarts with backoff', async () => {
    const { sup, children } = setup({ isFatalExit: (c) => c === 78 });
    await sup.start();
    children[0]!.crash(1);
    await vi.advanceTimersByTimeAsync(500);
    expect(children).toHaveLength(2);
  });
});

import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HOST_CLOCK_JUMP_MS, HOST_PING_INTERVAL_MS, HOST_PING_MAX_MISSES, HOST_PING_TIMEOUT_MS, HOST_RESUME_GRACE_MS } from '@idx/protocol/config-desktop';
import { wireSleepWake } from '../power/sleep-wake';
import { HostConnection, pingHost, type RpcLike } from './host-api';
import { HostSupervisor, type ChildLike } from './supervisor';

/**
 * IDX-49: a Mac going to sleep suspends the host with everything else. Its silence across the sleep (and while it
 * wakes) must never be read as a hang: the watchdog pauses on suspend, waits out a grace after resume, and the host —
 * with every running chat in it — is never killed or restarted for a sleep.
 */

type FakeChild = ChildLike & { signals: string[] };

function fakeChild(pid: number): FakeChild {
  const ee = new EventEmitter();
  const child: FakeChild = {
    pid,
    signals: [],
    kill(signal = 'SIGTERM') {
      child.signals.push(signal);
      queueMicrotask(() => ee.emit('exit', null, signal));
      return true;
    },
    once(event, cb) { ee.once(event, cb); return child; },
  };
  return child;
}

function setup(opts: { lockDelayMs?: number } = {}) {
  const children: FakeChild[] = [];
  const logs: string[] = [];
  // `answering` false = the host is suspended/frozen: calls never resolve (only the ping timeout ends them).
  const state = { answering: true, pings: 0 };
  const factory = (): RpcLike => ({
    call: () => {
      state.pings += 1;
      return state.answering ? Promise.resolve({ pong: true, ts: 1 }) : new Promise(() => {});
    },
    on: () => () => {},
    onClose: () => {},
    close: () => {},
  });
  let nextPid = 100;
  const sup = new HostSupervisor(
    {
      command: () => ({ command: 'electron', args: ['host.js'], env: {} }),
      spawn: () => { const c = fakeChild(nextPid++); children.push(c); return c; },
      readLock: async () => null,
      waitForLock: async (pid) => {
        if (opts.lockDelayMs) await new Promise((r) => { setTimeout(r, opts.lockDelayMs); });
        return pid === undefined ? null : { pid, port: 4000 + pid, token: 't' };
      },
      isPidAlive: () => false,
      killPid: vi.fn(),
      ping: (ep) => pingHost(ep, HOST_PING_TIMEOUT_MS, factory),
      now: () => Date.now(),
      log: (_level, msg) => { logs.push(msg); },
    },
    {
      baseMs: 500, maxMs: 30_000, stableResetMs: 60_000, pingIntervalMs: HOST_PING_INTERVAL_MS, pingMaxMisses: HOST_PING_MAX_MISSES,
      stopGraceMs: 5_000, resumeGraceMs: HOST_RESUME_GRACE_MS, clockJumpMs: HOST_CLOCK_JUMP_MS,
    },
  );
  return { sup, children, logs, state };
}

/** A real sleep: the wall clock jumps while no timer runs (fake timers keep their own clock, like a frozen process). */
async function sleepFor(ms: number): Promise<void> {
  vi.setSystemTime(Date.now() + ms);
  await vi.advanceTimersByTimeAsync(0);
}

const MIN = 60_000;

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('host watchdog across sleep (IDX-49)', () => {
  it('uses the agreed grace: 30 s after wake, a 30 s clock jump counts as a wake', () => {
    expect([HOST_RESUME_GRACE_MS, HOST_CLOCK_JUMP_MS]).toEqual([30_000, 30_000]);
    // the grace is longer than a full miss run, so a host still waking can never be killed inside it
    expect(HOST_RESUME_GRACE_MS).toBeGreaterThan(HOST_PING_INTERVAL_MS * HOST_PING_MAX_MISSES);
  });

  it('a long sleep with the host silent never kills or restarts it; pings resume only after the grace', async () => {
    const { sup, children, logs, state } = setup();
    await sup.start();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(state.pings).toBe(2);

    sup.suspend();
    state.answering = false; // suspended with the Mac
    await vi.advanceTimersByTimeAsync(10 * MIN); // even if timers ran while "asleep", nothing pings
    expect(state.pings).toBe(2);
    expect(sup.watchdogPaused).toBe(true);

    sup.resume();
    // the host takes a while to wake: it stays silent for most of the grace, which must not count
    await vi.advanceTimersByTimeAsync(HOST_RESUME_GRACE_MS - 1);
    expect(state.pings).toBe(2);
    state.answering = true;
    await vi.advanceTimersByTimeAsync(1);
    expect(sup.watchdogPaused).toBe(false);
    await vi.advanceTimersByTimeAsync(HOST_PING_INTERVAL_MS * 4);
    expect(state.pings).toBe(6); // watchdog back on its 5 s cadence

    expect(children).toHaveLength(1);
    expect(children[0]!.signals).toEqual([]); // running chats live in this process: it was never signalled
    expect(logs.some((l) => /missed ping|unresponsive|restarting/.test(l))).toBe(false);
  });

  it('a ping in flight when the Mac sleeps (it times out on wake) is ignored, not counted as a miss', async () => {
    const { sup, children, logs, state } = setup();
    await sup.start();
    state.answering = false;
    await vi.advanceTimersByTimeAsync(HOST_PING_INTERVAL_MS); // ping sent, will time out 3 s later
    sup.suspend();
    await sleepFor(2 * 60 * MIN); // 2 h asleep: the ping's timeout fires immediately on wake
    sup.resume();
    await vi.advanceTimersByTimeAsync(HOST_PING_TIMEOUT_MS);
    expect(logs.some((l) => /missed ping/.test(l))).toBe(false);
    state.answering = true;
    await vi.advanceTimersByTimeAsync(HOST_RESUME_GRACE_MS + HOST_PING_INTERVAL_MS * 3);
    expect(children[0]!.signals).toEqual([]);
    expect(children).toHaveLength(1);
  });

  it('a sleep powerMonitor never reported (late watchdog tick) is treated as a wake too', async () => {
    const { sup, children, logs, state } = setup();
    await sup.start();
    await vi.advanceTimersByTimeAsync(HOST_PING_INTERVAL_MS);
    const before = state.pings;
    state.answering = false;
    await sleepFor(45 * MIN); // no suspend()/resume() at all
    await vi.advanceTimersByTimeAsync(HOST_PING_INTERVAL_MS); // first tick after wake: 45 min late
    expect(logs.some((l) => /late; treating as a wake/.test(l))).toBe(true);
    expect(sup.watchdogPaused).toBe(true);
    await vi.advanceTimersByTimeAsync(HOST_RESUME_GRACE_MS - 1);
    expect(state.pings).toBe(before); // no pings during the grace
    state.answering = true;
    await vi.advanceTimersByTimeAsync(HOST_PING_INTERVAL_MS * 3);
    expect(children[0]!.signals).toEqual([]);
    expect(children).toHaveLength(1);
  });

  it('still catches a host that is genuinely hung after the grace (watchdog not disabled, just paused)', async () => {
    const { sup, children, state } = setup();
    await sup.start();
    sup.suspend();
    state.answering = false;
    await sleepFor(5 * MIN);
    sup.resume();
    await vi.advanceTimersByTimeAsync(HOST_RESUME_GRACE_MS);
    expect(children[0]!.signals).toEqual([]);
    // pings at +5, +10, +15 s each time out 3 s later → 3rd miss at +18 s
    await vi.advanceTimersByTimeAsync(3 * HOST_PING_INTERVAL_MS + HOST_PING_TIMEOUT_MS);
    expect(children[0]!.signals).toEqual(['SIGKILL']);
  });

  it('a host that becomes ready while asleep is not pinged until the grace after wake', async () => {
    const { sup, state } = setup({ lockDelayMs: 1_000 });
    const started = sup.start();
    sup.suspend();
    await vi.advanceTimersByTimeAsync(1_000);
    await started;
    await vi.advanceTimersByTimeAsync(HOST_PING_INTERVAL_MS * 3);
    expect(state.pings).toBe(0);
    sup.resume();
    await vi.advanceTimersByTimeAsync(HOST_RESUME_GRACE_MS + HOST_PING_INTERVAL_MS);
    expect(state.pings).toBe(1);
  });

  it('repeated sleep/wake (lid flaps) never stacks timers or kills the host', async () => {
    const { sup, children, state } = setup();
    await sup.start();
    for (let i = 0; i < 5; i += 1) {
      sup.suspend();
      state.answering = false;
      await sleepFor(MIN);
      sup.resume();
      await vi.advanceTimersByTimeAsync(10_000); // woke briefly, inside the grace
    }
    state.answering = true;
    await vi.advanceTimersByTimeAsync(HOST_RESUME_GRACE_MS);
    const at = state.pings;
    await vi.advanceTimersByTimeAsync(HOST_PING_INTERVAL_MS);
    expect(state.pings - at).toBe(1); // exactly one ping timer running
    expect(children[0]!.signals).toEqual([]);
  });

  it('stop() during the grace leaves nothing scheduled', async () => {
    const { sup, state } = setup();
    await sup.start();
    sup.suspend();
    sup.resume();
    await sup.stop();
    const at = state.pings;
    await vi.advanceTimersByTimeAsync(HOST_RESUME_GRACE_MS * 2);
    expect(state.pings).toBe(at);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('wireSleepWake (powerMonitor → supervisor + socket)', () => {
  it('suspend pauses the watchdog; resume restarts it and checks the socket once', async () => {
    const power = new EventEmitter();
    const supervisor = { suspend: vi.fn(), resume: vi.fn() };
    const host = { revalidate: vi.fn(async () => false) };
    const logs: string[] = [];
    wireSleepWake({ power, supervisor, host, socketCheckMs: 5_000, log: (_l, m) => { logs.push(m); } });
    power.emit('suspend');
    expect(supervisor.suspend).toHaveBeenCalledTimes(1);
    expect(host.revalidate).not.toHaveBeenCalled();
    power.emit('resume');
    await vi.advanceTimersByTimeAsync(0);
    expect(supervisor.resume).toHaveBeenCalledTimes(1);
    expect(host.revalidate).toHaveBeenCalledWith(5_000);
    expect(logs).toEqual(['host socket did not answer after wake; reconnected']);
  });
});

describe('HostConnection.revalidate (quiet socket check after wake)', () => {
  const EP = { port: 4100, token: 'secret' };
  function client(answer: boolean): RpcLike & { closed: boolean } {
    const c = {
      closed: false,
      call: () => (answer ? Promise.resolve({ pong: true }) : new Promise<never>(() => {})),
      on: () => () => {},
      onClose: () => {},
      close: () => { c.closed = true; },
    };
    return c;
  }

  it('keeps a socket that answers (no reconnect, no resync)', async () => {
    const made: Array<RpcLike & { closed: boolean }> = [];
    const host = new HostConnection(() => { const c = client(true); made.push(c); return c; }, 1_000);
    host.connect(EP);
    let connected = 0;
    host.onConnected(() => { connected += 1; });
    await expect(host.revalidate(5_000)).resolves.toBe(true);
    expect(made).toHaveLength(1);
    expect(connected).toBe(0);
  });

  it('replaces a socket that stayed open but went dead, on the same endpoint', async () => {
    const made: Array<RpcLike & { closed: boolean }> = [];
    const seen: Array<{ port: number; token: string }> = [];
    let first = true;
    const host = new HostConnection((ep) => { seen.push(ep); const c = client(!first); first = false; made.push(c); return c; }, 1_000);
    host.connect(EP);
    const r = host.revalidate(5_000);
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(r).resolves.toBe(false);
    expect(made).toHaveLength(2);
    expect(made[0]!.closed).toBe(true);
    expect(seen).toEqual([EP, EP]);
  });

  it('is a no-op when closed on purpose', async () => {
    const host = new HostConnection(() => client(true), 1_000);
    await expect(host.revalidate(5_000)).resolves.toBe(true);
  });
});

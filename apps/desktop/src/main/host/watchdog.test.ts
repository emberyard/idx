import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HOST_PING_INTERVAL_MS, HOST_PING_MAX_MISSES, HOST_PING_TIMEOUT_MS, HOST_STALLED_KILL_MS } from '@idx/protocol/config-desktop';
import { pingHost, type RpcLike } from './host-api';
import { HostSupervisor, type ChildLike } from './supervisor';

/**
 * A hung-but-alive host (event loop blocked, e.g. a FIFO read under fs.watch) still holds its port and pid,
 * so only the ping watchdog can catch it. This drives the real pingHost through a fake RPC that stops answering.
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

function setup(extra: { stallNote?: () => string; onMissedPing?: () => void; stalled?: () => boolean } = {}) {
  const children: FakeChild[] = [];
  const logs: string[] = [];
  const state = { answering: true, pings: 0, inflight: 0, maxInflight: 0 };
  // Fake RPC: answers host.ping while `answering`, otherwise never resolves (like a socket to a frozen process).
  const factory = (): RpcLike => ({
    call: () => {
      state.pings += 1;
      state.inflight += 1;
      state.maxInflight = Math.max(state.maxInflight, state.inflight);
      if (state.answering) { state.inflight -= 1; return Promise.resolve({ pong: true, ts: 1 }); }
      return new Promise(() => {});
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
      waitForLock: async (pid) => (pid === undefined ? null : { pid, port: 4000 + pid, token: 't' }),
      isPidAlive: () => false,
      killPid: vi.fn(),
      ping: async (ep) => {
        const ok = await pingHost(ep, HOST_PING_TIMEOUT_MS, factory);
        if (!ok) state.inflight -= 1; // the hung call is abandoned once the timeout fires
        return ok;
      },
      now: () => Date.now(),
      log: (_level, msg) => { logs.push(msg); },
      ...extra,
    },
    { baseMs: 500, maxMs: 30_000, stableResetMs: 60_000, pingIntervalMs: HOST_PING_INTERVAL_MS, pingMaxMisses: HOST_PING_MAX_MISSES, stopGraceMs: 5_000, resumeGraceMs: 30_000, clockJumpMs: 30_000, suspendMaxAwakeMs: 120_000 },
  );
  return { sup, children, logs, state };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('host watchdog (hung-but-alive host)', () => {
  it('uses the agreed cadence: ping every 5 s, 3 s timeout, 3 misses', () => {
    expect([HOST_PING_INTERVAL_MS, HOST_PING_TIMEOUT_MS, HOST_PING_MAX_MISSES]).toEqual([5_000, 3_000, 3]);
  });

  it('IDX-1846: every missed ping is reported once (the host may only be busy)', async () => {
    const onMissedPing = vi.fn();
    const { sup, state } = setup({ onMissedPing });
    await sup.start();
    state.answering = false;
    await vi.advanceTimersByTimeAsync(18_000);
    expect(onMissedPing).toHaveBeenCalled();
    expect(onMissedPing.mock.calls.length).toBeLessThanOrEqual(3);
  });

  it('kill -9s a host that stops answering after 3 consecutive missed pings, then restarts it with backoff', async () => {
    const { sup, children, logs, state } = setup();
    await sup.start();
    await vi.advanceTimersByTimeAsync(10_000); // two healthy pings
    expect(state.pings).toBe(2);
    expect(children[0]!.signals).toEqual([]);

    state.answering = false; // t=10 s: the host freezes
    // pings at 15, 20, 25 s each time out 3 s later → misses at 18, 23, 28 s; IDX-1861: one last ping, out at 31 s
    await vi.advanceTimersByTimeAsync(20_999);
    expect(children[0]!.signals).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(children[0]!.signals).toEqual(['SIGKILL']);
    expect(logs.some((l) => /unresponsive after 3 pings/.test(l))).toBe(true);
    expect(logs.filter((l) => /missed ping/.test(l))).toHaveLength(3);

    state.answering = true;
    await vi.advanceTimersByTimeAsync(499);
    expect(children).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1); // normal restart path: first backoff step
    expect(children).toHaveLength(2);
    expect(logs.some((l) => /restarting in 500ms/.test(l))).toBe(true);
  });

  it('the kill line says what the host and this app were doing (IDX-1601)', async () => {
    const { sup, logs, state } = setup({ stallNote: () => 'the host said: event loop blocked for over 2.0 s inside usage.activity; this app was waiting on project.list 14.2 s' });
    await sup.start();
    state.answering = false;
    await vi.advanceTimersByTimeAsync(25_000);
    expect(logs.find((l) => /unresponsive after 3 pings/.test(l))).toBe('host unresponsive after 3 pings; kill -9 and restart (the host said: event loop blocked for over 2.0 s inside usage.activity; this app was waiting on project.list 14.2 s)');
  });

  it('a note that throws never stops the restart (IDX-1601)', async () => {
    const { sup, children, state } = setup({ stallNote: () => { throw new Error('no log'); } });
    await sup.start();
    state.answering = false;
    await vi.advanceTimersByTimeAsync(25_000);
    expect(children[0]!.signals).toEqual(['SIGKILL']);
  });

  it('an answered ping resets the miss count', async () => {
    const { sup, children, state } = setup();
    await sup.start();
    state.answering = false;
    await vi.advanceTimersByTimeAsync(13_000); // misses at 8 and 13 s
    state.answering = true;
    await vi.advanceTimersByTimeAsync(5_000); // 15 s ping answered → count resets
    state.answering = false;
    await vi.advanceTimersByTimeAsync(11_000); // misses at 23 and 28 s: only 2 in a row
    expect(children[0]!.signals).toEqual([]);
    await vi.advanceTimersByTimeAsync(8_000); // third consecutive miss at 33 s, the last ping out at 36 s
    expect(children[0]!.signals).toEqual(['SIGKILL']);
  });

  it('IDX-1861: a host that reported a stall is given 60 s, then killed', async () => {
    const { sup, children, logs, state } = setup({ stalled: () => true });
    await sup.start();
    state.answering = false; // the first unanswered ping is sent at 5 s
    await vi.advanceTimersByTimeAsync(5_000 + HOST_STALLED_KILL_MS - 1);
    expect(children[0]!.signals).toEqual([]);
    expect(logs.filter((l) => /reported a stall; waiting/.test(l))).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(12_000);
    expect(children[0]!.signals).toEqual(['SIGKILL']);
  });

  it('IDX-1861: a busy host that comes back within the long limit is not killed', async () => {
    const { sup, children, state } = setup({ stalled: () => true });
    await sup.start();
    state.answering = false;
    await vi.advanceTimersByTimeAsync(45_000);
    state.answering = true;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(children[0]!.signals).toEqual([]);
  });

  it.each([['without', false, 28_000], ['with', true, 78_000]])('IDX-1861: %s a stall report, a host that answers the last ping is not killed', async (_n, stalled, lastPingAt) => {
    const { sup, children, logs, state } = setup({ stalled: () => stalled });
    await sup.start();
    await vi.advanceTimersByTimeAsync(10_000);
    state.answering = false;
    // Silent until just before the last ping (sent as the deciding miss times out), then it answers.
    await vi.advanceTimersByTimeAsync(lastPingAt - 10_000 - 1);
    state.answering = true;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(logs.some((l) => /answered the last ping/.test(l))).toBe(true);
    expect(children[0]!.signals).toEqual([]);
  });

  it('never stacks pings while one is outstanding', async () => {
    const { sup, state } = setup();
    await sup.start();
    state.answering = false;
    await vi.advanceTimersByTimeAsync(14_000);
    expect(state.maxInflight).toBe(1);
  });
});

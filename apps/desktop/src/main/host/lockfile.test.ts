import { describe, expect, it } from 'vitest';
import { isPidAlive, parseHostLock, readHostLock, waitForHostLock, type HostLock } from './lockfile';

const lock = (pid: number, port = 4100): HostLock => ({ pid, port, token: 'tok', protocol: 1, version: '0.1.0' });

describe('parseHostLock', () => {
  it('accepts the host.json shape', () => {
    expect(parseHostLock('{"pid":42,"port":4100,"token":"abc","version":"0.1.0","protocol":1,"startedAt":"2026-10-11T00:00:00Z"}'))
      .toEqual({ pid: 42, port: 4100, token: 'abc', version: '0.1.0', protocol: 1 });
  });
  it('IDX-1334: accepts a lockfile with no token (the host this desktop started got its token on stdin)', () => {
    expect(parseHostLock('{"pid":42,"port":4100,"bridgeToken":"bbbbbbbbbbbbbbbbbbbb","version":"0.1.0","protocol":1}')).toEqual({ pid: 42, port: 4100, version: '0.1.0', protocol: 1 });
  });
  it('IDX-1334: a `token` equal to `bridgeToken` is the bridge-only token, not a full token', () => {
    expect(parseHostLock('{"pid":42,"port":4100,"token":"bbbbbbbbbbbbbbbbbbbb","bridgeToken":"bbbbbbbbbbbbbbbbbbbb"}')).toEqual({ pid: 42, port: 4100 });
  });
  it('tolerates missing version/protocol', () => {
    expect(parseHostLock('{"pid":42,"port":4100,"token":"abc"}')).toEqual({ pid: 42, port: 4100, token: 'abc' });
  });
  it.each([
    '', 'nope', '{}', 'null',
    '{"pid":0,"port":4100,"token":"a"}',
    '{"pid":42,"port":70000,"token":"a"}',
    '{"pid":"42","port":4100,"token":"a"}',
    '{"pid":42,"port":4100,"token":""}',
  ])('rejects %s', (raw) => { expect(parseHostLock(raw)).toBeNull(); });
});

describe('readHostLock', () => {
  it('returns null when the file is missing', async () => {
    const read = async (): Promise<string> => { throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); };
    expect(await readHostLock('/nope', read)).toBeNull();
  });
});

describe('isPidAlive', () => {
  it('true when signal 0 succeeds, true on EPERM, false on ESRCH', () => {
    expect(isPidAlive(1, () => {})).toBe(true);
    expect(isPidAlive(1, () => { throw Object.assign(new Error('x'), { code: 'EPERM' }); })).toBe(true);
    expect(isPidAlive(1, () => { throw Object.assign(new Error('x'), { code: 'ESRCH' }); })).toBe(false);
  });
});

describe('waitForHostLock', () => {
  it('ignores a stale lock from another pid, then returns the matching one', async () => {
    const seq: Array<HostLock | null> = [null, lock(7, 1), lock(99)];
    let t = 0;
    const got = await waitForHostLock({
      read: async () => seq.shift() ?? null, pid: 99, timeoutMs: 1000, intervalMs: 100,
      sleep: async (ms) => { t += ms; }, now: () => t,
    });
    expect(got).toEqual(lock(99));
  });
  it('times out with null', async () => {
    let t = 0;
    const got = await waitForHostLock({
      read: async () => null, pid: 99, timeoutMs: 300, intervalMs: 100,
      sleep: async (ms) => { t += ms; }, now: () => t,
    });
    expect(got).toBeNull();
  });
  it('stops polling as soon as the signal aborts', async () => {
    let t = 0;
    let reads = 0;
    const ac = new AbortController();
    const got = await waitForHostLock({
      read: async () => { reads += 1; if (reads === 2) ac.abort(); return null; },
      pid: 99, timeoutMs: 15_000, intervalMs: 100, signal: ac.signal,
      sleep: async (ms) => { t += ms; }, now: () => t,
    });
    expect(got).toBeNull();
    expect(reads).toBe(2);
  });
  it('returns when aborted during the wait, without waiting for sleep to finish', async () => {
    const ac = new AbortController();
    let reads = 0;
    const pending = waitForHostLock({
      read: async () => { reads += 1; return null; },
      pid: 99, timeoutMs: 60_000, intervalMs: 100, signal: ac.signal,
      sleep: () => new Promise<void>(() => {}),
      now: () => 0,
    });
    const raced = Promise.race([
      pending.then(() => 'done' as const),
      new Promise<'stuck'>((resolve) => { setTimeout(() => resolve('stuck'), 50); }),
    ]);
    await Promise.resolve();
    ac.abort();
    await expect(raced).resolves.toBe('done');
    expect(reads).toBe(1);
  });
});

import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UpdateStatus } from '../../shared/bridge';
import { UpdaterController, isNetworkError, type UpdaterLike } from './updater';

class FakeUpdater extends EventEmitter implements UpdaterLike {
  autoDownload = false;
  autoInstallOnAppQuit = true;
  allowDowngrade = true;
  checkForUpdates = vi.fn(async () => undefined);
  quitAndInstall = vi.fn();
}

function setup(isDev = false) {
  const u = new FakeUpdater();
  const statuses: UpdateStatus[] = [];
  const order: string[] = [];
  const deps = {
    updater: u, isDev,
    emit: (s: UpdateStatus) => { statuses.push(s); },
    resetNetwork: vi.fn(async () => {}),
    prepareForQuit: vi.fn(async () => { order.push('prepare'); }),
    log: () => {},
    checkDelayMs: 5000, periodicMs: 4 * 3600_000, installDelayMs: 3000, retryBackoffMs: [2000, 8000, 20000],
  };
  u.quitAndInstall.mockImplementation(() => { order.push('quitAndInstall'); });
  return { c: new UpdaterController(deps), u, statuses, deps, order };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('UpdaterController', () => {
  it('is disabled in dev and never checks', async () => {
    const { c, u, statuses } = setup(true);
    c.start();
    c.check();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(u.checkForUpdates).not.toHaveBeenCalled();
    expect(statuses.at(-1)).toEqual({ phase: 'disabled', reason: 'dev' });
  });

  it('configures the Yantra-safe flags and checks after the launch delay', async () => {
    const { c, u } = setup();
    c.start();
    expect([u.autoDownload, u.autoInstallOnAppQuit, u.allowDowngrade]).toEqual([true, false, false]);
    await vi.advanceTimersByTimeAsync(4999);
    expect(u.checkForUpdates).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(u.checkForUpdates).toHaveBeenCalledOnce();
  });

  it('tracks phases through download', () => {
    const { c, u, statuses } = setup();
    c.start();
    u.emit('checking-for-update');
    u.emit('update-available', { version: '0.2.0' });
    u.emit('download-progress', { percent: 41.6 });
    u.emit('update-downloaded', { version: '0.2.0' });
    expect(statuses).toEqual([{ phase: 'checking' }, { phase: 'available', version: '0.2.0' }, { phase: 'downloading', percent: 42 }, { phase: 'ready', version: '0.2.0' }]);
  });

  it('install: prepares for quit then quitAndInstall(true, true) after the delay', async () => {
    const { c, u, order, statuses } = setup();
    c.start();
    u.emit('update-downloaded', { version: '0.2.0' });
    const p = c.install();
    expect(statuses.at(-1)).toEqual({ phase: 'installing', version: '0.2.0' });
    await vi.advanceTimersByTimeAsync(3000);
    await p;
    expect(order).toEqual(['prepare', 'quitAndInstall']);
    expect(u.quitAndInstall).toHaveBeenCalledWith(true, true);
  });

  it('install is a no-op unless an update is ready', async () => {
    const { c, u } = setup();
    c.start();
    await c.install();
    expect(u.quitAndInstall).not.toHaveBeenCalled();
  });

  it('retries network errors with backoff after a net reset, then surfaces', async () => {
    const { c, u, deps, statuses } = setup();
    c.start();
    await vi.advanceTimersByTimeAsync(5000);
    for (const wait of [2000, 8000, 20000]) {
      u.emit('error', new Error('net::ERR_FAILED'));
      await vi.advanceTimersByTimeAsync(wait);
    }
    expect(deps.resetNetwork).toHaveBeenCalledTimes(3);
    expect(u.checkForUpdates).toHaveBeenCalledTimes(4);
    u.emit('error', new Error('net::ERR_FAILED'));
    expect(statuses.at(-1)).toEqual({ phase: 'error', message: 'net::ERR_FAILED' });
  });

  it('surfaces non-network errors immediately', () => {
    const { c, u, deps, statuses } = setup();
    c.start();
    u.emit('error', new Error('Code signature did not pass validation'));
    expect(deps.resetNetwork).not.toHaveBeenCalled();
    expect(statuses.at(-1)).toEqual({ phase: 'error', message: 'Code signature did not pass validation' });
  });

  it('classifies network errors', () => {
    expect(['net::ERR_INTERNET_DISCONNECTED', 'getaddrinfo ENOTFOUND github.com', 'socket hang up'].every(isNetworkError)).toBe(true);
    expect(isNetworkError('SIGTRAP')).toBe(false);
  });
});

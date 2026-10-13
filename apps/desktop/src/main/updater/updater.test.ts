import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UpdateStatus } from '../../shared/bridge';
import { UpdaterController, isNetworkError, isNoReleaseError, updaterLogLevel, type UpdateNotice, type UpdaterLike } from './updater';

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
    log: vi.fn((_level: 'info' | 'warn' | 'error', _msg: string) => {}),
    notify: vi.fn((_n: UpdateNotice) => {}),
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
  it('"no published release" is one INFO line, never an ERROR, never in the UI', async () => {
    const { c, u, statuses, deps } = setup();
    c.start();
    const noRelease = Object.assign(new Error('No published versions on GitHub'), { code: 'ERR_UPDATER_NO_PUBLISHED_VERSIONS' });
    u.checkForUpdates.mockRejectedValue(noRelease);
    u.emit('checking-for-update');
    u.emit('error', noRelease);
    c.check();
    await vi.advanceTimersByTimeAsync(0);
    u.emit('error', noRelease);
    const levels = deps.log.mock.calls.map(([level]) => level);
    expect(levels).toEqual(['info']);
    expect(deps.log.mock.calls[0]?.[1]).toMatch(/no published release/i);
    expect(statuses.some((st) => st.phase === 'error')).toBe(false);
    expect(statuses.at(-1)).toEqual({ phase: 'current' });
    expect(deps.resetNetwork).not.toHaveBeenCalled();
  });

  it('real errors stay ERROR', () => {
    const { c, u, deps } = setup();
    c.start();
    u.emit('error', new Error('Code signature did not pass validation'));
    expect(deps.log).toHaveBeenCalledWith('error', expect.stringContaining('Code signature'));
  });

  it('recognises the no-release error by code or message, and quiets electron-updater\'s own stack dump of it', () => {
    expect(isNoReleaseError(Object.assign(new Error('x'), { code: 'ERR_UPDATER_NO_PUBLISHED_VERSIONS' }))).toBe(true);
    expect(isNoReleaseError(new Error('No published versions on GitHub'))).toBe(true);
    expect(isNoReleaseError(new Error('net::ERR_FAILED'))).toBe(false);
    expect(updaterLogLevel('error', 'Error: Error: No published versions on GitHub\n    at GitHubProvider.getLatestVersion')).toBeNull();
    expect(updaterLogLevel('error', 'Error: Code signature did not pass validation')).toBe('error');
    expect(updaterLogLevel('info', 'Checking for update')).toBe('info');
    // a differential-download fallback is benign (the full zip is downloaded and verified): INFO, not ERROR
    expect(updaterLogLevel('error', 'Cannot download differentially, fallback to full download: Error: sha512 checksum mismatch, expected x, got y')).toBe('info');
  });
});

describe('UpdaterController notices (IDX-41)', () => {
  it('a background check that finds nothing says nothing; Settings shows "current"', async () => {
    const { c, u, statuses, deps } = setup();
    c.start();
    await vi.advanceTimersByTimeAsync(5000);
    u.emit('checking-for-update');
    u.emit('update-not-available', { version: '0.1.0' });
    expect(statuses.at(-1)).toEqual({ phase: 'current' });
    expect(deps.notify).not.toHaveBeenCalled();
  });

  it('Check for Updates… from the menu always answers: up to date', async () => {
    const { c, u, deps } = setup();
    c.check({ manual: true });
    u.emit('update-not-available', { version: '0.1.0' });
    expect(deps.notify).toHaveBeenCalledExactlyOnceWith({ kind: 'current' });
    u.emit('update-not-available', { version: '0.1.0' }); // a later background check stays quiet
    expect(deps.notify).toHaveBeenCalledOnce();
  });

  it('…or failed, after the network retries are spent', async () => {
    const { c, u, deps } = setup();
    c.check({ manual: true });
    u.emit('error', new Error('net::ERR_INTERNET_DISCONNECTED'));
    expect(deps.notify).not.toHaveBeenCalled(); // still retrying
    await vi.advanceTimersByTimeAsync(2000);
    u.emit('error', new Error('net::ERR_INTERNET_DISCONNECTED'));
    await vi.advanceTimersByTimeAsync(8000);
    u.emit('error', new Error('net::ERR_INTERNET_DISCONNECTED'));
    await vi.advanceTimersByTimeAsync(20000);
    u.emit('error', new Error('net::ERR_INTERNET_DISCONNECTED'));
    expect(deps.notify).toHaveBeenCalledExactlyOnceWith({ kind: 'failed', message: 'net::ERR_INTERNET_DISCONNECTED' });
  });

  it('…or "downloading", then a downloaded update is announced once per version even from a background check', () => {
    const { c, u, deps } = setup();
    c.check({ manual: true });
    u.emit('update-available', { version: '0.2.0' });
    expect(deps.notify).toHaveBeenLastCalledWith({ kind: 'downloading', version: '0.2.0' });
    u.emit('update-downloaded', { version: '0.2.0' });
    expect(deps.notify).toHaveBeenLastCalledWith({ kind: 'ready', version: '0.2.0' });
    u.emit('update-downloaded', { version: '0.2.0' });
    expect(deps.notify).toHaveBeenCalledTimes(2);
  });
});

describe('UpdaterController notices, verify-refute follow-ups (IDX-41)', () => {
  it('a dev build answers the menu check instead of doing nothing', () => {
    const { c, deps } = setup(true);
    c.check({ manual: true });
    expect(deps.notify).toHaveBeenCalledExactlyOnceWith({ kind: 'disabled' });
    c.check();
    expect(deps.notify).toHaveBeenCalledOnce();
  });

  it('checking again once an update is ready repeats "ready" (not "downloading" then silence)', () => {
    const { c, u, deps } = setup();
    c.check();
    u.emit('update-downloaded', { version: '1.2.0' });
    c.check({ manual: true });
    expect(deps.notify.mock.calls.map(([n]) => n)).toEqual([{ kind: 'ready', version: '1.2.0' }, { kind: 'ready', version: '1.2.0' }]);
    expect(u.checkForUpdates).toHaveBeenCalledOnce();
  });

  it('a manual check that never reported back does not make the next scheduled check speak', async () => {
    const { c, u, deps } = setup();
    c.check({ manual: true }); // resolves with no events
    await vi.advanceTimersByTimeAsync(0);
    c.start();
    await vi.advanceTimersByTimeAsync(5000);
    u.emit('update-not-available', { version: '0.1.0' });
    expect(deps.notify).not.toHaveBeenCalled();
  });
});

describe('UpdaterController restart guard (IDX-48)', () => {
  async function ready(confirmRestart: () => Promise<boolean>) {
    const s = setup();
    const c = new UpdaterController({ ...s.deps, confirmRestart });
    c.check();
    s.u.emit('update-downloaded', { version: '0.2.0' });
    return { ...s, c };
  }

  it('declined (chats running): nothing is stopped, the update stays ready', async () => {
    const confirm = vi.fn(async () => false);
    const { c, u, deps } = await ready(confirm);
    await c.install();
    expect(confirm).toHaveBeenCalledOnce();
    expect(deps.prepareForQuit).not.toHaveBeenCalled();
    expect(u.quitAndInstall).not.toHaveBeenCalled();
    expect(c.getStatus()).toEqual({ phase: 'ready', version: '0.2.0' });
  });

  it('confirmed: asks first, then shuts down and installs', async () => {
    const order: string[] = [];
    const { c, u, deps } = await ready(async () => { order.push('confirm'); return true; });
    deps.prepareForQuit.mockImplementation(async () => { order.push('prepare'); });
    u.quitAndInstall.mockImplementation(() => { order.push('quitAndInstall'); });
    const p = c.install();
    await vi.advanceTimersByTimeAsync(3000);
    await p;
    expect(order).toEqual(['confirm', 'prepare', 'quitAndInstall']);
  });

  it('a second click while the dialog is up does not ask twice', async () => {
    let answer: (ok: boolean) => void = () => {};
    const confirm = vi.fn(() => new Promise<boolean>((r) => { answer = r; }));
    const { c } = await ready(confirm);
    const first = c.install();
    await c.install();
    expect(confirm).toHaveBeenCalledOnce();
    answer(false);
    await first;
  });

  it('a failing confirmation never restarts', async () => {
    const { c, u } = await ready(async () => { throw new Error('dialog failed'); });
    await c.install();
    expect(u.quitAndInstall).not.toHaveBeenCalled();
  });
});

describe('UpdaterController install failure (IDX-48, verify-refute)', () => {
  it('a failing shutdown puts the update back to ready (the Restart button keeps working)', async () => {
    const { c, u, deps } = setup();
    deps.prepareForQuit.mockRejectedValueOnce(new Error('flush failed'));
    c.check();
    u.emit('update-downloaded', { version: '0.2.0' });
    const p = c.install();
    await vi.advanceTimersByTimeAsync(3000);
    await p;
    expect(c.getStatus()).toEqual({ phase: 'ready', version: '0.2.0' });
    expect(u.quitAndInstall).not.toHaveBeenCalled();
  });
});

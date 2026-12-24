import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UpdateStatus } from '../../shared/bridge';
import { UpdaterController, isNetworkError, isNewerVersion, plainReason, isNoReleaseError, updaterLogLevel, type UpdateNotice, type UpdaterLike } from './updater';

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
    updater: u, isDev, currentVersion: '0.1.0', now: () => 1000,
    emit: (s: UpdateStatus) => { statuses.push(s); },
    resetNetwork: vi.fn(async () => {}),
    prepareForQuit: vi.fn(async () => { order.push('prepare'); }), relaunch: () => {},
    log: vi.fn((_level: 'info' | 'warn' | 'error', _msg: string) => {}),
    notify: vi.fn((_n: UpdateNotice) => {}),
    checkDelayMs: 5000, periodicMs: 4 * 3600_000, installDelayMs: 3000, retryBackoffMs: [2000, 8000, 20000], checkRetryMs: [300_000, 900_000, 3_600_000],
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

  it('IDX-708: paused for Install previous version: no checks, no installs, and its events are ignored until resume', async () => {
    const { c, u, statuses } = setup();
    c.start();
    c.pause();
    expect(c.isPaused).toBe(true);
    await vi.advanceTimersByTimeAsync(10_000);
    c.check({ manual: true });
    expect(u.checkForUpdates).not.toHaveBeenCalled();
    const before = statuses.length;
    u.emit('update-available', { version: '0.0.9' });
    u.emit('update-downloaded', { version: '0.0.9' });
    expect(statuses.length).toBe(before);
    await c.install();
    expect(u.quitAndInstall).not.toHaveBeenCalled();
    c.resume();
    c.check({ manual: true });
    expect(u.checkForUpdates).toHaveBeenCalledOnce();
    u.emit('update-downloaded', { version: '0.2.0' });
    expect(statuses.at(-1)).toMatchObject({ phase: 'ready', version: '0.2.0' });
  });

  it('tracks phases through download', () => {
    const { c, u, statuses } = setup();
    c.start();
    u.emit('checking-for-update');
    u.emit('update-available', { version: '0.2.0' });
    u.emit('download-progress', { percent: 41.6 });
    u.emit('update-downloaded', { version: '0.2.0' });
    expect(statuses).toEqual([{ phase: 'checking' }, { phase: 'available', version: '0.2.0' }, { phase: 'downloading', version: '0.2.0', percent: 42 }, { phase: 'ready', version: '0.2.0', checkedAt: 1000 }]);
  });

  it('IDX-331: the headlines in the feed\'s release notes travel with available, downloading and ready; HTML notes give none', () => {
    const { c, u, statuses } = setup();
    c.start();
    const notes = "## What's new in IDX 0.2.0\n\n**First headline.**\n\n**Second headline.**\n\n**Third is not shown.**\n\n### New\n- a\n";
    u.emit('update-available', { version: '0.2.0', releaseNotes: notes });
    u.emit('download-progress', { percent: 10 });
    u.emit('update-downloaded', { version: '0.2.0', releaseNotes: notes });
    expect(statuses.map((s) => ('notes' in s ? s.notes : undefined))).toEqual([['First headline.', 'Second headline.'], ['First headline.', 'Second headline.'], ['First headline.', 'Second headline.']]);
    const html = setup();
    html.c.start();
    html.u.emit('update-available', { version: '0.3.0', releaseNotes: '<p>from the feed</p>' });
    expect(html.statuses.at(-1)).toEqual({ phase: 'available', version: '0.3.0' });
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
    expect(statuses.at(-1)).toEqual({ phase: 'error', message: "Couldn't reach the update server. Check your internet connection.", failedAt: 1000 });
  });

  it('a new check cancels a network retry that has not fired', async () => {
    const { c, u } = setup();
    c.start();
    await vi.advanceTimersByTimeAsync(5000);
    u.emit('error', new Error('net::ERR_FAILED'));
    await vi.advanceTimersByTimeAsync(0);
    c.check({ manual: true, quiet: true });
    const after = u.checkForUpdates.mock.calls.length;
    await vi.advanceTimersByTimeAsync(2000);
    expect(u.checkForUpdates.mock.calls.length).toBe(after);
  });

  it('pause cancels a network retry that has not fired', async () => {
    const { c, u } = setup();
    c.start();
    await vi.advanceTimersByTimeAsync(5000);
    u.emit('error', new Error('net::ERR_FAILED'));
    await vi.advanceTimersByTimeAsync(0);
    const after = u.checkForUpdates.mock.calls.length;
    c.pause();
    await vi.advanceTimersByTimeAsync(2000);
    expect(u.checkForUpdates.mock.calls.length).toBe(after);
  });

  it('IDX-395: a failed check is retried in the background after 5 min, then 15, then every 60, and stops on success', async () => {
    const { c, u, deps } = setup();
    c.start();
    await vi.advanceTimersByTimeAsync(5000);
    const calls = (): number => u.checkForUpdates.mock.calls.length;
    const fail = (): void => { u.emit('error', new Error('Code signature did not pass validation')); };
    fail();
    const base = calls();
    await vi.advanceTimersByTimeAsync(300_000 - 1);
    expect(calls()).toBe(base);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls()).toBe(base + 1);
    fail();
    await vi.advanceTimersByTimeAsync(900_000);
    expect(calls()).toBe(base + 2);
    fail();
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(calls()).toBe(base + 3);
    fail();
    await vi.advanceTimersByTimeAsync(3_600_000); // capped: stays at 60 min
    expect(calls()).toBe(base + 4);
    u.emit('update-not-available', {}); // success: nothing pending, backoff starts over
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(calls()).toBe(base + 4);
    fail();
    await vi.advanceTimersByTimeAsync(300_000);
    expect(calls()).toBe(base + 5);
    expect(deps.notify).not.toHaveBeenCalled(); // background retries never open a dialog
  });

  it('IDX-395: a failed download is not retried by the check backoff', async () => {
    const { c, u } = setup();
    c.start();
    await vi.advanceTimersByTimeAsync(5000);
    u.emit('update-available', { version: '0.2.0' });
    const n = u.checkForUpdates.mock.calls.length;
    u.emit('error', new Error('Code signature did not pass validation'));
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(u.checkForUpdates.mock.calls.length).toBe(n);
  });

  it('surfaces non-network errors immediately', () => {
    const { c, u, deps, statuses } = setup();
    c.start();
    u.emit('error', new Error('Code signature did not pass validation'));
    expect(deps.resetNetwork).not.toHaveBeenCalled();
    expect(statuses.at(-1)).toEqual({ phase: 'error', message: 'Code signature did not pass validation', failedAt: 1000 });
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
    expect(statuses.at(-1)).toEqual({ phase: 'current', version: '0.1.0', checkedAt: 1000 });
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
    expect(statuses.at(-1)).toEqual({ phase: 'current', version: '0.1.0', checkedAt: 1000 });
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
    expect(deps.notify).toHaveBeenCalledExactlyOnceWith({ kind: 'failed', message: "Couldn't reach the update server. Check your internet connection." });
  });

  it('…or "downloading", then a downloaded update is announced once per version even from a background check', () => {
    const { c, u, deps } = setup();
    c.check({ manual: true });
    u.emit('update-available', { version: '0.2.0' });
    expect(deps.notify).toHaveBeenLastCalledWith({ kind: 'downloading', version: '0.2.0' });
    u.emit('update-downloaded', { version: '0.2.0' });
    expect(deps.notify).toHaveBeenLastCalledWith({ kind: 'ready', version: '0.2.0', manual: false });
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
    expect(c.getStatus()).toEqual({ phase: 'ready', version: '0.2.0', checkedAt: 1000 });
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

  it('IDX-1636: every Restart click is logged, and a click that does nothing says why', async () => {
    const { c, deps } = await ready(async () => false);
    const run = c.install({ confirmed: true });
    await vi.advanceTimersByTimeAsync(3000);
    await run;
    expect(deps.log).toHaveBeenCalledWith('info', expect.stringContaining('update restart requested (confirmed=true, phase=ready)'));
    const s2 = setup();
    const idle = new UpdaterController({ ...s2.deps });
    await idle.install();
    expect(s2.deps.log).toHaveBeenCalledWith('warn', expect.stringContaining('update restart ignored: update is not ready'));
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
  it('ticket 1926: the installer refusing the update stops nothing and says why', async () => {
    const { c, u, deps } = setup();
    Object.assign(u, { stage: () => Promise.reject(new Error('code signature did not validate')) });
    c.check();
    u.emit('update-downloaded', { version: '0.2.0' });
    const p = c.install();
    await vi.advanceTimersByTimeAsync(3000);
    await p;
    expect(deps.prepareForQuit).not.toHaveBeenCalled();
    expect(c.getStatus()).toMatchObject({ phase: 'ready', version: '0.2.0', applyError: 'code signature did not validate' });
  });

  it('ticket 1926: work started while the installer prepared is asked about again; declined, nothing stops', async () => {
    const { u, deps } = setup();
    let busy = ['one'];
    const confirmRestart = vi.fn(async () => false);
    Object.assign(u, { stage: async () => { busy = ['one', 'two']; } });
    const c = new UpdaterController({ ...deps, working: async () => busy, confirmRestart });
    c.check();
    u.emit('update-downloaded', { version: '0.2.0' });
    const p = c.install({ confirmed: true });
    await vi.advanceTimersByTimeAsync(3000);
    await p;
    expect(confirmRestart).toHaveBeenCalledOnce();
    expect(deps.prepareForQuit).not.toHaveBeenCalled();
    expect(c.getStatus()).toMatchObject({ phase: 'ready', version: '0.2.0' });
  });

  it('ticket 1926: a failure after the host was stopped starts the app again', async () => {
    const { c, u, deps } = setup();
    const relaunch = vi.fn();
    Object.assign(deps, { relaunch });
    c.check();
    u.emit('update-downloaded', { version: '0.2.0' });
    const p = c.install();
    await vi.advanceTimersByTimeAsync(3000);
    await p;
    u.emit('error', new Error('could not replace the app'));
    expect(relaunch).toHaveBeenCalledOnce();
  });

  it('a failing shutdown starts the app again', async () => {
    const { c, u, deps } = setup();
    const relaunch = vi.fn();
    Object.assign(deps, { relaunch });
    deps.prepareForQuit.mockRejectedValueOnce(new Error('flush failed'));
    c.check();
    u.emit('update-downloaded', { version: '0.2.0' });
    const p = c.install();
    await vi.advanceTimersByTimeAsync(3000);
    await p;
    expect(relaunch).toHaveBeenCalledOnce();
    expect(u.quitAndInstall).not.toHaveBeenCalled();
  });
});

describe('newest release replaces a downloaded one (IDX-226)', () => {
  function withSkip(initial?: string, chatsWorking?: () => Promise<boolean>) {
    const s = setup();
    let skipped = initial;
    const skipStore = { get: () => skipped, set: vi.fn((v: string) => { skipped = v; }) };
    const c = new UpdaterController({ ...s.deps, skipStore, ...(chatsWorking ? { chatsWorking } : {}) });
    c.check();
    return { ...s, c, skipStore };
  }
  const phases = (st: UpdateStatus[]) => st.map((x) => ('version' in x ? `${x.phase}:${x.version}` : x.phase));

  it('compares versions numerically, with pre-releases below the release', () => {
    expect(isNewerVersion('0.1.24', '0.1.23')).toBe(true);
    expect(isNewerVersion('0.1.9', '0.1.10')).toBe(false);
    expect(isNewerVersion('0.2.0', '0.1.99')).toBe(true);
    expect(isNewerVersion('0.1.23', '0.1.23')).toBe(false);
    expect(isNewerVersion('0.1.24-beta.1', '0.1.24')).toBe(false);
    expect(isNewerVersion('0.1.24', '0.1.24-beta.1')).toBe(true);
    expect(isNewerVersion('0.1.86-nightly.20261114', '0.1.86-nightly.20261113')).toBe(true);
    expect(isNewerVersion('0.1.86-nightly.20261113', '0.1.86-nightly.20261114')).toBe(false);
    expect(isNewerVersion('garbage', '0.1.0')).toBe(false);
  });

  it('ready 0.1.23, then 0.1.24 appears: 0.1.23 is dropped, 0.1.24 downloads, and becomes the ready one', () => {
    const { c, u, statuses, deps } = withSkip();
    u.emit('update-available', { version: '0.1.23' });
    u.emit('update-downloaded', { version: '0.1.23' });
    statuses.length = 0;
    c.check(); // the 4-hourly check
    u.emit('checking-for-update');
    u.emit('update-available', { version: '0.1.24' });
    expect(c.getStatus()).toEqual({ phase: 'available', version: '0.1.24', replaces: '0.1.23' });
    u.emit('download-progress', { percent: 41.6 });
    expect(c.getStatus()).toEqual({ phase: 'downloading', version: '0.1.24', percent: 42, replaces: '0.1.23' });
    u.emit('update-downloaded', { version: '0.1.24' });
    expect(c.getStatus()).toEqual({ phase: 'ready', version: '0.1.24', checkedAt: 1000 });
    expect(phases(statuses)).not.toContain('ready:0.1.23'); // never offered again
    expect(deps.notify.mock.calls.map(([n]) => n)).toEqual([{ kind: 'ready', version: '0.1.23', manual: false }, { kind: 'ready', version: '0.1.24', manual: false }]);
  });

  it('a check that finds the same ready version changes nothing and does not flicker or re-announce', () => {
    const { c, u, statuses, deps } = withSkip();
    u.emit('update-downloaded', { version: '0.1.23' });
    statuses.length = 0;
    c.check();
    u.emit('checking-for-update');
    u.emit('update-available', { version: '0.1.23' });
    u.emit('download-progress', { percent: 100 });
    u.emit('update-downloaded', { version: '0.1.23' });
    expect(phases(statuses)).toEqual(['ready:0.1.23', 'ready:0.1.23']);
    expect(deps.notify).toHaveBeenCalledOnce();
  });

  it('"Check for updates" with an update ready really checks (it used to just repeat "ready")', () => {
    const { c, u, statuses } = withSkip();
    u.emit('update-downloaded', { version: '0.1.23' });
    u.checkForUpdates.mockClear();
    c.check({ manual: true, quiet: true });
    expect(u.checkForUpdates).toHaveBeenCalledOnce();
    u.emit('checking-for-update');
    expect(c.getStatus()).toMatchObject({ phase: 'ready', version: '0.1.23', checking: true });
    u.emit('update-not-available', { version: '0.1.23' });
    expect(c.getStatus()).toEqual({ phase: 'ready', version: '0.1.23', checkedAt: 1000 });
    expect(statuses.some((x) => x.phase === 'checking')).toBe(false);
  });

  it('a menu check with nothing newer answers "ready" in a dialog; About / Retry checks answer only in the status', () => {
    const { c, u, deps } = withSkip();
    u.emit('update-downloaded', { version: '0.1.23' });
    deps.notify.mockClear();
    c.check({ manual: true, quiet: true });
    u.emit('update-available', { version: '0.1.23' });
    expect(deps.notify).not.toHaveBeenCalled();
    c.check({ manual: true });
    u.emit('update-available', { version: '0.1.23' });
    expect(deps.notify).toHaveBeenCalledExactlyOnceWith({ kind: 'ready', version: '0.1.23', manual: true });
  });

  it('every check state is visible: checking, up to date (version + time), downloading with percent, failed with a plain reason, Retry', async () => {
    const { c, u } = withSkip();
    u.emit('checking-for-update');
    expect(c.getStatus()).toEqual({ phase: 'checking' });
    u.emit('update-not-available', {});
    expect(c.getStatus()).toEqual({ phase: 'current', version: '0.1.0', checkedAt: 1000 });
    c.check({ manual: true, quiet: true });
    u.emit('update-available', { version: '0.2.0' });
    u.emit('download-progress', { percent: 7 });
    expect(c.getStatus()).toEqual({ phase: 'downloading', version: '0.2.0', percent: 7 });
    u.emit('error', new Error('HTTP 503: Service Unavailable\n    at stack line'));
    expect(c.getStatus()).toEqual({ phase: 'error', message: 'HTTP 503: Service Unavailable', version: '0.2.0', failedAt: 1000 });
    u.checkForUpdates.mockClear();
    c.check({ manual: true, quiet: true }); // Retry
    expect(u.checkForUpdates).toHaveBeenCalledOnce();
  });

  it('a menu check during a download says it is downloading and does not start a second check', () => {
    const { c, u, deps } = withSkip();
    u.emit('update-available', { version: '0.2.0' });
    u.checkForUpdates.mockClear();
    c.check({ manual: true });
    expect(u.checkForUpdates).not.toHaveBeenCalled();
    expect(deps.notify).toHaveBeenLastCalledWith({ kind: 'downloading', version: '0.2.0' });
  });

  it('a failed check while an update is ready keeps it installable and shows the reason', () => {
    const { c, u } = withSkip();
    u.emit('update-downloaded', { version: '0.1.23' });
    c.check({ manual: true, quiet: true });
    u.emit('error', new Error('Code signature did not pass validation'));
    expect(c.getStatus()).toEqual({ phase: 'ready', version: '0.1.23', checkedAt: 1000, error: 'Code signature did not pass validation', failedAt: 1000 });
  });

  it('Skip this version stores it, goes quiet, and offers only an even newer one', () => {
    const { c, u, deps, skipStore } = withSkip();
    u.emit('update-downloaded', { version: '0.1.23' });
    deps.notify.mockClear();
    c.skip();
    expect(skipStore.set).toHaveBeenCalledWith('0.1.23');
    expect(c.getStatus()).toMatchObject({ phase: 'ready', version: '0.1.23', skipped: true });
    u.emit('update-downloaded', { version: '0.1.23' }); // re-verified later: still quiet
    expect(deps.notify).not.toHaveBeenCalled();
    u.emit('update-available', { version: '0.1.24' });
    u.emit('update-downloaded', { version: '0.1.24' });
    expect(c.getStatus()).toEqual({ phase: 'ready', version: '0.1.24', checkedAt: 1000 });
    expect(deps.notify).toHaveBeenCalledExactlyOnceWith({ kind: 'ready', version: '0.1.24', manual: false });
  });

  it('a skip from an earlier launch holds: that version downloads silently', () => {
    const { u, deps, c } = withSkip('0.1.23');
    u.emit('update-downloaded', { version: '0.1.23' });
    expect(c.getStatus()).toMatchObject({ skipped: true });
    expect(deps.notify).not.toHaveBeenCalled();
  });

  it('skip does nothing unless an update is ready', () => {
    const { c, skipStore } = withSkip();
    c.skip();
    expect(skipStore.set).not.toHaveBeenCalled();
  });

  it('never nags during a working chat: a background "ready" is not announced; a menu check is still answered', async () => {
    const { c, u, deps } = withSkip(undefined, async () => true);
    u.emit('update-downloaded', { version: '0.1.23' });
    await vi.advanceTimersByTimeAsync(0);
    expect(deps.notify).not.toHaveBeenCalled();
    expect(c.getStatus()).toMatchObject({ phase: 'ready', version: '0.1.23' }); // still shown quietly
    c.check({ manual: true });
    u.emit('update-available', { version: '0.1.23' }); // the user asked and it is already here: answered at once
    expect(deps.notify).toHaveBeenCalledExactlyOnceWith({ kind: 'ready', version: '0.1.23', manual: true });
  });

  it('with no chat working the background announcement goes out', async () => {
    const { u, deps } = withSkip(undefined, async () => false);
    u.emit('update-downloaded', { version: '0.1.23' });
    await vi.advanceTimersByTimeAsync(0);
    expect(deps.notify).toHaveBeenCalledOnce();
  });

  it('a late ready notice is dropped when the version was skipped while the host was answering', async () => {
    let release!: (busy: boolean) => void;
    const { c, u, deps } = withSkip(undefined, () => new Promise<boolean>((resolve) => { release = resolve; }));
    u.emit('update-downloaded', { version: '0.2.0' });
    c.skip();
    release(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(deps.notify).not.toHaveBeenCalled();
  });

  it('does not install if updates were paused while the restart dialog was up', async () => {
    const s = setup();
    const c = new UpdaterController({ ...s.deps, confirmRestart: async () => { c.pause(); return true; } });
    c.check();
    s.u.emit('update-downloaded', { version: '0.2.0' });
    await c.install();
    expect(s.u.quitAndInstall).not.toHaveBeenCalled();
    expect(c.getStatus().phase).toBe('ready');
  });

  it('does not install if updates were paused during the install delay', async () => {
    const s = setup();
    const c = new UpdaterController({ ...s.deps, confirmRestart: async () => true });
    c.check();
    s.u.emit('update-downloaded', { version: '0.2.0' });
    const p = c.install();
    await vi.advanceTimersByTimeAsync(0);
    c.pause();
    await vi.advanceTimersByTimeAsync(3000);
    await p;
    expect(s.u.quitAndInstall).not.toHaveBeenCalled();
  });

  it('Restart to update on a working chat asks first (naming them) and a decline keeps the update ready', async () => {
    const s = setup();
    const confirmRestart = vi.fn(async () => false);
    const c = new UpdaterController({ ...s.deps, confirmRestart });
    c.check();
    s.u.emit('update-downloaded', { version: '0.1.24' });
    await c.install();
    expect(confirmRestart).toHaveBeenCalledOnce();
    expect(s.u.quitAndInstall).not.toHaveBeenCalled();
    expect(c.getStatus()).toMatchObject({ phase: 'ready', version: '0.1.24' });
  });

  it('IDX-1558: a window that already asked the person (confirmed) installs with no native question', async () => {
    const s = setup();
    const confirmRestart = vi.fn(async () => false);
    const c = new UpdaterController({ ...s.deps, confirmRestart });
    c.check();
    s.u.emit('update-downloaded', { version: '0.1.24' });
    const p = c.install({ confirmed: true });
    await vi.advanceTimersByTimeAsync(5000);
    await p;
    expect(confirmRestart).not.toHaveBeenCalled();
    expect(s.u.quitAndInstall).toHaveBeenCalledOnce();
  });

  it('a downloaded update never restarts the app by itself (ticket 385)', async () => {
    const s = setup();
    const confirmRestart = vi.fn(async () => true);
    const c = new UpdaterController({ ...s.deps, confirmRestart });
    c.check();
    s.u.emit('update-downloaded', { version: '0.1.24' });
    await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000);
    expect(s.u.quitAndInstall).not.toHaveBeenCalled();
    expect(s.u.autoInstallOnAppQuit).toBe(false);
    expect(confirmRestart).not.toHaveBeenCalled();
    expect(c.getStatus()).toMatchObject({ phase: 'ready' });
  });

  it('plain reasons: network trouble in words, other errors cut to their first line', () => {
    expect(plainReason('net::ERR_INTERNET_DISCONNECTED')).toMatch(/internet connection/);
    expect(plainReason('x'.repeat(300))).toHaveLength(160);
    expect(plainReason('')).toBe('Unknown error.');
  });
});

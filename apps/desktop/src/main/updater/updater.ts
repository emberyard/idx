import type { UpdateStatus } from '../../shared/bridge';
import { UPDATE_NO_RELEASE } from '@idx/protocol/config-desktop';
import type { Level, Log } from '../log';

export type UpdaterEvent = 'checking-for-update' | 'update-available' | 'update-not-available' | 'download-progress' | 'update-downloaded' | 'error';

export interface UpdaterLike {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  allowDowngrade: boolean;
  on(event: UpdaterEvent, cb: (arg: unknown) => void): unknown;
  checkForUpdates(): Promise<unknown>;
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void;
}

/**
 * IDX-41: what the user should be told outside Settings. A check started from the menu answers either way (like any
 * Mac app's "Check for Updates…"); a downloaded update is announced once per version, whoever started the check.
 */
export type UpdateNotice =
  | { kind: 'current' }
  | { kind: 'disabled' }
  | { kind: 'downloading'; version: string }
  | { kind: 'failed'; message: string }
  | { kind: 'ready'; version: string };

export interface UpdaterDeps {
  /** IDX-41: surfaces an UpdateNotice (dialog / notification). Optional so tests can leave it out. */
  notify?: (n: UpdateNotice) => void;
  updater: UpdaterLike;
  isDev: boolean;
  emit(s: UpdateStatus): void;
  resetNetwork(): Promise<void>;
  /**
   * IDX-48: asked before every install (window pill, notification, Settings): false keeps the update ready and
   * changes nothing. Main answers through the ⌘Q running-chats guard.
   */
  confirmRestart?: () => Promise<boolean>;
  /** Flush window state and stop the host before squirrel swaps the bundle. */
  prepareForQuit(): Promise<void>;
  log: Log;
  checkDelayMs: number;
  periodicMs: number;
  installDelayMs: number;
  retryBackoffMs: readonly number[];
}

export function isNetworkError(msg: string): boolean {
  return /net::|ERR_(FAILED|INTERNET_DISCONNECTED|NETWORK_CHANGED|CONNECTION|NAME_NOT_RESOLVED|TIMED_OUT|ADDRESS_UNREACHABLE)|ENOTFOUND|ETIMEDOUT|ECONNRESET|ECONNREFUSED|ECONNABORTED|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|getaddrinfo|socket hang up|network\s+error/i.test(msg);
}

/** No release has been published to the update feed yet: expected for a new app, not a failure. */
export function isNoReleaseError(err: unknown): boolean {
  const code = typeof err === 'object' && err !== null ? (err as { code?: unknown }).code : undefined;
  const message = err instanceof Error ? err.message : String(err);
  return code === UPDATE_NO_RELEASE.code || message.includes(UPDATE_NO_RELEASE.message);
}

/** electron-updater's line when a differential download fails and it falls back to the full file. */
export const DIFF_FALLBACK_MESSAGE = 'Cannot download differentially, fallback to full download';

/**
 * Level for a line from electron-updater's own logger, or null to drop it. Its stack dump of the
 * no-release error is dropped: the controller logs that state once as INFO. A differential-download fallback is
 * logged as ERROR there but is benign (the full zip is downloaded and verified), so it is INFO here; diff-cache.ts
 * keeps the cache consistent so it should no longer happen.
 */
export function updaterLogLevel(level: Level, msg: string): Level | null {
  if (level !== 'error') return level;
  if (msg.includes(UPDATE_NO_RELEASE.message)) return null;
  return msg.includes(DIFF_FALLBACK_MESSAGE) ? 'info' : level;
}

const versionOf = (info: unknown): string =>
  typeof info === 'object' && info !== null && typeof (info as { version?: unknown }).version === 'string' ? (info as { version: string }).version : 'unknown';
const percentOf = (p: unknown): number =>
  typeof p === 'object' && p !== null && typeof (p as { percent?: unknown }).percent === 'number' ? (p as { percent: number }).percent : 0;

export class UpdaterController {
  private status: UpdateStatus = { phase: 'idle' };
  private retries = 0;
  private noReleaseLogged = false;
  private initialized = false;
  /** A check the user asked for (menu / About) is in flight: it ends with a notice either way. */
  private manual = false;
  private announced: string | undefined;
  /** A restart confirmation is on screen: further clicks wait for it. */
  private confirming = false;

  constructor(private readonly d: UpdaterDeps) {}

  getStatus(): UpdateStatus { return this.status; }

  start(): void {
    if (this.d.isDev) { this.set({ phase: 'disabled', reason: 'dev' }); return; }
    this.init();
    setTimeout(() => this.background(), this.d.checkDelayMs);
    setInterval(() => this.background(), this.d.periodicMs);
  }

  check(opts: { manual?: boolean } = {}): void {
    if (this.d.isDev) {
      this.set({ phase: 'disabled', reason: 'dev' });
      if (opts.manual) this.d.notify?.({ kind: 'disabled' }); // the menu item must never do nothing
      return;
    }
    // Already downloaded: asking again just repeats "ready" (re-checking would announce "downloading" and then nothing).
    if (opts.manual && this.status.phase === 'ready') { this.d.notify?.({ kind: 'ready', version: this.status.version }); return; }
    this.init();
    if (opts.manual) this.manual = true;
    this.retries = 0;
    void this.run();
  }

  /** A scheduled check. A manual flag left by a check that never reported back must not make this one speak. */
  private background(): void {
    if (this.status.phase !== 'checking') this.manual = false;
    this.check();
  }

  async install(): Promise<void> {
    if (this.status.phase !== 'ready' || this.confirming) return;
    if (this.d.confirmRestart) {
      this.confirming = true;
      let ok = false;
      try { ok = await this.d.confirmRestart(); } catch (err) { this.d.log('warn', `restart confirmation failed: ${String(err)}`); } finally { this.confirming = false; }
      if (!ok) { this.d.log('info', 'update restart declined (chats running)'); return; }
      if (this.status.phase !== 'ready') return; // something else moved on while the dialog was up
    }
    const version = this.status.version;
    this.set({ phase: 'installing', version });
    try {
      await new Promise<void>((resolve) => { setTimeout(resolve, this.d.installDelayMs); }); // let the UI show "Installing…"
      await this.d.prepareForQuit();
      // silent=true: our own UI, avoids a squirrel.mac race; forceRunAfter=true: relaunch.
      this.d.updater.quitAndInstall(true, true);
    } catch (err) {
      // never leave a "Restart" button that does nothing: back to ready, so it can be tried again
      this.d.log('error', `update install failed: ${String(err)}`);
      this.set({ phase: 'ready', version });
    }
  }

  private init(): void {
    if (this.initialized) return;
    this.initialized = true;
    const u = this.d.updater;
    u.autoDownload = true;
    u.autoInstallOnAppQuit = false; // Yantra v0.27.4: both install paths racing → SIGTRAP
    u.allowDowngrade = false;
    u.on('checking-for-update', () => this.set({ phase: 'checking' }));
    u.on('update-available', (info) => {
      const version = versionOf(info);
      this.set({ phase: 'available', version });
      // A menu check hears "downloading" now and "ready" when it lands; it is not answered twice.
      if (this.manual) { this.manual = false; this.d.notify?.({ kind: 'downloading', version }); }
    });
    u.on('update-not-available', () => { this.retries = 0; this.set({ phase: 'current' }); this.answerManual({ kind: 'current' }); });
    u.on('download-progress', (p) => this.set({ phase: 'downloading', percent: Math.round(percentOf(p)) }));
    u.on('update-downloaded', (info) => {
      this.retries = 0;
      const version = versionOf(info);
      this.set({ phase: 'ready', version });
      this.manual = false;
      if (this.announced !== version) { this.announced = version; this.d.notify?.({ kind: 'ready', version }); }
    });
    u.on('error', (err) => this.onError(err));
  }

  private async run(): Promise<void> {
    try {
      await this.d.updater.checkForUpdates();
    } catch (err) {
      // The 'error' event drives state; the no-release case is already logged there as INFO.
      if (!isNoReleaseError(err)) this.d.log('warn', `checkForUpdates rejected: ${String(err)}`);
    }
  }

  private onError(err: unknown): void {
    const message = err instanceof Error ? err.message : String(err);
    if (isNoReleaseError(err)) {
      if (!this.noReleaseLogged) this.d.log('info', 'updater: no published release yet; nothing to update to');
      this.noReleaseLogged = true;
      this.retries = 0;
      this.set({ phase: 'current' });
      this.answerManual({ kind: 'current' });
      return;
    }
    this.d.log('error', `updater error: ${message}`);
    const delay = this.d.retryBackoffMs[this.retries];
    if (isNetworkError(message) && delay !== undefined) {
      this.retries += 1;
      void this.d.resetNetwork().finally(() => { setTimeout(() => { void this.run(); }, delay); });
      return;
    }
    this.retries = 0;
    this.set({ phase: 'error', message });
    this.answerManual({ kind: 'failed', message });
  }

  /** Tell the user how a check they asked for ended (background checks stay quiet). */
  private answerManual(n: UpdateNotice): void {
    if (!this.manual) return;
    this.manual = false;
    this.d.notify?.(n);
  }

  private set(s: UpdateStatus): void {
    this.status = s;
    this.d.emit(s);
  }
}

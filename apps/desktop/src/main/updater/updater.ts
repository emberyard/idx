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

export interface UpdaterDeps {
  updater: UpdaterLike;
  isDev: boolean;
  emit(s: UpdateStatus): void;
  resetNetwork(): Promise<void>;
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

/**
 * Level for a line from electron-updater's own logger, or null to drop it. Its stack dump of the
 * no-release error is dropped: the controller logs that state once as INFO.
 */
export function updaterLogLevel(level: Level, msg: string): Level | null {
  return level === 'error' && msg.includes(UPDATE_NO_RELEASE.message) ? null : level;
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

  constructor(private readonly d: UpdaterDeps) {}

  getStatus(): UpdateStatus { return this.status; }

  start(): void {
    if (this.d.isDev) { this.set({ phase: 'disabled', reason: 'dev' }); return; }
    this.init();
    setTimeout(() => this.check(), this.d.checkDelayMs);
    setInterval(() => this.check(), this.d.periodicMs);
  }

  check(): void {
    if (this.d.isDev) { this.set({ phase: 'disabled', reason: 'dev' }); return; }
    this.init();
    this.retries = 0;
    void this.run();
  }

  async install(): Promise<void> {
    if (this.status.phase !== 'ready') return;
    const version = this.status.version;
    this.set({ phase: 'installing', version });
    await new Promise<void>((resolve) => { setTimeout(resolve, this.d.installDelayMs); }); // let the UI show "Installing…"
    await this.d.prepareForQuit();
    // silent=true: our own UI, avoids a squirrel.mac race; forceRunAfter=true: relaunch.
    this.d.updater.quitAndInstall(true, true);
  }

  private init(): void {
    if (this.initialized) return;
    this.initialized = true;
    const u = this.d.updater;
    u.autoDownload = true;
    u.autoInstallOnAppQuit = false; // Yantra v0.27.4: both install paths racing → SIGTRAP
    u.allowDowngrade = false;
    u.on('checking-for-update', () => this.set({ phase: 'checking' }));
    u.on('update-available', (info) => this.set({ phase: 'available', version: versionOf(info) }));
    u.on('update-not-available', () => { this.retries = 0; this.set({ phase: 'idle' }); });
    u.on('download-progress', (p) => this.set({ phase: 'downloading', percent: Math.round(percentOf(p)) }));
    u.on('update-downloaded', (info) => { this.retries = 0; this.set({ phase: 'ready', version: versionOf(info) }); });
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
      this.set({ phase: 'idle' });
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
  }

  private set(s: UpdateStatus): void {
    this.status = s;
    this.d.emit(s);
  }
}

import type { UpdateStatus } from '../../shared/bridge';
import { parseHeadlines } from '@idx/protocol/changelog';
import { QUIT_GUARD, UPDATE_INSTALL_QUIT_TIMEOUT_MS, UPDATE_NO_RELEASE, UPDATE_REASON_MAX } from '@idx/protocol/config-desktop';
import type { Level, Log } from '../log';

export type UpdaterEvent = 'checking-for-update' | 'update-available' | 'update-not-available' | 'download-progress' | 'update-downloaded' | 'error';

export interface UpdaterLike {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  allowDowngrade: boolean;
  on(event: UpdaterEvent, cb: (arg: unknown) => void): unknown;
  checkForUpdates(): Promise<unknown>;
  /** ticket 1926: the system installer fetches and checks the downloaded update, with everything still running. Rejects when it cannot. */
  stage?(): Promise<void>;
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
  /** `manual`: the user asked (menu check): answer with a dialog; otherwise a quiet notification. */
  | { kind: 'ready'; version: string; manual?: boolean };

export interface UpdaterDeps {
  /** IDX-41: surfaces an UpdateNotice (dialog / notification). Optional so tests can leave it out. */
  notify?: (n: UpdateNotice) => void;
  updater: UpdaterLike;
  isDev: boolean;
  /** IDX-226: the running app version (shown with "up to date"). */
  currentVersion?: string;
  now?: () => number;
  /** IDX-226: the version the user skipped (config key `update.skippedVersion`). */
  skipStore?: { get(): string | undefined; set(version: string): void };
  /** IDX-226: true while any chat is mid-turn: a background "ready" is then never announced (the footer shows it quietly). */
  chatsWorking?: () => Promise<boolean>;
  /** ticket 1926: one label per chat working or waiting now; looked at again after the installer's fetch, before anything stops. */
  working?: () => Promise<readonly string[]>;
  emit(s: UpdateStatus): void;
  resetNetwork(): Promise<void>;
  /**
   * IDX-48: asked before every install (window pill, notification, Settings): false keeps the update ready and
   * changes nothing. Main answers through the ⌘Q running-chats guard.
   */
  confirmRestart?: () => Promise<boolean>;
  /** Flush window state and stop the host before squirrel swaps the bundle. */
  prepareForQuit(): Promise<void>;
  /** ticket 1926: start the app again. The only way back once the host was stopped and the install did not happen. */
  relaunch(): void;
  log: Log;
  checkDelayMs: number;
  periodicMs: number;
  installDelayMs: number;
  retryBackoffMs: readonly number[];
  /** IDX-395: background re-check delays after a failed check (last one repeats); empty = no background retry. */
  checkRetryMs: readonly number[];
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

/** Numeric dotted compare. A release sorts above its own pre-release. Two pre-releases compare by semver identifier. False when either side is unparsable. */
export function isNewerVersion(a: string, b: string): boolean {
  const parse = (v: string): { n: number[]; pre: string[] | null } | null => {
    const m = /^v?(\d+(?:\.\d+)*)(?:-([0-9A-Za-z.-]+))?(?:\+.*)?$/.exec(v.trim());
    if (!m?.[1]) return null;
    return { n: m[1].split('.').map(Number), pre: m[2] === undefined ? null : m[2].split('.') };
  };
  const x = parse(a); const y = parse(b);
  if (!x || !y) return false;
  for (let i = 0; i < Math.max(x.n.length, y.n.length); i++) {
    const d = (x.n[i] ?? 0) - (y.n[i] ?? 0);
    if (d !== 0) return d > 0;
  }
  if (x.pre === null && y.pre === null) return false;
  if (x.pre === null) return true;
  if (y.pre === null) return false;
  const len = Math.max(x.pre.length, y.pre.length);
  for (let i = 0; i < len; i++) {
    const xs = x.pre[i]; const ys = y.pre[i];
    if (xs === undefined) return false;
    if (ys === undefined) return true;
    const xn = /^[0-9]+$/.test(xs); const yn = /^[0-9]+$/.test(ys);
    if (xn && yn) {
      const d = Number(xs) - Number(ys);
      if (d !== 0) return d > 0;
    } else if (xn !== yn) return !xn; // a numeric identifier sorts below a non-numeric one
    else if (xs !== ys) return xs > ys;
  }
  return false;
}

/** A reason a person can read: network trouble in plain words, otherwise the first line of the error (capped). */
export function plainReason(message: string): string {
  if (isNetworkError(message)) return "Couldn't reach the update server. Check your internet connection.";
  const first = (message.split('\n')[0] ?? '').trim();
  return first.length > UPDATE_REASON_MAX ? `${first.slice(0, UPDATE_REASON_MAX - 1)}…` : first || 'Unknown error.';
}

const versionOf = (info: unknown): string =>
  typeof info === 'object' && info !== null && typeof (info as { version?: unknown }).version === 'string' ? (info as { version: string }).version : 'unknown';
const percentOf = (p: unknown): number =>
  typeof p === 'object' && p !== null && typeof (p as { percent?: unknown }).percent === 'number' ? (p as { percent: number }).percent : 0;

/** A chat is in `after` that was not in `before` (by label, counted), or nobody could say. */
function startedSince(before: readonly string[] | null, after: readonly string[] | null): boolean {
  if (after === null) return true;
  const left = [...(before ?? [])];
  return after.some((label) => { const i = left.indexOf(label); if (i < 0) return true; left.splice(i, 1); return false; });
}

export class UpdaterController {
  private status: UpdateStatus = { phase: 'idle' };
  private retries = 0;
  private noReleaseLogged = false;
  private initialized = false;
  /** A check the user asked for is in flight: 'dialog' (menu) ends with a notice, 'quiet' (About / Retry) only moves the status. */
  private manual: false | 'dialog' | 'quiet' = false;
  private announced: string | undefined;
  /** A restart confirmation is on screen: further clicks wait for it. */
  private confirming = false;
  /** ticket 1926: the host was stopped for an install, so nothing here works until the app restarts. */
  private stopped = false;
  /** The version downloaded and waiting for a restart (undefined while a newer one replaces it). */
  private readyVersion: string | undefined;
  /** The version being fetched right now, and the older ready one it replaces. */
  private incoming: { version: string; replaces?: string } | undefined;
  private checkedAt: number | undefined;
  /** IDX-395: the single pending background re-check after a failed check, and how far along the backoff it is. */
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  /** Network-error backoff. Separate from `retryTimer` because it is armed only after `resetNetwork` settles. */
  private netTimer: ReturnType<typeof setTimeout> | undefined;
  /** Bumped whenever a check, a pause, or a success should drop a network retry that has not fired yet. */
  private netGen = 0;
  private retryStep = 0;
  /** Headline changes by version, read from the release notes the feed carries (latest-mac.yml). */
  private readonly notes = new Map<string, string[]>();
  /** IDX-708: Install previous version has the updater: its events and checks are not ours until `resume()`. */
  private paused = false;

  constructor(private readonly d: UpdaterDeps) {}

  getStatus(): UpdateStatus { return this.status; }
  /** IDX-1958: false while `install` would be ignored. */
  canInstall(): boolean { return !this.paused && !this.confirming && this.status.phase === 'ready'; }

  /** IDX-708: hand the updater to Install previous version (no checks, events ignored) until `resume()`. */
  pause(): void { this.paused = true; this.clearRetryTimer(); }
  /** IDX-708: back to normal: the next scheduled check runs as usual. */
  resume(): void { this.paused = false; }
  get isPaused(): boolean { return this.paused; }

  start(): void {
    if (this.d.isDev) { this.set({ phase: 'disabled', reason: 'dev' }); return; }
    this.init();
    setTimeout(() => this.background(), this.d.checkDelayMs);
    setInterval(() => this.background(), this.d.periodicMs);
  }

  /**
   * IDX-226: a check ALWAYS runs, ready or not (it used to answer "ready" without looking, so a newer release never
   * replaced a downloaded one). A user check shows its outcome: `manual: true` as a dialog (menu), `quiet: true` only
   * in the status (About, Retry).
   */
  check(opts: { manual?: boolean; quiet?: boolean } = {}): void {
    if (this.paused) return;
    if (this.d.isDev) {
      this.set({ phase: 'disabled', reason: 'dev' });
      if (opts.manual && !opts.quiet) this.d.notify?.({ kind: 'disabled' }); // the menu item must never do nothing
      return;
    }
    const mode = opts.manual ? (opts.quiet ? 'quiet' : 'dialog') : false;
    const phase = this.status.phase;
    // A download or install is already under way: asking again only reports it.
    if (phase === 'available' || phase === 'downloading' || phase === 'installing') {
      if (mode === 'dialog' && this.incoming) this.d.notify?.({ kind: 'downloading', version: this.incoming.version });
      return;
    }
    this.init();
    if (mode) this.manual = mode;
    if (opts.manual) this.retryStep = 0; // the user asked: start the background backoff over
    this.clearRetryTimer(); // this check replaces the pending background one
    this.retries = 0;
    void this.run();
  }

  /** A scheduled check. A manual flag left by a check that never reported back must not make this one speak. */
  private background(): void {
    if (this.status.phase !== 'checking' && !(this.status.phase === 'ready' && this.status.checking)) this.manual = false;
    this.check();
  }

  /** "Skip this version": keeps the download, stops asking; only an even newer version is offered again. */
  skip(): void {
    if (this.status.phase !== 'ready') return;
    const version = this.status.version;
    this.d.skipStore?.set(version);
    this.d.log('info', `update ${version} skipped by the user`);
    this.set({ ...this.status, skipped: true });
  }

  private isSkipped(version: string): boolean {
    const skipped = this.d.skipStore?.get();
    return skipped !== undefined && !isNewerVersion(version, skipped);
  }

  private readyStatus(version: string, extra: { checking?: boolean; error?: string; failedAt?: number; applyError?: string } = {}): UpdateStatus {
    const skipped = this.isSkipped(version);
    const notes = this.notes.get(version);
    return { phase: 'ready', version, ...(notes && notes.length > 0 ? { notes } : {}), ...(skipped ? { skipped } : {}), ...(this.checkedAt === undefined ? {} : { checkedAt: this.checkedAt }), ...(extra.checking ? { checking: true } : {}), ...(extra.error === undefined ? {} : { error: extra.error }), ...(extra.failedAt === undefined ? {} : { failedAt: extra.failedAt }), ...(extra.applyError === undefined ? {} : { applyError: extra.applyError }) };
  }

  /** IDX-1558: `confirmed` = the window's own sheet already asked about running chats, so no native question follows. */
  async install(opts?: { confirmed?: boolean }): Promise<void> {
    // IDX-1636: every click is logged, and so is every reason it does nothing.
    this.d.log('info', `update restart requested (confirmed=${opts?.confirmed === true}, phase=${this.status.phase})`);
    if (this.paused || this.status.phase !== 'ready' || this.confirming) {
      this.d.log('warn', `update restart ignored: ${this.paused ? 'updater paused (rollback)' : this.confirming ? 'a restart question is already open' : `update is not ready (phase ${this.status.phase})`}`);
      return;
    }
    if (this.d.confirmRestart && opts?.confirmed !== true) {
      this.confirming = true;
      let ok = false;
      try { ok = await this.d.confirmRestart(); } catch (err) { this.d.log('warn', `restart confirmation failed: ${String(err)}`); } finally { this.confirming = false; }
      if (!ok) { this.d.log('info', 'update restart declined (chats running)'); return; }
      if (this.paused || this.status.phase !== 'ready') return; // rollback (or a newer build) took the updater while the dialog was up
    }
    const version = this.status.version;
    this.set({ phase: 'installing', version });
    const before = await this.busyNow();
    try {
      await new Promise<void>((resolve) => { setTimeout(resolve, this.d.installDelayMs); }); // let the UI show "Installing…"
      if (this.paused) { this.set(this.readyStatus(version)); return; }
      // ticket 1926: everything that can refuse the update (signature, disk, location) refuses here, while the chats still run.
      await this.d.updater.stage?.();
      if (this.paused) { this.set(this.readyStatus(version)); return; }
      // The fetch can take minutes: work that started meanwhile was not in the question the person answered, so ask again.
      if (this.d.confirmRestart && startedSince(before, await this.busyNow()) && !(await this.d.confirmRestart())) {
        this.d.log('info', 'update restart declined (new work started while the update was prepared)');
        this.set(this.readyStatus(version));
        return;
      }
      this.stopped = true;
      await this.d.prepareForQuit();
      // silent=true: our own UI, avoids a squirrel.mac race; forceRunAfter=true: relaunch.
      this.d.updater.quitAndInstall(true, true);
      setTimeout(() => { this.installFailed('the app did not quit'); }, UPDATE_INSTALL_QUIT_TIMEOUT_MS).unref?.();
    } catch (err) {
      this.installFailed(err instanceof Error ? err.message : String(err));
    }
  }

  /** null = the host did not say: never read as "nothing". */
  private async busyNow(): Promise<readonly string[] | null> {
    if (!this.d.working) return [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), QUIT_GUARD.checkTimeoutMs); });
    try { return await Promise.race([this.d.working(), late]); } catch { return null; } finally { clearTimeout(timer); }
  }

  /** Never a "Restart" button over a stopped app: before the stop, back to ready with the reason; after it, start again. */
  private installFailed(message: string): void {
    if (this.status.phase !== 'installing') return;
    this.d.log('error', `update install failed: ${message}`);
    if (this.stopped) { this.d.relaunch(); return; }
    this.set(this.readyStatus(this.status.version, { applyError: plainReason(message), failedAt: this.now() }));
  }

  private init(): void {
    if (this.initialized) return;
    this.initialized = true;
    const real = this.d.updater;
    // IDX-708: while paused, the events belong to Install previous version.
    const u = { on: (event: UpdaterEvent, cb: (arg: unknown) => void): void => { real.on(event, (arg) => { if (!this.paused) cb(arg); }); } };
    real.autoDownload = true;
    real.autoInstallOnAppQuit = false; // Yantra v0.27.4: both install paths racing → SIGTRAP
    real.allowDowngrade = false;
    u.on('checking-for-update', () => {
      // A ready update stays visible through a background check; a user check shows "checking" on it.
      if (this.readyVersion !== undefined) { if (this.manual) this.set(this.readyStatus(this.readyVersion, { checking: true })); return; }
      this.set({ phase: 'checking' });
    });
    u.on('update-available', (info) => {
      this.checkSucceeded();
      const version = versionOf(info);
      this.rememberNotes(version, info);
      const ready = this.readyVersion;
      if (ready !== undefined && !isNewerVersion(version, ready)) {
        // The feed's newest is the one already downloaded (electron-updater re-announces it): nothing changes.
        this.checkedAt = this.now();
        this.set(this.readyStatus(ready));
        this.answerManual({ kind: 'ready', version: ready, manual: true });
        return;
      }
      if (ready !== undefined) this.d.log('info', `update ${version} appeared while ${ready} was ready: dropping ${ready}, downloading ${version}`);
      this.readyVersion = undefined;
      this.incoming = { version, ...(ready === undefined ? {} : { replaces: ready }) };
      this.set({ phase: 'available', ...this.incoming, ...this.notesFor(version) });
      // A menu check hears "downloading" now and "ready" when it lands; it is not answered twice.
      if (this.manual) { const m = this.manual; this.manual = false; if (m === 'dialog') this.d.notify?.({ kind: 'downloading', version }); }
    });
    u.on('update-not-available', () => {
      this.retries = 0;
      this.checkSucceeded();
      this.checkedAt = this.now();
      if (this.readyVersion !== undefined) { this.set(this.readyStatus(this.readyVersion)); this.answerManual({ kind: 'ready', version: this.readyVersion, manual: true }); return; }
      this.set({ phase: 'current', version: this.d.currentVersion ?? 'unknown', checkedAt: this.checkedAt });
      this.answerManual({ kind: 'current' });
    });
    u.on('download-progress', (p) => {
      if (this.readyVersion !== undefined) return; // re-verifying the update that is already here
      this.set({ phase: 'downloading', version: this.incoming?.version ?? '', percent: Math.round(percentOf(p)), ...(this.incoming?.replaces === undefined ? {} : { replaces: this.incoming.replaces }), ...this.notesFor(this.incoming?.version ?? '') });
    });
    u.on('update-downloaded', (info) => {
      this.retries = 0;
      this.checkSucceeded();
      const version = versionOf(info);
      this.rememberNotes(version, info);
      this.readyVersion = version;
      this.incoming = undefined;
      this.checkedAt = this.now();
      const manual = this.manual;
      this.manual = false;
      this.set(this.readyStatus(version));
      if (this.announced === version || this.isSkipped(version)) return;
      this.announced = version;
      this.announceReady(version, manual === 'dialog');
    });
    u.on('error', (err) => this.onError(err));
  }

  private rememberNotes(version: string, info: unknown): void {
    const notes = parseHeadlines(typeof info === 'object' && info !== null ? (info as { releaseNotes?: unknown }).releaseNotes : undefined);
    if (notes.length > 0) this.notes.set(version, notes);
  }

  private notesFor(version: string): { notes?: string[] } {
    const notes = this.notes.get(version);
    return notes && notes.length > 0 ? { notes } : {};
  }

  private now(): number { return (this.d.now ?? Date.now)(); }

  /** A downloaded update is announced once per version, and never while a chat is working (the footer shows it quietly). */
  private announceReady(version: string, manual: boolean): void {
    const tell = (): void => this.d.notify?.({ kind: 'ready', version, manual });
    if (manual || !this.d.chatsWorking) { tell(); return; }
    const current = (): boolean => this.readyVersion === version && !this.isSkipped(version);
    this.d.chatsWorking().then((busy) => {
      if (!current()) return; // skipped, or a newer build replaced it, while the host was answering
      if (busy) this.d.log('info', `update ${version} ready; not announced while chats are working`);
      else tell();
    }, () => { if (current()) tell(); }); // no answer from the host: announce, unless this version is no longer the one waiting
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
    // ticket 1926: the installer's own failure arrives as an event, not a throw. Before the stop `stage` rejects with it.
    if (this.status.phase === 'installing') { if (this.stopped) this.installFailed(message); return; }
    if (isNoReleaseError(err)) {
      if (!this.noReleaseLogged) this.d.log('info', 'updater: no published release yet; nothing to update to');
      this.noReleaseLogged = true;
      this.retries = 0;
      this.checkSucceeded();
      this.checkedAt = this.now();
      if (this.readyVersion !== undefined) { this.set(this.readyStatus(this.readyVersion)); return; }
      this.set({ phase: 'current', version: this.d.currentVersion ?? 'unknown', checkedAt: this.checkedAt });
      this.answerManual({ kind: 'current' });
      return;
    }
    this.d.log('error', `updater error: ${message}`);
    const delay = this.d.retryBackoffMs[this.retries];
    if (isNetworkError(message) && delay !== undefined) {
      this.retries += 1;
      this.clearNetTimer(); // one pending network retry; a second error must not leave the previous timer armed
      const gen = this.netGen;
      void this.d.resetNetwork().finally(() => {
        if (gen !== this.netGen || this.paused) return;
        this.netTimer = setTimeout(() => {
          this.netTimer = undefined;
          if (gen !== this.netGen || this.paused) return;
          void this.run();
        }, delay);
      });
      return;
    }
    this.retries = 0;
    const reason = plainReason(message);
    const failedAt = this.now();
    if (this.readyVersion !== undefined) this.set(this.readyStatus(this.readyVersion, { error: reason, failedAt })); // the downloaded update is still there
    else this.set({ phase: 'error', message: reason, failedAt, ...(this.incoming ? { version: this.incoming.version } : {}) });
    if (!this.incoming) this.scheduleCheckRetry(); // a failed CHECK keeps trying quietly; a failed download waits for Retry / the next periodic check
    this.answerManual({ kind: 'failed', message: reason });
  }

  /** IDX-395: a check got an answer: the background backoff starts over and nothing is pending. */
  private checkSucceeded(): void {
    this.retryStep = 0;
    this.clearRetryTimer();
  }

  private clearRetryTimer(): void {
    if (this.retryTimer !== undefined) { clearTimeout(this.retryTimer); this.retryTimer = undefined; }
    this.clearNetTimer();
  }

  private clearNetTimer(): void {
    this.netGen += 1;
    if (this.netTimer !== undefined) { clearTimeout(this.netTimer); this.netTimer = undefined; }
  }

  /** IDX-395: one timer, re-armed after each failed check with the next (longer, capped) delay; `check()` and success disarm it. */
  private scheduleCheckRetry(): void {
    const steps = this.d.checkRetryMs;
    const delay = steps[Math.min(this.retryStep, steps.length - 1)];
    if (delay === undefined) return;
    this.retryStep += 1;
    this.clearRetryTimer();
    this.retryTimer = setTimeout(() => { this.retryTimer = undefined; this.background(); }, delay);
    this.d.log('info', `update check failed; trying again in ${delay} ms`);
  }

  /** Tell the user how a check they asked for ended (background checks stay quiet). */
  private answerManual(n: UpdateNotice): void {
    const m = this.manual;
    if (!m) return;
    this.manual = false;
    if (m === 'dialog') this.d.notify?.(n);
  }

  private set(s: UpdateStatus): void {
    this.status = s;
    this.d.emit(s);
  }
}

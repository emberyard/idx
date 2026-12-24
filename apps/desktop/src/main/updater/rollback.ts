import { ROLLBACK, UPDATE_INSTALL_QUIT_TIMEOUT_MS } from '@idx/protocol/config-desktop';
import type { RollbackInfo, RollbackProgress, RollbackResult } from '../../shared/bridge';
import type { Log } from '../log';
import { canProceed, decideRestore, defaultFeed, findPreviousRelease, schemaOf, type FeedRef, type FetchText } from './rollback-feed';
import type { UpdaterEvent } from './updater';

/** The electron-updater surface Install previous version uses (the same `autoUpdater` singleton the UpdaterController drives). */
export interface RollbackUpdater {
  autoDownload: boolean;
  allowDowngrade: boolean;
  setFeedURL(options: { provider: 'generic'; url: string } | { provider: 'github'; owner: string; repo: string; releaseType: 'release' }): void;
  checkForUpdates(): Promise<{ updateInfo?: { version?: string } } | null | undefined>;
  downloadUpdate(): Promise<unknown>;
  on(event: UpdaterEvent, cb: (arg: unknown) => void): unknown;
  removeListener(event: UpdaterEvent, cb: (arg: unknown) => void): unknown;
  stage?(): Promise<void>;
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void;
}

interface Backup { name: string; createdAt: number; schema: number | null; usable: boolean }

export interface RollbackDeps {
  currentVersion: string;
  /** False in a dev build (it never installs a release) and when the feed has no zip: the DMG + guided restore is the way. */
  updaterAllowed: boolean;
  feed: FeedRef;
  fetchText: FetchText;
  /** The data folder's facts, read fresh each time (main has no SQLite: files only). */
  data: { currentSchema(): number | null; recordedSchemas(): Record<string, number>; backups(): Backup[] };
  updater: RollbackUpdater;
  /** The UpdaterController steps aside while this runs. */
  pauseUpdates(): void;
  resumeUpdates(): void;
  /** The ⌘Q guard (chats working or waiting): false = the person kept them. */
  confirmStop(): Promise<boolean>;
  /** Flush windows and stop the host (the database must be closed before it is replaced). */
  stopEverything(): Promise<void>;
  /** `restoreBackup` from the host's file-only recovery module: atomic, the current file is kept as idx.db.replaced-<time>. */
  /** Puts the backup in place; the returned call puts the current database back. */
  restore(name: string): (() => void) | void;
  relaunch(): void;
  quit(): void;
  openExternal(url: string): Promise<void>;
  emit(p: RollbackProgress): void;
  log: Log;
}

/**
 * IDX-708 Settings ▸ About ▸ Install previous version. `info()` reads the feed and the data folder (nothing is downloaded);
 * `install()` (after the renderer's confirm, which lists what is lost) downloads the previous signed release through the
 * updater with downgrade allowed, then stops everything, puts back the backup when the older version cannot open today's
 * file, and restarts into it. macOS checks the signature and notarisation as for any update. If the updater cannot do it,
 * nothing has changed yet and the person gets the DMG and a guided restore (`openDmg`, `restoreAndQuit`).
 */
export class RollbackController {
  private busy = false;
  constructor(private readonly d: RollbackDeps) {}

  async info(): Promise<RollbackInfo> {
    let target;
    try {
      target = await findPreviousRelease(this.d.feed, this.d.currentVersion, this.d.fetchText);
    } catch (err) {
      return { state: 'unavailable', reason: 'feed', message: ROLLBACK.copy.feedFailed(err instanceof Error ? err.message : String(err)) };
    }
    if (!target) return { state: 'unavailable', reason: 'none', message: ROLLBACK.copy.none };
    const currentSchema = this.d.data.currentSchema();
    const targetSchema = schemaOf(target.version, this.d.data.recordedSchemas());
    const restore = decideRestore({ currentSchema, targetSchema, backups: this.d.data.backups() });
    return { state: 'ready', current: this.d.currentVersion, target, currentSchema, targetSchema, restore, viaUpdater: this.d.updaterAllowed && target.zipUrl !== null };
  }

  /** A fresh plan for `version`, or the reason it cannot go ahead. */
  private async planFor(version: string): Promise<{ ok: true; info: Extract<RollbackInfo, { state: 'ready' }> } | { ok: false; message: string }> {
    const info = await this.info();
    if (info.state !== 'ready') return { ok: false, message: info.message };
    if (info.target.version !== version) return { ok: false, message: ROLLBACK.copy.none };
    if (!canProceed(info)) return { ok: false, message: info.restore.kind === 'no-backup' ? ROLLBACK.copy.noBackup(version) : ROLLBACK.copy.unknownSchema(version) };
    return { ok: true, info };
  }

  async install(version: string): Promise<RollbackResult> {
    if (this.busy) return { ok: false, message: 'Already in progress.' };
    this.busy = true; // claimed before the first await: a double click never starts two
    try { return await this.runInstall(version); } finally { this.busy = false; }
  }

  private async runInstall(version: string): Promise<RollbackResult> {
    const plan = await this.planFor(version);
    if (!plan.ok) return { ok: false, message: plan.message };
    if (!plan.info.viaUpdater) return { ok: false, fallback: true, message: ROLLBACK.copy.updaterFailed(this.d.updaterAllowed ? 'no app archive in the release' : 'not in this build') };
    if (!(await this.d.confirmStop())) return { ok: false, cancelled: true, message: '' };
    const u = this.d.updater;
    const onProgress = (p: unknown): void => {
      const pct = typeof p === 'object' && p !== null && typeof (p as { percent?: unknown }).percent === 'number' ? Math.round((p as { percent: number }).percent) : 0;
      this.d.emit({ phase: 'downloading', version, percent: pct });
    };
    this.d.pauseUpdates();
    try {
      u.autoDownload = false;
      u.allowDowngrade = true;
      u.setFeedURL({ provider: 'generic', url: plan.info.target.downloadBase });
      this.d.emit({ phase: 'downloading', version, percent: 0 });
      const found = await u.checkForUpdates();
      const offered = found?.updateInfo?.version;
      if (offered !== version) throw new Error(`the updater offered ${offered ?? 'nothing'} instead of ${version}`);
      u.on('download-progress', onProgress);
      await u.downloadUpdate(); // electron-updater checks the zip's sha512 against the feed
    } catch (err) {
      u.removeListener('download-progress', onProgress);
      this.putBack();
      const why = err instanceof Error ? err.message.split('\n')[0] ?? '' : String(err);
      this.d.log('warn', `rollback to ${version} via the updater failed: ${why}`);
      this.d.emit({ phase: 'failed', version, message: ROLLBACK.copy.updaterFailed(why) });
      return { ok: false, fallback: true, message: ROLLBACK.copy.updaterFailed(why) };
    }
    u.removeListener('download-progress', onProgress);
    // Security review 22 Nov, finding 25: downgrade is only needed for the check above. The verified download is installed whatever
    // this flag says, so it goes back off now: if the switch below never happens (restore fails, quitAndInstall returns), a stable
    // app does not keep accepting older builds from the feed.
    u.allowDowngrade = false;
    this.d.emit({ phase: 'installing', version });
    // ticket 1926: the installer gets the older build only once the database it needs is in place. What Squirrel holds it installs at the next
    // start whatever happens here, so: stop, restore, then hand over; a hand-over that fails puts the database back.
    try {
      await this.d.stopEverything();
    } catch (err) {
      this.putBack();
      const why = err instanceof Error ? err.message : String(err);
      this.d.log('warn', `rollback to ${version}: could not stop the app: ${why}`);
      this.d.emit({ phase: 'failed', version, message: why });
      return { ok: false, message: why };
    }
    let undo: (() => void) | void = undefined;
    const startAgain = (why: string): RollbackResult => {
      this.d.relaunch();
      this.d.quit();
      return { ok: false, message: why };
    };
    if (plan.info.restore.kind === 'required') {
      try {
        undo = this.d.restore(plan.info.restore.backup.name);
        this.d.log('info', `rollback to ${version}: restored ${plan.info.restore.backup.name}`);
      } catch (err) {
        // restoreBackup changes nothing when it fails, and the installer has nothing: start this version again on the data as it was.
        this.d.log('error', `rollback to ${version}: restore failed, not switching: ${String(err)}`);
        return startAgain(String(err));
      }
    }
    try {
      await u.stage?.();
    } catch (err) {
      this.d.log('error', `rollback to ${version}: the installer refused it: ${String(err)}`);
      try { if (undo) undo(); } catch (e) { this.d.log('error', `rollback to ${version}: could not put the database back (it is kept beside it): ${String(e)}`); }
      return startAgain(String(err));
    }
    this.d.log('info', `rollback: installing ${version}`);
    u.quitAndInstall(true, true);
    // ticket 1926: still here with everything stopped: quit. The installer holds the older build and the data is ready for it, so this
    // build is not started again after a restore.
    setTimeout(() => { if (!undo) this.d.relaunch(); this.d.quit(); }, UPDATE_INSTALL_QUIT_TIMEOUT_MS).unref?.();
    return { ok: true };
  }

  async openDmg(version: string): Promise<RollbackResult> {
    const info = await this.info();
    if (info.state !== 'ready' || info.target.version !== version || !info.target.dmgUrl) return { ok: false, message: info.state === 'ready' ? ROLLBACK.copy.none : info.message };
    await this.d.openExternal(info.target.dmgUrl);
    return { ok: true };
  }

  /** The guided path's second step: stop, restore when needed, quit (never relaunch: the person installs the DMG next). */
  async restoreAndQuit(version: string): Promise<RollbackResult> {
    if (this.busy) return { ok: false, message: 'Already in progress.' };
    this.busy = true;
    try { return await this.runRestoreAndQuit(version); } finally { this.busy = false; }
  }

  private async runRestoreAndQuit(version: string): Promise<RollbackResult> {
    const plan = await this.planFor(version);
    if (!plan.ok) return { ok: false, message: plan.message };
    if (!(await this.d.confirmStop())) return { ok: false, cancelled: true, message: '' };
    try {
      await this.d.stopEverything();
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err);
      this.d.log('error', `guided rollback: could not stop the app: ${why}`);
      return { ok: false, message: why };
    }
    if (plan.info.restore.kind === 'required') {
      try { this.d.restore(plan.info.restore.backup.name); } catch (err) {
        this.d.log('error', `guided rollback: restore failed: ${String(err)}`);
        this.d.relaunch();
        this.d.quit();
        return { ok: false, message: String(err) };
      }
    }
    this.d.quit();
    return { ok: true };
  }

  /** Give the updater back exactly as the UpdaterController set it up. */
  private putBack(): void {
    const u = this.d.updater;
    try {
      u.setFeedURL({ provider: 'github', owner: defaultFeed().owner, repo: defaultFeed().repo, releaseType: 'release' }); // = electron-builder.ts publish
    } catch (err) { this.d.log('warn', `rollback: could not reset the update feed: ${String(err)}`); }
    u.allowDowngrade = false;
    u.autoDownload = true;
    this.d.resumeUpdates();
  }
}

/** A dev build without the test feed: the row explains, nothing else is possible. */
export function devRollback(): Pick<RollbackController, 'info' | 'install' | 'openDmg' | 'restoreAndQuit'> {
  const no = async (): Promise<RollbackResult> => ({ ok: false, message: ROLLBACK.copy.unavailableDev });
  return { info: async () => ({ state: 'unavailable', reason: 'dev', message: ROLLBACK.copy.unavailableDev }), install: no, openDmg: no, restoreAndQuit: no };
}

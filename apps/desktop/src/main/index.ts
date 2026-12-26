import { BrowserWindow, Menu, Notification, app, crashReporter, dialog, globalShortcut, ipcMain, nativeTheme, net, powerMonitor, powerSaveBlocker, safeStorage, screen, session, shell, systemPreferences, webContents } from 'electron';
import { TypingWatch, openChatOrNotify } from './open-chat-ask';
import { CRASHPAD_ORPHANS, endEarlierHelpers } from './obs/crashpad-orphans';
import { refusedDebugSwitch } from './shell/debug-switches';
import { createPermissions } from './permissions';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { hasRecentStall, stallNote } from './host/stall-note.js';
import { arch, cpus, freemem, homedir, release, totalmem, uptime as osUptime } from 'node:os';
import { randomBytes, randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { NIGHTLY_CHANNEL, type NightlyInfo, ATTENTION, BROWSER, BROWSER_PREFS, BROWSER_REPORTS, COVERAGE_FLUSH_MS, DATA_PERMISSIONS, ENV_DEV_MARKER, ENV_SECRETS_PROVIDER_STDIN, HOST_RPC_SCOPE, OBSERVABILITY, SECRETS, UNITS, devTitleMarker, idxPathsFromRoot, scrubClaudeSessionEnv } from '@idx/protocol/config';
import { TIME_LEDGER } from '@idx/protocol/config-time-ledger';
import { PANES_DRIVE } from '@idx/protocol/config-panes';
import { MainObservability } from './obs/main-obs';
import { buildBundle, previewOf } from './obs/bundle';
import { writeZip } from '@idx/protocol/zip';
import { runtimeIdentity } from './identity';
import { loadDevCommit, type DevCommit } from './dev-commit';
import * as C from '@idx/protocol/config-desktop';
import { DB_RECOVERY, DB_SAFETY } from '@idx/protocol/config-db-safety';
import { RecoveryController } from './recovery';
import { windowBackground } from '@idx/tokens';
import { IPC } from '../shared/ipc';
import { DockMenuController, type DockAction, type DockRow } from './attention/dock-menu';
import { bounceDock, deliveredNotifications, setDockBadge, setDockMenu, showNotification, withdrawNotification } from './attention/electron';
import { createReminders } from './attention/reminders';
import { PhoneFindNotice } from './attention/phone-find-notice';
import { menuChats, needsCount } from './attention/menu-bar';
import { AttentionNotifier } from './attention/notifier';
import { startMenuBar } from './attention/tray';
import { BrowserManager, type SavedBrowser } from './browser/browser-manager';
import { readBrowserState, writeBrowserState } from './browser/browser-state';
import { readReportsState, ReportsStore, type SavedReports, writeReportsState } from './browser/reports';
import { RunningProcesses } from '@idx/protocol/schemas';
import { DevServerScanner, type ProjectRoot } from './browser/dev-servers';
import { debounced, execText, probeHttp } from './browser/host-probe';
import { createElectronView, debugPages, windowViewHost } from './browser/electron-views';
import { setPageProjectFolders, shownUrlOf } from './browser/page-protocol';
import { toHostInfo } from './host/endpoint';
import { HostConnection, pingHost } from './host/host-api';
import { proveHost } from './host/prove-host';
import { isHostProcess } from './host/host-pid';
import { isPidAlive, readHostLock, waitForHostLock } from './host/lockfile';
import { resolveHostToken } from './host/host-token';
import { protocolClientFactory } from './host/protocol-client';
import { createHostSpawner } from './host/spawn';
import { HostSupervisor } from './host/supervisor';
import { registerIpc } from './ipc/register';
import { isTrustedRendererUrl } from './ipc/trusted';
import { createLogger, setLogSink } from './log';
import { buildAppMenuTemplate } from './menu/app-menu';
import { routeMenuCommand } from './menu/route-command';
import type { MenuCommand } from '../shared/bridge';

// IDX-774: flush V8 coverage while the live harness is recording. Off unless NODE_V8_COVERAGE is set.
// The renderer is recorded over the remote debugging port (a second debugger.attach would steal it from the harness).
if (process.env.NODE_V8_COVERAGE) {
  const flush = () => { try { process.getBuiltinModule('v8').takeCoverage(); } catch { /* coverage not active */ } };
  const timer = setInterval(flush, COVERAGE_FLUSH_MS);
  timer.unref();
}
import { bundleOf } from './engine/engine-copy';
import { createEngineStays } from './engine/engine-stays';
import { ENGINE_STAYS } from '@idx/protocol/config-engine';
import { hostEntry, nightlySharesStableData, readBundleId, resolveDataDir, resolveHostCommand, resolveRendererEntry, shippedHostEnv } from './paths';
import { installFileProtocol, realRoots, registerFileSchemePrivileged } from './files/electron';
import { ViewedFiles } from './files/viewed-files';
import { pathInfo } from './shell/path-info';
import { readMarkdown } from './shell/read-markdown';
import { fileThumbnail } from './shell/file-thumbnail';
import { copyFileToClipboardNow, lastScreenshotPath, listInstalledEditors, openPathInEditor, openRuntimeLicences, pickFolder, saveTextFile, revealInFinder, saveClipboardImageTo, screenshotFolder, prepareAttachmentsIn } from './shell/electron';
import { keyFileIo } from './secrets/key-file';
import { issueProviderToken, readProviderToken } from './secrets/provider-token';
import { SecretsProvider, auditedSafeStorage } from './secrets/secret-key';
import { createBeforeQuit, createInstallConsent, mayQuit } from './quit-guard';
import { flushRendererStorage } from './windows/flush-storage';
import { wireSleepWake } from './power/sleep-wake';
import { PresenceReporter } from './power/presence';
import { KeepAwakeController } from './power/keep-awake';
import { createHostsController } from './hosts/controller';
import { createShutdown, startApp } from './startup';
import { busyCounts, isApplying, nextNightly, nightlyBuildFile, readNightlyBuild, readNightlyInfo, startNightlyScript, writeActivity } from './nightly/channel';
import { createNightlyUpdater } from './nightly/updater';
import { createArmedRestart } from './updater/armed';
import { CopyStableError, seedFromStable } from './nightly/copy-stable';
import { electronUpdaterLike, resetNetwork } from './updater/electron';
import { UpdaterController, type UpdateNotice } from './updater/updater';
import { ReleaseEventTap } from './updater/release-events';
import { RollbackController, devRollback, type RollbackUpdater } from './updater/rollback';
import { defaultFeed } from './updater/rollback-feed';
import { listBackups, readMarker, readVersionSchemas, restoreBackup, undoRestore } from '@idx/host/db-recovery';
import { readSkippedVersion, writeSkippedVersion } from './updater/prefs';
import { DragCoordinator } from './windows/drag';
import { createElectronWindowFactory } from './windows/electron-window';
import { installAppProtocol, migrateRendererStorage } from './app-scheme/electron';
import { createFolderOpener } from './windows/open-folders';
import { WindowPersister } from './windows/persister';
import { readWindowHint, writeWindowHint } from './windows/window-hint';
import { readWindowRoster, writeWindowRoster } from './windows/window-roster';
import { buildProjectMenu, windowLabel } from './windows/project-menu';
import { WindowManager } from './windows/window-manager';
import { ViewController } from './windows/view-controller';
import { QuickKey } from './quick-entry/key';
import { QuickEntryWindow } from './quick-entry/window';
import { QUICK_ENTRY } from '@idx/protocol/config-quick-entry';
import type { QuickTarget } from '../shared/bridge';

// IDX-41: dev builds (electron-vite dev, the package:dir "IDX Dev" app) are their own identity: name (so the Keychain
// item is "IDX Dev Safe Storage"), data folder (so they never adopt the installed app's host or single-instance lock)
// and Dock icon. A packaged app's flavour is read from its own bundle id, so it always matches what was packaged.
// IDX-52: name, titles, notification fallback and Dock icon all come from runtimeIdentity(); prod is exactly "IDX".
// Switch test (13 Oct): IDX opened from inside a Claude Code session (an agent's `open -a IDX`) must not hand that
// session's identity to the host, its terminals or any Claude it starts. Before anything is spawned.
const SCRUBBED_ENV = scrubClaudeSessionEnv(process.env);
const IDENTITY = runtimeIdentity({ isPackaged: app.isPackaged, bundleId: app.isPackaged ? readBundleId(process.execPath, (p) => readFileSync(p, 'utf8')) : undefined, env: process.env });
const FLAVOR = IDENTITY.flavor;
/** Ticket 773: one git read for the dev badge. Prod skips git and stays null. */
let devCommitCache: DevCommit | null | undefined;
function devCommit(): DevCommit | null {
  if (devCommitCache === undefined) devCommitCache = loadDevCommit(FLAVOR);
  return devCommitCache;
}
// IDX-1411: a packaged app never runs with a debugger port open (no fuse covers the Chromium switches). Before anything starts.
const refusedSwitch = refusedDebugSwitch(app.isPackaged, (n) => app.commandLine.hasSwitch(n));
if (refusedSwitch !== null) {
  process.stderr.write(`${IDENTITY.productName} refuses --${refusedSwitch} (a debugger would bypass every approval)\n`);
  app.exit(1);
  process.exit(1); // app.exit can be deferred; stop before any listener or lock starts
}
const PRODUCT_NAME = IDENTITY.productName;
app.setName(PRODUCT_NAME); // first thing: before ready, so the menu, About and Keychain item use it
// Data root is a fixed codename folder (renaming the product never moves data). IDX_DATA_DIR overrides it (dev/test).
app.setPath('userData', resolveDataDir({ appData: app.getPath('appData'), flavor: FLAVOR, env: process.env }));
if (FLAVOR === 'nightly') {
  const appData = app.getPath('appData');
  const stable = resolveDataDir({ appData, flavor: 'prod', env: {} });
  const dev = resolveDataDir({ appData, flavor: 'dev', env: {} });
  const here = app.getPath('userData');
  if (nightlySharesStableData(here, stable) || nightlySharesStableData(here, dev)) {
    throw new Error('Nightly cannot use the stable or dev data folder. Unset IDX_DATA_DIR or point it at its own folder.');
  }
}

/** IDX-1113: a Nightly built by scripts/nightly/update.mjs updates through that script, never through the GitHub feed. */
const NIGHTLY_LOCAL = FLAVOR === 'nightly' && app.isPackaged && nightlyBuildFile({ resourcesPath: process.resourcesPath, appPath: app.getAppPath() }) !== null;
/** Ticket 1863: the build this process is running, read once: the files can be replaced under an open app. */
const RUNNING_BUILD = NIGHTLY_LOCAL ? readNightlyBuild({ resourcesPath: process.resourcesPath, appPath: app.getAppPath() }) : null;
const installConsent = createInstallConsent();

/** IDX-1113: copy from the stable app on the first start, or when asked. Returns a line for the log, or null. */
function seedNightlyIfAsked(userData: string): string | null {
  const request = join(userData, NIGHTLY_CHANNEL.seedRequest);
  // The update script's smoke start runs on a scratch folder and must not copy anything.
  if (process.env.IDX_NIGHTLY_NO_SEED === '1') return null;
  const asked = existsSync(request);
  if (!asked && (existsSync(join(userData, 'idx.db')) || existsSync(join(userData, NIGHTLY_CHANNEL.seedRecord)))) return null;
  const stable = resolveDataDir({ appData: app.getPath('appData'), flavor: 'prod', env: {} });
  if (!existsSync(stable)) return 'no stable data folder: Nightly starts empty';
  try {
    const r = seedFromStable(stable, userData, { now: Date.now(), alive: (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; } }, settingsFiles: NIGHTLY_CHANNEL.seedFiles });
    writeFileSync(join(userData, NIGHTLY_CHANNEL.seedRecord), JSON.stringify({ at: r.at, source: r.source, name: r.name, files: r.files }));
    return `copied from the stable app: ${r.name} (${r.source}); set aside: ${r.setAside ?? 'nothing'}`;
  } catch (err) {
    return `copy from the stable app failed: ${err instanceof CopyStableError ? err.message : String(err)}`;
  } finally {
    if (asked) { try { renameSync(request, `${request}.done`); } catch { /* next start would copy again; harmless */ } }
  }
}

registerFileSchemePrivileged(); // before ready

// IDX-67: crash reports stay on this Mac (never uploaded), in the data folder; started before any renderer exists.
app.setPath('crashDumps', join(app.getPath('userData'), OBSERVABILITY.crashes.dir));
crashReporter.start({ uploadToServer: false, compress: true, productName: PRODUCT_NAME });

// IDX-390: a folder dropped on the Dock icon or opened with `open -a` arrives as `open-file`, possibly before the app is up.
const openFileRequests: string[] = [];
let openFileHandler: ((path: string) => void) | undefined;
app.on('open-file', (event, path) => { event.preventDefault(); if (openFileHandler) openFileHandler(path); else openFileRequests.push(path); });

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  void main();
}

/** IDX-67: the supervisor, once it exists (Diagnostics shows its pid). */
let supervisorRef: HostSupervisor | undefined;

/** A host call that gives up after `ms` (the bundle never hangs on a stuck host). */
function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${what} timed out`)), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e: unknown) => { clearTimeout(t); reject(e instanceof Error ? e : new Error(String(e))); });
  });
}

/** IDX-7 dev test hook: the notification click path (set once it exists). */
let hookFocusSession: ((projectId: string, sessionId: string) => void) | undefined;
/** IDX-159 live check: the Dock menu as built, and a row's click (by index, ⌥ or not). */
let hookDock: { rows(): DockRow[]; click(index: number, alt: boolean): boolean } | undefined;

async function main(): Promise<void> {
  await app.whenReady();
  // Under electron-vite dev the bundle is a renamed copy of Electron.app (scripts/dev-app.ts); the DEV icon is set
  // here too so a plain `electron .` run (no copy) never shows Electron's.
  if (IDENTITY.dockIcon !== undefined) app.dock?.setIcon(join(app.getAppPath(), IDENTITY.dockIcon));
  const userData = app.getPath('userData');
  mkdirSync(join(userData, 'logs'), { recursive: true });
  // IDX-1113 (21 Nov): Nightly's first start (or "Bring my data over again") copies the stable app's projects, chats and
  // settings in, before the host opens the database. One way: the stable folder is only read. After that, never automatic.
  const nightlySeedNote = FLAVOR === 'nightly' ? seedNightlyIfAsked(userData) : null;
  const clipboardImageDir = join(userData, C.CLIPBOARD_IMAGE_DIR);
  mkdirSync(clipboardImageDir, { recursive: true });
  // IDX-67: one rotated, redacted JSON-lines log (logs/main.jsonl), shared error records, crash dumps, host restarts.
  const obs = new MainObservability({
    dataDir: userData, home: homedir(), version: app.getVersion(),
    app: { name: PRODUCT_NAME, version: app.getVersion(), flavor: FLAVOR, packaged: app.isPackaged },
    runtime: { electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node, v8: process.versions.v8 },
    os: { platform: process.platform, release: release(), arch: arch() },
    uptimeMs: () => process.uptime() * UNITS.secondMs,
    rssBytes: () => process.memoryUsage().rss,
    hostPid: () => supervisorRef?.currentPid,
    echo: (line, level) => { if (level === 'error') console.error(line); else if (level === 'warn') console.warn(line); else console.log(line); },
  });
  const scoped = new Map<string, ReturnType<MainObservability['logger']>>();
  setLogSink((scope, level, msg) => {
    let l = scoped.get(scope);
    if (!l) { l = obs.logger(scope); scoped.set(scope, l); }
    l(level, msg);
  });
  const log = createLogger('main');
  if (nightlySeedNote) log('info', `nightly: ${nightlySeedNote}`);
  // IDX-1855: end the crash helpers earlier runs of this data folder left behind (a long-lived child of that run keeps one alive for days).
  setTimeout(() => {
    // The bundle is `<x>.app`, three folders above the main binary (`<x>.app/Contents/MacOS/<name>`).
    const bundle = dirname(dirname(dirname(process.execPath)));
    const r = endEarlierHelpers({ bundle, execPath: process.execPath, crashDir: app.getPath('crashDumps'), uptimeS: process.uptime(), selfPid: process.pid });
    if (r.skipped) log('info', `crash helper sweep skipped: ${r.skipped}`);
    for (const e of r.ended) log('info', `ended crash helper pid ${e.pid} left by an earlier run (age ${Math.round(e.ageS / 60)} min)`);
  }, CRASHPAD_ORPHANS.delayMs).unref();
  if (SCRUBBED_ENV.length > 0) log('info', `removed inherited Claude Code session env: ${SCRUBBED_ENV.join(', ')}`);
  // A main-process bug is recorded and noticed; the app keeps running (Electron's default is a blocking dialog).
  process.on('uncaughtException', (err) => { log('error', `uncaught exception: ${err instanceof Error ? err.message : String(err)}`); obs.fault('uncaught', err); });
  process.on('unhandledRejection', (reason) => { log('error', `unhandled rejection: ${reason instanceof Error ? reason.message : String(reason)}`); obs.fault('unhandledRejection', reason); });
  const scanDumps = (): void => { try { obs.scanCrashDumps(); } catch (err) { log('warn', `crash dump scan failed: ${String(err)}`); } };
  scanDumps();
  // Helpers ending while the app quits are not failures (Electron reports them as 'killed').
  let quitting = false;
  app.on('will-quit', () => { quitting = true; });
  app.on('render-process-gone', (_e, _wc, details) => {
    if (quitting) return;
    obs.processGone('renderer', details.reason, details.exitCode, true);
    setTimeout(scanDumps, C.OBS_DUMP_SCAN_DELAY_MS);
  });
  app.on('child-process-gone', (_e, details) => {
    if (quitting) return;
    obs.processGone(details.type === 'GPU' ? 'gpu' : details.type.toLowerCase(), details.reason, details.exitCode, details.type === 'GPU');
    setTimeout(scanDumps, C.OBS_DUMP_SCAN_DELAY_MS);
  });

  const lockPath = idxPathsFromRoot(userData).lockfile;
  const providerTokenFile = join(userData, SECRETS.providerTokenFile);
  const hostSpawner = createHostSpawner(join(userData, 'logs', 'host.log'), C.HOST_OUTPUT_TAIL_LINES);
  const renderer = resolveRendererEntry({ isPackaged: app.isPackaged, env: process.env, resourcesPath: process.resourcesPath, devDefaultUrl: C.RENDERER_DEV_URL_DEFAULT });
  if (renderer.kind === 'scheme') {
    // IDX-1336: the packaged UI comes from idx-app://, not file://; settings kept under the old origin are copied over once, first.
    installAppProtocol(session.defaultSession, renderer.root);
    await migrateRendererStorage({ dataDir: userData, log: createLogger('app-scheme') });
  }

  const host = new HostConnection(protocolClientFactory, C.HOST_RECONNECT_DELAY_MS);
  // IDX-1334: the host's FULL token. Made here, given to each host this run spawns on its stdin, kept only in this process's memory: never in
  // host.json, env or argv, so an agent (same Mac user) cannot read it. Agents get their chat's scoped token instead.
  const hostTokenFile = join(userData, SECRETS.hostTokenFile);
  // IDX-1838: whether, and from which files, the host may outlive this app (Labs `engine.stays`; Off = the command below, unchanged).
  const engineStays = createEngineStays({
    dataDir: userData, execPath: process.execPath, appPath: app.getAppPath(), resourcesPath: process.resourcesPath, packaged: app.isPackaged,
    entry: hostEntry, readLock: () => readHostLock(lockPath), log: createLogger('engine'),
    command: (at) => {
      const cmd = resolveHostCommand({ execPath: at.execPath, appPath: at.appPath, dataDir: userData, env: process.env, ...(app.isPackaged ? { phoneDir: join(at.resourcesPath, 'phone') } : {}) });
      // IDX-34: a fresh one-time provider token per spawned host, on its stdin (never env: `ps eww` shows env).
      // IDX-1113 phone half: only a Nightly host serves /nightly/phone/* (the phone bundle built from the same dev sha) and defaults its phone port to 47625.
      const nightlyPhone = FLAVOR === 'nightly' ? { IDX_NIGHTLY_PHONE_DIR: join(homedir(), NIGHTLY_CHANNEL.dir) } : {};
      return { ...cmd, env: { ...cmd.env, ...nightlyPhone, ...shippedHostEnv({ isPackaged: app.isPackaged, flavor: FLAVOR }), [ENV_SECRETS_PROVIDER_STDIN]: '1', [HOST_RPC_SCOPE.tokenStdinEnv]: '1' }, stdin: `${issueProviderToken(providerTokenFile)}\n${hostToken}\n` };
    },
  });
  const earlier = await readHostLock(lockPath).catch(() => null);
  const hostToken = await resolveHostToken({
    safeStorage: auditedSafeStorage(safeStorage, (m) => createLogger('secrets')('info', `keychain access (host token): ${m}`)),
    platform: process.platform,
    read: () => { try { return readFileSync(hostTokenFile); } catch { return null; } },
    write: (sealed) => { const tmp = `${hostTokenFile}.tmp`; writeFileSync(tmp, sealed, { mode: SECRETS.fileMode }); renameSync(tmp, hostTokenFile); },
    liveHostWithoutToken: earlier !== null && earlier.token === undefined && isPidAlive(earlier.pid),
    // A signed, installed app owns its Keychain item (no prompt), so it always keeps the copy and a crash relaunch adopts the host still
    // running, as before IDX-1334. A dev build only does when the folder already uses the Keychain (no new prompt on every rebuild).
    // IDX-1838: with the switch on the next start must be able to adopt the host, so the copy is kept too.
    secureStoreInUse: app.isPackaged || engineStays.on || existsSync(join(userData, SECRETS.keyFile)),
    log: (m) => createLogger('host')('info', m),
  });
  const supervisor = new HostSupervisor(
    {
      prepare: () => engineStays.prepare(),
      refusal: (lock) => engineStays.refusal(lock),
      command: () => engineStays.command(),
      spawn: (cmd) => hostSpawner.spawn(cmd),
      readLock: () => readHostLock(lockPath),
      hostToken: () => hostToken,
      waitForLock: (pid, signal) => waitForHostLock({
        read: () => readHostLock(lockPath), pid, signal, timeoutMs: C.HOST_START_TIMEOUT_MS, intervalMs: C.HOST_LOCK_POLL_MS,
        sleep: (ms) => new Promise<void>((r) => { setTimeout(r, ms); }), now: Date.now,
      }),
      isPidAlive: (pid) => isPidAlive(pid),
      killPid: (pid, signal) => { try { process.kill(pid, signal); } catch { /* already gone */ } },
      isHostPid: (pid) => isHostProcess(pid),
      proveHost: (port, pid, token) => proveHost(port, pid, token, C.HOST_PING_TIMEOUT_MS),
      ping: (endpoint) => pingHost(endpoint, C.HOST_PING_TIMEOUT_MS, protocolClientFactory),
      now: Date.now,
      log: createLogger('host'),
      onDown: (reason, pid) => { obs.hostDown(reason, pid); },
      onMissedPing: () => { obs.missedPing(); },
      // IDX-1601: the kill line says what the host was doing (its own stall line) and what this app was waiting on.
      stallNote: () => stallNote(join(userData, 'logs', 'host.jsonl'), host.inFlightText()),
      stalled: () => hasRecentStall(join(userData, 'logs', 'host.jsonl')),
      // IDX-549: a database the host will not open as it is. Not restarted blindly; the Recovery screen asks the person.
      isFatalExit: (code) => code === DB_SAFETY.exitCode,
      onFatal: () => { recovery.showFromFile(); },
    },
    {
      baseMs: C.HOST_RESTART_BASE_MS, maxMs: C.HOST_RESTART_MAX_MS, stableResetMs: C.HOST_STABLE_RESET_MS,
      pingIntervalMs: C.HOST_PING_INTERVAL_MS, pingMaxMisses: C.HOST_PING_MAX_MISSES, stalledKillMs: C.HOST_STALLED_KILL_MS, startExtraWaits: C.HOST_START_EXTRA_WAITS, stopGraceMs: C.HOST_STOP_GRACE_MS,
      resumeGraceMs: C.HOST_RESUME_GRACE_MS, clockJumpMs: C.HOST_CLOCK_JUMP_MS, suspendMaxAwakeMs: C.HOST_SUSPEND_MAX_AWAKE_MS,
    },
  );

  supervisorRef = supervisor;
  host.onLab(ENGINE_STAYS.labId, (on) => { engineStays.setSwitch(on); });
  // IDX-49: a Mac sleep pauses the host watchdog (and re-checks the socket on wake); it never restarts the host.
  wireSleepWake({ power: powerMonitor, supervisor, host, socketCheckMs: C.HOST_RESUME_SOCKET_CHECK_MS, log: createLogger('power') });
  // Live test hook (dev builds only, opt-in by env): lets a scratch instance fire the real powerMonitor events.
  if (FLAVOR === 'dev' && process.env[C.ENV_TEST_POWER_HOOK] === '1') {
    (globalThis as { __idxPower?: unknown }).__idxPower = {
      suspend: () => powerMonitor.emit('suspend'),
      resume: () => powerMonitor.emit('resume'),
      paused: () => supervisor.watchdogPaused,
      hostPid: () => supervisor.currentPid,
    };
  }

  // IDX-34: the host cannot reach the Keychain; main unwraps the secrets key with safeStorage and hands it over, but
  // only when the host asks (keyRequested), so a data folder without saved keys never touches the Keychain.
  // See docs/DEVELOPING.md "Where secrets live".
  const secretsLog = createLogger('secrets');
  const secretsProvider = new SecretsProvider({
    safeStorage: auditedSafeStorage(safeStorage, (m) => secretsLog('info', `keychain access: ${m}`)),
    io: keyFileIo(join(userData, SECRETS.keyFile)),
    platform: process.platform,
    randomKey: () => randomBytes(SECRETS.keyBytes),
    host: host.secrets,
    providerToken: () => readProviderToken(providerTokenFile),
    log: secretsLog,
  });
  host.onConnected(() => { void secretsProvider.sync(); });
  host.onSecretsChanged((s) => { void secretsProvider.onStatus(s); });

  // IDX-1181 (1b-13): the theme choice is kept in a small file next to the window roster; read before any window exists.
  const themePrefFile = join(userData, 'theme-preference');
  try { const v = readFileSync(themePrefFile, 'utf8').trim(); if (v === 'light' || v === 'dark' || v === 'system') nativeTheme.themeSource = v; } catch { /* first launch: system */ }

  // IDX-7 scratch instances (dev builds only, opt-in): never on screen; CDP drives and captures them.
  const hiddenRun = (FLAVOR === 'dev' || FLAVOR === 'nightly') && process.env[C.ENV_HIDE_WINDOWS] === '1';
  const persister = new WindowPersister((w) => host.windowSaveLayout(w), C.WINDOW_SAVE_DEBOUNCE_MS, createLogger('persist'));
  const factory = createElectronWindowFactory({
    preloadPath: join(import.meta.dirname, '../preload/index.cjs'),
    renderer,
    // IDX-1181 (1b-13): `themeSource` follows the IDX choice (System, Light or Dark), so the colour painted before the page loads is the app's, not the Mac's.
    background: () => (nativeTheme.shouldUseDarkColors ? windowBackground.dark : windowBackground.light),
    title: IDENTITY.windowTitle,
    hidden: hiddenRun,
  });
  const rosterFile = join(userData, C.WINDOW_ROSTER_FILE);
  const windows = new WindowManager({
    factory, host, persister, newId: randomUUID, log: createLogger('windows'), viewHost: host,
    roster: { read: () => readWindowRoster(rosterFile), write: (entries) => writeWindowRoster(rosterFile, entries) },
  });

  // IDX-699: the host decides whether work runs (a chat of any CLI Working, a tracked background job); this holds ONE power blocker
  // while it does (per the Settings choice and the power source), lets go a few seconds after it ends, on quit, and when the host goes.
  let batteryOverride: boolean | null = null; // live-check hook only
  const keepAwake = new KeepAwakeController({
    blocker: powerSaveBlocker,
    onBattery: () => batteryOverride ?? powerMonitor.isOnBatteryPower(),
    notify: (note) => { windows.broadcast(IPC.keepAwake, note); },
    log: createLogger('keep-awake'),
  });
  host.onKeepAwake((w) => keepAwake.update(w));
  // IDX-1838: the build that can be put in place without stopping the chats (its windows can use the engine that is running now).
  let nightlyKeeps: string | null = null;
  const lookAtNextNightly = async (): Promise<string | null> => {
    if (!NIGHTLY_LOCAL || !engineStays.on) return (nightlyKeeps = null);
    const next = nextNightly(readNightlyInfo({ resourcesPath: process.resourcesPath, appPath: app.getAppPath(), home: homedir(), userData, running: RUNNING_BUILD }), { home: homedir(), bundle: bundleOf(process.execPath), appPath: app.getAppPath() });
    const why = next === null ? 'no build waits' : await engineStays.leaveRefusal(next.appPath);
    const keeps = why === null && next !== null ? next.sha : null;
    if (next !== null && keeps !== nightlyKeeps) createLogger('engine')('info', keeps ? `build ${keeps.slice(0, 9)} can go in place while chats work` : `build ${next.sha.slice(0, 9)} waits for the chats: ${String(why)}`);
    return (nightlyKeeps = keeps);
  };
  if (FLAVOR === 'nightly') {
    // IDX-1113: the update script reads this so it never swaps the app under a running chat or while a window is in front.
    let lastFocusedAt = Date.now();
    const beat = (): void => {
      const focused = BrowserWindow.getFocusedWindow() !== null;
      void lookAtNextNightly();
      if (focused) lastFocusedAt = Date.now();
      const s = keepAwake.snapshot();
      // IDX-1603: the same answer the quit guard uses (working, waiting on you, idle with helpers or jobs), not only "Working".
      // ticket 1863: jobs that survive a restart do not hold an update back.
      const write = (labels: readonly string[] | null, jobs: number): void => {
        const c = busyCounts({ chats: s.chats, jobs }, labels);
        writeActivity(homedir(), { pid: process.pid, at: Date.now(), focused, lastFocusedAt, chats: c.chats, jobs: c.jobs, ...(engineStays.on ? { keeps: nightlyKeeps } : {}) });
      };
      if (host.hostDown) write([], s.jobs); else void Promise.all([host.activeChatLabels(), host.cutJobCount(s.jobs)]).then(([labels, jobs]) => { write(labels, jobs); }, () => { write(null, s.jobs); }); // a failed check reads as busy
    };
    const t = setInterval(beat, NIGHTLY_CHANNEL.activityEveryMs);
    t.unref();
    app.on('browser-window-blur', beat);
    app.on('browser-window-focus', beat);
    app.on('will-quit', () => { clearInterval(t); });
    beat();
  }
  host.onDisconnected(() => keepAwake.hostGone());
  host.onConnected(() => { void host.keepAwakeNow().then((w) => { if (w) keepAwake.update(w); }, () => { /* the event follows */ }); });
  // IDX-732: idle time, screen lock, sleep and app focus for the time ledger (only what main can read; no app names, no titles).
  const presence = new PresenceReporter({
    power: powerMonitor,
    appFocused: () => BrowserWindow.getFocusedWindow() !== null,
    send: (p) => host.timePresence(p).catch(() => undefined), // no host yet or a restart: the next sample (15 s) or the reconnect report carries it
    log: createLogger('presence'),
  });
  presence.start();
  host.onConnected(() => { presence.report(); });
  app.on('browser-window-focus', () => { presence.report(); });
  app.on('browser-window-blur', () => { presence.report(); });
  app.on('will-quit', () => { presence.stop(); });
  if (FLAVOR === 'dev' && process.env[C.ENV_TEST_POWER_HOOK] === '1') {
    (globalThis as { __idxPresence?: unknown }).__idxPresence = {
      sample: () => presence.sample(),
      override: (o: Parameters<PresenceReporter['setOverride']>[0]) => { presence.setOverride(o); return presence.sample(); },
      emit: (e: 'lock-screen' | 'unlock-screen' | 'suspend' | 'resume') => { powerMonitor.emit(e); return presence.sample(); },
    };
  }
  powerMonitor.on('on-ac', () => keepAwake.powerSourceChanged());
  powerMonitor.on('on-battery', () => keepAwake.powerSourceChanged());
  app.on('will-quit', () => { keepAwake.dispose(); });
  // Live test hook (dev builds only, opt-in by env): what the blocker is doing, read from Electron itself, and a pretend power source.
  if (FLAVOR === 'dev' && process.env[C.ENV_TEST_POWER_HOOK] === '1') {
    (globalThis as { __idxKeepAwake?: unknown }).__idxKeepAwake = {
      state: () => { const s = keepAwake.snapshot(); return { ...s, started: s.blockerId !== null && powerSaveBlocker.isStarted(s.blockerId) }; },
      setBattery: (on: boolean | null) => { batteryOverride = on; keepAwake.powerSourceChanged(); },
      hostGone: () => keepAwake.hostGone(),
      dispose: () => keepAwake.dispose(),
    };
  }
  // IDX-549: the Recovery screen's state (the host refused idx.db); the exits are file moves in the data folder, then the host starts again.
  const recovery = new RecoveryController({
    dataDir: userData, now: Date.now, log: createLogger('recovery'),
    retryHost: () => { supervisor.retryNow(); },
    openFolder: (p) => { void shell.openPath(p); },
    quit: () => { app.quit(); },
    broadcast: (report) => { windows.broadcast(IPC.recoveryChanged, report); },
  });
  // IDX-7: pop-out / dock back. A view docked into a window main has just opened waits for its page to load.
  const views = new ViewController({
    windows,
    host,
    docked: (wid, view, fresh) => {
      const deliver = (): void => windows.send(wid, IPC.viewDocked, view);
      const wc = fresh ? factory.browserWindow(wid)?.webContents : undefined;
      if (wc) wc.once('did-finish-load', deliver); else deliver();
    },
    log: createLogger('views'),
  });
  if (FLAVOR === 'dev' && process.env[C.ENV_TEST_WINDOWS_HOOK] === '1') {
    (globalThis as { __idxWindows?: unknown }).__idxWindows = {
      list: () => windows.describe(),
      // IDX-1630 live check: push an update status to every window, as the Nightly updater does when a build is staged.
      broadcastUpdate: (status: unknown) => { windows.broadcast(IPC.updateStatus, status); },
      // IDX-416: pretend a window is focused (null = none, undefined = the real focus).
      focusAs: (id: string | null | undefined) => { windows.testFocus = id; },
      // Ticket 165 placement checks: the one open rule, moves, the lock, and each window's projects.
      place: (projectId: string, from: string, mode: 'default' | 'newWindow' | 'bringHere') => windows.openPlace(projectId, from, { mode }),
      move: (projectId: string, to: string, unlock = false) => windows.moveProject(projectId, to, unlock ? { unlock: true } : {}),
      reattach: (projectId: string) => windows.reattach(projectId),
      setLocked: (id: string, on: boolean) => windows.setLocked(id, on),
      adopt: (id: string, projectId: string) => { const st = windows.getState(id); if (st && !st.projectIds.includes(projectId)) windows.update(id, { projectIds: [...st.projectIds, projectId], activeProjectId: projectId }); },
      placement: () => windows.list(),
      // IDX-731 live check: the newest push number / applied renderer change of a window, and a hand-made push (a late echo of an older state).
      pushNumbers: (id: string) => windows.pushNumbers(id),
      sendState: (id: string, state: unknown) => { windows.send(id, IPC.windowState, state); },
      views: () => host.viewList(),
      close: (id: string) => { factory.browserWindow(id)?.close(); },
      setBounds: (id: string, b: { x: number; y: number; width: number; height: number }) => { factory.browserWindow(id)?.setBounds(b); windows.noteBounds(id); },
      // Live pointer checks: macOS drops the first click on a window that is not key. Show and focus so a CDP click lands.
      focus: (id: string) => { const w = factory.browserWindow(id); w?.show(); w?.focus(); },
      webContentsId: (id: string) => factory.browserWindow(id)?.webContents.id,
      // IDX-159: the native title (what the Dock's window list shows).
      title: (id: string) => factory.browserWindow(id)?.getTitle(),
      // IDX-65 live checks: native views on a window (the page must never outlive its panel), browser state, dev servers.
      nativeChildren: (id: string) => factory.browserWindow(id)?.contentView.children.length,
      browserAttached: (id: string) => browser.attachedIn(id),
      browserState: (projectId: string) => browser.state(projectId),
      browserReports: (projectId: string) => reports.list(projectId),
      reportsPoll: () => { reports.poll(); return true; },
      devServers: (projectId: string) => devScanner.current(projectId),
      stopDevServer: (projectId: string, pid: number) => devScanner.stopServer(projectId, pid, stopDeps),
      browserPages: () => debugPages(),
      // IDX-53 live check: a key pressed in a Browser page (as the OS sends it: main's before-input-event sees it first).
      // IDX-1247 live check: what Edit ▸ Select All (the native role) does to a window's focused page. Hidden scratch windows are never the key
      // window, so the menu's ⌘A cannot reach them; the check presses ⌘A in the page (nothing there may swallow it) and then runs the role's action.
      selectAllIn: (id: string) => {
        const wc = factory.browserWindow(id)?.webContents;
        if (!wc) return false;
        wc.selectAll();
        return true;
      },
      selectAllMenu: () => {
        const found: { role: string | undefined; label: string }[] = [];
        const walk = (items: Electron.MenuItem[]): void => { for (const i of items) { if (i.role?.toLowerCase() === 'selectall' || i.label === 'Select All') found.push({ role: i.role, label: i.label }); if (i.submenu) walk(i.submenu.items); } };
        walk(Menu.getApplicationMenu()?.items ?? []);
        return found;
      },
      pageKey: (url: string, keyCode: string, modifiers: string[]) => {
        const wc = webContents.getAllWebContents().find((w) => !w.isDestroyed() && shownUrlOf(w.getURL()) === url);
        if (!wc) return false;
        wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers: modifiers as never });
        wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers: modifiers as never });
        return true;
      },
      // Late-bound (declared below): the notification / Dock path, and a clean quit for the restart check.
      focusSession: (projectId: string, sessionId: string) => { hookFocusSession?.(projectId, sessionId); },
      dockRows: () => hookDock?.rows() ?? null,
      dockClick: (index: number, alt: boolean) => hookDock?.click(index, alt) ?? false,
      quit: () => { app.quit(); },
      // IDX-117 scale check: displays (window placement) and process memory (Electron's own processes).
      displays: () => screen.getAllDisplays().map((d) => ({ id: d.id, bounds: d.bounds, workArea: d.workArea, scaleFactor: d.scaleFactor })),
      // Ticket 519 live checks: two screens without a second monitor. Each window is told which one it sits on.
      setDisplays: (rows: Array<{ id: number; x: number; y: number; width: number; height: number }>) => {
        windows.setTestDisplays(rows.map((r) => ({ id: r.id, area: { x: r.x, y: r.y, width: r.width, height: r.height } })));
        return true;
      },
      menu: (id: string, cmd: string) => { windows.send(id, IPC.menuCommand, cmd); return true; },
      metrics: () => app.getAppMetrics().map((m) => ({ pid: m.pid, type: m.type, workingSetKb: m.memory.workingSetSize, privateKb: m.memory.privateBytes ?? null })),
      hostPid: () => supervisor.currentPid,
    };
  }

  const browserStateFile = join(userData, C.BROWSER_STATE_FILE);
  const saveBrowserState = debounced((state: SavedBrowser) => { writeBrowserState(browserStateFile, state, log); }, C.BROWSER_STATE_SAVE_DEBOUNCE_MS);
  obs.onNotice((n) => { windows.broadcast(IPC.obsNotice, n); });
  // IDX-67 Help ▸ Report an Issue…: built in main (it can read the logs and ask the host); saved, never uploaded.
  const bundleDeps = {
    obs,
    host: (method: Parameters<HostConnection['request']>[0], params: unknown) => withTimeout(host.request(method, params), C.OBS_HOST_CALL_TIMEOUT_MS, method),
    home: homedir(),
    now: () => new Date(),
    system: () => ({
      platform: process.platform, release: release(), arch: arch(), cpu: cpus()[0]?.model ?? 'unknown', cpuCount: cpus().length,
      memoryBytes: totalmem(), freeMemoryBytes: freemem(), uptimeS: Math.round(osUptime()), locale: app.getLocale(),
    }),
  };
  // Dev builds may redirect it (live checks); a redirected save is not revealed (no Finder window from a hidden run).
  const downloadsOverride = FLAVOR === 'dev' ? process.env[C.ENV_DOWNLOADS_DIR] : undefined;
  const downloadsDir = (): string => downloadsOverride || app.getPath('downloads');
  const obsIpc = {
    diagnostics: () => obs.diagnostics(),
    clearErrors: () => { obs.errors.clear(); },
    startupMs: () => obs.claimStartup(),
    bundlePreview: async (note: string) => { const b = await buildBundle(bundleDeps, note); return previewOf(b.fileName, b.entries); },
    bundleSave: async (note: string) => {
      try {
        const b = await buildBundle(bundleDeps, note);
        const dir = downloadsDir();
        mkdirSync(dir, { recursive: true });
        const path = join(dir, b.fileName);
        writeFileSync(path, writeZip(b.entries), { mode: DATA_PERMISSIONS.fileMode });
        if (!downloadsOverride) shell.showItemInFolder(path);
        log('info', `diagnostics bundle saved (${b.entries.length} files)`);
        return { ok: true as const, path };
      } catch (err) {
        return { ok: false as const, message: err instanceof Error ? err.message : String(err) };
      }
    },
    revealLogs: () => { void shell.openPath(join(userData, 'logs')); },
    readLog: (name: string) => obs.readLog(name),
    report: (windowId: string, r: { component: string; kind: string; message: string; stack?: string | undefined }) => { obs.rendererError(windowId, r, false); },
  };
  if (FLAVOR === 'dev' && process.env[C.ENV_TEST_OBS_HOOK] === '1') {
    (globalThis as { __idxObs?: unknown }).__idxObs = {
      rejectMain: (msg: string) => { void Promise.reject(new Error(msg)); },
      throwMain: (msg: string) => { setTimeout(() => { throw new Error(msg); }, 0); },
      hostPid: () => supervisor.currentPid,
      diagnostics: () => obs.diagnostics(),
      saveBundle: (note: string) => obsIpc.bundleSave(note),
    };
  }

  // IDX-658: the Browser panel's Reports list (local HTML files a project opened), kept fresh by a cheap stat poll.
  const reportsFile = join(userData, BROWSER_REPORTS.stateFile);
  const saveReports = debounced((state: SavedReports) => { writeReportsState(reportsFile, state, log); }, BROWSER_REPORTS.saveDebounceMs);
  const reports = new ReportsStore({
    stat: (p) => { try { return statSync(p).mtimeMs; } catch { return null; } },
    readHead: (p, bytes) => {
      let fd: number | undefined;
      try { fd = openSync(p, 'r'); const buf = Buffer.alloc(bytes); const n = readSync(fd, buf, 0, bytes, 0); return buf.subarray(0, n).toString('utf8'); } catch { return null; } finally { if (fd !== undefined) closeSync(fd); }
    },
    emit: (projectId, list) => { const wid = windows.windowOf(projectId); if (wid) windows.send(wid, IPC.browserReportsChanged, { projectId, reports: list }); },
    persist: (state) => saveReports(state),
    saved: readReportsState(reportsFile, log),
    now: Date.now,
  });
  reports.start();
  const browser = new BrowserManager({
    createView: createElectronView,
    hostFor: (id) => { const w = factory.browserWindow(id); return w ? windowViewHost(w) : undefined; },
    emitTabs: (e, extra) => {
      const targets = new Set(extra);
      const wid = windows.windowOf(e.projectId);
      if (wid) targets.add(wid);
      for (const t of targets) windows.send(t, IPC.browserTabs, e);
      reports.noteTabs({ projectId: e.projectId, tabs: [...e.tabs, ...(e.viewers ?? [])] }); // a report read in the viewer joins the list too
    },
    isProjectOpen: (projectId) => windows.windowOf(projectId) !== undefined,
    newId: randomUUID,
    searchUrl: BROWSER_PREFS.defaultSearch,
    homeDir: homedir(),
    homeUrl: C.BROWSER_HOME_URL,
    topInset: C.TOP_BAR_HEIGHT_PX,
    saved: readBrowserState(browserStateFile, log),
    persist: (state) => saveBrowserState(state),
    defer: (fn) => { setTimeout(fn, C.BROWSER_EMIT_COALESCE_MS); },
    // A closed tab that was popped out: its view window and host row go too (never an empty orphan window).
    onTabClosed: (_projectId, tabId) => {
      void host.viewList().then((all) => {
        for (const v of all) if (v.kind === 'browser' && v.ref.tabId === tabId) void views.dock(v.id);
      }).catch(() => {});
    },
    showBrowser: (projectId) => { const wid = windows.windowOf(projectId); if (wid) windows.send(wid, IPC.browserShow, { projectId }); },
    onKey: (projectId, tabId, action) => {
      if (action === 'popOut') {
        const home = windows.windowOf(projectId);
        if (home) void views.popOut(home, { kind: 'browser', projectId, ref: { tabId } });
        return;
      }
      if (action === 'dockBack') {
        void host.viewList().then((all) => { const v = all.find((x) => x.kind === 'browser' && x.ref.tabId === tabId); if (v) void views.dock(v.id); });
        return;
      }
      if (action !== 'find' && action !== 'address' && action !== 'device' && action !== 'close' && action !== 'allTabs' && action !== 'maximize' && action !== 'annotate') return;
      const targets = new Set<string>();
      const wid = windows.windowOf(projectId);
      if (wid) targets.add(wid);
      void browserViewWindow(tabId).then((pop) => {
        // IDX-53: ⌘W goes to the one window showing the page: its pop-out window when popped out, else the project's.
        if (action === 'close' && pop) targets.clear();
        if (pop) targets.add(pop);
        for (const t of targets) windows.send(t, IPC.browserUi, { projectId, tabId, action });
      });
    },
  });
  /** IDX-65: the view window a tab is popped out into, per the host's view rows (and only while that window is open). */
  const browserViewWindow = async (tabId: string): Promise<string | undefined> => {
    try {
      const v = (await host.viewList()).find((x) => x.kind === 'browser' && x.ref.tabId === tabId);
      return v && windows.kindOf(v.windowId) !== undefined ? v.windowId : undefined;
    } catch { return undefined; }
  };
  let projectRoots: ProjectRoot[] = [];
  let namedProjectRoots: ProjectRoot[] = [];
  // IDX-1359, rule 3 (a): a local page may embed another folder's files from the tree of a project open in a window (as named and realpath'd).
  setPageProjectFolders(() => [...projectRoots, ...namedProjectRoots].filter((r) => windows.windowOf(r.id) !== undefined).map((r) => r.path));
  const ownProcessIds = async (): Promise<Set<number>> => {
    const own = new Set<number>([process.pid, ...app.getAppMetrics().map((m) => m.pid)]);
    const lock = await readHostLock(lockPath).catch(() => null);
    if (lock) own.add(lock.pid);
    return own;
  };
  /** IDX-735: signals go to one exact pid at a time (never a name, never a group). */
  const stopDeps = {
    exec: (file: string, args: string[]) => execText(file, args, C.DEV_SERVER.execTimeoutMs),
    signal: (pid: number, sig: 'SIGTERM' | 'SIGKILL'): boolean => { try { process.kill(pid, sig); return true; } catch { return false; } },
    ownPids: ownProcessIds,
    sleep: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
    graceMs: C.DEV_SERVER.stopGraceMs,
    pollMs: C.DEV_SERVER.stopPollMs,
  };
  const devScanner = new DevServerScanner({
    exec: (file, args) => execText(file, args, C.DEV_SERVER.execTimeoutMs),
    probe: (port) => probeHttp(port, C.DEV_SERVER.probeTimeoutMs),
    // Only projects open in a window are scanned.
    projects: () => projectRoots.filter((r) => windows.windowOf(r.id) !== undefined),
    ownPids: ownProcessIds,
    ignoreCommands: C.DEV_SERVER.ignoreCommands,
    maxAncestors: C.DEV_SERVER.maxAncestors,
    chatPids: async () => {
      // IDX-735: the live chats' process-group leaders, from the host; null when it cannot answer right now.
      try {
        const r = RunningProcesses.safeParse(await host.request('processes.list', {}));
        if (!r.success) return null;
        return new Map(r.data.processes.flatMap((p) => (p.sessionId ? [[p.pid, p.sessionId] as [number, string]] : [])));
      } catch { return null; }
    },
    chatChainMax: C.DEV_SERVER.chatChainMax,
    emit: (projectId, servers) => { const wid = windows.windowOf(projectId); if (wid) windows.send(wid, IPC.browserDevServersChanged, { projectId, servers }); },
  }, C.DEV_SERVER.scanIntervalMs, C.DEV_SERVER.idleScanIntervalMs);
  devScanner.start();
  const releasePages = setInterval(() => browser.release(), BROWSER.release.checkMs);
  releasePages.unref?.();
  let stopMenuBar: (() => void) | null = null;
  app.on('will-quit', () => { stopMenuBar?.(); devScanner.stop(); saveBrowserState.flush(); reports.stop(); saveReports.flush(); });
  windows.onEvent((e) => {
    if (e.type === 'resized') browser.onWindowResized(e.windowId);
    else if (e.type === 'closed') browser.onWindowClosed(e.windowId);
    else if (e.type === 'view-window-closing') void views.onViewWindowClosing(e.windowId);
    else if (e.type === 'project-window-closing') void host.request('project.releaseIdle', { projectIds: e.projectIds }).catch(() => undefined);
    else browser.onProjectMoved(e.projectId);
  });

  const drag = new DragCoordinator({
    move: (projectId, to, opts) => { windows.moveProject(projectId, to, opts); },
    windowAt: (p) => windows.windowAt(p),
    cursor: () => screen.getCursorScreenPoint(),
    broadcast: (active) => windows.broadcast(IPC.dragActive, active),
    graceMs: C.DRAG_DROP_GRACE_MS,
  });

  // A renderer command from a native menu (app menu, Dock): the focused window, else one brought forward or opened.
  const sendMenuCommand = (cmd: MenuCommand): void => routeMenuCommand(cmd, {
    focused: () => windows.focused(),
    first: () => windows.first(),
    focus: (id) => windows.focus(id),
    openNew: () => windows.openNew([]),
    whenLoaded: (id, run) => { factory.browserWindow(id)?.webContents.once('did-finish-load', run); },
    send: (id, c) => windows.send(id, IPC.menuCommand, c),
  });
  // IDX-159: the Dock menu, rebuilt (debounced) from attention, the project list and the Yantra check.
  const dock = new DockMenuController((rows) => setDockMenu(rows, (action, o) => runDockAction(action, o.newWindow)));
  const refreshYantra = async (): Promise<void> => {
    dock.update({ yantra: await host.yantraFound().catch(() => false) });
  };
  const runDockAction = (a: DockAction, newWindow: boolean): void => {
    switch (a.type) {
      case 'session': focusSession(a.projectId, a.sessionId); return;
      case 'project': openProjectFromDock(a.projectId, newWindow); return;
      case 'command': sendMenuCommand(a.command); return;
      case 'newWindow': windows.openNew([]); return;
    }
  };
  hookDock = {
    rows: () => dock.last,
    click: (index, alt) => { const r = dock.last[index]; if (r?.kind !== 'item') return false; runDockAction(r.action, alt); return true; },
  };
  const projectNames = new Map<string, string>();
  // idx-file:// allowlist: project roots (from the host) + the screenshot folder, realpath'd and cached.
  let previewRoots: string[] = [];
  const refreshNames = async (): Promise<void> => {
    try {
      const projects = await host.projectList();
      for (const p of projects) projectNames.set(p.id, p.name);
      dock.update({ projects });
      projectRoots = await Promise.all(projects.flatMap((p) => (!p.archived && p.path !== undefined ? [{ id: p.id, path: p.path }] : []))
        .map(async (r) => ({ id: r.id, path: (await realRoots([r.path]))[0] ?? r.path })));
      const paths = projects.flatMap((p) => (!p.archived && p.path !== undefined ? [p.path] : []));
      namedProjectRoots = projects.flatMap((p) => (!p.archived && p.path !== undefined ? [{ id: p.id, path: p.path }] : []));
      previewRoots = await realRoots([...paths, await screenshotFolder(), clipboardImageDir]);
    } catch (err) { log('warn', `project.list failed: ${String(err)}`); }
  };
  // IDX-224: IDX's own image folder is always served, even before (or without) a project list: it holds every attached image.
  const viewed = new ViewedFiles();
  installFileProtocol(async () => [...previewRoots, ...(await realRoots([clipboardImageDir]))], viewed.has);
  host.onEvent('project.changed', () => { void refreshNames(); void refreshYantra(); });

  hookFocusSession = (p, sid) => focusSession(p, sid);
  // IDX-7: a popped-out session is focused where it is (its view window), never reopened in a project window.
  const focusSession = (projectId: string, sessionId: string): void => {
    void views.windowOfSession(sessionId).then((popped) => {
      if (popped !== undefined) windows.focus(popped);
      else focusSessionInProject(projectId, sessionId);
    });
  };
  // IDX-76: notifications and the Dock follow the same open rule as every other surface (WindowManager.openPlace).
  const focusSessionInProject = (projectId: string, sessionId: string): void => {
    const from = windows.defaultOpener();
    const r = windows.openPlace(projectId, from, { sessionId });
    if (!r.here) return; // focused where it was (session sent), or a new window that opens on the chat
    const state = windows.getState(r.windowId);
    if (state && !state.projectIds.includes(projectId)) windows.update(r.windowId, { projectIds: [...state.projectIds, projectId], activeProjectId: projectId });
    windows.focus(r.windowId);
    windows.send(r.windowId, IPC.focusSession, { projectId, sessionId });
  };

  // IDX-159: a Dock project row follows the ONE open rule: open somewhere = focus it there; else the main window
  // takes it, or a new window does (⌥-click: always a new window when it is open nowhere).
  const openProjectFromDock = (projectId: string, newWindow: boolean): void => {
    const from = windows.defaultOpener();
    const r = windows.openPlace(projectId, from, { newWindow });
    if (!r.here) return;
    const state = windows.getState(r.windowId);
    if (state && !state.projectIds.includes(projectId)) windows.update(r.windowId, { projectIds: [...state.projectIds, projectId], activeProjectId: projectId });
    else windows.focusProject(projectId);
    windows.focus(r.windowId);
  };

  // IDX-932: a CLI's idx_chat_open follows the same open rule as a notification click.
  // ticket 1879: unless the person is typing or another app is in front: then only a notice, whose click opens it.
  const typing = new TypingWatch();
  const watchTyping = (wc: Electron.WebContents): void => { wc.on('before-input-event', (_e, input) => typing.note(input)); };
  app.on('web-contents-created', (_e, wc) => watchTyping(wc));
  for (const wc of webContents.getAllWebContents()) watchTyping(wc);
  host.onOpenChat(({ requestId, ...ask }) => {
    void openChatOrNotify(ask, {
      inFront: () => windows.focused() !== undefined,
      typedWithin: (ms) => typing.typedWithin(ms),
      open: ({ projectId, sessionId }) => { if (sessionId) focusSession(projectId, sessionId); else openProjectFromDock(projectId, false); },
      notify: (copy, onClick, opts) => { showNotification(copy, onClick, [{ label: opts.open, run: onClick }], { silent: true, id: opts.id }); },
      name: async ({ projectId, sessionId }) => (sessionId ? (await host.sessionTitles())[sessionId] : projectNames.get(projectId)),
    }).then((outcome) => (requestId ? host.openChatResult({ requestId, outcome }) : undefined)).catch((err: unknown) => { createLogger('open-chat')('warn', `open chat failed: ${String(err)}`); });
  });

  // ticket 1356: a phone on this Wi-Fi waits for the owner's click while no window is in front: one silent notification per request;
  // clicking it brings a window forward (every window shows the prompt). Withdrawn once the request is answered or gone.
  const phoneFind = new PhoneFindNotice({
    focused: () => BrowserWindow.getFocusedWindow() !== null,
    notify: (copy, onClick) => showNotification(copy, onClick, [], { silent: true }),
    bringForward: () => {
      const all = windows.describe();
      const id = windows.defaultOpener() ?? all.find((w) => w.role !== 'view')?.id ?? all[0]?.id;
      app.focus({ steal: true });
      if (id) windows.focus(id);
    },
  });
  host.onPhoneFind((r) => phoneFind.update(r));
  host.onConnected(() => { void host.phoneFindNow().then((r) => phoneFind.update(r), () => { /* the next phone.changed carries it */ }); });
  app.on('browser-window-blur', () => { setTimeout(() => phoneFind.blurred(), 250); }); // moving between two of its windows is not leaving the app

  host.onBrowserDrive((req) => {
    void (async () => {
      const result = await browser.drive(req).catch(() => ({ id: req.id, ok: false as const, error: PANES_DRIVE.copy.noAnswer }));
      await host.browserDriveResult(result).catch(() => {});
    })();
  });

  // ticket 1908 Quick entry: a small panel over any app, on one global key. A hidden scratch run never takes the key (nor the screen); a dev
  // build takes one only when it is set by hand, so a builder's window never holds the owner's.
  const quickWindow = new QuickEntryWindow({ preloadPath: join(import.meta.dirname, '../preload/index.cjs'), renderer, title: QUICK_ENTRY.copy.name, hidden: hiddenRun, log: createLogger('quick-entry') });
  const appData = app.getPath('appData');
  const quickKey = new QuickKey({
    dataDir: userData, appName: PRODUCT_NAME,
    otherDataDirs: (['prod', 'nightly', 'dev'] as const).map((flavor) => resolveDataDir({ appData, flavor, env: {} })).filter((d) => d !== userData),
    shortcuts: globalShortcut,
    onPress: () => quickWindow.toggle(),
    onChange: (s) => windows.broadcast(IPC.quickKeyChanged, s),
    log: createLogger('quick-entry'),
  });
  let warmQuick: ReturnType<typeof setTimeout> | null = null;
  if (process.env[C.ENV_HIDE_WINDOWS] !== '1') { // whatever the flavour: a hidden run never listens to the owner's keys
    host.onSetting(QUICK_ENTRY.settingKey, (v) => {
      quickKey.want(v === undefined ? (FLAVOR === 'dev' ? null : QUICK_ENTRY.defaultKeys) : typeof v === 'string' ? v : null);
      if (quickKey.state.state === 'on' && warmQuick === null) { warmQuick = setTimeout(() => { if (!quitting) quickWindow.warm(); }, QUICK_ENTRY.warmAfterMs); warmQuick.unref(); }
    });
    app.on('browser-window-focus', () => quickKey.retry());
  }
  app.on('will-quit', () => { if (warmQuick) clearTimeout(warmQuick); quickKey.release(); });
  /** The person asked for the app now, so it may come forward. */
  const openFromQuick = (t: QuickTarget): void => {
    quickWindow.hide();
    if (!hiddenRun) app.focus({ steal: true });
    if (t.to === 'chat') focusSession(t.projectId, t.sessionId); else sendMenuCommand('settings');
  };
  const quick = {
    summon: () => quickWindow.show(),
    state: () => { quickKey.retry(); return quickKey.state; },
    hide: () => quickWindow.hide(),
    open: openFromQuick,
    passClicks: (on: boolean) => quickWindow.passClicks(on),
    // Put away while the chat was starting, and it did not start: say so once; a click opens the panel with the words.
    notStarted: () => { if (!quickWindow.visible) showNotification({ title: QUICK_ENTRY.copy.failedTitle, body: QUICK_ENTRY.copy.failedBody }, () => quickWindow.show(), [], { id: QUICK_ENTRY.windowId }); },
  };
  if (FLAVOR === 'dev' && process.env[C.ENV_TEST_WINDOWS_HOOK] === '1') (globalThis as { __idxQuick?: unknown }).__idxQuick = quickWindow;

  const attention = new AttentionNotifier({
    list: () => host.attentionList(),
    setBadge: setDockBadge,
    setDock: (waiting) => dock.update({ waiting }),
    notify: showNotification,
    withdraw: withdrawNotification,
    delivered: deliveredNotifications,
    // ticket 1921: a window in front with nobody at the Mac is not being looked at.
    viewing: () => (powerMonitor.getSystemIdleTime() * 1000 > TIME_LEDGER.idleLimitMs ? null : windows.viewing()),
    prefs: () => host.notifyPrefs(),
    windowIds: () => windows.describe().map((w) => w.id),
    bounce: () => bounceDock(ATTENTION.bounce),
    sessionTitles: () => host.sessionTitles(),
    pendingPermission: (sessionId) => host.pendingPermission(sessionId),
    allowOnce: (sessionId, permissionId) => host.allowOnce(sessionId, permissionId),
    denyOnce: (sessionId, permissionId) => host.denyOnce(sessionId, permissionId),
    snoozedIds: () => host.snoozedIds(),
    extra: () => host.inboxNotices(),
    projectName: (id) => projectNames.get(id),
    focusSession,
    appName: IDENTITY.notificationTitle,
    log: createLogger('attention'),
  });
  host.onChatFinished((n) => { void attention.finished(n); });
  host.onScheduleNotice((n) => { void attention.scheduled(n, (id) => openProjectFromDock(id, false)); });
  app.on('browser-window-focus', () => { attention.looked(); });

  const menuBar = startMenuBar({
    working: () => host.workingCount(),
    needs: async () => needsCount(await host.attentionList()),
    chats: async () => {
      const attention = await host.attentionList();
      const [titles, workers] = await Promise.all([host.sessionTitles().catch(() => ({})), host.waitingWorkers()]);
      const pending: Record<string, string | undefined> = {};
      await Promise.all(attention.filter((i) => i.kind === 'permission').slice(0, 12).map(async (i) => {
        const p = await host.pendingPermission(i.sessionId).catch(() => null);
        if (p) pending[i.sessionId] = p.id;
      }));
      return menuChats({ attention, titles, pending, workers });
    },
    projectName: (id) => projectNames.get(id),
    act: (a) => {
      if (a.type === 'allow') { void host.allowOnce(a.sessionId, a.permissionId); return; }
      if (a.type === 'deny') { void host.denyOnce(a.sessionId, a.permissionId); return; }
      if (a.type === 'open') { focusSession(a.projectId, a.sessionId); return; }
      sendMenuCommand('go-inbox');
    },
  });
  stopMenuBar = () => menuBar.stop();

  // IDX-41/48: one running-chats guard for ⌘Q and for "Restart to Update" (both stop the host mid-turn).
  /** IDX-1838: this quit leaves the engine and its chats running. */
  let keepEngine = false;
  const workRuns = async (): Promise<boolean> => {
    if (host.hostDown) return false;
    try { return (await host.activeChatLabels({ scheduled: true })).length > 0 || (await host.cutJobCount(keepAwake.snapshot().jobs)) > 0; } catch { return true; } // cannot say: work may be running
  };
  /** With nothing running the engine stops as before, so the new build starts its own. `applying`: only when the update script itself is asking. */
  const keepForNextNightly = async (applying: boolean): Promise<boolean> => {
    const sha = await lookAtNextNightly();
    return sha !== null && (!applying || isApplying(homedir(), sha)) && (await workRuns());
  };
  const confirmStopChats = (confirmButton: string, detail?: string, offerKeep = false, scheduled = true): Promise<boolean> => mayQuit({
    working: () => host.activeChatLabels({ scheduled }),
    ...(scheduled ? { due: () => host.dueScheduleTitles() } : {}),
    keeps: () => host.keepsRunningLabels(),
    hostDown: () => host.hostDown,
    ...(detail === undefined ? {} : { detail }),
    ask: async (message, text) => {
      const { response } = await dialog.showMessageBox({ type: 'warning', message, detail: offerKeep ? `${text}\n\n${ENGINE_STAYS.copy.quitKeepDetail}` : text, buttons: [confirmButton, C.QUIT_GUARD.cancelButton, ...(offerKeep ? [ENGINE_STAYS.copy.quitKeep] : [])], defaultId: 1, cancelId: 1 });
      keepEngine = response === 2;
      return response !== 1;
    },
  });

  // IDX-314: "notify me when my limit resets" (a timer in this process; clicking it opens the chat).
  const reminders = createReminders({ notify: (copy, onClick) => showNotification(copy, onClick), focusSession: (p, sid) => focusSession(p, sid) });
  const hintFile = join(userData, C.WINDOW_HINT_FILE);
  const saveHint = (): void => { const h = windows.hint(); if (h) writeWindowHint(hintFile, h); };
  let windowsReady = false;
  const hostsController = createHostsController({
    dir: join(userData, 'remote-hosts'),
    send: (windowId, info) => windows.send(windowId, IPC.hostChanged, info),
    listWindows: () => windows.describe().map((w) => w.id),
    local: () => {
      const ep = supervisor.currentEndpoint;
      return ep ? toHostInfo(ep) : null;
    },
  });
  const shutdown = createShutdown({ windows, persister, supervisor, host, saveHint, releaseRemotes: () => hostsController.close(), log: (m) => createLogger('shutdown')('warn', m) });
  // IDX-41: "Check for Updates…" answers like a Mac app; a downloaded update asks for a restart (it used to show
  // only inside Settings ▸ About, so a ready update went unnoticed).
  const N = C.UPDATE_NOTICE;
  const updatePrefsFile = join(userData, C.UPDATE_PREFS_FILE);
  // IDX-1636 / IDX-1558: Restart to Update from the menu or a notification opens the window's own restart guard (chats and jobs listed, Cancel the default),
  // never a native box. With no window to ask in, the controller's own native question still guards it.
  const restartInWindow = (): void => {
    createLogger('updater')('info', 'restart to update asked from the menu or a notification: opening the restart guard in the window');
    sendMenuCommand(C.UPDATE_RESTART_SHEET.menuCommand);
  };
  const notifyUpdate = (n: UpdateNotice): void => {
    if (n.kind === 'ready') {
      const restart = { label: N.restartButton, run: () => restartInWindow() };
      if (!n.manual) {
        showNotification({ title: N.readyTitle(PRODUCT_NAME, n.version), body: N.readyBody(PRODUCT_NAME) }, () => { void restart.run(); }, [restart]);
        return;
      }
      // The user asked: answer in a dialog (a notification can be missed), with the release notes one click away.
      void dialog.showMessageBox({ type: 'info', message: N.readyTitle(PRODUCT_NAME, n.version), detail: N.readyDialogBody(PRODUCT_NAME), buttons: [N.restartButton, N.notesButton, N.laterButton], defaultId: 0, cancelId: 2 })
        .then(({ response }) => {
          if (response === 0) void restart.run();
          else if (response === 1) void shell.openExternal(C.UPDATE_NOTES_URL(n.version));
        });
      return;
    }
    if (n.kind === 'downloading') {
      void dialog.showMessageBox({ type: 'info', message: N.downloadingTitle(PRODUCT_NAME, n.version), detail: N.downloadingBody, buttons: [N.okButton] });
      return;
    }
    const copy = n.kind === 'failed' ? { message: N.failedTitle, detail: n.message }
      : n.kind === 'disabled' ? { message: N.disabledTitle(PRODUCT_NAME), detail: N.disabledBody }
        : { message: N.currentTitle, detail: N.currentBody(PRODUCT_NAME, app.getVersion()) };
    void dialog.showMessageBox({ type: n.kind === 'failed' ? 'warning' : 'info', ...copy, buttons: [N.okButton] });
  };
  // IDX-1838: an engine an older build left running is replaced by this build's own, so its fixes arrive too: only while nothing runs and no window has
  // been in front for a while. Also keeps the log it writes itself within its size, and removes copies of the app nothing uses.
  const watchEngine = (): void => {
    let lastFront = Date.now();
    const front = (): void => { lastFront = Date.now(); };
    app.on('browser-window-focus', front);
    app.on('browser-window-blur', front);
    let looking = false;
    const look = async (): Promise<void> => {
      if (looking || quitting) return;
      looking = true;
      try {
        if (engineStays.on) hostSpawner.trim();
        // Files already replaced under this app belong to a newer build than its windows: the restart brings both.
        if (NIGHTLY_LOCAL && nightlyInfo().swapped) return;
        if (!(await engineStays.isOlderBuild())) return;
        if (BrowserWindow.getFocusedWindow() !== null || Date.now() - lastFront < ENGINE_STAYS.replace.quietMs || (await workRuns())) return;
        await supervisor.replaceAdopted('it is an older build and nothing is running');
      } catch (err) { createLogger('engine')('warn', `engine check failed: ${String(err)}`); } finally { looking = false; }
    };
    const timers = [setInterval(() => { void look(); }, ENGINE_STAYS.replace.checkMs), setTimeout(() => { void engineStays.prune(); }, ENGINE_STAYS.pruneDelayMs)];
    for (const t of timers) t.unref();
    app.on('will-quit', () => { for (const t of timers) clearTimeout(t); });
  };
  let menuInstalled = false;
  let rebuildMenu: () => void = () => {};
  // IDX-732 P5: release history for Diagnostics: this version at every host connect (the host keeps a row only when it changed), and each update step.
  const releaseTap = new ReleaseEventTap();
  const releaseLog = createLogger('release-history');
  const reportRelease = (p: Parameters<typeof host.releaseEvent>[0]): void => { host.releaseEvent(p).catch((err: unknown) => { releaseLog('warn', `not recorded: ${String(err)}`); }); };
  host.onConnected(() => { reportRelease({ kind: 'started', version: app.getVersion() }); });
  const updaterImpl = electronUpdaterLike(createLogger('updater'));
  const updater = new UpdaterController({
    notify: notifyUpdate,
    updater: updaterImpl,
    // A dev build must never auto-update: the feed is prod's, and installing it would swap IDX Dev for IDX.
    isDev: FLAVOR === 'dev' || NIGHTLY_LOCAL,
    currentVersion: app.getVersion(),
    skipStore: { get: () => readSkippedVersion(updatePrefsFile), set: (v) => writeSkippedVersion(updatePrefsFile, v) },
    chatsWorking: async () => (await host.activeChatLabels()).length > 0,
    working: () => host.activeChatLabels(),
    emit: (s) => { windows.broadcast(IPC.updateStatus, armedRestart.mark(s)); if (menuInstalled) rebuildMenu(); const ev = releaseTap.from(s); if (ev) reportRelease(ev); },
    resetNetwork,
    confirmRestart: () => confirmStopChats(C.UPDATE_RESTART_GUARD.confirmButton, C.UPDATE_RESTART_GUARD.detail),
    prepareForQuit: () => shutdown.run(),
    relaunch: () => { app.relaunch(); app.quit(); },
    log: createLogger('updater'),
    checkDelayMs: C.UPDATE_CHECK_DELAY_MS,
    periodicMs: C.UPDATE_PERIODIC_CHECK_MS,
    installDelayMs: C.UPDATE_INSTALL_DELAY_MS,
    retryBackoffMs: C.UPDATE_RETRY_BACKOFF_MS,
    checkRetryMs: C.UPDATE_CHECK_RETRY_MS,
  });
  const nightlyInfo = (): NightlyInfo => readNightlyInfo({ resourcesPath: process.resourcesPath, appPath: app.getAppPath(), home: homedir(), userData, running: RUNNING_BUILD });
  const startNightly = (action: 'update' | 'apply' | 'rollback'): boolean => startNightlyScript({ info: nightlyInfo().build, action, execPath: process.execPath, home: homedir() });
  const restartNightly = (): void => { void keepForNextNightly(false).catch(() => false).then((keep) => shutdown.run({ keepEngine: keep })).finally(() => { app.relaunch(); app.quit(); }); };
  const nightlyUpdater = !NIGHTLY_LOCAL ? null : createNightlyUpdater({
    info: nightlyInfo,
    version: () => app.getVersion(),
    startScript: startNightly,
    confirm: async (button) => (await keepForNextNightly(false)) || confirmStopChats(button),
    keeps: () => nightlyKeeps,
    restart: restartNightly,
    consent: installConsent,
    changed: (s) => { windows.broadcast(IPC.updateStatus, armedRestart.mark(s)); if (menuInstalled) rebuildMenu(); },
    log: createLogger('updater'),
  });
  const installer = nightlyUpdater ?? updater;
  const armedRestart = createArmedRestart({
    status: () => installer.getStatus(),
    canInstall: () => installer.canInstall(),
    // Everything the restart question would name. A repeating app schedule is stored and runs after the restart, so only one-off ones count.
    working: async () => [
      ...(await host.activeChatLabels({ scheduled: true })),
      ...(await host.commandTitles()).map(C.QUIT_GUARD.commandRow),
      ...(await host.dueScheduleTitles({ oneOff: true })).map(C.QUIT_GUARD.dueRow),
    ],
    inUse: () => BrowserWindow.getFocusedWindow() !== null && powerMonitor.getSystemIdleTime() < C.UPDATE_ARMED_QUIET_S,
    install: (opts) => installer.install(opts),
    changed: () => { windows.broadcast(IPC.updateStatus, armedRestart.mark(installer.getStatus())); },
    log: (m) => createLogger('updater')('info', m),
    pollMs: C.UPDATE_RESTART_SHEET.armedPollMs,
    retryMs: C.UPDATE_RESTART_SHEET.armedRetryMs,
  });
  const nightlyAwareUpdater = {
    check: (opts?: Parameters<UpdaterController['check']>[0]) => installer.check(opts),
    install: (opts?: { confirmed?: boolean }) => installer.install(opts),
    // ticket 1993: skipping a version also ends a wish to restart into it.
    skip: () => { armedRestart.set(false); installer.skip(); },
    getStatus: () => armedRestart.mark(installer.getStatus()),
    arm: (on: boolean) => armedRestart.set(on),
  };
  // The menu's own Check for Updates: Nightly runs its script in the background, so it says what happened.
  const checkFromMenu = (): void => {
    if (!nightlyUpdater) { updater.check({ manual: true }); return; }
    void dialog.showMessageBox({ type: 'info', message: nightlyUpdater.checkNow() ? NIGHTLY_CHANNEL.words.checking : NIGHTLY_CHANNEL.words.noScript, buttons: [N.okButton] });
  };
  if (nightlyUpdater) {
    const t = setInterval(() => { nightlyUpdater.poll(); }, NIGHTLY_CHANNEL.activityEveryMs);
    t.unref();
    app.on('will-quit', () => { clearInterval(t); });
  }
  // IDX-708: Settings ▸ About ▸ Install previous version. A dev build never installs a release; with the test feed
  // (live checks only) it reads a local fake feed and stops at the DMG path.
  const rollbackFeedOverride = FLAVOR === 'dev' ? process.env[C.ROLLBACK.testFeedEnv] : undefined;
  const rollbackLog = createLogger('rollback');
  const rollback = (FLAVOR === 'dev' && !rollbackFeedOverride) || NIGHTLY_LOCAL ? devRollback() : new RollbackController({
    currentVersion: app.getVersion(),
    updaterAllowed: FLAVOR !== 'dev' && app.isPackaged,
    feed: rollbackFeedOverride ? { ...defaultFeed(), base: rollbackFeedOverride } : defaultFeed(),
    fetchText: async (url) => {
      const res = await net.fetch(url, { signal: AbortSignal.timeout(C.ROLLBACK.feed.timeoutMs) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      if (text.length > C.ROLLBACK.feed.maxBytes) throw new Error('the release list is too large');
      return text;
    },
    data: {
      currentSchema: () => readMarker(userData)?.schema ?? readVersionSchemas(userData)[app.getVersion()] ?? null,
      recordedSchemas: () => readVersionSchemas(userData),
      backups: () => listBackups(userData),
    },
    updater: updaterImpl as unknown as RollbackUpdater,
    pauseUpdates: () => updater.pause(),
    resumeUpdates: () => updater.resume(),
    confirmStop: () => confirmStopChats(C.UPDATE_RESTART_GUARD.confirmButton, C.UPDATE_RESTART_GUARD.detail),
    stopEverything: () => shutdown.run(),
    restore: (name) => {
      const cap = readMarker(userData)?.schema;
      const { aside } = restoreBackup(userData, name, Date.now(), cap);
      return () => { if (aside) undoRestore(userData, aside, Date.now()); };
    },
    relaunch: () => app.relaunch(),
    quit: () => app.quit(),
    openExternal: (url) => shell.openExternal(url),
    emit: (p) => windows.broadcast(IPC.rollbackProgress, p),
    log: rollbackLog,
  });

  const showProjectMenu = (windowId: string, projectId: string): void => {
    const all = windows.list();
    const win = factory.browserWindow(windowId);
    if (!win) return;
    const template = buildProjectMenu({
      currentWindowId: windowId,
      windows: all.map((w, i) => ({ id: w.id, locked: w.locked, label: windowLabel(i, w.projectIds.map((p) => projectNames.get(p) ?? p)) })),
      projectCountInCurrent: all.find((w) => w.id === windowId)?.projectIds.length ?? 0,
      move: (to) => { windows.moveProject(projectId, to); },
    });
    Menu.buildFromTemplate(template).popup({ window: win });
  };

  // IDX-41: ⌘Q with chats mid-turn asks first (quitting stops the host). An update install has already run the
  // shutdown (shutdown.done), or was confirmed a moment ago (ticket 1863), so it never asks.
  app.on('before-quit', createBeforeQuit({
    shutdownDone: () => shutdown.done,
    installConfirmed: () => installConsent.active(),
    ask: async () => {
      keepEngine = await keepForNextNightly(true).catch(() => false);
      // ticket 1926: when the Nightly update script asks, only work running now counts: a repeating scheduled job would hold every update.
      const byScript = FLAVOR === 'nightly' && isApplying(homedir());
      return keepEngine || confirmStopChats(C.QUIT_GUARD.quitButton, undefined, (await engineStays.leaveRefusal()) === null, !byScript);
    },
    flush: () => flushRendererStorage(session),
    quit: () => app.quit(),
    setQuitting: () => { quitting = true; },
    shutdown: async () => {
      if (!keepEngine && installConsent.active()) keepEngine = await keepForNextNightly(true).catch(() => false);
      return shutdown.run({ keepEngine });
    },
  }));
  watchEngine();
  app.on('window-all-closed', () => { /* macOS: stay alive; the host keeps sessions running */ });
  app.on('activate', () => { if (windows.count() === 0) windows.openNew([]); });
  // IDX-41: relaunching from Finder/Spotlight/Dock with every window closed opens one (it used to do nothing).
  app.on('second-instance', () => { const id = windows.focused() ?? windows.first(); if (id) windows.focus(id); else windows.openNew([]); });

  const firstReadyMs = FLAVOR === 'dev' && Number(process.env[C.ENV_HOST_FIRST_READY_MS]) > 0 ? Number(process.env[C.ENV_HOST_FIRST_READY_MS]) : C.HOST_FIRST_READY_TIMEOUT_MS;
  const hostStartFailed = async (ready: Promise<unknown>): Promise<'retry' | 'quit' | 'ready'> => {
    const output = hostSpawner.tail();
    // IDX-550: the same Recovery screen as a damaged database (reason, last output, Retry, Open data folder, Copy details, Quit), not a bare dialog.
    const answer = await Promise.race([recovery.askHostSilent(output, firstReadyMs), ready.then(() => 'ready' as const)]);
    if (answer === 'ready') recovery.dismissHostSilent();
    return answer;
  };

  const started = await startApp({
    supervisor,
    firstReadyTimeoutMs: firstReadyMs,
    hostStartFailed,
    fatal: { next: () => supervisor.fatalNext(), handle: () => recovery.decision() },
    host,
    windows,
    windowHint: { read: () => readWindowHint(hintFile), write: (h) => writeWindowHint(hintFile, h) },
    markWindowsReady: () => { windowsReady = true; },
    attention,
    menuBar,
    updater,
    log,
    deliverHost: (info) => { hostsController.deliverLocal(info); quickWindow.send(IPC.hostChanged, info); },
    registerIpc: () => registerIpc(ipcMain, {
      windows, drag, browser, updater: nightlyAwareUpdater, showProjectMenu, views,
      hosts: {
        list: () => hostsController.list(),
        current: (windowId) => hostsController.current(windowId),
        addAddress: (input) => hostsController.addAddress(input),
        addSsh: (input) => hostsController.addSsh(input),
        remove: (id) => hostsController.remove(id),
        use: (windowId, id) => hostsController.use(windowId, id),
        preview: (windowId, port) => hostsController.preview(windowId, port),
      },
      openExternal: (url) => shell.openExternal(url),
      reminders,
      attention: { report: (windowId, ids) => attention.report(windowId, ids), looked: () => attention.looked() },
      pickFolder: (windowId, opts) => pickFolder(factory.browserWindow(windowId), opts),
      saveTextFile: (windowId, name, text) => saveTextFile(factory.browserWindow(windowId), name, text),
      lastScreenshot: lastScreenshotPath,
      saveClipboardImage: () => saveClipboardImageTo(clipboardImageDir),
      prepareAttachments: (paths) => prepareAttachmentsIn(clipboardImageDir, paths),
      revealInFinder,
      copyFileToClipboard: copyFileToClipboardNow,
      openInEditor: openPathInEditor,
      pathInfo,
      readMarkdown,
      viewFile: viewed.view,
      fileThumbnail: (abs) => fileThumbnail(abs, async () => previewRoots, process.platform, viewed.has),
      listEditors: listInstalledEditors,
      openRuntimeLicences,
      resetSavedKeys: () => secretsProvider.reset(),
      permissions: createPermissions({ systemPreferences, app, Notification, openExternal: (url) => shell.openExternal(url), home: homedir(), flavor: FLAVOR, env: process.env, userData }),
      captureTab: (tabId) => saveClipboardImageTo(clipboardImageDir, () => browser.capture(tabId)),
      annotateShot: (tabId, view) => saveClipboardImageTo(clipboardImageDir, () => browser.annotateShot(tabId, view)),
      captureFullTab: (tabId) => saveClipboardImageTo(clipboardImageDir, () => browser.captureFull(tabId)),
      browserViewWindow,
      closeWindow: (wid) => { factory.browserWindow(wid)?.close(); },
      setThemePreference: (pref) => { nativeTheme.themeSource = pref; try { writeFileSync(themePrefFile, pref); } catch { /* next launch paints by the system */ } },
      // IDX-104: a window main just opened gets the request once its page has loaded (the preload holds it until the app
      // subscribes); a window already up gets it now.
      newChatIn: (wid, projectId, fresh) => {
        const deliver = (): void => windows.send(wid, IPC.newChatIn, { projectId });
        const wc = fresh ? factory.browserWindow(wid)?.webContents : undefined;
        if (wc) wc.once('did-finish-load', deliver); else deliver();
      },
      devServers: (projectId) => devScanner.watch(projectId),
      stopDevServer: (projectId, pid) => devScanner.stopServer(projectId, pid, stopDeps),
      reports,
      openInChrome: async (url) => {
        if ((await execText('open', ['-a', C.CHROME_APP_NAME, url], C.SHELL_TIMEOUT_MS.openEditor, true)) === null) await shell.openExternal(url);
      },
      // Endpoint only once windows are restored: an early window must not hydrate before its record exists.
      bootstrap: () => {
        const ep = supervisor.currentEndpoint;
        return { host: windowsReady && ep ? toHostInfo(ep) : null, appVersion: app.getVersion(), productName: PRODUCT_NAME, recovery: recovery.current, devCommit: devCommit(), devMarker: devTitleMarker(FLAVOR === 'dev', process.env[ENV_DEV_MARKER]) };
      },
      rollback,
      nightly: FLAVOR !== 'nightly' ? undefined : {
        info: nightlyInfo,
        run: async (action) => {
          if (action === 'reseed') {
            const { response } = await dialog.showMessageBox({ type: 'warning', message: NIGHTLY_CHANNEL.words.bringData, detail: `${NIGHTLY_CHANNEL.words.bringDataWarn} ${NIGHTLY_CHANNEL.words.flow}`, buttons: [NIGHTLY_CHANNEL.words.bringDataConfirm, C.QUIT_GUARD.cancelButton], defaultId: 1, cancelId: 1 });
            if (response !== 0 || !(await confirmStopChats(NIGHTLY_CHANNEL.words.bringDataConfirm))) return { ok: false, cancelled: true, message: '' };
            writeFileSync(join(userData, NIGHTLY_CHANNEL.seedRequest), String(Date.now()));
            void shutdown.run().finally(() => { app.relaunch(); app.quit(); });
            return { ok: true };
          }
          if (action !== 'update' && !(action === 'apply' && (await keepForNextNightly(false))) && !(await confirmStopChats(NIGHTLY_CHANNEL.words.updateNow))) return { ok: false, cancelled: true, message: '' };
          // Ticket 1863: the new files are already in place: nothing for the script to swap.
          if (action === 'apply' && !nightlyInfo().staged && nightlyInfo().swapped) { restartNightly(); return { ok: true }; }
          if (action !== 'update') installConsent.grant();
          if (startNightly(action)) return { ok: true };
          installConsent.clear();
          return { ok: false, message: NIGHTLY_CHANNEL.words.noScript };
        },
        seedNote: () => nightlySeedNote,
      },
      restartSilentHost: () => supervisor.restartSilent(),
      recovery: {
        run: (action, name) => recovery.run(action, name),
        // IDX-549 Settings > Restore…: ask first when chats are working, write the request, then restart; the new host applies it before it opens idx.db.
        restoreBackup: async (name) => {
          if (!(await confirmStopChats(DB_RECOVERY.settings.restoreButton))) return { ok: false, cancelled: true, message: '' };
          const r = recovery.requestRestore(name);
          if (!r.ok) return r;
          void shutdown.run().finally(() => { app.relaunch(); app.quit(); });
          return { ok: true };
        },
      },
      quick,
      isTrusted: (url) => isTrustedRendererUrl(url, renderer) || quickWindow.isTrusted(url),
      resolveWindowId: (sender) => { const w = BrowserWindow.fromWebContents(sender); return w ? windows.findByNativeId(w.id) ?? (quickWindow.owns(w.id) ? QUICK_ENTRY.windowId : undefined) : undefined; },
      log: createLogger('ipc'),
      obs: obsIpc,
    }),
    installMenu: () => {
      rebuildMenu = () => Menu.setApplicationMenu(Menu.buildFromTemplate(buildAppMenuTemplate({
        appName: PRODUCT_NAME,
        platform: process.platform,
        update: nightlyAwareUpdater.getStatus(),
        installUpdate: () => { restartInWindow(); },
        isDev: !app.isPackaged,
        send: sendMenuCommand,
        newWindow: () => { windows.openNew([]); },
        reopenClosedWindow: () => { void windows.reopenClosed(); },
        toggleWindowLock: () => { const f = windows.focused(); if (f !== undefined) windows.setLocked(f, !windows.isLocked(f)); },
        reattach: () => {
          const f = windows.focused();
          const projectId = f === undefined ? undefined : windows.getState(f)?.activeProjectId;
          if (projectId) windows.reattach(projectId);
        },
        checkForUpdates: checkFromMenu,
        openExternal: (url) => { void shell.openExternal(url); },
      })));
      menuInstalled = true;
      rebuildMenu();
    },
  });
  if (!started) { app.quit(); return; }
  await Promise.all([refreshNames(), refreshYantra()]);
  dock.flush();
  const folderOpener = createFolderOpener({
    isFolder: async (p) => (await stat(p).catch(() => null))?.isDirectory() === true,
    create: (p) => host.projectCreate(p),
    open: (projectId) => { void refreshNames(); openProjectFromDock(projectId, false); },
    log: (level, msg) => log(level, msg),
  });
  openFileHandler = (p) => folderOpener.request(p);
  folderOpener.ready();
  for (const p of openFileRequests.splice(0)) folderOpener.request(p);
}

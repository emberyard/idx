import type { ABOUT, CHAT_STOP, PanelMenuCommand, ProjectMenuCommand, WHATS_NEW, BrowserLoadErrorKind, BrowserThrottleId, ChatMenuCommand, EditorChoice, EditorId, ShortcutMenuCommand } from '@idx/protocol/config';
import type { DATA_REMOVAL, DOCK_MENU, UPDATE_RESTART_SHEET } from '@idx/protocol/config-desktop';
import type { TILES } from '@idx/protocol/config-tiles';
import type { NightlyAction, NightlyInfo, PermissionStatus } from '@idx/protocol/config';
import type { OBSERVABILITY } from '@idx/protocol/config';
import type { ErrorRecord } from '@idx/protocol/observability';
import type { RecoveryReport } from '@idx/protocol/config-db-safety';
import type { QuickKeyState } from '@idx/protocol/config-quick-entry';
import type { AnnotateTake } from '@idx/protocol/annotate-page';
export type { AnnotateTake, AnnotatePick } from '@idx/protocol/annotate-page';
/** IDX-516: the box of an Annotate pick in the page's CSS px (viewport-relative), and the viewport's width (to scale the screenshot). */
export interface AnnotateView { x: number; y: number; w: number; h: number; vw: number }
export type { EditorChoice, EditorId };
export type Unsubscribe = () => void;
/** IDX-45 `shell.prepareAttachments` result per path (`sendPath` differs from `path` when an image was re-encoded). */
/** IDX-634: what is on disk at a path a chat mentions (`abs`: the path with `~` expanded). */
/** IDX-917: a markdown note read from disk (text, or too big to read). */
export type MarkdownRead = { kind: 'text'; text: string } | { kind: 'too_large'; size: number };
export interface PathInfo { abs: string; kind: 'file' | 'dir'; size?: number }

export type PreparedAttachment =
  /** IDX-224: an image is a copy under IDX's own folder (`sendPath`), with its real pixel size once known. */
  | { path: string; ok: true; kind: 'image' | 'file' | 'dir'; sendPath: string; size: number; width?: number; height?: number }
  | { path: string; ok: false; reason: 'missing' | 'too-large' | 'unsupported-image' | 'unreadable-image' | 'not-permitted' | 'unreadable' };
export interface Point { x: number; y: number }
/** IDX-108: the folder dialog's purpose and words. `keep` starts in ~/code (else ~). */
export interface PickFolderOptions { purpose?: 'add' | 'keep' | undefined; title?: string | undefined; buttonLabel?: string | undefined }
export interface PanelRect { x: number; y: number; width: number; height: number }
/**
 * IDX-731: `seq` numbers every state main pushes to a window (1, 2, 3 ...); `rev` is the newest renderer change (`WindowPatch.rev`)
 * main had applied when it made the state. A renderer drops a push with an old `seq`, or one whose `rev` is older than a change it
 * already sent (a late echo of an older state), so a Back/Forward switch never flashes the project it just left.
 */
export interface WindowState { id: string; projectIds: string[]; activeProjectId: string | null; layout: unknown; seq?: number | undefined; rev?: number | undefined }
/** IDX-731: `rev` numbers the renderer's own changes; `seenSeq` is the newest `WindowState.seq` it had received when it made this one. */
export interface WindowPatch { projectIds?: string[] | undefined; activeProjectId?: string | null | undefined; layout?: unknown; rev?: number | undefined; seenSeq?: number | undefined }
/** `needsUnlock`: the target window is locked; main asked its user to unlock (IDX-165). */
export type MoveOutcome = { ok: true; windowId: string } | { ok: false; reason: string; needsUnlock?: true; windowId?: string };
/** IDX-7: what can be popped out of a project window (protocol `ViewSpec`). */
export type ViewKind = 'session' | 'terminal' | 'diff' | 'file' | 'browser';
export interface ViewRef { sessionId?: string | undefined; terminalId?: string | undefined; launch?: unknown; path?: string | undefined; tabId?: string | undefined; master?: 'project' | 'app' | undefined }
export interface ViewSpec { kind: ViewKind; projectId: string; ref: ViewRef }
/** A popped-out view as main hands it to the window it docked into. */
export interface DockedView extends ViewSpec { id: string; windowId: string; homeWindowId: string | null }
export type PopOutOutcome = { ok: true; windowId: string; existing: boolean } | { ok: false; reason: string };

export interface HostSummary { id: string; name: string; kind: 'address' | 'ssh'; address: string; port: number }
export interface HostChoice {
  port: number;
  token: string;
  address?: string;
  label: string;
  remote: boolean;
  hostId: string | null;
}
export interface HostsApi {
  list(): Promise<HostSummary[]>;
  current(): Promise<{ hostId: string | null; label: string; remote: boolean }>;
  addAddress(input: { name: string; address: string; port: number; token: string }): Promise<HostSummary>;
  addSsh(input: { name: string; target: string; sshPort?: number; identity?: string; dataDir: string; remotePort: number }): Promise<HostSummary>;
  remove(id: string): Promise<void>;
  use(id: string | null): Promise<HostChoice>;
  preview(port: number): Promise<{ url: string }>;
}

/** Host WebSocket endpoint. `url` already carries the token; never log it or put it in a visible URL. */
export interface HostInfo {
  url: string;
  port: number;
  token: string;
  /** Set when this window should open a socket somewhere other than loopback. */
  address?: string;
  label?: string;
  remote?: boolean;
  hostId?: string | null;
}

/**
 * What the preload fetches synchronously from main once, before exposing the bridge. `host` is null while the
 * host is still booting (IDX-30: the first window opens early); the endpoint then arrives via `onHost`.
 */
export interface BridgeBootstrap {
  host: HostInfo | null; appVersion: string; productName: string;
  /** IDX-549: set while the Recovery screen is up (the host refused a database that needs the person). */
  recovery?: RecoveryReport | null;
  /** Ticket 773: dev flavor only. `at` is the commit time in ms. Absent or null in prod. */
  devCommit?: { short: string; at: number } | null;
  /** Ticket 773: false when the title prefix is off (`IDX_DEV_MARKER=0`). Absent means on for a dev build. */
  devMarker?: boolean;
}

/** IDX-549: what a Recovery screen exit asks main to do. `choose a backup` and `copy details` need no main (renderer only). */
export type RecoveryRun = 'restoreLatest' | 'restoreBackup' | 'startFresh' | 'openAnyway' | 'retry' | 'openFolder' | 'quit';
export type RecoveryResult = { ok: true; /** Where the previous file was kept, when one was moved aside. */ keptAt?: string | null } | { ok: false; message: string };

/** IDX-65: a dev server main found listening for a project (verified by HTTP, never read from printed text). */
export interface DevServer {
  url: string; port: number; pid: number; process: string;
  /** IDX-735: the chat that started it (its process tree led here), when known. */
  chatId?: string;
  /** IDX-735: that chat has ended and the server is still running. */
  leaked?: boolean;
}
/** IDX-735: what Stop on a dev server did. */
export type StopDevServerResult = { ok: true; stopped: number; forced: number } | { ok: false; reason: 'not-listed' | 'own-process' | 'still-running' };
/** Device toolbar mode: a preset id or 'custom'; width/height are the CSS viewport (already swapped when rotated). */
export interface DeviceMode { id: string; width: number; height: number; dpr: number; mobile: boolean; touch: boolean; rotated: boolean }
export type DevToolsMode = 'bottom' | 'detach';
export type ThrottleId = BrowserThrottleId;
export interface ConsoleEntry { level: 'error' | 'warning' | 'info' | 'debug'; message: string; source: string; line: number; at: number }
export interface FindState { text: string; active: number; matches: number }
/** Ticket 524: why a tab shows an explanation instead of a page. `url` is what was asked for (the address bar shows it). */
export interface BrowserLoadError { kind: BrowserLoadErrorKind; url: string; /** Chromium net error code, null when there is none (blocked, blank). */ code: number | null; /** Chromium's name for it (ERR_NAME_NOT_RESOLVED), or ''. */ detail: string }
/**
 * IDX-556: a still of what a tab shows now, to stand in for the native page while HTML (a menu, a dialog) covers it.
 * Each part is a data: URL and where it sits in the window, in CSS px of the window's renderer.
 */
export interface BrowserSnapshotPart { src: string; rect: PanelRect }
export interface BrowserSnapshot { page: BrowserSnapshotPart; devtools: BrowserSnapshotPart | null }
export interface BrowserTab {
  id: string;
  projectId: string;
  /** '' = the start page (nothing loaded). */
  url: string;
  title: string;
  isLoading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  active: boolean;
  /** data: URL of the page's favicon, or null. */
  favicon: string | null;
  zoom: number;
  device: DeviceMode | null;
  throttle: ThrottleId;
  devtools: DevToolsMode | null;
  errors: number;
  warnings: number;
  find: FindState | null;
  /** The view window this tab is popped out into; null = at home in the project's panel. */
  poppedWindowId: string | null;
  /** Ticket 524: a failed, refused or empty load; null = the page is fine. */
  error: BrowserLoadError | null;
  /** IDX-527: when the page last committed a navigation (epoch ms); null = nothing loaded yet. The console's empty line names it. */
  loadedAt: number | null;
}
/** ticket 341: where a browser tab goes in its project's strip: one place left (-1) or right (1), or right before / after another tab of that project. */
export type BrowserTabMove = { by: -1 | 1 } | { before: string } | { after: string };
export interface BrowserTabsEvent { projectId: string; tabs: BrowserTab[]; recent: string[]; /** IDX-1899: pages the file viewer shows (never in a tab strip). */ viewers?: BrowserTab[] }
/** IDX-1899: a file the person has open in the viewer: when it last changed and its size. */
export interface FileStamp { kind: 'file' | 'dir'; mtime: number; size: number }
/** IDX-658: one local HTML report of a project (Browser panel ▸ Reports). `mtime` = the file's change time (0 = gone). */
export interface BrowserReport { path: string; url: string; title: string; mtime: number; gone: boolean }
/** IDX-65 page-level actions on one tab. */
export type BrowserCommand =
  | { type: 'zoom'; dir: 'in' | 'out' | 'reset' }
  | { type: 'find'; text: string; forward: boolean; next: boolean }
  | { type: 'stopFind' }
  | { type: 'hardReload' }
  | { type: 'stop' }
  | { type: 'devtools'; mode: DevToolsMode | null }
  | { type: 'device'; device: DeviceMode | null }
  | { type: 'throttle'; id: ThrottleId }
  | { type: 'clearConsole' }
  | { type: 'openIn'; app: 'default' | 'chrome' };
/** A browser shortcut pressed while the page had focus that the panel's UI handles (find bar, address field, device toolbar). */
/** IDX-53: `close` = ⌘W in the page (the tab closes; in a pop-out window, that window). */
export interface BrowserUiRequest { projectId: string; tabId: string; action: 'find' | 'address' | 'device' | 'close' | 'allTabs' | 'maximize' | 'annotate' }


export type ProjectSlot = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
/** Native menu → renderer commands: one per `SHORTCUTS` row with a `command` (config.ts), plus the project slots. */
export type TileMenuCommand = (typeof TILES.commands)[keyof typeof TILES.commands];
export type MenuCommand = ShortcutMenuCommand | ChatMenuCommand | `select-project-${ProjectSlot}` | `select-session-${ProjectSlot}` | (typeof ABOUT)['menuCommand'] | (typeof WHATS_NEW)['menuCommand'] | (typeof DATA_REMOVAL)['menuCommand'] | (typeof OBSERVABILITY)['menuCommand'] | (typeof OBSERVABILITY)['diagnosticsCommand'] | (typeof DOCK_MENU)['yantraCommand'] | (typeof UPDATE_RESTART_SHEET)['menuCommand'] | (typeof CHAT_STOP)['closing']['menuCommand'] | ProjectMenuCommand | PanelMenuCommand | TileMenuCommand;

/** IDX-67: what main knows for Settings ▸ Diagnostics (the host's own half comes over RPC `diagnostics.info`). */
export interface MainDiagnostics {
  app: { name: string; version: string; flavor: string; packaged: boolean };
  runtime: { electron: string; chrome: string; node: string; v8: string };
  os: { platform: string; release: string; arch: string };
  dataDir: string;
  main: { pid: number; uptimeMs: number; rssBytes: number };
  host: { pid: number | null; restarts: number; lastDown: { ts: number; reason: string } | null };
  startupMs: number | null;
  disk: { totalBytes: number; parts: Array<{ label: string; bytes: number }>; measuring?: boolean };
  crashDumps: number;
  logs: Array<{ name: string; bytes: number }>;
  errors: ErrorRecord[];
  /** Error occurrences in the same calendar week the metrics use. */
  errorsThisWeek: number;
}
export interface ObsNotice { id: string; component: string; where: string; message: string }
export interface BundlePreview { fileName: string; files: Array<{ name: string; bytes: number; preview: string }>; totalBytes: number }
export type SaveTextResult = { ok: true; path: string } | { ok: false; canceled: true } | { ok: false; canceled?: false; message: string };
export type BundleSaveResult = { ok: true; path: string } | { ok: false; message: string };
/** IDX-67 renderer error report. */
export interface ObsReport { component: string; kind: 'boundary' | 'onerror' | 'unhandledRejection'; message: string; stack?: string | undefined }
/** What main serves for `window.idx.obs` (also the IPC handler contract). */
export interface ObsIpc {
  diagnostics(): MainDiagnostics | Promise<MainDiagnostics>;
  clearErrors(): void;
  startupMs(): number | null;
  bundlePreview(note: string): Promise<BundlePreview>;
  bundleSave(note: string): Promise<BundleSaveResult>;
  revealLogs(): void;
  /** IDX-1419: one log file for the in-app log view (redacted; only names from the logs folder). */
  readLog(name: string): LogRead | Promise<LogRead>;
}

/** IDX-1419: a log file as main read it. `found` false: not a log in the logs folder (nothing was read). */
export interface LogRead {
  name: string; text: string; bytes: number; found: boolean;
  /** Only the newest `OBSERVABILITY.viewer.tailBytes` were read. */
  cut: boolean;
  /** Every log in the folder now (so the picker needs no other call, and a new or rotated file shows on Refresh). */
  files: string[];
}

/** IDX-51: what "Remove all IDX data…" deletes, exactly (main computes it; the renderer only shows it). */
export interface DataPlan {
  productName: string;
  paths: { path: string; label: string; exists: boolean }[];
  keychain: { service: string; account: string };
}

export type UpdateStatus =
  | { phase: 'idle' }
  | { phase: 'disabled'; reason: 'dev' }
  | { phase: 'checking' }
  /** IDX-41/226: the last check found nothing newer: the running version and when the check ended (epoch ms). */
  | { phase: 'current'; version: string; checkedAt: number }
  /** `replaces`: a downloaded older version that was dropped because this newer one appeared (IDX-226). */
  | { phase: 'available'; version: string; replaces?: string; notes?: string[] }
  | { phase: 'downloading'; version: string; percent: number; replaces?: string; notes?: string[] }
  /**
   * `skipped`: the user chose "Skip this version" (nothing nags, Restart stays in About / the menu); `checking`: a
   * check the user asked for is running; `error`: that check failed (the downloaded update is still ready).
   */
  /** `notes`: the update's one or two headline changes (from its release notes), shown before restarting. */
  /** `applyError` (IDX-1363, Nightly): Restart was clicked but the update did not install; plain-words reason, offer "Try again". */
  | { phase: 'ready'; version: string; skipped?: boolean; checking?: boolean; checkedAt?: number; error?: string; failedAt?: number; notes?: string[]; applyError?: string; /** ticket 1863: the new files are already in place; this run is the older build. */ restartOnly?: boolean; /** IDX-1838: this restart leaves the working chats running, so nothing is asked about them. */ keepsChats?: boolean; /** IDX-1958: "When they finish" was chosen; main restarts by itself. */ waiting?: boolean; /** IDX-1958: what it still waits for, in words. */ why?: string }
  | { phase: 'installing'; version: string }
  /** `version`: the update whose download failed (Retry checks again). */
  | { phase: 'error'; message: string; version?: string; failedAt?: number };

/** IDX-708 rollback kit: the release before this one, from the updater's feed. */
export interface RollbackRelease { version: string; tag: string; date: string | null; downloadBase: string; zipUrl: string | null; dmgUrl: string | null }
/** Whether going back needs idx.db restored first: `required` names the backup put back; `no-backup` / `unknown` block the install. */
export type RollbackRestore =
  | { kind: 'none' }
  | { kind: 'required'; backup: { name: string; createdAt: number; schema: number } }
  | { kind: 'no-backup' }
  | { kind: 'unknown' };
export type RollbackInfo =
  | { state: 'unavailable'; reason: 'dev' | 'none' | 'feed'; message: string }
  /** `viaUpdater` false: the built-in updater is not used here (dev build, or no zip in the feed): DMG + guided restore instead. */
  | { state: 'ready'; current: string; target: RollbackRelease; currentSchema: number | null; targetSchema: number | null; restore: RollbackRestore; viaUpdater: boolean };
export type RollbackProgress =
  | { phase: 'idle' }
  | { phase: 'downloading'; version: string; percent: number }
  | { phase: 'installing'; version: string }
  | { phase: 'failed'; version: string; message: string };
export type RollbackResult = { ok: true } | { ok: false; cancelled?: true; fallback?: true; message: string };

/** IDX-209: one row of Settings ▸ Mac permissions. `detail` is a short plain-words note (why Unknown, what to do). */
export interface PermissionState { id: string; status: PermissionStatus; detail?: string | undefined }

/** Exposed by the preload as `window.idx`. Every window gets the same API. */
/** ticket 1908: the panel is on screen; `zoom` is the page zoom it shares with the app's windows. */
export interface QuickShow { zoom: number }
/** What the panel opens in the main window. */
export type QuickTarget = { to: 'chat'; projectId: string; sessionId: string } | { to: 'settings' };

export interface IdxBridge {
  /** False when the window opened before the host was ready: connect on the first `onHost` instead. */
  readonly hostReady: boolean;
  /** Host WebSocket URL (includes the auth token) at window creation ('' until ready). Subscribe to onHost for restarts. */
  readonly hostUrl: string;
  readonly hostPort: number;
  /** Bearer token the host requires (`?token=`). Never log it. */
  readonly hostToken: string;
  /** app.getVersion() */
  readonly appVersion: string;
  /** IDX-52: the running identity's name ("IDX", or "IDX Dev" for dev builds); window titles and copy use it. */
  readonly productName: string;
  /** Ticket 773: commit badge for a dev build. Null in prod. */
  readonly devCommit: { short: string; at: number } | null;
  /** Ticket 773: prefix window titles. False in the live harness. */
  readonly devMarker: boolean;
  /** Stable id of this window (matches protocol Window.id). */
  readonly windowId: string;
  /** IDX-7: 'view' = a popped-out window showing one view (slim chrome); else a project window. */
  readonly windowKind: 'project' | 'view';
  readonly platform: string;
  /** Fires when the host restarted on a new port/token; reconnect with the new info. */
  onHost(cb: (host: HostInfo) => void): Unsubscribe;
  /** A host on another machine. Absent in builds that only talk to this Mac. */
  readonly hosts?: HostsApi;
  /** IDX-211: Display size. Sets this window's page zoom (clamped by main); resolves to the factor applied. */
  readonly display: {
    setZoom(factor: number): Promise<number>;
    /** IDX-1181: tell main the theme choice (System, Light, Dark) so the next window opens in the right colour. */
    setTheme?(pref: 'system' | 'light' | 'dark'): Promise<void>;
    /** Ticket 519: the screen this window is on. `id` keeps two screens of the same size apart. */
    current(): Promise<{ id: string; width: number; height: number }>;
    onChanged(cb: (d: { id: string; width: number; height: number }) => void): Unsubscribe;
  };
  readonly window: {
    getState(): Promise<WindowState | null>;
    /** The only way the renderer persists projectIds / activeProjectId / layout. */
    update(patch: WindowPatch): Promise<void>;
    /** "Move to window" (menu or programmatic). Use 'new' to tear off into a new window. */
    moveProject(projectId: string, to: string | 'new', opts?: { unlock?: boolean }): Promise<MoveOutcome>;
    /** Ticket 519: open or focus this project's window on the other screen. The chat stays with the project. */
    moveToDisplay(projectId: string): Promise<MoveOutcome>;
    /** IDX-165: lock this window to its one project (opt-in), or unlock it. */
    setLocked(locked: boolean): Promise<{ ok: boolean; reason?: string }>;
    /** IDX-165: project windows, newest state, with their lock (the "Move to Window" lists). */
    list(): Promise<Array<{ id: string; projectIds: string[]; locked: boolean; detached?: boolean }>>;
    /** Ticket 719: move a detached window's project back into the main window. */
    reattach(projectId: string): Promise<MoveOutcome>;
    /** IDX-165: a move or Bring Here targeted this locked window: ask to unlock. */
    onUnlockPrompt(cb: (p: { projectId: string }) => void): Unsubscribe;
    openNew(projectIds?: string[]): Promise<string>;
    /** Brings forward the other window that holds this project (true), or false when none does. Never moves it. */
    focusProject(projectId: string): Promise<boolean>;
    /**
     * IDX-76 the one open rule: focus the window that has the project; else open it here when this is a main window
     * (`here: true`, the renderer adds the tab); else a new window for it. `newWindow` forces a new window.
     */
    /** IDX-104: `newChat` = the window that ends up holding the project (not this one) starts a new chat there. */
    openPlace(projectId: string, opts?: { mode?: 'default' | 'newWindow' | 'bringHere'; newWindow?: boolean; sessionId?: string; newChat?: boolean }): Promise<{ here: boolean; windowId: string }>;
    /** Polish A: reopens the last window the user closed this run (true), or false when there is none. */
    reopenClosed(): Promise<boolean>;
    /**
     * IDX-53: closes this window through main, exactly like its close button. A renderer `window.close()` skips the
     * window's `close` event, so a pop-out never docked back and a project window left no ⌘⇧T record.
     */
    closeSelf(): Promise<void>;
    /** Pops the native project-tab context menu ("Move to Window ›"). */
    showProjectMenu(projectId: string): Promise<void>;
    onState(cb: (state: WindowState) => void): Unsubscribe;
    /** IDX-1259: are the native window buttons on screen (a Mac window outside native full screen)? */
    buttons(): Promise<boolean>;
    onButtons(cb: (shown: boolean) => void): Unsubscribe;
  };
  /** IDX-7: pop a view out into its own window, dock it back, find it. One window per view, always. */
  readonly views: {
    popOut(spec: ViewSpec): Promise<PopOutOutcome>;
    dock(viewId: string): Promise<void>;
    /** Dock back everything this (view) window shows, then close it. */
    dockThisWindow(): Promise<void>;
    /** Brings forward the window that shows this view; false when none does. */
    focus(viewId: string): Promise<boolean>;
    /** A view docked into this window: bring its session / tab forward. Held until the app subscribes. */
    onDocked(cb: (view: DockedView) => void): Unsubscribe;
  };
  /** Project tab drag-out / drop-in. Main uses the OS cursor position, not DOM coordinates. */
  readonly drag: {
    start(projectId: string): void;
    drop(index: number): void;
    end(): void;
    onActive(cb: (active: { projectId: string } | null) => void): Unsubscribe;
  };
  /** Per-project browser. setPanel(rect) attaches/resizes; setPanel(null) detaches. */
  readonly browser: {
    open(projectId: string, url?: string): Promise<string>;
    /** IDX-1899: the page of one local file, for the file viewer; its id (placed with `setTabPanel`). Optional: an older main has none. */
    openViewer?(projectId: string, url: string): Promise<string>;
    close(tabId: string): Promise<void>;
    activate(tabId: string): Promise<void>;
    /** ticket 341: move a tab within its project's strip (one place, or next to another tab of the same project). */
    move(tabId: string, to: BrowserTabMove): Promise<void>;
    list(projectId: string): Promise<BrowserTabsEvent>;
    navigate(tabId: string, input: string): Promise<void>;
    /** IDX-527: Settings ▸ Browser: the search address and the new-tab page (null = the default; '' start = IDX's own start page). */
    setPrefs(search: string | null, start: string | null): Promise<void>;
    back(tabId: string): Promise<void>;
    forward(tabId: string): Promise<void>;
    reload(tabId: string): Promise<void>;
    setPanel(projectId: string, rect: PanelRect | null): Promise<void>;
    /** Saves a PNG of the tab under `<data dir>/screenshots/` (previewable, attachable); null when it failed. */
    capture(tabId: string): Promise<string | null>;
    onTabs(cb: (e: BrowserTabsEvent) => void): Unsubscribe;
    /** IDX-65: a popped-out view window places its one tab (null detaches). */
    setTabPanel(tabId: string, rect: PanelRect | null): Promise<void>;
    command(tabId: string, cmd: BrowserCommand): Promise<void>;
    /** The tab's console messages, oldest first. */
    console(tabId: string): Promise<ConsoleEntry[]>;
    /** IDX-559: the text selected in the tab's page ('' = none). */
    selection(tabId: string): Promise<string>;
    /** IDX-516: Annotate. start / take (the pick, and whether the page script is still there) / resume / stop. */
    annotate(tabId: string, op: 'start' | 'take' | 'resume' | 'stop'): Promise<AnnotateTake>;
    /** IDX-516: the cropped screenshot of a pick saved under the screenshots folder (null = failed). */
    annotateShot(tabId: string, view: AnnotateView): Promise<string | null>;
    /** Full-page PNG under `<data dir>/screenshots/`; null when it failed. */
    captureFull(tabId: string): Promise<string | null>;
    /** IDX-556: a still of the tab as shown now (null = not on screen or the capture failed). */
    snapshot(tabId: string): Promise<BrowserSnapshot | null>;
    devServers(projectId: string): Promise<DevServer[]>;
    /** IDX-735: stops one listed dev server (that exact process tree, by pid). */
    stopDevServer(projectId: string, pid: number): Promise<StopDevServerResult>;
    /** IDX-638: empties the project's Recent list. */
    clearRecent(projectId: string): Promise<void>;
    onDevServers(cb: (e: { projectId: string; servers: DevServer[] }) => void): Unsubscribe;
    /** IDX-658: the project's Reports list, its live changes, and "Remove from list" (the file stays). */
    reports(projectId: string): Promise<BrowserReport[]>;
    onReports(cb: (e: { projectId: string; reports: BrowserReport[] }) => void): Unsubscribe;
    removeReport(projectId: string, path: string): Promise<void>;
    onUi(cb: (e: BrowserUiRequest) => void): Unsubscribe;
  };
  /** IDX-314: "notify me when it resets": main shows a local notification at `at` (while IDX is open); false when refused (past, too far, too many). */
  /** IDX-636: this window's Needs you list (chat ids) for the Dock badge; main counts the union over its windows. */
  readonly attention?: { report(sessionIds: string[]): Promise<void> };
  /** ticket 1908 Quick entry. `onShow` / `hide` / `open` / `passClicks` / `notStarted` are for its own page; every window may summon it and read its key. */
  readonly quickEntry?: {
    summon(): Promise<void>;
    keyState(): Promise<QuickKeyState>;
    onKeyState(cb: (s: QuickKeyState) => void): Unsubscribe;
    onShow(cb: (s: QuickShow) => void): Unsubscribe;
    onHidden(cb: () => void): Unsubscribe;
    hide(): Promise<void>;
    open(t: QuickTarget): Promise<void>;
    passClicks(on: boolean): Promise<void>;
    notStarted(): Promise<void>;
  };
  readonly reminders?: {
    set(r: { key: string; at: number; title: string; body: string; projectId?: string; sessionId?: string }): Promise<boolean>;
    cancel(key: string): Promise<void>;
  };
  readonly shell: {
    openExternal(url: string): Promise<boolean>;
    /** Native folder picker on this window; null when cancelled. IDX-108: `purpose: 'keep'` starts in ~/code, else ~. */
    pickFolder(opts?: PickFolderOptions): Promise<string | null>;
    /** ticket 304: native "Save as…" for text (a terminal's output): Desktop first. */
    saveTextFile(suggestedName: string, text: string): Promise<SaveTextResult>;
    /** Absolute path of the newest screenshot (png/jpg/jpeg/webp, last 24h) in the macOS screenshot folder; null if none. */
    pasteLastScreenshot(): Promise<string | null>;
    /** Writes the clipboard image as `<data dir>/screenshots/<uuid>.png`; null when the clipboard has no image. */
    saveClipboardImage(): Promise<string | null>;
    /** IDX-45: checks paths before attaching; images Claude would refuse come back as a re-encoded copy (`sendPath`). */
    prepareAttachments(paths: string[]): Promise<PreparedAttachment[]>;
    /** Absolute path of a dropped/picked `File` (Electron `webUtils.getPathForFile`); '' when it has none. */
    pathForFile(file: File): string;
    /** Reveal a file/folder in Finder. */
    revealInFinder(absPath: string): Promise<void>;
    /** IDX-1764: copy one file to the system clipboard (`image`: as a picture; `file`: as a file reference). Optional: an older main has none. */
    copyFileToClipboard?(absPath: string, as: 'image' | 'file'): Promise<{ ok: true } | { ok: false; reason: 'missing' | 'not-a-file' | 'unreadable-image' }>;
    /** Open in one of EDITORS (CLI if on PATH, else `open -a`) or the OS default; false if nothing worked. */
    openInEditor(absPath: string, editor: EditorChoice): Promise<boolean>;
    /** IDX-634: per path (absolute or `~/…`): a readable file or folder, or null. Optional: an older main has none. */
    pathInfo?(paths: string[]): Promise<(PathInfo | null)[]>;
    /** IDX-917: the text of a markdown note outside every project. Optional: an older main has none. */
    /** IDX-1899: the file the person has open: its change time and size, null when it is gone. The viewer may then show it from outside a project folder. Optional: an older main has none. */
    viewFile?(absPath: string): Promise<FileStamp | null>;
    readMarkdown?(absPath: string): Promise<MarkdownRead | null>;
    /** ticket 1247 r2: a PDF's first page as a data URL, or null. Optional: an older main has none. */
    fileThumbnail?(absPath: string): Promise<string | null>;
    /** Installed editors (EDITORS order), detected once per launch. */
    listEditors(): Promise<EditorId[]>;
    /** Opens Electron's Chromium + Node.js notices (ABOUT.runtimeLicencesFile) in the default app; false when this build has none. */
    openRuntimeLicences(): Promise<boolean>;
    /**
     * `idx-file://local/<path>` URL for <img>/<video>/<embed> previews (sync, no IPC). Main serves it read-only,
     * only inside a registered project root or the screenshot folder (403 otherwise), with Range support.
     */
    previewUrl(absPath: string): string;
  };
  /** ticket 2023: restart a background service that does not answer. False = it answered and was left alone. */
  restartSilentHost?(): Promise<boolean>;
  readonly secrets: {
    /** Settings ▸ Reset saved keys…: main wipes every saved key on the host and deletes the wrapped key file. */
    reset(): Promise<{ ok: true } | { ok: false; message: string }>;
  };
  /**
   * IDX-209 Mac permissions. `list` only reads (never a macOS question). `grant` is the one call that may make macOS ask;
   * call it only from a button the user pressed. `openPane` opens the fixed System Settings page of that row.
   */
  readonly permissions: {
    list(): Promise<PermissionState[]>;
    grant(id: string): Promise<PermissionState>;
    openPane(id: string): Promise<boolean>;
  };
  /** IDX-51 Settings ▸ Data & privacy. Takes no paths from the renderer: main decides what is removed. */
  readonly data: {
    /** IDX-549: Settings > Restore…: asks to apply a backup at the next start and restarts the app (asks first when chats are working). */
    restoreBackup(name: string): Promise<{ ok: true } | { ok: false; cancelled?: true; message: string }>;
    plan(): Promise<DataPlan>;
    /** Quits IDX, then a detached cleanup deletes `plan()` and the Keychain item. The app bundle stays. */
    removeAllAndQuit(): Promise<{ ok: true } | { ok: false; message: string }>;
  };
  /** IDX-549: the Recovery screen. `current` is the report at load; `onChange` follows it (null = over). */
  readonly recovery: {
    readonly current: RecoveryReport | null;
    onChange(cb: (report: RecoveryReport | null) => void): Unsubscribe;
    run(action: RecoveryRun, name?: string): Promise<RecoveryResult>;
  };
  /** IDX-1113: the Nightly channel. Optional: only the Nightly app answers (others reject). */
  readonly nightly?: {
    info(): Promise<NightlyInfo>;
    run(action: NightlyAction): Promise<{ ok: true } | { ok: false; cancelled?: true; message: string }>;
  };
  /** IDX-708: Settings ▸ About ▸ Install previous version. */
  readonly rollback: {
    info(): Promise<RollbackInfo>;
    /** Download through the updater, restore the backup if needed, restart into it. `fallback`: use the DMG instead. */
    install(version: string): Promise<RollbackResult>;
    /** The fallback: the DMG opens in the browser (download only). */
    openDmg(version: string): Promise<RollbackResult>;
    /** The fallback's second step: stop, put the backup back if needed, quit (the person then installs the DMG). */
    restoreAndQuit(version: string): Promise<RollbackResult>;
    onProgress(cb: (p: RollbackProgress) => void): Unsubscribe;
  };
  readonly update: {
    check(): Promise<void>;
    /** IDX-1558: `confirmed` = the window already asked the person (its own sheet), so main shows no native question. */
    install(opts?: { confirmed: true }): Promise<void>;
    /** IDX-1958: "When they finish" (true) or its Cancel (false). Held in main, shown as `waiting` on the status. */
    arm(on: boolean): Promise<void>;
    /** IDX-226: "Skip this version": the ready update stops asking until an even newer one appears. */
    skip(): Promise<void>;
    getStatus(): Promise<UpdateStatus>;
    onStatus(cb: (s: UpdateStatus) => void): Unsubscribe;
  };
  /** IDX-67: local diagnostics, error reports and the Report bundle. Nothing leaves the Mac. */
  readonly obs: {
    diagnostics(): Promise<MainDiagnostics>;
    clearErrors(): Promise<void>;
    /** Process start → this call, for the first window that asks; null for every later window. */
    startupMs(): Promise<number | null>;
    bundlePreview(note: string): Promise<BundlePreview>;
    bundleSave(note: string): Promise<BundleSaveResult>;
    revealLogs(): Promise<void>;
    readLog(name: string): Promise<LogRead>;
    report(r: ObsReport): void;
    onNotice(cb: (n: ObsNotice) => void): Unsubscribe;
  };
  onMenuCommand(cb: (command: MenuCommand) => void): Unsubscribe;
  onFocusSession(cb: (target: { projectId: string; sessionId: string }) => void): Unsubscribe;
  /** IDX-699: whether main is keeping the Mac awake (latest value delivered to a new subscriber). */
  onKeepAwake(cb: (note: { holding: boolean; chats: number; jobs: number }) => void): Unsubscribe;
  /** IDX-104: another window asked for a new chat in this window's project (held until the app subscribes). */
  onNewChatIn(cb: (target: { projectId: string }) => void): Unsubscribe;
  /** The agent opened or drove a page in this project (held until the app subscribes). */
  onBrowserShow(cb: (target: { projectId: string }) => void): Unsubscribe;
}

declare global {
  interface Window { idx: IdxBridge }
}

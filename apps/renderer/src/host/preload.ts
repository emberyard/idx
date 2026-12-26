/**
 * The single adapter between the renderer and the Electron preload bridge (`window.idx`).
 * Components only ever see `IdxPreload` (via `preload()`); the bridge's real shape lives here.
 */

// ---------- Bridge (subsystem C) ----------
import type {
  BundlePreview, BundleSaveResult, LogRead, SaveTextResult, MainDiagnostics, ObsNotice, ObsReport,
  AnnotatePick, AnnotateTake, AnnotateView, BrowserCommand, BrowserReport, BrowserSnapshot, FileStamp, MarkdownRead, PathInfo, BrowserTab as BridgeTab, BrowserTabMove, BrowserTabsEvent, BrowserUiRequest, ConsoleEntry, DataPlan, DevServer, StopDevServerResult, DeviceMode, DockedView, PopOutOutcome, ViewSpec, IdxBridge, MenuCommand, PermissionState, PreparedAttachment, UpdateStatus as BridgeUpdate, WindowState,
} from '@idx/desktop/bridge';
import type { RecoveryReport } from '@idx/protocol/config-db-safety';
import type { RecoveryResult, RecoveryRun, RollbackInfo, RollbackProgress, RollbackResult } from '@idx/desktop/bridge';
export type { RollbackInfo, RollbackProgress, RollbackResult };
import { PRODUCT_NAME, type EditorChoice, type EditorId, type NightlyAction, type NightlyInfo } from '#config';
import { layoutFromWire, layoutToWire } from './client';
import type { PanelLayout, RendererLayout } from './rpc';

export type { PermissionState, PathInfo, MarkdownRead };
export type { AnnotatePick, AnnotateTake, FileStamp, StopDevServerResult, BrowserCommand, BrowserReport, BrowserSnapshot, BrowserUiRequest, ConsoleEntry, DevServer, DeviceMode, DockedView, IdxBridge, MenuCommand, PopOutOutcome, ViewSpec, BundlePreview, BundleSaveResult, LogRead, SaveTextResult, MainDiagnostics, ObsNotice, ObsReport };

// ---------- Renderer-facing contract ----------
export interface Bounds { x: number; y: number; width: number; height: number }
export type MoveTarget =
  | { kind: 'new-window'; screenX: number; screenY: number }
  | { kind: 'window'; windowId: string; index: number; unlock?: boolean };
/** ticket 65: the full tab main reports (favicon, zoom, device, console counts, find, popped-out window). */
export type BrowserTab = Omit<BridgeTab, 'projectId'>;
export interface BrowserState { tabs: BrowserTab[]; canGoBack: boolean; canGoForward: boolean; loading: boolean; recent: string[]; /** ticket 1899: pages the file viewer shows. */ viewers?: BrowserTab[] }
export type UpdateStatus =
  | { state: 'idle' | 'checking' | 'disabled' }
  /** Up to date: the running version and when the check ended (epoch ms). */
  | { state: 'none'; version?: string; checkedAt?: number }
  /** `replaces`: an older downloaded version that this newer one displaces. */
  | { state: 'available'; version: string; replaces?: string; notes?: string[] }
  | { state: 'downloading'; version: string; percent?: number; replaces?: string; notes?: string[] }
  /** `skipped`: the user chose "Skip this version"; `checking`: a user check is running; `error`: it failed (this update is still ready). */
  /** `notes`: the update's one or two headline changes, shown before restarting. */
  /** `applyError`: Restart was clicked but the update did not install (Nightly); the reason in plain words. */
  | { state: 'ready'; version: string; skipped?: boolean; checking?: boolean; checkedAt?: number; error?: string; failedAt?: number; notes?: string[]; applyError?: string; restartOnly?: boolean; /** ticket 1838: working chats keep running through this restart. */ keepsChats?: boolean; /** ticket 1958: "When they finish" was chosen. */ waiting?: boolean; /** ticket 1958: the app is being replaced now. */ installing?: boolean; /** ticket 1958: what "When they finish" still waits for. */ why?: string }
  | { state: 'error'; message: string; version?: string; failedAt?: number };

/** ticket 731: `seq` / `rev` come from main on a pushed state; `rev` / `seenSeq` go to main on a change (see store/adoptEcho.ts). */
export interface WindowSnapshot { projectIds: string[]; activeProjectId: string | null; layout: RendererLayout; seq?: number | undefined; rev?: number | undefined; seenSeq?: number | undefined }

const snapshotFromBridge = (w: WindowState): WindowSnapshot => ({
  projectIds: [...w.projectIds],
  activeProjectId: w.activeProjectId,
  layout: layoutFromWire((w.layout ?? {}) as PanelLayout),
  ...(w.seq !== undefined ? { seq: w.seq } : {}),
  ...(w.rev !== undefined ? { rev: w.rev } : {}),
});

export interface IdxPreload {
  windowId: string;
  /** ticket 7: 'view' = this window shows one popped-out view (slim chrome); else a project window. */
  windowKind: 'project' | 'view';
  /** `process.platform` from the preload. Shortcuts treat Command as the modifier only on `darwin`. */
  platform?: string;
  /** ticket 1908 Quick entry (absent in the browser and in older mains). */
  quickEntry?: IdxBridge['quickEntry'];
  /** ticket 7: pop out / dock back. Main owns the windows; the host owns the views (one window per view). */
  views: {
    popOut(spec: ViewSpec): Promise<PopOutOutcome>;
    dock(viewId: string): Promise<void>;
    dockThisWindow(): Promise<void>;
    focus(viewId: string): Promise<boolean>;
    onDocked(cb: (view: DockedView) => void): () => void;
  };
  /** False when this window opened before the host was ready: wait for `onHost`. */
  hostReady: boolean;
  hostPort: number;
  hostToken: string | null;
  appVersion: string;
  /** The running app's name: PRODUCT_NAME, or PRODUCT_NAME + " Dev" for dev builds. */
  productName: string;
  /** Ticket 773: set on a dev-flavor build. `at` is the commit time in ms. */
  devCommit?: { short: string; at: number } | null;
  /** Ticket 773: false when window titles stay unprefixed. Absent means on. */
  devMarker?: boolean;
  moveProject(projectId: string, target: MoveTarget): Promise<void>;
  /** Ticket 519: open or focus this project's window on the other screen. */
  moveToOtherDisplay(projectId: string): Promise<{ ok: boolean; reason?: string; windowId?: string }>;
  /** Ticket 719: move a detached window's project back into the main window. */
  reattach(projectId: string): Promise<void>;
  /** ticket 165: lock this window to its one project (opt-in) or unlock it. */
  setWindowLocked(locked: boolean): Promise<boolean>;
  /** ticket 211: page zoom of this window (Display size); resolves to the factor main applied (1 when the bridge has none). */
  setDisplayZoom(factor: number): Promise<number>;
  /** ticket 1181: the theme choice, for the window colour main paints before the page loads. */
  setThemePreference(pref: 'system' | 'light' | 'dark'): Promise<void>;
  /** ticket 165: project windows with their lock ("Move to Window" lists). */
  listWindows(): Promise<Array<{ id: string; projectIds: string[]; locked: boolean; detached?: boolean }>>;
  /** ticket 165: a move or Bring Here targeted this locked window. */
  onUnlockPrompt(cb: (p: { projectId: string }) => void): () => void;
  /** Are the native window buttons on screen (a Mac window outside native full screen)? `current` once, `onChange` after. No bridge: false. */
  windowButtons: { current(): Promise<boolean>; onChange(cb: (shown: boolean) => void): () => void };
  /** D1: focus the other window that holds this project; false when no other window does (nothing moves). */
  focusProjectElsewhere(projectId: string): Promise<boolean>;
  /**
   * ticket 76 the one open rule (main decides): focus the window holding the project; else `here` (this is a main window,
   * open it as a tab); else a new project window. `newWindow` forces a new window for a project open nowhere.
   */
  openPlace(projectId: string, opts?: { mode?: 'default' | 'newWindow' | 'bringHere'; newWindow?: boolean; sessionId?: string; newChat?: boolean }): Promise<{ here: boolean }>;
  /** Opens an empty new window (File › New Window ⌘⇧N). */
  newWindow(): Promise<void>;
  /** Polish A: reopens the last window the user closed this run; false when there is none. */
  reopenClosedWindow(): Promise<boolean>;
  /**
   * ticket 89: closes this window as a user close would (main remembers it as closed, so a relaunch never restores it).
   * Used when the one project a project window exists for is archived.
   */
  closeThisWindow(): void;
  openExternal(url: string): Promise<void>;
  /** ticket 314: a local notification at a time (a limit's reset); false when main refused or there is no bridge. */
  setReminder(r: { key: string; at: number; title: string; body: string; projectId?: string; sessionId?: string }): Promise<boolean>;
  cancelReminder(key: string): Promise<void>;
  /** ticket 636: this window's Needs you list (chat ids, `needsYouList`) for the Dock badge; a no-op without the bridge. */
  reportNeedsYou(sessionIds: string[]): void;
  revealInFinder(absPath: string): Promise<void>;
  /** ticket 1764: one stored file on the system clipboard (a picture as an image, a file as a file reference); `ok: false` says why. */
  copyFileToClipboard(absPath: string, as: 'image' | 'file'): Promise<{ ok: true } | { ok: false; reason: 'missing' | 'not-a-file' | 'unreadable-image' | 'unsupported' }>;
  /** True when an editor (or the system default app) opened the file. */
  openInEditor(absPath: string, editor: EditorChoice): Promise<boolean>;
  /** ticket 634: per path (absolute or `~/…`), a readable file or folder or null; null overall when this main cannot check (older build, tests). */
  pathInfo(paths: string[]): Promise<(PathInfo | null)[] | null>;
  /** ticket 917: the text of a markdown note outside every project; null when it cannot be read or this main has no reader (older build, tests). */
  readMarkdown(absPath: string): Promise<MarkdownRead | null>;
  /** ticket 1899: change time and size of the file on screen; null = gone, undefined = this main cannot say. */
  viewFile(absPath: string): Promise<FileStamp | null | undefined>;
  /** ticket 1247 r2: a PDF's first page as a data URL (made by the system in the main process), or null. */
  fileThumbnail(absPath: string): Promise<string | null>;
  /** Installed editors (config EDITORS order). */
  listEditors(): Promise<EditorId[]>;
  /** Electron's Chromium + Node.js notices in the default app; false when this build has none. */
  openRuntimeLicences(): Promise<boolean>;
  /** ticket 549: the Recovery screen (the host refused a database that needs the person). `current` at load; `onChange` follows (null = over). */
  recovery: { current: RecoveryReport | null; onChange(cb: (r: RecoveryReport | null) => void): () => void; run(action: RecoveryRun, name?: string): Promise<RecoveryResult> };
  /** ticket 2023: restart a background service that does not answer. False = it answered, or this build or window cannot. */
  restartSilentHost?(): Promise<boolean>;
  /** ticket 549: Settings ▸ Data ▸ Restore…: main asks first when chats are working, then restarts the app onto the backup. */
  restoreBackup(name: string): Promise<{ ok: true } | { ok: false; cancelled?: true; message: string }>;
  /** Settings ▸ Reset saved keys… (through main, which alone may reset the host's secret store). */
  resetSavedKeys(): Promise<{ ok: true } | { ok: false; message: string }>;
  /** ticket 209 Settings ▸ Mac permissions. `list` only reads; `grant` may make macOS ask (call it from a button only). */
  permissions: { list(): Promise<PermissionState[]>; grant(id: string): Promise<PermissionState>; openPane(id: string): Promise<boolean> };
  /** Settings ▸ Data & privacy: exactly what "Remove all data" deletes (main decides; no paths go back). */
  dataPlan(): Promise<DataPlan>;
  /** Quits the app, then main's detached cleanup removes `dataPlan()` and the Keychain item. */
  removeAllData(): Promise<{ ok: true } | { ok: false; message: string }>;
  /** ticket 108: `purpose: 'keep'` starts in ~/code (else ~); `title` / `buttonLabel` are the dialog's words. */
  pickFolder(opts?: { purpose?: 'add' | 'keep'; title?: string; buttonLabel?: string }): Promise<string | null>;
  /** ticket 304: native "Save as…" for text; Desktop first. */
  saveTextFile(suggestedName: string, text: string): Promise<SaveTextResult>;
  pasteLastScreenshot(): Promise<string | null>;
  /** Main writes the system clipboard image to `<data>/screenshots/<uuid>.png`; null when there is none. */
  saveClipboardImage(): Promise<string | null>;
  /** checks paths before attaching; images Claude would refuse come back re-encoded (`sendPath`). */
  prepareAttachments(paths: readonly string[]): Promise<PreparedAttachment[]>;
  /** On-disk path of a dropped/picked file; '' when it has none (e.g. dragged out of a web page). */
  pathForFile(file: File): string;
  /** Cross-window project drag (main tracks the OS cursor). */
  drag: { start(projectId: string): void; drop(index: number): void; end(): void };
  /**
   * This window's state (strip, active project, layout). Main owns window records and persists
   * them to the host (`window.saveLayout`); it also resolves a project that is open elsewhere.
   */
  persistWindow(state: WindowSnapshot): Promise<void>;
  /** Main pushed new state for this window (a project moved in/out, restore). */
  onWindowState(cb: (state: WindowSnapshot) => void): () => void;
  /** The host restarted, or this window moved to another machine. */
  onHost(cb: (host: { port: number; token: string; address?: string; label?: string; remote?: boolean; hostId?: string | null }) => void): () => void;
  /** Present only when this window can talk to a host on another machine. */
  hosts?: {
    list(): Promise<Array<{ id: string; name: string; kind: 'address' | 'ssh'; address: string; port: number }>>;
    current(): Promise<{ hostId: string | null; label: string; remote: boolean }>;
    addAddress(input: { name: string; address: string; port: number; token: string }): Promise<{ id: string; name: string; kind: 'address' | 'ssh'; address: string; port: number }>;
    addSsh(input: { name: string; target: string; sshPort?: number; identity?: string; dataDir: string; remotePort: number }): Promise<{ id: string; name: string; kind: 'address' | 'ssh'; address: string; port: number }>;
    remove(id: string): Promise<void>;
    use(id: string | null): Promise<{ port: number; token: string; address?: string; label: string; remote: boolean; hostId: string | null }>;
    preview(port: number): Promise<{ url: string }>;
  };
  onMenuCommand(cb: (command: MenuCommand) => void): () => void;
  onFocusSession(cb: (target: { projectId: string; sessionId: string }) => void): () => void;
  /** ticket 699: main's note that it is (or is no longer) keeping the Mac awake, and for how much work. */
  onKeepAwake(cb: (note: { holding: boolean; chats: number; jobs: number; waiting?: number | undefined }) => void): () => void;
  /** ticket 104: another window asked this one to start a new chat in its project. */
  onNewChatIn(cb: (target: { projectId: string }) => void): () => void;
  /** The agent opened or drove a page: show this project's browser. */
  onBrowserShow(cb: (target: { projectId: string }) => void): () => void;
  browser: {
    show(projectId: string, bounds: Bounds): void;
    setBounds(projectId: string, bounds: Bounds): void;
    hide(projectId: string): void;
    navigate(projectId: string, url: string): void;
    back(projectId: string): void;
    forward(projectId: string): void;
    reload(projectId: string): void;
    newTab(projectId: string, url?: string): void;
    /** ticket 659: like newTab, and says which tab it opened (or reused); null when it failed. */
    openTab(projectId: string, url?: string): Promise<string | null>;
    /** ticket 1899: the page of a local file for the file viewer, or null when this window cannot have one. */
    openViewer(projectId: string, url: string): Promise<string | null>;
    selectTab(projectId: string, tabId: string): void;
    closeTab(projectId: string, tabId: string): void;
    /** ticket 341: move a tab in this project's strip (one place left / right, or next to another of its tabs). */
    moveTab(projectId: string, tabId: string, to: BrowserTabMove): void;
    onState(projectId: string, cb: (s: BrowserState) => void): () => void;
    /** PNG of the active tab saved under the screenshots folder (attachable); null when there is no page or it failed. */
    capture(projectId: string): Promise<string | null>;
    /** ticket 65 tab-level: a popped-out window places its one tab (null hides it). */
    placeTab(tabId: string, bounds: Bounds | null): void;
    command(tabId: string, cmd: BrowserCommand): Promise<void>;
    console(tabId: string): Promise<ConsoleEntry[]>;
    selection(tabId: string): Promise<string>;
    /** ticket 516: Annotate. start / take (the pick, and whether the page script is still there) / resume / stop. */
    annotate(tabId: string, op: 'start' | 'take' | 'resume' | 'stop'): Promise<AnnotateTake>;
    /** ticket 516: the cropped screenshot of a pick, saved as an attachable file (null = failed). */
    annotateShot(tabId: string, view: AnnotateView): Promise<string | null>;
    captureFull(tabId: string): Promise<string | null>;
    captureTab(tabId: string): Promise<string | null>;
    /** ticket 556: a still of the tab as on screen now, to stand in for it under a menu or dialog (null = none). */
    snapshot(tabId: string): Promise<BrowserSnapshot | null>;
    navigateTab(tabId: string, url: string): void;
    setPrefs(search: string | null, start: string | null): void;
    backTab(tabId: string): void;
    forwardTab(tabId: string): void;
    reloadTab(tabId: string): void;
    devServers(projectId: string): Promise<DevServer[]>;
    /** ticket 735: Stop on a listed dev server (asked first by the UI); main stops that exact process tree by pid. */
    stopDevServer(projectId: string, pid: number): Promise<StopDevServerResult>;
    /** ticket 638: the start page's "Clear recent". */
    clearRecent(projectId: string): void;
    onDevServers(projectId: string, cb: (servers: DevServer[]) => void): () => void;
    /** ticket 658: the project's Reports list (local HTML files it opened), live, and "Remove from list". */
    reports(projectId: string): Promise<BrowserReport[]>;
    onReports(projectId: string, cb: (reports: BrowserReport[]) => void): () => void;
    removeReport(projectId: string, path: string): void;
    onUi(cb: (e: BrowserUiRequest) => void): () => void;
  };
  /** ticket 67: local diagnostics, error reports, the Report bundle. Nothing leaves the Mac. */
  obs: {
    diagnostics(): Promise<MainDiagnostics>;
    clearErrors(): Promise<void>;
    /** Process start → now, for the first window that asks; null for later ones. */
    startupMs(): Promise<number | null>;
    bundlePreview(note: string): Promise<BundlePreview>;
    bundleSave(note: string): Promise<BundleSaveResult>;
    revealLogs(): Promise<void>;
    /** ticket 1419: one log file, redacted, for the in-app log view. */
    readLog(name: string): Promise<LogRead>;
    /** Fire-and-forget; never throws. */
    report(r: ObsReport): void;
    onNotice(cb: (n: ObsNotice) => void): () => void;
  };
  update: {
    check(): Promise<void>;
    /** Resolves when the restart was declined (chats running) or failed; on success the app quits first. */
    install(opts?: { confirmed: true }): Promise<void>;
    /** ticket 1958: "When they finish" (true) or its Cancel (false); main holds it and reports `waiting`. */
    arm(on: boolean): Promise<void>;
    /** ticket 226: "Skip this version": the ready update stops asking until an even newer one appears. */
    skip(): Promise<void>;
    /** the status right now (a window opened after the download must still offer "Restart to update"). */
    getStatus(): Promise<UpdateStatus>;
    onStatus(cb: (s: UpdateStatus) => void): () => void;
  };
  /** ticket 708: Settings ▸ About ▸ Install previous version (main reads the feed and the data folder). */
  rollback: {
    info(): Promise<RollbackInfo>;
    install(version: string): Promise<RollbackResult>;
    openDmg(version: string): Promise<RollbackResult>;
    restoreAndQuit(version: string): Promise<RollbackResult>;
    onProgress(cb: (p: RollbackProgress) => void): () => void;
  };
  /** ticket 1113: the Nightly channel; null on any other app (or an older main). */
  nightly: {
    info(): Promise<NightlyInfo | null>;
    run(action: NightlyAction): Promise<{ ok: true } | { ok: false; cancelled?: true; message: string }>;
  };
}

export function updateFromBridge(s: BridgeUpdate): UpdateStatus {
  switch (s.phase) {
    case 'idle': return { state: 'idle' };
    case 'disabled': return { state: 'disabled' };
    case 'checking': return { state: 'checking' };
    case 'current': return { state: 'none', version: s.version, checkedAt: s.checkedAt };
    case 'available': return { state: 'available', version: s.version, ...(s.replaces === undefined ? {} : { replaces: s.replaces }), ...(s.notes ? { notes: s.notes } : {}) };
    case 'downloading': return { state: 'downloading', version: s.version, percent: s.percent, ...(s.replaces === undefined ? {} : { replaces: s.replaces }), ...(s.notes ? { notes: s.notes } : {}) };
    case 'ready': return { state: 'ready', version: s.version, ...(s.notes ? { notes: s.notes } : {}), ...(s.keepsChats ? { keepsChats: true } : {}), ...(s.skipped ? { skipped: true } : {}), ...(s.checking ? { checking: true } : {}), ...(s.checkedAt === undefined ? {} : { checkedAt: s.checkedAt }), ...(s.error === undefined ? {} : { error: s.error }), ...(s.failedAt === undefined ? {} : { failedAt: s.failedAt }), ...(s.applyError ? { applyError: s.applyError } : {}), ...(s.restartOnly ? { restartOnly: true } : {}), ...(s.waiting ? { waiting: true } : {}), ...(s.why ? { why: s.why } : {}) };
    case 'installing': return { state: 'ready', version: s.version, installing: true };
    case 'error': return { state: 'error', message: s.message, ...(s.version === undefined ? {} : { version: s.version }), ...(s.failedAt === undefined ? {} : { failedAt: s.failedAt }) };
  }
}

const toState = (e: Pick<BrowserTabsEvent, 'tabs' | 'recent' | 'viewers'>): BrowserState => {
  const active = e.tabs.find((t) => t.active);
  return {
    tabs: e.tabs.map(({ projectId: _p, ...t }) => t),
    canGoBack: active?.canGoBack ?? false,
    canGoForward: active?.canGoForward ?? false,
    loading: active?.isLoading ?? false,
    recent: e.recent,
    viewers: (e.viewers ?? []).map(({ projectId: _p, ...t }) => t),
  };
};

export function adaptBridge(b: IdxBridge): IdxPreload {
  const tabsByProject = new Map<string, BridgeTab[]>();
  b.browser.onTabs((e) => tabsByProject.set(e.projectId, e.tabs));
  const quiet = (p: Promise<unknown>): void => { p.catch(() => {}); };
  const activeTab = (projectId: string) => tabsByProject.get(projectId)?.find((t) => t.active)?.id;
  const onActive = (projectId: string, fn: (tabId: string) => Promise<void>) => {
    const id = activeTab(projectId);
    if (id) void fn(id);
  };
  const show = (projectId: string, bounds: Bounds) => {
    void b.browser.setPanel(projectId, bounds);
    void b.browser.list(projectId).then((e) => tabsByProject.set(projectId, e.tabs));
  };
  return {
    windowId: b.windowId,
    windowKind: b.windowKind ?? 'project',
    platform: b.platform,
    views: {
      popOut: (spec) => b.views.popOut(spec),
      dock: (viewId) => b.views.dock(viewId),
      dockThisWindow: () => b.views.dockThisWindow(),
      focus: (viewId) => b.views.focus(viewId).catch(() => false),
      onDocked: (cb) => b.views.onDocked(cb),
    },
    ...(b.quickEntry ? { quickEntry: b.quickEntry } : {}),
    hostReady: b.hostReady,
    hostPort: b.hostPort,
    hostToken: b.hostToken,
    appVersion: b.appVersion,
    productName: b.productName || PRODUCT_NAME,
    devCommit: b.devCommit ?? null,
    devMarker: b.devMarker !== false,
    focusProjectElsewhere: (projectId) => b.window.focusProject(projectId).catch(() => false),
    // A bridge without openPlace (older main in tests) or a failed call opens in place: never nothing.
    openPlace: (projectId, opts) => (b.window.openPlace ? b.window.openPlace(projectId, opts).then((r) => ({ here: r.here })) : Promise.resolve({ here: true })).catch(() => ({ here: true })),
    async moveProject(projectId, target) {
      await b.window.moveProject(projectId, target.kind === 'new-window' ? 'new' : target.windowId, ...(target.kind === 'window' && target.unlock ? [{ unlock: true }] : []));
    },
    moveToOtherDisplay: (projectId) => (b.window.moveToDisplay ? b.window.moveToDisplay(projectId) : Promise.resolve({ ok: false, reason: 'unavailable' })),
    async reattach(projectId) { if (b.window.reattach) await b.window.reattach(projectId); },
    async newWindow() { await b.window.openNew(); },
    setDisplayZoom: (factor) => (b.display ? b.display.setZoom(factor).catch(() => 1) : Promise.resolve(1)),
    setThemePreference: (pref) => (b.display?.setTheme ? b.display.setTheme(pref).catch(() => {}) : Promise.resolve()),
    setWindowLocked: (locked) => (b.window.setLocked ? b.window.setLocked(locked).then((r) => r.ok).catch(() => false) : Promise.resolve(false)),
    listWindows: () => (b.window.list ? b.window.list().catch(() => []) : Promise.resolve([])),
    windowButtons: { current: () => (b.window.buttons ? b.window.buttons().catch(() => false) : Promise.resolve(false)), onChange: (cb) => (b.window.onButtons ? b.window.onButtons(cb) : () => {}) },
    onUnlockPrompt: (cb) => (b.window.onUnlockPrompt ? b.window.onUnlockPrompt(cb) : () => {}),
    reopenClosedWindow: () => b.window.reopenClosed().catch(() => false),
    // ticket 53: through main (the close button's path: a pop-out docks back, a closed window can be reopened).
    closeThisWindow: () => { if (b.window.closeSelf) void b.window.closeSelf().catch(() => window.close()); else window.close(); },
    // Read the bridge at call time. A live check replaces `shell.openExternal` after the window has booted;
    // a copy taken here would keep opening the real browser.
    async openExternal(url) { await window.idx.shell.openExternal(url); },
    setReminder: (r) => (b.reminders ? b.reminders.set(r).catch(() => false) : Promise.resolve(false)),
    cancelReminder: (key) => (b.reminders ? b.reminders.cancel(key).catch(() => {}) : Promise.resolve()),
    reportNeedsYou: (ids) => { if (b.attention) void b.attention.report(ids).catch(() => {}); },
    revealInFinder: (abs) => b.shell.revealInFinder(abs),
    copyFileToClipboard: async (abs, as) => (b.shell.copyFileToClipboard ? b.shell.copyFileToClipboard(abs, as) : { ok: false as const, reason: 'unsupported' as const }),
    openInEditor: (abs, editor) => b.shell.openInEditor(abs, editor),
    pathInfo: (paths) => (b.shell.pathInfo ? b.shell.pathInfo(paths).catch(() => paths.map(() => null)) : Promise.resolve(null)),
    viewFile: (abs) => (b.shell.viewFile ? b.shell.viewFile(abs).catch(() => undefined) : Promise.resolve(undefined)),
    readMarkdown: (abs) => (b.shell.readMarkdown ? b.shell.readMarkdown(abs).catch(() => null) : Promise.resolve(null)),
    fileThumbnail: (abs) => (b.shell.fileThumbnail ? b.shell.fileThumbnail(abs).catch(() => null) : Promise.resolve(null)),
    listEditors: () => b.shell.listEditors(),
    openRuntimeLicences: () => b.shell.openRuntimeLicences(),
    recovery: b.recovery
      ? { current: b.recovery.current, onChange: (cb) => b.recovery.onChange(cb), run: (a, n) => b.recovery.run(a, n) }
      : { current: null, onChange: () => () => {}, run: async () => ({ ok: false, message: 'Not available in this build.' }) },
    ...(b.restartSilentHost ? { restartSilentHost: () => b.restartSilentHost!() } : {}),
    restoreBackup: (name) => b.data.restoreBackup(name),
    resetSavedKeys: () => b.secrets.reset(),
    permissions: { list: () => b.permissions.list(), grant: (id) => b.permissions.grant(id), openPane: (id) => b.permissions.openPane(id) },
    dataPlan: () => b.data.plan(),
    removeAllData: () => b.data.removeAllAndQuit(),
    pickFolder: (opts) => b.shell.pickFolder(opts),
    saveTextFile: (name, text) => b.shell.saveTextFile(name, text),
    pasteLastScreenshot: () => b.shell.pasteLastScreenshot(),
    saveClipboardImage: () => b.shell.saveClipboardImage(),
    prepareAttachments: (paths) => b.shell.prepareAttachments([...paths]),
    pathForFile: (file) => b.shell.pathForFile(file),
    drag: { start: (id) => b.drag.start(id), drop: (i) => b.drag.drop(i), end: () => b.drag.end() },
    persistWindow: (w) => b.window.update({ projectIds: w.projectIds, activeProjectId: w.activeProjectId, layout: layoutToWire(w.layout), ...(w.rev !== undefined ? { rev: w.rev } : {}), ...(w.seenSeq !== undefined ? { seenSeq: w.seenSeq } : {}) }),
    onWindowState: (cb) => b.window.onState((w) => cb(snapshotFromBridge(w))),
    onHost: (cb) => b.onHost((h) => cb({
      port: h.port,
      token: h.token,
      ...(h.address ? { address: h.address } : {}),
      ...(h.label ? { label: h.label } : {}),
      ...(h.remote ? { remote: true } : {}),
      ...(h.hostId !== undefined ? { hostId: h.hostId } : {}),
    })),
    ...(b.hosts ? { hosts: b.hosts } : {}),
    onMenuCommand: (cb) => b.onMenuCommand(cb),
    onFocusSession: (cb) => b.onFocusSession(cb),
    onKeepAwake: (cb) => (b.onKeepAwake ? b.onKeepAwake(cb) : () => {}),
    onNewChatIn: (cb) => (b.onNewChatIn ? b.onNewChatIn(cb) : () => {}),
    onBrowserShow: (cb) => (b.onBrowserShow ? b.onBrowserShow(cb) : () => {}),
    browser: {
      show,
      setBounds: (projectId, bounds) => void b.browser.setPanel(projectId, bounds),
      hide: (projectId) => void b.browser.setPanel(projectId, null),
      navigate: (projectId, url) => {
        const id = activeTab(projectId);
        void (id ? b.browser.navigate(id, url) : b.browser.open(projectId, url));
      },
      back: (p) => onActive(p, b.browser.back),
      forward: (p) => onActive(p, b.browser.forward),
      reload: (p) => onActive(p, b.browser.reload),
      newTab: (projectId, url) => void b.browser.open(projectId, url),
      openTab: (projectId, url) => b.browser.open(projectId, url).catch(() => null),
      openViewer: (projectId, url) => (b.browser.openViewer ? b.browser.openViewer(projectId, url).catch(() => null) : Promise.resolve(null)),
      selectTab: (_p, tabId) => void b.browser.activate(tabId),
      closeTab: (_p, tabId) => void b.browser.close(tabId),
      moveTab: (_p, tabId, to) => void b.browser.move(tabId, to),
      capture: async (projectId) => { const id = activeTab(projectId); return id ? b.browser.capture(id) : null; },
      onState: (projectId, cb) => {
        quiet(b.browser.list(projectId).then((e) => { tabsByProject.set(projectId, e.tabs); cb(toState(e)); }));
        return b.browser.onTabs((e) => { if (e.projectId === projectId) cb(toState(e)); });
      },
      placeTab: (tabId, bounds) => quiet(b.browser.setTabPanel(tabId, bounds)),
      command: (tabId, cmd) => b.browser.command(tabId, cmd),
      console: (tabId) => b.browser.console(tabId),
      selection: (tabId) => b.browser.selection(tabId),
      annotate: (tabId, op) => b.browser.annotate(tabId, op),
      annotateShot: (tabId, view) => b.browser.annotateShot(tabId, view),
      captureFull: (tabId) => b.browser.captureFull(tabId),
      captureTab: (tabId) => b.browser.capture(tabId),
      snapshot: (tabId) => b.browser.snapshot(tabId).catch(() => null),
      navigateTab: (tabId, url) => quiet(b.browser.navigate(tabId, url)),
      setPrefs: (search, start) => quiet(b.browser.setPrefs(search, start)),
      backTab: (tabId) => quiet(b.browser.back(tabId)),
      forwardTab: (tabId) => quiet(b.browser.forward(tabId)),
      reloadTab: (tabId) => quiet(b.browser.reload(tabId)),
      devServers: (projectId) => b.browser.devServers(projectId).catch(() => []),
      stopDevServer: (projectId, pid) => b.browser.stopDevServer(projectId, pid).catch(() => ({ ok: false as const, reason: 'not-listed' as const })),
      clearRecent: (projectId) => quiet(b.browser.clearRecent(projectId)),
      onDevServers: (projectId, cb) => b.browser.onDevServers((e) => { if (e.projectId === projectId) cb(e.servers); }),
      reports: (projectId) => b.browser.reports(projectId).catch(() => []),
      onReports: (projectId, cb) => b.browser.onReports((e) => { if (e.projectId === projectId) cb(e.reports); }),
      removeReport: (projectId, path) => quiet(b.browser.removeReport(projectId, path)),
      onUi: (cb) => b.browser.onUi(cb),
    },
    obs: {
      diagnostics: () => b.obs.diagnostics(),
      clearErrors: () => b.obs.clearErrors(),
      startupMs: () => b.obs.startupMs().catch(() => null),
      bundlePreview: (note) => b.obs.bundlePreview(note),
      bundleSave: (note) => b.obs.bundleSave(note),
      revealLogs: () => b.obs.revealLogs(),
      readLog: (name) => b.obs.readLog(name),
      report: (r) => { try { b.obs.report(r); } catch { /* reporting never throws */ } },
      onNotice: (cb) => b.obs.onNotice(cb),
    },
    update: {
      check: () => b.update.check(),
      install: (opts) => b.update.install(opts),
      arm: (on) => b.update.arm(on),
      skip: () => b.update.skip(),
      getStatus: async () => updateFromBridge(await b.update.getStatus()),
      onStatus: (cb) => b.update.onStatus((s) => cb(updateFromBridge(s))),
    },
    rollback: {
      info: () => b.rollback.info(),
      install: (v) => b.rollback.install(v),
      openDmg: (v) => b.rollback.openDmg(v),
      restoreAndQuit: (v) => b.rollback.restoreAndQuit(v),
      onProgress: (cb) => b.rollback.onProgress(cb),
    },
    nightly: {
      info: () => (b.nightly ? b.nightly.info().catch(() => null) : Promise.resolve(null)),
      run: (action) => (b.nightly ? b.nightly.run(action) : Promise.resolve({ ok: false as const, message: 'Not available in this build.' })),
    },
  };
}

let adapted: IdxPreload | null = null;
let override: IdxPreload | null = null;

export function preload(): IdxPreload {
  if (override) return override;
  adapted ??= adaptBridge(window.idx);
  return adapted;
}

/** Tests install a mock adapter (see src/test/preloadMock.ts). */
export function setPreloadForTests(p: IdxPreload | null): void {
  override = p;
}

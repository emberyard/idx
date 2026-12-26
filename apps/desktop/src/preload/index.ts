import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron';
import { parseBridgeArgs } from '../shared/bridge-args';
import type {
  PreparedAttachment, PermissionState, PathInfo, MarkdownRead, FileStamp,
  BundlePreview, BundleSaveResult, LogRead, MainDiagnostics, ObsNotice, ObsReport,
  BridgeBootstrap, QuickShow, QuickTarget, StopDevServerResult, RecoveryResult, RecoveryRun, AnnotateTake, BrowserCommand, BrowserReport, BrowserSnapshot, PickFolderOptions, SaveTextResult, BrowserTabsEvent, BrowserUiRequest, ConsoleEntry, DevServer, DockedView, PopOutOutcome, ViewSpec, DataPlan, EditorId, HostChoice, HostInfo, HostSummary, IdxBridge, MenuCommand, MoveOutcome, PanelRect, Unsubscribe, UpdateStatus, WindowPatch, WindowState, RollbackInfo, RollbackProgress, RollbackResult,
} from '../shared/bridge';
import { toIdxFileUrl } from '../shared/file-url';
import { heldChannel, latestChannel } from '../shared/held-channel';
import { MENU_COMMAND_QUEUE_MAX } from '@idx/protocol/config-desktop';
import type { RecoveryReport } from '@idx/protocol/config-db-safety';
import type { NightlyInfo } from '@idx/protocol/config';
import type { QuickKeyState } from '@idx/protocol/config-quick-entry';
import { IPC } from '../shared/ipc';

const args = parseBridgeArgs(process.argv);
if (!args) throw new Error('idx preload: missing --idx-window-id');

// Host port/token come over IPC (never argv or a URL query of the page). One sync call at load.
const boot = ipcRenderer.sendSync(IPC.bootstrap) as BridgeBootstrap | null;
if (!boot) throw new Error('idx preload: bootstrap refused');

function subscribe<T>(channel: string, cb: (payload: T) => void): Unsubscribe {
  const listener = (_e: IpcRendererEvent, payload: T): void => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => { ipcRenderer.removeListener(channel, listener); };
}

// IDX-41: listen from preload time and hold menu commands until the app subscribes: a window the menu itself opened
// (none was open) gets the command instead of losing it.
const menuCommands = heldChannel<MenuCommand>((deliver) => {
  ipcRenderer.on(IPC.menuCommand, (_e: IpcRendererEvent, cmd: MenuCommand) => deliver(cmd));
}, MENU_COMMAND_QUEUE_MAX);

// IDX-7: a view docked into a window main just opened arrives before the app subscribes: hold it.
const dockedViews = heldChannel<DockedView>((deliver) => {
  ipcRenderer.on(IPC.viewDocked, (_e: IpcRendererEvent, v: DockedView) => deliver(v));
}, MENU_COMMAND_QUEUE_MAX);

// IDX-104: a new-chat request for a window main just opened arrives before the app subscribes: hold it.
const newChatRequests = heldChannel<{ projectId: string }>((deliver) => {
  ipcRenderer.on(IPC.newChatIn, (_e: IpcRendererEvent, t: { projectId: string }) => deliver(t));
}, MENU_COMMAND_QUEUE_MAX);

const browserShows = heldChannel<{ projectId: string }>((deliver) => {
  ipcRenderer.on(IPC.browserShow, (_e: IpcRendererEvent, t: { projectId: string }) => deliver(t));
}, MENU_COMMAND_QUEUE_MAX);

// IDX-699: main's keep-awake note, listened for from preload time (a window opened while holding shows it at once).
const keepAwakeNotes = latestChannel<{ holding: boolean; chats: number; jobs: number; waiting?: number | undefined }>((deliver) => {
  ipcRenderer.on(IPC.keepAwake, (_e: IpcRendererEvent, n: { holding: boolean; chats: number; jobs: number; waiting?: number | undefined }) => deliver(n));
});

// Polish A: the host endpoint is listened for from preload time (a late subscriber gets the latest one).
const hostUpdates = latestChannel<HostInfo>((deliver) => {
  ipcRenderer.on(IPC.hostChanged, (_e: IpcRendererEvent, h: HostInfo) => deliver(h));
});

// IDX-549: the Recovery screen's report is listened for from preload time too (the early window may load before main sends it).
const recoveryUpdates = latestChannel<RecoveryReport | null>((deliver) => {
  ipcRenderer.on(IPC.recoveryChanged, (_e: IpcRendererEvent, r: RecoveryReport | null) => deliver(r));
});

// ticket 1908: Quick entry's page may still be loading when its key is pressed.
const quickShows = heldChannel<QuickShow>((deliver) => {
  ipcRenderer.on(IPC.quickShow, (_e: IpcRendererEvent, s: QuickShow) => deliver(s));
}, 1);

const invoke = <T>(channel: string, ...a: unknown[]): Promise<T> => ipcRenderer.invoke(channel, ...a) as Promise<T>;

const bridge: IdxBridge = {
  hostReady: boot.host !== null,
  hostUrl: boot.host?.url ?? '',
  hostPort: boot.host?.port ?? 0,
  hostToken: boot.host?.token ?? '',
  appVersion: boot.appVersion,
  productName: boot.productName,
  devCommit: boot.devCommit ?? null,
  devMarker: boot.devMarker !== false,
  windowId: args.windowId,
  windowKind: args.kind ?? 'project',
  platform: process.platform,
  onHost: (cb) => hostUpdates.subscribe(cb),
  hosts: {
    list: () => invoke<HostSummary[]>(IPC.hostsList),
    current: () => invoke<{ hostId: string | null; label: string; remote: boolean }>(IPC.hostsCurrent),
    addAddress: (input) => invoke<HostSummary>(IPC.hostsAddAddress, input),
    addSsh: (input) => invoke<HostSummary>(IPC.hostsAddSsh, input),
    remove: (id) => invoke<void>(IPC.hostsRemove, id),
    use: (id) => invoke<HostChoice>(IPC.hostsUse, id),
    preview: (port) => invoke<{ url: string }>(IPC.hostsPreview, port),
  },
  display: {
    setZoom: (factor) => invoke<number>(IPC.displaySetZoom, factor),
    setTheme: (pref) => invoke<void>(IPC.displaySetTheme, pref),
    current: () => invoke<{ id: string; width: number; height: number }>(IPC.displayCurrent),
    onChanged: (cb) => subscribe<{ id: string; width: number; height: number }>(IPC.displayChanged, cb),
  },
  window: {
    getState: () => invoke<WindowState | null>(IPC.windowGetState),
    update: (patch: WindowPatch) => invoke<void>(IPC.windowUpdate, patch),
    moveProject: (projectId, to, opts) => invoke<MoveOutcome>(IPC.windowMoveProject, projectId, to, ...(opts ? [opts] : [])),
    moveToDisplay: (projectId) => invoke<MoveOutcome>(IPC.windowMoveToDisplay, projectId),
    reattach: (projectId) => invoke<MoveOutcome>(IPC.windowReattach, projectId),
    setLocked: (locked) => invoke<{ ok: boolean; reason?: string }>(IPC.windowSetLocked, locked),
    list: () => invoke<Array<{ id: string; projectIds: string[]; locked: boolean; detached?: boolean }>>(IPC.windowList),
    onUnlockPrompt: (cb) => subscribe<{ projectId: string }>(IPC.unlockPrompt, cb),
    openNew: (projectIds = []) => invoke<string>(IPC.windowOpenNew, projectIds),
    focusProject: (projectId) => invoke<boolean>(IPC.windowFocusProject, projectId),
    openPlace: (projectId, opts) => invoke<{ here: boolean; windowId: string }>(IPC.windowOpenPlace, projectId, opts ?? {}),
    reopenClosed: () => invoke<boolean>(IPC.windowReopenClosed),
    closeSelf: () => invoke<void>(IPC.windowCloseSelf),
    showProjectMenu: (projectId) => invoke<void>(IPC.windowProjectMenu, projectId),
    onState: (cb) => subscribe<WindowState>(IPC.windowState, cb),
    buttons: () => invoke<boolean>(IPC.windowButtons),
    onButtons: (cb) => subscribe<boolean>(IPC.windowButtonsChanged, cb),
  },
  views: {
    popOut: (spec: ViewSpec) => invoke<PopOutOutcome>(IPC.viewPopOut, spec),
    dock: (viewId) => invoke<void>(IPC.viewDock, viewId),
    dockThisWindow: () => invoke<void>(IPC.viewDockWindow),
    focus: (viewId) => invoke<boolean>(IPC.viewFocus, viewId),
    onDocked: (cb) => dockedViews.subscribe(cb),
  },
  drag: {
    start: (projectId) => { ipcRenderer.send(IPC.dragStart, projectId); },
    drop: (index) => { ipcRenderer.send(IPC.dragDrop, index); },
    end: () => { ipcRenderer.send(IPC.dragEnd); },
    onActive: (cb) => subscribe<{ projectId: string } | null>(IPC.dragActive, cb),
  },
  browser: {
    open: (projectId, url) => invoke<string>(IPC.browserOpen, projectId, url),
    openViewer: (projectId, url) => invoke<string>(IPC.browserOpenViewer, projectId, url),
    close: (tabId) => invoke<void>(IPC.browserClose, tabId),
    activate: (tabId) => invoke<void>(IPC.browserActivate, tabId),
    move: (tabId, to) => invoke<void>(IPC.browserMove, tabId, to),
    list: (projectId) => invoke<BrowserTabsEvent>(IPC.browserList, projectId),
    navigate: (tabId, input) => invoke<void>(IPC.browserNavigate, tabId, input),
    setPrefs: (search, start) => invoke<void>(IPC.browserSetPrefs, search, start),
    back: (tabId) => invoke<void>(IPC.browserBack, tabId),
    forward: (tabId) => invoke<void>(IPC.browserForward, tabId),
    reload: (tabId) => invoke<void>(IPC.browserReload, tabId),
    setPanel: (projectId, rect: PanelRect | null) => invoke<void>(IPC.browserSetPanel, projectId, rect),
    capture: (tabId) => invoke<string | null>(IPC.browserCapture, tabId),
    onTabs: (cb) => subscribe<BrowserTabsEvent>(IPC.browserTabs, cb),
    setTabPanel: (tabId, rect: PanelRect | null) => invoke<void>(IPC.browserSetTabPanel, tabId, rect),
    command: (tabId, cmd: BrowserCommand) => invoke<void>(IPC.browserCommand, tabId, cmd),
    console: (tabId) => invoke<ConsoleEntry[]>(IPC.browserConsole, tabId),
    selection: (tabId) => invoke<string>(IPC.browserSelection, tabId),
    annotate: (tabId, op) => invoke<AnnotateTake>(IPC.browserAnnotate, tabId, op),
    annotateShot: (tabId, view) => invoke<string | null>(IPC.browserAnnotateShot, tabId, view),
    captureFull: (tabId) => invoke<string | null>(IPC.browserCaptureFull, tabId),
    snapshot: (tabId) => invoke<BrowserSnapshot | null>(IPC.browserSnapshot, tabId),
    devServers: (projectId) => invoke<DevServer[]>(IPC.browserDevServers, projectId),
    stopDevServer: (projectId, pid) => invoke<StopDevServerResult>(IPC.browserStopDevServer, projectId, pid),
    clearRecent: (projectId) => invoke<void>(IPC.browserClearRecent, projectId),
    reports: (projectId) => invoke<BrowserReport[]>(IPC.browserReports, projectId),
    onReports: (cb) => subscribe<{ projectId: string; reports: BrowserReport[] }>(IPC.browserReportsChanged, cb),
    removeReport: (projectId, path) => invoke<void>(IPC.browserRemoveReport, projectId, path),
    onDevServers: (cb) => subscribe<{ projectId: string; servers: DevServer[] }>(IPC.browserDevServersChanged, cb),
    onUi: (cb) => subscribe<BrowserUiRequest>(IPC.browserUi, cb),
  },
  attention: {
    report: (ids) => invoke<void>(IPC.attentionReport, ids),
  },
  quickEntry: {
    summon: () => invoke<void>(IPC.quickSummon),
    keyState: () => invoke<QuickKeyState>(IPC.quickKeyState),
    onKeyState: (cb) => subscribe<QuickKeyState>(IPC.quickKeyChanged, cb),
    onShow: (cb) => quickShows.subscribe(cb),
    onHidden: (cb) => subscribe<void>(IPC.quickHidden, () => cb()),
    hide: () => invoke<void>(IPC.quickHide),
    open: (t: QuickTarget) => invoke<void>(IPC.quickOpen, t),
    passClicks: (on) => invoke<void>(IPC.quickPassClicks, on),
    notStarted: () => invoke<void>(IPC.quickNotStarted),
  },
  reminders: {
    set: (r) => invoke<boolean>(IPC.reminderSet, r),
    cancel: (key) => invoke<void>(IPC.reminderCancel, key),
  },
  shell: {
    openExternal: (url) => invoke<boolean>(IPC.openExternal, url),
    saveTextFile: (suggestedName, text) => invoke<SaveTextResult>(IPC.saveTextFile, { suggestedName, text }),
    pickFolder: (opts?: PickFolderOptions) => invoke<string | null>(IPC.pickFolder, ...(opts ? [opts] : [])),
    pasteLastScreenshot: () => invoke<string | null>(IPC.pasteLastScreenshot),
    saveClipboardImage: () => invoke<string | null>(IPC.saveClipboardImage),
    prepareAttachments: (paths) => invoke<PreparedAttachment[]>(IPC.prepareAttachments, paths),
    pathForFile: (file) => {
      try { return webUtils.getPathForFile(file); } catch { return ''; }
    },
    revealInFinder: (absPath) => invoke<void>(IPC.revealInFinder, absPath),
    copyFileToClipboard: (absPath, as) => invoke(IPC.copyFileToClipboard, absPath, as),
    openInEditor: (absPath, editor) => invoke<boolean>(IPC.openInEditor, absPath, editor),
    pathInfo: (paths) => invoke<(PathInfo | null)[]>(IPC.pathInfo, paths),
    viewFile: (absPath) => invoke<FileStamp | null>(IPC.viewFile, absPath),
    readMarkdown: (absPath) => invoke<MarkdownRead | null>(IPC.readMarkdown, absPath),
    fileThumbnail: (absPath) => invoke<string | null>(IPC.fileThumbnail, absPath),
    listEditors: () => invoke<EditorId[]>(IPC.listEditors),
    openRuntimeLicences: () => invoke<boolean>(IPC.openRuntimeLicences),
    previewUrl: (absPath) => toIdxFileUrl(absPath),
  },
  restartSilentHost: () => invoke<boolean>(IPC.hostRestartSilent),
  secrets: {
    reset: () => invoke<{ ok: true } | { ok: false; message: string }>(IPC.secretsReset),
  },
  permissions: {
    list: () => invoke<PermissionState[]>(IPC.permList),
    grant: (id) => invoke<PermissionState>(IPC.permGrant, id),
    openPane: (id) => invoke<boolean>(IPC.permOpenPane, id),
  },
  recovery: {
    current: boot.recovery ?? null,
    onChange: (cb) => recoveryUpdates.subscribe(cb),
    run: (action: RecoveryRun, name?: string) => invoke<RecoveryResult>(IPC.recoveryRun, action, ...(name === undefined ? [] : [name])),
  },
  data: {
    restoreBackup: (name) => invoke<{ ok: true } | { ok: false; cancelled?: true; message: string }>(IPC.dbRestore, name),
    plan: () => invoke<DataPlan>(IPC.dataPlan),
    removeAllAndQuit: () => invoke<{ ok: true } | { ok: false; message: string }>(IPC.dataRemoveAll),
  },
  nightly: {
    info: () => invoke<NightlyInfo>(IPC.nightlyInfo),
    run: (action) => invoke<{ ok: true } | { ok: false; cancelled?: true; message: string }>(IPC.nightlyRun, action),
  },
  rollback: {
    info: () => invoke<RollbackInfo>(IPC.rollbackInfo),
    install: (version) => invoke<RollbackResult>(IPC.rollbackInstall, version),
    openDmg: (version) => invoke<RollbackResult>(IPC.rollbackOpenDmg, version),
    restoreAndQuit: (version) => invoke<RollbackResult>(IPC.rollbackRestoreAndQuit, version),
    onProgress: (cb) => subscribe<RollbackProgress>(IPC.rollbackProgress, cb),
  },
  update: {
    check: () => invoke<void>(IPC.updateCheck),
    install: (opts) => (opts ? invoke<void>(IPC.updateInstall, { confirmed: opts.confirmed === true }) : invoke<void>(IPC.updateInstall)),
    arm: (on) => invoke<void>(IPC.updateArm, on),
    skip: () => invoke<void>(IPC.updateSkip),
    getStatus: () => invoke<UpdateStatus>(IPC.updateGetStatus),
    onStatus: (cb) => subscribe<UpdateStatus>(IPC.updateStatus, cb),
  },
  obs: {
    diagnostics: () => invoke<MainDiagnostics>(IPC.obsDiagnostics),
    clearErrors: () => invoke<void>(IPC.obsClearErrors),
    startupMs: () => invoke<number | null>(IPC.obsStartup),
    bundlePreview: (note) => invoke<BundlePreview>(IPC.obsBundlePreview, note),
    bundleSave: (note) => invoke<BundleSaveResult>(IPC.obsBundleSave, note),
    revealLogs: () => invoke<void>(IPC.obsRevealLogs),
    readLog: (name) => invoke<LogRead>(IPC.obsReadLog, name),
    report: (r: ObsReport) => { ipcRenderer.send(IPC.obsReport, r); },
    onNotice: (cb) => subscribe<ObsNotice>(IPC.obsNotice, cb),
  },
  onMenuCommand: (cb) => menuCommands.subscribe(cb),
  onFocusSession: (cb) => subscribe<{ projectId: string; sessionId: string }>(IPC.focusSession, cb),
  onNewChatIn: (cb) => newChatRequests.subscribe(cb),
  onBrowserShow: (cb) => browserShows.subscribe(cb),
  onKeepAwake: (cb) => keepAwakeNotes.subscribe(cb),
};

contextBridge.exposeInMainWorld('idx', bridge);

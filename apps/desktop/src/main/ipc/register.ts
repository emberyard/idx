import type { ClipboardFileResult } from '../shell/clipboard-file';
import { BrowserWindow, screen, type IpcMainEvent, type IpcMainInvokeEvent, type WebContents } from 'electron';
import type { BridgeBootstrap, EditorChoice, EditorId, FileStamp, MarkdownRead, PathInfo, PickFolderOptions, RecoveryResult, RecoveryRun, SaveTextResult } from '../../shared/bridge';
import { DISPLAY, resolveSearchTemplate, resolveStartUrl, type NightlyAction, type NightlyInfo } from '@idx/protocol/config';
import { IPC } from '../../shared/ipc';
import type { BrowserManager } from '../browser/browser-manager';
import { isSafeExternalUrl } from '../browser/url';
import type { DevServer, QuickTarget, StopDevServerResult } from '../../shared/bridge';
import { QUICK_ENTRY, type QuickKeyState } from '@idx/protocol/config-quick-entry';
import type { ReportsStore } from '../browser/reports';
import type { Log } from '../log';
import type { UpdaterController } from '../updater/updater';
import type { DragCoordinator } from '../windows/drag';
import type { WindowManager } from '../windows/window-manager';
import { placeWindowButtons, windowButtonsShown } from '../windows/window-buttons';
import type { ViewController } from '../windows/view-controller';
import { parseArgs, type IpcArgs, type IpcChannel } from './schemas';
import type { PreparedAttachment } from '../shell/attachments';
import type { DataRemoval } from '../uninstall/electron-data-removal';
import type { ObsIpc } from '../../shared/bridge';

/** The slice of `ipcMain` used here. Arguments arrive as `unknown` and are parsed per channel (schemas.ts). */
export interface IpcLike {
  handle(channel: string, fn: (e: IpcMainInvokeEvent, ...args: unknown[]) => unknown): void;
  on(channel: string, fn: (e: IpcMainEvent, ...args: unknown[]) => void): void;
}

export interface IpcDeps {
  windows: Pick<WindowManager, 'getState' | 'update' | 'moveProject' | 'moveToOtherDisplay' | 'displayFor' | 'openNew' | 'windowOf' | 'focusProject' | 'reopenClosed' | 'openPlace' | 'setLocked' | 'list' | 'reattach'>;
  drag: Pick<DragCoordinator, 'start' | 'drop' | 'end'>;
  /** IDX-7 pop-out / dock back (absent in tests that predate it). */
  views?: Pick<ViewController, 'popOut' | 'dock' | 'dockWindow' | 'focusView'>;
  browser: Pick<BrowserManager, 'openTab' | 'openViewer' | 'isViewer' | 'closeTab' | 'activate' | 'moveTab' | 'state' | 'navigate' | 'back' | 'forward' | 'reload' | 'setPanel' | 'clearPanel' | 'onWindowFront' | 'setTabPanel' | 'projectOf' | 'command' | 'consoleOf' | 'selectionOf' | 'annotate' | 'still' | 'list' | 'setPrefs' | 'clearRecent'>;
  /** IDX-65: the view window a browser tab is popped out into (host view rows), if any. */
  browserViewWindow?(tabId: string): Promise<string | undefined>;
  /** IDX-65: verified dev servers of a project (cached scan). */
  devServers?(projectId: string): DevServer[];
  /** IDX-735: Stop on a listed dev server of the project. */
  stopDevServer?(projectId: string, pid: number): Promise<StopDevServerResult>;
  /** IDX-658: the Browser panel's Reports list per project (absent in tests that predate it). */
  reports?: Pick<ReportsStore, 'list' | 'remove'>;
  /** IDX-65 "Open in Chrome" (`open -a`), falling back to the default browser. */
  openInChrome?(url: string): Promise<void>;
  captureFullTab?(tabId: string): Promise<string | null>;
  updater: Pick<UpdaterController, 'check' | 'install' | 'skip' | 'getStatus'> & { arm(on: boolean): void };
  showProjectMenu(windowId: string, projectId: string): void;
  /**
   * IDX-104: "New chat in this project" asked from another window: the window holding the project starts it. `fresh` =
   * that window was just opened (its page is still loading).
   */
  newChatIn?(windowId: string, projectId: string, fresh: boolean): void;
  /** IDX-53: close a window the way its close button does (BrowserWindow.close: the `close` event runs). */
  closeWindow?(windowId: string): void;
  /** IDX-1181: the theme choice (System, Light, Dark): main remembers it and paints new windows in that colour. */
  setThemePreference?(pref: 'system' | 'light' | 'dark'): void;
  openExternal(url: string): Promise<void>;
  /** IDX-314: local notification at a time (absent in tests that predate it). */
  /** IDX-636: a window's Needs you list for the Dock badge. */
  attention?: { report(windowId: string, sessionIds: readonly string[]): void; looked?(): void };
  /** ticket 1908 Quick entry (absent in tests that predate it). */
  quick?: {
    summon(): void; state(): QuickKeyState;
    /** From its own page only. */
    hide(): void; open(t: QuickTarget): void; passClicks(on: boolean): void; notStarted(): void;
  };
  reminders?: { set(r: { key: string; at: number; title: string; body: string; projectId?: string | undefined; sessionId?: string | undefined }): boolean; cancel(key: string): void };
  pickFolder(windowId: string, opts?: PickFolderOptions): Promise<string | null>;
  /** ticket 304: save text the user chose a place for (Desktop first); never overwrites without the dialog's own confirmation. */
  saveTextFile(windowId: string, suggestedName: string, text: string): Promise<SaveTextResult>;
  lastScreenshot(): Promise<string | null>;
  /** Clipboard image → `<data>/screenshots/<uuid>.png`; null when the clipboard has no image. */
  saveClipboardImage(): Promise<string | null>;
  /** IDX-45: validate attachment paths; images Claude would refuse come back as a re-encoded copy. */
  prepareAttachments(paths: readonly string[]): Promise<PreparedAttachment[]>;
  revealInFinder(absPath: string): void;
  copyFileToClipboard(absPath: string, as: 'image' | 'file'): Promise<ClipboardFileResult>;
  openInEditor(absPath: string, editor: EditorChoice): Promise<boolean>;
  /** IDX-634: stat only (file / folder / nothing) for chat path links. */
  pathInfo(paths: readonly string[]): Promise<(PathInfo | null)[]>;
  /** IDX-917: a markdown note's text (outside the projects), or null. */
  readMarkdown(absPath: string): Promise<MarkdownRead | null>;
  /** IDX-1899: the change time and size of the file the person has open (null: gone). */
  viewFile(absPath: string): Promise<FileStamp | null>;
  /** ticket 1247 r2: a PDF's first page as a data URL (Quick Look), or null. */
  fileThumbnail(absPath: string): Promise<string | null>;
  listEditors(): Promise<EditorId[]>;
  /** Browser tab → PNG under the screenshots folder; null when the capture failed. */
  captureTab(tabId: string): Promise<string | null>;
  /** IDX-516: the cropped screenshot of an Annotate pick (a box in the page's CSS px) saved like captureTab; null when it failed. */
  annotateShot?(tabId: string, view: { x: number; y: number; w: number; h: number; vw: number }): Promise<string | null>;
  openRuntimeLicences(): Promise<boolean>;
  /** IDX-34 Settings ▸ Reset saved keys… (main holds the provider token, windows never do). */
  resetSavedKeys(): Promise<{ ok: true } | { ok: false; message: string }>;
  /** IDX-209 Mac permissions (absent in tests that predate it). */
  permissions?: import('../permissions/fake').PermissionApi;
  /** IDX-51 Remove all IDX data…; defaults to the Electron implementation (loaded on first use). */
  dataRemoval?: DataRemoval;
  /** IDX-549: the Recovery screen's exits and Settings > Restore… (absent in tests that predate it). */
  recovery?: { run(action: RecoveryRun, name?: string): Promise<RecoveryResult>; restoreBackup(name: string): Promise<{ ok: true } | { ok: false; cancelled?: true; message: string }> };
  /** ticket 2023: restart a background service that does not answer (absent in tests that predate it). */
  restartSilentHost?: () => Promise<boolean>;
  /** IDX-708: Install previous version (absent in tests that predate it). */
  rollback?: Pick<import('../updater/rollback').RollbackController, 'info' | 'install' | 'openDmg' | 'restoreAndQuit'>;
  /** IDX-1113: the Nightly app only. */
  nightly?: { info(): NightlyInfo; run(action: NightlyAction): Promise<{ ok: true } | { ok: false; cancelled?: true; message: string }>; seedNote(): string | null } | undefined;
  /** Host endpoint (null while booting) + app version for the preload; a refused sender gets null. */
  bootstrap(): BridgeBootstrap;
  /** Absent in tests that predate a host on another machine. */
  hosts?: {
    list(): unknown;
    current(windowId: string): unknown;
    addAddress(input: { name: string; address: string; port: number; token: string }): Promise<unknown>;
    addSsh(input: { name: string; target: string; sshPort?: number | undefined; identity?: string | undefined; dataDir: string; remotePort: number }): Promise<unknown>;
    remove(id: string): Promise<unknown>;
    use(windowId: string, id: string | null): Promise<unknown>;
    preview(windowId: string, port: number): Promise<unknown>;
  };
  isTrusted(url: string): boolean;
  resolveWindowId(sender: WebContents): string | undefined;
  log: Log;
  /** IDX-67 diagnostics, error reports and the Report bundle (absent in tests that predate it). */
  obs?: ObsIpc & { report(windowId: string, r: { component: string; kind: string; message: string; stack?: string | undefined }): void };
}

type SenderEvent = { sender: WebContents; senderFrame: { url: string } | null; returnValue?: unknown };

export function registerIpc(ipc: IpcLike, d: IpcDeps): void {
  const who = (e: SenderEvent): string => {
    const url = e.senderFrame?.url ?? '';
    if (!d.isTrusted(url)) throw new Error(`untrusted IPC sender: ${url}`);
    const id = d.resolveWindowId(e.sender);
    if (id === undefined) throw new Error('IPC sender is not an app window');
    return id;
  };
  const own = (e: SenderEvent, projectId: string): string => {
    const windowId = who(e);
    if (d.windows.windowOf(projectId) !== windowId) throw new Error(`project ${projectId} is not in this window`);
    return windowId;
  };
  const ownTab = async (e: SenderEvent, tabId: string): Promise<string> => {
    const projectId = d.browser.projectOf(tabId);
    if (projectId === undefined) throw new Error(`unknown browser tab ${tabId}`);
    const windowId = who(e);
    if (d.windows.windowOf(projectId) === windowId) return windowId;
    // IDX-65: a view window showing this tab popped out may drive it too.
    if (d.browserViewWindow && (await d.browserViewWindow(tabId)) === windowId) return windowId;
    throw new Error(`browser tab ${tabId} is not in this window`);
  };
  const toSender = (e: IpcMainEvent | IpcMainInvokeEvent): SenderEvent => e;
  /** Fire-and-forget channel: a bad message is logged, never thrown into the main process. */
  const safeOn = <C extends IpcChannel>(channel: C, fn: (e: SenderEvent, args: IpcArgs<C>) => void): void => {
    ipc.on(channel, (e, ...raw) => {
      try { fn(toSender(e), parseArgs(channel, raw)); } catch (err) { d.log('warn', `${channel}: ${String(err)}`); }
    });
  };
  const handle = <C extends IpcChannel>(channel: C, fn: (e: SenderEvent, args: IpcArgs<C>) => unknown): void => {
    ipc.handle(channel, (e, ...raw) => fn(toSender(e), parseArgs(channel, raw)));
  };

  // Synchronous, once per preload. Must always set returnValue or the renderer blocks.
  ipc.on(IPC.bootstrap, (e, ...raw) => {
    const ev = toSender(e);
    try {
      parseArgs(IPC.bootstrap, raw);
      who(ev);
      ev.returnValue = d.bootstrap();
    } catch (err) {
      d.log('warn', `${IPC.bootstrap}: ${String(err)}`);
      ev.returnValue = null;
    }
  });

  handle(IPC.windowGetState, (e) => d.windows.getState(who(e)) ?? null);
  handle(IPC.windowUpdate, (e, [patch]) => {
    const id = who(e);
    d.windows.update(id, patch);
    // v0.1.6: a new front project (a new chat, Home) takes the page off screen even if the panel's hide never comes.
    const front = d.windows.getState(id);
    if (front) d.browser.onWindowFront(id, front.activeProjectId);
    d.attention?.looked?.(); // IDX-1883: the chat in front no longer needs its notice
  });
  handle(IPC.windowMoveProject, (e, [projectId, to, opts]) => { who(e); return d.windows.moveProject(projectId, to, opts?.unlock === true ? { unlock: true } : {}); });
  handle(IPC.windowMoveToDisplay, (e, [projectId]) => d.windows.moveToOtherDisplay(projectId, who(e)));
  handle(IPC.windowReattach, (e, [projectId]) => { who(e); return d.windows.reattach(projectId); });
  handle(IPC.windowSetLocked, (e, [locked]) => d.windows.setLocked(who(e), locked));
  handle(IPC.windowList, (e) => { who(e); return d.windows.list(); });
  handle(IPC.windowOpenNew, (e, [projectIds]) => { who(e); return d.windows.openNew(projectIds ?? []); });
  // D1: a quick chat from the shared Chats list that is in front in another window: bring that window forward instead
  // of moving the chat (a move would close a window that held only that chat). False when no other window has it.
  handle(IPC.windowFocusProject, (e, [projectId]) => {
    const me = who(e);
    const owner = d.windows.windowOf(projectId);
    if (owner === undefined || owner === me) return false;
    return d.windows.focusProject(projectId) !== undefined;
  });
  // IDX-76: the one open rule (sidebar, project browser, ⌘K, Home): see WindowManager.openPlace.
  handle(IPC.windowOpenPlace, (e, [projectId, opts]) => {
    const fresh = d.windows.windowOf(projectId) === undefined;
    const r = d.windows.openPlace(projectId, who(e), {
      ...(opts.mode !== undefined ? { mode: opts.mode } : opts.newWindow === true ? { mode: 'newWindow' as const } : {}),
      ...(opts.sessionId !== undefined ? { sessionId: opts.sessionId } : {}),
    });
    // IDX-104: the chat starts in the window that holds the project (focused by openPlace), not only a focus.
    if (opts.newChat === true && !r.here) d.newChatIn?.(r.windowId, projectId, fresh);
    return r;
  });
  // Polish A: ⌘⇧T with no closed tab left in this window brings back the last closed window (true when one came back).
  handle(IPC.windowReopenClosed, async (e) => { who(e); return (await d.windows.reopenClosed()) !== undefined; });
  handle(IPC.windowCloseSelf, (e) => { d.closeWindow?.(who(e)); });
  handle(IPC.displaySetZoom, (e, [factor]) => {
    const f = Math.min(DISPLAY.max, Math.max(DISPLAY.min, factor));
    e.sender.setZoomFactor(f);
    // Ticket 1576: the native buttons do not zoom; follow the row's new centre line.
    const w = BrowserWindow.fromWebContents(e.sender);
    if (w) placeWindowButtons(process.platform, w);
    return f;
  });
  handle(IPC.displaySetTheme, (_e, [pref]) => { d.setThemePreference?.(pref); });
  handle(IPC.windowButtons, (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    return windowButtonsShown(process.platform, !!win && !win.isDestroyed() && win.isFullScreen());
  });
  handle(IPC.displayCurrent, (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const bounds = win && !win.isDestroyed() ? win.getBounds() : { x: 0, y: 0, width: 1, height: 1 };
    const over = d.windows.displayFor(bounds);
    if (over) return over;
    const found = screen.getDisplayMatching(bounds);
    return { id: String(found.id), width: found.bounds.width, height: found.bounds.height };
  });
  handle(IPC.windowProjectMenu, (e, [projectId]) => { d.showProjectMenu(own(e, projectId), projectId); });

  safeOn(IPC.dragStart, (e, [projectId]) => { d.drag.start(own(e, projectId), projectId); });
  safeOn(IPC.dragDrop, (e, [index]) => { d.drag.drop(who(e), index); });
  safeOn(IPC.dragEnd, (e) => { d.drag.end(who(e)); });

  handle(IPC.browserOpen, (e, [projectId, url]) => { own(e, projectId); return d.browser.openTab(projectId, url); });
  handle(IPC.browserOpenViewer, (e, [projectId, url]) => { own(e, projectId); return d.browser.openViewer(projectId, url); });
  handle(IPC.browserList, async (e, [projectId]) => {
    const windowId = who(e);
    // The project's window, or a view window showing one of its tabs.
    if (d.windows.windowOf(projectId) !== windowId) {
      const mine = d.browserViewWindow ? await Promise.all(d.browser.list(projectId).map((t) => d.browserViewWindow!(t.id))) : [];
      if (!mine.includes(windowId)) throw new Error(`project ${projectId} is not in this window`);
    }
    return d.browser.state(projectId);
  });
  handle(IPC.browserSetPanel, (e, [projectId, rect]) => {
    if (rect === null) { d.browser.clearPanel(who(e), projectId); return; }
    d.browser.setPanel(own(e, projectId), projectId, rect);
  });
  handle(IPC.browserClose, async (e, [tabId]) => { await ownTab(e, tabId); d.browser.closeTab(tabId); });
  handle(IPC.browserActivate, async (e, [tabId]) => { await ownTab(e, tabId); d.browser.activate(tabId); });
  handle(IPC.browserMove, async (e, [tabId, to]) => { await ownTab(e, tabId); if ('before' in to || 'after' in to) await ownTab(e, 'before' in to ? to.before : to.after); d.browser.moveTab(tabId, to); });
  handle(IPC.browserNavigate, async (e, [tabId, input]) => { await ownTab(e, tabId); d.browser.navigate(tabId, input); });
  // IDX-527: Settings ▸ Browser (null = the default); invalid values fall back to the defaults here too.
  handle(IPC.browserSetPrefs, (_e, [search, start]) => { d.browser.setPrefs({ searchUrl: resolveSearchTemplate(search), startUrl: resolveStartUrl(start) }); });
  handle(IPC.browserClearRecent, (e, [projectId]) => { own(e, projectId); d.browser.clearRecent(projectId); });
  handle(IPC.browserBack, async (e, [tabId]) => { await ownTab(e, tabId); d.browser.back(tabId); });
  handle(IPC.browserForward, async (e, [tabId]) => { await ownTab(e, tabId); d.browser.forward(tabId); });
  handle(IPC.browserReload, async (e, [tabId]) => { await ownTab(e, tabId); d.browser.reload(tabId); });
  handle(IPC.browserCapture, async (e, [tabId]) => { await ownTab(e, tabId); return d.captureTab(tabId); });
  handle(IPC.browserCaptureFull, async (e, [tabId]) => { await ownTab(e, tabId); return d.captureFullTab ? d.captureFullTab(tabId) : null; });
  handle(IPC.browserSnapshot, async (e, [tabId]) => { await ownTab(e, tabId); return d.browser.still(tabId); });
  handle(IPC.browserAnnotate, async (e, [tabId, op]) => { await ownTab(e, tabId); return d.browser.annotate(tabId, op); });
  handle(IPC.browserAnnotateShot, async (e, [tabId, view]) => { await ownTab(e, tabId); return d.annotateShot ? d.annotateShot(tabId, view) : null; });
  handle(IPC.browserSelection, async (e, [tabId]) => { await ownTab(e, tabId); return d.browser.selectionOf(tabId); });
  handle(IPC.browserConsole, async (e, [tabId]) => { await ownTab(e, tabId); return d.browser.consoleOf(tabId); });
  handle(IPC.browserSetTabPanel, async (e, [tabId, rect]) => {
    const windowId = who(e);
    // IDX-1899: the file viewer's page sits in the project's own window.
    if (rect !== null && d.browser.isViewer(tabId)) await ownTab(e, tabId);
    else if (rect !== null) {
      // Only the view window the host placed this tab in may show it there.
      if (!d.browserViewWindow || (await d.browserViewWindow(tabId)) !== windowId) throw new Error(`browser tab ${tabId} is not popped out into this window`);
    }
    d.browser.setTabPanel(windowId, tabId, rect);
  });
  handle(IPC.browserCommand, async (e, [tabId, cmd]) => {
    await ownTab(e, tabId);
    if (cmd.type === 'openIn') {
      const url = d.browser.list(d.browser.projectOf(tabId) ?? '').find((t) => t.id === tabId)?.url ?? '';
      if (!isSafeExternalUrl(url)) return;
      if (cmd.app === 'chrome' && d.openInChrome) await d.openInChrome(url);
      else await d.openExternal(url);
      return;
    }
    d.browser.command(tabId, cmd);
  });
  handle(IPC.browserDevServers, (e, [projectId]) => { own(e, projectId); return d.devServers ? d.devServers(projectId) : []; });
  handle(IPC.browserStopDevServer, async (e, [projectId, pid]) => { own(e, projectId); return d.stopDevServer ? d.stopDevServer(projectId, pid) : { ok: false as const, reason: 'not-listed' as const }; });
  // IDX-658: the project's Reports list (Browser panel); removing one keeps the file.
  handle(IPC.browserReports, (e, [projectId]) => { own(e, projectId); return d.reports ? d.reports.list(projectId) : []; });
  handle(IPC.browserRemoveReport, (e, [projectId, path]) => { own(e, projectId); d.reports?.remove(projectId, path); });

  const quick = d.quick;
  if (quick) {
    const panel = (e: SenderEvent): void => { if (who(e) !== QUICK_ENTRY.windowId) throw new Error('only the Quick entry panel may do this'); };
    handle(IPC.quickSummon, (e) => { who(e); quick.summon(); });
    handle(IPC.quickKeyState, (e) => { who(e); return quick.state(); });
    handle(IPC.quickHide, (e) => { panel(e); quick.hide(); });
    handle(IPC.quickOpen, (e, [t]) => { panel(e); quick.open(t); });
    handle(IPC.quickPassClicks, (e, [on]) => { panel(e); quick.passClicks(on); });
    handle(IPC.quickNotStarted, (e) => { panel(e); quick.notStarted(); });
  }
  handle(IPC.reminderSet, (e, [r]) => { who(e); return d.reminders ? d.reminders.set(r) : false; });
  handle(IPC.reminderCancel, (e, [key]) => { who(e); d.reminders?.cancel(key); });
  handle(IPC.attentionReport, (e, [ids]) => { d.attention?.report(who(e), ids); });
  handle(IPC.openExternal, async (e, [url]) => {
    who(e);
    if (!isSafeExternalUrl(url)) return false;
    await d.openExternal(url);
    return true;
  });
  handle(IPC.pickFolder, (e, [opts]) => d.pickFolder(who(e), opts));
  handle(IPC.saveTextFile, (e, [a]) => d.saveTextFile(who(e), a.suggestedName, a.text));
  handle(IPC.pasteLastScreenshot, (e) => { who(e); return d.lastScreenshot(); });
  handle(IPC.saveClipboardImage, (e) => { who(e); return d.saveClipboardImage(); });
  handle(IPC.prepareAttachments, (e, [paths]) => { who(e); return d.prepareAttachments(paths); });
  handle(IPC.revealInFinder, (e, [absPath]) => { who(e); d.revealInFinder(absPath); });
  handle(IPC.copyFileToClipboard, (e, [absPath, as]) => { who(e); return d.copyFileToClipboard(absPath, as); });
  handle(IPC.openInEditor, (e, [absPath, editor]) => { who(e); return d.openInEditor(absPath, editor); });
  handle(IPC.readMarkdown, (e, [absPath]) => { who(e); return d.readMarkdown(absPath); });
  handle(IPC.viewFile, (e, [absPath]) => { who(e); return d.viewFile(absPath); });
  handle(IPC.fileThumbnail, (e, [absPath]) => { who(e); return d.fileThumbnail(absPath); });
  handle(IPC.pathInfo, (e, [paths]) => { who(e); return d.pathInfo(paths); });
  handle(IPC.listEditors, (e) => { who(e); return d.listEditors(); });
  handle(IPC.openRuntimeLicences, (e) => { who(e); return d.openRuntimeLicences(); });
  handle(IPC.secretsReset, (e) => { who(e); return d.resetSavedKeys(); });
  const perms = d.permissions;
  if (perms) {
    handle(IPC.permList, (e) => { who(e); return perms.list(); });
    handle(IPC.permGrant, (e, [id]) => { who(e); return perms.grant(id); });
    handle(IPC.permOpenPane, (e, [id]) => { who(e); return perms.openPane(id); });
  }
  const removal = async (): Promise<DataRemoval> =>
    d.dataRemoval ?? (await import('../uninstall/electron-data-removal')).electronDataRemoval(d.log);
  const restartSilent = d.restartSilentHost;
  if (restartSilent) handle(IPC.hostRestartSilent, (e) => { who(e); return restartSilent(); });
  const recovery = d.recovery;
  if (recovery) {
    handle(IPC.recoveryRun, (e, [action, name]) => { who(e); return recovery.run(action, name); });
    handle(IPC.dbRestore, (e, [name]) => { who(e); return recovery.restoreBackup(name); });
  }
  handle(IPC.dataPlan, async (e) => { who(e); return (await removal()).plan(); });
  handle(IPC.dataRemoveAll, async (e) => { who(e); return (await removal()).removeAllAndQuit(); });
  // A check from About / Retry is the user's: it runs even when an update is ready, and answers in the status (no dialog).
  handle(IPC.updateCheck, (e) => { who(e); d.updater.check({ manual: true, quiet: true }); });
  handle(IPC.updateInstall, (e, args) => { who(e); return d.updater.install(args[0]?.confirmed === true ? { confirmed: true } : undefined); });
  handle(IPC.updateArm, (e, args) => { who(e); d.updater.arm(args[0]); });
  handle(IPC.updateSkip, (e) => { who(e); d.updater.skip(); });
  handle(IPC.updateGetStatus, (e) => { who(e); return d.updater.getStatus(); });
  const nightly = d.nightly;
  if (nightly) {
    handle(IPC.nightlyInfo, (e) => { who(e); return nightly.info(); });
    handle(IPC.nightlyRun, (e, [action]) => { who(e); return nightly.run(action); });
  }
  const rollback = d.rollback;
  if (rollback) {
    handle(IPC.rollbackInfo, (e) => { who(e); return rollback.info(); });
    handle(IPC.rollbackInstall, (e, [version]) => { who(e); return rollback.install(version); });
    handle(IPC.rollbackOpenDmg, (e, [version]) => { who(e); return rollback.openDmg(version); });
    handle(IPC.rollbackRestoreAndQuit, (e, [version]) => { who(e); return rollback.restoreAndQuit(version); });
  }

  const obs = d.obs;
  if (obs) {
    handle(IPC.obsDiagnostics, (e) => { who(e); return obs.diagnostics(); });
    handle(IPC.obsClearErrors, (e) => { who(e); obs.clearErrors(); });
    handle(IPC.obsStartup, (e) => { who(e); return obs.startupMs(); });
    handle(IPC.obsBundlePreview, (e, [note]) => { who(e); return obs.bundlePreview(note); });
    handle(IPC.obsBundleSave, (e, [note]) => { who(e); return obs.bundleSave(note); });
    handle(IPC.obsRevealLogs, (e) => { who(e); obs.revealLogs(); });
    handle(IPC.obsReadLog, (e, [name]) => { who(e); return obs.readLog(name); });
    safeOn(IPC.obsReport, (e, [r]) => { obs.report(who(e), r); });
  }

  // IDX-7: only the window that holds a project pops its views out; any window may dock or find a view.
  const views = d.views;
  if (views) {
    handle(IPC.viewPopOut, (e, [spec]) => {
      const windowId = own(e, spec.projectId);
      // A browser view may only name a tab of that same project (no taking over another project's tab).
      if (spec.kind === 'browser' && d.browser.projectOf(spec.ref.tabId ?? '') !== spec.projectId) throw new Error('browser tab is not in this project');
      return views.popOut(windowId, spec);
    });
    handle(IPC.viewDock, async (e, [viewId]) => { who(e); await views.dock(viewId); });
    handle(IPC.viewDockWindow, (e) => views.dockWindow(who(e)));
    handle(IPC.viewFocus, (e, [viewId]) => { who(e); return views.focusView(viewId); });
  }

  const hosts = d.hosts;
  if (hosts) {
    handle(IPC.hostsList, (e) => { who(e); return hosts.list(); });
    handle(IPC.hostsCurrent, (e) => hosts.current(who(e)));
    handle(IPC.hostsAddAddress, (e, [input]) => { who(e); return hosts.addAddress(input); });
    handle(IPC.hostsAddSsh, (e, [input]) => { who(e); return hosts.addSsh(input); });
    handle(IPC.hostsRemove, (e, [id]) => { who(e); return hosts.remove(id); });
    handle(IPC.hostsUse, (e, [id]) => hosts.use(who(e), id));
    handle(IPC.hostsPreview, (e, [port]) => hosts.preview(who(e), port));
  }
}

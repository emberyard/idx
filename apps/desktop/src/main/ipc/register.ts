import type { IpcMainEvent, IpcMainInvokeEvent, WebContents } from 'electron';
import type { BridgeBootstrap, EditorChoice, PanelRect, WindowPatch } from '../../shared/bridge';
import { IPC } from '../../shared/ipc';
import type { BrowserManager } from '../browser/browser-manager';
import { isSafeExternalUrl } from '../browser/url';
import type { Log } from '../log';
import type { UpdaterController } from '../updater/updater';
import type { DragCoordinator } from '../windows/drag';
import type { WindowManager } from '../windows/window-manager';

/* eslint-disable @typescript-eslint/no-explicit-any */
// The one documented `any` shim: Electron's ipcMain listener signatures use `any[]` rest args.
export interface IpcLike {
  handle(channel: string, fn: (e: IpcMainInvokeEvent, ...args: any[]) => unknown): void;
  on(channel: string, fn: (e: IpcMainEvent, ...args: any[]) => void): void;
}
/* eslint-enable @typescript-eslint/no-explicit-any */

export interface IpcDeps {
  windows: Pick<WindowManager, 'getState' | 'update' | 'moveProject' | 'openNew' | 'windowOf'>;
  drag: Pick<DragCoordinator, 'start' | 'drop' | 'end'>;
  browser: Pick<BrowserManager, 'openTab' | 'closeTab' | 'activate' | 'list' | 'navigate' | 'back' | 'forward' | 'reload' | 'setPanel' | 'projectOf'>;
  updater: Pick<UpdaterController, 'check' | 'install' | 'getStatus'>;
  showProjectMenu(windowId: string, projectId: string): void;
  openExternal(url: string): Promise<void>;
  pickFolder(windowId: string): Promise<string | null>;
  lastScreenshot(): Promise<string | null>;
  revealInFinder(absPath: string): void;
  openInEditor(absPath: string, editor: EditorChoice): Promise<boolean>;
  /** Host endpoint + app version for the preload; null if the host has never been ready. */
  bootstrap(): BridgeBootstrap | null;
  isTrusted(url: string): boolean;
  resolveWindowId(sender: WebContents): string | undefined;
  log: Log;
}

const absolutePath = (v: unknown): string => {
  if (typeof v !== 'string' || !v.startsWith('/') || v.includes('\0')) throw new Error('expected an absolute path');
  return v;
};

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
  const ownTab = (e: SenderEvent, tabId: string): void => {
    const projectId = d.browser.projectOf(tabId);
    if (projectId === undefined) throw new Error(`unknown browser tab ${tabId}`);
    own(e, projectId);
  };
  const safeOn = (channel: string, fn: (e: SenderEvent, ...args: never[]) => void): void => {
    ipc.on(channel, (e, ...args: unknown[]) => {
      try { fn(e as unknown as SenderEvent, ...(args as never[])); } catch (err) { d.log('warn', `${channel}: ${String(err)}`); }
    });
  };
  const handle = (channel: string, fn: (e: SenderEvent, ...args: never[]) => unknown): void => {
    ipc.handle(channel, (e, ...args: unknown[]) => fn(e as unknown as SenderEvent, ...(args as never[])));
  };

  // Synchronous, once per preload. Must always set returnValue or the renderer blocks.
  ipc.on(IPC.bootstrap, (e) => {
    const ev = e as unknown as SenderEvent;
    try {
      who(ev);
      ev.returnValue = d.bootstrap();
    } catch (err) {
      d.log('warn', `${IPC.bootstrap}: ${String(err)}`);
      ev.returnValue = null;
    }
  });

  handle(IPC.windowGetState, (e) => d.windows.getState(who(e)) ?? null);
  handle(IPC.windowUpdate, (e, patch: WindowPatch) => { d.windows.update(who(e), patch); });
  handle(IPC.windowMoveProject, (e, projectId: string, to: string) => { who(e); return d.windows.moveProject(projectId, to); });
  handle(IPC.windowOpenNew, (e, projectIds: string[] | undefined) => { who(e); return d.windows.openNew(projectIds ?? []); });
  handle(IPC.windowProjectMenu, (e, projectId: string) => { d.showProjectMenu(own(e, projectId), projectId); });

  safeOn(IPC.dragStart, (e, projectId: string) => { d.drag.start(own(e, projectId), projectId); });
  safeOn(IPC.dragDrop, (e, index: number) => { d.drag.drop(who(e), Number.isInteger(index) ? index : 0); });
  safeOn(IPC.dragEnd, (e) => { d.drag.end(who(e)); });

  handle(IPC.browserOpen, (e, projectId: string, url: string | undefined) => { own(e, projectId); return d.browser.openTab(projectId, url); });
  handle(IPC.browserList, (e, projectId: string) => { own(e, projectId); return d.browser.list(projectId); });
  handle(IPC.browserSetPanel, (e, projectId: string, rect: PanelRect | null) => { d.browser.setPanel(own(e, projectId), projectId, rect); });
  handle(IPC.browserClose, (e, tabId: string) => { ownTab(e, tabId); d.browser.closeTab(tabId); });
  handle(IPC.browserActivate, (e, tabId: string) => { ownTab(e, tabId); d.browser.activate(tabId); });
  handle(IPC.browserNavigate, (e, tabId: string, input: string) => { ownTab(e, tabId); d.browser.navigate(tabId, input); });
  handle(IPC.browserBack, (e, tabId: string) => { ownTab(e, tabId); d.browser.back(tabId); });
  handle(IPC.browserForward, (e, tabId: string) => { ownTab(e, tabId); d.browser.forward(tabId); });
  handle(IPC.browserReload, (e, tabId: string) => { ownTab(e, tabId); d.browser.reload(tabId); });

  handle(IPC.openExternal, async (e, url: string) => {
    who(e);
    if (!isSafeExternalUrl(url)) return false;
    await d.openExternal(url);
    return true;
  });
  handle(IPC.pickFolder, (e) => d.pickFolder(who(e)));
  handle(IPC.pasteLastScreenshot, (e) => { who(e); return d.lastScreenshot(); });
  handle(IPC.revealInFinder, (e, absPath: unknown) => { who(e); d.revealInFinder(absolutePath(absPath)); });
  handle(IPC.openInEditor, (e, absPath: unknown, editor: unknown) => {
    who(e);
    if (editor !== 'cursor' && editor !== 'vscode' && editor !== 'default') throw new Error(`unknown editor ${String(editor)}`);
    return d.openInEditor(absolutePath(absPath), editor);
  });
  handle(IPC.updateCheck, (e) => { who(e); d.updater.check(); });
  handle(IPC.updateInstall, (e) => { who(e); return d.updater.install(); });
  handle(IPC.updateGetStatus, (e) => { who(e); return d.updater.getStatus(); });
}

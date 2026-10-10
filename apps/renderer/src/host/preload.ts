/**
 * The single adapter between the renderer and the Electron preload bridge (`window.idx`).
 * Components only ever see `IdxPreload` (via `preload()`); the bridge's real shape lives here.
 */

// ---------- Bridge mirror ----------
// MERGE: replace this block with `import type { IdxBridge, BrowserTab as BridgeTab, UpdateStatus as BridgeUpdate,
//   HostInfo } from '@idx/desktop/bridge';` (subsystem C). Mirrored so this worktree compiles alone.
type Unsubscribe = () => void;
interface HostInfo { url: string; port: number; token: string }
interface BridgeTab {
  id: string; projectId: string; url: string; title: string;
  isLoading: boolean; canGoBack: boolean; canGoForward: boolean; active: boolean;
}
type BridgeUpdate =
  | { phase: 'idle' } | { phase: 'disabled'; reason: 'dev' } | { phase: 'checking' }
  | { phase: 'available'; version: string } | { phase: 'downloading'; percent: number }
  | { phase: 'ready'; version: string } | { phase: 'installing'; version: string }
  | { phase: 'error'; message: string };
type MoveOutcome = { ok: true; windowId: string } | { ok: false; reason: string };
export type MenuCommand =
  | 'new-session' | 'open-project' | 'settings' | 'close-tab' | 'paste-last-screenshot'
  | 'command-palette' | 'toggle-sidebar' | 'next-needs-you'
  | 'select-project-1' | 'select-project-2' | 'select-project-3' | 'select-project-4' | 'select-project-5'
  | 'select-project-6' | 'select-project-7' | 'select-project-8' | 'select-project-9';
export interface IdxBridge {
  readonly hostUrl: string;
  readonly hostPort: number;
  readonly hostToken: string;
  readonly appVersion: string;
  readonly windowId: string;
  readonly platform: string;
  onHost(cb: (host: HostInfo) => void): Unsubscribe;
  readonly window: {
    moveProject(projectId: string, to: string | 'new'): Promise<MoveOutcome>;
    showProjectMenu(projectId: string): Promise<void>;
  };
  readonly drag: {
    start(projectId: string): void;
    drop(index: number): void;
    end(): void;
    onActive(cb: (active: { projectId: string } | null) => void): Unsubscribe;
  };
  readonly browser: {
    open(projectId: string, url?: string): Promise<string>;
    close(tabId: string): Promise<void>;
    activate(tabId: string): Promise<void>;
    list(projectId: string): Promise<BridgeTab[]>;
    navigate(tabId: string, input: string): Promise<void>;
    back(tabId: string): Promise<void>;
    forward(tabId: string): Promise<void>;
    reload(tabId: string): Promise<void>;
    setPanel(projectId: string, rect: { x: number; y: number; width: number; height: number } | null): Promise<void>;
    onTabs(cb: (e: { projectId: string; tabs: BridgeTab[] }) => void): Unsubscribe;
  };
  readonly shell: {
    openExternal(url: string): Promise<boolean>;
    pickFolder(): Promise<string | null>;
    pasteLastScreenshot(): Promise<string | null>;
  };
  readonly update: {
    check(): Promise<void>;
    install(): Promise<void>;
    onStatus(cb: (s: BridgeUpdate) => void): Unsubscribe;
  };
  onMenuCommand(cb: (command: MenuCommand) => void): Unsubscribe;
  onFocusSession(cb: (target: { projectId: string; sessionId: string }) => void): Unsubscribe;
}

// ---------- Renderer-facing contract ----------
export interface Bounds { x: number; y: number; width: number; height: number }
export type MoveTarget =
  | { kind: 'new-window'; screenX: number; screenY: number }
  | { kind: 'window'; windowId: string; index: number };
export interface BrowserTab { id: string; url: string; title: string; active: boolean }
export interface BrowserState { tabs: BrowserTab[]; canGoBack: boolean; canGoForward: boolean; loading: boolean }
export type UpdateStatus =
  | { state: 'idle' | 'checking' | 'none' }
  | { state: 'available' | 'downloading'; version: string }
  | { state: 'ready'; version: string }
  | { state: 'error'; message: string };

export interface IdxPreload {
  windowId: string;
  hostPort: number;
  hostToken: string | null;
  appVersion: string;
  moveProject(projectId: string, target: MoveTarget): Promise<void>;
  openExternal(url: string): Promise<void>;
  revealInFinder(absPath: string): Promise<void>;
  openInEditor(absPath: string, editor: 'cursor'): Promise<void>;
  pickFolder(): Promise<string | null>;
  pasteLastScreenshot(): Promise<string | null>;
  saveClipboardImage(data: ArrayBuffer, mime: string): Promise<string>;
  pathForFile(file: File): string;
  /** Cross-window project drag (main tracks the OS cursor). */
  drag: { start(projectId: string): void; drop(index: number): void; end(): void };
  onMenuCommand(cb: (command: MenuCommand) => void): () => void;
  onFocusSession(cb: (target: { projectId: string; sessionId: string }) => void): () => void;
  browser: {
    show(projectId: string, bounds: Bounds): void;
    setBounds(projectId: string, bounds: Bounds): void;
    hide(projectId: string): void;
    navigate(projectId: string, url: string): void;
    back(projectId: string): void;
    forward(projectId: string): void;
    reload(projectId: string): void;
    newTab(projectId: string, url?: string): void;
    selectTab(projectId: string, tabId: string): void;
    closeTab(projectId: string, tabId: string): void;
    onState(projectId: string, cb: (s: BrowserState) => void): () => void;
  };
  update: {
    check(): Promise<void>;
    install(): void;
    onStatus(cb: (s: UpdateStatus) => void): () => void;
  };
}

export function updateFromBridge(s: BridgeUpdate): UpdateStatus {
  switch (s.phase) {
    case 'idle': case 'disabled': return { state: 'idle' };
    case 'checking': return { state: 'checking' };
    case 'available': return { state: 'available', version: s.version };
    case 'downloading': return { state: 'downloading', version: '' };
    case 'ready': case 'installing': return { state: 'ready', version: s.version };
    case 'error': return { state: 'error', message: s.message };
  }
}

const toState = (tabs: BridgeTab[]): BrowserState => {
  const active = tabs.find((t) => t.active);
  return {
    tabs: tabs.map(({ id, url, title, active: a }) => ({ id, url, title, active: a })),
    canGoBack: active?.canGoBack ?? false,
    canGoForward: active?.canGoForward ?? false,
    loading: active?.isLoading ?? false,
  };
};

/** Encode an absolute path as a file:// URL (Finder reveal / editor deep links). */
const fileHref = (abs: string) => `file://${abs.split('/').map(encodeURIComponent).join('/')}`;

export function adaptBridge(b: IdxBridge): IdxPreload {
  const tabsByProject = new Map<string, BridgeTab[]>();
  b.browser.onTabs((e) => tabsByProject.set(e.projectId, e.tabs));
  const activeTab = (projectId: string) => tabsByProject.get(projectId)?.find((t) => t.active)?.id;
  const onActive = (projectId: string, fn: (tabId: string) => Promise<void>) => {
    const id = activeTab(projectId);
    if (id) void fn(id);
  };
  const show = (projectId: string, bounds: Bounds) => {
    void b.browser.setPanel(projectId, bounds).then(async () => {
      const tabs = await b.browser.list(projectId);
      tabsByProject.set(projectId, tabs);
      if (tabs.length === 0) await b.browser.open(projectId);
    });
  };
  return {
    windowId: b.windowId,
    hostPort: b.hostPort,
    hostToken: b.hostToken,
    appVersion: b.appVersion,
    async moveProject(projectId, target) {
      await b.window.moveProject(projectId, target.kind === 'new-window' ? 'new' : target.windowId);
    },
    async openExternal(url) { await b.shell.openExternal(url); },
    // GAP(C): no reveal API on the bridge; opening the parent folder is the closest equivalent.
    async revealInFinder(abs) { await b.shell.openExternal(fileHref(abs.slice(0, abs.lastIndexOf('/')) || '/')); },
    // GAP(C): no editor API; Cursor registers the `cursor://file/<path>` deep link.
    async openInEditor(abs) { await b.shell.openExternal(`cursor://file${abs.split('/').map(encodeURIComponent).join('/')}`); },
    pickFolder: () => b.shell.pickFolder(),
    pasteLastScreenshot: () => b.shell.pasteLastScreenshot(),
    // GAP(C): no clipboard-image save on the bridge yet; callers treat a rejection as "not supported".
    saveClipboardImage: () => Promise.reject(new Error('Pasting images from the clipboard is not available yet')),
    // GAP(C): webUtils.getPathForFile is not exposed; dropped files without a path are skipped.
    pathForFile: (file) => (file as File & { path?: string }).path ?? '',
    drag: { start: (id) => b.drag.start(id), drop: (i) => b.drag.drop(i), end: () => b.drag.end() },
    onMenuCommand: (cb) => b.onMenuCommand(cb),
    onFocusSession: (cb) => b.onFocusSession(cb),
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
      selectTab: (_p, tabId) => void b.browser.activate(tabId),
      closeTab: (_p, tabId) => void b.browser.close(tabId),
      onState: (projectId, cb) => {
        void b.browser.list(projectId).then((tabs) => { tabsByProject.set(projectId, tabs); cb(toState(tabs)); });
        return b.browser.onTabs((e) => { if (e.projectId === projectId) cb(toState(e.tabs)); });
      },
    },
    update: {
      check: () => b.update.check(),
      install: () => void b.update.install(),
      onStatus: (cb) => b.update.onStatus((s) => cb(updateFromBridge(s))),
    },
  };
}

let adapted: IdxPreload | null = null;
let override: IdxPreload | null = null;

export function preload(): IdxPreload {
  if (override) return override;
  adapted ??= adaptBridge((window as unknown as { idx: IdxBridge }).idx);
  return adapted;
}

/** Tests install a mock adapter (see src/test/preloadMock.ts). */
export function setPreloadForTests(p: IdxPreload | null): void {
  override = p;
}

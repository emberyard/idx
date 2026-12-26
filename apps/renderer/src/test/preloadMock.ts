import type { EditorId, NightlyAction, NightlyInfo } from '#config';
import type { BundlePreview, BundleSaveResult, DataPlan, MainDiagnostics, MarkdownRead, PathInfo, PreparedAttachment } from '@idx/desktop/bridge';
import type { RecoveryReport } from '@idx/protocol/config-db-safety';
import { vi } from 'vitest';
import { setPreloadForTests, type IdxPreload } from '../host/preload';

export function createPreloadMock(): IdxPreload {
  return {
    windowId: 'w1', windowKind: 'project',
    views: {
      popOut: vi.fn(async () => ({ ok: true as const, windowId: 'vw1', existing: false })),
      dock: vi.fn(async () => {}),
      dockThisWindow: vi.fn(async () => {}),
      focus: vi.fn(async () => true),
      onDocked: vi.fn(() => () => {}),
    },
    hostReady: true, hostPort: 4100, hostToken: null, appVersion: '0.1.0-test', productName: 'IDX',
    moveProject: vi.fn(async () => {}),
    moveToOtherDisplay: vi.fn(async () => ({ ok: true, windowId: 'w2' })),
    reattach: vi.fn(async () => {}),
    focusProjectElsewhere: vi.fn(async () => false),
    openPlace: vi.fn(async () => ({ here: true })),
    newWindow: vi.fn(async () => {}),
    setWindowLocked: vi.fn(async () => true),
    setDisplayZoom: vi.fn(async (f: number) => f),
    setThemePreference: vi.fn(async () => {}),
    listWindows: vi.fn(async () => []),
    onUnlockPrompt: vi.fn(() => () => {}),
    windowButtons: { current: vi.fn(async () => true), onChange: vi.fn(() => () => {}) },
    reopenClosedWindow: vi.fn(async () => false),
    closeThisWindow: vi.fn(),
    openExternal: vi.fn(async () => {}),
    setReminder: vi.fn(async () => true),
    cancelReminder: vi.fn(async () => {}),
    reportNeedsYou: vi.fn(),
    revealInFinder: vi.fn(async () => {}),
    copyFileToClipboard: vi.fn(async () => ({ ok: true as const })),
    openInEditor: vi.fn(async () => true),
    // ticket 634: null = "this main cannot check" (the files.tree fallback); tests that need real answers override it.
    pathInfo: vi.fn(async (): Promise<(PathInfo | null)[] | null> => null),
    viewFile: vi.fn(async () => undefined),
    readMarkdown: vi.fn(async (): Promise<MarkdownRead | null> => null),
    fileThumbnail: vi.fn(async (): Promise<string | null> => null),
    listEditors: vi.fn(async (): Promise<EditorId[]> => ['cursor']),
    openRuntimeLicences: vi.fn(async () => true),
    permissions: {
      list: vi.fn(async () => []), grant: vi.fn(async (id: string) => ({ id, status: 'granted' as const })), openPane: vi.fn(async () => true),
    },
    recovery: { current: null as RecoveryReport | null, onChange: vi.fn((_cb: (r: RecoveryReport | null) => void) => () => {}), run: vi.fn(async (_a: string, _n?: string): Promise<{ ok: true } | { ok: false; message: string }> => ({ ok: true })) },
    restoreBackup: vi.fn(async (): Promise<{ ok: true } | { ok: false; cancelled?: true; message: string }> => ({ ok: true })),
    resetSavedKeys: vi.fn(async (): Promise<{ ok: true } | { ok: false; message: string }> => ({ ok: true })),
    dataPlan: vi.fn(async (): Promise<DataPlan> => ({
      productName: 'IDX',
      paths: [
        { path: '/Users/r/Library/Application Support/IDX', label: 'Data folder: chats, files of chats with no project, settings, logs, browser data', exists: true },
        { path: '/Users/r/Library/Preferences/dev.emberyard.idx.plist', label: 'Preferences', exists: true },
        { path: '/Users/r/Library/Caches/@idxdesktop-updater', label: 'Downloaded updates', exists: false },
      ],
      keychain: { service: 'IDX Safe Storage', account: 'IDX Key' },
    })),
    removeAllData: vi.fn(async (): Promise<{ ok: true } | { ok: false; message: string }> => ({ ok: true })),
    pickFolder: vi.fn(async () => null),
    saveTextFile: vi.fn(async (name: string) => ({ ok: true as const, path: `/Users/r/Desktop/${name}` })),
    pasteLastScreenshot: vi.fn(async () => null),
    saveClipboardImage: vi.fn(async () => '/tmp/idx/paste-1.png'),
    // Every path exists and is sent as is; directories are paths ending in '/'; tests override for refusals.
    prepareAttachments: vi.fn(async (paths: readonly string[]): Promise<PreparedAttachment[]> => paths.map((p) => (
      p.endsWith('/') ? { path: p, ok: true, kind: 'dir', sendPath: p.replace(/\/$/, ''), size: 0 }
        : { path: p, ok: true, kind: /\.(png|jpe?g|gif|webp|heic)$/i.test(p) ? 'image' : 'file', sendPath: p, size: 1 }))),
    pathForFile: vi.fn(() => ''),
    drag: { start: vi.fn(), drop: vi.fn(), end: vi.fn() },
    persistWindow: vi.fn(async () => {}),
    onWindowState: vi.fn(() => () => {}),
    onHost: vi.fn(() => () => {}),
    onMenuCommand: vi.fn(() => () => {}),
    onFocusSession: vi.fn(() => () => {}),
    onKeepAwake: vi.fn(() => () => {}),
    onNewChatIn: vi.fn(() => () => {}),
    onBrowserShow: vi.fn(() => () => {}),
    browser: {
      show: vi.fn(), setBounds: vi.fn(), hide: vi.fn(), navigate: vi.fn(), back: vi.fn(),
      forward: vi.fn(), reload: vi.fn(), newTab: vi.fn(), selectTab: vi.fn(), closeTab: vi.fn(), moveTab: vi.fn(),
      onState: vi.fn(() => () => {}),
      capture: vi.fn(async (): Promise<string | null> => null),
      placeTab: vi.fn(), command: vi.fn(async () => {}), console: vi.fn(async () => []), selection: vi.fn(async () => ''), annotate: vi.fn(async () => ({ alive: true, pick: null })), annotateShot: vi.fn(async () => null),
      captureFull: vi.fn(async (): Promise<string | null> => null), captureTab: vi.fn(async (): Promise<string | null> => null), snapshot: vi.fn(async () => null), openTab: vi.fn(async (): Promise<string | null> => null), openViewer: vi.fn(async (): Promise<string | null> => null),
      navigateTab: vi.fn(), setPrefs: vi.fn(), backTab: vi.fn(), forwardTab: vi.fn(), reloadTab: vi.fn(), clearRecent: vi.fn(),
      devServers: vi.fn(async () => []), stopDevServer: vi.fn(async () => ({ ok: true as const, stopped: 1, forced: 0 })), onDevServers: vi.fn(() => () => {}), onUi: vi.fn(() => () => {}),
      reports: vi.fn(async () => []), onReports: vi.fn(() => () => {}), removeReport: vi.fn(),
    },
    obs: {
      diagnostics: vi.fn(async (): Promise<MainDiagnostics> => ({
        app: { name: 'IDX', version: '0.1.0-test', flavor: 'dev', packaged: false },
        runtime: { electron: '44.7.0', chrome: '150.0', node: '24.1.0', v8: '15.0' },
        os: { platform: 'darwin', release: '25.5.0', arch: 'arm64' },
        dataDir: '~/Library/Application Support/IDX',
        main: { pid: 10, uptimeMs: 60_000, rssBytes: 200 * 1024 * 1024 },
        host: { pid: 11, restarts: 1, lastDown: { ts: 1, reason: 'exit code=null signal=SIGSEGV' } },
        startupMs: 730,
        disk: { totalBytes: 50 * 1024 * 1024, parts: [{ label: 'Database', bytes: 40 * 1024 * 1024 }, { label: 'Logs', bytes: 10 * 1024 * 1024 }] },
        crashDumps: 0,
        logs: [{ name: 'main.jsonl', bytes: 2048 }],
        errorsThisWeek: 2,
        errors: [{ id: 'e1', ts: 1_000, count: 2, version: '0.1.0-test', component: 'host', kind: 'exit', message: 'IDX in the background stopped (exit code=null signal=SIGSEGV); restarting', context: { pid: 11 } }],
      })),
      clearErrors: vi.fn(async () => {}),
      startupMs: vi.fn(async () => null),
      bundlePreview: vi.fn(async (): Promise<BundlePreview> => ({ fileName: 'IDX-diagnostics-20261013-050709.zip', totalBytes: 30, files: [{ name: 'manifest.json', bytes: 10, preview: '{"app":"IDX"}' }, { name: 'errors.json', bytes: 20, preview: '[]' }] })),
      bundleSave: vi.fn(async (): Promise<BundleSaveResult> => ({ ok: true, path: '/Users/r/Downloads/IDX-diagnostics-20261013-050709.zip' })),
      revealLogs: vi.fn(async () => {}),
      readLog: vi.fn(async (name: string) => ({ name, text: '', bytes: 0, found: true, cut: false, files: [name] })),
      report: vi.fn(),
      onNotice: vi.fn(() => () => {}),
    },
    nightly: { info: vi.fn(async (): Promise<NightlyInfo | null> => null), run: vi.fn(async (_a: NightlyAction): Promise<{ ok: true } | { ok: false; cancelled?: true; message: string }> => ({ ok: true })) },
    rollback: { info: vi.fn(async () => ({ state: 'unavailable' as const, reason: 'dev' as const, message: 'A development build does not install releases.' })), install: vi.fn(async () => ({ ok: true as const })), openDmg: vi.fn(async () => ({ ok: true as const })), restoreAndQuit: vi.fn(async () => ({ ok: true as const })), onProgress: vi.fn(() => () => {}) },
    update: { check: vi.fn(async () => {}), install: vi.fn(async () => {}), arm: vi.fn(async () => {}), skip: vi.fn(async () => {}), getStatus: vi.fn(async () => ({ state: 'idle' as const })), onStatus: vi.fn(() => () => {}) },
  };
}

let current: IdxPreload = createPreloadMock();

/** Fresh mock per test (called from setup.ts). */
export function installPreloadMock(): IdxPreload {
  current = createPreloadMock();
  setPreloadForTests(current);
  return current;
}

/** The mock the current test is using (replaces the plan's `window.idx.*` in assertions). */
export const getPreloadMock = (): IdxPreload => current;

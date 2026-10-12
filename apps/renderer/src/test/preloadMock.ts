import type { EditorId } from '#config';
import type { DataPlan, PreparedAttachment } from '@idx/desktop/bridge';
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
    focusProjectElsewhere: vi.fn(async () => false),
    newWindow: vi.fn(async () => {}),
    reopenClosedWindow: vi.fn(async () => false),
    openExternal: vi.fn(async () => {}),
    revealInFinder: vi.fn(async () => {}),
    openInEditor: vi.fn(async () => {}),
    listEditors: vi.fn(async (): Promise<EditorId[]> => ['cursor']),
    openRuntimeLicences: vi.fn(async () => true),
    resetSavedKeys: vi.fn(async (): Promise<{ ok: true } | { ok: false; message: string }> => ({ ok: true })),
    dataPlan: vi.fn(async (): Promise<DataPlan> => ({
      productName: 'IDX',
      paths: [
        { path: '/Users/r/Library/Application Support/IDX', label: 'Data folder: chats, quick chat files, settings, logs, browser data', exists: true },
        { path: '/Users/r/Library/Preferences/dev.emberyard.idx.plist', label: 'Preferences', exists: true },
        { path: '/Users/r/Library/Caches/@idxdesktop-updater', label: 'Downloaded updates', exists: false },
      ],
      keychain: { service: 'IDX Safe Storage', account: 'IDX Key' },
    })),
    removeAllData: vi.fn(async (): Promise<{ ok: true } | { ok: false; message: string }> => ({ ok: true })),
    pickFolder: vi.fn(async () => null),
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
    browser: {
      show: vi.fn(), setBounds: vi.fn(), hide: vi.fn(), navigate: vi.fn(), back: vi.fn(),
      forward: vi.fn(), reload: vi.fn(), newTab: vi.fn(), selectTab: vi.fn(), closeTab: vi.fn(),
      onState: vi.fn(() => () => {}),
      capture: vi.fn(async (): Promise<string | null> => null),
      placeTab: vi.fn(), command: vi.fn(async () => {}), console: vi.fn(async () => []),
      captureFull: vi.fn(async (): Promise<string | null> => null), captureTab: vi.fn(async (): Promise<string | null> => null),
      navigateTab: vi.fn(), backTab: vi.fn(), forwardTab: vi.fn(), reloadTab: vi.fn(),
      devServers: vi.fn(async () => []), onDevServers: vi.fn(() => () => {}), onUi: vi.fn(() => () => {}),
    },
    update: { check: vi.fn(async () => {}), install: vi.fn(async () => {}), getStatus: vi.fn(async () => ({ state: 'idle' as const })), onStatus: vi.fn(() => () => {}) },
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

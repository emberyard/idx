import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { IdxBridge } from '../shared/bridge';
import { IPC } from '../shared/ipc';

const BOOT = { host: { url: 'ws://127.0.0.1:4100/?token=t0k', port: 4100, token: 't0k' }, appVersion: '0.1.0', productName: 'IDX Dev' };

const m = vi.hoisted(() => ({
  exposed: {} as Record<string, unknown>,
  invoke: vi.fn(async (..._a: unknown[]) => undefined),
  send: vi.fn(),
  sendSync: vi.fn((..._a: unknown[]): unknown => null),
  on: vi.fn(),
  removeListener: vi.fn(),
  getPathForFile: vi.fn((_f: unknown): string => '/Users/r/Desktop/shot.png'),
}));

vi.mock('electron', () => ({
  contextBridge: { exposeInMainWorld: (k: string, v: unknown) => { m.exposed[k] = v; } },
  ipcRenderer: { invoke: m.invoke, send: m.send, sendSync: m.sendSync, on: m.on, removeListener: m.removeListener },
  webUtils: { getPathForFile: m.getPathForFile },
}));

const baseArgv = [...process.argv];

beforeEach(() => {
  vi.resetModules();
  for (const k of Object.keys(m.exposed)) delete m.exposed[k];
  process.argv = [...baseArgv, '--idx-window-id=w1'];
  m.sendSync.mockImplementation(() => BOOT);
});
afterEach(() => { process.argv = baseArgv; vi.clearAllMocks(); });

const load = async (): Promise<IdxBridge> => { await import('./index'); return m.exposed['idx'] as IdxBridge; };

describe('preload', () => {
  it('exposes host info and version from the sync bootstrap, window id from argv', async () => {
    const b = await load();
    expect(m.sendSync).toHaveBeenCalledWith(IPC.bootstrap);
    expect([b.hostUrl, b.hostPort, b.hostToken, b.appVersion, b.windowId, b.hostReady, b.productName]).toEqual([BOOT.host.url, 4100, 't0k', '0.1.0', 'w1', true, 'IDX Dev']);
  });

  it('loads while the host is still booting (IDX-30): hostReady false, endpoint arrives later via onHost', async () => {
    m.sendSync.mockImplementation(() => ({ host: null, appVersion: '0.1.0', productName: 'IDX' }));
    const b = await load();
    expect([b.hostReady, b.hostPort, b.hostToken, b.hostUrl, b.appVersion]).toEqual([false, 0, '', '', '0.1.0']);
  });

  it('maps API calls onto IPC channels', async () => {
    const b = await load();
    await b.window.moveProject('p1', 'new');
    await b.browser.setPanel('p1', { x: 1, y: 2, width: 3, height: 4 });
    await b.shell.openExternal('https://a.dev');
    await b.shell.pickFolder();
    await b.shell.pasteLastScreenshot();
    await b.shell.saveClipboardImage();
    await b.shell.revealInFinder('/p/a.ts');
    await b.shell.copyFileToClipboard?.('/p/a.png', 'image');
    await b.shell.openInEditor('/p/a.ts', 'cursor');
    await b.shell.readMarkdown?.('/n/a.md');
    await b.update.install();
    b.drag.start('p1');
    b.drag.end();
    expect(m.invoke.mock.calls).toEqual([
      [IPC.windowMoveProject, 'p1', 'new'],
      [IPC.browserSetPanel, 'p1', { x: 1, y: 2, width: 3, height: 4 }],
      [IPC.openExternal, 'https://a.dev'],
      [IPC.pickFolder],
      [IPC.pasteLastScreenshot],
      [IPC.saveClipboardImage],
      [IPC.revealInFinder, '/p/a.ts'],
      [IPC.copyFileToClipboard, '/p/a.png', 'image'],
      [IPC.openInEditor, '/p/a.ts', 'cursor'],
      [IPC.readMarkdown, '/n/a.md'],
      [IPC.updateInstall],
    ]);
    expect(m.send.mock.calls).toEqual([[IPC.dragStart, 'p1'], [IPC.dragEnd]]);
    expect(b.shell.previewUrl('/p/a b.png')).toBe('idx-file://local/p/a%20b.png');
  });

  it('subscriptions strip the event and can unsubscribe', async () => {
    const b = await load();
    const cb = vi.fn();
    const off = b.onHost(cb);
    const [channel, listener] = m.on.mock.calls.find(([c]) => c === IPC.hostChanged) as [string, (e: unknown, p: unknown) => void];
    expect(channel).toBe(IPC.hostChanged);
    listener({ sender: 'x' }, { url: 'u', port: 4200, token: 'n' });
    expect(cb).toHaveBeenCalledWith({ url: 'u', port: 4200, token: 'n' });
    off();
    listener({ sender: 'x' }, { url: 'u2', port: 4300, token: 'm' });
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it('Polish A: a host endpoint that arrives before the app subscribes is handed to it (no stuck "Starting…")', async () => {
    m.sendSync.mockImplementation(() => ({ host: null, appVersion: '0.1.0', productName: 'IDX' }));
    const b = await load();
    const [, listener] = m.on.mock.calls.find(([c]) => c === IPC.hostChanged) as [string, (e: unknown, p: unknown) => void];
    listener({}, { url: 'u', port: 4200, token: 'n' }); // main's one message, before React mounted
    const cb = vi.fn();
    b.onHost(cb);
    await new Promise((r) => { setTimeout(r, 0); });
    expect(cb).toHaveBeenCalledWith({ url: 'u', port: 4200, token: 'n' });
  });

  it('holds a menu command that arrives before the app subscribes (IDX-41)', async () => {
    const b = await load();
    const [, listener] = m.on.mock.calls.find(([c]) => c === IPC.menuCommand) as [string, (e: unknown, p: unknown) => void];
    listener({}, 'open-settings');
    const cb = vi.fn();
    b.onMenuCommand(cb);
    await new Promise((r) => { setTimeout(r, 0); }); // the backlog flushes on the next task
    listener({}, 'new-chat');
    expect(cb.mock.calls.map(([c]) => c)).toEqual(['open-settings', 'new-chat']);
  });

  it('refuses to load without a window id', async () => {
    process.argv = [...baseArgv];
    await expect(import('./index')).rejects.toThrow(/missing --idx-window-id/);
  });

  it('refuses to load when main denies the bootstrap', async () => {
    m.sendSync.mockImplementation(() => null);
    await expect(import('./index')).rejects.toThrow(/bootstrap/);
  });
  it('pathForFile resolves a dropped File via webUtils (sync, no IPC) and never throws', async () => {
    const b = await load();
    const file = { name: 'shot.png' } as unknown as File;
    expect(b.shell.pathForFile(file)).toBe('/Users/r/Desktop/shot.png');
    expect(m.getPathForFile).toHaveBeenCalledWith(file);
    m.getPathForFile.mockImplementationOnce(() => { throw new Error('not a File'); });
    expect(b.shell.pathForFile(file)).toBe('');
    expect(m.invoke).not.toHaveBeenCalled();
  });
});

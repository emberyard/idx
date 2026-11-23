import { expect, it, vi } from 'vitest';
import { adaptBridge, type IdxBridge } from './preload';

function bridge() {
  let tabsCb: (e: { projectId: string; tabs: unknown[] }) => void = () => {};
  let updCb: (s: unknown) => void = () => {};
  const b = {
    hostUrl: 'ws://x', hostPort: 1, hostToken: 't', appVersion: '1', windowId: 'w1', platform: 'darwin',
    onHost: vi.fn(),
    window: { moveProject: vi.fn(async () => ({ ok: true, windowId: 'w2' })), showProjectMenu: vi.fn(), update: vi.fn(async () => {}), onState: vi.fn(() => () => {}) },
    drag: { start: vi.fn(), drop: vi.fn(), end: vi.fn(), onActive: vi.fn() },
    browser: {
      open: vi.fn(async () => 'tab9'), close: vi.fn(), activate: vi.fn(), list: vi.fn(async () => []),
      navigate: vi.fn(async () => {}), back: vi.fn(async () => {}), forward: vi.fn(), reload: vi.fn(),
      setPanel: vi.fn(async () => {}),
      onTabs: vi.fn((cb) => { tabsCb = cb; return () => {}; }),
    },
    shell: {
      openExternal: vi.fn(async () => true), pickFolder: vi.fn(), pasteLastScreenshot: vi.fn(),
      saveClipboardImage: vi.fn(async () => '/data/screenshots/u.png'), pathForFile: vi.fn(() => '/Users/r/a.png'),
    },
    update: { check: vi.fn(), install: vi.fn(async () => {}), getStatus: vi.fn(async (): Promise<unknown> => ({ phase: 'idle' })), onStatus: vi.fn((cb) => { updCb = cb; return () => {}; }) },
    onMenuCommand: vi.fn(), onFocusSession: vi.fn(),
  };
  return { b, tabs: (e: { projectId: string; tabs: unknown[] }) => tabsCb(e), upd: (s: unknown) => updCb(s) };
}

it('maps project moves, browser calls and update status onto the bridge', async () => {
  const { b, tabs, upd } = bridge();
  const p = adaptBridge(b as unknown as IdxBridge);
  await p.moveProject('p1', { kind: 'new-window', screenX: 0, screenY: 0 });
  expect(b.window.moveProject).toHaveBeenCalledWith('p1', 'new');
  await p.moveProject('p1', { kind: 'window', windowId: 'w2', index: 0 });
  expect(b.window.moveProject).toHaveBeenLastCalledWith('p1', 'w2');

  p.browser.navigate('p1', 'http://a');
  expect(b.browser.open).toHaveBeenCalledWith('p1', 'http://a');
  tabs({ projectId: 'p1', tabs: [{ id: 't1', projectId: 'p1', url: 'u', title: '', isLoading: false, canGoBack: true, canGoForward: false, active: true }] });
  p.browser.navigate('p1', 'http://b');
  expect(b.browser.navigate).toHaveBeenCalledWith('t1', 'http://b');
  p.browser.back('p1');
  expect(b.browser.back).toHaveBeenCalledWith('t1');
  p.browser.hide('p1');
  expect(b.browser.setPanel).toHaveBeenCalledWith('p1', null);

  const seen = vi.fn();
  p.update.onStatus(seen);
  upd({ phase: 'ready', version: '2.0.0' });
  expect(seen).toHaveBeenCalledWith({ state: 'ready', version: '2.0.0' });
  // IDX-1363: a Nightly Restart that did not install carries its reason to the pill.
  upd({ phase: 'ready', version: 'Nightly abc', applyError: 'Nightly did not close.', failedAt: 5 });
  expect(seen).toHaveBeenLastCalledWith({ state: 'ready', version: 'Nightly abc', applyError: 'Nightly did not close.', failedAt: 5 });
  // IDX-41: "nothing newer" reaches the UI as "You're up to date.", and the current status can be read on demand.
  upd({ phase: 'current' });
  expect(seen).toHaveBeenLastCalledWith({ state: 'none' });
  b.update.getStatus.mockResolvedValue({ phase: 'ready', version: '2.0.0' });
  await expect(p.update.getStatus()).resolves.toEqual({ state: 'ready', version: '2.0.0' });
});

it('persists window state through main (wire layout) with the bridge window id', async () => {
  const { b } = bridge();
  const p = adaptBridge(b as unknown as IdxBridge);
  await p.persistWindow({ projectIds: ['p1', 'p2'], activeProjectId: 'p2', layout: { sidebarOpen: false, rightPanel: { open: true, tab: 'diff' } } });
  expect(b.window.update).toHaveBeenCalledWith({
    projectIds: ['p1', 'p2'], activeProjectId: 'p2', layout: { sidebarCollapsed: true, rightPanel: 'diff', rightPanelTab: 'diff' },
  });
});

it('ticket 731: a change carries its number and the newest push seen; a pushed state brings its numbers', async () => {
  const { b } = bridge();
  const p = adaptBridge(b as unknown as IdxBridge);
  await p.persistWindow({ projectIds: ['p1'], activeProjectId: 'p1', layout: { sidebarOpen: true, rightPanel: { open: false, tab: 'files' } }, rev: 12, seenSeq: 3 });
  expect(b.window.update).toHaveBeenLastCalledWith(expect.objectContaining({ rev: 12, seenSeq: 3 }));
  await p.persistWindow({ projectIds: ['p1'], activeProjectId: 'p1', layout: { sidebarOpen: true, rightPanel: { open: false, tab: 'files' } } });
  expect(b.window.update).toHaveBeenLastCalledWith(expect.not.objectContaining({ rev: expect.anything() }));
});

it('clipboard images and dropped-file paths go through the bridge', async () => {
  const { b } = bridge();
  const p = adaptBridge(b as unknown as IdxBridge);
  expect(await p.saveClipboardImage()).toBe('/data/screenshots/u.png');
  const f = new File(['x'], 'a.png');
  expect(p.pathForFile(f)).toBe('/Users/r/a.png');
  expect(b.shell.pathForFile).toHaveBeenCalledWith(f);
});

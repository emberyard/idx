import type { EditorId } from '@idx/protocol/config';
import type { IpcMainEvent, IpcMainInvokeEvent } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { IPC } from '../../shared/ipc';
import { registerIpc, type IpcDeps, type IpcLike } from './register';

function setup() {
  const handlers = new Map<string, (e: unknown, ...a: unknown[]) => unknown>();
  const ipc: IpcLike = {
    // Test-only: plain objects stand in for Electron's event objects.
    handle: (c, fn) => { handlers.set(c, (e, ...a) => fn(e as IpcMainInvokeEvent, ...a)); },
    on: (c, fn) => { handlers.set(c, (e, ...a) => fn(e as IpcMainEvent, ...a)); },
  };
  const owners: Record<string, string> = { p1: 'w1', p2: 'w2' };
  const d: IpcDeps = {
    windows: {
      list: vi.fn(() => []), setLocked: vi.fn(() => ({ ok: true as const })),
      getState: vi.fn(() => undefined),
      update: vi.fn(),
      moveProject: vi.fn(() => ({ ok: true as const, windowId: 'w2' })),
      moveToOtherDisplay: vi.fn(() => ({ ok: true as const, windowId: 'w2' })),
      displayFor: vi.fn(() => null),
      reattach: vi.fn(() => ({ ok: true as const, windowId: 'w1' })),
      openNew: vi.fn(() => 'w9'),
      reopenClosed: vi.fn(async () => 'w7'),
      windowOf: (p: string) => owners[p],
      focusProject: vi.fn((p: string) => owners[p]),
      openPlace: vi.fn((p: string, from: string | undefined) => ({ windowId: owners[p] ?? from ?? 'w9', here: (owners[p] ?? from) === from })),
    },
    drag: { start: vi.fn(), drop: vi.fn(), end: vi.fn() },
    browser: {
      openViewer: vi.fn(() => 'v1'), isViewer: vi.fn(() => false), openTab: vi.fn(() => 't1'), closeTab: vi.fn(), activate: vi.fn(), moveTab: vi.fn(), list: vi.fn(() => []), navigate: vi.fn(), setPrefs: vi.fn(), clearRecent: vi.fn(),
      back: vi.fn(), forward: vi.fn(), reload: vi.fn(), setPanel: vi.fn(), projectOf: (t: string) => (t === 't2' ? 'p2' : 'p1'),
      state: vi.fn((projectId: string) => ({ projectId, tabs: [], recent: [] })), clearPanel: vi.fn(), onWindowFront: vi.fn(),
      setTabPanel: vi.fn(), command: vi.fn(), consoleOf: vi.fn(() => []), selectionOf: vi.fn(async () => 'picked'), still: vi.fn(async () => null), annotate: vi.fn(async () => ({ alive: true, pick: null })),
    },
    views: { popOut: vi.fn(async () => ({ ok: true as const, windowId: 'v1', existing: false })), dock: vi.fn(async () => undefined), dockWindow: vi.fn(async () => {}), focusView: vi.fn(async () => true) },
    browserViewWindow: vi.fn(async (tabId: string) => (tabId === 't2' ? 'w1' : undefined)),
    devServers: vi.fn(() => [{ url: 'http://localhost:5173', port: 5173, pid: 9, process: 'node' }]),
    updater: { check: vi.fn(), install: vi.fn(async () => {}), skip: vi.fn(), arm: vi.fn(), getStatus: vi.fn(() => ({ phase: 'idle' as const })) },
    showProjectMenu: vi.fn(),
    openExternal: vi.fn(async () => {}),
    pickFolder: vi.fn(async () => '/Users/r/code'),
    saveTextFile: vi.fn(async (_w: string, name: string) => ({ ok: true as const, path: `/Users/r/Desktop/${name}` })),
    lastScreenshot: vi.fn(async () => '/Users/r/Desktop/Screenshot.png'),
    saveClipboardImage: vi.fn(async () => '/data/screenshots/u.png'),
    prepareAttachments: vi.fn(async (paths: readonly string[]) => paths.map((p) => ({ path: p, ok: true as const, kind: 'file' as const, sendPath: p, size: 1 }))),
    revealInFinder: vi.fn(),
    copyFileToClipboard: vi.fn(async () => ({ ok: true as const })),
    openInEditor: vi.fn(async () => true),
    readMarkdown: vi.fn(async (p: string) => (p === '/n/a.md' ? { kind: 'text' as const, text: '# a' } : null)),
    viewFile: vi.fn(async () => null),
    fileThumbnail: vi.fn(async (p: string) => (p === '/n/a.pdf' ? 'data:image/png;base64,AA' : null)),
    pathInfo: vi.fn(async (paths: readonly string[]) => paths.map((p) => (p === '/p/a.ts' ? { abs: p, kind: 'file' as const, size: 3 } : null))),
    listEditors: vi.fn(async (): Promise<EditorId[]> => ['cursor', 'zed']),
    openRuntimeLicences: vi.fn(async () => true),
    resetSavedKeys: vi.fn(async () => ({ ok: true as const })),
    dataRemoval: {
      plan: vi.fn(() => ({ productName: 'IDX', paths: [{ path: '/Users/r/Library/Application Support/IDX', label: 'Data folder', exists: true }], keychain: { service: 'IDX Safe Storage', account: 'IDX Key' } })),
      removeAllAndQuit: vi.fn(() => ({ ok: true as const })),
    },
    captureTab: vi.fn(async () => '/data/screenshots/page.png'),
    bootstrap: vi.fn(() => ({ host: { url: 'ws://127.0.0.1:4100/?token=t', port: 4100, token: 't' }, appVersion: '0.1.0', productName: 'IDX' })),
    isTrusted: (url) => url.startsWith('http://localhost:5173'),
    resolveWindowId: () => 'w1',
    log: vi.fn(),
  };
  registerIpc(ipc, d);
  const ev = (url = 'http://localhost:5173/'): { sender: object; senderFrame: { url: string }; returnValue?: unknown } => ({ sender: {}, senderFrame: { url } });
  const call = (channel: string, e: unknown, ...args: unknown[]) => handlers.get(channel)!(e, ...args);
  return { d, call, ev };
}

describe('registerIpc', () => {
  it('rejects untrusted senders', () => {
    const { call, ev } = setup();
    expect(() => call(IPC.windowGetState, ev('https://evil.dev/'))).toThrow(/untrusted/);
  });
  it('routes window calls with the sender window id', () => {
    const { d, call, ev } = setup();
    call(IPC.windowUpdate, ev(), { activeProjectId: 'p1' });
    expect(d.windows.update).toHaveBeenCalledWith('w1', { activeProjectId: 'p1' });
    expect(call(IPC.windowMoveProject, ev(), 'p1', 'new')).toEqual({ ok: true, windowId: 'w2' });
    expect(d.windows.moveProject).toHaveBeenCalledWith('p1', 'new', {});
    call(IPC.windowProjectMenu, ev(), 'p1');
    expect(d.showProjectMenu).toHaveBeenCalledWith('w1', 'p1');
  });
  it('D1: focusProject brings forward the other window holding a chat, never moves it; false when this or no window holds it', async () => {
    const { d, call, ev } = setup();
    expect(await call(IPC.windowFocusProject, ev(), 'p2')).toBe(true);
    expect(d.windows.focusProject).toHaveBeenCalledWith('p2');
    expect(await call(IPC.windowFocusProject, ev(), 'p1')).toBe(false);
    expect(await call(IPC.windowFocusProject, ev(), 'nope')).toBe(false);
    expect(d.windows.moveProject).not.toHaveBeenCalled();
  });
  it('IDX-76: openPlace passes the asking window and validated options to the one open rule', async () => {
    const { d, call, ev } = setup();
    expect(await call(IPC.windowOpenPlace, ev(), 'p2', { sessionId: 's1' })).toEqual({ windowId: 'w2', here: false });
    expect(d.windows.openPlace).toHaveBeenCalledWith('p2', 'w1', { sessionId: 's1' });
    await call(IPC.windowOpenPlace, ev(), 'p9', { newWindow: true });
    await call(IPC.windowOpenPlace, ev(), 'p8', { mode: 'bringHere' });
    expect(d.windows.openPlace).toHaveBeenLastCalledWith('p8', 'w1', { mode: 'bringHere' });
    await call(IPC.windowOpenPlace, ev(), 'p9', { newWindow: true });
    expect(d.windows.openPlace).toHaveBeenLastCalledWith('p9', 'w1', { mode: 'newWindow' });
  });
  it('IDX-53: close-self closes the asking window through main (the close button path), never another one', async () => {
    const { d, call, ev } = setup();
    const closeWindow = vi.fn();
    (d as { closeWindow?: unknown }).closeWindow = closeWindow;
    await call(IPC.windowCloseSelf, ev());
    expect(closeWindow).toHaveBeenCalledWith('w1');
  });
  it('IDX-104: newChat asks the window that holds the project to start the chat there (never the asking window)', async () => {
    const { d, call, ev } = setup();
    const newChatIn = vi.fn();
    (d as { newChatIn?: unknown }).newChatIn = newChatIn;
    expect(await call(IPC.windowOpenPlace, ev(), 'p2', { newChat: true })).toEqual({ windowId: 'w2', here: false });
    expect(newChatIn).toHaveBeenCalledWith('w2', 'p2', false);
    newChatIn.mockClear();
    await call(IPC.windowOpenPlace, ev(), 'p1', { newChat: true }); // already here: the asking window starts it itself
    expect(newChatIn).not.toHaveBeenCalled();
    await call(IPC.windowOpenPlace, ev(), 'p2', {}); // no newChat: focus only, as before
    expect(newChatIn).not.toHaveBeenCalled();
  });
  it('drag sends never throw into the main process', () => {
    const { d, call, ev } = setup();
    call(IPC.dragStart, ev(), 'p1');
    expect(d.drag.start).toHaveBeenCalledWith('w1', 'p1');
    expect(() => call(IPC.dragEnd, ev('https://evil.dev/'))).not.toThrow();
    expect(d.log).toHaveBeenCalledWith('warn', expect.stringContaining('untrusted'));
  });
  it('browser calls must target a project in the sender window', async () => {
    const { d, call, ev } = setup();
    call(IPC.browserSetPanel, ev(), 'p1', { x: 0, y: 0, width: 10, height: 10 });
    expect(d.browser.setPanel).toHaveBeenCalledWith('w1', 'p1', { x: 0, y: 0, width: 10, height: 10 });
    expect(() => call(IPC.browserSetPanel, ev(), 'p2', { x: 0, y: 0, width: 10, height: 10 })).toThrow(/not in this window/);
    (d.browserViewWindow as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);
    await expect(call(IPC.browserNavigate, ev(), 't2', 'x.dev')).rejects.toThrow(/not in this window/);
  });
  it('IDX-638: Clear recent empties only a project of the sender window', () => {
    const { d, call, ev } = setup();
    call(IPC.browserClearRecent, ev(), 'p1');
    expect(d.browser.clearRecent).toHaveBeenCalledWith('p1');
    expect(() => call(IPC.browserClearRecent, ev(), 'p2')).toThrow(/not in this window/);
    expect(d.browser.clearRecent).toHaveBeenCalledTimes(1);
  });
  it('ticket 341: moving a browser tab needs the tab (and the one it goes next to) in the sender window; a bad target is refused', async () => {
    const { d, call, ev } = setup();
    (d.browserViewWindow as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);
    await call(IPC.browserMove, ev(), 't1', { by: 1 });
    expect(d.browser.moveTab).toHaveBeenCalledWith('t1', { by: 1 });
    await expect(call(IPC.browserMove, ev(), 't1', { after: 't2' })).rejects.toThrow(/not in this window/);
    await expect(call(IPC.browserMove, ev(), 't2', { by: 1 })).rejects.toThrow(/not in this window/);
    expect(() => call(IPC.browserMove, ev(), 't1', { by: 2 })).toThrow(/invalid arguments/);
    expect(d.browser.moveTab).toHaveBeenCalledTimes(1);
  });
  it('v0.1.6: hiding the panel is always honoured from the sender window, even for a project that left it', () => {
    const { d, call, ev } = setup();
    expect(() => call(IPC.browserSetPanel, ev(), 'p2', null)).not.toThrow();
    expect(d.browser.clearPanel).toHaveBeenCalledWith('w1', 'p2');
    expect(d.browser.setPanel).not.toHaveBeenCalled();
  });
  it('v0.1.6: a new front project (new chat, Home) takes the page off screen in main', () => {
    const { d, call, ev } = setup();
    (d.windows.getState as ReturnType<typeof vi.fn>).mockReturnValue({ id: 'w1', projectIds: ['p1'], activeProjectId: null, layout: {} });
    call(IPC.windowUpdate, ev(), { activeProjectId: null });
    expect(d.browser.onWindowFront).toHaveBeenCalledWith('w1', null);
  });
  it('IDX-65: a popped-out tab is driven from its view window; commands are validated', async () => {
    const { d, call, ev } = setup();
    await call(IPC.browserNavigate, ev(), 't2', 'x.dev');
    expect(d.browser.navigate).toHaveBeenCalledWith('t2', 'x.dev');
    await call(IPC.browserSetTabPanel, ev(), 't2', { x: 0, y: 0, width: 5, height: 5 });
    expect(d.browser.setTabPanel).toHaveBeenCalledWith('w1', 't2', { x: 0, y: 0, width: 5, height: 5 });
    await expect(call(IPC.browserSetTabPanel, ev(), 't1', { x: 0, y: 0, width: 5, height: 5 })).rejects.toThrow(/not popped out/);
    await call(IPC.browserCommand, ev(), 't1', { type: 'zoom', dir: 'in' });
    expect(d.browser.command).toHaveBeenCalledWith('t1', { type: 'zoom', dir: 'in' });
    expect(() => call(IPC.browserCommand, ev(), 't1', { type: 'zoom', dir: 'sideways' })).toThrow(/invalid arguments/);
    expect(() => call(IPC.browserCommand, ev(), 't1', { type: 'device', device: { id: 'x', width: 10, height: 10, dpr: 1, mobile: true, touch: true, rotated: false } })).toThrow(/invalid arguments/);
    expect(call(IPC.browserDevServers, ev(), 'p1')).toEqual([expect.objectContaining({ port: 5173 })]);
  });
  it('IDX-65: a browser pop-out may only name a tab of that same project', () => {
    const { d, call, ev } = setup();
    // t2 belongs to p2 (not in this window's p1): popping it out "as p1" is refused before it reaches the views.
    expect(() => call(IPC.viewPopOut, ev(), { kind: 'browser', projectId: 'p1', ref: { tabId: 't2' } })).toThrow(/not in this project/);
    expect(d.views!.popOut).not.toHaveBeenCalled();
    call(IPC.viewPopOut, ev(), { kind: 'browser', projectId: 'p1', ref: { tabId: 't1' } });
    expect(d.views!.popOut).toHaveBeenCalledWith('w1', { kind: 'browser', projectId: 'p1', ref: { tabId: 't1' } });
  });
  it('openExternal only allows safe schemes', async () => {
    const { d, call, ev } = setup();
    expect(await call(IPC.openExternal, ev(), 'javascript:alert(1)')).toBe(false);
    expect(await call(IPC.openExternal, ev(), 'https://emberyard.dev')).toBe(true);
    expect(d.openExternal).toHaveBeenCalledWith('https://emberyard.dev');
  });
  it('bootstrap (sync) returns host info to trusted senders and null otherwise', () => {
    const { call, ev } = setup();
    const ok = ev();
    call(IPC.bootstrap, ok);
    expect(ok.returnValue).toEqual({ host: { url: 'ws://127.0.0.1:4100/?token=t', port: 4100, token: 't' }, appVersion: '0.1.0', productName: 'IDX' });
    const bad = ev('https://evil.dev/');
    call(IPC.bootstrap, bad);
    expect(bad.returnValue).toBeNull();
  });
  it('ticket 304: saveTextFile hands the name and text to the sender window; a missing name or oversize text is refused', async () => {
    const { d, call, ev } = setup();
    expect(await call(IPC.saveTextFile, ev(), { suggestedName: 'terminal-output.txt', text: 'hello' })).toEqual({ ok: true, path: '/Users/r/Desktop/terminal-output.txt' });
    expect(d.saveTextFile).toHaveBeenCalledWith('w1', 'terminal-output.txt', 'hello');
    expect(() => call(IPC.saveTextFile, ev(), { suggestedName: '', text: 'x' })).toThrow();
    expect(() => call(IPC.saveTextFile, ev(), { suggestedName: 'a.txt', text: 5 })).toThrow();
  });
  it('pickFolder runs on the sender window; pasteLastScreenshot returns a path', async () => {
    const { d, call, ev } = setup();
    expect(await call(IPC.pickFolder, ev())).toBe('/Users/r/code');
    expect(d.pickFolder).toHaveBeenCalledWith('w1', undefined);
    // ticket 108: Keep as project asks for the keep dialog (starts in ~/code); junk options are refused at the boundary.
    await call(IPC.pickFolder, ev(), { purpose: 'keep', title: 'Keep x', buttonLabel: 'Keep Here' });
    expect(d.pickFolder).toHaveBeenLastCalledWith('w1', { purpose: 'keep', title: 'Keep x', buttonLabel: 'Keep Here' });
    expect(await call(IPC.pasteLastScreenshot, ev())).toBe('/Users/r/Desktop/Screenshot.png');
    expect(() => call(IPC.pasteLastScreenshot, ev('https://evil.dev/'))).toThrow(/untrusted/);
  });
  it('reveal / open-in-editor validate path and editor', async () => {
    const { d, call, ev } = setup();
    call(IPC.revealInFinder, ev(), '/p/a.ts');
    expect(d.revealInFinder).toHaveBeenCalledWith('/p/a.ts');
    expect(await call(IPC.openInEditor, ev(), '/p/a.ts', 'vscode')).toBe(true);
    expect(d.openInEditor).toHaveBeenCalledWith('/p/a.ts', 'vscode');
    expect(() => call(IPC.openInEditor, ev(), '/p', 'emacs')).toThrow(/invalid arguments/);
    expect(await call(IPC.openInEditor, ev(), '/p', 'zed')).toBe(true);
    // IDX-634: stat only, absolute or ~ paths, bounded batch.
    expect(await call(IPC.pathInfo, ev(), ['/p/a.ts', '~/x'])).toEqual([{ abs: '/p/a.ts', kind: 'file', size: 3 }, null]);
    expect(() => call(IPC.pathInfo, ev(), ['relative/a.ts'])).toThrow(/invalid arguments/);
    expect(() => call(IPC.pathInfo, ev(), [])).toThrow(/invalid arguments/);
    // IDX-917: a markdown note's text by absolute path only.
    expect(await call(IPC.readMarkdown, ev(), '/n/a.md')).toEqual({ kind: 'text', text: '# a' });
    expect(() => call(IPC.readMarkdown, ev(), 'a.md')).toThrow(/invalid arguments/);
    expect(await call(IPC.fileThumbnail, ev(), '/n/a.pdf')).toBe('data:image/png;base64,AA');
    expect(() => call(IPC.fileThumbnail, ev(), 'a.pdf')).toThrow(/invalid arguments/);
    expect(await call(IPC.listEditors, ev())).toEqual(['cursor', 'zed']);
    expect(() => call(IPC.listEditors, ev(), 'x')).toThrow(/invalid arguments/);
    expect(await call(IPC.openRuntimeLicences, ev())).toBe(true);
    // Browser capture: only a tab of a project in this window.
    expect(await call(IPC.browserCapture, ev(), 't1')).toBe('/data/screenshots/page.png');
    expect(d.captureTab).toHaveBeenCalledWith('t1');
    expect(await call(IPC.browserSelection, ev(), 't1')).toBe('picked'); // IDX-559
    expect(await call(IPC.browserAnnotate, ev(), 't1', 'take')).toEqual({ alive: true, pick: null }); // IDX-516
    expect(d.browser.annotate).toHaveBeenCalledWith('t1', 'take');
    expect(() => call(IPC.browserAnnotate, ev(), 't1', 'eval')).toThrow(/invalid arguments/);
    expect(() => call(IPC.browserAnnotateShot, ev(), 't1', { x: 0, y: 0, w: -1, h: 5, vw: 10 })).toThrow(/invalid arguments/);
    expect(await call(IPC.browserAnnotateShot, ev(), 't1', { x: 0, y: 0, w: 5, h: 5, vw: 10 })).toBeNull(); // no annotateShot dep in this wiring
    expect(await call(IPC.browserSnapshot, ev(), 't1')).toBeNull(); // IDX-556
    expect(d.browser.still).toHaveBeenCalledWith('t1');
    (d.browserViewWindow as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);
    await expect(call(IPC.browserCapture, ev(), 't2')).rejects.toThrow(/not in this window/);
    await expect(call(IPC.browserSelection, ev(), 't2')).rejects.toThrow(/not in this window/);
    await expect(call(IPC.browserAnnotate, ev(), 't2', 'start')).rejects.toThrow(/not in this window/);
    await expect(call(IPC.browserSnapshot, ev(), 't2')).rejects.toThrow(/not in this window/);
    expect(() => call(IPC.openRuntimeLicences, ev('https://evil.dev/'))).toThrow(/untrusted/);
    // IDX-34: Reset saved keys… goes through main (it alone holds the provider token); untrusted pages cannot.
    expect(await call(IPC.secretsReset, ev())).toEqual({ ok: true });
    expect(d.resetSavedKeys).toHaveBeenCalledOnce();
    expect(() => call(IPC.secretsReset, ev(), 'x')).toThrow(/invalid arguments/);
    expect(() => call(IPC.secretsReset, ev('https://evil.dev/'))).toThrow(/untrusted/);
    expect(() => call(IPC.revealInFinder, ev(), 'relative')).toThrow(/invalid arguments/);
    expect(() => call(IPC.revealInFinder, ev('https://evil.dev/'), '/p')).toThrow(/untrusted/);
  });
  it('rejects malformed renderer arguments before they reach a dependency', () => {
    const { d, call, ev } = setup();
    const bad: Array<[string, unknown[]]> = [
      [IPC.windowUpdate, [{ projectIds: 'p1' }]],
      [IPC.windowUpdate, [{ activeProjectId: 'p1', evil: true }]],
      [IPC.windowUpdate, [{ layout: 'x' }]],
      [IPC.browserSetPanel, ['p1', { x: Number.NaN, y: 0, width: 1, height: 1 }]],
      [IPC.browserSetPanel, ['p1', { x: 0, y: 0, width: -1, height: 1 }]],
      [IPC.browserNavigate, ['t1', { toString: 'x' }]],
      [IPC.openExternal, [42]],
      [IPC.windowMoveProject, ['p1', '']],
      [IPC.windowGetState, ['extra']],
    ];
    for (const [channel, args] of bad) expect(() => call(channel, ev(), ...args), channel).toThrow(/invalid arguments/);
    expect(d.windows.update).not.toHaveBeenCalled();
    expect(d.browser.setPanel).not.toHaveBeenCalled();
    expect(d.browser.navigate).not.toHaveBeenCalled();
    expect(d.openExternal).not.toHaveBeenCalled();
  });
  it('a malformed drag index is logged, not thrown and not forwarded', () => {
    const { d, call, ev } = setup();
    expect(() => call(IPC.dragDrop, ev(), 1.5)).not.toThrow();
    expect(d.drag.drop).not.toHaveBeenCalled();
    expect(d.log).toHaveBeenCalledWith('warn', expect.stringContaining('invalid arguments'));
  });
  it('bootstrap refuses extra arguments', () => {
    const { call, ev } = setup();
    const e = ev();
    call(IPC.bootstrap, e, 'x');
    expect(e.returnValue).toBeNull();
  });
  it('IDX-1764 copyFileToClipboard: absolute path and image|file only, trusted window only', async () => {
    const { d, call, ev } = setup();
    expect(await call(IPC.copyFileToClipboard, ev(), '/p/a.png', 'image')).toEqual({ ok: true });
    expect(d.copyFileToClipboard).toHaveBeenCalledWith('/p/a.png', 'image');
    expect(() => call(IPC.copyFileToClipboard, ev(), 'relative', 'file')).toThrow(/invalid arguments/);
    expect(() => call(IPC.copyFileToClipboard, ev(), '/p/a.png', 'text')).toThrow(/invalid arguments/);
    expect(() => call(IPC.copyFileToClipboard, ev('https://evil.dev/'), '/p/a.png', 'file')).toThrow(/untrusted/);
  });

  it('saveClipboardImage: trusted window only, no arguments accepted', async () => {
    const { call, ev, d } = setup();
    expect(await call(IPC.saveClipboardImage, ev())).toBe('/data/screenshots/u.png');
    expect(d.saveClipboardImage).toHaveBeenCalledTimes(1);
    expect(() => call(IPC.saveClipboardImage, ev('https://evil.dev/'))).toThrow(/untrusted/);
    expect(() => call(IPC.saveClipboardImage, ev(), '/etc/passwd')).toThrow(/invalid arguments/);
  });
  it('prepareAttachments (IDX-45): trusted window only; absolute paths, at least one, capped', async () => {
    const { call, ev, d } = setup();
    expect(await call(IPC.prepareAttachments, ev(), ['/a/b.txt'])).toEqual([{ path: '/a/b.txt', ok: true, kind: 'file', sendPath: '/a/b.txt', size: 1 }]);
    expect(d.prepareAttachments).toHaveBeenCalledWith(['/a/b.txt']);
    expect(() => call(IPC.prepareAttachments, ev('https://evil.dev/'), ['/a'])).toThrow(/untrusted/);
    expect(() => call(IPC.prepareAttachments, ev(), ['relative.txt'])).toThrow(/invalid arguments/);
    expect(() => call(IPC.prepareAttachments, ev(), [])).toThrow(/invalid arguments/);
    expect(() => call(IPC.prepareAttachments, ev(), Array.from({ length: 999 }, (_, i) => `/f${i}`))).toThrow(/invalid arguments/);
  });
});

describe('registerIpc: updates (IDX-226)', () => {
  it('a check from About / Retry is a user check that runs even when an update is ready, answered in the status', () => {
    const { d, call, ev } = setup();
    call(IPC.updateCheck, ev());
    expect(d.updater.check).toHaveBeenCalledWith({ manual: true, quiet: true });
  });
  it('IDX-1558: install without arguments keeps the native question; { confirmed: true } passes through; anything else is refused', () => {
    const { d, call, ev } = setup();
    call(IPC.updateInstall, ev());
    expect(d.updater.install).toHaveBeenLastCalledWith(undefined);
    call(IPC.updateInstall, ev(), { confirmed: true });
    expect(d.updater.install).toHaveBeenLastCalledWith({ confirmed: true });
    expect(() => call(IPC.updateInstall, ev(), { confirmed: false })).toThrow(/invalid arguments/);
    expect(() => call(IPC.updateInstall, ev(), { confirmed: true, extra: 1 })).toThrow(/invalid arguments/);
    expect(() => call(IPC.updateInstall, ev('https://evil.dev/'), { confirmed: true })).toThrow(/untrusted/);
  });
  it('Skip this version reaches the updater', () => {
    const { d, call, ev } = setup();
    call(IPC.updateSkip, ev());
    expect(d.updater.skip).toHaveBeenCalledOnce();
  });
});

describe('registerIpc: Remove all IDX data (IDX-51)', () => {
  it('serves the plan and starts removal only for a trusted app window, taking no paths from the renderer', async () => {
    const { d, call, ev } = setup();
    expect(await call(IPC.dataPlan, ev())).toMatchObject({ keychain: { service: 'IDX Safe Storage' } });
    expect(await call(IPC.dataRemoveAll, ev())).toEqual({ ok: true });
    expect(d.dataRemoval?.removeAllAndQuit).toHaveBeenCalledOnce();
    expect(() => call(IPC.dataRemoveAll, ev(), '/Users/r')).toThrow(/invalid arguments/);
    await expect(call(IPC.dataRemoveAll, ev('https://evil.dev/'))).rejects.toThrow(/untrusted/);
    await expect(call(IPC.dataPlan, ev('https://evil.dev/'))).rejects.toThrow(/untrusted/);
    expect(d.dataRemoval?.removeAllAndQuit).toHaveBeenCalledOnce();
  });
});

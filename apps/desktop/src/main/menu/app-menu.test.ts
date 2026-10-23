import { describe, expect, it, vi } from 'vitest';
import type { MenuItemConstructorOptions } from 'electron';
import type { MenuCommand } from '../../shared/bridge';
import { ABOUT, WHATS_NEW, OBSERVABILITY, SHORTCUTS, shortcutAccelerator } from '@idx/protocol/config';
import { DATA_REMOVAL, HELP_MENU } from '@idx/protocol/config-desktop';
import { buildAppMenuTemplate, updateMenuItem } from './app-menu';

const flat = (items: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] =>
  items.flatMap((i) => [i, ...(Array.isArray(i.submenu) ? flat(i.submenu) : [])]);

function setup(isDev = false) {
  const sent: MenuCommand[] = [];
  const deps = { appName: 'IDX', isDev, send: (c: MenuCommand) => { sent.push(c); }, newWindow: vi.fn(), reopenClosedWindow: vi.fn(), toggleWindowLock: vi.fn(), checkForUpdates: vi.fn(), selectAll: vi.fn(), openExternal: vi.fn() };
  const items = flat(buildAppMenuTemplate(deps));
  const run = (accel: string): void => { (items.find((i) => i.accelerator === accel)?.click as (() => void) | undefined)?.(); };
  return { sent, deps, items, run };
}

describe('buildAppMenuTemplate', () => {
  it('routes shortcuts to renderer commands', () => {
    const { sent, run } = setup();
    for (const a of ['Cmd+N', 'Cmd+T', 'Cmd+O', 'Cmd+W', 'Cmd+,', 'Cmd+K', 'Cmd+B', 'Cmd+Shift+U', 'Cmd+Shift+V', 'Cmd+3']) run(a);
    expect(sent).toEqual(['new-chat', 'new-session', 'open-project', 'close-focused', 'settings', 'command-palette', 'toggle-sidebar', 'next-needs-you', 'paste-last-screenshot', 'select-project-3']);
  });
  it('ticket 304: Edit › Select All (⌘A) is the app\'s own item, so a terminal can select its whole scrollback', () => {
    const { deps, items, run } = setup();
    expect(items.some((i) => i.role === 'selectAll')).toBe(false);
    run('CmdOrCtrl+A');
    expect(deps.selectAll).toHaveBeenCalledOnce();
    expect(items.find((i) => i.label === 'Select All')?.accelerator).toBe('CmdOrCtrl+A');
  });
  it('⌘J toggles the right panel from the View menu, so it works while the Browser view has focus', () => {
    const { sent, items, run } = setup();
    run('Cmd+J');
    expect(sent).toEqual(['toggle-panel']);
    expect(items.find((i) => i.accelerator === 'Cmd+J')?.label).toBe('Toggle Right Panel');
  });
  it('Chat › Stop Turn ⌘. stops the turn from any focused view', () => {
    const { sent, run } = setup();
    run('Cmd+.');
    expect(sent).toEqual(['stop-turn']);
  });
  it('Go › Previous/Next Project ⌘⇧[ ⌘⇧] and Chat › Focus Message Box ⌘L', () => {
    const { sent, run } = setup();
    run('Cmd+Shift+[');
    run('Cmd+Shift+]');
    run('Cmd+L');
    expect(sent).toEqual(['prev-project', 'next-project', 'focus-composer']);
  });
  it('View › Zoom In / Out / Actual Size drive Display size (IDX-211), ⌘= works as the unshifted ⌘+', () => {
    const { sent, run } = setup();
    run('Cmd+Plus'); run('Cmd+='); run('Cmd+-'); run('Cmd+Shift+0');
    expect(sent).toEqual(['display-bigger', 'display-bigger', 'display-smaller', 'display-reset']);
  });
  it('Go › Projects ⌘0 sends go-projects (IDX-25, ⌘0 since IDX-66; ⌘⇧H stays a renderer key), first in the Go menu', () => {
    const { sent, items, run } = setup();
    run('Cmd+0');
    expect(sent).toEqual(['go-projects']);
    expect(items.find((i) => i.accelerator === 'Cmd+0')?.label).toBe('Projects');
    // Actual Size moved off ⌘0.
    expect(items.find((i) => i.label === 'Actual Size')?.accelerator).toBe('Cmd+Shift+0');
    const go = buildAppMenuTemplate(setup().deps).find((m) => m.label === 'Go');
    expect((go?.submenu as MenuItemConstructorOptions[])[0]?.label).toBe('Projects');
  });
  it('IDX-53: ⌘W is File › Close (closes what has focus); ⌘⇧W stays Close Window', () => {
    const { sent, items, run } = setup();
    run('Cmd+W');
    expect(sent).toEqual(['close-focused']);
    expect(items.find((i) => i.accelerator === 'Cmd+W')?.label).toBe('Close');
    expect(items.find((i) => i.accelerator === 'Cmd+Shift+W')?.role).toBe('close');
  });
  it('About IDX opens Settings ▸ About in the renderer, not the bare native panel (IDX-33)', () => {
    const { sent, items } = setup();
    const about = items.find((i) => i.label === 'About IDX');
    expect(about?.role).toBeUndefined();
    (about?.click as () => void)();
    expect(sent).toEqual(['show-about']);
    expect(items.some((i) => i.role === 'about')).toBe(false);
  });
  it('New Window and Check for Updates call main', () => {
    const { deps, items, run } = setup();
    run('Cmd+Shift+N');
    (items.find((i) => i.label === 'Check for Updates…')?.click as () => void)();
    expect(deps.newWindow).toHaveBeenCalledOnce();
    expect(deps.checkForUpdates).toHaveBeenCalledOnce();
  });
  it('has app, edit and window roles; dev tools only in dev', () => {
    expect(setup().items.map((i) => i.role).filter(Boolean)).toEqual(expect.arrayContaining(['quit', 'copy', 'paste', 'windowMenu', 'close']));
    expect(setup(false).items.some((i) => i.role === 'toggleDevTools')).toBe(false);
    expect(setup(true).items.some((i) => i.role === 'toggleDevTools')).toBe(true);
  });
  it('every app shortcut with a menu has a native item with that accelerator (single source: SHORTCUTS)', () => {
    const accels = setup().items.map((i) => i.accelerator).filter(Boolean);
    for (const s of SHORTCUTS) {
      if (s.scope !== 'app' || !('menu' in s) || s.id === 'project.switch') continue;
      expect(accels, s.id).toContain(shortcutAccelerator(s.keys[0]));
    }
  });
  it('no two menu items share an accelerator; Paste and Match Style stays off ⌘⇧V', () => {
    const { items } = setup();
    const accels = items.map((i) => i.accelerator).filter((a): a is string => typeof a === 'string');
    expect(new Set(accels).size).toBe(accels.length);
    expect(items.find((i) => i.role === 'pasteAndMatchStyle')?.accelerator).toBe('Cmd+Alt+Shift+V');
  });
});

describe('Chat menu session actions (IDX-22)', () => {
  it('Rename, Fork, Copy Last Answer, Copy Transcript and Jump to Latest send their commands', () => {
    const { sent, run } = setup();
    for (const a of ['Cmd+Shift+E', 'Cmd+Shift+D', 'Cmd+Shift+Backspace', 'Cmd+Shift+C', 'Cmd+Shift+M', 'Cmd+Shift+L']) run(a);
    expect(sent).toEqual(['rename-session', 'fork-session', 'archive-session', 'copy-last-answer', 'copy-transcript', 'jump-to-latest']);
  });
});

describe('Help menu (IDX-41)', () => {
  it('exists, last, and opens the website and release notes; Report an Issue… opens the local report (IDX-67)', () => {
    const { deps, sent } = setup();
    const top = buildAppMenuTemplate(deps);
    const help = top.at(-1);
    expect(help?.role).toBe('help');
    const items = (help?.submenu as MenuItemConstructorOptions[]).filter((i) => i.type !== 'separator');
    expect(items.map((i) => i.label)).toEqual(['Keyboard Shortcuts', 'IDX Website', 'What\u2019s New in IDX', 'Release Notes', 'Report an Issue…', 'Uninstall IDX…']);
    // IDX-167: the shortcuts guide is the first Help item, with its key from the table.
    expect(items[0]?.accelerator).toBe('Cmd+/');
    for (const i of items.slice(0, 5)) (i.click as () => void)();
    expect(deps.openExternal.mock.calls.map(([u]) => u)).toEqual([ABOUT.siteUrl, HELP_MENU.releaseNotesUrl]);
    expect(sent).toEqual(['shortcuts-guide', WHATS_NEW.menuCommand, OBSERVABILITY.menuCommand]); // IDX-331: What\u2019s New is in the app, Release Notes is the GitHub list
  });

  it('Uninstall IDX… opens Settings ▸ Data & privacy (IDX-51)', () => {
    const { deps, sent } = setup();
    const help = buildAppMenuTemplate(deps).at(-1);
    const item = (help?.submenu as MenuItemConstructorOptions[]).find((i) => i.label === 'Uninstall IDX…');
    (item?.click as () => void)();
    expect(sent).toEqual([DATA_REMOVAL.menuCommand]);
  });
});

describe('update item follows the update state (IDX-226)', () => {
  it('says the same as the sidebar footer and About', () => {
    expect(updateMenuItem(undefined)).toEqual({ label: 'Check for Updates…', enabled: true, action: 'check' });
    expect(updateMenuItem({ phase: 'current', version: '0.1.22', checkedAt: 1 }).label).toBe('Check for Updates…');
    expect(updateMenuItem({ phase: 'checking' })).toEqual({ label: 'Checking for Updates…', enabled: false, action: 'none' });
    expect(updateMenuItem({ phase: 'downloading', version: '0.1.24', percent: 41 }).label).toBe('Downloading 0.1.24 (41%)…');
    expect(updateMenuItem({ phase: 'ready', version: '0.1.24' })).toEqual({ label: 'Restart to Update to 0.1.24…', enabled: true, action: 'install' });
    expect(updateMenuItem({ phase: 'ready', version: '0.1.24', checking: true }).enabled).toBe(false);
    expect(updateMenuItem({ phase: 'error', message: 'x' })).toEqual({ label: 'Retry Update Check…', enabled: true, action: 'check' });
  });
  it('a ready update restarts from the menu; otherwise the item checks', () => {
    const installUpdate = vi.fn();
    const deps = { appName: 'IDX', isDev: false, send: vi.fn(), newWindow: vi.fn(), reopenClosedWindow: vi.fn(), toggleWindowLock: vi.fn(), checkForUpdates: vi.fn(), selectAll: vi.fn(), openExternal: vi.fn(), installUpdate };
    const find = (update: Parameters<typeof updateMenuItem>[0]) => flat(buildAppMenuTemplate({ ...deps, ...(update ? { update } : {}) })).find((i) => /Update/.test(String(i.label)));
    (find({ phase: 'ready', version: '0.1.24' })?.click as () => void)();
    expect(installUpdate).toHaveBeenCalledOnce();
    expect(deps.checkForUpdates).not.toHaveBeenCalled();
    (find({ phase: 'idle' })?.click as () => void)();
    expect(deps.checkForUpdates).toHaveBeenCalledOnce();
  });
});

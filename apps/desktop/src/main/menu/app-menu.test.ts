import { describe, expect, it, vi } from 'vitest';
import type { MenuItemConstructorOptions } from 'electron';
import type { MenuCommand } from '../../shared/bridge';
import { ABOUT, CHAT_ACTIONS, CHAT_STOP, PANEL_MENU, PROJECT_MENU, WHATS_NEW, OBSERVABILITY, SHORTCUTS, keysFor, menuBarLabel, shortcutAccelerator, type ShortcutId } from '@idx/protocol/config';
import { DATA_REMOVAL, HELP_MENU } from '@idx/protocol/config-desktop';
import { buildAppMenuTemplate, updateMenuItem } from './app-menu';

const flat = (items: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] =>
  items.flatMap((i) => [i, ...(Array.isArray(i.submenu) ? flat(i.submenu) : [])]);

function setup(isDev = false) {
  const sent: MenuCommand[] = [];
  const deps = { appName: 'IDX', isDev, send: (c: MenuCommand) => { sent.push(c); }, newWindow: vi.fn(), reopenClosedWindow: vi.fn(), toggleWindowLock: vi.fn(), reattach: vi.fn(), checkForUpdates: vi.fn(), openExternal: vi.fn() };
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
  it('IDX-1247: Edit › Select All (⌘A) is the native role, so a text box, a field and an editable block select their own text', () => {
    const { items } = setup();
    const all = items.filter((i) => i.role === 'selectAll' || i.label === 'Select All');
    expect(all).toHaveLength(1);
    expect(all[0]?.role).toBe('selectAll');
    expect(all[0]?.click).toBeUndefined();
  });
  it('View ▸ Right Panel lists one shortcut per tab and the panel Pop out, and the top of View stays one submenu (ticket 530)', () => {
    const { sent, items, run, deps } = setup();
    const view = buildAppMenuTemplate(deps).find((m) => m.label === 'View');
    const sub = (view?.submenu as MenuItemConstructorOptions[]).find((i) => i.label === PANEL_MENU.viewMenu);
    const rows = sub?.submenu as MenuItemConstructorOptions[];
    expect(rows.filter((i) => i.type !== 'separator').map((i) => i.label)).toEqual(['Files', 'Browser', 'Changes', 'Shell', 'Opened', 'Details', 'Pop Out Panel']);
    for (const accel of ['Ctrl+Cmd+1', 'Ctrl+Cmd+2', 'Ctrl+Cmd+3', 'Ctrl+Cmd+4', 'Ctrl+Cmd+5', 'Ctrl+Cmd+6']) run(accel);
    (rows.find((i) => i.label === 'Pop Out Panel')?.click as () => void)();
    expect(sent).toEqual(['panel-files', 'panel-browser', 'panel-diff', 'panel-terminal', 'panel-details', 'panel-info', 'panel-pop-out']);
    expect(items.filter((i) => i.label === 'Pop Out Panel')).toHaveLength(1);
    expect(items.filter((i) => i.label === menuBarLabel('Pop out to new window'))).toHaveLength(1);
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
  it('Go › Inbox ⌘⇧I sends go-inbox (IDX-1163)', () => {
    const { sent, run } = setup();
    run('Cmd+Shift+I');
    expect(sent).toEqual(['go-inbox']);
  });
  it('Go › Projects ⌘0 sends go-projects (IDX-25, ⌘0 since IDX-66; ⌘⇧H is the Inbox key), second in the Go menu after Inbox (IDX-1163)', () => {
    const { sent, items, run } = setup();
    run('Cmd+0');
    expect(sent).toEqual(['go-projects']);
    expect(items.find((i) => i.accelerator === 'Cmd+0')?.label).toBe('Projects');
    // Actual Size moved off ⌘0.
    expect(items.find((i) => i.label === 'Actual Size')?.accelerator).toBe('Cmd+Shift+0');
    const go = buildAppMenuTemplate(setup().deps).find((m) => m.label === 'Go');
    expect((go?.submenu as MenuItemConstructorOptions[])[0]?.label).toBe('Home');
    expect((go?.submenu as MenuItemConstructorOptions[])[1]?.label).toBe('Projects');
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
      if (s.scope !== 'app' || !('menu' in s) || s.keys[0]?.includes('…')) continue;
      expect(accels, s.id).toContain(shortcutAccelerator(s.keys[0]));
    }
  });
  it('IDX-1194: Previous Needs You is ⌥⌘U and Chat 3 is ⌥⌘3, from the shortcut table', () => {
    const { sent, items, run } = setup();
    run('Cmd+Alt+U');
    run('Cmd+Alt+3');
    expect(sent).toEqual(['prev-needs-you', 'select-session-3']);
    expect(items.find((i) => i.accelerator === 'Cmd+Alt+1')?.label).toBe('Chat 1');
    expect(items.find((i) => i.accelerator === 'Cmd+3')?.label).toBe('Project 3');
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

describe('Project menu (ticket 639)', () => {
  it('lists the project menu rows the menu bar can run, in its words, each sending its command', () => {
    const { deps, sent } = setup();
    const project = buildAppMenuTemplate(deps).find((m) => m.label === PROJECT_MENU.menuBar);
    const items = (project?.submenu as MenuItemConstructorOptions[]).filter((i) => i.type !== 'separator');
    expect(items.map((i) => i.label)).toEqual(['Open in New Window', 'Pin Project', 'Open Terminal Here', 'Archive of This Project', 'Close Project', 'Archive Project']);
    for (const i of items) (i.click as () => void)();
    expect(sent).toEqual(PROJECT_MENU.menuBarRows.map((r) => PROJECT_MENU.commands[r.id]));
  });
});

describe('Help menu (IDX-41)', () => {
  it('exists, last, and opens the website and release notes; Report an Issue… opens the local report (IDX-67)', () => {
    const { deps, sent } = setup();
    const top = buildAppMenuTemplate(deps);
    const help = top.at(-1);
    expect(help?.role).toBe('help');
    const items = (help?.submenu as MenuItemConstructorOptions[]).filter((i) => i.type !== 'separator');
    expect(items.map((i) => i.label)).toEqual(['Keyboard Shortcuts', 'Guide', 'What Closing Means…', 'IDX Website', 'What\u2019s New in IDX', 'Release Notes', 'Report an Issue…', 'Diagnostics', 'Uninstall IDX…']);
    // IDX-167: the shortcuts guide is the first Help item, with its key from the table.
    expect(items[0]?.accelerator).toBe('Cmd+/');
    for (const i of items.slice(0, -1)) (i.click as () => void)();
    expect(deps.openExternal.mock.calls.map(([u]) => u)).toEqual([ABOUT.siteUrl, HELP_MENU.releaseNotesUrl]);
    expect(sent).toEqual(['shortcuts-guide', 'in-app-guide', CHAT_STOP.closing.menuCommand, WHATS_NEW.menuCommand, OBSERVABILITY.menuCommand, OBSERVABILITY.diagnosticsCommand]); // ticket 639: What closing means… left the chat menu for Help // IDX-331: What\u2019s New is in the app, Release Notes is the GitHub list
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
    const deps = { appName: 'IDX', isDev: false, send: vi.fn(), newWindow: vi.fn(), reopenClosedWindow: vi.fn(), toggleWindowLock: vi.fn(), reattach: vi.fn(), checkForUpdates: vi.fn(), openExternal: vi.fn(), installUpdate };
    const find = (update: Parameters<typeof updateMenuItem>[0]) => flat(buildAppMenuTemplate({ ...deps, ...(update ? { update } : {}) })).find((i) => /Update/.test(String(i.label)));
    (find({ phase: 'ready', version: '0.1.24' })?.click as () => void)();
    expect(installUpdate).toHaveBeenCalledOnce();
    expect(deps.checkForUpdates).not.toHaveBeenCalled();
    (find({ phase: 'idle' })?.click as () => void)();
    expect(deps.checkForUpdates).toHaveBeenCalledOnce();
  });
});

describe('Chat menu agrees with the chat actions table (ticket 529)', () => {
  const rows = Object.entries(CHAT_ACTIONS).flatMap(([id, a]) => (typeof a === 'object' && 'on' in a && (a.on as readonly string[]).includes('menubar') ? [{ id, label: a.label, shortcut: 'shortcut' in a ? (a.shortcut as ShortcutId) : undefined, command: 'command' in a ? (a.command as string) : undefined }] : []));
  it('every menu bar chat action is there under the table\'s label (Title Case) with the table\'s key, or with no key when it has none', () => {
    const { items } = setup();
    expect(rows.length).toBeGreaterThan(8);
    for (const r of rows) {
      const item = items.find((i) => i.label?.replace(/\u2026$/, '') === menuBarLabel(r.label).replace(/\u2026$/, ''));
      expect(item, `${r.id}: "${menuBarLabel(r.label)}" is in the menu bar`).toBeDefined();
      if (r.shortcut) expect(item!.accelerator, `${r.id} key`).toBe(shortcutAccelerator(keysFor(r.shortcut)));
      else expect(item!.accelerator, `${r.id} has no key`).toBeUndefined();
    }
  });
  it('the shortcut table spells the same label as CHAT_ACTIONS (so the guide, the palette and the menu bar cannot drift)', () => {
    for (const r of rows) {
      if (!r.shortcut) continue;
      const row = SHORTCUTS.find((s) => s.id === r.shortcut)!;
      expect('menuLabel' in row ? menuBarLabel(row.menuLabel as string) : '', r.id).toBe(menuBarLabel(r.label));
    }
  });
  it('Retry last answer, Rewind… and Stop chat have no key and send their own commands', () => {
    const { sent, items } = setup();
    for (const r of rows.filter((x) => x.command)) (items.find((i) => i.label === menuBarLabel(r.label))?.click as () => void)();
    expect(sent).toEqual(['chat-retry', 'chat-rewind', 'chat-stop', 'chat-mark-unread']);
  });
});

import { describe, expect, it, vi } from 'vitest';
import type { MenuItemConstructorOptions } from 'electron';
import type { MenuCommand } from '../../shared/bridge';
import { buildAppMenuTemplate } from './app-menu';

const flat = (items: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] =>
  items.flatMap((i) => [i, ...(Array.isArray(i.submenu) ? flat(i.submenu) : [])]);

function setup(isDev = false) {
  const sent: MenuCommand[] = [];
  const deps = { appName: 'IDX', isDev, send: (c: MenuCommand) => { sent.push(c); }, newWindow: vi.fn(), checkForUpdates: vi.fn() };
  const items = flat(buildAppMenuTemplate(deps));
  const run = (accel: string): void => { (items.find((i) => i.accelerator === accel)?.click as (() => void) | undefined)?.(); };
  return { sent, deps, items, run };
}

describe('buildAppMenuTemplate', () => {
  it('routes shortcuts to renderer commands', () => {
    const { sent, run } = setup();
    for (const a of ['Cmd+N', 'Cmd+T', 'Cmd+O', 'Cmd+W', 'Cmd+,', 'Cmd+K', 'Cmd+B', 'Cmd+Shift+U', 'Cmd+Shift+V', 'Cmd+3']) run(a);
    expect(sent).toEqual(['new-chat', 'new-session', 'open-project', 'close-tab', 'settings', 'command-palette', 'toggle-sidebar', 'next-needs-you', 'paste-last-screenshot', 'select-project-3']);
  });
  it('New Window and Check for Updates call main', () => {
    const { deps, items, run } = setup();
    run('Cmd+Shift+N');
    (items.find((i) => i.label === 'Check for Updates…')?.click as () => void)();
    expect(deps.newWindow).toHaveBeenCalledOnce();
    expect(deps.checkForUpdates).toHaveBeenCalledOnce();
  });
  it('has app, edit and window roles; dev tools only in dev', () => {
    expect(setup().items.map((i) => i.role).filter(Boolean)).toEqual(expect.arrayContaining(['about', 'quit', 'copy', 'paste', 'windowMenu', 'close']));
    expect(setup(false).items.some((i) => i.role === 'toggleDevTools')).toBe(false);
    expect(setup(true).items.some((i) => i.role === 'toggleDevTools')).toBe(true);
  });
});

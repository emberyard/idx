import type { MenuItemConstructorOptions } from 'electron';
import type { MenuCommand, ProjectSlot } from '../../shared/bridge';

export interface AppMenuDeps {
  appName: string;
  isDev: boolean;
  send(cmd: MenuCommand): void;
  newWindow(): void;
  checkForUpdates(): void;
}

const SLOTS: readonly ProjectSlot[] = [1, 2, 3, 4, 5, 6, 7, 8, 9];
const sep: MenuItemConstructorOptions = { type: 'separator' };

export function buildAppMenuTemplate(d: AppMenuDeps): MenuItemConstructorOptions[] {
  const cmd = (label: string, accelerator: string, command: MenuCommand): MenuItemConstructorOptions =>
    ({ label, accelerator, click: () => d.send(command) });
  return [
    {
      label: d.appName,
      submenu: [
        { role: 'about' },
        { label: 'Check for Updates…', click: () => d.checkForUpdates() },
        sep,
        cmd('Settings…', 'Cmd+,', 'settings'),
        sep,
        { role: 'services' },
        sep,
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        sep,
        { role: 'quit' },
      ],
    },
    {
      label: 'File',
      submenu: [
        cmd('New Chat', 'Cmd+N', 'new-chat'),
        cmd('New Session', 'Cmd+T', 'new-session'),
        { label: 'New Window', accelerator: 'Cmd+Shift+N', click: () => d.newWindow() },
        cmd('Open Project…', 'Cmd+O', 'open-project'),
        sep,
        cmd('Close Tab', 'Cmd+W', 'close-tab'),
        { role: 'close', accelerator: 'Cmd+Shift+W' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        sep,
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'pasteAndMatchStyle' },
        cmd('Paste Last Screenshot', 'Cmd+Shift+V', 'paste-last-screenshot'),
        { role: 'delete' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        cmd('Command Palette…', 'Cmd+K', 'command-palette'),
        cmd('Toggle Sidebar', 'Cmd+B', 'toggle-sidebar'),
        sep,
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        sep,
        { role: 'togglefullscreen' },
        ...(d.isDev ? [sep, { role: 'reload' } as MenuItemConstructorOptions, { role: 'toggleDevTools' } as MenuItemConstructorOptions] : []),
      ],
    },
    {
      label: 'Go',
      submenu: [
        cmd('Next Needs You', 'Cmd+Shift+U', 'next-needs-you'),
        sep,
        ...SLOTS.map((n) => cmd(`Project ${n}`, `Cmd+${n}`, `select-project-${n}`)),
      ],
    },
    { role: 'windowMenu' },
  ];
}

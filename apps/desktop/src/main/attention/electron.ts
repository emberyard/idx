import { Menu, type MenuItemConstructorOptions, Notification, app } from 'electron';
import type { DockAction, DockRow } from './dock-menu';
import type { NotifyAction } from './notifier';

// Keep references until the user acts, or click handlers can be lost to GC.
const live = new Set<Notification>();

export function showNotification(copy: { title: string; body: string }, onClick: () => void, actions: NotifyAction[] = []): void {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title: copy.title, body: copy.body, actions: actions.map((a) => ({ type: 'button' as const, text: a.label })) });
  live.add(n);
  const release = (): void => { live.delete(n); };
  n.on('click', () => { release(); onClick(); });
  n.on('action', (details) => { release(); void actions[details.actionIndex]?.run(); });
  n.on('close', release);
  n.on('failed', release);
  n.show();
}

export function setDockBadge(text: string): void {
  app.dock?.setBadge(text);
}

/**
 * IDX-159: the Dock menu from its rows (dock-menu.ts). Electron has no ⌥ alternate items (MenuItem options, Electron
 * 44 and main), so a project row reads the click's modifiers: ⌥-click opens it in a new window.
 */
export function setDockMenu(rows: DockRow[], run: (action: DockAction, opts: { newWindow: boolean }) => void): void {
  if (!app.dock) return;
  app.dock.setMenu(Menu.buildFromTemplate(rows.map((r): MenuItemConstructorOptions => {
    if (r.kind === 'separator') return { type: 'separator' };
    if (r.kind === 'heading') return { label: r.label, enabled: false };
    return { label: r.label, click: (_item, _win, event) => run(r.action, { newWindow: event.altKey === true }) };
  })));
}

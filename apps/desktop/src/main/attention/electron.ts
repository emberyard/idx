import { randomUUID } from 'node:crypto';
import { Menu, type MenuItemConstructorOptions, Notification, app } from 'electron';
import type { DockAction, DockRow } from './dock-menu';
import type { NotifyAction } from './notifier';

// Keep references until the user acts, or click handlers can be lost to GC. One per id: a newer notice replaces the older one.
const live = new Map<string, Notification>();

/** The handle withdraws the notification from Notification Center (ticket 1356: a find request answered in the window). */
export function showNotification(copy: { title: string; body: string }, onClick: () => void, actions: NotifyAction[] = [], opts: { silent?: boolean; id?: string; groupId?: string } = {}): { close(): void } {
  if (!Notification.isSupported()) return { close: () => undefined };
  const n = new Notification({
    title: copy.title, body: copy.body, ...(opts.silent === undefined ? {} : { silent: opts.silent }),
    ...(opts.id === undefined ? {} : { id: opts.id }), ...(opts.groupId === undefined ? {} : { groupId: opts.groupId }),
    actions: actions.map((a) => ({ type: 'button' as const, text: a.label })),
  });
  const key = opts.id ?? randomUUID();
  live.set(key, n);
  const release = (): void => { if (live.get(key) === n) live.delete(key); };
  n.on('click', () => { release(); onClick(); });
  n.on('action', (details) => { release(); void actions[details.actionIndex]?.run(); });
  n.on('close', release);
  n.on('failed', release);
  n.show();
  return { close: () => { release(); n.close(); } };
}

/** IDX-1883: takes one notice out of Notification Center, also one whose object is gone (an earlier run's). */
export function withdrawNotification(id: string): void {
  const n = live.get(id);
  live.delete(id);
  n?.close();
  if (process.platform === 'darwin') Notification.remove?.(id);
}

/** IDX-1883: what is still in Notification Center. macOS answers only for a signed app; anything else is empty. */
export async function deliveredNotifications(): Promise<Array<{ id: string; body: string }>> {
  if (process.platform !== 'darwin' || !Notification.getHistory) return [];
  return (await Notification.getHistory()).map((n) => ({ id: n.id, body: n.body }));
}

export function setDockBadge(text: string): void {
  app.dock?.setBadge(text);
}

/** IDX-416: one Dock bounce. macOS only bounces an app that is not active, which is exactly "he is not looking". */
export function bounceDock(kind: 'informational' | 'critical'): void {
  app.dock?.bounce(kind);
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

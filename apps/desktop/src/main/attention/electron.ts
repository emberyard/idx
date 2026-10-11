import { Menu, Notification, app } from 'electron';
import type { DockEntry } from './attention';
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

/** Dock menu: the sessions waiting on you (click focuses one), then New Window. */
export function setDockMenu(entries: DockEntry[], d: { focus(projectId: string, sessionId: string): void; newWindow(): void; heading: string; newWindowLabel: string }): void {
  if (!app.dock) return;
  app.dock.setMenu(Menu.buildFromTemplate([
    ...(entries.length > 0
      ? [{ label: d.heading, enabled: false }, ...entries.map((e) => ({ label: e.label, click: () => d.focus(e.projectId, e.sessionId) })), { type: 'separator' as const }]
      : []),
    { label: d.newWindowLabel, click: () => d.newWindow() },
  ]));
}

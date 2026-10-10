import { Notification, app } from 'electron';

// Keep references until the user acts, or click handlers can be lost to GC.
const live = new Set<Notification>();

export function showNotification(copy: { title: string; body: string }, onClick: () => void): void {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title: copy.title, body: copy.body });
  live.add(n);
  const release = (): void => { live.delete(n); };
  n.on('click', () => { release(); onClick(); });
  n.on('close', release);
  n.on('failed', release);
  n.show();
}

export function setDockBadge(text: string): void {
  app.dock?.setBadge(text);
}

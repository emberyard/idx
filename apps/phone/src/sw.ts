/**
 * IDX-624 S2: the phone app's service worker (built to `/sw.js`, scope `/`). It shows alerts, opens the chat a tap is for, and (IDX-1694)
 * keeps the start page and built files so a Home Screen launch is never blank: no data, nothing from a chat. Served without pairing (it holds nothing), like the icon and the manifest.
 */
import { HELLO_MESSAGE, OPEN_MESSAGE, PENDING_TAP_MS, SHELL_CACHE, keepPendingTap, openFromAlert, parseAlert, safeUrl, shellRespond, shellRoute } from './sw-logic';

declare const self: ServiceWorkerGlobalScope;

/** The last tap, for a page that opened at the start page instead of the chat (WebKit `openWindow`). */
let pendingTap: { url: string; at: number } | null = null;

self.addEventListener('install', () => { void self.skipWaiting(); });
self.addEventListener('activate', (e) => {
  // IDX-1694: older shell caches go; the page and files of this build are kept as they are fetched.
  e.waitUntil(Promise.all([self.clients.claim(), (typeof caches === 'undefined' ? Promise.resolve([] as string[]) : caches.keys()).then((names) => Promise.all(names.filter((n) => n.startsWith('idx-shell-') && n !== SHELL_CACHE).map((n) => caches.delete(n))))]));
});

/** IDX-1694: the start page and built files answer from the kept copy when the Mac is slow, so a Home Screen launch is never blank. */
self.addEventListener('fetch', (e) => {
  const req = { url: e.request.url, method: e.request.method, mode: e.request.mode };
  const route = shellRoute(req, self.location.origin);
  if (!route) return;
  e.respondWith((async () => {
    const cache = await caches.open(SHELL_CACHE);
    return shellRespond(route, req, {
      fetch: (r) => fetch(typeof r === 'string' ? r : e.request),
      cache: { match: (k) => cache.match(k), put: (k, res) => cache.put(k, res) },
      later: (ms) => new Promise((ok) => setTimeout(() => ok('later' as const), ms)),
      keep: (p) => e.waitUntil(p),
    });
  })());
});

self.addEventListener('push', (e) => {
  let data: unknown = null;
  try { data = e.data?.json(); } catch { data = null; }
  const alert = parseAlert(data, self.location.host);
  const nav = self.navigator as WorkerNavigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
  e.waitUntil(Promise.all([
    // Always a visible notification: a push without one makes Safari take push away from the app.
    self.registration.showNotification(alert.title, { body: alert.body, tag: alert.tag, data: { url: alert.url } }),
    (alert.badge > 0 ? nav.setAppBadge?.(alert.badge) : nav.clearAppBadge?.())?.catch(() => undefined),
  ]));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = safeUrl((e.notification.data as { url?: unknown } | null)?.url);
  pendingTap = { url, at: Date.now() };
  e.waitUntil(openFromAlert({
    matchAll: (o) => self.clients.matchAll(o),
    openWindow: (u) => self.clients.openWindow(u),
  }, url).then((how) => { if (!keepPendingTap(how)) pendingTap = null; }));
});

/** A page that just started asks whether a tap is waiting for it. */
self.addEventListener('message', (e) => {
  const d = e.data as { type?: unknown } | null;
  if (d?.type !== HELLO_MESSAGE || !pendingTap) return;
  const tap = pendingTap;
  pendingTap = null;
  if (Date.now() - tap.at < PENDING_TAP_MS && e.source && 'postMessage' in e.source) e.source.postMessage({ type: OPEN_MESSAGE, url: tap.url });
});

/** live:phone reaches the tap path through CDP (a headless browser cannot click a notification). */
(self as unknown as { __idxOpen: (url: string) => Promise<string> }).__idxOpen = (url) => {
  const safe = safeUrl(url);
  pendingTap = { url: safe, at: Date.now() };
  return openFromAlert({ matchAll: (o) => self.clients.matchAll(o), openWindow: (u) => self.clients.openWindow(u) }, safe).then((how) => {
    if (!keepPendingTap(how)) pendingTap = null;
    return how;
  });
};

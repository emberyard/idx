import { HELLO_MESSAGE, routeFromMessage } from './sw-logic';

/**
 * IDX-624 S2: the page side of alerts. The service worker is registered once at start; Turn on asks for permission and
 * subscribes from the same tap (iOS wants the user's gesture); the subscription goes to the Mac, which is the only sender.
 */

export type AlertSupport = 'ok' | 'needs-https' | 'needs-home-screen' | 'unsupported' | 'denied';

interface Env {
  isSecureContext: boolean;
  hasServiceWorker: boolean;
  hasPush: boolean;
  hasNotification: boolean;
  permission: NotificationPermission | 'default';
  ios: boolean;
  standalone: boolean;
}

export function readEnv(w: Window = window): Env {
  const nav = w.navigator as Navigator & { standalone?: boolean };
  return {
    isSecureContext: w.isSecureContext,
    hasServiceWorker: 'serviceWorker' in nav,
    hasPush: 'PushManager' in w,
    hasNotification: 'Notification' in w,
    permission: 'Notification' in w ? (w as Window & { Notification: typeof Notification }).Notification.permission : 'default',
    ios: /iPhone|iPad|iPod/.test(nav.userAgent),
    standalone: nav.standalone === true || (typeof w.matchMedia === 'function' && w.matchMedia('(display-mode: standalone)').matches),
  };
}

/** Whether this page can get alerts, and if not, the one thing to do about it. */
export function alertSupport(e: Env): AlertSupport {
  if (!e.isSecureContext) return 'needs-https';
  // iOS gives a page push only once it runs from the Home Screen (Safari tabs have no PushManager).
  if (!e.hasPush || !e.hasServiceWorker || !e.hasNotification) return e.ios && !e.standalone ? 'needs-home-screen' : 'unsupported';
  if (e.permission === 'denied') return 'denied';
  return 'ok';
}

/** base64url (the VAPID public key) to the bytes `applicationServerKey` wants. */
export function keyBytes(b64url: string): Uint8Array {
  const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64url.length % 4)) % 4);
  const raw = atob(b64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

const sameKey = (a: ArrayBuffer | null | undefined, b: Uint8Array): boolean => {
  if (!a) return false;
  const x = new Uint8Array(a);
  return x.length === b.length && x.every((v, i) => v === b[i]);
};

/** Registers `/sw.js` (no-op where service workers do not exist). Never throws. */
export async function registerServiceWorker(): Promise<void> {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  try {
    await navigator.serviceWorker.register('/sw.js', { scope: '/' });
  } catch { /* alerts show their own reason on the Alerts screen */ }
}

/**
 * Tapping an alert: the service worker posts the chat's route; a page that started from a tap asks for it once (WebKit's
 * openWindow can open the start page instead of the chat). Returns the cleanup.
 */
export function listenForAlertTaps(go: (hash: string) => void): () => void {
  if (!('serviceWorker' in navigator)) return () => undefined;
  const sw = navigator.serviceWorker;
  const onMessage = (e: MessageEvent) => { const route = routeFromMessage(e.data); if (route) go(route); };
  sw.addEventListener('message', onMessage);
  void sw.ready.then((r) => r.active?.postMessage({ type: HELLO_MESSAGE })).catch(() => undefined);
  return () => sw.removeEventListener('message', onMessage);
}

/** Asks for permission and subscribes in the same tap; returns what to send to the Mac. */
export async function subscribePush(publicKey: string): Promise<PushSubscriptionJSON> {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error(permission);
  const reg = await navigator.serviceWorker.ready;
  const key = keyBytes(publicKey);
  let sub = await reg.pushManager.getSubscription();
  // Made with another key (the Mac's key changed): replace it.
  if (sub && !sameKey(sub.options.applicationServerKey, key)) { await sub.unsubscribe(); sub = null; }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key as BufferSource });
  return sub.toJSON();
}

export async function unsubscribePush(): Promise<void> {
  if (!('serviceWorker' in navigator)) return;
  const reg = await navigator.serviceWorker.getRegistration('/');
  const sub = await reg?.pushManager.getSubscription();
  await sub?.unsubscribe();
}

/** The page name from index.html, read once, so the tab title never spells the product itself. */
let baseTitle: string | null = null;
/** The Home Screen icon's number and the tab title: only chats that need you, the same number the Inbox tab shows (an unread reply is a quiet dot, never a count). */
export function setBadge(n: number): void {
  const nav = navigator as Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
  void (n > 0 ? nav.setAppBadge?.(n) : nav.clearAppBadge?.())?.catch(() => undefined);
  if (typeof document !== 'undefined') {
    baseTitle ??= document.title.replace(/^\(\d+\)\s*/, '');
    document.title = n > 0 ? `(${n}) ${baseTitle}` : baseTitle;
  }
}

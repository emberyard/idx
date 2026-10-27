/**
 * IDX-624 S2: what the service worker does, as plain functions (unit-tested; `sw.ts` only wires them to the events). No imports:
 * the built `sw.js` stays tiny and holds no words of its own (the host writes the alert text).
 *
 * WebKit (iOS 16.4+ Home Screen apps): every push must show a notification or Safari revokes push for the app; `client.navigate`
 * can fail when the app was closed and `openWindow(deepLink)` can land on the start page (bugs.webkit.org 263687, read 27 Oct 2026),
 * so a tap is remembered and the page asks for it again when it starts.
 */

export interface Alert {
  title: string;
  body: string;
  url: string;
  tag: string;
  badge: number;
}

/** A chat link the app understands: `/#/c/<id>`, or the start page. Anything else becomes the start page. */
export function safeUrl(url: unknown): string {
  return typeof url === 'string' && /^\/(#\/c\/[A-Za-z0-9_%.-]+)?$/.test(url) ? url : '/';
}

/** The decrypted push (JSON from the host), checked field by field. A broken one still shows something (never a silent push). */
export function parseAlert(data: unknown, fallbackTitle: string): Alert {
  const d = typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {};
  const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '');
  return {
    title: text(d.title, 120) || fallbackTitle,
    body: text(d.body, 240),
    url: safeUrl(d.url),
    tag: text(d.tag, 100) || 'idx',
    badge: typeof d.badge === 'number' && Number.isFinite(d.badge) && d.badge >= 0 ? Math.floor(d.badge) : 0,
  };
}

/** Messages between the page and the service worker. */
export const OPEN_MESSAGE = 'idx-open';
export const HELLO_MESSAGE = 'idx-hello';
/** A tap the page has not picked up yet is handed over for this long. */
export const PENDING_TAP_MS = 30_000;

export interface WindowLike { focus?: () => Promise<unknown>; postMessage: (m: unknown) => void }
export interface ClientsLike {
  matchAll: (o: { type: 'window'; includeUncontrolled: boolean }) => Promise<readonly WindowLike[]>;
  openWindow: (url: string) => Promise<unknown>;
}

/** A tap on an alert: bring the app forward and open the chat (focus + message), or start the app at the chat. */
export async function openFromAlert(clients: ClientsLike, url: string): Promise<'focused' | 'opened'> {
  const target = safeUrl(url);
  const all = await clients.matchAll({ type: 'window', includeUncontrolled: true });
  const win = all[0];
  if (win) {
    try { await win.focus?.(); } catch { /* focus can be refused; the message still moves the page */ }
    win.postMessage({ type: OPEN_MESSAGE, url: target });
    return 'focused';
  }
  await clients.openWindow(target);
  return 'opened';
}

/** The route a page should go to for a message from the service worker (null = not one of ours). */
export function routeFromMessage(data: unknown): string | null {
  const d = typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {};
  if (d.type !== OPEN_MESSAGE) return null;
  const url = safeUrl(d.url);
  return url === '/' ? '#/' : url.slice(1);
}

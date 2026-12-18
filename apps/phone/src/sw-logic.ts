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

/**
 * A tap already handed to an open window is done: the next page load must not jump back to that chat.
 * A newly opened window may have landed on the start page (WebKit), so that tap stays pending until hello.
 */
export function keepPendingTap(delivered: 'focused' | 'opened'): boolean {
  return delivered === 'opened';
}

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

/**
 * IDX-1694: the app shell. A Home Screen launch that cannot reach the Mac in time (Tailscale not up yet, the phone just woke) showed a
 * blank white page, because the page itself was fetched from the Mac every time (`no-store`) and WebKit draws nothing for a failed
 * start page. The worker now keeps the page and the built files (code and styles only: no data, nothing from a chat) and starts
 * from them when the Mac does not answer within `SHELL_NETWORK_MS`; the app then says "Connecting" itself. Only a 200 page is kept
 * (never the pairing page a removed phone gets), and only GET navigations to the start page and `/assets/` files are touched, so the
 * "am I still paired" check (a HEAD to `/`), the pairing, `/ws` and `/api` always go to the Mac.
 */
export const SHELL_CACHE = 'idx-shell-v1';
export const SHELL_KEY = '/__shell';
export const SHELL_NETWORK_MS = 3000;

export interface ShellRequest { url: string; method: string; mode: string }
export type ShellRoute = 'page' | 'asset' | null;

/** What the worker does with a request: the start page, a built file, or nothing (the browser goes on as it would). */
export function shellRoute(req: ShellRequest, origin: string): ShellRoute {
  if (req.method !== 'GET') return null;
  let u: URL;
  try { u = new URL(req.url); } catch { return null; }
  if (u.origin !== origin) return null;
  if (req.mode === 'navigate' && (u.pathname === '/' || u.pathname === '/index.html')) return 'page';
  if (u.pathname.startsWith('/assets/')) return 'asset';
  return null;
}

export interface ShellCache { match: (key: string) => Promise<Response | undefined>; put: (key: string, res: Response) => Promise<void> }
export interface ShellDeps {
  fetch: (req: ShellRequest | string) => Promise<Response>;
  cache: ShellCache;
  /** Resolves after `ms` (the worker passes setTimeout). */
  later: (ms: number) => Promise<'later'>;
  /** Keeps the worker alive for the cache write that follows an answer (`event.waitUntil`). */
  keep?: (p: Promise<unknown>) => void;
}

const isPage = (res: Response): boolean => res.status === 200 && (res.headers.get('content-type') ?? '').includes('text/html');
const isBuilt = (res: Response): boolean => res.status === 200 && !(res.headers.get('content-type') ?? '').includes('text/html');

/** The write is always started; `keep` (when the worker has one) holds the worker open until it ends. */
function keepIt(deps: ShellDeps, write: Promise<void>): void {
  const done = write.catch(() => undefined);
  deps.keep?.(done);
}

/** The answer for a request `shellRoute` accepted. */
export async function shellRespond(route: 'page' | 'asset', req: ShellRequest, deps: ShellDeps): Promise<Response> {
  if (route === 'asset') {
    const hit = await deps.cache.match(req.url);
    if (hit) return hit;
    const res = await deps.fetch(req);
    if (isBuilt(res)) keepIt(deps, deps.cache.put(req.url, res.clone()));
    return res;
  }
  const kept = await deps.cache.match(SHELL_KEY);
  const net = deps.fetch(req).then((res) => {
    // 200 html only: a 401 (the pairing page) is never kept, and a kept page is replaced by every newer 200.
    if (isPage(res)) keepIt(deps, deps.cache.put(SHELL_KEY, res.clone()));
    return res;
  });
  if (!kept) return net;
  net.catch(() => undefined);
  const first = await Promise.race([net.then((r) => r, () => 'failed' as const), deps.later(SHELL_NETWORK_MS)]);
  return first === 'failed' || first === 'later' ? kept : first;
}

import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomBytes } from 'node:crypto';
import { isIP, type AddressInfo, type Socket } from 'node:net';
import { networkInterfaces } from 'node:os';
import type { Duplex } from 'node:stream';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';
import { PHONE_REMOTE, isTailscaleIPv4 } from '@idx/protocol/config';
import { DESKTOP_BROWSER } from '@idx/protocol/config-desktop-browser';
import { PHONE_COMPAT, featureOfMethod, isVersionString, type ProtocolRange } from '@idx/protocol/config-compat';
import { RpcError, RpcErrorCode, decodeFrame, encodeError, encodeNotification, encodeRequest, encodeResult, type DecodedFrame } from '@idx/protocol/rpc';
import type { Log } from '../context.js';
import { eventAllowed, type GuardResult } from './guard.js';
import { desktopPage } from './desktop-page.js';
import { notBuiltPage, pairPage } from './pair-page.js';
import { type PairingCodes, TokenBucket } from './pairing.js';
import type { PhoneStore, StoredDevice } from './phone-store.js';
import { HOST_VERSION } from '../version.js';
import { handleNightlyUpdate, type NightlyUpdateDeps } from './nightly-updates.js';
import { phoneNeedsWireShape, shapeWireForPhone } from './old-phone-wire.js';
import { linkFromNodeSocket, type PhoneLink } from './phone-link.js';
import { validStepUpKey } from './step-up.js';
import { PHONE_LINK } from '@idx/protocol/config-phone-link';
import { cleanDeviceInfo } from '@idx/protocol/config-phone-native';
import { PHONE_UPDATES } from '@idx/protocol/config-phone-updates';
import { startLinkLeg } from './link-leg.js';
import { startFindLeg } from './find-leg.js';
import type { FindRequests } from './find-requests.js';
import { PHONE_FIND } from '@idx/protocol/config-phone-find';
import { PHONE_OUTPUT } from '@idx/protocol/config-phone-output';
import { isPlainHome } from '@idx/protocol/phone-ways';
import { trimDiffResult, trimMessagesResult, trimSessionEvent } from './tool-output.js';


/** A streamed piece of a chat's words for a chat this socket never read. */
function unreadText(method: string, params: unknown, read: ReadonlySet<string>): boolean {
  if (method !== 'session.event') return false;
  const p = params as { sessionId?: unknown; event?: { type?: unknown } } | null;
  const type = p?.event?.type;
  return (type === 'delta' || type === 'message' || type === 'message_removed') && typeof p?.sessionId === 'string' && !read.has(p.sessionId);
}
export type Via = 'tailscale' | 'lan' | 'away' | 'relay';
/** IDX-1365: why a pairing attempt that reached this Mac was refused. */
export type PairRefusal = 'appOld' | 'wrong' | 'expired' | 'limited' | 'full' | 'failed';

export interface GatewayDeps {
  /** IDX-1364 D-5: tests only: which local addresses are this Mac's own Tailscale ones (default: read the interfaces). */
  ownTailscale?: (local: string) => boolean;
  store: PhoneStore;
  pairing: PairingCodes;
  /** The built phone app (index.html + assets); null or missing = a "not part of this build" page after pairing. */
  staticDir: string | null;
  /** The host's own RPC socket, with its token (loopback only). */
  upstreamUrl: () => string;
  /** `caller` = the paired phone making the call and its checked page Origin (device-scoped methods act on that phone only). */
  guard: (method: string, params: unknown, caller: { deviceId: string; origin: string | undefined }) => Promise<GuardResult>;
  now: () => number;
  /** IDX-746: this Mac's version for `/api/info` and the pairing reply (tests set it; default = the host package). */
  hostVersion?: string | undefined;
  log: Log;
  /** A phone paired, connected or left (or pairing locked). */
  onChange: () => void;
  /**
   * The Host names this Mac answers to (lower case, `host:port` or a bare name): loopback, the Tailscale name, and the LAN
   * addresses only in home Wi-Fi mode. Anything else is DNS rebinding or a misdirected request and gets 421.
   */
  allowedHosts: (port: number) => ReadonlySet<string>;
  /**
   * IDX-1185: this Mac's Tailscale login from `status --json`. Used only for a loopback request that looks like Serve.
   * Absent (Tailscale not probed, or no login) fails closed for those requests.
   */
  macLogin?: (() => string | undefined) | undefined;
  /**
   * IDX-1683: read the Mac's Tailscale login again (read-only probe, rate limited by the host). Called only for a Serve-shaped
   * request whose login header is not confirmed by `macLogin()` (unknown, or different): the request waits for the answer (at most
   * `PHONE_REMOTE.tailscale.statusTimeoutMs`), then `macLogin()` is checked again. A failure or timeout leaves the refusal in place.
   */
  refreshMacLogin?: (() => Promise<unknown>) | undefined;
  /** IDX-1113: the name of the away address the person set (lower case host), or undefined. Requests through it skip the Tailscale login check. */
  awayHost?: (() => string | undefined) | undefined;
  /** IDX-1113: the other addresses of this Mac, sent to a paired native phone so it can try them in turn (home Wi-Fi, away). */
  addresses?: (() => string[]) | undefined;
  /** A request named a host not (yet) in the list: the Tailscale name may be new, so its facts are read again (throttled). */
  onUnknownHost?: ((host: string) => void) | undefined;
  /** A phone answered a request (before it is forwarded): the approvals log says "from phone". */
  onAnswer?: ((permissionId: string, decision: string) => void) | undefined;
  /** IDX-624 S2: a phone stopped a chat (its own stop does not alert it as "Stopped"). */
  onStop?: ((sessionId: string) => void) | undefined;
  /** IDX-732: a guarded phone call that names a chat (`id` / `sessionId`): the time ledger marks a wait clearing right after as answered from the phone. */
  onSessionCall?: ((sessionId: string) => void) | undefined;
  /** IDX-997: Labs Browser chat. Off unless this returns true. */
  desktopEnabled?: (() => boolean) | undefined;
  /** IDX-1113: the Nightly host only: serve the IDX Nightly iPhone app's updates to paired phones. Absent = no such routes. */
  nightly?: NightlyUpdateDeps | undefined;
  /** IDX-1335: this Mac's id in step-up challenges, sent to a native phone that registered a step-up key when it paired. */
  stepUpMacId?: (() => string) | undefined;
  /** IDX-1685: the relay base (`wss://host`) this Mac is set up with, or null. The web phone app's page may open a socket there. */
  relayBase?: (() => string | null) | undefined;
  /**
   * IDX-1347: false = unsealed home Wi-Fi connections are refused (only the sealed path, the probe and the Nightly update routes answer a
   * home Wi-Fi address). Absent or true = plain home Wi-Fi works as before.
   */
  plainHome?: (() => boolean) | undefined;
  /**
   * IDX-1365: a pairing attempt reached this Mac and was refused, and why (the Mac's sheet and Settings say so; the caller learns
   * nothing new). `appOld` = it tried to pair without encryption on the Wi-Fi with unencrypted home Wi-Fi off: an iPhone app without the
   * sealed path (or a browser).
   */
  onPairRefused?: ((reason: PairRefusal) => void) | undefined;
  /**
   * IDX-1369 (review 3, F-1): the live pairing code arrived in the clear on the Wi-Fi and was ended (the Mac shows a new QR where one is
   * open). Only a post carrying the live code gets here: junk raises nothing.
   */
  onCodeExposed?: (() => void) | undefined;
  /**
   * IDX-1356: the sealed listener (every network, while phone access is on). It answers only `/v1/link` (#1305's seal) and `/v1/find`
   * (the find pairing): never plain HTTP, never `/ws`. A busy preferred port falls back to any free one (the advert names the real one).
   */
  sealed?: {
    host: string;
    port: number;
    /** The Bonjour service type (bound into the find exchange). */
    scope: string;
    requests: FindRequests;
    sealingReady: () => Promise<boolean>;
    /** R4-6: a phone was paired by finding. */
    onFindPaired?: () => void;
    pairAllowed?: () => boolean;
    /** This Mac's home addresses on the sealed listener's port (`http://<ip>:<port>`), first in a sealed phone's list. */
    addresses: (port: number) => string[];
    /**
     * Ticket 1376: the IPv4 addresses this listener answers on now (Wi-Fi, Tailscale when it listens there, loopback), read on every
     * upgrade for the Origin rule. Absent = every IPv4 address of this Mac's interfaces.
     */
    ownAddresses?: (() => readonly string[]) | undefined;
  } | undefined;
}

export interface Gateway {
  readonly port: number;
  /** IDX-1356: the sealed listener's port, or null when there is none (or it could not listen). */
  readonly sealedPort: number | null;
  connections(deviceId: string): number;
  /** Ends every socket of this device at once (revoked). */
  disconnect(deviceId: string): void;
  /** A phone that already proved itself on the relay. False when it is gone or already has too many sockets. */
  adopt(link: PhoneLink, device: StoredDevice, via: Via): boolean;
  /** IDX-1347: ends every unsealed home Wi-Fi socket now (plain home Wi-Fi was turned off). */
  dropPlainHome(): void;
  close(): Promise<void>;
}

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};
const S = PHONE_REMOTE.http;
const PUBLIC_FILES = new Set<string>(PHONE_REMOTE.publicFiles);

const isLoopback = (req: IncomingMessage): boolean => LOOPBACK.has(req.socket.remoteAddress ?? '');
const header = (req: IncomingMessage, name: string): string | undefined => {
  const v = req.headers[name];
  return Array.isArray(v) ? v[0] : v;
};

/**
 * The client's address for rate limits: always the socket's own. X-Forwarded-For is never trusted: Tailscale's docs
 * (kb/1312/serve, read 27 Oct 2026) document only its identity headers, not how it treats a client-sent X-Forwarded-For, so
 * a forged one could dodge the per-address limit. Behind Serve every phone shares 127.0.0.1; the global cap still holds.
 */
export function clientAddress(req: IncomingMessage): string {
  return req.socket.remoteAddress || 'unknown';
}

/** Review E-3: how a socket leaves its listener's cap once it is a paired phone's own connection. */
const uncapped = new WeakMap<object, () => void>();
/** Review E-3: this socket is now a paired phone's connection: it no longer counts toward the cap and is never evicted for a newcomer. */
export function phoneSocket(sock: object): void {
  uncapped.get(sock)?.();
}

/**
 * Review D-10 / E-3: every phone listener limits the sockets that are not (yet) a paired phone's connection: per address outside loopback
 * (16), and all together (256). At the total, the OLDEST such socket is closed to make room, so a neighbour filling the listener cannot
 * lock the owner's phone out; a phone's own connection is never counted or evicted. A socket idle before it is a phone's connection is
 * closed (ws clears the idle timer when a WebSocket opens).
 */
export function capSockets(sv: { on(ev: 'connection', fn: (s: Socket) => void): unknown }): void {
  const L = PHONE_REMOTE.limits;
  const perAddress = new Map<string, number>();
  const pending = new Set<Socket>();
  sv.on('connection', (sock) => {
    const a = sock.remoteAddress ?? '';
    if (!LOOPBACK.has(a)) {
      const n = (perAddress.get(a) ?? 0) + 1;
      if (n > L.socketsPerAddress) { sock.destroy(); return; }
      perAddress.set(a, n);
      sock.once('close', () => { const m = (perAddress.get(a) ?? 1) - 1; if (m <= 0) perAddress.delete(a); else perAddress.set(a, m); });
    }
    while (pending.size >= L.maxSockets) {
      const oldest = pending.values().next().value as Socket;
      pending.delete(oldest);
      oldest.destroy();
    }
    pending.add(sock);
    uncapped.set(sock, () => pending.delete(sock));
    sock.once('close', () => pending.delete(sock));
    sock.setTimeout(L.idleUnauthMs, () => sock.destroy());
  });
}

/** IDX-1364 D-5: a tunnel interface Tailscale uses (utunN on macOS, tailscale0 on Linux). */
const TAILSCALE_IFACE = /^(utun\d+|tailscale\d*)$/;

/**
 * IDX-1364 D-5: `local` is one of this Mac's own Tailscale addresses: a 100.64/10 address on a Tailscale tunnel interface. A Wi-Fi
 * that hands out 100.64/10 itself (carrier-grade NAT) does not count: its interface is not a tunnel.
 */
export function ownTailscaleAddress(local: string): boolean {
  const a = local.replace(/^::ffff:/i, '');
  if (!isTailscaleIPv4(a)) return false;
  for (const [name, list] of Object.entries(networkInterfaces())) {
    if (TAILSCALE_IFACE.test(name) && (list ?? []).some((i) => i.address === a)) return true;
  }
  return false;
}

/**
 * Through Tailscale Serve (a loopback proxy) or Tailscale itself, else straight over the local network. IDX-1364 D-5: "Tailscale" is
 * decided by where the connection ARRIVED (this Mac's own Tailscale address), never by the caller's address alone: anyone on a Wi-Fi
 * can send from a forged 100.x source to the Mac's Wi-Fi address.
 */
export function viaOf(req: IncomingMessage, awayHost?: string, ownTailscale: (local: string) => boolean = ownTailscaleAddress): Via {
  if (isAwayRequest(req, awayHost)) return 'away';
  if (isLoopback(req)) return 'tailscale';
  return isTailscaleIPv4(req.socket.remoteAddress ?? '') && ownTailscale(req.socket.localAddress ?? '') ? 'tailscale' : 'lan';
}

/**
 * IDX-1113: a request that came through the person's own away address (a tunnel on this Mac forwards it to loopback with the public
 * name as Host). Only a loopback connection can be one: a Host typed by anyone else on the network does not make it so.
 * It is not Tailscale: no Tailscale login applies. It still needs a paired device's token (or a one-time code) like every request.
 */
export function isAwayRequest(req: IncomingMessage, awayHost: string | undefined): boolean {
  if (!awayHost || !isLoopback(req)) return false;
  const named = namedHosts(req);
  return named.length > 0 && named.every((h) => h === awayHost || h === `${awayHost}:443`);
}

/** The names a request says it is for: Host, and X-Forwarded-Host when a proxy set one. Lower case. */
function namedHosts(req: IncomingMessage): string[] {
  return [header(req, 'host'), header(req, 'x-forwarded-host')]
    .filter((h): h is string => typeof h === 'string' && h.length > 0).map((h) => h.toLowerCase());
}

/** DNS rebinding guard: a Host (and any X-Forwarded-Host) must be one of this Mac's own names. */
export function hostAllowed(req: IncomingMessage, allowed: ReadonlySet<string>): boolean {
  const named = namedHosts(req);
  return named.length > 0 && named.every((h) => allowed.has(h));
}

/** A state-changing request (POST, WebSocket) must come from a page served by this Mac: its Origin's host is in the same list. */
export function sameOrigin(req: IncomingMessage, allowed: ReadonlySet<string>): boolean {
  const origin = header(req, 'origin');
  if (!origin) return false;
  try {
    const u = new URL(origin);
    return allowed.has(u.host.toLowerCase());
  } catch {
    return false;
  }
}

const isHttps = (req: IncomingMessage): boolean =>
  (isLoopback(req) && header(req, 'x-forwarded-proto') === 'https') || namedHosts(req).some((h) => h.split(':')[0]!.endsWith('.ts.net'));

/**
 * IDX-674 P1: the native app's device token, from `Authorization: Bearer <token>` only (never a query string: URLs end up in
 * logs and proxies). Anything that is not exactly the token's hex shape is ignored.
 */
export function readBearer(req: IncomingMessage): string | null {
  const v = header(req, 'authorization');
  if (!v) return null;
  const m = PHONE_REMOTE.native.bearerPattern.exec(v.trim());
  return m ? m[1]!.toLowerCase() : null;
}

/**
 * A socket or pairing request from the native app carries no browser Origin. Browsers always send Origin on WebSocket
 * upgrades and cross-site POSTs, and a page cannot set Authorization on a WebSocket, so "no Origin" is only accepted
 * together with the native client's own proof (a bearer token, or the native pairing flag). A request that does carry an
 * Origin must still name this Mac.
 */
/**
 * IDX-1372: the sealed and find paths carry no credential in the clear, and the native app is the only client. No Origin (Node, Android)
 * or an Origin naming this Mac's own address (iOS: SocketRocket always sends the dialled address as Origin) passes; any other is a page.
 */
export function linkOriginOk(req: IncomingMessage, allowed: ReadonlySet<string>): boolean {
  const origin = header(req, 'origin');
  if (origin === undefined) return true;
  let u: URL;
  try { u = new URL(origin); } catch { return false; }
  if (u.protocol !== 'http:' || u.pathname !== '/' || u.username !== '' || u.password !== '') return false;
  const host = u.host.toLowerCase();
  if (allowed.has(host)) return true;
  // The sealed listener answers on any address of this Mac: there the Origin must be the very address the phone dialled (its Host),
  // named by an IP address. A name (DNS, or a `.local` name anyone on the Wi-Fi can answer for over mDNS) can be rebound by a page: never.
  const bare = u.hostname.replace(/^\[|\]$/g, '');
  return (header(req, 'host') ?? '').toLowerCase() === host && isIP(bare) !== 0;
}

/**
 * Ticket 1376 (review 4, G-2/G-3): the Origin rule on the SEALED listener. No Origin (Node, Android) passes. Otherwise only the iPhone's
 * own shape passes: `http://<IPv4>:<sealed port>` with path `/` and no credentials, equal to the Host header, and that IPv4 address is
 * one of the addresses this listener answers on right now (`own`, read per request: Wi-Fi and DHCP changes count at once). A name of
 * any kind (DNS, `.local`) never passes, nor does the main listener's list (`localhost:<main port>` is the Mac's phone web app, not a
 * phone on this listener).
 */
export function sealedOriginOk(req: IncomingMessage, sealedPort: number, own: ReadonlySet<string>): boolean {
  const origin = header(req, 'origin');
  if (origin === undefined) return true;
  let u: URL;
  try { u = new URL(origin); } catch { return false; }
  if (u.protocol !== 'http:' || u.pathname !== '/' || u.username !== '' || u.password !== '' || u.search !== '' || u.hash !== '') return false;
  if (isIP(u.hostname) !== 4 || !own.has(u.hostname)) return false;
  if ((u.port === '' ? 80 : Number(u.port)) !== sealedPort) return false;
  return (header(req, 'host') ?? '').toLowerCase() === u.host.toLowerCase();
}

export function originOk(req: IncomingMessage, allowed: ReadonlySet<string>, native: boolean): boolean {
  if (header(req, 'origin') === undefined) return native;
  return sameOrigin(req, allowed);
}

/**
 * IDX-1185: Tailscale Serve sets `Tailscale-Funnel-Request: ?1` on public Funnel traffic and strips a client-sent copy
 * (tailscale `ipn/ipnlocal/serve.go` `addTailscaleIdentityHeaders`, read 2026-11-11). Any request that carries the header,
 * including an underscore spoof (`Tailscale_Funnel_Request`), is public-URL traffic and is refused. Node lower-cases names.
 */
export function isFunnelRequest(req: IncomingMessage): boolean {
  return Object.keys(req.headers).some((k) => k.replaceAll('_', '-').toLowerCase() === 'tailscale-funnel-request');
}

/** A loopback request that arrived through Tailscale Serve (identity headers, HTTPS forwarding, or the MagicDNS host). */
export function serveShaped(req: IncomingMessage): boolean {
  if (!isLoopback(req)) return false;
  if (header(req, 'x-forwarded-proto') === 'https') return true;
  if (header(req, 'tailscale-user-login') !== undefined) return true;
  if (header(req, 'tailscale-headers-info') !== undefined) return true;
  return namedHosts(req).some((h) => h.split(':')[0]!.endsWith('.ts.net'));
}

/**
 * IDX-1185: on Serve, `Tailscale-User-Login` must be this Mac's own login. Serve strips a client-sent copy and sets it from WhoIs
 * (https://tailscale.com/docs/features/tailscale-serve). A forged header on a connection that is not loopback is ignored.
 * A Serve-shaped request with no login, or a login we cannot check, is refused.
 */
export function serveLoginOk(req: IncomingMessage, macLogin: string | undefined): boolean {
  if (!serveShaped(req)) return true;
  const login = header(req, 'tailscale-user-login');
  return typeof macLogin === 'string' && macLogin.length > 0 && login === macLogin;
}

/** IDX-1185: the web cookie is idle after `cookieIdleMs`. A missing last-seen uses the pairing time. */
export function cookieFresh(device: { lastSeenAt?: number | undefined; pairedAt: number }, now: number): boolean {
  return now - (device.lastSeenAt ?? device.pairedAt) <= PHONE_REMOTE.cookieIdleMs;
}

/**
 * IDX-1335: a phone's token, bearer or cookie, works until 90 days pass without use (`cookieIdleMs`). There is no lifetime cap. Removing the
 * phone in Settings ends it at once (the device row is gone).
 */
export function credentialFresh(device: { lastSeenAt?: number | undefined; pairedAt: number }, now: number): boolean {
  return cookieFresh(device, now);
}

export function readCookie(req: IncomingMessage, name: string): string | null {
  for (const part of (header(req, 'cookie') ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) {
      try {
        return decodeURIComponent(part.slice(i + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

function securityHeaders(res: ServerResponse, csp: string): void {
  res.setHeader('Content-Security-Policy', csp);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
}

const appCsp = (req: IncomingMessage, relayBase?: string | null): string => {
  // IDX-1685: the web phone app may open the one relay this Mac is set up with (the sealed socket), and no other address.
  const sockets = [...namedHosts(req).flatMap((h) => [`ws://${h}`, `wss://${h}`]), ...(relayBase ? [relayBase] : [])].join(' ');
  return `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self' ${sockets}; manifest-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'`;
};

function send(res: ServerResponse, status: number, body: string, type = 'text/html; charset=utf-8'): void {
  res.statusCode = status;
  res.setHeader('Content-Type', type);
  res.setHeader('Cache-Control', 'no-store');
  res.end(body);
}

async function readBody(req: IncomingMessage, max: number): Promise<string | null> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > max) return null;
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * IDX-624: the phone gateway. One HTTP server: the pairing page and /api/pair (the only things that work without a paired
 * device's cookie), the phone app's files, and /ws, which opens one loopback socket to the host's own RPC per phone socket and
 * passes through only `PHONE_REMOTE.methods` (after `guard`) and `PHONE_REMOTE.events`.
 */
export async function startGateway(host: string, port: number, deps: GatewayDeps): Promise<Gateway> {
  const sockets = new Map<string, Set<PhoneLink>>();
  /** IDX-1347: the unsealed home Wi-Fi sockets, so turning plain home Wi-Fi off can end them. */
  const plainHomeLinks = new Set<PhoneLink>();
  const wss = new WebSocketServer({ noServer: true, maxPayload: PHONE_REMOTE.limits.maxFrameBytes });
  const staticRoot = deps.staticDir ? resolve(deps.staticDir) : null;
  const lastTouch = new Map<string, number>();
  let boundPort = port;
  /** IDX-1356: the sealed listener's bound port (null = none). */
  let sealedPort: number | null = null;
  /** A sealed phone's address list: the sealed listener's home addresses first, then the rest. */
  const sealedFirst = (list: readonly string[]): string[] =>
    [...new Set([...(sealedPort !== null && deps.sealed ? deps.sealed.addresses(sealedPort) : []), ...list])].slice(0, PHONE_REMOTE.native.maxAddresses + 2);
  const allowed = (): ReadonlySet<string> => deps.allowedHosts(boundPort);
  /** 421 for any request whose Host (or X-Forwarded-Host) is not this Mac's own name (DNS rebinding). */
  const misdirected = (req: IncomingMessage): boolean => {
    if (hostAllowed(req, allowed())) return false;
    for (const h of namedHosts(req)) deps.onUnknownHost?.(h);
    return true;
  };
  /** The device is still paired (it may have been removed while its socket was opening). */
  const stillPaired = (id: string): boolean => deps.store.devices().some((d) => d.id === id);

  /**
   * The paired device of a request: the web app's cookie, or the native app's bearer token (same store, same hash). IDX-1347: a token
   * from a sealed pairing is accepted only over https (Tailscale Serve, shown by its headers, or the away address); on any plain
   * connection, a bare loopback one included, it is refused ('sealedOnly'). Its own seal and the relay are separate paths.
   */
  const deviceOf = (req: IncomingMessage): StoredDevice | 'sealedOnly' | null => {
    const bearer = readBearer(req);
    const cred = deps.store.credential(bearer ?? readCookie(req, PHONE_REMOTE.cookieName));
    if (!cred) return null;
    if (!(bearer ? credentialFresh(cred.device, deps.now()) : cookieFresh(cred.device, deps.now()))) return null;
    if (cred.sealedOnly && !(isAwayRequest(req, awayHost()) || serveShaped(req))) return 'sealedOnly';
    return cred.device;
  };

  /** Funnel and a Serve login that is not this Mac's are refused before any pairing code is used or any device is written. */
  const awayHost = (): string | undefined => deps.awayHost?.();
  const ownTs = deps.ownTailscale ?? ownTailscaleAddress;
  const blocked = (req: IncomingMessage): boolean => isFunnelRequest(req) || (!isAwayRequest(req, awayHost()) && !serveLoginOk(req, deps.macLogin?.()));
  /** IDX-1347: a request straight over the home network (not loopback, not Tailscale) while the person turned plain home Wi-Fi off. */
  const plainRefused = (req: IncomingMessage): boolean => deps.plainHome?.() === false && viaOf(req, awayHost(), ownTs) === 'lan';
  const linkConnects = new Map<string, number[]>();
  /** IDX-1347: sealed-path sockets that have not finished their handshake (ended on close; at most a few per address at once). */
  const linkPending = new Map<WebSocket, string>();
  const pendingFrom = (addr: string): number => { let n = 0; for (const a of linkPending.values()) if (a === addr) n += 1; return n; };
  /** Pre-handshake limit on the sealed path, per socket address. */
  const limiter = (store: Map<string, number[]>, max: number) => (addr: string): boolean => {
    const t = deps.now();
    const recent = (store.get(addr) ?? []).filter((x) => t - x < PHONE_LINK.connectWindowMs);
    recent.push(t);
    store.set(addr, recent);
    if (store.size > 1000) for (const [k, v] of store) if (v.every((x) => t - x >= PHONE_LINK.connectWindowMs)) store.delete(k);
    return recent.length > max;
  };
  const linkLimited = limiter(linkConnects, PHONE_LINK.connectsPerMinute);
  /** R5-7: `/v1/find` has its own per-address counter, so find upgrades never make that address's sealed link answer 429. */
  const findLimited = limiter(new Map<string, number[]>(), PHONE_FIND.upgradesPerMinute);
  const touch = (device: StoredDevice, via: Via, force = false): void => {
    const t = deps.now();
    if (!force && t - (lastTouch.get(device.id) ?? 0) < PHONE_REMOTE.limits.lastSeenWriteMs) return;
    lastTouch.set(device.id, t);
    deps.store.touch(device.id, t, via);
  };

  const protocolOf = (v: unknown): ProtocolRange | null => {
    const r = v as { current?: unknown; min?: unknown } | null;
    return r && Number.isInteger(r.current) && Number.isInteger(r.min) ? { current: r.current as number, min: r.min as number } : null;
  };
  const hostVersion = (): string => deps.hostVersion ?? HOST_VERSION;
  /** IDX-746: what this Mac is, for the phone's probe and the pairing reply. Versions and ids only. */
  const capabilities = (): Record<string, unknown> => ({
    hostVersion: hostVersion(),
    protocol: { ...PHONE_COMPAT.protocol },
    features: PHONE_COMPAT.features.map((f) => f.id),
  });

  const servePair = (req: IncomingMessage, res: ServerResponse, status: number): void => {
    const nonce = randomBytes(PHONE_REMOTE.nonceBytes).toString('base64');
    securityHeaders(res, `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`);
    send(res, status, pairPage(nonce));
  };

  /** An unsealed phone is told plain home addresses only while the person has plain home Wi-Fi on: they would carry its token unencrypted. */
  const unsealedList = (list: readonly string[]): string[] => (deps.plainHome?.() === false ? list.filter((a) => !isPlainHome(a)) : [...list]);

  const handlePair = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    securityHeaders(res, "default-src 'none'; frame-ancestors 'none'");
    const raw = await readBody(req, PHONE_REMOTE.pairBodyMaxBytes);
    let body: Record<string, unknown> = {};
    try {
      const v = raw === null ? null : (JSON.parse(raw) as unknown);
      if (typeof v === 'object' && v !== null) body = v as Record<string, unknown>;
    } catch { /* empty body below */ }
    // IDX-674 P1: the native app pairs without a browser Origin and gets its token in the reply body (kept in the Keychain).
    const native = body.client === PHONE_REMOTE.native.pairClient;
    if (!originOk(req, allowed(), native)) return send(res, S.forbidden, JSON.stringify({ error: 'failed' }), 'application/json');
    // IDX-746: the phone's own version rides along (an older Mac ignores it). Only a plain version string is believed, and only logged.
    const appVersion = isVersionString(body.appVersion) ? body.appVersion : null;
    const code = typeof body.code === 'string' ? body.code : '';
    const name = (typeof body.name === 'string' ? body.name.trim() : '').slice(0, PHONE_REMOTE.pairing.deviceNameMaxChars) || PHONE_REMOTE.pairPage.defaultName;
    // IDX-1335: a step-up key comes only with a native pairing, is checked here, and is kept for this phone for good. A bad one is not stored.
    const stepUpKey = native && validStepUpKey(body.stepUpKey) ? body.stepUpKey : undefined;
    const result = deps.pairing.consume(code, clientAddress(req));
    if (result !== 'ok') {
      deps.log(`phone pairing refused (${result})`);
      deps.onPairRefused?.(result);
      if (result === 'limited' || deps.pairing.locked()) deps.onChange(); // Settings says: make a new code
      return send(res, result === 'limited' ? S.tooMany : result === 'expired' ? S.gone : S.forbidden, JSON.stringify({ error: result }), 'application/json');
    }
    const added = deps.store.add(name, deps.now(), stepUpKey, { native });
    if (!added) return send(res, S.conflict, JSON.stringify({ error: 'full' }), 'application/json');
    touch(added.device, viaOf(req, awayHost(), ownTs), true);
    const reported = protocolOf(body.protocol);
    const told = cleanDeviceInfo(body.device);
    if (appVersion || reported || told) deps.store.setApp(added.device.id, { version: appVersion ?? undefined, protocol: reported ?? undefined, device: told });
    if (native) {
      deps.log(`phone paired (${added.device.id}, native app${appVersion ? ` ${appVersion}` : ''})`);
      deps.onChange();
      return send(res, S.ok, JSON.stringify({ ok: true, token: added.token, deviceId: added.device.id, ...(deps.addresses ? { addresses: unsealedList(deps.addresses()) } : {}), ...(stepUpKey && deps.stepUpMacId ? { stepUp: { macId: deps.stepUpMacId() } } : {}), ...capabilities() }), 'application/json');
    }
    const secure = isHttps(req) ? '; Secure' : '';
    res.setHeader('Set-Cookie', `${PHONE_REMOTE.cookieName}=${added.token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${PHONE_REMOTE.cookieMaxAgeSec}${secure}`);
    deps.log(`phone paired (${added.device.id})`);
    deps.onChange();
    send(res, S.ok, JSON.stringify({ ok: true }), 'application/json');
  };

  const serveStatic = (req: IncomingMessage, res: ServerResponse, pathname: string): void => {
    if (!staticRoot || !existsSync(join(staticRoot, 'index.html'))) {
      securityHeaders(res, "default-src 'none'; frame-ancestors 'none'");
      return send(res, S.unavailable, notBuiltPage());
    }
    let rel: string;
    try {
      rel = normalize(decodeURIComponent(pathname)).replace(/^([/\\])+/, '');
    } catch {
      return send(res, S.badRequest, '');
    }
    let file = resolve(staticRoot, rel);
    if (file !== staticRoot && !file.startsWith(staticRoot + sep)) return send(res, S.notFound, '');
    let isFile = false;
    try { isFile = statSync(file).isFile(); } catch { isFile = false; }
    // A missing file with an extension (an asset, the icon, the manifest) is 404; only an app route falls back to index.html.
    if (!isFile && extname(pathname) !== '') return send(res, S.notFound, '');
    if (!isFile) file = join(staticRoot, 'index.html');
    const ext = extname(file);
    securityHeaders(res, appCsp(req, deps.relayBase?.() ?? null));
    res.statusCode = S.ok;
    res.setHeader('Content-Type', TYPES[ext] ?? 'application/octet-stream');
    res.setHeader('Cache-Control', file.includes(`${sep}assets${sep}`) ? 'public, max-age=31536000, immutable' : 'no-store');
    if (req.method === 'HEAD') return void res.end();
    createReadStream(file).on('error', () => res.destroy()).pipe(res);
  };

  /**
   * IDX-1369 (review 3, F-1): a `POST /api/pair` refused because it came in the clear on the Wi-Fi. Its code was exposed on the way: if it
   * is the live code, that code ends now and the Mac says an iPhone with an app too old for encrypted pairing tried. A body without the
   * live code (junk, a guess, an old code) changes nothing and raises no notice. The caller's answer is the same either way.
   */
  const refuseClearPair = async (req: IncomingMessage): Promise<void> => {
    const raw = await readBody(req, PHONE_REMOTE.pairBodyMaxBytes).catch(() => null);
    let code = '';
    try {
      const v = raw === null ? null : (JSON.parse(raw) as unknown);
      if (typeof v === 'object' && v !== null && typeof (v as { code?: unknown }).code === 'string') code = (v as { code: string }).code;
    } catch { /* not JSON: no code */ }
    if (!code || !deps.pairing.burnIfLive(code)) return;
    deps.log('phone pairing code sent in the clear on the Wi-Fi: ended');
    deps.onPairRefused?.('appOld');
    deps.onCodeExposed?.();
  };

  /**
   * Review D-9 / IDX-1365: `/api/info` for a caller straight over the Wi-Fi with plain home Wi-Fi off (the sealed listener answers no
   * plain request at all). Exactly the fields the oldest
   * shipped iPhone app (the 23 Nov Nightly, from before the QR carried the room) reads before it pairs inside the seal: what this is,
   * its version and protocol (`probeHost`), that it pairs natively, and the sealed path (`linkInfoOf`: the room, and the one feature id
   * it checks, the sealed path's own; that app sends nothing when it is missing). No other feature, no find id.
   */
  const wifiInfo = (): string => JSON.stringify({ app: 'idx', hostVersion: hostVersion(), protocol: { ...PHONE_COMPAT.protocol }, features: [PHONE_LINK.feature], pairing: { native: true }, link: { path: PHONE_LINK.path, room: deps.store.linkRoom() } });

  /** IDX-1683: a Serve request with a login header the cached probe does not confirm: ask the host to read Tailscale again, then decide. */
  const needsLoginRefresh = (req: IncomingMessage): boolean =>
    deps.refreshMacLogin !== undefined && !isFunnelRequest(req) && !isAwayRequest(req, awayHost()) && serveShaped(req)
    && header(req, 'tailscale-user-login') !== undefined && !serveLoginOk(req, deps.macLogin?.());
  let unknownLoginLogged = false;
  const refreshLogin = async (): Promise<void> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        deps.refreshMacLogin!(),
        new Promise<void>((resolve) => { timer = setTimeout(resolve, PHONE_REMOTE.tailscale.statusTimeoutMs); }),
      ]);
    } catch { /* a failed probe stays a refusal */ } finally { if (timer) clearTimeout(timer); }
    const known = typeof deps.macLogin?.() === 'string' && deps.macLogin?.() !== '';
    if (known) unknownLoginLogged = false;
    else if (!unknownLoginLogged) { unknownLoginLogged = true; deps.log("phone: a Tailscale Serve request was refused because this Mac's Tailscale login is not known (Tailscale not running or not signed in?)"); }
  };

  const server = createServer((req, res) => {
    if (needsLoginRefresh(req)) { void refreshLogin().then(() => handleRequest(req, res)); return; }
    handleRequest(req, res);
  });
  const handleRequest = (req: IncomingMessage, res: ServerResponse): void => {
    if (blocked(req)) return send(res, S.forbidden, '');
    if (misdirected(req)) return send(res, PHONE_REMOTE.misdirected, '');
    const pathname = new URL(req.url ?? '/', 'http://phone').pathname;
    if (req.method === 'POST' && pathname === '/api/pair') {
      if (plainRefused(req)) {
        void refuseClearPair(req).catch(() => undefined).finally(() => { if (!res.headersSent) send(res, S.forbidden, JSON.stringify({ error: 'failed' }), 'application/json'); });
        return;
      }
      void handlePair(req, res).catch((err: unknown) => { deps.log('phone pairing failed', err); if (!res.headersSent) send(res, S.error, ''); });
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, S.methodNotAllowed, '');
    // IDX-746: the probe works without a paired device (the Host check above still applies): the phone asks before it sends a code.
    if (pathname === PHONE_COMPAT.infoPath) {
      securityHeaders(res, "default-src 'none'; frame-ancestors 'none'");
      // Review D-9: a caller straight over the Wi-Fi with plain home Wi-Fi off gets only what an iPhone app from before the QR carried
      // the room still needs to pair inside the seal (what it is, its version and protocol, the sealed path's room). No feature list and
      // no find id: the current app reads the room from the QR and asks nothing here. Tailscale, Serve and plain home Wi-Fi get it all.
      if (plainRefused(req)) return send(res, S.ok, wifiInfo(), 'application/json');
      return send(res, S.ok, JSON.stringify({ app: 'idx', ...capabilities(), pairing: { native: true }, phone: { min: PHONE_COMPAT.phoneMin }, link: { path: PHONE_LINK.path, room: deps.store.linkRoom() }, find: { id: deps.store.findId() } }), 'application/json');
    }
    // IDX-1347: the pairing QR's sealed-path secret rides in the query, which a browser sends in the clear: once seen here it is dropped.
    if (pathname === '/pair') {
      const s = new URL(req.url ?? '/', 'http://phone').searchParams.get(PHONE_LINK.qrParam);
      if (s && deps.store.isLinkPending(s)) deps.store.clearLinkPending();
    }
    // IDX-1113: Nightly phone updates (checked below) keep working with plain home Wi-Fi off: they carry no chat access.
    if (plainRefused(req) && !(deps.nightly && pathname.startsWith(PHONE_UPDATES.routePrefix))) return send(res, S.forbidden, '');
    // The Home Screen icon and manifest hold no data, and browsers fetch them without cookies (iOS when adding to the Home Screen).
    if (PUBLIC_FILES.has(pathname)) return serveStatic(req, res, pathname);
    // IDX-1113: Nightly phone updates carry their own proof (the device's update key), after the Host and Funnel checks above.
    if (deps.nightly && handleNightlyUpdate(req, res, pathname, `${isHttps(req) ? 'https' : 'http'}://${header(req, 'host') ?? ''}`, deps.nightly)) return;
    const who = deviceOf(req);
    if (who === 'sealedOnly') return send(res, S.forbidden, '');
    const device = who;
    if (pathname === DESKTOP_BROWSER.pagePath || pathname === `${DESKTOP_BROWSER.pagePath}/`) {
      if (!deps.desktopEnabled?.()) {
        securityHeaders(res, "default-src 'none'; frame-ancestors 'none'");
        return send(res, S.notFound, DESKTOP_BROWSER.copy.off);
      }
      if (!device) return servePair(req, res, S.unauthorized);
      const nonce = randomBytes(PHONE_REMOTE.nonceBytes).toString('base64');
      securityHeaders(res, `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`);
      return send(res, S.ok, desktopPage(nonce));
    }
    if (pathname === '/pair' || !device) {
      if (device) {
        res.statusCode = S.found;
        res.setHeader('Location', '/');
        return void res.end();
      }
      return servePair(req, res, pathname === '/pair' ? S.ok : S.unauthorized);
    }
    serveStatic(req, res, pathname);
  };
  server.headersTimeout = PHONE_REMOTE.limits.preAuthTimeoutMs;
  server.requestTimeout = PHONE_REMOTE.limits.preAuthTimeoutMs;
  capSockets(server);

  const reject = (socket: Duplex, status: string): void => {
    socket.write(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    socket.destroy();
  };

  /**
   * IDX-1372: one log line when the sealed or find path refuses an upgrade before any exchange, so a phone that "could not reach" the
   * Mac leaves a trace. Names the reason, the Origin (scheme, host and port only), the caller's address and the listener's port: never
   * a header value, query or token. At most one line per address and reason a minute.
   */
  const refusedLogged = new Map<string, number>();
  const logRefused = (req: IncomingMessage, path: string, why: 'origin' | 'credential' | 'query'): void => {
    const addr = clientAddress(req);
    const k = `${addr} ${path} ${why}`;
    const t = deps.now();
    if (t - (refusedLogged.get(k) ?? -Infinity) < 60_000) return;
    if (refusedLogged.size > 500) refusedLogged.clear();
    refusedLogged.set(k, t);
    let origin = '';
    if (why === 'origin') { try { const u = new URL(header(req, 'origin') ?? ''); origin = ` origin=${u.protocol}//${u.host}`; } catch { origin = ' origin=(not a URL)'; } }
    deps.log(`phone ${path} upgrade refused (403): ${why}${origin} from ${addr} on :${req.socket.localPort ?? '?'}`);
  };
  /** Ticket 1376: the addresses the sealed listener answers on, read now (never a set kept from start). Loopback always. */
  const sealedOwn = (): ReadonlySet<string> => {
    const out = new Set<string>(['127.0.0.1']);
    const list = deps.sealed?.ownAddresses ? deps.sealed.ownAddresses() : Object.values(networkInterfaces()).flatMap((l) => (l ?? []).filter((a) => a.family === 'IPv4').map((a) => a.address));
    for (const ip of list) if (isIP(ip) === 4) out.add(ip);
    return out;
  };
  /** IDX-1372: why the sealed or find path refuses this upgrade, or null to go on. Ticket 1376: the sealed listener has its own Origin rule. */
  const linkRefusal = (req: IncomingMessage, url: URL, onSealed: boolean): 'origin' | 'credential' | 'query' | null =>
    !(onSealed && sealedPort !== null ? sealedOriginOk(req, sealedPort, sealedOwn()) : linkOriginOk(req, allowed())) ? 'origin'
      : readBearer(req) !== null ? 'credential' : url.search !== '' ? 'query' : null;

  /** IDX-1347: the sealed path (on the main listener and the sealed listener alike). */
  const linkUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer, url: URL, onSealed: boolean): void => {
    // IDX-1347: the sealed path. Only the native app uses it: a page from another site is refused, and so is any credential outside
    // the seal. Who the phone is gets proven inside the seal, then the gateway serves it like any other socket.
    // IDX-1372: the iPhone's WebSocket (SocketRocket under React Native) always sends `Origin: http://<the address it dialled>`, so an
    // Origin is accepted when its host is one of this Mac's own (the same rule as `/ws`); any other Origin is still refused.
    const refusal = linkRefusal(req, url, onSealed);
    if (refusal) { logRefused(req, PHONE_LINK.path, refusal); return reject(socket, '403 Forbidden'); }
    const addr = clientAddress(req);
    if (linkLimited(addr) || pendingFrom(addr) >= PHONE_LINK.pendingPerAddress) return reject(socket, '429 Too Many Requests');
    const via = viaOf(req, awayHost(), ownTs);
    wss.handleUpgrade(req, socket, head, (ws) => {
      linkPending.set(ws, addr);
      ws.once('close', () => linkPending.delete(ws));
      startLinkLeg(ws, {
        store: deps.store, pairing: deps.pairing, now: deps.now, clientAddress: addr, capabilities, addresses: () => sealedFirst(deps.addresses?.() ?? []),
        stepUpMacId: () => deps.stepUpMacId?.() ?? '', validKey: validStepUpKey, fresh: (d) => credentialFresh(d, deps.now()),
        ...(deps.onPairRefused ? { refused: deps.onPairRefused } : {}),
        adopt: (link, device) => {
          linkPending.delete(ws);
          if (!stillPaired(device.id) || (sockets.get(device.id)?.size ?? 0) >= PHONE_REMOTE.limits.connectionsPerDevice) return false;
          phoneSocket(socket);
          onPhone(link, device, via, undefined, 'phone', true);
          return true;
        },
        replaced: (id) => {
          for (const l of sockets.get(id) ?? []) l.terminate();
          if (deps.store.remove(id)) deps.log(`phone paired again: its earlier pairing ended (${id})`);
        },
        log: (m) => deps.log(m), onChange: deps.onChange,
      });
    });
  };

  /** IDX-1356: unfinished find sockets per address. */
  const findPending = new Map<WebSocket, string>();
  /** IDX-1356: the find pairing, on the sealed listener only. No credential of any kind is read here. */
  const findUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer, url: URL): void => {
    const sealed = deps.sealed;
    if (!sealed) return reject(socket, '403 Forbidden');
    const refusal = linkRefusal(req, url, true);
    if (refusal) { logRefused(req, PHONE_FIND.path, refusal); return reject(socket, '403 Forbidden'); }
    const addr = clientAddress(req);
    let open = 0;
    for (const a of findPending.values()) if (a === addr) open += 1;
    if (findLimited(addr) || open >= PHONE_FIND.pendingPerAddress) return reject(socket, '429 Too Many Requests');
    wss.handleUpgrade(req, socket, head, (ws) => {
      findPending.set(ws, addr);
      ws.once('close', () => findPending.delete(ws));
      startFindLeg(ws, {
        store: deps.store, requests: sealed.requests, now: deps.now, clientAddress: addr, via: viaOf(req, awayHost(), ownTs), scope: sealed.scope, capabilities,
        addresses: () => sealedFirst(deps.addresses?.() ?? []), stepUpMacId: () => deps.stepUpMacId?.() ?? '', validKey: validStepUpKey,
        sealingReady: sealed.sealingReady, log: (m) => deps.log(m), onChange: deps.onChange,
        ...(sealed.onFindPaired ? { onFindPaired: sealed.onFindPaired } : {}),
        ...(sealed.pairAllowed ? { pairAllowed: sealed.pairAllowed } : {}),
      });
    });
  };

  server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    if (needsLoginRefresh(req)) { void refreshLogin().then(() => handleUpgrade(req, socket, head)); return; }
    handleUpgrade(req, socket, head);
  });
  const handleUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer): void => {
    try {
      const url = new URL(req.url ?? '/', 'http://phone');
      const pathname = url.pathname;
      const desktopSocket = pathname === DESKTOP_BROWSER.wsPath;
      if (isFunnelRequest(req) || !serveLoginOk(req, deps.macLogin?.())) return reject(socket, '403 Forbidden');
      if (misdirected(req)) return reject(socket, '421 Misdirected Request');
      if (pathname === PHONE_LINK.path) return linkUpgrade(req, socket, head, url, false);
      if (plainRefused(req)) return reject(socket, '403 Forbidden');
      if (pathname !== '/ws' && !desktopSocket) return reject(socket, '404 Not Found');
      // Browser chat is a separate socket. It stays closed until its Labs switch is on.
      if (desktopSocket && !deps.desktopEnabled?.()) return reject(socket, '404 Not Found');
      // A token in the address is never a credential (it would land in logs). The cookie or the bearer header is the proof.
      if (url.searchParams.has('token')) return reject(socket, '401 Unauthorized');
      if (!originOk(req, allowed(), readBearer(req) !== null)) return reject(socket, '403 Forbidden');
      const who = deviceOf(req);
      if (who === 'sealedOnly') return reject(socket, '403 Forbidden');
      const device = who;
      if (!device) return reject(socket, '401 Unauthorized');
      if ((sockets.get(device.id)?.size ?? 0) >= PHONE_REMOTE.limits.connectionsPerDevice) return reject(socket, '429 Too Many Requests');
      const via = viaOf(req, awayHost(), ownTs);
      const origin = header(req, 'origin');
      wss.handleUpgrade(req, socket, head, (ws) => {
        // Removed while the upgrade was in flight: the socket never starts.
        if (!stillPaired(device.id)) return void ws.close(PHONE_REMOTE.wsCloseRevoked, 'removed');
        phoneSocket(socket);
        onPhone(linkFromNodeSocket(ws), device, via, origin, desktopSocket ? 'desktop' : 'phone', false);
      });
    } catch {
      socket.destroy();
    }
  };

  function onPhone(link: PhoneLink, device: StoredDevice, via: Via, origin: string | undefined, surface: 'phone' | 'desktop', sealed: boolean): void {
    const set = sockets.get(device.id) ?? new Set<PhoneLink>();
    sockets.set(device.id, set);
    set.add(link);
    if (via === 'lan' && !sealed) plainHomeLinks.add(link);
    touch(device, via, true);
    deps.onChange();
    const bucket = new TokenBucket(PHONE_REMOTE.limits.callsPerSecond, PHONE_REMOTE.limits.burst, deps.now);
    const upstream = new WebSocket(deps.upstreamUrl());
    const waiting: string[] = [];
    let alive = true;
    /** Feature ids this socket advertised in host.hello. Empty until then, so alerts-fcm stays closed. */
    let advertised = new Set<string>();
    /** What this socket's phone said it is. Until hello, the version stored at pairing. Unknown stays on the old-phone wire. */
    let phoneVersion: string | undefined = device.app?.version;
    /** IDX-1344: ids of this socket's `host.hello` calls from a native phone: their answers get the Mac's current addresses. */
    const helloIds = new Set<number>();
    /** IDX-1899: ids of this socket's `session.messages` calls: their answers go out with long tool outputs shortened. */
    const pageIds = new Set<number>();
    /** Ids of this socket's `session.diff` calls: their answers are cut to what a phone draws. */
    const diffIds = new Set<number>();
    /** Chats this socket has read messages of: their streamed words are forwarded. */
    const readChats = new Set<string>();
    const frameForPhone = (raw: string, decoded: DecodedFrame): string => {
      if (surface !== 'phone') return raw;
      const tail = advertised.has(PHONE_OUTPUT.feature);
      const shape = phoneNeedsWireShape(phoneVersion);
      if (decoded.kind === 'result') {
        const page = decoded.frame.id !== null && pageIds.delete(decoded.frame.id);
        const diff = decoded.frame.id !== null && diffIds.delete(decoded.frame.id);
        const short = diff ? trimDiffResult(decoded.frame.result) : page && tail ? trimMessagesResult(decoded.frame.result) : decoded.frame.result;
        const result = shape ? shapeWireForPhone(short, phoneVersion) : short;
        return result === decoded.frame.result ? raw : encodeResult(decoded.frame.id, result);
      }
      if (decoded.kind === 'notification') {
        const short = tail && decoded.frame.method === 'session.event' ? trimSessionEvent(decoded.frame.params) : decoded.frame.params;
        const params = shape ? shapeWireForPhone(short, phoneVersion) : short;
        return params === decoded.frame.params ? raw : encodeNotification(decoded.frame.method, params);
      }
      return raw;
    };
    const toPhone = (frame: string): void => {
      if (link.readyState !== WebSocket.OPEN) return;
      if (link.maxBytes === undefined || Buffer.byteLength(frame) <= link.maxBytes) return link.send(frame);
      // Too large for the seal: the call gets an error (an event is dropped) and the connection stays.
      const decoded = decodeFrame(frame);
      deps.log(`phone frame too large for the sealed path (${Buffer.byteLength(frame)} bytes), not sent`);
      if (decoded?.kind === 'result') link.send(encodeError(decoded.frame.id, new RpcError(RpcErrorCode.InternalError, PHONE_OUTPUT.copy.tooBig)));
    };
    const toHost = (frame: string): void => {
      if (upstream.readyState === WebSocket.OPEN) upstream.send(frame);
      else if (upstream.readyState === WebSocket.CONNECTING) {
        // IDX-1196: frames held while the host socket opens are capped (a phone could otherwise grow this without limit).
        if (waiting.length >= PHONE_REMOTE.limits.burst) {
          if (link.readyState === WebSocket.OPEN) link.close(PHONE_REMOTE.wsCloseOverflow);
          return;
        }
        waiting.push(frame);
      }
    };
    upstream.on('open', () => { for (const f of waiting.splice(0)) upstream.send(f); });
    upstream.on('error', (err) => deps.log('phone upstream error', err));
    upstream.on('close', () => { if (link.readyState === WebSocket.OPEN) link.close(PHONE_REMOTE.wsCloseHostGone, 'host closed'); });
    upstream.on('message', (data, isBinary) => {
      if (isBinary) return;
      const raw = data.toString();
      const decoded = decodeFrame(raw);
      if (!decoded) return;
      if (decoded.kind === 'notification') {
        const eventOk = surface === 'desktop'
          ? (DESKTOP_BROWSER.events as readonly string[]).includes(decoded.frame.method)
          : eventAllowed(decoded.frame.method);
        // A phone gets the words only of chats it has read on this socket (it reads a chat to show it, and reads again after a reconnect).
        // Every other chat's stream was parsed and thrown away there, many times a second.
        if (eventOk && !(surface === 'phone' && unreadText(decoded.frame.method, decoded.frame.params, readChats))) toPhone(frameForPhone(raw, decoded));
        return;
      }
      if (decoded.kind === 'result' && decoded.frame.id !== null && helloIds.delete(decoded.frame.id)) {
        const r = decoded.frame.result;
        // Additive: an older phone's decoder drops the unknown field. A failing address list never blocks the hello.
        let addresses: string[] | null = null;
        try { addresses = deps.addresses?.() ?? null; } catch { addresses = null; }
        // IDX-1347: a sealed phone never gets the list over a plain home Wi-Fi socket (a sniffer would learn the away address). Such a
        // socket cannot open for it anyway; this keeps it so. Unsealed phones get it as before (#1301).
        if (device.tokenSealed && via === 'lan' && !sealed) addresses = null;
        if (addresses && !device.tokenSealed) addresses = unsealedList(addresses);
        // IDX-1356: a sealed phone also gets the sealed listener's addresses, first (they answer even with home Wi-Fi's plain path off).
        if (addresses && device.tokenSealed) addresses = sealedFirst(addresses);
        if (addresses && r !== null && typeof r === 'object' && !Array.isArray(r)) {
          const next = encodeResult(decoded.frame.id, { ...(r as object), addresses });
          const again = decodeFrame(next);
          return toPhone(again ? frameForPhone(next, again) : next);
        }
      }
      if (decoded.kind === 'error' && decoded.frame.id !== null) { helloIds.delete(decoded.frame.id); pageIds.delete(decoded.frame.id); diffIds.delete(decoded.frame.id); }
      if (decoded.kind === 'result' || decoded.kind === 'error') toPhone(decoded.kind === 'result' ? frameForPhone(raw, decoded) : raw);
    });
    link.onPong(() => { alive = true; });
    const beat = setInterval(() => {
      if (!alive) return void link.terminate();
      alive = false;
      link.ping();
    }, PHONE_REMOTE.limits.heartbeatMs);
    beat.unref();
    link.onMessage((text) => {
      const decoded = decodeFrame(text);
      if (!decoded || decoded.kind !== 'request') return toPhone(encodeError(null, new RpcError(RpcErrorCode.InvalidRequest, 'Invalid request')));
      const { id, method, params } = decoded.frame;
      if (surface === 'desktop' && !(DESKTOP_BROWSER.methods as readonly string[]).includes(method)) {
        return toPhone(encodeError(id, new RpcError(RpcErrorCode.Forbidden, DESKTOP_BROWSER.copy.unavailable)));
      }
      if (!stillPaired(device.id)) return void link.close(PHONE_REMOTE.wsCloseRevoked, 'removed');
      if (!bucket.take()) return toPhone(encodeError(id, new RpcError(RpcErrorCode.Forbidden, 'Too many requests. Slow down.')));
      touch(device, via);
      void deps.guard(method, params, { deviceId: device.id, origin }).then((g) => {
        // IDX-1196: the phone can be removed (or its socket closed) while the guard awaits; a revoked call is never forwarded.
        const paired = stillPaired(device.id);
        if (!paired || link.readyState !== WebSocket.OPEN) {
          if (!paired && link.readyState === WebSocket.OPEN) link.close(PHONE_REMOTE.wsCloseRevoked, 'removed');
          return;
        }
        if (!g.ok) return toPhone(encodeError(id, new RpcError(RpcErrorCode.Forbidden, g.message)));
        if (method === 'session.answerPermission') {
          const a = g.params as { permissionId?: unknown; decision?: unknown };
          if (typeof a.permissionId === 'string' && typeof a.decision === 'string') deps.onAnswer?.(a.permissionId, a.decision);
          // IDX-1183: the transcript's decision line says it came from the phone (set here, from the socket, never taken from what the phone sends).
          g.params = { ...(g.params as object), via: 'phone', phoneName: device.name, phonePath: via };
        }
        // IDX-1113: the chat's "turned on from <phone>" line names the device from the socket, never what the phone sent.
        if (method === 'session.setMode' || method === 'session.create' || method === 'session.quickStart') g.params = { ...(g.params as object), phoneName: device.name };
        {
          const a = g.params as { id?: unknown; sessionId?: unknown } | null;
          const sid = typeof a?.sessionId === 'string' ? a.sessionId : method.startsWith('session.') && typeof a?.id === 'string' ? a.id : null;
          if (sid) { try { deps.onSessionCall?.(sid); } catch { /* never blocks the call */ } }
        }
        if (method === 'host.hello') {
          // IDX-746: the phone's own version, for Settings ▸ Phone (versions only; the hello itself is answered by the host).
          const a = g.params as { appVersion?: unknown; protocol?: unknown; features?: unknown; device?: unknown } | null;
          const v = isVersionString(a?.appVersion) ? a.appVersion : undefined;
          if (v) phoneVersion = v;
          const pr = protocolOf(a?.protocol) ?? undefined;
          // IDX-1373: every connect refreshes what the phone is, so an older pairing is named once its app says so.
          const told = cleanDeviceInfo(a?.device);
          if (v || pr || told) { deps.store.setApp(device.id, { version: v, protocol: pr, device: told }); if (told) deps.onChange(); }
          advertised = new Set(Array.isArray(a?.features) ? a.features.filter((x): x is string => typeof x === 'string' && x.length <= PHONE_COMPAT.versionMaxChars) : []);
          if (surface === 'phone' && (a as { client?: unknown } | null)?.client === 'native') { helloIds.add(id); deps.store.markNative(device.id); }
        }
        // IDX-1134: fcm answers exist only for a phone that advertised alerts-fcm on this socket.
        const feat = featureOfMethod(method);
        if (feat?.id === 'alerts-fcm' && !advertised.has(feat.id)) {
          return toPhone(encodeError(id, new RpcError(PHONE_COMPAT.notSupportedCode, PHONE_COMPAT.copy.notSupported(feat.id, feat.since), { feature: feat.id, since: feat.since })));
        }
        if (method === 'session.interrupt') {
          const a = g.params as { id?: unknown };
          if (typeof a.id === 'string') deps.onStop?.(a.id);
        }
        if (method === 'session.messages') {
          pageIds.add(id);
          const chat = (g.params as { id?: unknown } | null)?.id;
          if (typeof chat === 'string') readChats.add(chat);
        }
        if (method === 'session.diff' && surface === 'phone') diffIds.add(id);
        toHost(encodeRequest(id, method, g.params));
      }, (err: unknown) => {
        deps.log('phone guard failed', err);
        toPhone(encodeError(id, new RpcError(RpcErrorCode.InternalError, 'Internal error')));
      });
    });
    link.onError((err) => deps.log('phone socket error', err));
    link.onClose(() => {
      clearInterval(beat);
      upstream.close();
      set.delete(link);
      plainHomeLinks.delete(link);
      if (set.size === 0) sockets.delete(device.id);
      deps.onChange();
    });
  }

  await new Promise<void>((ok, fail) => {
    server.once('error', fail);
    server.listen(port, host, () => { server.off('error', fail); boundPort = (server.address() as AddressInfo).port; ok(); });
  });

  // IDX-1356: the sealed listener. Plain requests get an empty 404; only the two sealed WebSockets are upgraded.
  let sealedServer: ReturnType<typeof createServer> | null = null;
  if (deps.sealed) {
    const sv = createServer((req, res) => {
      const path = new URL(req.url ?? '/', 'http://phone').pathname;
      const notFound = (): void => { if (res.headersSent) return; res.statusCode = S.notFound; res.setHeader('Content-Length', '0'); res.end(); };
      // IDX-1365 / IDX-1369: an iPhone app without the sealed path posts its code in the clear to the QR's address (this listener).
      // Refused as before (an empty 404); a live code in it ends, and only then does the Mac say why.
      if (req.method === 'POST' && path === '/api/pair') { void refuseClearPair(req).catch(() => undefined).finally(notFound); return; }
      notFound();
    });
    sv.headersTimeout = PHONE_REMOTE.limits.preAuthTimeoutMs;
    sv.requestTimeout = PHONE_REMOTE.limits.preAuthTimeoutMs;
    capSockets(sv);
    sv.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      try {
        const url = new URL(req.url ?? '/', 'http://phone');
        if (isFunnelRequest(req)) return reject(socket, '403 Forbidden');
        if (url.pathname === PHONE_LINK.path) return linkUpgrade(req, socket, head, url, true);
        if (url.pathname === PHONE_FIND.path) return findUpgrade(req, socket, head, url);
        return reject(socket, '404 Not Found');
      } catch {
        socket.destroy();
      }
    });
    const listen = (p: number): Promise<boolean> => new Promise((ok) => {
      const fail = (): void => ok(false);
      sv.once('error', fail);
      sv.listen(p, deps.sealed!.host, () => { sv.off('error', fail); ok(true); });
    });
    if (await listen(deps.sealed.port) || await listen(0)) {
      sealedServer = sv;
      sealedPort = (sv.address() as AddressInfo).port;
    } else {
      deps.log('phone sealed listener could not listen');
    }
  }

  return {
    port: (server.address() as AddressInfo).port,
    sealedPort,
    connections: (id) => sockets.get(id)?.size ?? 0,
    disconnect(id) {
      for (const link of sockets.get(id) ?? []) link.terminate();
    },
    adopt(link, device, via) {
      if (!stillPaired(device.id)) return false;
      if ((sockets.get(device.id)?.size ?? 0) >= PHONE_REMOTE.limits.connectionsPerDevice) return false;
      onPhone(link, device, via, undefined, 'phone', true);
      return true;
    },
    dropPlainHome() {
      for (const link of [...plainHomeLinks]) link.terminate();
    },
    close: () => new Promise<void>((ok) => {
      for (const set of sockets.values()) for (const link of set) link.terminate();
      sockets.clear();
      for (const ws of linkPending.keys()) ws.terminate();
      linkPending.clear();
      for (const ws of findPending.keys()) ws.terminate();
      findPending.clear();
      wss.close();
      sealedServer?.closeAllConnections();
      sealedServer?.close();
      server.closeAllConnections();
      server.close(() => ok());
    }),
  };
}

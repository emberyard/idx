import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';
import { PHONE_REMOTE, isTailscaleIPv4 } from '@idx/protocol/config';
import { RpcError, RpcErrorCode, decodeFrame, encodeError, encodeRequest } from '@idx/protocol/rpc';
import type { Log } from '../context.js';
import { eventAllowed, type GuardResult } from './guard.js';
import { notBuiltPage, pairPage } from './pair-page.js';
import { type PairingCodes, TokenBucket } from './pairing.js';
import type { PhoneStore, StoredDevice } from './phone-store.js';

export type Via = 'tailscale' | 'lan';

export interface GatewayDeps {
  store: PhoneStore;
  pairing: PairingCodes;
  /** The built phone app (index.html + assets); null or missing = a "not part of this build" page after pairing. */
  staticDir: string | null;
  /** The host's own RPC socket, with its token (loopback only). */
  upstreamUrl: () => string;
  guard: (method: string, params: unknown) => Promise<GuardResult>;
  now: () => number;
  log: Log;
  /** A phone paired, connected or left. */
  onChange: () => void;
}

export interface Gateway {
  readonly port: number;
  connections(deviceId: string): number;
  /** Ends every socket of this device at once (revoked). */
  disconnect(deviceId: string): void;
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

/** The client's address for rate limits: the proxy's X-Forwarded-For only when the request came from this Mac (Tailscale Serve). */
export function clientAddress(req: IncomingMessage): string {
  const forwarded = isLoopback(req) ? header(req, 'x-forwarded-for')?.split(',')[0]?.trim() : undefined;
  return forwarded || req.socket.remoteAddress || 'unknown';
}

/** Through Tailscale Serve (a loopback proxy) or a Tailscale address, else straight over the local network. */
export function viaOf(req: IncomingMessage): Via {
  if (isLoopback(req)) return 'tailscale';
  return isTailscaleIPv4(req.socket.remoteAddress ?? '') ? 'tailscale' : 'lan';
}

/** The hosts this request may legitimately come from: its Host, and the proxy's X-Forwarded-Host when proxied from this Mac. */
function ownHosts(req: IncomingMessage): string[] {
  const hosts = [header(req, 'host')];
  if (isLoopback(req)) hosts.push(header(req, 'x-forwarded-host'));
  return hosts.filter((h): h is string => typeof h === 'string' && h.length > 0).map((h) => h.toLowerCase());
}

/** A state-changing request (POST, WebSocket) must come from a page served here: its Origin's host is ours. */
export function sameOrigin(req: IncomingMessage): boolean {
  const origin = header(req, 'origin');
  if (!origin) return false;
  try {
    return ownHosts(req).includes(new URL(origin).host.toLowerCase());
  } catch {
    return false;
  }
}

const isHttps = (req: IncomingMessage): boolean =>
  (isLoopback(req) && header(req, 'x-forwarded-proto') === 'https') || ownHosts(req).some((h) => h.split(':')[0]!.endsWith('.ts.net'));

export function readCookie(req: IncomingMessage, name: string): string | null {
  for (const part of (header(req, 'cookie') ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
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

const appCsp = (req: IncomingMessage): string => {
  const sockets = ownHosts(req).flatMap((h) => [`ws://${h}`, `wss://${h}`]).join(' ');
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
  const sockets = new Map<string, Set<WebSocket>>();
  const wss = new WebSocketServer({ noServer: true, maxPayload: PHONE_REMOTE.limits.maxFrameBytes });
  const staticRoot = deps.staticDir ? resolve(deps.staticDir) : null;
  const lastTouch = new Map<string, number>();

  const deviceOf = (req: IncomingMessage): StoredDevice | null => deps.store.find(readCookie(req, PHONE_REMOTE.cookieName));
  const touch = (device: StoredDevice, via: Via, force = false): void => {
    const t = deps.now();
    if (!force && t - (lastTouch.get(device.id) ?? 0) < PHONE_REMOTE.limits.lastSeenWriteMs) return;
    lastTouch.set(device.id, t);
    deps.store.touch(device.id, t, via);
  };

  const servePair = (req: IncomingMessage, res: ServerResponse, status: number): void => {
    const nonce = randomBytes(PHONE_REMOTE.nonceBytes).toString('base64');
    securityHeaders(res, `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`);
    send(res, status, pairPage(nonce));
  };

  const handlePair = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    securityHeaders(res, "default-src 'none'; frame-ancestors 'none'");
    if (!sameOrigin(req)) return send(res, S.forbidden, JSON.stringify({ error: 'failed' }), 'application/json');
    const raw = await readBody(req, PHONE_REMOTE.pairBodyMaxBytes);
    let body: Record<string, unknown> = {};
    try {
      const v = raw === null ? null : (JSON.parse(raw) as unknown);
      if (typeof v === 'object' && v !== null) body = v as Record<string, unknown>;
    } catch { /* empty body below */ }
    const code = typeof body.code === 'string' ? body.code : '';
    const name = (typeof body.name === 'string' ? body.name.trim() : '').slice(0, PHONE_REMOTE.pairing.deviceNameMaxChars) || PHONE_REMOTE.pairPage.defaultName;
    const result = deps.pairing.consume(code, clientAddress(req));
    if (result !== 'ok') {
      deps.log(`phone pairing refused (${result})`);
      return send(res, result === 'limited' ? S.tooMany : result === 'expired' ? S.gone : S.forbidden, JSON.stringify({ error: result }), 'application/json');
    }
    const added = deps.store.add(name, deps.now());
    if (!added) return send(res, S.conflict, JSON.stringify({ error: 'full' }), 'application/json');
    touch(added.device, viaOf(req), true);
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
    if (!isFile) file = join(staticRoot, 'index.html');
    const ext = extname(file);
    securityHeaders(res, appCsp(req));
    res.statusCode = S.ok;
    res.setHeader('Content-Type', TYPES[ext] ?? 'application/octet-stream');
    res.setHeader('Cache-Control', file.includes(`${sep}assets${sep}`) ? 'public, max-age=31536000, immutable' : 'no-store');
    if (req.method === 'HEAD') return void res.end();
    createReadStream(file).on('error', () => res.destroy()).pipe(res);
  };

  const server = createServer((req, res) => {
    const pathname = new URL(req.url ?? '/', 'http://phone').pathname;
    if (req.method === 'POST' && pathname === '/api/pair') {
      void handlePair(req, res).catch((err: unknown) => { deps.log('phone pairing failed', err); if (!res.headersSent) send(res, S.error, ''); });
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, S.methodNotAllowed, '');
    // The Home Screen icon and manifest hold no data, and browsers fetch them without cookies (iOS when adding to the Home Screen).
    if (PUBLIC_FILES.has(pathname)) return serveStatic(req, res, pathname);
    const device = deviceOf(req);
    if (pathname === '/pair' || !device) {
      if (device) {
        res.statusCode = S.found;
        res.setHeader('Location', '/');
        return void res.end();
      }
      return servePair(req, res, pathname === '/pair' ? S.ok : S.unauthorized);
    }
    serveStatic(req, res, pathname);
  });
  server.headersTimeout = PHONE_REMOTE.limits.preAuthTimeoutMs;
  server.requestTimeout = PHONE_REMOTE.limits.preAuthTimeoutMs;

  const reject = (socket: Duplex, status: string): void => {
    socket.write(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    socket.destroy();
  };

  server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const pathname = new URL(req.url ?? '/', 'http://phone').pathname;
    if (pathname !== '/ws') return reject(socket, '404 Not Found');
    if (!sameOrigin(req)) return reject(socket, '403 Forbidden');
    const device = deviceOf(req);
    if (!device) return reject(socket, '401 Unauthorized');
    if ((sockets.get(device.id)?.size ?? 0) >= PHONE_REMOTE.limits.connectionsPerDevice) return reject(socket, '429 Too Many Requests');
    const via = viaOf(req);
    wss.handleUpgrade(req, socket, head, (ws) => onPhone(ws, device, via));
  });

  function onPhone(ws: WebSocket, device: StoredDevice, via: Via): void {
    const set = sockets.get(device.id) ?? new Set<WebSocket>();
    sockets.set(device.id, set);
    set.add(ws);
    touch(device, via, true);
    deps.onChange();
    const bucket = new TokenBucket(PHONE_REMOTE.limits.callsPerSecond, PHONE_REMOTE.limits.burst, deps.now);
    const upstream = new WebSocket(deps.upstreamUrl());
    const waiting: string[] = [];
    let alive = true;
    const toPhone = (frame: string): void => { if (ws.readyState === WebSocket.OPEN) ws.send(frame); };
    const toHost = (frame: string): void => {
      if (upstream.readyState === WebSocket.OPEN) upstream.send(frame);
      else if (upstream.readyState === WebSocket.CONNECTING) waiting.push(frame);
    };
    upstream.on('open', () => { for (const f of waiting.splice(0)) upstream.send(f); });
    upstream.on('error', (err) => deps.log('phone upstream error', err));
    upstream.on('close', () => { if (ws.readyState === WebSocket.OPEN) ws.close(PHONE_REMOTE.wsCloseHostGone, 'host closed'); });
    upstream.on('message', (data, isBinary) => {
      if (isBinary) return;
      const raw = data.toString();
      const decoded = decodeFrame(raw);
      if (!decoded) return;
      if (decoded.kind === 'notification') {
        if (eventAllowed(decoded.frame.method)) toPhone(raw);
        return;
      }
      if (decoded.kind === 'result' || decoded.kind === 'error') toPhone(raw);
    });
    ws.on('pong', () => { alive = true; });
    const beat = setInterval(() => {
      if (!alive) return void ws.terminate();
      alive = false;
      ws.ping();
    }, PHONE_REMOTE.limits.heartbeatMs);
    beat.unref();
    ws.on('message', (data, isBinary) => {
      if (isBinary) return;
      const decoded = decodeFrame(data.toString());
      if (!decoded || decoded.kind !== 'request') return toPhone(encodeError(null, new RpcError(RpcErrorCode.InvalidRequest, 'Invalid request')));
      const { id, method, params } = decoded.frame;
      if (!bucket.take()) return toPhone(encodeError(id, new RpcError(RpcErrorCode.Forbidden, 'Too many requests. Slow down.')));
      touch(device, via);
      void deps.guard(method, params).then((g) => {
        if (!g.ok) return toPhone(encodeError(id, new RpcError(RpcErrorCode.Forbidden, g.message)));
        toHost(encodeRequest(id, method, g.params));
      }, (err: unknown) => {
        deps.log('phone guard failed', err);
        toPhone(encodeError(id, new RpcError(RpcErrorCode.InternalError, 'Internal error')));
      });
    });
    ws.on('error', (err) => deps.log('phone socket error', err));
    ws.on('close', () => {
      clearInterval(beat);
      upstream.close();
      set.delete(ws);
      if (set.size === 0) sockets.delete(device.id);
      deps.onChange();
    });
  }

  await new Promise<void>((ok, fail) => {
    server.once('error', fail);
    server.listen(port, host, () => { server.off('error', fail); ok(); });
  });

  return {
    port: (server.address() as AddressInfo).port,
    connections: (id) => sockets.get(id)?.size ?? 0,
    disconnect(id) {
      for (const ws of sockets.get(id) ?? []) ws.terminate();
    },
    close: () => new Promise<void>((ok) => {
      for (const set of sockets.values()) for (const ws of set) ws.terminate();
      sockets.clear();
      wss.close();
      server.closeAllConnections();
      server.close(() => ok());
    }),
  };
}

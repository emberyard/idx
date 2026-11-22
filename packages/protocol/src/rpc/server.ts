import { timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import { z } from 'zod';
import { HOST_RPC_SCOPE } from '../config.js';
import { REMOTE_HOST } from '../config-remote-host.js';
import { healthOk, parsePreviewPath, previewUpstreamPath } from '../remote-host.js';
import { proxyHttp, proxyUpgrade } from '../preview-proxy.js';
import { events, type EventName, type EventPayload } from '../schemas/events.js';
import { methods, type MethodName, type MethodParams, type MethodParamsParsed, type MethodResult, type MethodSpec } from '../schemas/methods.js';
import { RpcError, RpcErrorCode, decodeFrame, encodeError, encodeNotification, encodeResult, toRpcError } from './wire.js';

/**
 * IDX-1334: `full` = the app's own windows and helpers (the full token). `chat` = an agent's tool server for one chat (that chat's caller
 * token); `bridge` = the bridge-only token (a tool server with no chat). Scoped roles reach only `HOST_RPC_SCOPE.scopedMethods`.
 */
export type RpcRole = 'full' | 'chat' | 'bridge';
export interface RpcClientInfo { readonly clientId: number; readonly role?: RpcRole | undefined; readonly chatId?: string | undefined }

/** IDX-1334: the one allowlist. True only for a full caller, or a scoped caller on a listed method. Default deny. */
export function roleMayCall(role: RpcRole | undefined, method: string): boolean {
  if (role === undefined || role === 'full') return true;
  return HOST_RPC_SCOPE.scopedMethods.includes(method);
}

/**
 * IDX-1334: the params a scoped caller's call runs with. A `chat` caller always acts as its own chat (a different `caller` is refused); a
 * `bridge` caller never acts as any chat (its claimed id loses its token). Throws `Forbidden` when the method is not on the allowlist.
 */
export function scopedParams(client: RpcClientInfo, method: string, params: unknown): unknown {
  if (client.role === undefined || client.role === 'full') return params;
  if (!roleMayCall(client.role, method)) throw new RpcError(RpcErrorCode.Forbidden, HOST_RPC_SCOPE.refused);
  const p = typeof params === 'object' && params !== null && !Array.isArray(params) ? { ...(params as Record<string, unknown>) } : {};
  // A bridge caller may still name a chat (the bridge uses a claim only to refuse more), but never with a token, so it never acts as one.
  if (client.role === 'bridge') { delete p.callerToken; return p; }
  if (p.caller !== undefined && p.caller !== client.chatId) throw new RpcError(RpcErrorCode.Forbidden, HOST_RPC_SCOPE.otherChat);
  p.caller = client.chatId;
  return p;
}
export type RpcHandler<M extends MethodName> = (
  params: MethodParamsParsed<M>,
  client: RpcClientInfo,
) => MethodResult<M> | Promise<MethodResult<M>>;
type AnyHandler = (params: unknown, client: RpcClientInfo) => unknown;

/** IDX-932: the client a host-internal `invoke` runs as (socket clients count from 1). */
export const INTERNAL_CLIENT: RpcClientInfo = { clientId: 0 };

export interface RpcServerOptions {
  host: string;
  port: number;
  /** The FULL token: every method. */
  token: string;
  /** IDX-1334: scoped credentials. `chat` checks a chat id and its caller token; `bridgeToken` is the bridge-only token. Absent: none accepted. */
  scoped?: { chat?: ((chatId: string, token: string) => boolean) | undefined; bridgeToken?: (() => string | undefined) | undefined } | undefined;
  /** IDX-1334: a scoped caller was refused a method (e.g. an older desktop pinging with the old-shape token). */
  onScopedRefused?: ((client: RpcClientInfo, method: string) => void) | undefined;
  onError?: (err: unknown) => void;
  /** GET /health. The body is sent as JSON and must not include the token (it is stripped if present). */
  health?: () => Record<string, unknown>;
}

export interface RpcServer {
  readonly port: number;
  handle<M extends MethodName>(method: M, handler: RpcHandler<M>): void;
  /**
   * IDX-932: call a registered method from inside the host, through the same params and result checks a socket call gets. The CLI server's
   * tools use it so a tool does exactly what the same click in the app does. The caller is `INTERNAL_CLIENT`.
   */
  invoke<M extends MethodName>(method: M, params: MethodParams<M>): Promise<MethodResult<M>>;
  broadcast<E extends EventName>(event: E, payload: EventPayload<E>): void;
  clientCount(): number;
  /** IDX-1334: open connections that hold the FULL token (the app's windows and its own helpers, e.g. the phone gateway's relay). */
  fullClientCount(): number;
  /** IDX-1334: every method a handler is registered for (the guard test checks each against the scoped allowlist). */
  registered(): string[];
  close(): Promise<void>;
}

function tokenMatches(expected: string, actual: string | null): boolean {
  if (actual === null) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(actual);
  return a.length === b.length && timingSafeEqual(a, b);
}

function presentedToken(req: IncomingMessage, url: URL): string | null {
  const header = req.headers[REMOTE_HOST.tokenHeader];
  if (typeof header === 'string' && header.length > 0) return header;
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
    const value = auth.slice(7).trim();
    if (value) return value;
  }
  return url.searchParams.get('token');
}

function reject401(socket: Duplex): void {
  socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
  socket.destroy();
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const raw = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(raw), 'cache-control': 'no-store' });
  res.end(raw);
}

export async function startRpcServer(opts: RpcServerOptions): Promise<RpcServer> {
  const handlers = new Map<string, AnyHandler>();
  const clients = new Set<WebSocket>();
  /** IDX-1334: scoped sockets get no events (events carry every chat's text and approvals). */
  const scopedSockets = new WeakSet<WebSocket>();
  const roleOf = new WeakMap<IncomingMessage, { role: RpcRole; chatId?: string }>();
  let nextClientId = 1;
  const wss = new WebSocketServer({ noServer: true });

  const send = (socket: WebSocket, frame: string): void => {
    if (socket.readyState === socket.OPEN) socket.send(frame);
  };

  async function dispatch(socket: WebSocket, client: RpcClientInfo, raw: string): Promise<void> {
    const decoded = decodeFrame(raw);
    if (decoded?.kind === 'notification') return;
    if (!decoded || decoded.kind !== 'request') {
      send(socket, encodeError(null, new RpcError(RpcErrorCode.InvalidRequest, 'Invalid request')));
      return;
    }
    const { id, method, params } = decoded.frame;
    try {
      const spec: MethodSpec | undefined = (methods as Record<string, MethodSpec>)[method];
      const handler = handlers.get(method);
      // IDX-1334: a scoped caller is refused before the method is even looked up, so an unknown name tells it nothing.
      let allowed: unknown;
      try { allowed = scopedParams(client, method, params ?? {}); } catch (err) { try { opts.onScopedRefused?.(client, method); } catch { /* a hook never breaks the answer */ } throw err; }
      if (!spec || !handler) throw new RpcError(RpcErrorCode.MethodNotFound, `Method not found: ${method}`);
      const parsed = spec.params.safeParse(allowed);
      if (!parsed.success) throw new RpcError(RpcErrorCode.InvalidParams, z.prettifyError(parsed.error));
      const result = spec.result.parse(await handler(parsed.data, client));
      send(socket, encodeResult(id, result));
    } catch (err) {
      if (!(err instanceof RpcError)) opts.onError?.(err);
      send(socket, encodeError(id, toRpcError(err)));
    }
  }

  wss.on('connection', (socket, req: IncomingMessage) => {
    const who = roleOf.get(req) ?? { role: 'full' as const };
    const client: RpcClientInfo = { clientId: nextClientId++, role: who.role, ...(who.chatId ? { chatId: who.chatId } : {}) };
    if (who.role !== 'full') scopedSockets.add(socket);
    clients.add(socket);
    socket.on('close', () => clients.delete(socket));
    socket.on('error', (err) => opts.onError?.(err));
    socket.on('message', (data, isBinary) => {
      if (isBinary) return;
      void dispatch(socket, client, data.toString());
    });
  });

  const httpServer = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (req.method === 'GET' && url.pathname === REMOTE_HOST.healthPath) {
      const body = { ...(opts.health?.() ?? { ok: true }) };
      delete body.token;
      if (!healthOk(JSON.stringify(body))) body.ok = body.ok === true;
      sendJson(res, body.ok === true ? 200 : 503, body);
      return;
    }
    const preview = parsePreviewPath(url.pathname);
    if (preview) {
      if (!tokenMatches(opts.token, presentedToken(req, url))) {
        sendJson(res, 401, { ok: false, error: 'unauthorized' });
        return;
      }
      const own = (httpServer.address() as AddressInfo | null)?.port;
      if (preview.port === own) {
        sendJson(res, 403, { ok: false, error: REMOTE_HOST.copy.previewRefused });
        return;
      }
      proxyHttp(req, res, { host: '127.0.0.1', port: preview.port, path: previewUpstreamPath(preview.path, url.search) });
      return;
    }
    sendJson(res, 404, { ok: false, error: 'not found' });
  });

  /** IDX-1334: which credential the upgrade presented. Full first; then the bridge-only token; then a chat id with its caller token. */
  const roleFor = (url: URL): { role: RpcRole; chatId?: string } | null => {
    const presented = url.searchParams.get('token');
    if (tokenMatches(opts.token, presented)) return { role: 'full' };
    const bridge = opts.scoped?.bridgeToken?.();
    if (bridge && tokenMatches(bridge, presented)) return { role: 'bridge' };
    const chatId = url.searchParams.get(HOST_RPC_SCOPE.chatParam);
    if (chatId && presented && opts.scoped?.chat?.(chatId, presented)) return { role: 'chat', chatId };
    return null;
  };

  httpServer.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const preview = parsePreviewPath(url.pathname);
    if (preview) {
      if (!tokenMatches(opts.token, presentedToken(req, url))) { reject401(socket); return; }
      const own = (httpServer.address() as AddressInfo | null)?.port;
      if (preview.port === own) {
        const body = JSON.stringify({ ok: false, error: REMOTE_HOST.copy.previewRefused });
        socket.write(`HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
        socket.destroy();
        return;
      }
      proxyUpgrade(req, socket, head, { host: '127.0.0.1', port: preview.port, path: previewUpstreamPath(preview.path, url.search) });
      return;
    }
    const who = roleFor(url);
    if (!who) { reject401(socket); return; }
    roleOf.set(req, who);
    wss.handleUpgrade(req, socket, head, (ws) => { wss.emit('connection', ws, req); });
  });

  await new Promise<void>((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(opts.port, opts.host, () => resolve());
  });
  const port = (httpServer.address() as AddressInfo).port;

  return {
    port,
    handle(method, handler) {
      handlers.set(method, handler as unknown as AnyHandler);
    },
    async invoke(method, params) {
      const spec: MethodSpec | undefined = (methods as Record<string, MethodSpec>)[method];
      const handler = handlers.get(method);
      if (!spec || !handler) throw new RpcError(RpcErrorCode.MethodNotFound, `Method not found: ${method}`);
      const parsed = spec.params.safeParse(params ?? {});
      if (!parsed.success) throw new RpcError(RpcErrorCode.InvalidParams, z.prettifyError(parsed.error));
      return spec.result.parse(await handler(parsed.data, INTERNAL_CLIENT)) as never;
    },
    broadcast(event, payload) {
      const schema: z.ZodType = events[event];
      const frame = encodeNotification(event, schema.parse(payload));
      for (const socket of clients) if (!scopedSockets.has(socket)) send(socket, frame);
    },
    clientCount: () => clients.size,
    fullClientCount: () => [...clients].filter((c) => !scopedSockets.has(c)).length,
    registered: () => [...handlers.keys()],
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of clients) socket.terminate();
        clients.clear();
        wss.close();
        httpServer.close(() => resolve());
      }),
  };
}

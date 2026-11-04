import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocketServer, type WebSocket } from 'ws';
import { z } from 'zod';
import { events, type EventName, type EventPayload } from '../schemas/events.js';
import { methods, type MethodName, type MethodParams, type MethodParamsParsed, type MethodResult, type MethodSpec } from '../schemas/methods.js';
import { RpcError, RpcErrorCode, decodeFrame, encodeError, encodeNotification, encodeResult, toRpcError } from './wire.js';

export interface RpcClientInfo { readonly clientId: number }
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
  token: string;
  onError?: (err: unknown) => void;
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
  close(): Promise<void>;
}

function tokenMatches(expected: string, actual: string | null): boolean {
  if (actual === null) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(actual);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function startRpcServer(opts: RpcServerOptions): Promise<RpcServer> {
  const handlers = new Map<string, AnyHandler>();
  const clients = new Set<WebSocket>();
  let nextClientId = 1;

  const wss = new WebSocketServer({
    host: opts.host,
    port: opts.port,
    verifyClient: (info: { req: IncomingMessage }) => {
      const url = new URL(info.req.url ?? '/', 'http://localhost');
      return tokenMatches(opts.token, url.searchParams.get('token'));
    },
  });
  await new Promise<void>((resolve, reject) => {
    wss.once('listening', () => resolve());
    wss.once('error', reject);
  });
  const port = (wss.address() as AddressInfo).port;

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
      if (!spec || !handler) throw new RpcError(RpcErrorCode.MethodNotFound, `Method not found: ${method}`);
      const parsed = spec.params.safeParse(params ?? {});
      if (!parsed.success) throw new RpcError(RpcErrorCode.InvalidParams, z.prettifyError(parsed.error));
      const result = spec.result.parse(await handler(parsed.data, client));
      send(socket, encodeResult(id, result));
    } catch (err) {
      if (!(err instanceof RpcError)) opts.onError?.(err);
      send(socket, encodeError(id, toRpcError(err)));
    }
  }

  wss.on('connection', (socket) => {
    const client: RpcClientInfo = { clientId: nextClientId++ };
    clients.add(socket);
    socket.on('close', () => clients.delete(socket));
    socket.on('error', (err) => opts.onError?.(err));
    socket.on('message', (data, isBinary) => {
      if (isBinary) return;
      void dispatch(socket, client, data.toString());
    });
  });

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
      for (const socket of clients) send(socket, frame);
    },
    clientCount: () => clients.size,
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of clients) socket.terminate();
        clients.clear();
        wss.close(() => resolve());
      }),
  };
}

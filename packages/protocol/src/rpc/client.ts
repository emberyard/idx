import type { z } from 'zod';
import { RPC_TIMEOUT_MS } from '../config.js';
import { events, type EventName, type EventPayload } from '../schemas/events.js';
import { methods, type MethodName, type MethodParams, type MethodResult, type MethodSpec } from '../schemas/methods.js';
import { decodeLenient } from './lenient.js';
import { RpcError, RpcErrorCode, decodeFrame, encodeRequest } from './wire.js';

const OPEN = 1;
/** IDX-1899: on a `Closed` error: the request was never written to the socket, so the host cannot have acted on it and it is safe to ask again. */
const UNSENT = { unsent: true } as const;

export interface WebSocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: 'open' | 'close' | 'error' | 'message', listener: (event: unknown) => void): void;
}

/** `MessageEvent.data` for both the browser WebSocket and `ws`. */
const eventData = (event: unknown): unknown =>
  typeof event === 'object' && event !== null && 'data' in event ? event.data : undefined;

export interface CallOptions { timeoutMs?: number }

export interface RpcClient {
  readonly ready: Promise<void>;
  call<M extends MethodName>(method: M, params: MethodParams<M>, options?: CallOptions): Promise<MethodResult<M>>;
  on<E extends EventName>(event: E, handler: (payload: EventPayload<E>) => void): () => void;
  onClose(handler: () => void): () => void;
  close(): void;
}

interface Pending {
  method: MethodName;
  resolve: (value: unknown) => void;
  reject: (err: RpcError) => void;
  timer: ReturnType<typeof setTimeout>;
}

export interface RpcClientOptions {
  timeoutMs?: number;
  /**
   * IDX-746: decode results and events tolerantly (see `decodeLenient`): an item the client's schema rejects is dropped and
   * reported through `onSkipped` instead of failing the whole result. For clients that may be older than their host (the phone).
   */
  lenient?: boolean;
  onSkipped?: (info: { kind: 'item' | 'event'; name: string; count: number }) => void;
}

export function createRpcClient(socket: WebSocketLike, options: RpcClientOptions = {}): RpcClient {
  const defaultTimeout = options.timeoutMs ?? RPC_TIMEOUT_MS;
  const pending = new Map<number, Pending>();
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  const closeListeners = new Set<() => void>();
  let nextId = 1;
  let closed = false;

  const ready = new Promise<void>((resolve, reject) => {
    if (socket.readyState === OPEN) {
      resolve();
      return;
    }
    socket.addEventListener('open', () => resolve());
    socket.addEventListener('close', () => reject(new RpcError(RpcErrorCode.Closed, 'Connection closed before open', UNSENT)));
  });
  ready.catch(() => undefined);

  // Required: `ws` throws on an 'error' event with no listener. The 'close' event follows.
  socket.addEventListener('error', () => undefined);

  socket.addEventListener('message', (event) => {
    const data = eventData(event);
    const raw = typeof data === 'string' ? data : String(data);
    const decoded = decodeFrame(raw);
    if (!decoded) return;
    if (decoded.kind === 'notification') {
      const schema: z.ZodType | undefined = (events as Record<string, z.ZodType>)[decoded.frame.method];
      const set = listeners.get(decoded.frame.method);
      if (!schema) {
        // IDX-746 (R4): an event type this build does not know is counted, never an error.
        if (options.lenient) options.onSkipped?.({ kind: 'event', name: decoded.frame.method, count: 1 });
        return;
      }
      if (!set || set.size === 0) return;
      let payload: unknown;
      if (options.lenient) {
        const lenient = decodeLenient(schema, decoded.frame.params);
        if (!lenient.ok) return;
        payload = lenient.data;
        if (lenient.dropped > 0) options.onSkipped?.({ kind: 'item', name: decoded.frame.method, count: lenient.dropped });
      } else {
        const parsed = schema.safeParse(decoded.frame.params);
        if (!parsed.success) return;
        payload = parsed.data;
      }
      for (const handler of [...set]) handler(payload);
      return;
    }
    if (decoded.kind === 'request') return;
    const id = decoded.frame.id;
    if (id === null) return;
    const entry = pending.get(id);
    if (!entry) return;
    pending.delete(id);
    clearTimeout(entry.timer);
    if (decoded.kind === 'error') {
      const e = decoded.frame.error;
      entry.reject(new RpcError(e.code, e.message, e.data));
      return;
    }
    const spec: MethodSpec = methods[entry.method];
    if (options.lenient) {
      const lenient = decodeLenient(spec.result, decoded.frame.result);
      if (lenient.ok) {
        if (lenient.dropped > 0) options.onSkipped?.({ kind: 'item', name: entry.method, count: lenient.dropped });
        entry.resolve(lenient.data);
      } else entry.reject(new RpcError(RpcErrorCode.InternalError, `Invalid result for ${entry.method}`));
      return;
    }
    const parsed = spec.result.safeParse(decoded.frame.result);
    if (parsed.success) entry.resolve(parsed.data);
    else entry.reject(new RpcError(RpcErrorCode.InternalError, `Invalid result for ${entry.method}`));
  });

  socket.addEventListener('close', () => {
    closed = true;
    for (const [id, entry] of pending) {
      clearTimeout(entry.timer);
      entry.reject(new RpcError(RpcErrorCode.Closed, 'Connection closed'));
      pending.delete(id);
    }
    for (const handler of [...closeListeners]) handler();
  });

  async function call<M extends MethodName>(method: M, params: MethodParams<M>, callOptions: CallOptions = {}): Promise<MethodResult<M>> {
    await ready;
    if (closed) throw new RpcError(RpcErrorCode.Closed, 'Connection closed', UNSENT);
    const id = nextId++;
    return new Promise<MethodResult<M>>((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new RpcError(RpcErrorCode.Timeout, `${method} timed out`));
      }, callOptions.timeoutMs ?? defaultTimeout);
      pending.set(id, { method, resolve: resolve as (value: unknown) => void, reject, timer });
      socket.send(encodeRequest(id, method, params));
    });
  }

  function on<E extends EventName>(event: E, handler: (payload: EventPayload<E>) => void): () => void {
    const set = listeners.get(event) ?? new Set<(payload: unknown) => void>();
    listeners.set(event, set);
    const h = handler as (payload: unknown) => void;
    set.add(h);
    return () => { set.delete(h); };
  }

  function onClose(handler: () => void): () => void {
    closeListeners.add(handler);
    return () => { closeListeners.delete(handler); };
  }

  return { ready, call, on, onClose, close: () => socket.close() };
}

// STUB: replaced by `import { createRpcClient } from '@idx/protocol/rpc'` (subsystem A) at merge.
// Same shape as A's client (ready / call / on / onClose / close, JSON-RPC 2.0 frames) minus zod
// validation, so the renderer can talk to a real host from this worktree.

export interface WebSocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: 'open' | 'close' | 'error' | 'message', listener: (event: unknown) => void): void;
}

export interface RawRpcClient {
  readonly ready: Promise<void>;
  call(method: string, params: unknown): Promise<unknown>;
  on(event: string, handler: (payload: unknown) => void): () => void;
  onClose(handler: () => void): () => void;
  close(): void;
}

export class RpcError extends Error {
  constructor(readonly code: number, message: string, readonly data?: unknown) {
    super(message);
    this.name = 'RpcError';
  }
}

export function createRpcClient(socket: WebSocketLike, options: { timeoutMs?: number } = {}): RawRpcClient {
  const timeoutMs = options.timeoutMs ?? 30_000;
  const pending = new Map<number, { resolve(v: unknown): void; reject(e: Error): void; timer: ReturnType<typeof setTimeout> }>();
  const listeners = new Map<string, Set<(p: unknown) => void>>();
  const closeListeners = new Set<() => void>();
  let nextId = 1;
  let closed = false;

  const ready = new Promise<void>((resolve, reject) => {
    if (socket.readyState === 1) return resolve();
    socket.addEventListener('open', () => resolve());
    socket.addEventListener('close', () => reject(new RpcError(-32011, 'Connection closed before open')));
  });
  ready.catch(() => undefined);
  socket.addEventListener('error', () => undefined);
  socket.addEventListener('message', (event) => {
    const data = typeof event === 'object' && event !== null && 'data' in event ? (event as { data: unknown }).data : undefined;
    let frame: { id?: number | null; method?: string; params?: unknown; result?: unknown; error?: { code: number; message: string; data?: unknown } };
    try {
      frame = JSON.parse(String(data)) as typeof frame;
    } catch {
      return;
    }
    if (frame.method && frame.id === undefined) {
      listeners.get(frame.method)?.forEach((h) => h(frame.params));
      return;
    }
    if (typeof frame.id !== 'number') return;
    const entry = pending.get(frame.id);
    if (!entry) return;
    pending.delete(frame.id);
    clearTimeout(entry.timer);
    if (frame.error) entry.reject(new RpcError(frame.error.code, frame.error.message, frame.error.data));
    else entry.resolve(frame.result);
  });
  socket.addEventListener('close', () => {
    closed = true;
    for (const [id, e] of pending) {
      clearTimeout(e.timer);
      e.reject(new RpcError(-32011, 'Connection closed'));
      pending.delete(id);
    }
    closeListeners.forEach((h) => h());
  });

  return {
    ready,
    async call(method, params) {
      await ready;
      if (closed) throw new RpcError(-32011, 'Connection closed');
      const id = nextId++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new RpcError(-32010, `${method} timed out`));
        }, timeoutMs);
        pending.set(id, { resolve, reject, timer });
        socket.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
      });
    },
    on(event, handler) {
      const set = listeners.get(event) ?? new Set();
      listeners.set(event, set);
      set.add(handler);
      return () => { set.delete(handler); };
    },
    onClose(handler) {
      closeListeners.add(handler);
      return () => { closeListeners.delete(handler); };
    },
    close: () => socket.close(),
  };
}

/**
 * Stand-in for `@idx/protocol/rpc` while subsystem A's RPC client is absent from this branch.
 * tsconfig `paths` and the electron-vite alias only fall back to this file when
 * packages/protocol/src/rpc/index.ts does not exist, so it disappears from the build automatically
 * once A is merged. Delete it at integration.
 */
export interface WebSocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: string, listener: (ev: unknown) => void): void;
}

export interface RpcClient {
  readonly ready: Promise<void>;
  call(method: string, params: unknown): Promise<unknown>;
  on(event: string, handler: (payload: unknown) => void): () => void;
  onClose(handler: () => void): void;
  close(): void;
}

export function createRpcClient(_socket: WebSocketLike, _opts?: { timeoutMs?: number }): RpcClient {
  throw new Error('@idx/protocol/rpc is not available in this build (subsystem A not merged)');
}

import { HOST_BIND_ADDRESS_DESKTOP, HOST_RPC_TIMEOUT_MS } from '@idx/protocol/config-desktop';
import { createRpcClient } from '@idx/protocol/rpc';
import type { ClientFactory, RpcLike } from './host-api';
import type { HostEndpoint } from './supervisor';

/** ws URL including the bearer token. Never log the return value. */
export function hostSocketUrl(e: HostEndpoint): string {
  return `ws://${HOST_BIND_ADDRESS_DESKTOP}:${e.port}/?token=${encodeURIComponent(e.token)}`;
}

/**
 * The only file that touches the protocol client's exact surface:
 * `createRpcClient(socket, { timeoutMs })` → `{ ready, call, on, onClose, close }`.
 * Uses the global WebSocket (Node ≥ 22 / Electron main).
 */
export const protocolClientFactory: ClientFactory = (endpoint): RpcLike => {
  const client = createRpcClient(new WebSocket(hostSocketUrl(endpoint)), { timeoutMs: HOST_RPC_TIMEOUT_MS });
  return {
    call: async (method, params) => {
      await client.ready;
      return client.call(method, params);
    },
    on: (event, cb) => client.on(event, cb),
    onClose: (cb) => { client.onClose(cb); },
    close: () => { client.close(); },
  };
};

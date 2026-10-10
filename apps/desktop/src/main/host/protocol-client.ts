import { HOST_RPC_TIMEOUT_MS } from '@idx/protocol/config-desktop';
import { createRpcClient } from '@idx/protocol/rpc';
import { hostSocketUrl } from './endpoint';
import type { ClientFactory, RpcLike } from './host-api';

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

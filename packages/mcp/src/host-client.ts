import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { CLI_BRIDGE, ENV_DATA_DIR, hostDataPaths, hostUrl, idxPathsFromRoot } from '@idx/protocol/config';
import { createRpcClient } from '@idx/protocol/rpc';
import { HostLock } from '@idx/protocol/schemas';
import { WebSocket } from 'ws';
import type { BridgeCall, BridgeExtra } from './server.js';

/** The data folder: `--data-dir`, else the app's env override, else the default one. */
export function dataRoot(argv: readonly string[], env: Record<string, string | undefined>, platform = 'darwin'): string {
  const flag = argv.indexOf(CLI_BRIDGE.dataDirFlag);
  const given = flag >= 0 ? argv[flag + 1] : undefined;
  return given ?? env[ENV_DATA_DIR] ?? hostDataPaths(homedir(), platform, env).root;
}

/** Reads the running app's lockfile (owner-only) for its port and token. Throws a plain sentence when the app is not running. */
export function readHost(root: string): HostLock {
  const file = idxPathsFromRoot(root).lockfile;
  try {
    return HostLock.parse(JSON.parse(readFileSync(file, 'utf8')));
  } catch {
    throw new Error(CLI_BRIDGE.copy.notRunning);
  }
}

/** One short connection per call: a restarted app is found again, with its new port and token. `caller`: the chat this CLI runs in, if known. */
export function hostCall(root: string, caller?: string, callerToken?: string): BridgeCall {
  return async (tool, args) => {
    const lock = readHost(root);
    const client = createRpcClient(new WebSocket(hostUrl(lock.port, lock.token, lock.address)));
    try {
      await client.ready;
      return await client.call('mcp.call', { tool, args, ...(caller ? { caller } : {}), ...(caller && callerToken ? { callerToken } : {}) });
    } catch {
      throw new Error(CLI_BRIDGE.copy.notRunning);
    } finally {
      client.close();
    }
  };
}

/** Tools the app wants this connection to offer, besides (or instead of) the control catalogue. A missing app keeps today's control tools. */
export async function hostBridge(root: string, caller?: string, callerToken?: string): Promise<{ control: boolean; tools: BridgeExtra[] }> {
  try {
    const lock = readHost(root);
    const client = createRpcClient(new WebSocket(hostUrl(lock.port, lock.token, lock.address)));
    try {
      await client.ready;
      return await client.call('toolbox.bridge', { ...(caller ? { caller } : {}), ...(caller && callerToken ? { callerToken } : {}) });
    } finally {
      client.close();
    }
  } catch {
    return { control: true, tools: [] };
  }
}

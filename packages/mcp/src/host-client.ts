import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { CLI_BRIDGE, ENV_DATA_DIR, HOST_RPC_SCOPE, hostDataPaths, hostUrl, idxPathsFromRoot } from '@idx/protocol/config';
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

/** Reads the running app's lockfile (owner-only) for its port. Throws a plain sentence when the app is not running. */
export function readHost(root: string): HostLock {
  const file = idxPathsFromRoot(root).lockfile;
  try {
    return HostLock.parse(JSON.parse(readFileSync(file, 'utf8')));
  } catch {
    throw new Error(CLI_BRIDGE.copy.notRunning);
  }
}

/**
 * IDX-1334: the address this tool server connects to. It never uses the app's full token: a server the app started for a chat presents that
 * chat's id and caller token (from its env), which the host accepts only for the agent tool methods and only for that chat. A server with no
 * chat (the `claude mcp add` line) presents the lockfile's bridge-only token, which reaches the same two methods and acts for no chat.
 */
export function scopedUrl(lock: HostLock, caller?: string, callerToken?: string): string {
  if (caller && callerToken) return `${hostUrl(lock.port, callerToken, lock.address)}&${HOST_RPC_SCOPE.chatParam}=${encodeURIComponent(caller)}`;
  return hostUrl(lock.port, lock.bridgeToken ?? '', lock.address);
}

/** One short connection per call: a restarted app is found again, with its new port. `caller`: the chat this CLI runs in, if known. */
export function hostCall(root: string, caller?: string, callerToken?: string): BridgeCall {
  return async (tool, args) => {
    const lock = readHost(root);
    const client = createRpcClient(new WebSocket(scopedUrl(lock, caller, callerToken)));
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
    const client = createRpcClient(new WebSocket(scopedUrl(lock, caller, callerToken)));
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

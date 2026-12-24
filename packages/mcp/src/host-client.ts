import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { CLI_BRIDGE, ENV_DATA_DIR, HOST_RPC_SCOPE, hostDataPaths, hostUrl, idxPathsFromRoot } from '@idx/protocol/config';
import { TOOLBOX_COMPAT } from '@idx/protocol/config-toolbox-compat';
import { createRpcClient, RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import { CONTROL_TOOLS } from '@idx/protocol/control-tools';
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

/** idx_chat_wait may block for this long (config-control waitMaxSec). The RPC default is 30s, which is the default wait itself. */
const WAIT_MAX_SEC = 120
const WAIT_DEFAULT_SEC = 30
const WAIT_MARGIN_MS = 15_000
const CONNECT_TIMEOUT_MS = 10_000
/** ticket 1926: a change may start a CLI (a chat, a message to a stopped chat, a worker) and a busy Mac takes a while: wait per thing started. */
const CHANGE_WAIT_MS = 3 * 60_000
const reads = new Set(CONTROL_TOOLS.filter((t) => t.effect === 'read').map((t) => t.name))

/** How long `mcp.call` may take. A wait tool gets its own seconds plus a margin; everything else uses the RPC default. */
export function hostCallTimeoutMs(tool: string, args: Record<string, unknown>): number | undefined {
  // IDX-1477: a secret tool may wait for the person's consent, and tb_run_with_secret then runs a command.
  if (tool === TOOLBOX_COMPAT.secretTool) return TOOLBOX_COMPAT.secretWaitMs + WAIT_MARGIN_MS
  if (tool === TOOLBOX_COMPAT.runSecretTool) return TOOLBOX_COMPAT.secretWaitMs + TOOLBOX_COMPAT.runSecret.timeoutMs + WAIT_MARGIN_MS
  if (tool !== 'idx_chat_wait') {
    if (reads.has(tool)) return undefined
    return CHANGE_WAIT_MS * (Array.isArray(args.workers) ? Math.max(1, args.workers.length) : 1)
  }
  const asked = typeof args.timeoutSec === 'number' && Number.isFinite(args.timeoutSec) ? args.timeoutSec : WAIT_DEFAULT_SEC
  const sec = Math.min(WAIT_MAX_SEC, Math.max(1, Math.floor(asked)))
  return sec * 1000 + WAIT_MARGIN_MS
}

/** One short connection per call: a restarted app is found again, with its new port. `caller`: the chat this CLI runs in, if known. */
export function hostCall(root: string, caller?: string, callerToken?: string, connectTimeoutMs = CONNECT_TIMEOUT_MS): BridgeCall {
  return async (tool, args) => {
    const lock = readHost(root);
    const client = createRpcClient(new WebSocket(scopedUrl(lock, caller, callerToken)));
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        client.ready,
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('connect timeout')), connectTimeoutMs) }),
      ])
      // The loser of the race must not reject later: a long idx_chat_wait outlives the connect budget.
      if (timer) { clearTimeout(timer); timer = undefined }
      const timeoutMs = hostCallTimeoutMs(tool, args)
      return await client.call('mcp.call', { tool, args, ...(caller ? { caller } : {}), ...(caller && callerToken ? { callerToken } : {}) }, timeoutMs !== undefined ? { timeoutMs } : {});
    } catch (err) {
      // ticket 1926: only "never reached the app" reads as not running. A call that was sent and not answered may still be running there.
      if (!(err instanceof RpcError) || (err.data as { unsent?: boolean } | undefined)?.unsent === true) throw new Error(CLI_BRIDGE.copy.notRunning);
      if (err.code === RpcErrorCode.Timeout || err.code === RpcErrorCode.Closed) {
        return reads.has(tool) ? { ok: false, code: 'no_answer', error: CLI_BRIDGE.copy.noAnswer } : { ok: false, code: 'outcome_unknown', error: CLI_BRIDGE.copy.outcomeUnknown };
      }
      return { ok: false, code: 'failed', error: err.message };
    } finally {
      if (timer) clearTimeout(timer)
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

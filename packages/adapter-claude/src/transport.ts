import { getSessionInfo, getSessionMessages, getSubagentMessages, listSessions, listSubagents, query as sdkQuery } from '@anthropic-ai/claude-agent-sdk';
import type { Options, Query, SDKMessage, SDKUserMessage, SpawnedProcess, SpawnOptions } from '@anthropic-ai/claude-agent-sdk';
import { spawnGroup } from '@idx/protocol/proc';

export type QueryHandle = AsyncIterable<SDKMessage> &
  Pick<Query, 'interrupt' | 'setPermissionMode' | 'setModel' | 'supportedModels' | 'supportedCommands' | 'mcpServerStatus' | 'reconnectMcpServer' | 'toggleMcpServer' | 'applyFlagSettings' | 'backgroundTasks' | 'rewindFiles' | 'initializationResult' | 'close' | 'stopTask' | 'getContextUsage' | 'supportedAgents'> & Partial<Pick<Query, 'accountInfo'>> &
  QueryRuntimeExtras;

/**
 * IDX-63: control requests the SDK's Query object carries at runtime (0.3.296 `sdk.mjs`) without declaring them in
 * `sdk.d.ts`. Optional, so a build without them degrades (no queued-cancel, no phone access) instead of crashing.
 * - `cancelAsyncMessage(uuid)`: control request `cancel_async_message` (declared in sdk.d.ts) → `cancelled`.
 * - `enableRemoteControl(enabled, name)`: control request `remote_control` → `{ session_url, bridge_session_id, … }`.
 */
export interface QueryRuntimeExtras {
  cancelAsyncMessage?: ((messageUuid: string) => Promise<boolean>) | undefined;
  /** IDX-239: control request `get_hooks_listing` (what /hooks shows). In 0.3.302 `sdk.mjs` and `core.mjs` but not in `sdk.d.ts`, so the answer is `unknown` and validated by the mapper. */
  getHooksListing?: (() => Promise<unknown>) | undefined;
  enableRemoteControl?: ((enabled: boolean, name?: string) => Promise<{ session_url?: unknown } | null | undefined>) | undefined;
}

export type QueryFn = (params: { prompt: AsyncIterable<SDKUserMessage>; options: Options }) => QueryHandle;

/**
 * IDX-158: the CLI in its own process group (its MCP servers and tool shells with it), tracked by the host. The SDK's
 * own spawner reads stderr for its exit messages; with a custom one that tail is gone, so it goes to `options.stderr`
 * (the driver keeps it for its failure text) and the pipe is always drained.
 */
export function groupSpawner(onStderr: ((data: string) => void) | undefined): (o: SpawnOptions) => SpawnedProcess {
  return (o) => {
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(o.env)) if (typeof v === 'string') env[k] = v;
    const child = spawnGroup(o.command, o.args, { ...(o.cwd ? { cwd: o.cwd } : {}), env, stdio: ['pipe', 'pipe', 'pipe'] });
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (d: string) => { try { onStderr?.(d); } catch { /* a listener never breaks the pipe */ } });
    // The SDK's graceful close (stdin EOF, ~2 s) runs first; this signal fires after it (group SIGTERM).
    const abort = (): void => { child.kill('SIGTERM'); };
    if (o.signal.aborted) abort(); else o.signal.addEventListener('abort', abort, { once: true });
    return child as unknown as SpawnedProcess;
  };
}

export const realQuery: QueryFn = (params) => sdkQuery({
  ...params,
  options: params.options.spawnClaudeCodeProcess ? params.options : { ...params.options, spawnClaudeCodeProcess: groupSpawner(params.options.stderr) },
}) as Query & QueryRuntimeExtras;

export interface SessionStoreFns {
  listSessions: typeof listSessions;
  getSessionInfo: typeof getSessionInfo;
  getSessionMessages: typeof getSessionMessages;
  /** IDX-270: a sub-agent's steps live in `<session>/subagents/agent-<id>.jsonl`, not in the main chain. Optional: a fake without them restores none. */
  listSubagents?: typeof listSubagents;
  getSubagentMessages?: typeof getSubagentMessages;
}

export const realSessionFns: SessionStoreFns = { listSessions, getSessionInfo, getSessionMessages, listSubagents, getSubagentMessages };

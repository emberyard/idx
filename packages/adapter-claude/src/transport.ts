import { getSessionInfo, getSessionMessages, listSessions, query as sdkQuery } from '@anthropic-ai/claude-agent-sdk';
import type { Options, Query, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';

export type QueryHandle = AsyncIterable<SDKMessage> &
  Pick<Query, 'interrupt' | 'setPermissionMode' | 'setModel' | 'supportedModels' | 'supportedCommands' | 'mcpServerStatus' | 'rewindFiles' | 'initializationResult' | 'close' | 'stopTask' | 'getContextUsage'> & Partial<Pick<Query, 'accountInfo'>> &
  QueryRuntimeExtras;

/**
 * IDX-63: control requests the SDK's Query object carries at runtime (0.3.296 `sdk.mjs`) without declaring them in
 * `sdk.d.ts`. Optional, so a build without them degrades (no queued-cancel, no phone access) instead of crashing.
 * - `cancelAsyncMessage(uuid)`: control request `cancel_async_message` (declared in sdk.d.ts) → `cancelled`.
 * - `enableRemoteControl(enabled, name)`: control request `remote_control` → `{ session_url, bridge_session_id, … }`.
 */
export interface QueryRuntimeExtras {
  cancelAsyncMessage?: ((messageUuid: string) => Promise<boolean>) | undefined;
  enableRemoteControl?: ((enabled: boolean, name?: string) => Promise<{ session_url?: unknown } | null | undefined>) | undefined;
}

export type QueryFn = (params: { prompt: AsyncIterable<SDKUserMessage>; options: Options }) => QueryHandle;

export const realQuery: QueryFn = (params) => sdkQuery(params) as Query & QueryRuntimeExtras;

export interface SessionStoreFns {
  listSessions: typeof listSessions;
  getSessionInfo: typeof getSessionInfo;
  getSessionMessages: typeof getSessionMessages;
}

export const realSessionFns: SessionStoreFns = { listSessions, getSessionInfo, getSessionMessages };

import { getSessionInfo, getSessionMessages, listSessions, query as sdkQuery } from '@anthropic-ai/claude-agent-sdk';
import type { Options, Query, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';

export type QueryHandle = AsyncIterable<SDKMessage> &
  Pick<Query, 'interrupt' | 'setPermissionMode' | 'setModel' | 'supportedModels' | 'supportedCommands' | 'mcpServerStatus' | 'rewindFiles' | 'initializationResult' | 'close' | 'stopTask' | 'getContextUsage'>;

export type QueryFn = (params: { prompt: AsyncIterable<SDKUserMessage>; options: Options }) => QueryHandle;

export const realQuery: QueryFn = (params) => sdkQuery(params);

export interface SessionStoreFns {
  listSessions: typeof listSessions;
  getSessionInfo: typeof getSessionInfo;
  getSessionMessages: typeof getSessionMessages;
}

export const realSessionFns: SessionStoreFns = { listSessions, getSessionInfo, getSessionMessages };

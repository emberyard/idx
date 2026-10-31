import type { UUID } from 'node:crypto';
import type {
  SDKAssistantMessage, SDKCommandsChangedMessage, SDKMessage, SDKPartialAssistantMessage, SDKResultError,
  SDKResultSuccess, SDKSystemMessage, SDKUserMessage, SDKUserMessageReplay, SlashCommand,
} from '@anthropic-ai/claude-agent-sdk';
import type { FixtureStep } from '../fake-transport.js';

let counter = 0;
export const uuid = (): UUID => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}` as UUID;
export const SID = '11111111-1111-4111-8111-111111111111';
export const emit = (message: SDKMessage): FixtureStep => ({ kind: 'emit', message });

export function init(over: Partial<SDKSystemMessage> = {}): SDKSystemMessage {
  return {
    type: 'system', subtype: 'init', apiKeySource: 'none', claude_code_version: '2.1.296', cwd: '/tmp/proj',
    tools: ['Read', 'Edit', 'Write', 'Bash'], mcp_servers: [], model: 'fixture-model', permissionMode: 'default',
    slash_commands: ['compact', 'login', 'exit'], output_style: 'default', skills: [], plugins: [],
    uuid: uuid(), session_id: SID, ...over,
  };
}

type AssistantBlock =
  | { type: 'text'; text: string }
  | { type: 'thinking'; thinking: string; signature: string }
  | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> };

export function assistant(messageId: string, block: AssistantBlock, extra: Partial<SDKAssistantMessage> = {}): SDKAssistantMessage {
  return {
    type: 'assistant',
    message: {
      id: messageId, type: 'message', role: 'assistant', model: 'fixture-model', content: [block],
      stop_reason: null, stop_sequence: null, usage: {},
    } as unknown as SDKAssistantMessage['message'],
    parent_tool_use_id: null, uuid: uuid(), session_id: SID, ...extra,
  };
}

export function toolResult(toolUseId: string, output: string, opts: { isError?: boolean; toolUseResult?: unknown } = {}): SDKUserMessage {
  return {
    type: 'user',
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolUseId, content: output, is_error: opts.isError ?? false }] },
    parent_tool_use_id: null, tool_use_result: opts.toolUseResult, uuid: uuid(), session_id: SID,
  };
}

export function replay(text: string, id: UUID = uuid()): SDKUserMessageReplay {
  return { type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null, uuid: id, session_id: SID, isReplay: true };
}

const streamEvent = (event: unknown): SDKPartialAssistantMessage => ({
  type: 'stream_event', event: event as SDKPartialAssistantMessage['event'], parent_tool_use_id: null, uuid: uuid(), session_id: SID,
});
export const streamText = (messageId: string, text: string): SDKPartialAssistantMessage[] => [
  streamEvent({ type: 'message_start', message: { id: messageId } }),
  streamEvent({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } }),
];
export const streamThinking = (messageId: string, thinking: string): SDKPartialAssistantMessage[] => [
  streamEvent({ type: 'message_start', message: { id: messageId } }),
  streamEvent({ type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking } }),
];

export function result(over: Partial<SDKResultSuccess> = {}): SDKResultSuccess {
  return {
    type: 'result', subtype: 'success', duration_ms: 1200, duration_api_ms: 900, is_error: false, num_turns: 1,
    result: '', stop_reason: 'end_turn', total_cost_usd: 0, usage: {} as SDKResultSuccess['usage'], modelUsage: {},
    permission_denials: [], uuid: uuid(), session_id: SID, ...over,
  };
}
export function errorResult(errors: string[]): SDKResultError {
  return {
    type: 'result', subtype: 'error_during_execution', duration_ms: 500, duration_api_ms: 300, is_error: true,
    num_turns: 1, stop_reason: null, total_cost_usd: 0, usage: {} as SDKResultError['usage'], modelUsage: {},
    permission_denials: [], errors, uuid: uuid(), session_id: SID,
  };
}
export const commandsChanged = (commands: SlashCommand[]): SDKCommandsChangedMessage => ({
  type: 'system', subtype: 'commands_changed', commands, uuid: uuid(), session_id: SID,
});

/** SDK `prompt_suggestion` (sdk.d.ts SDKPromptSuggestionMessage): one predicted next prompt, after the turn's `result`. */
export function promptSuggestion(suggestion: string): SDKMessage {
  return { type: 'prompt_suggestion', suggestion, uuid: uuid(), session_id: SID };
}

/**
 * The subset of the Agent Client Protocol (ACP v1) that IDX uses with `gemini --acp`.
 * Shapes follow @agentclientprotocol/sdk 1.8.0 `schema/types.gen.d.ts` and were checked against the real
 * exchange with gemini 0.63.0 and 0.64.0 (fixtures/gemini-<version>-acp.jsonl; range in GEMINI_CLI.verified). Hand-written rather than imported: gemini 0.63
 * speaks `session/set_model`, which the 1.8 SDK no longer types, and the SDK needs zod as a peer.
 */

export interface AcpAuthMethod { id: string; name: string; description?: string | null }
export interface AcpInitializeResult {
  protocolVersion: number
  authMethods?: AcpAuthMethod[]
  agentInfo?: { name: string; title?: string; version?: string } | null
  agentCapabilities?: {
    loadSession?: boolean
    promptCapabilities?: { image?: boolean; audio?: boolean; embeddedContext?: boolean }
  }
}

export interface AcpSessionMode { id: string; name: string; description?: string | null }
export interface AcpModelInfo { modelId: string; name: string; description?: string | null }
export interface AcpSessionSetup {
  sessionId?: string
  modes?: { availableModes: AcpSessionMode[]; currentModeId: string } | null
  models?: { availableModels: AcpModelInfo[]; currentModelId: string } | null
}

export type AcpContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string; uri?: string }
  | { type: 'resource_link'; uri: string; name: string; mimeType?: string }

export type AcpToolCallContent =
  | { type: 'content'; content: { type: string; text?: string } }
  | { type: 'diff'; path: string; oldText?: string | null; newText: string; _meta?: { kind?: string } }
  | { type: 'terminal'; terminalId: string }

export type AcpToolStatus = 'pending' | 'in_progress' | 'completed' | 'failed'
export type AcpToolKind = 'read' | 'edit' | 'delete' | 'move' | 'search' | 'execute' | 'think' | 'fetch' | 'switch_mode' | 'other'

export interface AcpToolCall {
  toolCallId: string
  title?: string
  kind?: AcpToolKind
  status?: AcpToolStatus
  content?: AcpToolCallContent[]
  locations?: Array<{ path: string; line?: number | null }>
  rawInput?: unknown
  rawOutput?: unknown
}

export type AcpSessionUpdate =
  | { sessionUpdate: 'agent_message_chunk' | 'agent_thought_chunk' | 'user_message_chunk'; content: { type: string; text?: string } }
  | ({ sessionUpdate: 'tool_call' } & AcpToolCall)
  | ({ sessionUpdate: 'tool_call_update' } & AcpToolCall)
  | { sessionUpdate: 'available_commands_update'; availableCommands: Array<{ name: string; description?: string; input?: { hint?: string } | null }> }
  | { sessionUpdate: 'current_mode_update'; currentModeId: string }
  | { sessionUpdate: 'usage_update'; used: number; size: number; cost?: { amount: number; currency: string } | null }
  | { sessionUpdate: 'plan'; entries: Array<{ content: string; status: string; priority?: string }> }
  | { sessionUpdate: string; [k: string]: unknown }

export interface AcpPermissionOption { optionId: string; name: string; kind: 'allow_once' | 'allow_always' | 'reject_once' | 'reject_always' }
export interface AcpRequestPermission { sessionId: string; options: AcpPermissionOption[]; toolCall: AcpToolCall }
export type AcpPermissionOutcome = { outcome: 'cancelled' } | { outcome: 'selected'; optionId: string }

export type AcpStopReason = 'end_turn' | 'max_tokens' | 'max_turn_requests' | 'refusal' | 'cancelled'
export interface AcpPromptResult {
  stopReason: AcpStopReason
  /** gemini 0.65 (ACP unstable usage): the turn's token counts; `cachedReadTokens` / `cachedWriteTokens` only when the CLI sends them. */
  usage?: { inputTokens?: number; outputTokens?: number; thoughtTokens?: number; cachedReadTokens?: number; cachedWriteTokens?: number; totalTokens?: number } | null
  /** gemini 0.63: `_meta.quota.token_count` + per-model `model_usage`. */
  _meta?: { quota?: { token_count?: { input_tokens?: number; output_tokens?: number }; model_usage?: Array<{ model: string; token_count?: { input_tokens?: number; output_tokens?: number } }> } }
}

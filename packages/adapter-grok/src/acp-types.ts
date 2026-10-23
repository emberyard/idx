/**
 * The subset of the Agent Client Protocol (ACP v1) IDX uses with `grok agent stdio`. Shapes follow the ACP schema and
 * xai-grok-shell (docs/adapters/grok.md). Fields Grok adds are optional and read defensively: nothing here has been
 * checked against a live Grok yet (tagged unverified in the design note).
 */
export interface AcpAuthMethod { id: string; name?: string; description?: string | null }
export interface AcpInitializeResult {
  protocolVersion: number
  authMethods?: AcpAuthMethod[]
  agentInfo?: { name: string; title?: string; version?: string } | null
  agentCapabilities?: { loadSession?: boolean; promptCapabilities?: { image?: boolean; audio?: boolean; embeddedContext?: boolean } }
  /** 1.0.67: the model list is here too (`modelState`) as well as in `session/new`. */
  _meta?: { defaultAuthMethodId?: string; modelState?: AcpModelState; agentVersion?: string } & Record<string, unknown>
}
export interface AcpSessionMode { id: string; name?: string; description?: string | null }
export interface AcpModelInfo { modelId: string; name?: string; description?: string | null; _meta?: { totalContextTokens?: number; supportsReasoningEffort?: boolean; /** The effort the model is on ("high" in the capture). */ reasoningEffort?: string; reasoningEfforts?: Array<{ id: string; label?: string; default?: boolean }>; /** Advertised only: no config option sets it (capture: [256000, 500000]). */ contextWindows?: number[] } & Record<string, unknown> }
/** Ticket 499: a typed `configOptions` entry (real capture, grok 1.0.67): `model` (category model) and `reasoning_effort` (category thought_level). */
export interface AcpConfigOption { id: string; name?: string; category?: string; type?: string; currentValue?: string; options?: Array<{ value: string; name?: string; description?: string }> }
/** The answer of `session/set_config_option` is the complete, updated list. IDX-503: the request `value` is a plain string (the docs' `{value}` object is rejected). */
export interface AcpSetConfigResult { configOptions?: AcpConfigOption[] }
export interface AcpModelState { availableModels: AcpModelInfo[]; currentModelId?: string }
export interface AcpSessionSetup {
  sessionId?: string
  modes?: { availableModes: AcpSessionMode[]; currentModeId: string } | null
  models?: AcpModelState | null
  configOptions?: AcpConfigOption[]
  _meta?: Record<string, unknown>
}

export type AcpContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string; uri?: string }
  | { type: 'resource_link'; uri: string; name: string; mimeType?: string }

export type AcpToolCallContent =
  | { type: 'content'; content: { type: string; text?: string } }
  | { type: 'diff'; path: string; oldText?: string | null; newText: string }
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
  /** 1.0.67: `_meta['x.ai/tool']` = { name: 'run_terminal_command', kind: 'execute', label: 'Run Command', read_only, namespace }. */
  _meta?: { toolName?: string; 'x.ai/tool'?: { name?: string; kind?: string; label?: string; read_only?: boolean } } & Record<string, unknown>
}

export type AcpSessionUpdate =
  | { sessionUpdate: 'agent_message_chunk' | 'agent_thought_chunk' | 'user_message_chunk'; content: { type: string; text?: string } }
  | ({ sessionUpdate: 'tool_call' } & AcpToolCall)
  | ({ sessionUpdate: 'tool_call_update' } & AcpToolCall)
  | { sessionUpdate: 'available_commands_update'; availableCommands: Array<{ name: string; description?: string; input?: { hint?: string } | null }> }
  | { sessionUpdate: 'current_mode_update'; currentModeId: string }
  | { sessionUpdate: 'plan'; entries: Array<{ content: string; status: string; priority?: string }> }
  | { sessionUpdate: string; [k: string]: unknown }

export interface AcpPermissionOption { optionId: string; name?: string; kind: 'allow_once' | 'allow_always' | 'reject_once' | 'reject_always' }
export interface AcpRequestPermission { sessionId: string; options: AcpPermissionOption[]; toolCall: AcpToolCall }
export type AcpPermissionOutcome = { outcome: 'cancelled' } | { outcome: 'selected'; optionId: string }

export type AcpStopReason = 'end_turn' | 'max_tokens' | 'max_turn_requests' | 'refusal' | 'cancelled'
/** 1.0.67 prompt result `_meta.usage`: `inputTokens` is the full prompt (cache reads are a subset of it); cost is in ticks (1 USD = 10^10). */
export interface AcpUsage {
  inputTokens?: number; outputTokens?: number; totalTokens?: number; cachedReadTokens?: number; reasoningTokens?: number; costUsdTicks?: number; modelCalls?: number
  input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number
}
export interface AcpPromptResult {
  stopReason: AcpStopReason
  _meta?: { usage?: AcpUsage; modelId?: string; inputTokens?: number; outputTokens?: number; cachedReadTokens?: number } & Record<string, unknown>
}

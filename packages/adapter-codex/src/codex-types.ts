/**
 * The shapes of `codex app-server` that IDX reads, written by hand from the generated schema of rust-v0.167.1
 * (codex-rs/app-server-protocol/schema/typescript; a trimmed copy of the files used is in fixtures/schema-0.167.1/).
 * Nothing here is trusted: `codex-guards.ts` checks every message against these before the driver uses it.
 */

export type JsonObject = Record<string, unknown>

/** A JSON-RPC id (the app-server omits the `jsonrpc` header on the wire: JSONRPCRequest.json has no such field). */
export type RpcId = number | string

/** Methods of ServerNotification.ts (rust-v0.167.1). A notification outside this list is "unknown" and stops the turn. */
export const KNOWN_NOTIFICATIONS: ReadonlySet<string> = new Set(['account/gatewayOAuth/changed', 'account/login/completed', 'account/rateLimits/updated', 'account/updated', 'app/list/updated', 'autoApprovalReview/strictReviewRequired', 'command/exec/outputDelta', 'configWarning', 'deprecationNotice', 'error', 'externalAgentConfig/import/completed', 'externalAgentConfig/import/progress', 'fs/changed', 'fuzzyFileSearch/sessionCompleted', 'fuzzyFileSearch/sessionUpdated', 'guardianWarning', 'hook/completed', 'hook/started', 'item/agentMessage/delta', 'item/autoApprovalReview/completed', 'item/autoApprovalReview/started', 'item/commandExecution/outputDelta', 'item/commandExecution/terminalInteraction', 'item/completed', 'item/fileChange/outputDelta', 'item/fileChange/patchUpdated', 'item/mcpToolCall/progress', 'item/plan/delta', 'item/reasoning/summaryPartAdded', 'item/reasoning/summaryTextDelta', 'item/reasoning/textDelta', 'item/started', 'mcpServer/event/stream/notification', 'mcpServer/oauthLogin/completed', 'mcpServer/startupStatus/updated', 'model/rerouted', 'model/safetyBuffering/updated', 'model/verification', 'modelProvider/authRecoveryCompleted', 'modelProvider/authRecoveryStarted', 'process/exited', 'process/outputDelta', 'project/changed', 'rawResponse/completed', 'rawResponseItem/completed', 'remoteControl/status/changed', 'serverRequest/resolved', 'skills/changed', 'thread/archived', 'thread/attachment/updated', 'thread/closed', 'thread/compacted', 'thread/deleted', 'thread/environment/connected', 'thread/environment/disconnected', 'thread/goal/cleared', 'thread/goal/updated', 'thread/name/updated', 'thread/prediction/updated', 'thread/project/updated', 'thread/queue/changed', 'thread/readState/changed', 'thread/realtime/closed', 'thread/realtime/error', 'thread/realtime/item/completed', 'thread/realtime/item/started', 'thread/realtime/item/transcript/delta', 'thread/realtime/itemAdded', 'thread/realtime/outputAudio/delta', 'thread/realtime/sdp', 'thread/realtime/started', 'thread/realtime/transcript/delta', 'thread/realtime/transcript/done', 'thread/reverted', 'thread/section/changed', 'thread/settings/updated', 'thread/started', 'thread/status/changed', 'thread/tokenUsage/updated', 'thread/unarchived', 'turn/completed', 'turn/diff/updated', 'turn/moderationMetadata', 'turn/plan/updated', 'turn/started', 'warning', 'windows/worldWritableWarning', 'windowsSandbox/setupCompleted'])

/** The notifications the driver acts on; the rest of `KNOWN_NOTIFICATIONS` are known and deliberately not shown. */
export const USED_NOTIFICATIONS: ReadonlySet<string> = new Set([
  'turn/started', 'turn/completed', 'item/started', 'item/completed', 'item/agentMessage/delta', 'item/reasoning/summaryTextDelta',
  'item/reasoning/textDelta', 'item/commandExecution/outputDelta', 'item/plan/delta', 'turn/plan/updated', 'thread/tokenUsage/updated',
  'thread/status/changed', 'account/rateLimits/updated', 'error', 'serverRequest/resolved', 'thread/started', 'thread/closed',
])

/** ThreadItem.ts types (rust-v0.167.1). An item of another type is "unknown" and stops the turn. */
export const KNOWN_ITEM_TYPES: ReadonlySet<string> = new Set([
  'userMessage', 'hookPrompt', 'agentMessage', 'functionCallOutput', 'plan', 'reasoning', 'commandExecution', 'fileChange', 'mcpToolCall',
  'dynamicToolCall', 'collabAgentToolCall', 'subAgentActivity', 'webSearch', 'imageView', 'sleep', 'imageGeneration', 'enteredReviewMode',
  'exitedReviewMode', 'contextCompaction',
])

/** ServerRequest.ts methods IDX answers. */
export const APPROVAL_METHODS = {
  command: 'item/commandExecution/requestApproval',
  fileChange: 'item/fileChange/requestApproval',
  permissions: 'item/permissions/requestApproval',
} as const
export type ApprovalMethod = (typeof APPROVAL_METHODS)[keyof typeof APPROVAL_METHODS]

/** Known server requests IDX cannot show: answered "cancel" with a note (never accepted). */
export const REFUSED_REQUESTS: ReadonlySet<string> = new Set(['mcpServer/elicitation/request'])

export interface FileUpdateChange { path: string; kind: { type: 'add' | 'delete' | 'update'; move_path?: string | null }; diff: string }

export interface TokenUsageBreakdown { totalTokens: number; inputTokens: number; cachedInputTokens: number; cacheWriteInputTokens: number; outputTokens: number; reasoningOutputTokens: number }
export interface ThreadTokenUsage { total: TokenUsageBreakdown; last: TokenUsageBreakdown; modelContextWindow: number | null }

export interface RateLimitWindow { usedPercent: number; windowDurationMins: number | null; resetsAt: number | null }
export interface RateLimitSnapshot { limitId: string | null; limitName: string | null; primary: RateLimitWindow | null; secondary: RateLimitWindow | null; rateLimitReachedType: unknown }

export interface CodexModel {
  id: string
  model: string
  displayName: string
  description: string
  hidden: boolean
  isDefault: boolean
  supportedReasoningEfforts: Array<{ reasoningEffort: string; description: string }>
  defaultReasoningEffort: string
  inputModalities: string[]
}

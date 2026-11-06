import { resolvedChangePath } from '@idx/protocol'
import { GROK_CLI, GROK_ERRORS, type GrokErrorCode } from '@idx/protocol/config'
import type { FileChange, PermissionAnswer } from '@idx/protocol/driver'
import type { AcpPermissionOption, AcpPermissionOutcome, AcpToolCall, AcpToolCallContent, AcpUsage } from './acp-types.js'

/**
 * Grok's own tool ids (`read_file`, `run_terminal_cmd`, `search_replace`…) and ACP kinds, presented under the names the
 * chat UI already has icons and one-line summaries for (Claude's tool names).
 */
const BY_TOOL: Record<string, string> = {
  read_file: 'Read', list_dir: 'LS', grep: 'Grep', run_terminal_command: 'Bash', run_terminal_cmd: 'Bash', search_replace: 'Edit', write_file: 'Write', edit_file: 'Edit',
  delete_file: 'Edit', web_search: 'WebSearch', web_fetch: 'WebFetch', todo_write: 'TodoWrite', glob: 'Glob', glob_file_search: 'Glob',
}
/** A stored Grok tool id (`read_file`…) under the chat's tool name; an unknown id keeps its own name. */
export const grokDisplayName = (tool: string): string => BY_TOOL[tool] ?? tool
const BY_KIND: Record<string, string> = { read: 'Read', edit: 'Edit', delete: 'Edit', move: 'Edit', search: 'Grep', execute: 'Bash', fetch: 'WebFetch' }

const diffOf = (c: AcpToolCallContent[] | undefined) => c?.find((x): x is Extract<AcpToolCallContent, { type: 'diff' }> => x.type === 'diff')
const asString = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined)
const raw = (t: AcpToolCall): Record<string, unknown> => (t.rawInput && typeof t.rawInput === 'object' ? (t.rawInput as Record<string, unknown>) : {})

/** The tool's own id: 1.0.67 `_meta['x.ai/tool'].name`, else `_meta.toolName`, else the id Grok put in rawInput, else undefined. */
export function grokToolName(t: AcpToolCall): string | undefined {
  return asString(t._meta?.['x.ai/tool']?.name) ?? asString(t._meta?.toolName) ?? asString(raw(t).toolName)
}

/** `{ name, input }` for a tool_use part. */
export function presentTool(t: AcpToolCall): { name: string; input: Record<string, unknown> } {
  const own = grokToolName(t)
  const diff = diffOf(t.content)
  let name = (own && BY_TOOL[own]) ?? (t.kind && BY_KIND[t.kind]) ?? t.title ?? own ?? 'Tool'
  if (name === 'Edit' && diff && (diff.oldText === null || diff.oldText === undefined || diff.oldText === '')) name = 'Write'
  const r = raw(t)
  const path = diff?.path ?? asString(r.path) ?? asString(r.file_path) ?? t.locations?.[0]?.path
  const title = t.title ?? own ?? name
  const input: Record<string, unknown> = { title }
  if (path !== undefined) input.file_path = path
  if (name === 'Bash') input.command = asString(r.command) ?? asString(r.cmd) ?? title
  if (name === 'Write' && diff) input.content = diff.newText
  if (name === 'Edit' && diff) { input.old_string = diff.oldText ?? ''; input.new_string = diff.newText }
  if (name === 'Grep' || name === 'Glob') input.pattern = asString(r.pattern) ?? asString(r.query) ?? title
  if (name === 'WebFetch') input.url = asString(r.url) ?? title
  if (name === 'WebSearch') input.query = asString(r.query) ?? title
  if (t.kind !== undefined) input.kind = t.kind
  if (t.rawInput !== undefined) input.raw = t.rawInput
  return { name, input }
}

/** Grok's checklist (`plan` update) as the chat's TodoWrite step (same shape the Gemini adapter uses). */
export function planAsTodos(planId: string, entries: ReadonlyArray<{ content: string; status: string }>, sessionId: string, ts: number) {
  const todos = entries.map((e) => ({ content: e.content, activeForm: e.content, status: e.status }))
  return {
    use: { id: planId, sessionId, role: 'assistant' as const, parts: [{ type: 'tool_use' as const, id: planId, name: 'TodoWrite', input: { todos } }], ts },
    result: { id: `tool:${planId}`, sessionId, role: 'tool' as const, parts: [{ type: 'tool_result' as const, id: planId, output: '', isError: false }], ts },
  }
}

const lines = (s: string): string[] => (s === '' ? [] : s.replace(/\n$/, '').split('\n'))
export function lineDelta(oldText: string, newText: string): { add: number; del: number } {
  const counts = new Map<string, number>()
  for (const l of lines(oldText)) counts.set(l, (counts.get(l) ?? 0) + 1)
  let add = 0
  for (const l of lines(newText)) {
    const c = counts.get(l) ?? 0
    if (c > 0) counts.set(l, c - 1)
    else add++
  }
  let del = 0
  for (const c of counts.values()) del += c
  return { add, del }
}

/** Tool result text: text content and diffs (as `path: +a −d`), joined; else the raw output when it is text. */
export function toolOutput(content: AcpToolCallContent[] | undefined, rawOutput?: unknown): string {
  const out: string[] = []
  for (const c of content ?? []) {
    if (c.type === 'content' && typeof c.content.text === 'string') out.push(c.content.text)
    if (c.type === 'diff') { const n = lineDelta(c.oldText ?? '', c.newText); out.push(`${c.path}: +${n.add} −${n.del}`) }
  }
  if (out.length === 0 && typeof rawOutput === 'string') out.push(rawOutput)
  return out.join('\n')
}

export function fileChanges(t: AcpToolCall, cwd: string): FileChange[] {
  const out: FileChange[] = []
  for (const c of t.content ?? []) {
    if (c.type !== 'diff') continue
    out.push({ path: resolvedChangePath(cwd, c.path), ...lineDelta(c.oldText ?? '', c.newText) })
  }
  return out
}

export function aggregateChanges(list: FileChange[]): FileChange[] {
  const by = new Map<string, FileChange>()
  for (const c of list) {
    const prev = by.get(c.path)
    by.set(c.path, prev ? { path: c.path, add: prev.add + c.add, del: prev.del + c.del } : { ...c })
  }
  return [...by.values()]
}

/** IDX decision → the ACP outcome. "Always" is kept by IDX for the chat, so Grok is answered "once" (its own grants are stored on disk per project). */
export function permissionOutcome(options: AcpPermissionOption[], answer: PermissionAnswer): AcpPermissionOutcome {
  const pick = (...kinds: AcpPermissionOption['kind'][]): AcpPermissionOption | undefined => {
    for (const k of kinds) { const o = options.find((x) => x.kind === k); if (o) return o }
    return undefined
  }
  const anyKind = (prefix: 'allow' | 'reject') => options.find((o) => typeof o.kind === 'string' && o.kind.startsWith(prefix))
  const namedReject = () => options.find((o) => /\breject\b|\bdeny\b/i.test(`${o.optionId} ${o.name}`))
  let chosen = answer.decision === 'deny' ? pick('reject_once', 'reject_always') : pick('allow_once', 'allow_always')
  if (!chosen) chosen = answer.decision === 'deny' ? (anyKind('reject') ?? namedReject()) : anyKind('allow')
  return chosen ? { outcome: 'selected', optionId: chosen.optionId } : { outcome: 'cancelled' }
}

/**
 * Token counts and cost from a prompt result's `_meta.usage`. Real 1.0.67 (camelCase): `inputTokens` is the whole prompt and
 * `cachedReadTokens` a subset of it (total = input + output), so cache reads are NOT added. The snake_case form (headless json /
 * `response_completed`) reports uncached input beside `cache_read_input_tokens`, which is added. Cost is `costUsdTicks`
 * (1 USD = 10^10 ticks); absent means unreported, never free.
 */
export function usageOf(u: AcpUsage | undefined): { input: number; output: number; costUsd?: number; calls?: number; cacheRead?: number; reasoning?: number } | undefined {
  if (!u) return undefined
  const input = u.inputTokens !== undefined ? u.inputTokens : (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0)
  const output = u.outputTokens ?? u.output_tokens ?? 0
  if (!(input > 0 || output > 0)) return undefined
  // IDX-496: cache reads and reasoning tokens were in the capture and dropped. camelCase `cachedReadTokens` is a subset of `inputTokens`; snake_case `cache_read_input_tokens` was added above.
  const cacheRead = u.cachedReadTokens ?? u.cache_read_input_tokens
  return { input, output, ...(typeof cacheRead === 'number' ? { cacheRead } : {}), ...(typeof u.reasoningTokens === 'number' ? { reasoning: u.reasoningTokens } : {}), ...(typeof u.costUsdTicks === 'number' ? { costUsd: u.costUsdTicks / GROK_CLI.costTicksPerUsd } : {}), ...(typeof u.modelCalls === 'number' && u.modelCalls >= 1 ? { calls: Math.floor(u.modelCalls) } : {}) }
}

export function classifyGrokError(message: string, code?: number): GrokErrorCode | undefined {
  if (/not signed in|grok login|sign ?in|log ?in|unauthenticated|unauthori[sz]ed|authentication|api key|\b401\b|credentials/i.test(message) || code === -32000 && /auth/i.test(message)) return 'not_signed_in'
  if (/quota|rate.?limit|resource.?exhausted|\b429\b|too many requests|usage limit/i.test(message)) return 'quota'
  if (/enotfound|econnrefused|econnreset|etimedout|eai_again|fetch failed|network|socket hang up|getaddrinfo/i.test(message)) return 'network'
  return undefined
}

export function grokFailureText(message: string, code?: number): { text: string; cause: GrokErrorCode | undefined } {
  const cause = classifyGrokError(message, code)
  return { text: cause ? `${GROK_ERRORS[cause]} (${message.trim().slice(0, 300)})` : message, cause }
}

/** Which ACP auth method to authenticate with, or undefined when only a browser sign-in exists (IDX never opens one). */
export function pickAuthMethod(methods: ReadonlyArray<{ id: string }>, defaultId: string | undefined): { id: string } | { needsLogin: true } {
  const ids = methods.map((m) => m.id)
  const id = (defaultId !== undefined && ids.includes(defaultId) ? defaultId : undefined) ?? ids.find((x) => x === GROK_CLI.authMethods.cached) ?? ids.find((x) => x === GROK_CLI.authMethods.apiKey) ?? ids[0]
  if (id === undefined || GROK_CLI.authMethods.browser.includes(id)) return { needsLogin: true }
  return { id }
}

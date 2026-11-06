import { resolvedChangePath } from '@idx/protocol'
import { GEMINI_CLI, GEMINI_ERRORS, type GeminiErrorCode } from '@idx/protocol/config'
import type { FileChange, IdxPermissionMode, PermissionAnswer } from '@idx/protocol/driver'
import type { AcpPermissionOption, AcpPermissionOutcome, AcpToolCall, AcpToolCallContent } from './acp-types.js'

/**
 * gemini tool ids are `<tool>__<tool>_<ts>_<n>` (0.63.0). The chat UI keys icons and one-line summaries on
 * Claude's tool names, so the common Gemini tools are presented under those names with Claude-shaped inputs.
 */
const CLAUDE_NAME: Record<string, string> = {
  write_file: 'Write', replace: 'Edit', edit: 'Edit', run_shell_command: 'Bash', read_file: 'Read',
  read_many_files: 'Read', grep: 'Grep', search_file_content: 'Grep', glob: 'Glob', list_directory: 'LS',
  web_fetch: 'WebFetch', google_web_search: 'WebSearch',
  // ticket 269 (Details panel): a Gemini sub-agent (0.64 calls the `invoke_agent` tool) is an Agent step, and `exit_plan_mode` is the plan
  // step, so the same chip and Details view as Claude's open for them. What ACP sends for them is only a title and a final status.
  invoke_agent: 'Agent', exit_plan_mode: 'ExitPlanMode',
}

export function geminiToolName(toolCallId: string): string {
  const i = toolCallId.indexOf('__')
  return i > 0 ? toolCallId.slice(0, i) : toolCallId
}

const diffOf = (c: AcpToolCallContent[] | undefined) => c?.find((x): x is Extract<AcpToolCallContent, { type: 'diff' }> => x.type === 'diff')

/** The plan a Gemini plan-mode turn wrote: its last Markdown file, preferring one under a `plans` folder. */
export function planFileText(written: ReadonlyMap<string, string>): string | undefined {
  let any: string | undefined
  let inPlans: string | undefined
  for (const [path, text] of written) {
    if (!/\.md$/i.test(path)) continue
    any = text
    if (/(^|\/)plans?\//i.test(path)) inPlans = text
  }
  return inPlans ?? any
}

/**
 * `{ name, input }` for a tool_use part: Claude's names where the tool matches, else the gemini tool name. `plan` is the text of the plan
 * file Gemini wrote earlier in the turn (ACP carries only the file's name, never its text, in the exit_plan_mode call).
 */
export function presentTool(t: AcpToolCall, plan?: string): { name: string; input: Record<string, unknown> } {
  const raw = geminiToolName(t.toolCallId)
  const name = CLAUDE_NAME[raw] ?? raw
  const diff = diffOf(t.content)
  const path = diff?.path ?? t.locations?.[0]?.path
  const title = t.title ?? raw
  const input: Record<string, unknown> = { title }
  if (path !== undefined) input.file_path = path
  if (name === 'Bash') input.command = title
  if (name === 'Write' && diff) input.content = diff.newText
  if (name === 'Edit' && diff) { input.old_string = diff.oldText ?? ''; input.new_string = diff.newText }
  if (name === 'Grep' || name === 'Glob') input.pattern = title
  if (name === 'WebFetch') input.url = title
  if (name === 'WebSearch') input.query = title
  if (name === 'ExitPlanMode' && plan !== undefined) input.plan = plan
  if (name === 'Agent') {
    // The sub-agent's own name when the title carries a known one; the title is what the chip shows as its description.
    const agent = GEMINI_CLI.subagentNames.find((n) => title.toLowerCase().includes(n))
    if (agent !== undefined) input.subagent_type = agent
    input.description = title
    input.prompt = ''
  }
  if (t.kind !== undefined) input.kind = t.kind
  if (t.rawInput !== undefined) input.raw = t.rawInput
  return { name, input }
}

/**
 * ticket 243: Gemini's checklist (the ACP `plan` update: the whole current plan every time, `content` + `status`
 * pending|in_progress|completed; Gemini's own write_todos adds cancelled and blocked) as the chat's checklist step: a TodoWrite call
 * and its result, under ids that stay the same for the whole turn, so each update replaces the last instead of adding a row.
 */
export function planAsTodos(planId: string, entries: ReadonlyArray<{ content: string; status: string }>, sessionId: string, ts: number): { use: { id: string; sessionId: string; role: 'assistant'; parts: Array<{ type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }>; ts: number }; result: { id: string; sessionId: string; role: 'tool'; parts: Array<{ type: 'tool_result'; id: string; output: string; isError: boolean }>; ts: number } } {
  const todos = entries.map((e) => ({ content: e.content, activeForm: e.content, status: e.status }))
  return {
    use: { id: planId, sessionId, role: 'assistant', parts: [{ type: 'tool_use', id: planId, name: 'TodoWrite', input: { todos } }], ts },
    result: { id: `tool:${planId}`, sessionId, role: 'tool', parts: [{ type: 'tool_result', id: planId, output: '', isError: false }], ts },
  }
}

/** Tool result text: text content and diffs (as `path: +a −d`), joined. */
export function toolOutput(content: AcpToolCallContent[] | undefined): string {
  const out: string[] = []
  for (const c of content ?? []) {
    if (c.type === 'content' && typeof c.content.text === 'string') out.push(c.content.text)
    if (c.type === 'diff') { const n = lineDelta(c.oldText ?? '', c.newText); out.push(`${c.path}: +${n.add} −${n.del}`) }
  }
  return out.join('\n')
}

const lines = (s: string): string[] => (s === '' ? [] : s.replace(/\n$/, '').split('\n'))

/** Added/removed line counts between two texts (multiset difference; good enough for the files-changed card). */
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

/**
 * File changes from a completed tool call's diffs. Paths stay as the CLI reported them (absolute, like Claude's
 * files_changed): the host's turn snapshots key on the same absolute path `fileWillChange` saw. A relative path
 * (gemini's session/load replay) is resolved against `cwd`.
 */
export function fileChanges(t: AcpToolCall, cwd: string): FileChange[] {
  const out: FileChange[] = []
  for (const c of t.content ?? []) {
    if (c.type !== 'diff') continue
    const n = lineDelta(c.oldText ?? '', c.newText)
    out.push({ path: resolvedChangePath(cwd, c.path), ...n })
  }
  return out
}

/** Merge per-path counts (several edits to one file in a turn = one row). */
export function aggregateChanges(list: FileChange[]): FileChange[] {
  const by = new Map<string, FileChange>()
  for (const c of list) {
    const prev = by.get(c.path)
    by.set(c.path, prev ? { path: c.path, add: prev.add + c.add, del: prev.del + c.del } : { ...c })
  }
  return [...by.values()]
}

/** IDX decision → the ACP outcome, choosing among the options the agent offered. */
export function permissionOutcome(options: AcpPermissionOption[], answer: PermissionAnswer): AcpPermissionOutcome {
  const pick = (...kinds: AcpPermissionOption['kind'][]): AcpPermissionOption | undefined => {
    for (const k of kinds) { const o = options.find((x) => x.kind === k); if (o) return o }
    return undefined
  }
  // "always" is kept by IDX for the rest of the chat (the driver auto-allows that tool), so gemini is answered "once":
  // gemini's own `proceed_always*` fails in an untrusted folder ("Cannot enable privileged approval modes…").
  const anyKind = (prefix: 'allow' | 'reject') => options.find((o) => typeof o.kind === 'string' && o.kind.startsWith(prefix))
  const namedReject = () => options.find((o) => /\breject\b|\bdeny\b/i.test(`${o.optionId} ${o.name}`))
  let chosen = answer.decision === 'deny' ? pick('reject_once', 'reject_always') : pick('allow_once', 'allow_always')
  if (!chosen) chosen = answer.decision === 'deny' ? (anyKind('reject') ?? namedReject()) : anyKind('allow')
  return chosen ? { outcome: 'selected', optionId: chosen.optionId } : { outcome: 'cancelled' }
}

/**
 * IDX permission modes → gemini ACP session modes (`session/new` lists default | autoEdit | yolo | plan).
 * Gemini has no classifier or deny-unless-allowed mode: those fall back to the nearest SAFER mode.
 */
export const ACP_MODE: Record<IdxPermissionMode, { modeId: string; detail?: string }> = GEMINI_CLI.acpModes

/** gemini 0.63 refuses autoEdit/yolo (and "always") in an untrusted folder; IDX then approves on its side. */
export const isUntrustedFolderError = (message: string): boolean => /untrusted folder/i.test(message)

/** Which calm, specific message a failure deserves (missing auth, quota, network), or undefined. */
export function classifyGeminiError(message: string, code?: number): GeminiErrorCode | undefined {
  if (/api key is missing|not configured|auth(entication)? (is )?required|please (log|sign) ?in|login required|no auth|unauthenticated|invalid api key|api_key_invalid|permission_denied.*api key/i.test(message) || code === -32000 && /auth|key|login|credential/i.test(message)) return 'not_signed_in'
  if (/quota|rate.?limit|resource.?exhausted|\b429\b|too many requests/i.test(message)) return 'quota'
  if (/enotfound|econnrefused|econnreset|etimedout|eai_again|fetch failed|network|socket hang up|getaddrinfo/i.test(message)) return 'network'
  return undefined
}

/** The user-facing text for a failure: the calm copy for a recognised cause, plus the CLI's own words. */
export function geminiFailureText(message: string, code?: number): { text: string; cause: GeminiErrorCode | undefined } {
  const cause = classifyGeminiError(message, code)
  return { text: cause ? `${GEMINI_ERRORS[cause]} (${message.trim().slice(0, 300)})` : message, cause }
}

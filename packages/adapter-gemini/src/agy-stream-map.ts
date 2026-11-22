import { resolvedChangePath } from '@idx/protocol'
import { GEMINI_CLI } from '@idx/protocol/config'
import type { IdxPermissionMode } from '@idx/protocol/driver'

/**
 * Antigravity CLI `--output-format stream-json` (agy 1.3.3). Source: antigravity.google/docs/cli/headless (event
 * names + fields) and one real line captured 2026-10-13 from a signed-out agy:
 *   {"event":"result","result":{"conversation_id":"","status":"ERROR","response":"","error":"authentication failed or timed out",…}}
 * i.e. `{ event: <name>, <name>: payload }`. Live signed-in events were NOT captured (agy was signed out and signing in
 * was out of bounds), so the parser also accepts a flat payload and unknown extra fields.
 */
export type AgyStepState = 'ACTIVE' | 'DONE' | (string & {})
export type AgyStepType = 'user_input' | 'agent_response' | 'tool' | 'checkpoint' | (string & {})
export interface AgyUsage { input_tokens?: number; output_tokens?: number; thinking_tokens?: number; cache_read_tokens?: number; total_tokens?: number }
export interface AgyToolInfo { name?: string; parameters?: unknown; output?: unknown; error?: unknown }
export interface AgyInit { cwd?: string; tools?: string[]; permission_mode?: string; model?: string; agent?: string }
export interface AgyStepUpdate {
  conversation_id?: string
  step_index?: number
  state?: AgyStepState
  step_type?: AgyStepType
  tool_name?: string
  text_delta?: string
  thinking_delta?: string
  duration_seconds?: number
  usage?: AgyUsage
  tool_info?: AgyToolInfo
  subagent_info?: unknown
}
export type AgyStatus = 'SUCCESS' | 'ERROR' | 'CANCELED' | 'INTERRUPTED' | 'INVALID' | 'WAITING' | 'RUNNING' | (string & {})
export interface AgyResult {
  conversation_id?: string
  status?: AgyStatus
  response?: string
  error?: string
  duration_seconds?: number
  num_turns?: number
  usage?: AgyUsage
  /** agy ≥1.1 changelog: headless runs report the actions they were not permitted to take. Shape not documented. */
  denied_actions?: unknown[]
}
export type AgyEvent =
  | { event: 'init'; data: AgyInit }
  | { event: 'step_update'; data: AgyStepUpdate }
  | { event: 'result'; data: AgyResult }
  | { event: 'other'; name: string }

const obj = (v: unknown): Record<string, unknown> | undefined => (typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Record<string, unknown> : undefined)

/** One stdout line → an event, or null for a non-JSON line (agy keeps diagnostics on stderr, but be lenient). */
export function parseAgyLine(line: string): AgyEvent | null {
  const t = line.trim()
  if (!t.startsWith('{')) return null
  let j: Record<string, unknown> | undefined
  try { j = obj(JSON.parse(t)) } catch { return null }
  if (!j) return null
  const name = typeof j.event === 'string' ? j.event : typeof j.type === 'string' ? j.type : ''
  const payload = obj(j[name]) ?? obj(j.data) ?? j
  if (name === 'init') return { event: 'init', data: payload as AgyInit }
  if (name === 'step_update') return { event: 'step_update', data: payload as AgyStepUpdate }
  if (name === 'result') return { event: 'result', data: payload as AgyResult }
  return { event: 'other', name }
}

/** The NDJSON line that runs one turn (`--input-format stream-json`; text blocks only). */
export const agyUserLine = (text: string): string => `${JSON.stringify({ event: 'user', message: { content: text } })}\n`

/**
 * IDX permission modes → agy launch flags (agy 1.3.3 --help: `--mode accept-edits|plan`,
 * `--dangerously-skip-permissions`). Headless agy cannot ask: by default it allows file reads/writes in the
 * workspace and soft-denies shell commands (docs: "Permissions in Headless Mode"). IDX turns those denials into an
 * approval card (see AgyStreamDriver). Fallbacks are always to a SAFER mode.
 */
export const AGY_STREAM_MODE: Record<IdxPermissionMode, { args: string[]; detail?: string }> = {
  ask: { args: [], detail: 'Antigravity cannot ask before each step in the chat view: it edits files in this project and skips commands, and IDX asks you before re-running skipped ones.' },
  'accept-edits': { args: ['--mode', 'accept-edits'] },
  plan: { args: ['--mode', 'plan'] },
  // IDX-711: agy 1.4.12 has `--mode auto` (Preview), but antigravity.google/docs/cli/modes: not for business or enterprise accounts,
  // and this chat-view driver runs only for business accounts, so it keeps the safer accept-edits.
  auto: { args: ['--mode', 'accept-edits'], detail: "Antigravity's Auto mode is not offered to business accounts; using accept-edits." },
  'dont-ask': { args: [], detail: 'Antigravity has no deny-unless-allowed mode; it skips commands and IDX asks before re-running them.' },
  // IDX-1335 (finding 7): Bypass runs agy in its own default here (edits in the project, commands skipped) and the re-run card always waits for
  // the person: IDX cannot see which skipped command would publish, spend or delete outside the project, so it never answers that card itself.
  bypass: { args: [], detail: GEMINI_CLI.bypassOwnAsk.agy.detail },
}

/**
 * agy tool names (strings in the agy 1.3.3 binary) → the Claude names the chat UI keys icons and summaries on.
 * Unknown tools keep their agy name.
 */
const CLAUDE_NAME: Record<string, string> = {
  view_file: 'Read', read_file: 'Read',
  write_to_file: 'Write', create_file: 'Write', write_file: 'Write',
  replace_file_content: 'Edit', multi_replace_file_content: 'Edit', edit_file: 'Edit',
  run_command: 'Bash',
  grep_search: 'Grep', codebase_search: 'Grep',
  find_by_name: 'Glob', list_dir: 'LS',
  read_url_content: 'WebFetch', search_web: 'WebSearch',
}
export const EDIT_TOOLS: ReadonlySet<string> = new Set(['Write', 'Edit'])

const pick = (o: Record<string, unknown>, keys: string[]): string | undefined => {
  for (const k of keys) { const v = o[k]; if (typeof v === 'string' && v !== '') return v }
  return undefined
}

/** tool_info.parameters as an object (agy may send it as a JSON string). */
export function toolParams(info: AgyToolInfo | undefined): Record<string, unknown> {
  const p = info?.parameters
  if (typeof p === 'string') { try { return obj(JSON.parse(p)) ?? { value: p } } catch { return { value: p } } }
  return obj(p) ?? {}
}

/** `{ name, input }` for a tool_use part, Claude-shaped where the tool matches. */
export function presentAgyTool(step: AgyStepUpdate, cwd: string): { name: string; raw: string; input: Record<string, unknown>; path: string | undefined } {
  const raw = step.tool_name ?? step.tool_info?.name ?? 'tool'
  const name = CLAUDE_NAME[raw] ?? raw
  const params = toolParams(step.tool_info)
  const rel = pick(params, ['file_path', 'TargetFile', 'AbsolutePath', 'path', 'target_file', 'SearchPath', 'DirectoryPath'])
  const path = rel === undefined || rel === '' ? undefined : resolvedChangePath(cwd, rel)
  const input: Record<string, unknown> = { ...params }
  if (path !== undefined && (name === 'Read' || name === 'Write' || name === 'Edit')) input.file_path = path
  const cmd = pick(params, ['command', 'CommandLine', 'cmd'])
  if (name === 'Bash' && cmd !== undefined) input.command = cmd
  const q = pick(params, ['Query', 'query', 'pattern', 'Pattern'])
  if ((name === 'Grep' || name === 'Glob' || name === 'WebSearch') && q !== undefined) { input.pattern = q; input.query = q }
  const url = pick(params, ['Url', 'url'])
  if (name === 'WebFetch' && url !== undefined) input.url = url
  if (name === 'Write') { const c = pick(params, ['CodeContent', 'content']); if (c !== undefined) input.content = c }
  return { name, raw, input, path }
}

/** Tool result text: the output (or error) as text. */
export function agyToolOutput(info: AgyToolInfo | undefined): { text: string; isError: boolean } {
  const s = (v: unknown): string => (v === undefined || v === null ? '' : typeof v === 'string' ? v : JSON.stringify(v))
  const err = s(info?.error)
  if (err !== '') return { text: err, isError: true }
  return { text: s(info?.output), isError: false }
}

/** One readable line per denied action (shape undocumented: strings, or objects naming a tool/command/rule). */
export function describeDenied(list: unknown[] | undefined): string[] {
  return (list ?? []).map((d) => {
    if (typeof d === 'string') return d
    const o = obj(d)
    if (!o) return JSON.stringify(d)
    const what = pick(o, ['command', 'CommandLine', 'tool_name', 'tool', 'name', 'action', 'description'])
    const rule = pick(o, ['allow_rule', 'rule', 'required_rule'])
    return [what, rule ? `(allow rule: ${rule})` : undefined].filter(Boolean).join(' ') || JSON.stringify(d)
  })
}

/** Per-turn usage from agy's session-cumulative counters. IDX-496: cache reads and thinking tokens are reported apart (thinking is still counted in `output`). */
export function usageDelta(now: AgyUsage | undefined, before: { input: number; output: number; cacheRead?: number; thinking?: number }): { input: number; output: number; cacheRead?: number; reasoning?: number } {
  const input = Math.max(0, (now?.input_tokens ?? 0) - before.input)
  const output = Math.max(0, (now?.output_tokens ?? 0) + (now?.thinking_tokens ?? 0) - before.output)
  const cacheRead = typeof now?.cache_read_tokens === 'number' ? Math.max(0, now.cache_read_tokens - (before.cacheRead ?? 0)) : undefined
  const reasoning = typeof now?.thinking_tokens === 'number' ? Math.max(0, now.thinking_tokens - (before.thinking ?? 0)) : undefined
  return { input, output, ...(cacheRead === undefined ? {} : { cacheRead }), ...(reasoning === undefined ? {} : { reasoning }) }
}

/** Model slugs from `agy models --output-format json` (shape undocumented: a list, or `{ models: [...] }`). */
export function parseAgyModels(stdout: string): Array<{ value: string; displayName: string; description: string }> {
  let j: unknown
  try { j = JSON.parse(stdout) } catch {
    // `agy models` prints `<id><TAB><name>` per line after a "Fetching…" line.
    const tabbed = stdout.split('\n').map((l) => l.split('\t')).filter((c) => c.length >= 2 && /^[A-Za-z0-9][\w.:/-]*$/.test(c[0]!.trim()))
    if (tabbed.length > 0) return tabbed.map((c) => ({ value: c[0]!.trim(), displayName: c.slice(1).join(' ').trim() || c[0]!.trim(), description: '' }))
    // Text fallback: one slug per line; a slug has a digit or dash (e.g. "gemini-3-pro"), never a trailing colon.
    return stdout.split('\n').map((l) => l.trim()).filter((l) => /^[A-Za-z0-9][\w.:/-]*[A-Za-z0-9]$/.test(l) && /[\d-]/.test(l))
      .map((v) => ({ value: v, displayName: v, description: '' }))
  }
  const list = Array.isArray(j) ? j : (obj(j)?.models as unknown[] | undefined) ?? []
  const out: Array<{ value: string; displayName: string; description: string }> = []
  for (const m of list) {
    if (typeof m === 'string') { out.push({ value: m, displayName: m, description: '' }); continue }
    const o = obj(m)
    if (!o) continue
    const value = pick(o, ['slug', 'id', 'model', 'name'])
    if (value === undefined) continue
    out.push({ value, displayName: pick(o, ['display_name', 'displayName', 'label', 'name']) ?? value, description: pick(o, ['description']) ?? '' })
  }
  return out
}

/** "1.3.3" from `agy --version`. */
export const parseAgyVersion = (stdout: string): string | undefined => /\d+\.\d+\.\d+[\w.-]*/.exec(stdout)?.[0]

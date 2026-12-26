import { existsSync, realpathSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path'
import { CODEX_CLI } from '@idx/protocol/config'
import type { DriverPermission, FileChange, PermissionAnswer } from '@idx/protocol/driver'
import { resolvedChangePath } from '@idx/protocol'
import { CodexProtocolError, isObject, nonEmpty, obj, optStr, readChanges, str, type ItemInfo } from './codex-guards.js'
import { APPROVAL_METHODS, type ApprovalMethod, type FileUpdateChange, type JsonObject } from './codex-types.js'

export const clip = (s: string, max: number = CODEX_CLI.cardMaxChars): string => (s.length > max ? `${s.slice(0, max)}\n… (${s.length - max} more characters)` : s)
const clipOutput = (s: string): string => (s.length > CODEX_CLI.stepOutputMaxChars ? `${s.slice(0, CODEX_CLI.stepOutputMaxChars)}\n… (output cut: ${s.length - CODEX_CLI.stepOutputMaxChars} more characters)` : s)

/** Lines added and removed by one change. A unified diff counts its +/- lines; an add or delete without hunk markers counts every line. Derived, not reported by Codex. */
export function lineCounts(c: FileUpdateChange): { add: number; del: number } {
  const lines = c.diff === '' ? [] : c.diff.replace(/\n$/, '').split('\n')
  const unified = lines.some((l) => l.startsWith('@@'))
  if (unified || c.kind.type === 'update') {
    let add = 0
    let del = 0
    for (const l of lines) {
      // `+++ b/file` and `--- a/file` are headers. An added line `++i` is `+++i` and must still count.
      if (l === '+++' || l === '---' || l.startsWith('+++ ') || l.startsWith('--- ')) continue
      if (l.startsWith('+')) add++
      else if (l.startsWith('-')) del++
    }
    return { add, del }
  }
  return c.kind.type === 'add' ? { add: lines.length, del: 0 } : { add: 0, del: lines.length }
}

export function fileChangesOf(changes: readonly FileUpdateChange[], cwd: string): FileChange[] {
  return changes.map((c) => ({ path: resolvedChangePath(cwd, c.path), ...lineCounts(c) }))
}

/** The path with every link of its existing part resolved (the part that does not exist yet is appended as written). Undefined when nothing can be resolved. */
function realOf(abs: string): string | undefined {
  try {
    let head = abs
    const tail: string[] = []
    while (!existsSync(head)) {
      const up = dirname(head)
      if (up === head) return undefined
      tail.unshift(basename(head))
      head = up
    }
    return join(realpathSync(head), ...tail)
  } catch { return undefined }
}

/**
 * True when `path` (absolute, or relative to `cwd`) is inside `cwd`, by its spelling AND with links resolved: a link inside the project that points outside is
 * outside. A folder or path that cannot be resolved is not inside.
 */
export function insideProject(cwd: string, path: string): boolean {
  if (cwd === '' || !isAbsolute(cwd) || path === '' || path.includes('\0')) return false
  const abs = normalize(isAbsolute(path) ? path : resolve(cwd, path))
  const spelled = relative(normalize(cwd), abs)
  if (spelled === '' || spelled.startsWith('..') || isAbsolute(spelled)) return false
  const realCwd = realOf(normalize(cwd))
  const realAbs = realOf(abs)
  if (realCwd === undefined || realAbs === undefined) return false
  const rel = relative(realCwd, realAbs)
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

/** Files an automatic "accept edits" must not answer: Git internals, Codex's own config and rules, secrets and shell start-up files. */
const SENSITIVE = [
  /(^|\/)\.git(\/|$)/, /(^|\/)\.codex(\/|$)/, /(^|\/)\.ssh(\/|$)/, /(^|\/)\.aws(\/|$)/, /(^|\/)\.env(\.|$)/, /(^|\/)\.(zsh|bash)(rc|_profile|_login)$/, /(^|\/)\.profile$/,
  /(^|\/)\.npmrc$/, /(^|\/)\.netrc$/, /(^|\/)id_(rsa|ed25519|ecdsa)(\.pub)?$/, /\.(pem|key)$/, /(^|\/)(agents|claude)\.md$/, /(^|\/)\.github\/workflows\//,
]
/** Case-insensitive: the Mac's folders are, so `.GIT` is `.git`. */
export const sensitivePath = (path: string): boolean => SENSITIVE.some((re) => re.test(path.split(sep).join('/').toLowerCase()))

/** An "accept edits" mode answers a file-change request itself only when EVERY path (and a rename's target) is known, inside the project and not sensitive. */
export function editsInsideProject(cwd: string, changes: readonly FileUpdateChange[] | undefined): boolean {
  if (changes === undefined || changes.length === 0) return false
  return changes.every((c) => {
    const paths = [c.path, ...(c.kind.move_path ? [c.kind.move_path] : [])]
    return paths.every((p) => insideProject(cwd, p) && !sensitivePath(p))
  })
}

export interface StepView { name: string; input: Record<string, unknown> }

export function helperName(prompt: string | undefined): string {
  const line = prompt?.split('\n').map((l) => l.trim()).find((l) => l !== '') ?? CODEX_CLI.helperName
  return line.length > CODEX_CLI.helperNameMaxChars ? `${line.slice(0, CODEX_CLI.helperNameMaxChars - 1)}\u2026` : line
}

export type HelperEnd = 'completed' | 'failed' | 'stopped'
/** CollabAgentStatus.ts: how a helper ended; `pendingInit`, `running` and anything unknown are not an end. */
const HELPER_ENDS: Readonly<Record<string, HelperEnd>> = { completed: 'completed', errored: 'failed', notFound: 'failed', shutdown: 'stopped', interrupted: 'stopped' }

/** What a finished item says about helpers: the agents it spawned, and the ones it reports as ended (by agent thread id). */
export function helperChanges(item: ItemInfo): { spawned: string[]; ended: Array<[string, HelperEnd]> } {
  const r = item.raw
  const out: { spawned: string[]; ended: Array<[string, HelperEnd]> } = { spawned: [], ended: [] }
  if (item.type === 'subAgentActivity') {
    const id = optStr(r.agentThreadId)
    if (id !== undefined && (r.kind === 'completed' || r.kind === 'interrupted')) out.ended.push([id, r.kind === 'completed' ? 'completed' : 'stopped'])
  }
  if (item.type !== 'collabAgentToolCall') return out
  const receivers = Array.isArray(r.receiverThreadIds) ? r.receiverThreadIds.filter((x): x is string => typeof x === 'string') : []
  if (r.tool === 'spawnAgent' && r.status === 'completed') out.spawned = receivers
  for (const [id, state] of Object.entries(isObject(r.agentsStates) ? r.agentsStates : {})) {
    const end = isObject(state) ? HELPER_ENDS[optStr(state.status) ?? ''] : undefined
    if (end) out.ended.push([id, end])
  }
  // A close with no state reported still ends it (after the states above: what Codex says wins).
  if (r.tool === 'closeAgent' && r.status === 'completed') for (const id of receivers) out.ended.push([id, 'completed'])
  return out
}

/** The `tool_use` row of an item: a command, a file change, an MCP call, a search; any other known item type shows as a plain step (never hidden). */
export function stepOf(item: ItemInfo, cwd: string): StepView | undefined {
  const r = item.raw
  switch (item.type) {
    case 'commandExecution': return { name: 'Bash', input: { command: str(r.command, 'commandExecution.command'), ...(typeof r.cwd === 'string' ? { cwd: r.cwd } : {}) } }
    case 'fileChange': {
      const changes = readChanges(r.changes, 'fileChange.changes')
      const first = changes[0]
      const name = changes.length === 1 && first?.kind.type === 'add' ? 'Write' : 'Edit'
      return { name, input: { ...(first ? { file_path: resolvedChangePath(cwd, first.path) } : {}), changes: changes.map((c) => ({ path: resolvedChangePath(cwd, c.path), kind: c.kind.type, diff: clip(c.diff) })) } }
    }
    case 'mcpToolCall': return { name: `mcp__${str(r.server, 'mcpToolCall.server')}__${str(r.tool, 'mcpToolCall.tool')}`, input: isObject(r.arguments) ? r.arguments : { arguments: r.arguments ?? null } }
    case 'webSearch': return { name: 'WebSearch', input: { query: optStr(r.query) ?? '', ...(isObject(r.action) ? { action: r.action } : {}) } }
    case 'dynamicToolCall': return { name: optStr(r.tool) ?? 'Tool', input: isObject(r.arguments) ? r.arguments : { arguments: r.arguments ?? null } }
    case 'collabAgentToolCall': {
      const tool = optStr(r.tool) ?? ''
      const prompt = optStr(r.prompt)
      const input = prompt !== undefined ? { prompt } : {}
      // Only a spawn starts a helper. Waiting for one or closing it must not count as another.
      if (tool === 'spawnAgent') return { name: 'Task', input: { description: helperName(prompt), ...input } }
      return { name: CODEX_CLI.helperSteps[tool] ?? CODEX_CLI.helperStep, input }
    }
    case 'subAgentActivity': return { name: CODEX_CLI.helperActivity[optStr(r.kind) ?? ''] ?? CODEX_CLI.helperStep, input: {} }
    case 'imageView': return { name: 'Read', input: { file_path: optStr(r.path) ?? '' } }
    case 'imageGeneration': case 'sleep': case 'hookPrompt': case 'functionCallOutput': case 'enteredReviewMode': case 'exitedReviewMode':
      return { name: item.type, input: {} }
    default: return undefined // userMessage, agentMessage, reasoning, plan, contextCompaction: not tool rows
  }
}

/** The result of a finished item, or undefined when it has none to show. `declined` is an error row saying so. */
export function resultOf(item: ItemInfo): { output: string; isError: boolean } | undefined {
  const r = item.raw
  const status = optStr(r.status)
  if (item.type === 'commandExecution') {
    const out = typeof r.aggregatedOutput === 'string' ? r.aggregatedOutput : ''
    const code = typeof r.exitCode === 'number' ? r.exitCode : undefined
    if (status === 'declined') return { output: 'Declined', isError: true }
    const failed = status === 'failed' || (code !== undefined && code !== 0)
    const tail = code === undefined ? '' : `${out === '' ? '' : '\n'}(exit ${code})`
    return { output: clipOutput(out + tail) || (failed ? 'Failed' : 'Done'), isError: failed }
  }
  if (item.type === 'fileChange') {
    if (status === 'declined') return { output: 'Declined', isError: true }
    const changes = readChanges(r.changes, 'fileChange.changes')
    return { output: changes.map((c) => { const n = lineCounts(c); return `${c.path}: +${n.add} -${n.del}` }).join('\n') || (status === 'failed' ? 'Failed' : 'Done'), isError: status === 'failed' }
  }
  if (item.type === 'mcpToolCall') {
    if (isObject(r.error)) return { output: optStr(r.error.message) ?? 'Failed', isError: true }
    const content = isObject(r.result) && Array.isArray(r.result.content) ? r.result.content : []
    const text = content.flatMap((c) => (isObject(c) && typeof c.text === 'string' ? [c.text] : [])).join('\n')
    return { output: clipOutput(text) || (status === 'failed' ? 'Failed' : 'Done'), isError: status === 'failed' }
  }
  if (item.type === 'dynamicToolCall') return { output: status === 'failed' ? 'Failed' : 'Done', isError: status === 'failed' }
  if (item.type === 'collabAgentToolCall' && (status === 'failed' || status === 'interrupted')) return { output: status === 'failed' ? 'Failed' : 'Stopped', isError: true }
  if (item.type === 'webSearch' || item.type === 'imageView') return { output: 'Done', isError: false }
  return stepOf(item, '/') === undefined ? undefined : { output: 'Done', isError: false }
}

export interface ApprovalRequest {
  method: ApprovalMethod
  threadId: string | undefined
  turnId: string | undefined
  itemId: string | undefined
  /** `approvalId` when the server gave one (a sub-command callback), else the item id: what the card is keyed on. */
  key: string
  params: JsonObject
}

export function isApprovalMethod(m: string): m is ApprovalMethod {
  return m === APPROVAL_METHODS.command || m === APPROVAL_METHODS.fileChange || m === APPROVAL_METHODS.permissions
}

/** Checks the request carries what a card needs. A request without an item id cannot be told apart from another: malformed. */
export function readApproval(method: ApprovalMethod, params: unknown): ApprovalRequest {
  const p = obj(params, method)
  const itemId = nonEmpty(p.itemId, `${method}.itemId`)
  const approvalId = optStr(p.approvalId)
  if (method === APPROVAL_METHODS.command) {
    const kind = optStr(p.kind) ?? 'command'
    if (kind !== 'command') throw new CodexProtocolError(`${method}: unsupported kind "${kind}"`) // humanCommand / writeStdin need capabilities IDX never declares
    if (p.command !== undefined && p.command !== null) str(p.command, `${method}.command`)
  }
  if (method === APPROVAL_METHODS.permissions) obj(p.permissions, `${method}.permissions`)
  return { method, threadId: optStr(p.threadId), turnId: optStr(p.turnId), itemId, key: approvalId ?? itemId, params: p }
}

export interface CardView { tool: string; input: Record<string, unknown>; title: string; description: string | undefined; blockedPath: string | undefined; defaultToNo: boolean }

/** What the person sees: a command is `Bash` with the command; a patch is `Edit`/`Write` with its files; a permission request names what it wants. */
export function cardOf(req: ApprovalRequest, cwd: string, tracked: JsonObject | undefined): CardView {
  const p = req.params
  const reason = optStr(p.reason)
  if (req.method === APPROVAL_METHODS.command) {
    const command = typeof p.command === 'string' ? p.command : undefined
    return {
      tool: 'Bash', input: command !== undefined ? { command: clip(command), ...(typeof p.cwd === 'string' ? { cwd: p.cwd } : {}) } : { commandPending: true },
      title: command ?? 'Codex wants to run a command', description: reason, blockedPath: undefined, defaultToNo: false,
    }
  }
  if (req.method === APPROVAL_METHODS.fileChange) {
    const changes = tracked !== undefined ? readChanges(tracked.changes, 'fileChange.changes') : []
    const first = changes[0]
    const name = changes.length === 1 && first?.kind.type === 'add' ? 'Write' : 'Edit'
    const files = changes.map((c) => ({ path: resolvedChangePath(cwd, c.path), kind: c.kind.type, ...(c.kind.move_path ? { move_path: resolvedChangePath(cwd, c.kind.move_path) } : {}), diff: clip(c.diff) }))
    return {
      tool: name, input: { ...(first ? { file_path: resolvedChangePath(cwd, first.path) } : {}), changes: files, ...(typeof p.grantRoot === 'string' ? { grantRoot: p.grantRoot } : {}) },
      title: files.length === 0 ? 'Codex wants to change files' : files.length === 1 ? `${name} ${files[0]!.path}` : `Change ${files.length} files`, description: reason,
      blockedPath: first ? resolvedChangePath(cwd, first.path) : undefined, defaultToNo: files.length === 0,
    }
  }
  const perms = isObject(p.permissions) ? p.permissions : {}
  return { tool: 'Permissions', input: { permissions: perms }, title: 'Codex asks for more access', description: reason ?? describePermissions(perms), blockedPath: undefined, defaultToNo: true }
}

export function describePermissions(perms: JsonObject): string {
  const out: string[] = []
  if (perms.network !== null && perms.network !== undefined) out.push(`network: ${JSON.stringify(perms.network)}`)
  if (perms.fileSystem !== null && perms.fileSystem !== undefined) out.push(`files: ${JSON.stringify(perms.fileSystem)}`)
  return out.join('; ') || 'nothing specific'
}
export const wantsFileAccess = (p: JsonObject): boolean => isObject(p.permissions) && p.permissions.fileSystem !== null && p.permissions.fileSystem !== undefined

/**
 * IDX decision -> the JSON-RPC result. Only `accept`, `decline` and `cancel` are ever sent (CODEX_CLI.decisions):
 * never an execpolicy amendment (it writes a lasting rule into Codex's own policy) and never a network amendment.
 * "Always" is kept by the host and sent as a plain `accept`: Codex's `acceptForSession` would stop its next request from reaching IDX.
 * A permission grant is turn-scoped, never `session`.
 */
export function answerOf(method: ApprovalMethod, answer: PermissionAnswer, params: JsonObject): JsonObject {
  const d = CODEX_CLI.decisions
  if (method === APPROVAL_METHODS.permissions) {
    if (answer.decision === 'allow' || answer.decision === 'always') {
      const asked = isObject(params.permissions) ? params.permissions : {}
      const granted: JsonObject = {}
      if (asked.network !== null && asked.network !== undefined) granted.network = asked.network
      return { permissions: granted, scope: 'turn' }
    }
    return { permissions: {}, scope: 'turn' }
  }
  if (answer.decision === 'deny' || answer.decision === 'elicitation') return { decision: d.deny }
  return { decision: d.allow }
}

/** The result for a request IDX cancels (turn stopped, chat stopped, bad message). */
export function cancelOf(method: ApprovalMethod): JsonObject {
  return method === APPROVAL_METHODS.permissions ? { permissions: {}, scope: 'turn' } : { decision: CODEX_CLI.decisions.cancel }
}


import { CURSOR_CLI, type PermissionModeId } from '@idx/protocol/config'
import type { FileChange, ModelOption, PermissionAnswer } from '@idx/protocol/driver'
import type { AcpModelInfo, AcpPermissionOption, AcpPermissionOutcome, AcpSessionMode, AcpToolCall, AcpToolCallContent } from '@idx/acp'

const INCLUDED = CURSOR_CLI.includedModelPatterns.map((p) => new RegExp(p, 'i'))
/** The session `modes` ids Cursor documents (cursor.com/docs/cli/acp): real modes, not models. */
const REAL_MODE_IDS = new Set(['agent', 'plan', 'ask'])

/** A model is "included" (draws on the Cursor Models pool, not a per-token balance) when its id or name matches. */
export function isIncludedModel(m: { id: string; name?: string | undefined }): boolean {
  if (isRouterModel(m.id)) return false
  return INCLUDED.some((r) => r.test(m.id) || (m.name !== undefined && r.test(m.name)))
}

/** The preferred included model of a list (pattern order: Composer, then Grok; within a pattern, the list's own order). */
export function pickIncludedModel(models: ReadonlyArray<{ id: string; name?: string | undefined }>): string | undefined {
  for (const r of INCLUDED) {
    const hits = models.filter((m) => !isRouterModel(m.id) && (r.test(m.id) || (m.name !== undefined && r.test(m.name))))
    const plain = hits.find((m) => !m.id.endsWith(CURSOR_CLI.fastSuffix))
    const hit = plain ?? hits[0]
    if (hit) return hit.id
  }
  return undefined
}

/** Cursor's own "you choose" row (`default`, shown as `auto`): not a model IDX will run on. */
export const isRouterModel = (id: string): boolean => CURSOR_CLI.routerModelIds.includes(id.toLowerCase())

export interface CursorModel { id: string; name: string; description: string }
export interface CursorSetup {
  models: CursorModel[]
  currentModel: string | undefined
  /** How a model is applied: `session/set_model` (ACP `models`) or `session/set_mode` (2026.01.23 puts models in `modes`). */
  modelMethod: 'session/set_model' | 'session/set_mode' | undefined
  /** Real session modes (agent / plan / ask) when Cursor reports them as such. */
  modes: string[]
}

interface RawSetup {
  modes?: { availableModes?: AcpSessionMode[]; currentModeId?: string } | null
  models?: { availableModels?: Array<{ modelId: string; name: string; description?: string | null }>; currentModelId?: string } | null
}

/**
 * Cursor's `session/new` answer, two shapes. Newer docs: `modes` = agent/plan/ask (and maybe `models`). cursor-agent 2026.01.23
 * (bundle read, live handshake only up to `initialize`): `modes.availableModes` IS the model list (`modeId` = model id) and
 * `session/set_mode` sets the model. A modes list whose ids are not all agent/plan/ask is read as models.
 */
export function classifySetup(raw: RawSetup): CursorSetup {
  const out: CursorSetup = { models: [], currentModel: undefined, modelMethod: undefined, modes: [] }
  const m = raw.models
  if (m?.availableModels && m.availableModels.length > 0) {
    out.models = m.availableModels.map((x) => ({ id: x.modelId, name: x.name, description: x.description ?? '' }))
    out.currentModel = m.currentModelId
    out.modelMethod = 'session/set_model'
  }
  const list = raw.modes?.availableModes ?? []
  if (list.length > 0) {
    const realModes = list.every((x) => REAL_MODE_IDS.has(x.id.toLowerCase()))
    if (realModes) out.modes = list.map((x) => x.id)
    else if (out.models.length === 0) {
      out.models = list.map((x) => ({ id: x.id, name: x.name, description: x.description ?? '' }))
      out.currentModel = raw.modes?.currentModeId
      out.modelMethod = 'session/set_mode'
    }
  }
  return out
}

export const toModelOptions = (models: readonly CursorModel[]): ModelOption[] => models.filter((m) => !isRouterModel(m.id)).map((m) => ({
  value: m.id,
  displayName: m.name,
  description: `${m.description ? `${m.description} · ` : ''}${isIncludedModel(m) ? CURSOR_CLI.copy.includedBadge : CURSOR_CLI.copy.meteredBadge}`.trim(),
  supportsAutoMode: false,
}))

const diffOf = (c: AcpToolCallContent[] | undefined) => c?.find((x): x is Extract<AcpToolCallContent, { type: 'diff' }> => x.type === 'diff')

/**
 * `{ name, input }` for a tool_use part. Cursor sends a title ("`ls`", "Edit `a.ts`", "Write a.ts") and a kind
 * (read/edit/execute/…), no tool id of its own, so the kind picks the Claude-style name the chat renders.
 */
export function presentTool(t: AcpToolCall): { name: string; input: Record<string, unknown> } {
  const diff = diffOf(t.content)
  const path = diff?.path ?? t.locations?.[0]?.path
  const title = t.title ?? 'Tool'
  const input: Record<string, unknown> = { title }
  let name: string
  switch (t.kind) {
    case 'execute': name = 'Bash'; input.command = title.replace(/^`|`$/g, ''); break
    case 'read': name = 'Read'; break
    case 'edit': name = diff && diff.oldText == null ? 'Write' : 'Edit'; break
    case 'delete': case 'move': name = 'Edit'; break
    case 'search': name = 'Grep'; input.pattern = title; break
    case 'fetch': name = 'WebFetch'; input.url = title; break
    case 'think': name = 'Think'; break
    default: name = title.split(/\s+/)[0] ?? 'Tool'
  }
  if (path !== undefined) input.file_path = path
  if (name === 'Write' && diff) input.content = diff.newText
  if (name === 'Edit' && diff) { input.old_string = diff.oldText ?? ''; input.new_string = diff.newText }
  if (t.kind !== undefined) input.kind = t.kind
  if (t.rawInput !== undefined) input.raw = t.rawInput
  return { name, input }
}

export function toolOutput(content: AcpToolCallContent[] | undefined): string {
  const out: string[] = []
  for (const c of content ?? []) {
    if (c.type === 'content' && typeof c.content.text === 'string') out.push(c.content.text)
    if (c.type === 'diff') { const n = lineDelta(c.oldText ?? '', c.newText); out.push(`${c.path}: +${n.add} −${n.del}`) }
  }
  return out.join('\n')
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

export function fileChanges(t: AcpToolCall, cwd: string): FileChange[] {
  const out: FileChange[] = []
  for (const c of t.content ?? []) {
    if (c.type !== 'diff') continue
    out.push({ path: c.path.startsWith('/') ? c.path : `${cwd}/${c.path}`, ...lineDelta(c.oldText ?? '', c.newText) })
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

/**
 * IDX decision -> the ACP outcome. "Always" is held by IDX for the chat and answered "once" here: Cursor's own
 * `allow-always` writes into the user's Cursor permissions file, which IDX must never change.
 */
export function permissionOutcome(options: AcpPermissionOption[], answer: PermissionAnswer): AcpPermissionOutcome {
  const pick = (...kinds: AcpPermissionOption['kind'][]): AcpPermissionOption | undefined => {
    for (const k of kinds) { const o = options.find((x) => x.kind === k); if (o) return o }
    return undefined
  }
  const chosen = answer.decision === 'deny' ? pick('reject_once', 'reject_always') : pick('allow_once')
  return chosen ? { outcome: 'selected', optionId: chosen.optionId } : { outcome: 'cancelled' }
}

export const isEditKind = (k: string | undefined): boolean => k === 'edit' || k === 'delete' || k === 'move'

/** Whether IDX answers a permission request itself under `mode`: the CLI has no mode switch, so IDX is the gate. */
export function autoApproves(mode: PermissionModeId, kind: string | undefined): boolean {
  const a = CURSOR_CLI.modes[mode].approve
  return a === 'all' || (a === 'edits' && isEditKind(kind))
}

/** Launch args for the mode (root flags go before `acp`) and the chat to resume. */
export function launchArgs(mode: PermissionModeId, resumeId: string | undefined): string[] {
  return [...(CURSOR_CLI.modes[mode].args ?? []), ...(resumeId !== undefined ? ['--resume', resumeId] : []), ...CURSOR_CLI.acpArgs]
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isChatId = (v: string): boolean => UUID.test(v)

export type CursorErrorCode = 'not_signed_in' | 'plan_blocked' | 'network' | 'rate_limit'

export function classifyCursorError(message: string): CursorErrorCode | undefined {
  if (/authentication required|please (log|sign) ?in|not logged in|login required|unauthenticated|invalid api key/i.test(message)) return 'not_signed_in'
  if (/upgrade your plan|payment method|usage limit|out of (usage|credits)/i.test(message)) return 'plan_blocked'
  if (/rate.?limit|\b429\b|too many requests/i.test(message)) return 'rate_limit'
  if (/enotfound|econnrefused|econnreset|etimedout|eai_again|fetch failed|network|socket hang up|getaddrinfo/i.test(message)) return 'network'
  return undefined
}

export function cursorFailureText(message: string, bin: string): { text: string; cause: CursorErrorCode | undefined } {
  const cause = classifyCursorError(message)
  const tail = message.trim().slice(0, 300)
  switch (cause) {
    case 'not_signed_in': return { text: CURSOR_CLI.signInHint(bin), cause }
    case 'plan_blocked': return { text: `Cursor stopped this turn because of your plan or balance. (${tail})`, cause }
    case 'rate_limit': return { text: `Cursor is rate-limiting this account. Wait a minute and send again. (${tail})`, cause }
    case 'network': return { text: `Couldn't reach Cursor. Check your connection and send again. (${tail})`, cause }
    default: return { text: message, cause: undefined }
  }
}

/** The blocked-account reply Cursor sends as plain text at the end of a turn, if any. */
export function blockedReply(turnText: string): string | undefined {
  const t = turnText.trim()
  return CURSOR_CLI.blockedReplies.find((r) => t.endsWith(r))
}

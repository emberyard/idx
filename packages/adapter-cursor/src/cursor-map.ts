import { CURSOR_CLI, PERMISSION_MODE_IDS, type PermissionModeId } from '@idx/protocol/config'
import { stripAnsi } from './cursor-cli.js'
import type { ModelOption, PermissionAnswer } from '@idx/protocol/driver'
import {
  autoApproves as harnessAutoApproves, permissionOutcome as harnessOutcome,
  type AcpHarnessConfig, type AcpPermissionOption, type AcpPermissionOutcome, type AcpSessionMode, type AcpToolCall, type AcpToolCallContent,
} from '@idx/acp'

const INCLUDED = CURSOR_CLI.includedModelPatterns.map((p) => new RegExp(p, 'i'))
/** The session `modes` ids Cursor documents (cursor.com/docs/cli/acp): real modes, not models. */
const REAL_MODE_IDS = new Set(['agent', 'plan', 'ask'])

/** The options Cursor 2026.10.22 puts in a model id: `grok-4.7[context=256k,reasoning_effort=high,fast=true]` (verified by capture). */
export interface CursorModelOptions { context?: string; effort?: string; fast?: boolean; thinking?: boolean }
export interface ParsedModelId { /** The model name without its `[..]` option suffix ("grok-4.7"). */ base: string; options: CursorModelOptions }

/**
 * Splits a Cursor model id into its name and options. Ids from 2026.01.23 and `cursor-agent models` have no suffix
 * (`composer-2.5`, `cursor-grok-4.5-high-fast`): base = the id, options = {}. The full id is what Cursor takes back, so callers
 * keep it for the switch call and use this only to classify and to show.
 */
export function parseModelId(id: string): ParsedModelId {
  const m = /^(.*?)\[(.*)\]\s*$/.exec(id)
  if (!m) return { base: id, options: {} }
  const options: CursorModelOptions = {}
  for (const part of (m[2] ?? '').split(',')) {
    const i = part.indexOf('=')
    if (i < 0) continue
    const key = part.slice(0, i).trim()
    const value = part.slice(i + 1).trim()
    if (key === 'context') options.context = value
    else if (key === 'effort' || key === 'reasoning_effort' || key === 'reasoning') options.effort = value
    else if (key === 'fast') options.fast = value === 'true'
    else if (key === 'thinking') options.thinking = value === 'true'
  }
  return { base: (m[1] ?? id).trim(), options }
}

/** A short line for the picker: "256k context · high effort · fast · thinking" (empty when the id has no options). */
export function describeModelOptions(o: CursorModelOptions): string {
  return [o.context !== undefined && o.context !== '' ? `${o.context} context` : '', o.effort ? `${o.effort} effort` : '', o.fast === true ? 'fast' : '', o.thinking === true ? 'thinking' : ''].filter(Boolean).join(' · ')
}

/** Fast variants draw more of the pool: the `-fast` id suffix (older builds) or `fast=true` (2026.10.22). */
export const isFastModel = (id: string): boolean => {
  const p = parseModelId(id)
  return p.base.endsWith(CURSOR_CLI.fastSuffix) || p.options.fast === true
}

/**
 * A model is "included" (draws on the Cursor Models pool, not a per-token balance) when its NAME matches: composer-* or grok-*.
 * The name is the id without its `[..]` options, so `composer-2.5[fast=true]` counts and the options never decide.
 */
export function isIncludedModel(m: { id: string; name?: string | undefined }): boolean {
  if (isRouterModel(m.id)) return false
  const base = parseModelId(m.id).base
  return INCLUDED.some((r) => r.test(base) || (m.name !== undefined && r.test(m.name)))
}

/** The preferred included model of a list (pattern order: Composer, then Grok; within a pattern, the list's own order). */
export function pickIncludedModel(models: ReadonlyArray<{ id: string; name?: string | undefined }>): string | undefined {
  for (const r of INCLUDED) {
    const hits = models.filter((m) => !isRouterModel(m.id) && (r.test(parseModelId(m.id).base) || (m.name !== undefined && r.test(m.name))))
    const plain = hits.find((m) => !isFastModel(m.id))
    const hit = plain ?? hits[0]
    if (hit) return hit.id
  }
  return undefined
}

/** Cursor's own "you choose" row (`default`, shown as `auto`; `default[]` on 2026.10.22): not a model IDX will run on. */
export const isRouterModel = (id: string): boolean => CURSOR_CLI.routerModelIds.includes(parseModelId(id).base.toLowerCase())

/** `cursor-agent models` text ("id - Name" per line, 2026.10.22) -> models. Header, blank lines and ANSI are dropped; "(current)" / "(default)" are not part of the name. */
export function parseCursorModelsList(stdout: string): Array<{ id: string; name: string }> {
  const out: Array<{ id: string; name: string }> = []
  // eslint-disable-next-line no-misleading-character-class
  const text = stripAnsi(stdout).replace(/[\u200B-\u200D\uFEFF]/g, '')
  for (const raw of text.split('\n')) {
    const m = /^\s*(\S+) - (.+?)\s*$/.exec(raw)
    if (!m) continue
    const name = (m[2] ?? '').replace(/\s*\((?:current|default)\)\s*$/i, '').trim()
    out.push({ id: m[1]!, name })
  }
  return out
}

/** One line for a failure that would otherwise be a dead end: every listed model, billed ones marked (cap `max`). */
export function listModelsInline(models: ReadonlyArray<{ id: string; name?: string | undefined }>, max = 14): string {
  const rows = models.filter((m) => !isRouterModel(m.id))
  const shown = rows.slice(0, max).map((m) => `${parseModelId(m.id).base}${isIncludedModel(m) ? '' : ` (${CURSOR_CLI.copy.billedMark})`}`)
  return `${shown.join(', ')}${rows.length > max ? `, +${rows.length - max} more` : ''}`
}

export interface CursorModel { id: string; name: string; description: string }
export type ModelMethod = 'session/set_config_option' | 'session/set_model' | 'session/set_mode'
export interface CursorSetup {
  models: CursorModel[]
  currentModel: string | undefined
  /**
   * How a model is applied, in the order to try. 2026.10.22 reports `models` AND a `configOptions` entry with category `model`:
   * `session/set_config_option` first (the ACP way; Grok Build's capture proves the call, Cursor's own is NOT proven), then
   * `session/set_model`. 2026.01.23 puts the models in `modes` and `session/set_mode` sets one (proven live).
   */
  modelMethods: ModelMethod[]
  /** The first of `modelMethods` (undefined = Cursor reported no model list, so IDX cannot switch). */
  modelMethod: ModelMethod | undefined
  /** The `configOptions` id of the model select (2026.10.22: "model"). */
  modelConfigId: string | undefined
  /** Real session modes (agent / plan / ask) when Cursor reports them as such. */
  modes: string[]
  currentMode: string | undefined
}

interface RawSetup {
  modes?: { availableModes?: AcpSessionMode[]; currentModeId?: string } | null
  models?: { availableModels?: Array<{ modelId: string; name: string; description?: string | null }>; currentModelId?: string } | null
  configOptions?: Array<{ id: string; category?: string; currentValue?: string; options?: Array<{ value: string; name?: string; description?: string }> }> | null
}

/**
 * Cursor's `session/new` answer, two shapes. cursor-agent 2026.10.22 (real capture): `modes` = agent / plan / ask, a separate
 * `models` block whose ids carry options (`composer-2.5[fast=true]`), and `configOptions` (mode + model selects). cursor-agent
 * 2026.01.23 (live): `modes.availableModes` IS the model list (`modeId` = model id) and `session/set_mode` sets the model. A modes
 * list whose ids are not all agent/plan/ask is read as models.
 */
export function classifySetup(raw: RawSetup): CursorSetup {
  const out: CursorSetup = { models: [], currentModel: undefined, modelMethods: [], modelMethod: undefined, modelConfigId: undefined, modes: [], currentMode: undefined }
  const m = raw.models
  const modelOption = (raw.configOptions ?? []).find((o) => o.category === 'model')
  if (m?.availableModels && m.availableModels.length > 0) {
    out.models = m.availableModels.map((x) => ({ id: x.modelId, name: x.name, description: x.description ?? '' }))
    out.currentModel = m.currentModelId
    if (modelOption && modelOption.options?.some((o) => o.value === m.currentModelId || out.models.some((x) => x.id === o.value))) {
      out.modelConfigId = modelOption.id
      out.modelMethods = ['session/set_config_option', 'session/set_model']
    } else out.modelMethods = ['session/set_model']
  } else if (modelOption && (modelOption.options?.length ?? 0) > 0) {
    out.models = modelOption.options!.map((o) => ({ id: o.value, name: o.name ?? o.value, description: o.description ?? '' }))
    out.currentModel = modelOption.currentValue
    out.modelConfigId = modelOption.id
    out.modelMethods = ['session/set_config_option']
  }
  const list = raw.modes?.availableModes ?? []
  if (list.length > 0) {
    const realModes = list.every((x) => REAL_MODE_IDS.has(x.id.toLowerCase()))
    if (realModes) { out.modes = list.map((x) => x.id); out.currentMode = raw.modes?.currentModeId }
    else if (out.models.length === 0) {
      out.models = list.map((x) => ({ id: x.id, name: x.name, description: x.description ?? '' }))
      out.currentModel = raw.modes?.currentModeId
      out.modelMethods = ['session/set_mode']
    }
  }
  out.modelMethod = out.modelMethods[0]
  return out
}

export const toModelOptions = (models: readonly CursorModel[]): ModelOption[] => models.filter((m) => !isRouterModel(m.id)).map((m) => ({
  value: m.id,
  displayName: m.name,
  description: [m.description, describeModelOptions(parseModelId(m.id).options), isIncludedModel(m) ? CURSOR_CLI.copy.includedBadge : CURSOR_CLI.copy.meteredBadge].filter(Boolean).join(' · '),
  supportsAutoMode: false,
}))

const diffOf = (c: AcpToolCallContent[] | undefined) => c?.find((x): x is Extract<AcpToolCallContent, { type: 'diff' }> => x.type === 'diff')

/** A shell step's command: the string the CLI ran, a argv list joined, or the title with wrapping backticks removed. */
function bashCommand(command: unknown, title: string): string {
  if (typeof command === 'string' && command !== '') return command
  if (Array.isArray(command) && command.length > 0 && command.every((part) => typeof part === 'string')) {
    return command.map((part) => (part === '' || /[\s"'\\]/.test(part) ? `'${part.replaceAll("'", "'\\''")}'` : part)).join(' ')
  }
  return title.replace(/^`|`$/g, '')
}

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
    case 'execute': {
      name = 'Bash'
      const raw = t.rawInput !== null && typeof t.rawInput === 'object' ? t.rawInput as Record<string, unknown> : undefined
      input.command = bashCommand(raw?.command, title)
      break
    }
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
  if (t.kind === 'move' && t.locations) input.paths = t.locations.map((l) => l.path) // source first: a move out of the chat folder reads as a delete
  if (t.rawInput !== undefined) input.raw = t.rawInput
  return { name, input }
}

export { aggregateChanges, fileChanges, isEditKind, lineDelta, resolvedChangePath, toolOutput } from '@idx/acp'

/**
 * The CLI has no mode switch IDX relies on, so IDX answers for the mode itself (`idxAnswers`). Plan is Cursor's own mode and
 * Smart Auto a launch flag (IDX-711), so a running chat hears when a change waits for a new start or a new chat.
 */
export const CURSOR_MODES: AcpHarnessConfig['modes'] = {
  via: 'none',
  native: {},
  idxAnswers: Object.fromEntries(PERMISSION_MODE_IDS.map((m) => [m, CURSOR_CLI.modes[m].approve])) as AcpHarnessConfig['modes']['idxAnswers'],
  unavailable: Object.fromEntries(PERMISSION_MODE_IDS.flatMap((m) => { const d = CURSOR_CLI.modes[m].detail; return d === undefined ? [] : [[m, d]] })),
  live: async ({ mode, before, offered, current, say, setMode }) => {
    if ((mode === 'auto') !== (before === 'auto')) say(CURSOR_CLI.copy.autoNeedsRestart)
    if ((mode === 'plan') === (before === 'plan')) return
    // IDX-515: 2026.10.22 reports real modes (agent / plan / ask), so Plan switches live. 2026.01.23 has none: a new chat is needed.
    const target = mode === 'plan' ? 'plan' : 'agent'
    if (!offered.includes(target)) { say(CURSOR_CLI.copy.modeNeedsNewChat); return }
    try {
      await setMode(target)
    } catch (e) {
      say(`${CURSOR_CLI.copy.modeKept(current ?? before)} ${e instanceof Error ? e.message : String(e)}`)
    }
  },
}

/** IDX decision -> the ACP outcome. "Always" is held by IDX for the chat and answered "once" (Cursor's own would write its permissions file). */
export const permissionOutcome = (options: AcpPermissionOption[], answer: PermissionAnswer): AcpPermissionOutcome => harnessOutcome({} as AcpHarnessConfig, options, answer)

/** Whether IDX answers a permission request itself under `mode` (IDX-1417: an edit only inside the chat folder and not sensitive). */
export const autoApproves = (mode: PermissionModeId, kind: string | undefined, cwd: string, paths: readonly string[]): boolean => harnessAutoApproves({ modes: CURSOR_MODES } as AcpHarnessConfig, mode, kind, cwd, paths)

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

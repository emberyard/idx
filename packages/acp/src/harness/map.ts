import { pickPermissionOption, resolvedChangePath } from '@idx/protocol'
import { editsAutoAllowed } from '@idx/protocol/safe-path'
import type { EffortId, FileChange, IdxPermissionMode, ModelOption, PermissionAnswer } from '@idx/protocol/driver'
import type { AcpPermissionOption, AcpPermissionOutcome, AcpToolCall, AcpToolCallContent } from '../types.js'
import type { AcpHarnessConfig, HarnessModelMethod } from './config.js'

/** What `session/new` told us, normalised: the model list, the mode list, and which calls change them. */
export interface HarnessSetup {
  models: Array<{ id: string; name: string; description: string }>
  currentModel: string | undefined
  modelMethods: HarnessModelMethod[]
  /** The `configOptions` id of the model select. */
  modelConfigId: string | undefined
  /** The CLI's own mode ids and the current one. */
  modes: string[]
  currentMode: string | undefined
  /** The `configOptions` id of the mode select. */
  modeConfigId: string | undefined
  /**
   * IDX-1270: the thinking levels the CLI's own effort select offers (`cfg.effort.configId`), in IDX's words. Absent = the CLI sent no
   * such select, and `cfg.effort.levels` stands. agy 1.5.12 offers XHigh on some sign-ins and not others, so a fixed list goes stale.
   */
  effortLevels?: EffortId[] | undefined
}

interface RawChoice { value?: string; name?: string; description?: string; options?: RawChoice[] }
interface RawOption { id: string; category?: string; currentValue?: string; options?: RawChoice[] }

/** A select's choices, with grouped ones (`{ group, name, options: [...] }`, dsh 0.2.2-rc.1) flattened to the choices inside. */
const flatChoices = (o: RawChoice[] | undefined): Array<{ value: string; name?: string; description?: string }> =>
  (o ?? []).flatMap((c) => (c.options ? flatChoices(c.options) : c.value === undefined ? [] : [{ value: c.value, ...(c.name !== undefined ? { name: c.name } : {}), ...(c.description !== undefined ? { description: c.description } : {}) }]))
export interface RawSetup {
  modes?: { availableModes?: Array<{ id: string; name?: string }>; currentModeId?: string } | null
  models?: { availableModels?: Array<{ modelId: string; name: string; description?: string | null }>; currentModelId?: string } | null
  configOptions?: RawOption[] | null
}

/**
 * `session/new` -> setup. Both ACP shapes: the `models` / `modes` blocks, and `configOptions` selects (category `model`, `mode`).
 * Kimi 0.20.1 sends only `configOptions` (real capture); Cursor 2026.10.22 and Grok send both.
 */
export function classifySetup(cfg: AcpHarnessConfig, raw: RawSetup): HarnessSetup {
  const out: HarnessSetup = { models: [], currentModel: undefined, modelMethods: [], modelConfigId: undefined, modes: [], currentMode: undefined, modeConfigId: undefined }
  const opts = raw.configOptions ?? []
  const modelOpt = opts.find((o) => o.category === 'model')
  const modeOpt = opts.find((o) => o.category === 'mode')
  const block = raw.models?.availableModels ?? []
  const from = cfg.models.from
  if ((from === 'models-block' || from === 'auto') && block.length > 0) {
    out.models = block.map((x) => ({ id: x.modelId, name: x.name, description: x.description ?? '' }))
    out.currentModel = raw.models?.currentModelId
    if (modelOpt) out.modelConfigId = modelOpt.id
  } else if ((from === 'config-option' || from === 'auto') && modelOpt && flatChoices(modelOpt.options).length > 0) {
    out.models = flatChoices(modelOpt.options).map((o) => ({ id: o.value, name: o.name ?? o.value, description: o.description ?? '' }))
    out.currentModel = modelOpt.currentValue
    out.modelConfigId = modelOpt.id
  }
  out.modelMethods = out.models.length === 0 ? [] : cfg.models.switchWith.filter((m) => m !== 'session/set_config_option' || out.modelConfigId !== undefined)
  const effortOpt = cfg.effort ? opts.find((o) => o.id === cfg.effort!.configId) : undefined
  if (effortOpt) {
    const known = new Set<string>(EFFORT_IDS)
    out.effortLevels = flatChoices(effortOpt.options).map((o) => o.value).filter((v): v is EffortId => known.has(v))
  }
  if (modeOpt && flatChoices(modeOpt.options).length > 0) {
    out.modes = flatChoices(modeOpt.options).map((o) => o.value)
    out.currentMode = modeOpt.currentValue
    out.modeConfigId = modeOpt.id
  } else if ((raw.modes?.availableModes?.length ?? 0) > 0) {
    out.modes = raw.modes!.availableModes!.map((x) => x.id)
    out.currentMode = raw.modes?.currentModeId
  }
  return out
}

/** IDX's effort words, the only values an effort select may carry into the composer (any other CLI word is left out). */
const EFFORT_IDS: readonly EffortId[] = ['low', 'medium', 'high', 'xhigh', 'max']

/** IDX-1270: the levels to offer: what the CLI reported when it sent its select, else the config's list. */
export const effortLevelsOf = (cfg: AcpHarnessConfig, reported?: readonly EffortId[]): EffortId[] =>
  cfg.effort ? [...(reported ?? cfg.effort.levels)] : []

export function toModelOptions(cfg: AcpHarnessConfig, models: HarnessSetup['models'], reportedEffort?: readonly EffortId[]): ModelOption[] {
  const levels = effortLevelsOf(cfg, reportedEffort)
  return models.filter((m) => cfg.models.hidden?.(m.id) !== true).map((m) => ({
    value: m.id,
    displayName: m.name,
    description: cfg.models.describe ? cfg.models.describe(m) : m.description,
    supportsAutoMode: false,
    ...(cfg.effort && levels.length > 0 ? { supportsEffort: true as const, effortLevels: levels } : {}),
  }))
}

/** The IDX mode -> the CLI's own mode id to set, or undefined to leave it. */
export const nativeMode = (cfg: AcpHarnessConfig, mode: IdxPermissionMode, offered: readonly string[]): string | undefined => {
  const want = cfg.modes.native[mode]
  return want !== undefined && (offered.length === 0 || offered.includes(want)) ? want : undefined
}

const diffOf = (c: AcpToolCallContent[] | undefined) => c?.find((x): x is Extract<AcpToolCallContent, { type: 'diff' }> => x.type === 'diff')

/**
 * Titles that name the tool, not the command. Kimi 0.20.1 sends `title: "Bash"` with no `rawInput` and only later
 * `tool_call_update` with `rawInput.command`. OpenCode 2.2.5 sends `title: "shell"` and `rawInput: { cwd }` the same way.
 * dsh 0.2.2-rc.1's capture has no tool call; the same shape is handled here so a later one cannot become `execute:Bash`.
 */
const BARE_TOOL_TITLES = new Set(['bash', 'shell', 'execute', 'tool', 'run', 'command', 'running'])

/** The shell command this call actually carries, or undefined when the CLI has not said it yet. */
export function shellCommand(t: Pick<AcpToolCall, 'title' | 'rawInput' | 'kind'>): string | undefined {
  const raw = t.rawInput !== null && typeof t.rawInput === 'object' ? t.rawInput as Record<string, unknown> : undefined
  if (typeof raw?.command === 'string' && raw.command.trim() !== '') return raw.command
  if (t.kind !== undefined && t.kind !== 'execute') return undefined
  const title = (t.title ?? '').trim().replace(/^`|`$/g, '').replace(/^Running:\s*/i, '')
  if (title === '' || BARE_TOOL_TITLES.has(title.toLowerCase())) return undefined
  return title
}

/**
 * The "Always allow" key for one request. A placeholder (`Bash` / `shell`, no command) has none: remembering `execute:Bash`
 * would allow every later shell call in the chat. A real command is remembered as that command.
 */
export function allowKey(kind: string | undefined, title: string | undefined, command: string | undefined, toolCallId: string): string | null {
  if (command !== undefined) return `execute:${command}`
  if (kind === 'execute' || BARE_TOOL_TITLES.has((title ?? '').trim().toLowerCase())) return null
  return `${kind ?? 'other'}:${title ?? toolCallId}`
}

/** `{ name, input }` for a tool_use part: the ACP `kind` picks the Claude-style name the chat renders (Bash, Read, Edit, ...). */
export function presentTool(t: AcpToolCall): { name: string; input: Record<string, unknown> } {
  const diff = diffOf(t.content)
  const path = diff?.path ?? t.locations?.[0]?.path
  const title = t.title ?? 'Tool'
  const raw = t.rawInput !== null && typeof t.rawInput === 'object' ? t.rawInput as Record<string, unknown> : undefined
  const input: Record<string, unknown> = { title }
  let name: string
  switch (t.kind) {
    case 'execute': {
      name = 'Bash'
      const command = shellCommand(t)
      if (command !== undefined) input.command = command
      else input.commandPending = true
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

export function toolOutput(content: AcpToolCallContent[] | undefined): string {
  const out: string[] = []
  for (const c of content ?? []) {
    if (c.type === 'content' && typeof c.content.text === 'string') out.push(c.content.text)
    if (c.type === 'diff') { const n = lineDelta(c.oldText ?? '', c.newText); out.push(`${c.path}: +${n.add} −${n.del}`) }
  }
  return out.join('\n')
}

export { resolvedChangePath } from '@idx/protocol'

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

export const isEditKind = (k: string | undefined): boolean => k === 'edit' || k === 'delete' || k === 'move'

/**
 * Whether IDX answers a permission request itself under `mode`. IDX-1417: an Edits-only answer covers an edit only when every
 * path it names is inside the chat folder `cwd` and not sensitive (`editsAutoAllowed`); anything else becomes a card.
 */
export function autoApproves(cfg: AcpHarnessConfig, mode: IdxPermissionMode, kind: string | undefined, cwd: string, paths: readonly string[]): boolean {
  const a = cfg.modes.idxAnswers[mode]
  return a === 'all' || (a === 'edits' && isEditKind(kind) && editsAutoAllowed(cwd, paths))
}

/** IDX decision -> the ACP outcome. "Always" is kept by the host for the chat and answered "once" (the CLI's own allow-always would write its allow list). */
export function permissionOutcome(cfg: AcpHarnessConfig, options: readonly AcpPermissionOption[], answer: PermissionAnswer): AcpPermissionOutcome {
  if (answer.decision === 'elicitation') return { outcome: 'cancelled' }
  const keep = cfg.approvals?.keepAlwaysInIdx !== false
  const custom = answer.decision === 'deny' ? cfg.approvals?.deny?.(options) : cfg.approvals?.allow?.(options)
  const decision = answer.decision === 'always' && keep ? 'allow' : answer.decision
  const chosen = custom ?? pickPermissionOption(options, decision)
  return chosen ? { outcome: 'selected', optionId: chosen.optionId } : { outcome: 'cancelled' }
}

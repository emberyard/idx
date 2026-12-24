import { OPENCODE_CLI, OPENCODE_FAILURE, openCodeFailureKind } from '@idx/protocol/config'
import type { AcpHarnessConfig, AcpSessionUpdate, AcpToolCall, ChildRef, ChildStatus, HarnessNote } from '@idx/acp'

/*
 * ticket 1906: OpenCode's own parts of the protocol (2.6.6, fixtures/opencode-2.6.6-failures-and-agents.jsonl): the `_meta` notes (`opencode/retry`,
 * `opencode/compaction`), child sessions, and what each tool's input is called (2.5 says `bash`, `task`, `filePath`; 2.6 says `shell`, `subagent`, `path`).
 */
type Obj = Record<string, unknown>
const obj = (v: unknown): Obj | undefined => (v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Obj : undefined)
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v : undefined)
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)

/** OpenCode names the tool on the first frame of a call; the title is the same word until the input is known. */
const toolName = (t: AcpToolCall): string => (str((t as { name?: unknown }).name) ?? t.title ?? '').toLowerCase()
const AGENT = new Set(['subagent', 'task'])

/** The command without the setup in front of it, on one line. */
const shortCommand = (command: string): string => {
  const line = command.replace(/^\s*(?:(?:cd|export|set|source)\s[^\n;&]*(?:&&|;|\n)\s*)+/, '').trim().split('\n')[0] ?? ''
  return line.length > OPENCODE_CLI.shortCommandMax ? `${line.slice(0, OPENCODE_CLI.shortCommandMax - 1)}…` : line
}

export function openCodeStep(t: AcpToolCall, shown: { name: string; input: Obj }): { name: string; input: Obj } {
  const raw = obj(t.rawInput) ?? {}
  const tool = toolName(t)
  const input: Obj = { ...shown.input }
  const file = str(raw.path) ?? str(raw.filePath)
  if (shown.name === 'Bash') {
    const said = str(raw.description)
    if (said) input.description = said
    // Half of OpenCode's commands carry no description (seen in real use): the live line then names the command itself.
    else if (typeof input.command === 'string') input.short = shortCommand(input.command)
    return { name: 'Bash', input }
  }
  if (AGENT.has(tool)) return { name: 'Agent', input: { ...input, ...(str(raw.description) ? { description: raw.description } : {}), ...(str(raw.prompt) ? { prompt: raw.prompt } : {}), ...(str(raw.agent) ?? str(raw.subagent_type) ? { subagent_type: str(raw.agent) ?? str(raw.subagent_type) } : {}) } }
  if (tool === 'question' && Array.isArray(raw.questions)) return { name: 'AskUserQuestion', input: { ...input, questions: raw.questions.map((q) => { const x = obj(q) ?? {}; return { question: x.question, header: x.header, options: x.options, multiSelect: x.multiple === true } }) } }
  if (tool === 'websearch') return { name: 'WebSearch', input: { ...input, ...(str(raw.query) ? { query: raw.query } : {}) } }
  if (tool === 'todowrite' && Array.isArray(raw.todos)) return { name: 'TodoWrite', input: { ...input, todos: raw.todos } }
  if (shown.name === 'WebFetch') return { name: 'WebFetch', input: { ...input, ...(str(raw.url) ? { url: raw.url } : {}) } }
  if (shown.name === 'Grep') return { name: tool === 'glob' ? 'Glob' : 'Grep', input: { ...input, ...(str(raw.pattern) ? { pattern: raw.pattern } : {}), ...(file ? { path: file } : {}) } }
  if (shown.name === 'Read') return { name: 'Read', input: { ...input, ...(file ? { file_path: file } : {}), ...(num(raw.offset) !== undefined ? { offset: raw.offset } : {}), ...(num(raw.limit) !== undefined ? { limit: raw.limit } : {}) } }
  if (shown.name === 'Edit' || shown.name === 'Write') {
    if (file && input.file_path === undefined) input.file_path = file
    if (tool === 'write') { if (input.content === undefined && typeof raw.content === 'string') input.content = raw.content; return { name: 'Write', input } }
    if (input.old_string === undefined && typeof raw.oldString === 'string' && typeof raw.newString === 'string') { input.old_string = raw.oldString; input.new_string = raw.newString }
    return { name: shown.name, input }
  }
  return shown
}

export function openCodeNote(u: AcpSessionUpdate & Obj, now: number): HarnessNote | undefined {
  if (u.sessionUpdate !== 'session_info_update') return undefined
  const meta = obj(u._meta)
  if (!meta || obj(meta['opencode/child-session'])) return undefined
  if ('opencode/retry' in meta) {
    const r = obj(meta['opencode/retry'])
    if (!r) return { kind: 'running' }
    const e = obj(r.error) ?? {}
    const kind = openCodeFailureKind(str(e.message) ?? '', { errorName: str(e.type), status: num(e.status) })
    const at = Date.parse(str(r.nextRetryAt) ?? '')
    return { kind: 'retry', attempt: num(r.attempt) ?? 1, delayMs: Number.isFinite(at) ? Math.max(0, at - now) : 0, error: kind && kind !== 'refusal' ? OPENCODE_FAILURE.retrying[kind] : undefined }
  }
  const c = obj(meta['opencode/compaction'])
  if (!c) return undefined
  if (c.status === 'started') return { kind: 'compacting' }
  const failed = c.status === 'failed'
  if (failed && obj(c.error)?.type === 'aborted') return { kind: 'running' }
  return failed ? { kind: 'compacted', title: OPENCODE_CLI.compact.failed, failed: OPENCODE_CLI.compact.failedHint } : { kind: 'compacted', title: c.reason === 'auto' ? OPENCODE_CLI.compact.auto : OPENCODE_CLI.compact.done }
}

const STATUS: Readonly<Record<string, ChildStatus>> = { created: 'running', running: 'running', completed: 'completed', failed: 'failed', interrupted: 'stopped' }

export const OPENCODE_CHILDREN: NonNullable<AcpHarnessConfig['children']> = {
  call: (t) => {
    if (!AGENT.has(toolName(t))) return undefined
    const raw = obj(t.rawInput) ?? {}
    const meta = obj(obj(t.rawOutput)?.metadata)
    const description = str(raw.description)
    if (description === undefined) return undefined // the input comes with the next frame
    return { description, agent: str(raw.agent) ?? str(raw.subagent_type), childId: str(meta?.sessionID) ?? str(meta?.sessionId), done: t.status === 'failed' || (t.status === 'completed' && meta?.status !== 'running') }
  },
  ofUpdate: (u): ChildRef | undefined => {
    const c = obj(obj(u._meta)?.['opencode/child-session'])
    const id = str(c?.id)
    return id === undefined ? undefined : { id, parentId: str(c?.parentID) ?? '', title: str(c?.title) }
  },
  ofNotification: (method, p) => {
    if (method.replace(/^_/, '') !== 'opencode/session/child_update') return undefined
    const id = str(p.childSessionId)
    if (id === undefined) return undefined
    const child: ChildRef = { id, parentId: str(p.parentSessionId) ?? '', title: str(p.title) }
    if (p.type === 'update' && obj(p.update)) return { child, type: 'update', update: p.update as AcpSessionUpdate }
    const status = p.type === 'status' ? STATUS[str(p.status) ?? ''] : undefined
    if (!status) return undefined
    const e = obj(p.error)
    const kind = e ? openCodeFailureKind(str(e.message) ?? '', { errorName: str(e.type), status: num(e.status) }) : undefined
    return { child, type: 'status', status, ...(status === 'failed' ? { error: kind === 'refusal' ? OPENCODE_FAILURE.childRefused : kind ? OPENCODE_FAILURE.text[kind] : undefined } : {}) }
  },
}

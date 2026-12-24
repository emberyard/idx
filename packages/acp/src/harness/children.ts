import type { DriverMessage, Part } from '@idx/protocol/driver'
import type { AcpSessionUpdate, AcpToolCall } from '../types.js'
import { toolOutput } from './map.js'

/** A sub-agent as the CLI names it (OpenCode: a child session). `title` is the description its call carried. */
export interface ChildRef { id: string; parentId: string; title?: string | undefined }
export type ChildStatus = 'running' | 'completed' | 'failed' | 'stopped'
export type ChildEvent =
  | { child: ChildRef; type: 'status'; status: ChildStatus; error?: string | undefined }
  | { child: ChildRef; type: 'update'; update: AcpSessionUpdate }

/** The call that starts a sub-agent, as the config reads it. */
export interface AgentCall { description: string; agent?: string | undefined; childId?: string | undefined; /** The call itself ended with the sub-agent's work (an older CLI waits for it). */ done?: boolean | undefined }

interface Child {
  ref: ChildRef
  callId: string | undefined
  agent: string | undefined
  description: string
  status: ChildStatus
  startedAt: number
  endedAt: number | undefined
  error: string | undefined
  toolUses: number
  lastTool: string | undefined
  said: string
  open: DriverMessage | undefined
  tools: Map<string, { call: AcpToolCall; row: DriverMessage }>
}

export interface ChildrenDeps {
  sessionId: string
  kind: string
  now: () => number
  newId: () => string
  emit: (m: DriverMessage) => void
  present: (t: AcpToolCall) => { name: string; input: Record<string, unknown> }
  agentCall: (t: AcpToolCall) => AgentCall | undefined
}

/**
 * ticket 1906: the sub-agents of one chat. Their steps hang under the call that started them (`parentToolUseId`, as for Claude) and each has one
 * task row that says whether it still runs, so their words never mix with the agent's own answer and the chat shows work that goes on after the turn.
 */
export class HarnessChildren {
  readonly #d: ChildrenDeps
  readonly #by = new Map<string, Child>()
  readonly #calls = new Map<string, AgentCall>()
  /** The CLI says when a sub-agent ends. An older one does not: then the end is read from what follows. */
  #saysStatus = false
  constructor(d: ChildrenDeps) { this.#d = d }

  get running(): number { return [...this.#by.values()].filter((c) => c.status === 'running').length }
  tool(toolCallId: string): AcpToolCall | undefined {
    for (const c of this.#by.values()) { const t = c.tools.get(toolCallId); if (t) return t.call }
    return undefined
  }

  /** A tool call of the agent (or of a sub-agent) that may start a sub-agent. */
  noteCall(t: AcpToolCall): void {
    const call = this.#d.agentCall(t)
    if (!call) return
    this.#calls.set(t.toolCallId, { ...this.#calls.get(t.toolCallId), ...call })
    const c = call.childId === undefined ? undefined : this.#by.get(call.childId)
    if (c && c.callId === undefined) { c.callId = t.toolCallId; this.#name(c); this.#task(c) }
    if (call.done === true && !this.#saysStatus) for (const x of this.#by.values()) if (x.callId === t.toolCallId) this.#status(x, 'completed')
  }

  on(e: ChildEvent): void {
    const c = this.#child(e.child)
    if (e.type === 'status') { this.#saysStatus = true; this.#status(c, e.status, e.error); return }
    this.#update(c, e.update)
  }

  /** The agent went on by itself: its sub-agents are back. */
  wentOn(): void { if (!this.#saysStatus) this.endAll('completed') }

  /** Nothing keeps running on screen. */
  endAll(status: ChildStatus): void {
    for (const c of this.#by.values()) if (c.status === 'running') this.#status(c, status)
  }

  #child(ref: ChildRef): Child {
    const known = this.#by.get(ref.id)
    if (known) return known
    const taken = new Set([...this.#by.values()].map((c) => c.callId))
    const free = [...this.#calls].filter(([id]) => !taken.has(id))
    const hit = free.find(([, k]) => k.childId === ref.id) ?? free.find(([, k]) => ref.title !== undefined && k.description === ref.title) ?? (ref.title === undefined ? free.at(-1) : undefined)
    const c: Child = {
      ref, callId: hit?.[0], agent: undefined, description: ref.title ?? '', status: 'running', startedAt: this.#d.now(), endedAt: undefined, error: undefined,
      toolUses: 0, lastTool: undefined, said: '', open: undefined, tools: new Map(),
    }
    this.#by.set(ref.id, c)
    this.#name(c)
    this.#task(c)
    return c
  }

  #name(c: Child): void {
    const call = c.callId === undefined ? undefined : this.#calls.get(c.callId)
    c.agent = call?.agent
    c.description = call?.description || c.ref.title || 'Sub-agent'
  }

  #task(c: Child): void {
    this.#d.emit({
      id: `task:${c.ref.id}`, sessionId: this.#d.sessionId, role: 'system', ts: c.startedAt,
      parts: [{
        type: 'task', taskId: c.ref.id, taskType: 'local_agent', description: c.description, status: c.status, background: true, startedAt: c.startedAt, toolUses: c.toolUses,
        ...(c.callId !== undefined ? { toolUseId: c.callId } : {}), ...(c.agent ? { subagentType: c.agent } : {}), ...(c.lastTool ? { lastTool: c.lastTool } : {}),
        ...(c.endedAt !== undefined ? { endedAt: c.endedAt, durationMs: Math.max(0, c.endedAt - c.startedAt) } : {}), ...(c.error ? { error: c.error } : {}),
        ...(c.status !== 'running' && c.said ? { summary: c.said.slice(0, 300) } : {}),
      }],
    })
  }

  #status(c: Child, status: ChildStatus, error?: string): void {
    if (c.status === status && status !== 'running') return
    if (c.status === status && c.toolUses === 0) return // "created", then "running"
    c.status = status
    c.error = error
    if (status === 'running') c.endedAt = undefined
    else { this.#close(c); c.endedAt = this.#d.now() }
    this.#task(c)
  }

  #emit(c: Child, m: Omit<DriverMessage, 'sessionId'>): DriverMessage {
    const row: DriverMessage = { ...m, sessionId: this.#d.sessionId, ...(c.callId !== undefined ? { parentToolUseId: c.callId } : {}) }
    // With no call to hang under, its steps would read as the agent's own: the task row alone stands for it.
    if (c.callId !== undefined) this.#d.emit(row)
    return row
  }

  #close(c: Child): void {
    if (!c.open) return
    this.#emit(c, { ...c.open, partial: false })
    c.open = undefined
  }

  #update(c: Child, u: AcpSessionUpdate): void {
    if (u.sessionUpdate === 'agent_message_chunk' || u.sessionUpdate === 'agent_thought_chunk') {
      const text = (u as { content?: { text?: string } }).content?.text
      if (typeof text !== 'string' || text === '') return
      const kind = u.sessionUpdate === 'agent_message_chunk' ? 'text' as const : 'thinking' as const
      const parts: Part[] = c.open ? c.open.parts.slice() : []
      const last = parts.at(-1)
      if (last?.type === kind) parts[parts.length - 1] = { type: kind, text: last.text + text }
      else parts.push({ type: kind, text })
      c.open = { ...(c.open ?? { id: `${this.#d.kind}-msg:${this.#d.newId()}`, sessionId: this.#d.sessionId, role: 'assistant' as const, ts: this.#d.now() }), parts }
      if (kind === 'text') { const t = c.open.parts.at(-1); c.said = t?.type === 'text' ? t.text.trim() : c.said }
      return
    }
    if (u.sessionUpdate !== 'tool_call' && u.sessionUpdate !== 'tool_call_update') return
    const raw = u as AcpToolCall & { sessionUpdate: string }
    const prefix = c.ref.title ? `${c.ref.title}: ` : ''
    const t: AcpToolCall = prefix && raw.title?.startsWith(prefix) ? { ...raw, title: raw.title.slice(prefix.length) } : raw
    const prev = c.tools.get(t.toolCallId)
    const call: AcpToolCall = prev ? { ...prev.call, ...Object.fromEntries(Object.entries(t).filter(([, v]) => v !== undefined)) } : t
    const shown = this.#d.present(call)
    const part: Part = { type: 'tool_use', id: call.toolCallId, name: shown.name, input: shown.input }
    if (!prev) {
      c.toolUses += 1
      const open = c.open ?? { id: `${this.#d.kind}-msg:${this.#d.newId()}`, role: 'assistant' as const, parts: [] as Part[], ts: this.#d.now() }
      c.open = undefined
      c.tools.set(call.toolCallId, { call, row: this.#emit(c, { ...open, parts: [...open.parts, part], partial: false }) })
    } else {
      const old = prev.row.parts.at(-1)
      const changed = old?.type !== 'tool_use' || old.name !== shown.name || JSON.stringify(old.input) !== JSON.stringify(shown.input)
      c.tools.set(call.toolCallId, { call, row: changed ? this.#emit(c, { ...prev.row, parts: [...prev.row.parts.slice(0, -1), part] }) : prev.row })
    }
    this.noteCall(call)
    if (c.lastTool !== shown.name || !prev) { c.lastTool = shown.name; this.#task(c) }
    if (t.status !== 'completed' && t.status !== 'failed') return
    this.#emit(c, {
      id: `tool:${call.toolCallId}`, role: 'tool', ts: this.#d.now(),
      parts: [{ type: 'tool_result', id: call.toolCallId, output: toolOutput(t.content ?? call.content) || (t.status === 'failed' ? 'Failed' : 'Done'), isError: t.status === 'failed' }],
    })
  }
}

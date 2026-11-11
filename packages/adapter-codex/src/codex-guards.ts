import type { CodexModel, FileUpdateChange, JsonObject, RateLimitSnapshot, RateLimitWindow, ThreadTokenUsage, TokenUsageBreakdown } from './codex-types.js'

/** A message from Codex that does not match the schema IDX was built against. The turn stops and the text is shown; nothing is guessed. */
export class CodexProtocolError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CodexProtocolError'
  }
}

export const isObject = (v: unknown): v is JsonObject => v !== null && typeof v === 'object' && !Array.isArray(v)
const bad = (what: string, why: string): never => { throw new CodexProtocolError(`${what}: ${why}`) }

export function obj(v: unknown, what: string): JsonObject { return isObject(v) ? v : bad(what, 'expected an object') }
export function str(v: unknown, what: string): string { return typeof v === 'string' ? v : bad(what, 'expected a string') }
export function nonEmpty(v: unknown, what: string): string { const s = str(v, what); return s !== '' ? s : bad(what, 'expected a non-empty string') }
export function num(v: unknown, what: string): number { return typeof v === 'number' && Number.isFinite(v) ? v : bad(what, 'expected a number') }
export function arr(v: unknown, what: string): unknown[] { return Array.isArray(v) ? v : bad(what, 'expected a list') }
export const optStr = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)
export const optNum = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)

export interface ThreadStarted { threadId: string; model: string | undefined; approvalPolicy: string; sandboxType: string; approvalsReviewer: string }

/** ThreadStartResponse / ThreadResumeResponse / ThreadForkResponse: the thread and the sandbox, policy and reviewer Codex actually runs with. */
export function readThreadResponse(result: unknown, what: string): ThreadStarted {
  const r = obj(result, what)
  const thread = obj(r.thread, `${what}.thread`)
  const sandbox = obj(r.sandbox, `${what}.sandbox`)
  return {
    threadId: nonEmpty(thread.id, `${what}.thread.id`),
    model: optStr(r.model),
    approvalPolicy: typeof r.approvalPolicy === 'string' ? r.approvalPolicy : JSON.stringify(r.approvalPolicy ?? null),
    sandboxType: nonEmpty(sandbox.type, `${what}.sandbox.type`),
    approvalsReviewer: str(r.approvalsReviewer, `${what}.approvalsReviewer`),
  }
}

export interface TurnInfo { id: string; status: string; error: { message: string; info: unknown; details: string | undefined } | undefined }
export function readTurn(v: unknown, what: string): TurnInfo {
  const t = obj(v, what)
  const e = t.error
  return {
    id: nonEmpty(t.id, `${what}.id`),
    status: nonEmpty(t.status, `${what}.status`),
    error: isObject(e) ? { message: str(e.message, `${what}.error.message`), info: e.codexErrorInfo ?? null, details: optStr(e.additionalDetails) } : undefined,
  }
}

export interface ItemInfo { type: string; id: string; raw: JsonObject }
export function readItem(v: unknown, what: string): ItemInfo {
  const raw = obj(v, what)
  return { type: nonEmpty(raw.type, `${what}.type`), id: nonEmpty(raw.id, `${what}.id`), raw }
}

export function readChanges(v: unknown, what: string): FileUpdateChange[] {
  return arr(v, what).map((c, i) => {
    const o = obj(c, `${what}[${i}]`)
    const kind = obj(o.kind, `${what}[${i}].kind`)
    const type = nonEmpty(kind.type, `${what}[${i}].kind.type`)
    if (type !== 'add' && type !== 'delete' && type !== 'update') bad(`${what}[${i}].kind.type`, `unknown kind "${type}"`)
    return { path: nonEmpty(o.path, `${what}[${i}].path`), kind: { type: type as 'add' | 'delete' | 'update', move_path: optStr(kind.move_path) ?? null }, diff: str(o.diff, `${what}[${i}].diff`) }
  })
}

const breakdown = (v: unknown, what: string): TokenUsageBreakdown => {
  const b = obj(v, what)
  return {
    totalTokens: num(b.totalTokens, `${what}.totalTokens`), inputTokens: num(b.inputTokens, `${what}.inputTokens`), cachedInputTokens: optNum(b.cachedInputTokens) ?? 0,
    cacheWriteInputTokens: optNum(b.cacheWriteInputTokens) ?? 0, outputTokens: num(b.outputTokens, `${what}.outputTokens`), reasoningOutputTokens: optNum(b.reasoningOutputTokens) ?? 0,
  }
}
export function readTokenUsage(v: unknown): ThreadTokenUsage {
  const u = obj(v, 'tokenUsage')
  return { total: breakdown(u.total, 'tokenUsage.total'), last: breakdown(u.last, 'tokenUsage.last'), modelContextWindow: optNum(u.modelContextWindow) ?? null }
}

const window = (v: unknown, what: string): RateLimitWindow | null => {
  if (v === null || v === undefined) return null
  const w = obj(v, what)
  return { usedPercent: num(w.usedPercent, `${what}.usedPercent`), windowDurationMins: optNum(w.windowDurationMins) ?? null, resetsAt: optNum(w.resetsAt) ?? null }
}
export function readRateLimits(v: unknown): RateLimitSnapshot {
  const r = obj(v, 'rateLimits')
  return { limitId: optStr(r.limitId) ?? null, limitName: optStr(r.limitName) ?? null, primary: window(r.primary, 'rateLimits.primary'), secondary: window(r.secondary, 'rateLimits.secondary'), rateLimitReachedType: r.rateLimitReachedType ?? null }
}

export function readModels(result: unknown): { models: CodexModel[]; nextCursor: string | null } {
  const r = obj(result, 'model/list')
  const models = arr(r.data, 'model/list.data').map((m, i): CodexModel => {
    const o = obj(m, `model/list.data[${i}]`)
    return {
      id: nonEmpty(o.id, 'model.id'), model: nonEmpty(o.model, 'model.model'), displayName: optStr(o.displayName) ?? str(o.model, 'model.model'), description: optStr(o.description) ?? '',
      hidden: o.hidden === true, isDefault: o.isDefault === true,
      supportedReasoningEfforts: Array.isArray(o.supportedReasoningEfforts)
        ? o.supportedReasoningEfforts.flatMap((e) => (isObject(e) && typeof e.reasoningEffort === 'string' ? [{ reasoningEffort: e.reasoningEffort, description: optStr(e.description) ?? '' }] : []))
        : [],
      defaultReasoningEffort: optStr(o.defaultReasoningEffort) ?? '',
      inputModalities: Array.isArray(o.inputModalities) ? o.inputModalities.filter((x): x is string => typeof x === 'string') : [],
    }
  })
  return { models, nextCursor: optStr(r.nextCursor) ?? null }
}

import { CODEX_CLI, PERMISSION_MODE_IDS, permissionModeInfo, type PermissionModeId } from '@idx/protocol/config'
import type { IdxPermissionMode } from '@idx/protocol/driver'
import { isObject } from './codex-guards.js'
import type { JsonObject } from './codex-types.js'

const VERSION = new RegExp(CODEX_CLI.versionPattern, 'm')
/** `codex --version` -> "0.167.1" (the first x.y.z on the output), or undefined when there is none. */
export const parseCodexVersion = (stdout: string): string | undefined => VERSION.exec(stdout)?.[1]

const nums = (v: string): number[] => v.split(/[-+]/)[0]!.split('.').map((n) => Number.parseInt(n, 10) || 0)
/** -1, 0, 1. A pre-release suffix is ignored: 0.167.1-alpha.2 counts as 0.167.1. */
export function compareVersions(a: string, b: string): number {
  const x = nums(a)
  const y = nums(b)
  for (let i = 0; i < 3; i++) { const d = (x[i] ?? 0) - (y[i] ?? 0); if (d !== 0) return d < 0 ? -1 : 1 }
  return 0
}
/** False only when the version is KNOWN to be older than the oldest build whose schema was read. An unknown version is not blocked here (the host reads `--version`). */
export const versionSupported = (version: string | undefined): boolean => version === undefined || compareVersions(version, CODEX_CLI.minVersion) >= 0

/** An IDX mode Codex has no reviewed equivalent for (Auto, Don't ask) runs as Ask first: the strictest offered mode. */
export function effectiveMode(mode: IdxPermissionMode): PermissionModeId {
  return CODEX_CLI.modes[mode].detail === undefined ? mode : 'ask'
}
export const modeNote = (mode: IdxPermissionMode): string | undefined => CODEX_CLI.modes[mode].detail
export const modeIds = PERMISSION_MODE_IDS

/** The sandbox, policy and reviewer of a mode: always read-only, always the person as reviewer. The ONLY place these values are chosen. */
export function safetyOf(mode: IdxPermissionMode): { approvalPolicy: string; sandbox: string; sandboxPolicy: JsonObject; approvalsReviewer: string } {
  const m = CODEX_CLI.modes[effectiveMode(mode)]
  return {
    approvalPolicy: m.policy === 'never' ? CODEX_CLI.safe.planApprovalPolicy : CODEX_CLI.safe.approvalPolicy,
    sandbox: CODEX_CLI.safe.sandbox,
    sandboxPolicy: { ...CODEX_CLI.safe.sandboxPolicy },
    approvalsReviewer: CODEX_CLI.safe.approvalsReviewer,
  }
}

/** `thread/start`, `thread/resume`, `thread/fork` params (ThreadStartParams.ts: `sandbox` is a SandboxMode string here). */
export function threadParams(o: { cwd: string; mode: IdxPermissionMode; model?: string | undefined; threadId?: string | undefined; ephemeral?: boolean | undefined }): JsonObject {
  const s = safetyOf(o.mode)
  return {
    ...(o.threadId !== undefined ? { threadId: o.threadId } : {}),
    cwd: o.cwd,
    ...(o.model !== undefined ? { model: o.model } : {}),
    approvalPolicy: s.approvalPolicy,
    approvalsReviewer: s.approvalsReviewer,
    sandbox: s.sandbox,
  }
}

/** `turn/start` params. `sandboxPolicy` here is the object form (TurnStartParams.ts). Carries the CURRENT mode, so a mode change needs no restart. */
export function turnParams(o: { threadId: string; input: JsonObject[]; mode: IdxPermissionMode; cwd: string; model?: string | undefined; effort?: string | undefined }): JsonObject {
  const s = safetyOf(o.mode)
  return {
    threadId: o.threadId,
    input: o.input,
    cwd: o.cwd,
    approvalPolicy: s.approvalPolicy,
    approvalsReviewer: s.approvalsReviewer,
    sandboxPolicy: s.sandboxPolicy,
    ...(o.model !== undefined ? { model: o.model } : {}),
    ...(o.effort !== undefined ? { effort: o.effort } : {}),
  }
}

/** Every method IDX ever sends. Sign-in, sign-out, raw command and file methods, config writes and tool calls are not on it. */
export const ALLOWED_METHODS: ReadonlySet<string> = new Set([
  'initialize', 'thread/start', 'thread/resume', 'thread/fork', 'thread/list', 'thread/read', 'turn/start', 'turn/steer', 'turn/interrupt',
  'model/list', 'account/read', 'account/rateLimits/read',
])

/**
 * The last gate before a request leaves IDX: a method not on the list, a writable sandbox, a reviewer other than the person, or an
 * `experimentalApi` opt-in is refused here, whatever the caller built. Throws; nothing is sent.
 */
export function assertSafeRequest(method: string, params: JsonObject): void {
  if (!ALLOWED_METHODS.has(method)) throw new Error(`IDX never sends ${method} to Codex`)
  if (method === 'initialize') {
    const caps = params.capabilities
    if (isObject(caps) && caps.experimentalApi !== false) throw new Error('IDX never opts into Codex experimental methods')
    return
  }
  if (method === 'thread/start' || method === 'thread/resume' || method === 'thread/fork') {
    if (params.sandbox !== CODEX_CLI.safe.sandbox) throw new Error(`Refused ${method}: the sandbox must be read-only (got ${JSON.stringify(params.sandbox)})`)
    if (params.approvalsReviewer !== CODEX_CLI.safe.approvalsReviewer) throw new Error(`Refused ${method}: approvals must go to the person`)
    if (params.approvalPolicy !== CODEX_CLI.safe.approvalPolicy && params.approvalPolicy !== CODEX_CLI.safe.planApprovalPolicy) throw new Error(`Refused ${method}: unsafe approval policy`)
    if (params.permissions !== undefined || params.config !== undefined) throw new Error(`Refused ${method}: IDX sets no permission profile or config override`)
  }
  if (method === 'turn/start') {
    const p = params.sandboxPolicy
    if (!isObject(p) || p.type !== 'readOnly') throw new Error(`Refused turn/start: the sandbox must be read-only (got ${JSON.stringify(p)})`)
    if (params.approvalsReviewer !== CODEX_CLI.safe.approvalsReviewer) throw new Error('Refused turn/start: approvals must go to the person')
    if (params.approvalPolicy !== CODEX_CLI.safe.approvalPolicy && params.approvalPolicy !== CODEX_CLI.safe.planApprovalPolicy) throw new Error('Refused turn/start: unsafe approval policy')
  }
  if (method === 'turn/steer' && (params.sandboxPolicy !== undefined || params.approvalPolicy !== undefined)) throw new Error('turn/steer takes no policy')
}

const LIMIT_INFOS = new Set(['usageLimitExceeded', 'rateLimitExceeded', 'sessionBudgetExceeded'])
export type CodexErrorCode = 'not_signed_in' | 'rate_limit' | 'context_window' | 'network' | 'server_error' | 'unsupported' | 'unsafe_config' | 'protocol' | 'exited'

/** `codexErrorInfo` (CodexErrorInfo.ts: a string, or an object with one key) -> its name. */
export function errorInfoName(info: unknown): string | undefined {
  if (typeof info === 'string') return info
  if (isObject(info)) return Object.keys(info)[0]
  return undefined
}

/** A turn's error -> a short cause and the text shown. Unclassified errors show Codex's own message, never a guess. */
export function classifyCodexError(message: string, info: unknown, bin: string): { text: string; code: CodexErrorCode | undefined } {
  const name = errorInfoName(info)
  if (name !== undefined && LIMIT_INFOS.has(name)) return { text: `Codex reached its usage limit. ${message}`.trim(), code: 'rate_limit' }
  if (name === 'unauthorized') return { text: CODEX_CLI.signInHint(bin), code: 'not_signed_in' }
  if (name === 'contextWindowExceeded') return { text: `This chat is past Codex's context window. Start a new chat or hand it off. ${message}`.trim(), code: 'context_window' }
  if (name === 'httpConnectionFailed' || name === 'responseStreamConnectionFailed' || name === 'responseStreamDisconnected' || name === 'responseTooManyFailedAttempts') {
    return { text: `Couldn't reach Codex. Check your connection and send again. (${message})`, code: 'network' }
  }
  if (name === 'serverOverloaded') return { text: `Codex is overloaded. (${message})`, code: 'server_error' }
  if (name === 'internalServerError') return { text: `Codex had a server error. (${message})`, code: 'server_error' }
  return { text: message, code: undefined }
}

/** Last N lines of stderr, for Details under a stop-error. */
export const stderrTail = (stderr: string): string => stderr.trim().split('\n').slice(-CODEX_CLI.stderrLines).join('\n')

/**
 * IDX-1167 (safety follow-up): what the host knows about this Codex setup, asked before a chat starts, on a mode change and before every turn.
 * `verified` = a live check is recorded for the installed build (`codexVerified`). `blocked` = the owner's own Codex setup could act with no
 * IDX approval (allow rules, MCP tools). No gate dependency = unverified and not blocked: only the baseline modes (Plan only, Ask first).
 */
export interface CodexGate { verified: boolean; blocked?: ReadonlyArray<{ kind: 'rules' | 'mcp'; reason: string }> | undefined }
export const NO_GATE: CodexGate = { verified: false }

/** Why a mode cannot run now, or undefined when it can. Plan only is read-only and asks for nothing, so it always runs. Auto and Don't ask run as Ask first (their own note). */
export function modeRefusal(mode: IdxPermissionMode, gate: CodexGate): string | undefined {
  const eff = effectiveMode(mode)
  if (eff === 'plan') return undefined
  const blocked = gate.blocked ?? []
  if (blocked.length > 0 && CODEX_CLI.writeModes.includes(eff)) return CODEX_CLI.gate.modeRefused(modeLabel(mode), blocked.map((b) => b.reason).join(' '))
  if (CODEX_CLI.verifiedModes.includes(eff) && !gate.verified) return CODEX_CLI.gate.modeRefused(modeLabel(mode), CODEX_CLI.gate.notVerified)
  return undefined
}
// IDX-1406: the one mode label table (never a hand copy).
const modeLabel = (mode: string): string => ((PERMISSION_MODE_IDS as readonly string[]).includes(mode) ? permissionModeInfo(mode as PermissionModeId).label : mode)

/** The mode ids the Mode menu may offer now, plus a `blocked:<kind>` marker per refusal so the menu can say why. */
export function offeredModes(gate: CodexGate): string[] {
  const blocked = gate.blocked ?? []
  const base = PERMISSION_MODE_IDS.filter((id) => CODEX_CLI.modes[id].detail === undefined && modeRefusal(id, gate) === undefined)
  return [...base, ...blocked.map((b) => `${CODEX_CLI.blockedMarker}${b.kind}`)]
}

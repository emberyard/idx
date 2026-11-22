import { GEMINI_CLI, GEMINI_STATUS_MARKERS } from '@idx/protocol/config'
import type { IdxPermissionMode } from '@idx/protocol/driver'

export type GeminiBackendId = 'agy' | 'gemini'
export interface StatusPatterns { needsYou: RegExp[]; working: RegExp[]; idlePrompt: RegExp[] }
export interface GeminiLaunch { file: string; args: string[]; providerSessionId: string | undefined }
export interface GeminiLaunchOptions {
  resumeId?: string | undefined
  newId: () => string
  /** A model alias the user picked; passed through, never defaulted here. */
  model?: string | undefined
  mode?: IdxPermissionMode | undefined
}
export interface GeminiBackend {
  readonly id: GeminiBackendId
  readonly bin: string
  readonly needsIdCapture: boolean
  readonly prompts: StatusPatterns
  launch(o: GeminiLaunchOptions): GeminiLaunch
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
function assertUuid(id: string): void { if (!UUID.test(id)) throw new Error(`Not a UUID: ${id}`) }

export interface StatusMarkerSources { needsYou: readonly string[]; working: readonly string[]; idlePrompt: readonly string[] }
const compile = (list: readonly string[]): RegExp[] => list.map((src) => new RegExp(src, 'i'))
/** Config regex sources → case-insensitive patterns. */
export function compilePatterns(m: StatusMarkerSources): StatusPatterns {
  return { needsYou: compile(m.needsYou), working: compile(m.working), idlePrompt: compile(m.idlePrompt) }
}

/** From `GEMINI_STATUS_MARKERS` in config (strings verified in each CLI's shipped build). */
export const GEMINI_CLI_PATTERNS: StatusPatterns = compilePatterns(GEMINI_STATUS_MARKERS.gemini)
export const AGY_PATTERNS: StatusPatterns = compilePatterns(GEMINI_STATUS_MARKERS.agy)
/** Quiet-timer heuristics only (no markers). */
export const GENERIC_PATTERNS: StatusPatterns = { needsYou: [], working: [], idlePrompt: [] }

/**
 * How an IDX mode launches a CLI. `detail` is set when the CLI has no equivalent and IDX fell back to the
 * nearest SAFER mode (never a more permissive one); the driver reports it as a status detail.
 */
export interface ModeLaunch { args: string[]; detail?: string | undefined }

/**
 * gemini 0.62.0 --help: `--approval-mode default (prompt for approval) | auto_edit (auto-approve edit tools) |
 * yolo (auto-approve all tools) | plan (read-only mode)`.
 */
export const GEMINI_MODE: Record<IdxPermissionMode, ModeLaunch> = {
  ask: { args: [] },
  'accept-edits': { args: ['--approval-mode', 'auto_edit'] },
  plan: { args: ['--approval-mode', 'plan'] },
  auto: { args: ['--approval-mode', 'auto_edit'], detail: 'Gemini has no classifier mode; using auto_edit (edits auto-approved, other tools ask).' },
  'dont-ask': { args: [], detail: "Gemini has no deny-unless-allowed mode; using default (asks before tools)." },
  // IDX-1335 (finding 7): never yolo. A terminal gives IDX no way to hold publish, spend or delete outside the project, so Gemini keeps asking.
  bypass: { args: [], detail: GEMINI_CLI.bypassOwnAsk.gemini.detail },
}
/**
 * agy 1.3.3 --help: `--mode accept-edits|plan` (1.4.12 adds `auto`); `--dangerously-skip-permissions` "Auto-approve all tool
 * permission requests without prompting".
 */
export const AGY_MODE: Record<IdxPermissionMode, ModeLaunch> = {
  ask: { args: [] },
  'accept-edits': { args: ['--mode', 'accept-edits'] },
  plan: { args: ['--mode', 'plan'] },
  // IDX-711: `agy --help` 1.4.12 lists `--mode accept-edits|auto|plan` (antigravity.google/docs/cli/modes: auto is Preview, agy 1.3.5+).
  auto: { args: ['--mode', 'auto'] },
  'dont-ask': { args: [], detail: "agy has no deny-unless-allowed mode; using its default (asks before tools)." },
  // IDX-1335 (finding 7): never --dangerously-skip-permissions: agy keeps asking in its own window, so the Bypass hold list still holds.
  bypass: { args: [], detail: GEMINI_CLI.bypassOwnAsk.agy.detail },
}

/** The fallback note for `mode` on `backend`, or undefined when the CLI supports the mode as-is. */
export function modeFallbackDetail(backend: GeminiBackendId, mode: IdxPermissionMode | undefined): string | undefined {
  return mode === undefined ? undefined : (backend === 'agy' ? AGY_MODE : GEMINI_MODE)[mode].detail
}

const tail = (map: Record<IdxPermissionMode, ModeLaunch>, o: GeminiLaunchOptions): string[] => [
  ...(o.mode !== undefined ? map[o.mode].args : []),
  ...(o.model !== undefined ? ['--model', o.model] : []),
]

export const geminiCliBackend: GeminiBackend = {
  id: 'gemini', bin: 'gemini', needsIdCapture: false, prompts: GEMINI_CLI_PATTERNS,
  launch(o) {
    if (o.resumeId !== undefined) {
      assertUuid(o.resumeId)
      return { file: 'gemini', args: ['--resume', o.resumeId, ...tail(GEMINI_MODE, o)], providerSessionId: o.resumeId }
    }
    const id = o.newId()
    assertUuid(id)
    return { file: 'gemini', args: ['--session-id', id, ...tail(GEMINI_MODE, o)], providerSessionId: id }
  },
}

export const agyBackend: GeminiBackend = {
  // IDX-275: no screen parsing for agy (terminal-only, passive status): the generic quiet-timer patterns are empty.
  id: 'agy', bin: 'agy', needsIdCapture: true, prompts: GENERIC_PATTERNS,
  launch(o) {
    if (o.resumeId !== undefined) {
      assertUuid(o.resumeId)
      return { file: 'agy', args: ['--conversation', o.resumeId, ...tail(AGY_MODE, o)], providerSessionId: o.resumeId }
    }
    return { file: 'agy', args: tail(AGY_MODE, o), providerSessionId: undefined }
  },
}

export function backendById(id: GeminiBackendId): GeminiBackend { return id === 'agy' ? agyBackend : geminiCliBackend }

export function encodeProviderId(backend: GeminiBackendId, id: string): string { return `${backend}:${id}` }

export function decodeProviderId(v: string): { backend: GeminiBackendId; id: string } {
  const m = /^(agy|gemini):(.+)$/.exec(v)
  if (!m || m[2] === undefined) throw new Error(`Not a Gemini provider session id: ${v}`)
  assertUuid(m[2])
  return { backend: m[1] === 'agy' ? 'agy' : 'gemini', id: m[2] }
}

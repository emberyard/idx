import { GEMINI_STATUS_MARKERS } from '@idx/protocol/config'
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

/** gemini 0.62.0 --help: --approval-mode default|auto_edit|yolo|plan. */
const GEMINI_MODE: Record<IdxPermissionMode, string[]> = { ask: [], plan: ['--approval-mode', 'plan'], auto: ['--approval-mode', 'auto_edit'] }
/** agy 1.3.3 --help: --mode accept-edits|plan. */
const AGY_MODE: Record<IdxPermissionMode, string[]> = { ask: [], plan: ['--mode', 'plan'], auto: ['--mode', 'accept-edits'] }

const tail = (map: Record<IdxPermissionMode, string[]>, o: GeminiLaunchOptions): string[] => [
  ...(o.mode !== undefined ? map[o.mode] : []),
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
  id: 'agy', bin: 'agy', needsIdCapture: true, prompts: AGY_PATTERNS,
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

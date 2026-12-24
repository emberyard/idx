import { AcpHarnessDriver, type AcpHarnessConfig, type AcpHarnessDeps } from '@idx/acp'
import { AGY_CHAT, AGY_UNAVAILABLE_MODES } from '@idx/protocol/config'
import type { IdxPermissionMode } from '@idx/protocol/driver'
import type { AcpSpawn } from './acp-connection.js'
import { classifyGeminiError } from './acp-map.js'

export interface AgyDeps {
  /** The resolved `agy` executable. */
  agyPath: () => string | Promise<string>
  spawn?: AcpSpawn | undefined
  baseEnv?: Record<string, string | undefined> | undefined
  newId?: (() => string) | undefined
  now?: (() => number) | undefined
  quietHintMs?: number | undefined
}

/**
 * IDX-1230: Antigravity in the chat view over ACP (`agy acp`), captured on agy 1.4.12
 * (the ACP server calls itself 1.5.12). `session/new` lists models and modes
 * (default, accept-edits, auto, plan). Thinking is the `thought_level` select (low, medium, high).
 * `loadSession` is true, so a chat comes back with `session/load`.
 * The stored id is `agy:<uuid>` so a resume is never handed to the Gemini CLI.
 */
const NATIVE: Partial<Record<IdxPermissionMode, string>> = {
  ask: 'default',
  'accept-edits': 'accept-edits',
  auto: 'auto',
  plan: 'plan',
}

export const AGY_HARNESS: AcpHarnessConfig = {
  kind: 'gemini',
  label: 'Antigravity',
  clientName: 'idx',
  acpProtocolVersion: 1,
  sessionPrefix: 'agy:',
  args: () => ['acp'],
  timing: {
    handshakeTimeoutMs: AGY_CHAT.probeTimeoutMs,
    killGraceMs: AGY_CHAT.killGraceMs,
    stopWaitExtraMs: 500,
    quietHintMs: AGY_CHAT.quietHintMs,
  },
  capabilities: { midTurn: 'cancels', interrupt: true, resume: 'session/load', images: true, acceptsContext: true, fork: false },
  models: { from: 'auto', switchWith: ['session/set_model', 'session/set_config_option'] },
  modes: {
    via: 'session/set_mode',
    native: NATIVE,
    defaultNative: 'default',
    idxAnswers: {
      ask: 'none',
      'accept-edits': 'edits',
      plan: 'none',
      auto: 'none',
      'dont-ask': 'none',
      bypass: 'all',
    },
    unavailable: { ...AGY_UNAVAILABLE_MODES },
  },
  // IDX-1270: used only when agy sends no `thought_level` select; the levels agy reports (XHigh on some sign-ins, 1.5.12) win.
  effort: { configId: 'thought_level', levels: ['low', 'medium', 'high'] },
  // IDX-1269: the same causes as the Gemini CLI (both speak Google's errors: RESOURCE_EXHAUSTED, 429, quota), so a limit stop shows the limit card. The words stay agy's own.
  classifyError: (message) => ({ text: message, cause: classifyGeminiError(message) }),
  usage: {
    fromPrompt: (result) => {
      const u = (result as { usage?: { inputTokens?: number; outputTokens?: number; thoughtTokens?: number; cachedReadTokens?: number } }).usage
      if (!u) return undefined
      return {
        ...(u.inputTokens !== undefined ? { inputTokens: u.inputTokens } : {}),
        ...(u.outputTokens !== undefined ? { outputTokens: u.outputTokens } : {}),
        ...(u.thoughtTokens !== undefined ? { reasoningTokens: u.thoughtTokens } : {}),
        ...(u.cachedReadTokens !== undefined ? { cacheReadTokens: u.cachedReadTokens } : {}),
      }
    },
  },
  copy: {
    quietHint: AGY_CHAT.quietHint,
    signInHint: () => 'Antigravity is not signed in. Sign in from the terminal once, then send again.',
    updateHint: (version) => version ? `Antigravity ${version} stopped.` : 'Antigravity stopped.',
    emptyTurn: 'Antigravity ended the turn without a reply.',
  },
  isResumeId: (id) => id.startsWith('agy:') && id.length > 4,
}

export function createAgyAcpDriver(sessionId: string, deps: AgyDeps): AcpHarnessDriver {
  const harness: AcpHarnessDeps = {
    binaryPath: deps.agyPath,
    ...(deps.spawn ? { spawn: deps.spawn } : {}),
    ...(deps.baseEnv ? { baseEnv: deps.baseEnv } : {}),
    ...(deps.newId ? { newId: deps.newId } : {}),
    ...(deps.now ? { now: deps.now } : {}),
    ...(deps.quietHintMs !== undefined ? { quietHintMs: deps.quietHintMs } : {}),
  }
  return new AcpHarnessDriver(sessionId, AGY_HARNESS, harness)
}


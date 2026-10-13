import type { ModelOption } from '@idx/protocol/driver'
import type { AcpSpawn } from './acp-connection.js'
import { GeminiAcpDriver } from './acp-driver.js'

export interface GeminiProbeInput {
  geminiPath: () => string | Promise<string>
  /** An existing, empty folder (gemini reads workspace settings from it; nothing is sent from it). */
  cwd: string
  baseEnv?: Record<string, string | undefined> | undefined
  profileEnv?: Record<string, string> | undefined
  envUnset?: readonly string[] | undefined
  timeoutMs?: number | undefined
  spawn?: AcpSpawn | undefined
}

/**
 * IDX-98: one account's Gemini catalog with no chat: `gemini --acp`, `initialize`, `session/new` (whose answer carries
 * `models.availableModels` and `modes.availableModes`), then the process is closed. No `session/prompt` is ever sent, so
 * no model call runs and no tokens are spent (gemini 0.63.0 `newSession`: auth check, config + chat object set-up,
 * then the lists are built locally by `buildAvailableModels` / `buildAvailableModes`).
 */
export async function probeGeminiCatalog(i: GeminiProbeInput): Promise<{ models: ModelOption[]; modes: string[] }> {
  const d = new GeminiAcpDriver('catalog-probe', {
    geminiPath: i.geminiPath, baseEnv: i.baseEnv, ...(i.spawn ? { spawn: i.spawn } : {}),
    ...(i.timeoutMs !== undefined ? { handshakeTimeoutMs: i.timeoutMs } : {}),
  })
  try {
    // `ask` is gemini's own default mode, so not even session/set_mode is sent.
    await d.start({ cwd: i.cwd, mode: 'ask', profileEnv: i.profileEnv ?? {}, ...(i.envUnset ? { envUnset: i.envUnset } : {}) })
    return { models: await d.supportedModels(), modes: await d.supportedModes() }
  } finally {
    await d.stop()
  }
}

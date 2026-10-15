import { execFile } from 'node:child_process'
import { ANTIGRAVITY } from '@idx/protocol/config'
import { agyBackend, geminiCliBackend, type GeminiBackend } from './backends.js'

export type Which = (bin: string) => Promise<string | null>

/** The host may be launched from Finder with a thin PATH; ask the login shell (nvm, ~/.local/bin). */
export const loginShellWhich: Which = (bin) =>
  new Promise((resolve) => {
    if (!/^[a-z][a-z0-9-]*$/.test(bin)) { resolve(null); return }
    execFile('/bin/zsh', ['-lic', `command -v ${bin}`], { timeout: 5000 }, (err, stdout) => {
      const line = String(stdout).trim().split('\n').pop()
      resolve(err || !line ? null : line)
    })
  })

export class GeminiBackendUnavailableError extends Error {
  constructor() {
    super('No usable Gemini CLI. Install Antigravity CLI (`agy`) to sign in with a Google AI Pro/Ultra account, '
      + 'or add GEMINI_API_KEY to the Gemini profile to use the `gemini` CLI with a paid API key.')
  }
}

/**
 * Verified 2026-10-11: Gemini CLI stopped serving Google AI Pro/Ultra + free sign-ins on 2026-06-18
 * (developers.googleblog.com/an-important-update-transitioning-gemini-cli-to-antigravity-cli/);
 * it still serves paid API keys. Subscription sign-in lives in Antigravity CLI `agy`.
 */
export async function resolveGeminiBackend(env: Record<string, string>, which: Which): Promise<GeminiBackend> {
  // IDX-275: an Antigravity account is agy, always (never the gemini CLI, whatever keys the shell exports).
  if (env[ANTIGRAVITY.agentEnv] === ANTIGRAVITY.agentValue) {
    if ((await which('agy')) !== null) return agyBackend
    throw new GeminiBackendUnavailableError()
  }
  if (env.GEMINI_API_KEY && (await which('gemini')) !== null) return geminiCliBackend
  if ((await which('agy')) !== null) return agyBackend
  throw new GeminiBackendUnavailableError()
}

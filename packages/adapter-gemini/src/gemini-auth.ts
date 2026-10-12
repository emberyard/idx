import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { GEMINI_CLI, type GeminiAuthState } from '@idx/protocol/config'

export interface GeminiAuthResult { auth: GeminiAuthState; detail?: string | undefined }

/** Strip `//` and `/* *\/` comments (Gemini's settings.json is JSONC) without touching string contents. */
export function stripJsonComments(s: string): string {
  let out = ''
  let inStr = false
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!
    if (inStr) {
      out += c
      if (c === '\\') { out += s[i + 1] ?? ''; i++ } else if (c === '"') inStr = false
      continue
    }
    if (c === '"') { inStr = true; out += c; continue }
    if (c === '/' && s[i + 1] === '/') { while (i < s.length && s[i] !== '\n') i++; out += '\n'; continue }
    if (c === '/' && s[i + 1] === '*') { i += 2; while (i < s.length && !(s[i] === '*' && s[i + 1] === '/')) i++; i++; continue }
    out += c
  }
  return out
}

/** `security.auth.selectedType` (current settings layout) or the legacy top-level `selectedAuthType`. */
export function selectedAuthType(settingsText: string): string | undefined {
  try {
    const j = JSON.parse(stripJsonComments(settingsText)) as { security?: { auth?: { selectedType?: unknown } }; selectedAuthType?: unknown }
    const v = j.security?.auth?.selectedType ?? j.selectedAuthType
    return typeof v === 'string' ? v : undefined
  } catch {
    return undefined
  }
}

const set = (v: string | undefined): boolean => typeof v === 'string' && v.trim() !== ''

/**
 * How the `gemini` CLI would authenticate, WITHOUT reading any credential: the profile env (GEMINI_API_KEY,
 * Vertex variables) first, then the auth type the user picked in Gemini's own settings (the settings file holds a
 * choice, not a secret). Google sign-in tokens live in the macOS Keychain / an encrypted file; IDX never reads them,
 * so "google-login" means "the CLI is set to use Google sign-in", confirmed only when a chat starts.
 */
export async function detectGeminiAuth(o: {
  profileEnv: Record<string, string | undefined>
  hostEnv: Record<string, string | undefined>
  home: string
  readText?: ((path: string) => Promise<string>) | undefined
}): Promise<GeminiAuthResult> {
  const env = { ...o.hostEnv, ...o.profileEnv }
  if (set(o.profileEnv[GEMINI_CLI.apiKeyEnv])) return { auth: 'api-key', detail: `${GEMINI_CLI.apiKeyEnv} in the Gemini profile` }
  if (set(o.hostEnv[GEMINI_CLI.apiKeyEnv])) return { auth: 'api-key', detail: `${GEMINI_CLI.apiKeyEnv} in the environment` }
  if (env.GOOGLE_GENAI_USE_VERTEXAI === 'true' && (set(env.GOOGLE_CLOUD_PROJECT) || set(env.GOOGLE_API_KEY))) return { auth: 'vertex', detail: 'Vertex AI environment variables' }
  const geminiHome = set(env[GEMINI_CLI.homeEnv]) ? env[GEMINI_CLI.homeEnv]! : o.home
  const read = o.readText ?? ((p: string) => readFile(p, 'utf8'))
  const type = await read(join(geminiHome, GEMINI_CLI.settingsFile)).then(selectedAuthType, () => undefined)
  switch (type) {
    case 'oauth-personal': return { auth: 'google-login', detail: 'Google sign-in chosen in Gemini settings' }
    case 'gemini-api-key': return { auth: 'api-key', detail: 'API key chosen in Gemini settings (key in ~/.gemini/.env or the shell)' }
    case 'vertex-ai': return { auth: 'vertex', detail: 'Vertex AI chosen in Gemini settings' }
    case 'gateway': return { auth: 'gateway', detail: 'API gateway chosen in Gemini settings' }
    case 'compute-default-credentials': return { auth: 'google-login', detail: 'Cloud Shell / ADC credentials chosen in Gemini settings' }
    default: return { auth: 'none' }
  }
}

/** "0.63.0" from `gemini --version`. */
export const parseGeminiVersion = (stdout: string): string | undefined => /\d+\.\d+\.\d+[\w.-]*/.exec(stdout)?.[0]

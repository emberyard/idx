import { stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { GROK_CLI } from '@idx/protocol/config'
import type { GrokAuth } from '@idx/protocol/schemas'

export interface GrokAuthResult { auth: GrokAuth; detail?: string }

/**
 * How Grok is signed in, as far as it can be known WITHOUT opening a credential: `XAI_API_KEY` in the environment, or an
 * `auth.json` in the Grok home (existence only, never read). `login` therefore means "a saved login exists", not "it is valid";
 * the CLI itself answers that at the first turn.
 */
export async function detectGrokAuth(o: { profileEnv?: Record<string, string> | undefined; hostEnv: Readonly<Record<string, string | undefined>>; home?: string | undefined; exists?: ((p: string) => Promise<boolean>) | undefined }): Promise<GrokAuthResult> {
  const key = o.profileEnv?.[GROK_CLI.apiKeyEnv] ?? o.hostEnv[GROK_CLI.apiKeyEnv]
  if (key !== undefined && key !== '') return { auth: 'api-key', detail: `${GROK_CLI.apiKeyEnv} is set` }
  const home = o.hostEnv[GROK_CLI.homeEnv]?.trim() || join(o.home ?? homedir(), GROK_CLI.homeDir)
  const file = join(home, GROK_CLI.authFile)
  const exists = o.exists ?? (async (p: string) => { try { return (await stat(p)).isFile() } catch { return false } })
  if (await exists(file)) return { auth: 'login', detail: 'a saved Grok login was found' }
  return { auth: 'none' }
}

export function parseGrokVersion(stdout: string): string | undefined {
  const m = /(\d+\.\d+\.\d+(?:[-.][0-9A-Za-z.]+)?)/.exec(stdout)
  return m?.[1]
}

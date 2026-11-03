import { GeminiSession, type AgyStreamDeps, type GeminiAcpDeps, type GeminiDriverDeps, type GeminiTransport, type TerminalOpener } from '@idx/adapter-gemini'
import type { DriverFactory } from '@idx/protocol/driver'
import type { TerminalService } from './terminal-service.js'

/** How the host runs Gemini over ACP (IDX-38); absent = terminal-only (the pre-ACP behaviour, kept for tests). */
export interface GeminiAcpWiring {
  /** The resolved `gemini` (throws GeminiNotFound when there is none). */
  path(): Promise<string>
  choose(profileEnv: Record<string, string>): Promise<GeminiTransport>
  baseEnv?: Record<string, string | undefined> | undefined
  clientVersion?: string | undefined
  /** IDX-70: the resolved `agy` for chat-view Antigravity sessions (absent = agy stays terminal-only). */
  agyPath?: (() => Promise<string>) | undefined
  /** IDX-97: model ids saved on the chat's account (typed in the model menu). */
  customModelsFor?: ((sessionId: string) => readonly string[]) | undefined
  /** IDX-238: Labs ▸ Gemini runs commands through IDX, for this chat's project. */
  terminalsAllowed?: ((sessionId: string) => boolean) | undefined
  /** `agy models` for the model picker. */
  agyModels?: ((env?: Readonly<Record<string, string>>) => Promise<{ code: number | null; stdout: string }>) | undefined
}

/** The 'gemini' entry of the host's DriverRegistry: ACP chat by default, the PTY driver (agy) as the terminal fallback. */
export function createGeminiDriverFactory(
  terminals: TerminalService,
  overrides: Partial<Omit<GeminiDriverDeps, 'terminals'>> = {},
  acp?: GeminiAcpWiring,
): DriverFactory {
  const opener: TerminalOpener = terminals
  const terminal: GeminiDriverDeps = { ...overrides, terminals: opener }
  const acpDeps: GeminiAcpDeps = {
    geminiPath: () => (acp ? acp.path() : Promise.reject(new Error('Gemini over ACP is not configured'))),
    baseEnv: acp?.baseEnv ?? process.env,
    clientVersion: acp?.clientVersion,
    profileModelFor: overrides.profileModelFor,
    customModelsFor: acp?.customModelsFor,
  }
  const agyPath = acp?.agyPath
  const agyModels = acp?.agyModels
  const agyDeps: AgyStreamDeps | undefined = agyPath ? {
    agyPath,
    ...(agyModels ? { run: (_f: string, _a: readonly string[], _t: number, env?: Readonly<Record<string, string>>) => agyModels(env) } : {}),
    baseEnv: acp?.baseEnv ?? process.env,
    profileModelFor: overrides.profileModelFor,
  } : undefined
  return (sessionId) => new GeminiSession(sessionId, {
    acp: { ...acpDeps, terminalsAllowed: () => acp?.terminalsAllowed?.(sessionId) === true }, terminal, agy: agyDeps,
    choose: async ({ profileEnv }) => (acp ? acp.choose(profileEnv) : 'terminal'),
  })
}

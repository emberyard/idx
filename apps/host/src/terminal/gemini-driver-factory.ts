import { GeminiDriver, type GeminiDriverDeps, type TerminalOpener } from '@idx/adapter-gemini'
import type { DriverFactory } from '@idx/protocol/driver'
import type { TerminalService } from './terminal-service.js'

/** The 'gemini' entry of the host's DriverRegistry: Gemini sessions run in host-owned PTYs. */
export function createGeminiDriverFactory(
  terminals: TerminalService,
  overrides: Partial<Omit<GeminiDriverDeps, 'terminals'>> = {},
): DriverFactory {
  const opener: TerminalOpener = terminals
  return (sessionId) => new GeminiDriver(sessionId, { ...overrides, terminals: opener })
}

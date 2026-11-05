import { AcpHarnessDriver, type AcpHarnessDeps } from '@idx/acp'
import { OPENCODE_HARNESS } from './opencode-config.js'

export interface OpenCodeDeps extends Omit<AcpHarnessDeps, 'binaryPath'> {
  /** The `opencode` to spawn (host: the resolved path; throws when there is none). */
  opencodePath: () => string | Promise<string>
}

/** IDX-970: an OpenCode chat is the shared ACP harness driver with OpenCode's config. */
export const createOpenCodeDriver = (sessionId: string, deps: OpenCodeDeps): AcpHarnessDriver =>
  new AcpHarnessDriver(sessionId, OPENCODE_HARNESS, { ...deps, binaryPath: deps.opencodePath })

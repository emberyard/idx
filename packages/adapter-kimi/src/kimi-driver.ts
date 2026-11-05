import { AcpHarnessDriver, type AcpHarnessDeps } from '@idx/acp'
import { KIMI_HARNESS } from './kimi-config.js'

export interface KimiDeps extends Omit<AcpHarnessDeps, 'binaryPath'> {
  /** The `kimi` to spawn (host: the resolved path; throws when there is none). */
  kimiPath: () => string | Promise<string>
}

/** IDX-969: a Kimi chat is the shared ACP harness driver with Kimi's config. */
export const createKimiDriver = (sessionId: string, deps: KimiDeps): AcpHarnessDriver =>
  new AcpHarnessDriver(sessionId, KIMI_HARNESS, { ...deps, binaryPath: deps.kimiPath })

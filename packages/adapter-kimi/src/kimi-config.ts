import { KIMI_CLI } from '@idx/protocol/config'
import { PERMISSION_MODE_IDS } from '@idx/protocol/config'
import type { AcpHarnessConfig } from '@idx/acp'
import { kimiContextWindow, readKimiTurnUsage } from './kimi-usage.js'

const VERSION = new RegExp(KIMI_CLI.versionPattern, 'm')
/** `kimi --version` -> "0.20.1", or undefined when the output is not a version line. */
export const parseKimiVersion = (stdout: string): string | undefined => VERSION.exec(stdout)?.[1]

const NOT_SIGNED_IN = /unauthenticated|not (logged|signed) in|please (log|sign) ?in|login required|401|invalid api key|api key (is )?(missing|invalid)/i
const RATE = /rate.?limit|\b429\b|too many requests|quota|insufficient (balance|credit)/i
const NETWORK = /enotfound|econnrefused|econnreset|etimedout|eai_again|fetch failed|network|socket hang up|getaddrinfo/i

export type KimiErrorCode = 'not_signed_in' | 'rate_limit' | 'network'
export function classifyKimiError(message: string): KimiErrorCode | undefined {
  if (NOT_SIGNED_IN.test(message)) return 'not_signed_in'
  if (RATE.test(message)) return 'rate_limit'
  if (NETWORK.test(message)) return 'network'
  return undefined
}
export function kimiFailureText(message: string, bin: string): { text: string; cause: KimiErrorCode | undefined } {
  const cause = classifyKimiError(message)
  const tail = message.trim().slice(0, 300)
  switch (cause) {
    case 'not_signed_in': return { text: KIMI_CLI.signInHint(bin), cause }
    case 'rate_limit': return { text: `Kimi is rate-limiting this account or has no balance left. Wait a minute and send again. (${tail})`, cause }
    case 'network': return { text: `Couldn't reach Kimi. Check your connection and send again. (${tail})`, cause }
    default: return { text: message, cause: undefined }
  }
}

/**
 * IDX-969: Kimi Code on the shared ACP harness base. Every flag below is what kimi 0.20.1 was seen to do (docs/adapters/kimi.md):
 * - models and the Thinking switch are `configOptions` selects (`model`, `thinking`), set with `session/set_config_option`;
 * - modes are a `mode` select (default, plan, auto, yolo); Bypass keeps Kimi in `default` so IDX's Bypass policy (notices, held list) still applies;
 * - `initialize` says `loadSession: true`, so a chat comes back with `session/load`;
 * - a second prompt during a turn was NOT captured, so IDX holds it (the cautious value);
 * - the prompt result and notifications carry a stopReason only: no tokens, cost or context, so no `usage` reader.
 */
export const KIMI_HARNESS: AcpHarnessConfig = {
  kind: 'kimi',
  label: KIMI_CLI.copy.provider,
  clientName: 'idx',
  acpProtocolVersion: KIMI_CLI.acpProtocolVersion,
  args: () => [...KIMI_CLI.acpArgs],
  timing: { handshakeTimeoutMs: KIMI_CLI.handshakeTimeoutMs, killGraceMs: KIMI_CLI.killGraceMs, stopWaitExtraMs: KIMI_CLI.stopWaitExtraMs, quietHintMs: KIMI_CLI.quietHintMs },
  capabilities: { midTurn: 'cancels', interrupt: true, resume: 'session/load', images: true, acceptsContext: true, fork: false },
  models: { from: 'config-option', switchWith: ['session/set_config_option'] },
  modes: {
    via: 'config-option',
    configId: KIMI_CLI.modeConfigId,
    native: Object.fromEntries(PERMISSION_MODE_IDS.flatMap((id) => (KIMI_CLI.modes[id].native !== undefined ? [[id, KIMI_CLI.modes[id].native]] : []))),
    defaultNative: 'default',
    idxAnswers: Object.fromEntries(PERMISSION_MODE_IDS.map((id) => [id, KIMI_CLI.modes[id].approve])) as AcpHarnessConfig['modes']['idxAnswers'],
    unavailable: Object.fromEntries(PERMISSION_MODE_IDS.flatMap((id) => { const d = KIMI_CLI.modes[id].detail; return d !== undefined ? [[id, d]] : [] })),
  },
  // ACP carries no usage on 0.20.1; the session's own log does (kimi-usage.ts). No cost: Kimi reports none and IDX keeps no price table for it.
  usage: {
    afterTurn: (c) => readKimiTurnUsage({ sessionId: c.providerSessionId, startedAt: c.startedAt, model: c.model, contextWindow: (m) => kimiContextWindow(m) }).catch(() => undefined),
  },
  copy: {
    quietHint: KIMI_CLI.quietHint,
    signInHint: KIMI_CLI.signInHint,
    updateHint: KIMI_CLI.updateHint,
    emptyTurn: KIMI_CLI.emptyTurn,
  },
  classifyError: (message, bin) => kimiFailureText(message, bin),
}

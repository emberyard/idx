import { OPENCODE_CLI, PERMISSION_MODE_IDS } from '@idx/protocol/config'
import type { AcpHarnessConfig, HarnessUsage } from '@idx/acp'

const VERSION = new RegExp(OPENCODE_CLI.versionPattern, 'm')
/** `opencode --version` -> "2.2.5", or undefined when the output is not a version line. */
export const parseOpenCodeVersion = (stdout: string): string | undefined => VERSION.exec(stdout)?.[1]

const NOT_SIGNED_IN = /unauthenticated|not (logged|signed) in|please (log|sign) ?in|login required|invalid api key|api key (is )?(missing|invalid|incorrect)|unauthorized|no (api )?key|credentials? (not found|missing)|provider.*not (configured|found)/i
const MODEL_MISSING = /model.*(not found|unknown|does not exist)|unknown model|no such model|model_not_found/i
// IDX-1269: real, 21 Nov 2026 (opencode 1.19.5 on a paid Venice model): "Payment Required: Insufficient USD or Diem balance to complete request".
const RATE = /rate.?limit|\b429\b|too many requests|(?<!disk )quota (?:exceeded|reached|limit)|insufficient (balance|credit)|payment required|insufficient [\w ]{1,20} balance/i
const NETWORK = /enotfound|econnrefused|econnreset|etimedout|eai_again|fetch failed|network|socket hang up|getaddrinfo|unreachable|connection refused/i

export type OpenCodeErrorCode = 'not_signed_in' | 'rate_limit' | 'network' | 'model_missing'
export function classifyOpenCodeError(message: string): OpenCodeErrorCode | undefined {
  if (MODEL_MISSING.test(message)) return 'model_missing'
  if (NOT_SIGNED_IN.test(message)) return 'not_signed_in'
  if (RATE.test(message)) return 'rate_limit'
  if (NETWORK.test(message)) return 'network'
  return undefined
}
export function openCodeFailureText(message: string, _bin: string): { text: string; cause: OpenCodeErrorCode | undefined } {
  const cause = classifyOpenCodeError(message)
  switch (cause) {
    case 'not_signed_in': return { text: OPENCODE_CLI.errors.badKey, cause }
    case 'model_missing': return { text: OPENCODE_CLI.errors.modelMissing, cause }
    case 'rate_limit': return { text: 'The model behind OpenCode is rate-limiting this account or has no balance left. Wait a minute or pick another model, then send again.', cause }
    case 'network': return { text: OPENCODE_CLI.errors.unreachable, cause }
    default: return { text: message.replace(/sk-[A-Za-z0-9_-]+/g, '…').slice(0, 300), cause: undefined }
  }
}

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)

/**
 * IDX-970: OpenCode on the shared ACP harness base. Every flag is what opencode 2.2.5 was seen to do (docs/adapters/opencode.md, fixtures/):
 * - models, effort and modes are `configOptions` selects (`model`, `effort`, `mode`); the full model list arrives as a `config_option_update` after `session/new`;
 * - modes are agents (`build`, `plan`). In its default config OpenCode runs shell and edit tools WITHOUT asking, so IDX starts it with
 *   OPENCODE_CONFIG_CONTENT permission rules (bash and edit "ask") in every mode (it is fixed at process start, and a chat can change mode); the requests then reach IDX like any other CLI's;
 * - `initialize` says `loadSession: true`, so a chat comes back with `session/load`;
 * - `session/cancel` ends the running turn at once with stopReason `cancelled` (seen); a second `session/prompt` DURING a turn is refused ("Session already has an active ACP prompt"); opencode 2.5.1 advertises `initialize._meta.steering.supported` and answers `_session/steering { sessionId, prompt }` with `{ outcome: injected | promptRequired }` (read from the binary, IDX-1811), so a message goes into the running turn; a CLI without that flag gets the message held by IDX;
 * - the prompt result carries tokens and `usage_update` carries the context size and cost (0 on the free models).
 */
export const OPENCODE_HARNESS: AcpHarnessConfig = {
  kind: 'opencode',
  label: OPENCODE_CLI.copy.provider,
  clientName: 'idx',
  acpProtocolVersion: OPENCODE_CLI.acpProtocolVersion,
  args: () => [...OPENCODE_CLI.acpArgs],
  // Every mode, Plan included: the environment is fixed when the process starts, and a chat can change mode later (Plan to Bypass must still reach IDX).
  env: () => ({ [OPENCODE_CLI.permissionEnv]: JSON.stringify(OPENCODE_CLI.askPermissions) }),
  timing: { handshakeTimeoutMs: OPENCODE_CLI.handshakeTimeoutMs, killGraceMs: OPENCODE_CLI.killGraceMs, stopWaitExtraMs: OPENCODE_CLI.stopWaitExtraMs, quietHintMs: OPENCODE_CLI.quietHintMs },
  capabilities: { midTurn: 'steers', steeringMethod: '_session/steering', interrupt: true, resume: 'session/load', images: true, acceptsContext: true, fork: false },
  models: { from: 'config-option', switchWith: ['session/set_config_option'] },
  // IDX-1269: `session/set_config_option {configId: effort, value: high}` was answered with currentValue high on opencode 1.19.5 (21 Nov 2026).
  effort: { configId: OPENCODE_CLI.effortConfigId, levels: OPENCODE_CLI.effortLevels },
  modes: {
    via: 'config-option',
    configId: OPENCODE_CLI.modeConfigId,
    native: Object.fromEntries(PERMISSION_MODE_IDS.flatMap((id) => (OPENCODE_CLI.modes[id].native !== undefined ? [[id, OPENCODE_CLI.modes[id].native]] : []))),
    defaultNative: 'build',
    idxAnswers: Object.fromEntries(PERMISSION_MODE_IDS.map((id) => [id, OPENCODE_CLI.modes[id].approve])) as AcpHarnessConfig['modes']['idxAnswers'],
    unavailable: Object.fromEntries(PERMISSION_MODE_IDS.flatMap((id) => { const d = OPENCODE_CLI.modes[id].detail; return d !== undefined ? [[id, d]] : [] })),
  },
  usage: {
    fromPrompt: (r): HarnessUsage | undefined => {
      const u = r.usage as Record<string, unknown> | undefined
      if (!u || typeof u !== 'object') return undefined
      return { inputTokens: num(u.inputTokens), outputTokens: num(u.outputTokens), cacheReadTokens: num(u.cachedReadTokens), reasoningTokens: num(u.thoughtTokens) }
    },
    fromUpdate: (u): HarnessUsage | undefined => {
      if ((u as { sessionUpdate?: string }).sessionUpdate !== 'usage_update') return undefined
      const x = u as unknown as { used?: unknown; size?: unknown; cost?: { amount?: unknown; currency?: unknown } }
      const cost = x.cost && x.cost.currency === 'USD' ? num(x.cost.amount) : undefined
      const size = num(x.size)
      // A missing or zero window is unknown. Leave it off so the meter stays blank rather than 0%.
      return { contextTokens: num(x.used), ...(size !== undefined && size > 0 ? { contextWindow: size } : {}), ...(cost !== undefined && cost > 0 ? { costUsd: cost } : {}) }
    },
  },
  copy: {
    quietHint: OPENCODE_CLI.quietHint,
    signInHint: OPENCODE_CLI.signInHint,
    updateHint: OPENCODE_CLI.updateHint,
    emptyTurn: OPENCODE_CLI.emptyTurn,
  },
  classifyError: (message, bin) => openCodeFailureText(message, bin),
}

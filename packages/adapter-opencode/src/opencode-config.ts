import { MODELS, OPENCODE_CLI, openCodeFailureKind, openCodeFailureLine, openCodeOwnWords, PERMISSION_MODE_IDS, type OpenCodeFailureKind } from '@idx/protocol/config'
import type { AcpHarnessConfig, HarnessErrorInfo, HarnessUsage } from '@idx/acp'
import { OPENCODE_CHILDREN, openCodeNote, openCodeStep } from './opencode-updates.js'

const VERSION = new RegExp(OPENCODE_CLI.versionPattern, 'm')
/** `opencode --version` -> "2.2.5", or undefined when the output is not a version line. */
export const parseOpenCodeVersion = (stdout: string): string | undefined => VERSION.exec(stdout)?.[1]

export type OpenCodeErrorCode = 'not_signed_in' | 'rate_limit' | 'network' | 'model_missing' | 'server_error' | 'billing_error' | 'context_window'
/** IDX's own failure codes (config-incidents.ts reads them). */
const CODE: Readonly<Record<OpenCodeFailureKind, OpenCodeErrorCode>> = {
  busy: 'server_error', server: 'server_error', service: 'server_error', cut: 'server_error', network: 'network', balance: 'billing_error', allowance: 'billing_error', key: 'not_signed_in', model: 'model_missing', 'too-long': 'context_window',
}
/**
 * ticket 1906: one plain sentence per kind of failure (`OPENCODE_FAILURE` in config, with where the shapes come from). `info` is the JSON-RPC error's `data`
 * (OpenCode 2.6.6 names the kind and the HTTP status there; older versions send only words).
 */
export function openCodeFailureText(message: string, _bin: string, info?: HarnessErrorInfo): { text: string; cause: OpenCodeErrorCode | undefined; refused?: boolean } {
  const kind = openCodeFailureKind(message, info)
  if (kind === 'refusal') return { text: openCodeOwnWords(message) || message.slice(0, 300), cause: undefined, refused: true }
  if (kind) return { text: openCodeFailureLine(kind, message), cause: CODE[kind] }
  const own = openCodeOwnWords(message)
  return { text: own ? OPENCODE_CLI.errors.other(own) : `${OPENCODE_CLI.errors.unknown}\n${message.replace(/sk-[A-Za-z0-9_-]+/g, '…').slice(0, 300)}`, cause: undefined }
}

/** What IDX stores when the person leaves the model to OpenCode. */
const DEFAULT_IDS: ReadonlySet<string> = new Set(['', MODELS.defaultAlias, MODELS.autoAlias])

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
  models: { from: 'config-option', switchWith: ['session/set_config_option'], lateListMs: OPENCODE_CLI.catalogWaitMs, named: (id) => !DEFAULT_IDS.has(id) },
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
    exited: OPENCODE_CLI.exited,
  },
  classifyError: (message, bin, info) => openCodeFailureText(message, bin, info),
  // ticket 1906: questions reach the person only when the client says it can show a form; sub-agents say when they end only when asked to.
  clientCapabilities: { elicitation: { form: {} }, _meta: { 'opencode/child-session-updates': true } },
  keepsFailure: true,
  present: openCodeStep,
  note: openCodeNote,
  children: OPENCODE_CHILDREN,
  wakes: OPENCODE_CLI.wakes,
}

import { AcpHarnessDriver, type AcpHarnessConfig, type AcpHarnessDeps, type HarnessUsage } from '@idx/acp'
import { DSH_CLI } from '@idx/protocol/config'

/**
 * IDX-971: DeepSeek Harness on the shared ACP base. Facts: C = captured from dsh 0.2.2-rc.1 (src/fixtures/dsh-0.2.2-rc.1-handshake.jsonl),
 * D = the harness's own docs (packages/acp/acp/README.md), U = unverified (needs a DeepSeek key; IDX never enters one).
 */

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined)

export const DSH_HARNESS: AcpHarnessConfig = {
  kind: 'dsh',
  label: DSH_CLI.copy.provider,
  clientName: 'idx',
  acpProtocolVersion: DSH_CLI.acpProtocolVersion,
  args: () => [...DSH_CLI.acpArgs],
  timing: { handshakeTimeoutMs: DSH_CLI.handshakeTimeoutMs, killGraceMs: DSH_CLI.killGraceMs, stopWaitExtraMs: DSH_CLI.stopWaitExtraMs, quietHintMs: DSH_CLI.quietHintMs },
  capabilities: {
    // U: a second `session/prompt` while one runs; D: "one prompt at a time per session", so IDX holds the message.
    midTurn: 'cancels',
    // D: `session/cancel` is the prompt-owned cancellation path.
    interrupt: true,
    // C: initialize has no loadSession; it advertises `sessionCapabilities.resume` (`session/resume`), which the base does not call yet.
    resume: 'none',
    // C: promptCapabilities.image is false.
    images: false,
    // C: embeddedContext is false, but the Working rules pack is plain text ahead of the prompt (D: text blocks are concatenated).
    acceptsContext: true,
    fork: false,
  },
  models: {
    // C: a `configOptions` select with category `model`; its values are JSON pairs such as ["deepseek-official","deepseek-v4-flash"].
    from: 'config-option',
    switchWith: ['session/set_config_option'],
  },
  // IDX-1269 (C, set call U): the `reasoning_effort` select of the recorded session/new; set like the model, with session/set_config_option.
  effort: { configId: DSH_CLI.effortConfigId, levels: DSH_CLI.effortLevels },
  modes: {
    // C: `session/new` has no modes block and no mode option. IDX answers permission requests itself.
    via: 'none',
    native: {},
    idxAnswers: { ask: 'none', 'accept-edits': 'edits', plan: 'none', auto: 'none', 'dont-ask': 'none', bypass: 'none' },
    unavailable: {
      plan: DSH_CLI.modeUnavailable.plan,
      auto: DSH_CLI.modeUnavailable.auto,
      'dont-ask': DSH_CLI.modeUnavailable['dont-ask'],
    },
  },
  usage: {
    // D: `usage_update { used, size }` after an assistant message: context occupancy. No token split and no cost over ACP (U for headless --json).
    fromUpdate: (u): HarnessUsage | undefined => {
      if ((u as { sessionUpdate?: string }).sessionUpdate !== 'usage_update') return undefined
      const used = num((u as { used?: unknown }).used)
      const size = num((u as { size?: unknown }).size)
      return used === undefined && size === undefined ? undefined : { contextTokens: used, contextWindow: size }
    },
  },
  copy: {
    quietHint: DSH_CLI.quietHint,
    signInHint: DSH_CLI.signInHint,
    updateHint: DSH_CLI.updateHint,
    emptyTurn: DSH_CLI.copy.emptyTurn,
  },
  classifyError: (message, bin) => {
    // U: the exact wording of a missing-key error is not captured. These words cover the usual ones.
    if (/api[ _-]?key|unauthori[sz]ed|\b401\b|credential/i.test(message)) return { text: DSH_CLI.signInHint(bin), cause: 'not_signed_in' }
    if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|network|fetch failed/i.test(message)) return { text: message, cause: 'network' }
    // IDX-1269: DeepSeek's documented API errors (api-docs.deepseek.com/quick_start/error_codes, read 21 Nov 2026): "429 - Rate Limit Reached", "402 - Insufficient Balance".
    if (/\b429\b|rate.?limit|\b402\b|insufficient balance/i.test(message)) return { text: message, cause: 'rate_limit' }
    return { text: message, cause: undefined }
  },
}

export const createDshDriver = (sessionId: string, deps: AcpHarnessDeps): AcpHarnessDriver => new AcpHarnessDriver(sessionId, DSH_HARNESS, deps)

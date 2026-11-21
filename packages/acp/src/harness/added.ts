import { PERMISSION_MODE_IDS } from '@idx/protocol/config'
import { ACP_COPY, ACP_HARNESS } from '@idx/protocol/config-acp-agents'
import type { AcpHarnessConfig, HarnessUsage } from './config.js'
import { AcpHarnessDriver, type AcpHarnessDeps } from './driver.js'

function num(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined
}

/** Standard ACP usage_update: used, size, optional USD cost. Anything else is left unread. */
function readUsageUpdate(u: Record<string, unknown>): HarnessUsage | undefined {
  if (u.sessionUpdate !== 'usage_update') return undefined
  const costObj = u.cost
  const cost = costObj !== null && typeof costObj === 'object' && (costObj as { currency?: unknown }).currency === 'USD'
    ? num((costObj as { amount?: unknown }).amount)
    : undefined
  const size = num(u.size)
  const used = num(u.used)
  if (used === undefined && size === undefined && (cost === undefined || cost <= 0)) return undefined
  return {
    ...(used !== undefined ? { contextTokens: used } : {}),
    ...(size !== undefined && size > 0 ? { contextWindow: size } : {}),
    ...(cost !== undefined && cost > 0 ? { costUsd: cost } : {}),
  }
}

/** Prompt result usage block, when the agent sends one. Missing numbers stay missing. */
function readPromptUsage(result: Record<string, unknown>): HarnessUsage | undefined {
  const u = result.usage
  if (u === null || typeof u !== 'object') return undefined
  const rec = u as Record<string, unknown>
  const inputTokens = num(rec.inputTokens)
  const outputTokens = num(rec.outputTokens)
  const cacheReadTokens = num(rec.cachedReadTokens)
  const reasoningTokens = num(rec.thoughtTokens)
  if (inputTokens === undefined && outputTokens === undefined && cacheReadTokens === undefined && reasoningTokens === undefined) return undefined
  return { inputTokens, outputTokens, cacheReadTokens, reasoningTokens }
}

/** What the person typed, or what a registry row stored. The command itself is resolved by the host. */
export interface AddedAcpSpec {
  label: string
  args: readonly string[]
  env: Readonly<Record<string, string>>
}

const idxAnswers = Object.fromEntries(
  PERMISSION_MODE_IDS.map((id) => [id, id === 'accept-edits' ? 'edits' : 'none']),
) as AcpHarnessConfig['modes']['idxAnswers']

/** A generic ACP agent. Modes are answered here; the agent is not told to allow everything. */
export function addedAcpHarness(spec: AddedAcpSpec): AcpHarnessConfig {
  return {
    kind: 'acp',
    label: spec.label,
    clientName: 'idx',
    acpProtocolVersion: ACP_HARNESS.acpProtocolVersion,
    args: () => [...spec.args],
    env: () => ({ ...spec.env }),
    timing: {
      handshakeTimeoutMs: ACP_HARNESS.handshakeTimeoutMs,
      killGraceMs: ACP_HARNESS.killGraceMs,
      stopWaitExtraMs: ACP_HARNESS.stopWaitExtraMs,
      quietHintMs: ACP_HARNESS.quietHintMs,
    },
    capabilities: { midTurn: 'cancels', interrupt: true, resume: 'session/load', images: false, acceptsContext: true, fork: false },
    models: { from: 'auto', switchWith: ['session/set_config_option', 'session/set_model'] },
    modes: { via: 'none', native: {}, idxAnswers },
    usage: {
      fromUpdate: (u) => readUsageUpdate(u as unknown as Record<string, unknown>),
      fromPrompt: (r) => readPromptUsage(r as unknown as Record<string, unknown>),
    },
    copy: {
      quietHint: ACP_COPY.quietHint,
      signInHint: ACP_COPY.signInHint,
      updateHint: ACP_COPY.updateHint,
      emptyTurn: ACP_COPY.emptyTurn,
    },
    classifyError: (message) => ({ text: message, cause: undefined }),
    sessionPrefix: 'acp:',
    providerIdIsSessionId: true,
  }
}

export function createAddedAcpDriver(sessionId: string, spec: AddedAcpSpec, deps: AcpHarnessDeps): AcpHarnessDriver {
  return new AcpHarnessDriver(sessionId, addedAcpHarness(spec), deps)
}

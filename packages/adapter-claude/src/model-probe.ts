import type { ModelInfo, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import type { ModelOption } from '@idx/protocol/driver';
import { CLAUDE_SESSION_ENV, PHONE_ACCESS } from '@idx/protocol/config';
import { AsyncQueue } from './async-queue.js';
import { mergeEnv } from './options.js';
import { realQuery, type QueryFn } from './transport.js';

export interface ModelProbeInput {
  claudeExecutable: string;
  /** Any existing folder; nothing is written there. */
  cwd: string;
  baseEnv: Record<string, string | undefined>;
  profileEnv?: Record<string, string> | undefined;
  /** IDX-78: inherited variables the account removes (its LaunchEnv.unset). */
  envUnset?: readonly string[] | undefined;
  clientApp?: string | undefined;
  timeoutMs: number;
  query?: QueryFn | undefined;
}

/** ticket 202: what the CLI says about effort and fast mode for a model; nothing is assumed when it says nothing. */
export const modelExtras = (m: ModelInfo): Pick<ModelOption, 'supportsEffort' | 'effortLevels' | 'supportsFastMode'> => ({
  ...(m.supportsEffort === undefined ? {} : { supportsEffort: m.supportsEffort }),
  ...(m.supportedEffortLevels === undefined ? {} : { effortLevels: m.supportedEffortLevels }),
  ...(m.supportsFastMode === undefined ? {} : { supportsFastMode: m.supportsFastMode }),
});

/** SDK `ModelInfo` → contract `ModelOption` (same mapping as `ClaudeDriver.supportedModels`). */
export function toModelOption(m: ModelInfo): ModelOption {
  return {
    value: m.value, displayName: m.displayName, description: m.description, supportsAutoMode: m.supportsAutoMode === true,
    ...modelExtras(m),
    ...(m.resolvedModel === undefined ? {} : { resolvedModel: m.resolvedModel }),
  };
}

/**
 * The CLI's model list before any session exists (11 Oct open item: the picker had nothing on a cold start).
 * Starts the CLI with a streaming prompt that never sends a message, reads `supportedModels()` from the
 * `initialize` answer, and closes it. No turn runs, so no tokens are spent, and `persistSession: false` keeps
 * the probe out of `~/.claude/projects`. No MCP servers are started (`strictMcpConfig` with none given).
 */
export async function probeClaudeModels(i: ModelProbeInput): Promise<ModelOption[]> {
  return (await probeClaudeAccount(i)).models;
}

/**
 * IDX-78: the same probe, also reading the SDK's `accountInfo()` (email, organization, subscriptionType; a local
 * control request, never a token). Used per account with that account's env.
 */
export async function probeClaudeAccount(i: ModelProbeInput): Promise<{ models: ModelOption[]; account?: Record<string, unknown> | undefined }> {
  const input = new AsyncQueue<SDKUserMessage>();
  const q = (i.query ?? realQuery)({
    prompt: input,
    options: {
      cwd: i.cwd,
      pathToClaudeCodeExecutable: i.claudeExecutable,
      settingSources: ['user'],
      settings: { ...PHONE_ACCESS.startupOverride },
      persistSession: false,
      strictMcpConfig: true,
      mcpServers: {},
      env: probeEnv(i),
    },
  });
  // Drain the message stream so the SDK never blocks on back-pressure; it ends when the query closes.
  const drain = (async () => { try { for await (const _ of q) { /* no turn runs */ } } catch { /* closed */ } })();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`model probe timed out after ${i.timeoutMs} ms`)), i.timeoutMs); });
    const models = await Promise.race([q.supportedModels(), timeout]);
    const account = typeof q.accountInfo === 'function'
      ? await Promise.race([q.accountInfo().then((a) => ({ ...a }) as Record<string, unknown>, () => undefined), timeout.catch(() => undefined)])
      : undefined;
    return { models: models.map(toModelOption), ...(account ? { account } : {}) };
  } finally {
    if (timer) clearTimeout(timer);
    input.close();
    q.close();
    await Promise.race([drain, new Promise((r) => setTimeout(r, 1_000))]);
  }
}

/**
 * IDX-747: one account's plan usage with no turn: the same promptless start as `probeClaudeAccount`, then the SDK's experimental
 * usage call with `skipBehaviors` (no scan of local transcripts). Returns the raw answer; `undefined` when this SDK has no such call
 * (the caller says "Could not check"). Spends no tokens. The probe is closed afterwards.
 */
export async function probeClaudeUsage(i: ModelProbeInput): Promise<unknown> {
  const input = new AsyncQueue<SDKUserMessage>();
  const q = (i.query ?? realQuery)({
    prompt: input,
    options: {
      cwd: i.cwd, pathToClaudeCodeExecutable: i.claudeExecutable, settingSources: ['user'], settings: { ...PHONE_ACCESS.startupOverride },
      persistSession: false, strictMcpConfig: true, mcpServers: {}, env: probeEnv(i),
    },
  });
  const drain = (async () => { try { for await (const _ of q) { /* no turn runs */ } } catch { /* closed */ } })();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`usage read timed out after ${i.timeoutMs} ms`)), i.timeoutMs); });
    const call = q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET;
    if (typeof call !== 'function') return undefined;
    return await Promise.race([call.call(q, { skipBehaviors: true }), timeout]);
  } finally {
    if (timer) clearTimeout(timer);
    input.close();
    q.close();
    await Promise.race([drain, new Promise((r) => setTimeout(r, 1_000))]);
  }
}

/** The probe runs no turn and asks for no transcript: the persistence override (set for real chats) is left off. */
function probeEnv(i: ModelProbeInput): Record<string, string | undefined> {
  const env = mergeEnv(i.baseEnv, i.profileEnv ?? {}, i.clientApp, i.envUnset ?? []);
  delete env[CLAUDE_SESSION_ENV.forcePersistence];
  return env;
}

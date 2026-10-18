import { ClaudeDriver, probeClaudeAccount, probeClaudeModels, type SaveImage } from '@idx/adapter-claude';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { probeGeminiCatalog } from '@idx/adapter-gemini';
import type { AccountProbe, AccountServiceDeps } from './accounts/account-service.js';
import type { LaunchEnv } from './accounts/account-env.js';
import { procContext } from '@idx/protocol/proc';
import { ENV_FAKE_CHECKPOINTS, ENV_FAKE_DRIVER, FAKE_DRIVER_HOLD_PROMPT, FAKE_DRIVER_PERMISSION_PROMPT, GEMINI_CLI } from '@idx/protocol/config';
import { MODELS } from '@idx/protocol/config';
import type { DriverRegistry, ModelOption } from '@idx/protocol/driver';
import { claudeDriverConfig } from './claude-config.js';
import { loginEnvReady } from './env/login-shell.js';
import { FAKE_DEV_COMMANDS, FAKE_DEV_MODELS, FakeDriver } from './sessions/fake-driver.js';

/**
 * The drivers the daemon binary starts with. Gemini is added by subsystem E inside startHost.
 * `IDX_FAKE_DRIVER=1` swaps Claude for the in-memory fake (tests, UI work without a logged-in CLI).
 */
export function defaultDrivers(
  env: Readonly<Record<string, string | undefined>> = process.env,
  /** IDX-46: the resolved `claude` (ClaudeCliService.currentPath), read when each driver is created. */
  opts: { claudeExecutable?: (() => string) | undefined; macAutomationAllowed?: (() => boolean) | undefined; agentProgressSummaries?: (() => boolean) | undefined; saveImage?: SaveImage | undefined } = {},
): DriverRegistry {
  if (env[ENV_FAKE_DRIVER] === '1') {
    return { claude: (sessionId) => Object.assign(new FakeDriver(sessionId, { autoReply: true, permissionPrefix: FAKE_DRIVER_PERMISSION_PROMPT, holdPrefix: FAKE_DRIVER_HOLD_PROMPT, checkpoints: env[ENV_FAKE_CHECKPOINTS] === '1' }), { commands: FAKE_DEV_COMMANDS, models: FAKE_DEV_MODELS }) };
  }
  const cfg = claudeDriverConfig({ env });
  return {
    claude: (sessionId) => new ClaudeDriver({ sessionId, ...cfg, claudeExecutable: opts.claudeExecutable?.() ?? cfg.claudeExecutable, baseEnv: { ...env }, macAutomationAllowed: opts.macAutomationAllowed, agentProgressSummaries: opts.agentProgressSummaries, saveImage: opts.saveImage }),
  };
}

/**
 * Cold-start model list (11 Oct open item): the real CLI's `supportedModels()` with no session, or the fake list
 * under `IDX_FAKE_DRIVER=1`. Uses the process env (the personal profile); a live session of another profile
 * replaces the cache with its own list.
 */
export function defaultModelProbe(
  env: Readonly<Record<string, string | undefined>>,
  ctx: { ensureClaude: () => Promise<string>; cwd: string },
): () => Promise<ModelOption[]> {
  if (env[ENV_FAKE_DRIVER] === '1') return () => Promise.resolve(FAKE_DEV_MODELS);
  const cfg = claudeDriverConfig({ env });
  return async () => { const exe = await ctx.ensureClaude(); return asProbe(() => probeClaudeModels({
    claudeExecutable: exe, cwd: ctx.cwd, baseEnv: { ...env }, clientApp: cfg.clientApp, timeoutMs: MODELS.probeTimeoutMs,
  })); };
}

/**
 * IDX-78: the model list + accountInfo() of one account (its LaunchEnv), with no session and no turn. The fake list
 * under `IDX_FAKE_DRIVER=1`.
 */
export function defaultAccountProbe(
  env: Readonly<Record<string, string | undefined>>,
  ctx: { ensureClaude: () => Promise<string>; cwd: string },
): AccountProbe {
  if (env[ENV_FAKE_DRIVER] === '1') return () => Promise.resolve({ models: FAKE_DEV_MODELS });
  const cfg = claudeDriverConfig({ env });
  return async (launch) => { const exe = await ctx.ensureClaude(); return asProbe(() => probeClaudeAccount({
    claudeExecutable: exe, cwd: ctx.cwd, baseEnv: { ...env }, profileEnv: launch.env, envUnset: launch.unset,
    clientApp: cfg.clientApp, timeoutMs: MODELS.probeTimeoutMs,
  })); };
}

/**
 * IDX-98: one Gemini account's model + mode lists with no chat: `gemini --acp` under the account's env, `initialize`,
 * `session/new` in an empty folder under the data root, then closed. No prompt is sent (no tokens).
 */
export function defaultGeminiProbe(
  env: Readonly<Record<string, string | undefined>>,
  ctx: { geminiPath: () => Promise<string>; dataRoot: string },
): NonNullable<AccountServiceDeps['geminiProbe']> {
  return async (launch: LaunchEnv) => {
    await loginEnvReady(); // IDX-96: the warm-up runs at startup; `{ ...env }` below must be the merged login env
    const cwd = join(ctx.dataRoot, GEMINI_CLI.probeDirName);
    await mkdir(cwd, { recursive: true });
    const r = await asProbe(() => probeGeminiCatalog({
      geminiPath: ctx.geminiPath, cwd, baseEnv: { ...env }, profileEnv: launch.env, envUnset: launch.unset, timeoutMs: MODELS.probeTimeoutMs,
    }));
    return { models: r.models.map((m) => ({ value: m.value, displayName: m.displayName, ...(m.description ? { description: m.description } : {}) })), modes: r.modes };
  };
}

/** IDX-157: a model-list probe is a short-lived CLI labelled `probe` (it exits when the list is read; never a chat). */
function asProbe<T>(fn: () => Promise<T>): Promise<T> { return procContext.run({ kind: 'probe' }, fn); }

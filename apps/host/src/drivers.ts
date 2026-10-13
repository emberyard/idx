import { ClaudeDriver, probeClaudeAccount, probeClaudeModels } from '@idx/adapter-claude';
import type { AccountProbe } from './accounts/account-service.js';
import { ENV_FAKE_DRIVER, FAKE_DRIVER_PERMISSION_PROMPT } from '@idx/protocol/config';
import { MODELS } from '@idx/protocol/config';
import type { DriverRegistry, ModelOption } from '@idx/protocol/driver';
import { claudeDriverConfig } from './claude-config.js';
import { FAKE_DEV_COMMANDS, FAKE_DEV_MODELS, FakeDriver } from './sessions/fake-driver.js';

/**
 * The drivers the daemon binary starts with. Gemini is added by subsystem E inside startHost.
 * `IDX_FAKE_DRIVER=1` swaps Claude for the in-memory fake (tests, UI work without a logged-in CLI).
 */
export function defaultDrivers(
  env: Readonly<Record<string, string | undefined>> = process.env,
  /** IDX-46: the resolved `claude` (ClaudeCliService.currentPath), read when each driver is created. */
  opts: { claudeExecutable?: (() => string) | undefined } = {},
): DriverRegistry {
  if (env[ENV_FAKE_DRIVER] === '1') {
    return { claude: (sessionId) => Object.assign(new FakeDriver(sessionId, { autoReply: true, permissionPrefix: FAKE_DRIVER_PERMISSION_PROMPT }), { commands: FAKE_DEV_COMMANDS, models: FAKE_DEV_MODELS }) };
  }
  const cfg = claudeDriverConfig({ env });
  return {
    claude: (sessionId) => new ClaudeDriver({ sessionId, ...cfg, claudeExecutable: opts.claudeExecutable?.() ?? cfg.claudeExecutable, baseEnv: { ...env } }),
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
  return async () => probeClaudeModels({
    claudeExecutable: await ctx.ensureClaude(), cwd: ctx.cwd, baseEnv: { ...env }, clientApp: cfg.clientApp, timeoutMs: MODELS.probeTimeoutMs,
  });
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
  return async (launch) => probeClaudeAccount({
    claudeExecutable: await ctx.ensureClaude(), cwd: ctx.cwd, baseEnv: { ...env }, profileEnv: launch.env, envUnset: launch.unset,
    clientApp: cfg.clientApp, timeoutMs: MODELS.probeTimeoutMs,
  });
}

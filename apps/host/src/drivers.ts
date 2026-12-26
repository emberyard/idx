import { ClaudeDriver, claudeTitleCall, probeClaudeAccount, probeClaudeModels, probeClaudeUsage, type SaveImage } from '@idx/adapter-claude';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { probeGeminiCatalog } from '@idx/adapter-gemini';
import { probeGrokCatalog } from '@idx/adapter-grok';
import { probeCursorCatalog } from '@idx/adapter-cursor';
import { probeKimiCatalog } from '@idx/adapter-kimi';
import { probeCodexCatalog } from '@idx/adapter-codex';
import { probeOpenCodeCatalog } from '@idx/adapter-opencode';
import { toModelInfo } from './sessions/model-cache.js';
import type { AccountProbe, AccountServiceDeps } from './accounts/account-service.js';
import type { LaunchEnv } from './accounts/account-env.js';
import { procContext } from '@idx/protocol/proc';
import { ENV_FAKE_CHECKPOINTS, ENV_FAKE_DRIVER, FAKE_DRIVER_HOLD_PROMPT, FAKE_DRIVER_PERMISSION_PROMPT, GEMINI_CLI, GROK_CLI, CURSOR_CLI, CODEX_CLI, KIMI_CLI, OPENCODE_CLI, USAGE_SAMPLES, SMART_TITLES } from '@idx/protocol/config';
import { LIMIT_SIM } from '@idx/protocol/config-limit-continue';
import type { SessionKind } from '@idx/protocol/schemas';
import { MODELS } from '@idx/protocol/config';
import type { HeldCategory } from '@idx/protocol/config-bypass';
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
  opts: { claudeExecutable?: (() => string) | undefined; /** IDX-1736: the version of a `claude` path, when the host knows it. */ claudeVersion?: ((path: string) => string | undefined) | undefined; macAutomationAllowed?: (() => boolean) | undefined; agentProgressSummaries?: (() => boolean) | undefined; promptSuggestions?: (() => boolean) | undefined; chrome?: (() => boolean) | undefined; saveImage?: SaveImage | undefined; bypassPolicy?: ((sessionId: string) => { askSecrets: boolean; alwaysAsk: readonly string[]; heldCategories?: readonly HeldCategory[] | undefined; shipHold?: ((tool: string, input: unknown) => string | null) | undefined; shipHoldOnly?: ((tool: string, input: unknown) => string | null) | undefined; selfKillWarn?: ((tool: string, input: unknown) => { kind: string; reason: string } | null) | undefined }) | undefined } = {},
): DriverRegistry {
  if (env[ENV_FAKE_DRIVER] === '1') {
    const holdSteps = Number(env.IDX_FAKE_HOLD_STEPS);
    const fakeOpts = { autoReply: true, permissionPrefix: FAKE_DRIVER_PERMISSION_PROMPT, holdPrefix: FAKE_DRIVER_HOLD_PROMPT, checkpoints: env[ENV_FAKE_CHECKPOINTS] === '1', ...(Number.isInteger(holdSteps) && holdSteps >= 2 ? { holdSteps } : {}), ...(env.IDX_FAKE_HOLD_MATCH ? { holdMatch: env.IDX_FAKE_HOLD_MATCH } : {}) };
    const claude = (sessionId: string) => Object.assign(new FakeDriver(sessionId, fakeOpts), { commands: FAKE_DEV_COMMANDS, models: FAKE_DEV_MODELS });
    // Both flags: every agent is the in-memory fake, so a simulated limit can hand work over without starting a real agent.
    if (env[LIMIT_SIM.env] === '1') {
      const one = (kind: SessionKind) => (sessionId: string) => new FakeDriver(sessionId, { ...fakeOpts, kind });
      return { claude, gemini: one('gemini'), grok: one('grok'), cursor: one('cursor'), codex: one('codex'), kimi: one('kimi'), opencode: one('opencode'), dsh: one('dsh') };
    }
    return { claude };
  }
  const cfg = claudeDriverConfig({ env });
  return {
    claude: (sessionId) => {
      const claudeExecutable = opts.claudeExecutable?.() ?? cfg.claudeExecutable;
      return new ClaudeDriver({ sessionId, ...cfg, claudeExecutable, claudeVersion: () => opts.claudeVersion?.(claudeExecutable), baseEnv: { ...env }, macAutomationAllowed: opts.macAutomationAllowed, agentProgressSummaries: opts.agentProgressSummaries, promptSuggestions: opts.promptSuggestions, chrome: opts.chrome, saveImage: opts.saveImage, bypassPolicy: opts.bypassPolicy === undefined ? undefined : () => opts.bypassPolicy!(sessionId) });
    },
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
 * IDX-1763: one small tool-less Claude call for a chat title, through the person's own signed-in CLI, in an empty scratch folder under the data root.
 * Absent under the fake driver (no real call from a dev or live run).
 */
export function defaultTitleCall(
  env: Readonly<Record<string, string | undefined>>,
  ctx: { ensureClaude: () => Promise<string>; dataRoot: string },
): ((input: string) => Promise<string | null>) | undefined {
  if (env[ENV_FAKE_DRIVER] === '1') return undefined;
  const cfg = claudeDriverConfig({ env });
  return async (prompt) => {
    const exe = await ctx.ensureClaude();
    const cwd = join(ctx.dataRoot, SMART_TITLES.claudeScratchDir);
    await mkdir(cwd, { recursive: true });
    return claudeTitleCall({
      claudeExecutable: exe, cwd, baseEnv: { ...env }, clientApp: cfg.clientApp, model: SMART_TITLES.claudeModel,
      system: SMART_TITLES.claudeSystem, prompt, maxChars: SMART_TITLES.claudeMaxChars, timeoutMs: SMART_TITLES.requestTimeoutMs,
    });
  };
}

/**
 * IDX-747: one Claude account's plan usage with no chat and no turn (the SDK's experimental usage call after a promptless start).
 * Absent under the fake driver: dev and live runs seed their own meters and must not be overwritten by a poll.
 */
export function defaultUsageReader(
  env: Readonly<Record<string, string | undefined>>,
  ctx: { ensureClaude: () => Promise<string>; cwd: string; resolveLaunch: (accountId: string) => Promise<LaunchEnv> },
): ((accountId: string) => Promise<unknown>) | undefined {
  if (env[ENV_FAKE_DRIVER] === '1') return undefined;
  const cfg = claudeDriverConfig({ env });
  return async (accountId) => {
    const launch = await ctx.resolveLaunch(accountId);
    const exe = await ctx.ensureClaude();
    return asProbe(() => probeClaudeUsage({
      claudeExecutable: exe, cwd: ctx.cwd, baseEnv: { ...env }, profileEnv: launch.env, envUnset: launch.unset,
      clientApp: cfg.clientApp, timeoutMs: USAGE_SAMPLES.readTimeoutMs,
    }));
  };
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

/**
 * IDX-532: one Grok account's model list (with each model's effort levels) with no chat and no prompt: `grok agent stdio` under the account's env in an
 * empty folder under the data root, `initialize` + `session/new`, then the process is killed. Lean env as in chats unless the user opted into their Claude setup.
 */
export function defaultGrokProbe(
  env: Readonly<Record<string, string | undefined>>,
  ctx: { grokPath: () => Promise<string>; dataRoot: string; extraEnv: () => Record<string, string>; clientVersion?: string | undefined },
): NonNullable<AccountServiceDeps['grokProbe']> {
  return async (launch: LaunchEnv) => {
    await loginEnvReady();
    const cwd = join(ctx.dataRoot, GROK_CLI.probeDirName);
    await mkdir(cwd, { recursive: true });
    const r = await asProbe(() => probeGrokCatalog({
      grokPath: ctx.grokPath, cwd, baseEnv: { ...env }, profileEnv: launch.env, envUnset: launch.unset, extraEnv: ctx.extraEnv,
      timeoutMs: MODELS.probeTimeoutMs, ...(ctx.clientVersion ? { clientVersion: ctx.clientVersion } : {}),
    }));
    return { models: r.models.map(toModelInfo) };
  };
}

/** IDX-532: the same for one Cursor account: `cursor-agent acp`, `initialize` + `session/new` in an empty folder, killed; no `authenticate`, no prompt. */
export function defaultCursorProbe(
  env: Readonly<Record<string, string | undefined>>,
  ctx: { cursorPath: () => Promise<string>; dataRoot: string; clientVersion?: string | undefined },
): NonNullable<AccountServiceDeps['cursorProbe']> {
  return async (launch: LaunchEnv) => {
    await loginEnvReady();
    const cwd = join(ctx.dataRoot, CURSOR_CLI.probeDirName);
    await mkdir(cwd, { recursive: true });
    const r = await asProbe(() => probeCursorCatalog({
      cursorPath: ctx.cursorPath, cwd, baseEnv: { ...env }, profileEnv: launch.env, envUnset: launch.unset,
      timeoutMs: MODELS.probeTimeoutMs, ...(ctx.clientVersion ? { clientVersion: ctx.clientVersion } : {}),
    }));
    return { models: r.models.map(toModelInfo), modes: r.modes };
  };
}

/** IDX-969: the same for one Kimi account: `kimi acp`, `initialize` + `session/new` in an empty folder, killed; no `authenticate`, no prompt. */
export function defaultKimiProbe(
  env: Readonly<Record<string, string | undefined>>,
  ctx: { kimiPath: () => Promise<string>; dataRoot: string; clientVersion?: string | undefined },
): NonNullable<AccountServiceDeps['kimiProbe']> {
  return async (launch: LaunchEnv) => {
    await loginEnvReady();
    const cwd = join(ctx.dataRoot, KIMI_CLI.probeDirName);
    await mkdir(cwd, { recursive: true });
    const r = await asProbe(() => probeKimiCatalog({
      kimiPath: ctx.kimiPath, cwd, baseEnv: { ...env }, profileEnv: launch.env, envUnset: launch.unset,
      timeoutMs: MODELS.probeTimeoutMs, ...(ctx.clientVersion ? { clientVersion: ctx.clientVersion } : {}),
    }));
    return { models: r.models.map(toModelInfo), modes: r.modes };
  };
}

/** IDX-1167: the same for one Codex account: `codex app-server`, `initialize` + `model/list` in an empty folder, killed; no thread, no sign-in call, no prompt. */
export function defaultCodexProbe(
  env: Readonly<Record<string, string | undefined>>,
  /** `modes` = what the Codex gate allows now (plus `blocked:<kind>` markers), so the Mode menu dims the rest with the reason. */
  ctx: { codexPath: () => Promise<string>; dataRoot: string; clientVersion?: string | undefined; modes?: (() => string[]) | undefined },
): NonNullable<AccountServiceDeps['codexProbe']> {
  return async (launch: LaunchEnv) => {
    await loginEnvReady();
    const cwd = join(ctx.dataRoot, CODEX_CLI.probeDirName);
    await mkdir(cwd, { recursive: true });
    const r = await asProbe(() => probeCodexCatalog({
      codexPath: ctx.codexPath, cwd, baseEnv: { ...env }, profileEnv: launch.env, envUnset: launch.unset,
      timeoutMs: MODELS.probeTimeoutMs, ...(ctx.clientVersion ? { clientVersion: ctx.clientVersion } : {}),
    }));
    return { models: r.models.map(toModelInfo), modes: ctx.modes?.() ?? [] };
  };
}

/** IDX-970: the same for one OpenCode account: `opencode acp`, `initialize` + `session/new` in an empty folder, killed; no `authenticate`, no prompt. */
export function defaultOpenCodeProbe(
  env: Readonly<Record<string, string | undefined>>,
  ctx: { opencodePath: () => Promise<string>; dataRoot: string; clientVersion?: string | undefined },
): NonNullable<AccountServiceDeps['opencodeProbe']> {
  return async (launch: LaunchEnv) => {
    await loginEnvReady();
    const cwd = join(ctx.dataRoot, OPENCODE_CLI.probeDirName);
    await mkdir(cwd, { recursive: true });
    const r = await asProbe(() => probeOpenCodeCatalog({
      opencodePath: ctx.opencodePath, cwd, baseEnv: { ...env }, profileEnv: launch.env, envUnset: launch.unset,
      timeoutMs: MODELS.probeTimeoutMs, ...(ctx.clientVersion ? { clientVersion: ctx.clientVersion } : {}),
    }));
    return { models: r.models.map(toModelInfo), modes: r.modes };
  };
}

/** IDX-157: a model-list probe is a short-lived CLI labelled `probe` (it exits when the list is read; never a chat). */
function asProbe<T>(fn: () => Promise<T>): Promise<T> { return procContext.run({ kind: 'probe' }, fn); }

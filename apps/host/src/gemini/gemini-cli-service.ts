import { execFile } from 'node:child_process';
import { loginEnvReady } from '../env/login-shell.js';
import { homedir } from 'node:os';
import { dirname } from 'node:path';
import { detectGeminiAuth, parseAgyModels, parseAgyVersion, parseGeminiVersion, type GeminiTransport } from '@idx/adapter-gemini';
import { AGY_CHAT, ANTIGRAVITY, GEMINI_CLI } from '@idx/protocol/config';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import type { GeminiCheck } from '@idx/protocol/schemas';
import type { Run } from '../claude/cli-service.js';
import { realIo, resolveCli, type CliSpec, type Resolution, type ResolverIo } from '../claude/cli-resolver.js';
import type { Log } from '../context.js';

const GEMINI_SPEC: CliSpec = { binaryName: GEMINI_CLI.binaryName, envPath: GEMINI_CLI.envPath, candidateDirs: GEMINI_CLI.candidateDirs };
/** Antigravity CLI (`agy`): the chat view for a business sign-in (IDX-70), else the terminal. */
const AGY_SPEC: CliSpec = { binaryName: AGY_CHAT.binaryName, envPath: AGY_CHAT.envPath, candidateDirs: GEMINI_CLI.candidateDirs };

/**
 * IDX-70 terms gate (evidence in AGY_CHAT): agy runs in the chat view only for a profile that declares a business
 * sign-in (or uses agy's ADC enterprise sign-in); a personal Google login stays in the terminal.
 */
export function agyChatAllowed(profileEnv: Readonly<Record<string, string | undefined>>): boolean {
  // Ticket 830: an Antigravity account is a terminal unless it declares a business sign-in or opts in (personal chat switch, off by default).
  // IDX-1705: the chat view is the default; only a stored Off (personalChatOffEnv) keeps a non-business account in the terminal.
  return profileEnv[AGY_CHAT.accountEnv] === AGY_CHAT.businessValue
    || profileEnv[AGY_CHAT.adcEnv] === 'true'
    || (AGY_CHAT.consumerChatAllowed && isAntigravityAccount(profileEnv) && profileEnv[AGY_CHAT.personalChatOffEnv] !== AGY_CHAT.personalChatOffValue);
}

/** IDX-275: the account (an Antigravity kind) asked for the terminal; its env carries the routing marker. */
export function isAntigravityAccount(profileEnv: Readonly<Record<string, string | undefined>>): boolean {
  return profileEnv[ANTIGRAVITY.agentEnv] === ANTIGRAVITY.agentValue;
}

export interface AgyRunResult { code: number | null; stdout: string; stderr: string }
/** `env` (ticket 830): the account's own variables, so an account with its own HOME probes its own sign-in. */
export type AgyRun = (file: string, args: readonly string[], timeoutMs: number, env?: Readonly<Record<string, string>>) => Promise<AgyRunResult>;
/** One-shot agy runs (`--version`, `models`): stdin closed, so a signed-out agy can never wait for a sign-in code. */
/** IDX-96: waits for the merged login env first, so the child never gets launchd's thin PATH. */
export const agyRun: AgyRun = (file, args, timeoutMs, env) => loginEnvReady().then(() => agyRunNow(file, args, timeoutMs, env));
const agyRunNow: AgyRun = (file, args, timeoutMs, extra) =>
  new Promise((resolve) => {
    const env = { ...process.env, ...extra, NO_COLOR: '1', PATH: [dirname(file), process.env.PATH].filter(Boolean).join(':') };
    const child = execFile(file, [...args], { timeout: timeoutMs, killSignal: 'SIGKILL', env }, (err, stdout, stderr) => {
      const e = err as (NodeJS.ErrnoException & { code?: number | string }) | null;
      resolve({ code: e === null ? 0 : typeof e.code === 'number' ? e.code : null, stdout: String(stdout), stderr: String(stderr) });
    });
    child.stdin?.end();
  });

export interface GeminiCliServiceDeps {
  /** Settings ▸ Gemini CLI path (read on every resolve). */
  setting: () => string | undefined;
  env?: Readonly<Record<string, string | undefined>> | undefined;
  home?: string | undefined;
  io?: ResolverIo | undefined;
  run?: Run | undefined;
  log?: Log | undefined;
  /** OS for the CLI search. Omitted keeps the Mac search. The host passes `process.platform`. */
  platform?: string | undefined;
  /** Reads Gemini's settings.json (selected auth type only); injectable for tests. */
  readText?: ((path: string) => Promise<string>) | undefined;
  /** IDX-70: one-shot agy runs (`--version`, `models`); injectable for tests. */
  agyRun?: AgyRun | undefined;
}

/**
 * `gemini` is a `#!/usr/bin/env node` script: run it with its own bin dir first on PATH (nvm and Homebrew keep `node`
 * beside it). A Finder-launched app has launchd's thin PATH, where `env node` fails and the CLI looked "not working".
 */
/** IDX-96: waits for the merged login env first, so the child never gets launchd's thin PATH. */
export const geminiRun: Run = (file, args, timeoutMs) => loginEnvReady().then(() => geminiRunNow(file, args, timeoutMs));
const geminiRunNow: Run = (file, args, timeoutMs) =>
  new Promise((resolve) => {
    const pathSep = process.platform === 'win32' ? ';' : ':';
    const env = { ...process.env, NO_COLOR: '1', PATH: [dirname(file), process.env.PATH].filter(Boolean).join(pathSep) };
    execFile(file, [...args], { timeout: timeoutMs, killSignal: 'SIGKILL', env }, (err, stdout) => {
      const e = err as (NodeJS.ErrnoException & { killed?: boolean; code?: number | string }) | null;
      resolve({
        code: e === null ? 0 : typeof e.code === 'number' ? e.code : null,
        stdout: String(stdout),
        timedOut: e?.killed === true,
        ...(e && typeof e.code !== 'number' ? { error: e.message } : {}),
      });
    });
  });

export function geminiNotFoundError(check: GeminiCheck): RpcError {
  return new RpcError(RpcErrorCode.GeminiNotFound, GEMINI_CLI.notFoundMessage, check);
}

/**
 * IDX-38: finds the `gemini` CLI like ClaudeCliService finds `claude` (setting → $IDX_GEMINI_PATH → login-shell PATH →
 * common dirs incl. every nvm Node), runs the pre-flight (version + sign-in state, no token reads) and decides
 * whether a Gemini chat runs over ACP (chat view) or falls back to the terminal (`agy`).
 */
export class GeminiCliService {
  private cached: { key: string; resolution: Promise<Resolution> } | null = null;
  private readonly verified = new Set<string>();
  private readonly env: Readonly<Record<string, string | undefined>>;
  private readonly home: string;
  private readonly io: ResolverIo;
  private readonly run: Run;

  constructor(private readonly deps: GeminiCliServiceDeps) {
    this.env = deps.env ?? process.env;
    this.home = deps.home ?? homedir();
    this.io = deps.io ?? realIo;
    this.run = deps.run ?? geminiRun;
  }

  invalidate(): void { this.cached = null; }

  resolve(opts: { ignoreSetting?: boolean | undefined; fresh?: boolean | undefined } = {}): Promise<Resolution> {
    const setting = opts.ignoreSetting ? undefined : this.deps.setting()?.trim() || undefined;
    const platform = this.deps.platform;
    if (opts.ignoreSetting) return resolveCli({ home: this.home, env: this.env, setting, io: this.io, ...(platform ? { platform } : {}) }, GEMINI_SPEC);
    const key = setting ?? '';
    if (opts.fresh || !this.cached || this.cached.key !== key) {
      const resolution = resolveCli({ home: this.home, env: this.env, setting, io: this.io, ...(platform ? { platform } : {}) }, GEMINI_SPEC);
      this.cached = { key, resolution };
      void resolution.then((r) => { if (!r.found && this.cached?.resolution === resolution) this.cached = null; },
        () => { if (this.cached?.resolution === resolution) this.cached = null; });
    }
    return this.cached.resolution;
  }

  async agyFound(): Promise<boolean> {
    return (await resolveCli({ home: this.home, env: this.env, io: this.io, ...(this.deps.platform ? { platform: this.deps.platform } : {}) }, AGY_SPEC)).found;
  }

  /** IDX-70: the `agy` to spawn for a chat-view Antigravity session. */
  async agyPath(): Promise<string> {
    const r = await resolveCli({ home: this.home, env: this.env, io: this.io, ...(this.deps.platform ? { platform: this.deps.platform } : {}) }, AGY_SPEC);
    if (r.found) return r.path;
    throw geminiNotFoundError(await this.check({ profileEnv: {} }));
  }

  /** `agy models` for the chat's model picker (no prompt, no sign-in flow). */
  async agyModels(env?: Readonly<Record<string, string>>): Promise<{ code: number | null; stdout: string }> {
    return (this.deps.agyRun ?? agyRun)(await this.agyPath(), AGY_CHAT.modelsArgs, AGY_CHAT.probeTimeoutMs, env);
  }

  /** The working `gemini` to spawn, or null (missing, or `--version` does not answer like Gemini CLI). */
  async usablePath(): Promise<string | null> {
    let r = await this.resolve();
    if (r.found && !(await this.io.isExecutable(r.path))) r = await this.resolve({ fresh: true });
    if (!r.found) return null;
    if (!this.verified.has(r.path)) {
      const ver = await this.run(r.path, GEMINI_CLI.versionArgs, GEMINI_CLI.versionTimeoutMs);
      if (ver.code !== 0 || !parseGeminiVersion(ver.stdout)) { this.invalidate(); return null; }
      this.verified.add(r.path);
    }
    return r.path;
  }

  /** For the ACP driver: the path, or a typed GeminiNotFound (the UI keeps the prompt and offers the fix). */
  async path(): Promise<string> {
    const p = await this.usablePath();
    if (p !== null) return p;
    throw geminiNotFoundError(await this.check({ profileEnv: {} }));
  }

  /** Before a Gemini session is recorded: some way to run it must exist (gemini, or agy in the terminal). */
  async ensure(): Promise<void> {
    if ((await this.usablePath()) !== null || (await this.agyFound())) return;
    throw geminiNotFoundError(await this.check({ profileEnv: {} }));
  }

  /**
   * A Gemini API key in the profile → `gemini` over ACP. Else a business Antigravity sign-in (IDX-70 terms gate) →
   * `agy` in the chat view. Else `gemini` with any other sign-in → ACP. Else Antigravity installed → the terminal.
   * Otherwise ACP, so the chat says plainly how to sign in.
   */
  async choose(profileEnv: Record<string, string>): Promise<GeminiTransport> {
    // IDX-275 / ticket 830: an Antigravity account never uses ACP; stream-json only when it declares business or opted in.
    if (isAntigravityAccount(profileEnv)) return agyChatAllowed(profileEnv) && await this.agyFound() ? 'agy-stream' : 'terminal';
    const path = await this.usablePath();
    const auth = path === null ? null : await detectGeminiAuth({ profileEnv, hostEnv: { ...this.env }, home: this.home, readText: this.deps.readText });
    if (auth?.auth === 'api-key' && (profileEnv[GEMINI_CLI.apiKeyEnv] ?? '') !== '') return 'acp';
    const agy = await this.agyFound();
    if (agy && agyChatAllowed(profileEnv)) return 'agy-stream';
    if (auth && auth.auth !== 'none') return 'acp';
    return agy ? 'terminal' : 'acp';
  }

  /** IDX-70 pre-flight for `agy`: version and sign-in (`agy models` says "Please sign in" without starting one). */
  async agyCheck(profileEnv: Record<string, string>): Promise<GeminiCheck['agy']> {
    const r = await resolveCli({ home: this.home, env: this.env, io: this.io, ...(this.deps.platform ? { platform: this.deps.platform } : {}) }, AGY_SPEC);
    if (!r.found) return undefined;
    const run = this.deps.agyRun ?? agyRun;
    const where = agyChatAllowed(profileEnv) ? 'chat' as const : 'terminal' as const;
    // IDX-275: `agy models` talks to Google. It runs only for a business chat-view profile (the existing IDX-70 route);
    // a terminal-hosted agy (every personal or Antigravity account) gets `--version` only, so Check never calls out.
    const ver = await run(r.path, AGY_CHAT.versionArgs, AGY_CHAT.probeTimeoutMs);
    const version = ver.code === 0 ? parseAgyVersion(ver.stdout) : undefined;
    if (where === 'terminal') return { path: r.path, where, ...(version ? { version } : {}) };
    const models = await run(r.path, AGY_CHAT.modelsArgs, AGY_CHAT.probeTimeoutMs, profileEnv);
    const said = `${models.stdout}\n${models.stderr}`;
    const signedIn = /sign in|signed in|log ?in|authenticat/i.test(said) && parseAgyModels(models.stdout).length === 0 ? false
      : models.code === 0 && parseAgyModels(models.stdout).length > 0 ? true : undefined;
    return { path: r.path, where, ...(version ? { version } : {}), ...(signedIn !== undefined ? { signedIn } : {}) };
  }

  /** Home / Settings pre-flight: found? version? signed in how? Always a fresh lookup. */
  async check(opts: { ignoreSetting?: boolean | undefined; profileEnv: Record<string, string> }): Promise<GeminiCheck> {
    const [r, agy, auth] = await Promise.all([
      this.resolve({ ignoreSetting: opts.ignoreSetting, fresh: true }),
      this.agyCheck(opts.profileEnv),
      detectGeminiAuth({ profileEnv: opts.profileEnv, hostEnv: { ...this.env }, home: this.home, readText: this.deps.readText }),
    ]);
    const agyFound = agy !== undefined;
    const authPart = { auth: auth.auth, ...(auth.detail ? { authDetail: auth.detail } : {}), ...(agy ? { agy } : {}) };
    if (!r.found) {
      return { found: false, agyFound, tried: r.tried, error: GEMINI_CLI.notFoundMessage, ...authPart, ...(r.ignoredPath ? { ignoredPath: r.ignoredPath } : {}) };
    }
    const base = { path: r.path, source: r.source, tried: r.tried, agyFound, ...authPart, ...(r.ignoredPath ? { ignoredPath: r.ignoredPath } : {}) };
    const ver = await this.run(r.path, GEMINI_CLI.versionArgs, GEMINI_CLI.versionTimeoutMs);
    const version = ver.code === 0 ? parseGeminiVersion(ver.stdout) : undefined;
    if (!version) {
      this.verified.delete(r.path);
      const error = `${r.path} is not a working Gemini CLI (\`gemini --version\` ${ver.timedOut ? 'timed out' : `failed${ver.error ? `: ${ver.error}` : ''}`})`;
      this.deps.log?.(`gemini check: ${error}`);
      return { ...base, found: false, error };
    }
    this.verified.add(r.path);
    return { ...base, found: true, version };
  }
}

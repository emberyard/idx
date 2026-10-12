import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { dirname } from 'node:path';
import { detectGeminiAuth, parseGeminiVersion, type GeminiTransport } from '@idx/adapter-gemini';
import { GEMINI_CLI } from '@idx/protocol/config';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import type { GeminiCheck } from '@idx/protocol/schemas';
import type { Run } from '../claude/cli-service.js';
import { realIo, resolveCli, type CliSpec, type Resolution, type ResolverIo } from '../claude/cli-resolver.js';
import type { Log } from '../context.js';

const GEMINI_SPEC: CliSpec = { binaryName: GEMINI_CLI.binaryName, envPath: GEMINI_CLI.envPath, candidateDirs: GEMINI_CLI.candidateDirs };
/** Antigravity CLI: only looked up so a machine without `gemini` can still open Gemini in the terminal. */
const AGY_SPEC: CliSpec = { binaryName: 'agy', envPath: '', candidateDirs: GEMINI_CLI.candidateDirs };

export interface GeminiCliServiceDeps {
  /** Settings ▸ Gemini CLI path (read on every resolve). */
  setting: () => string | undefined;
  env?: Readonly<Record<string, string | undefined>> | undefined;
  home?: string | undefined;
  io?: ResolverIo | undefined;
  run?: Run | undefined;
  log?: Log | undefined;
  /** Reads Gemini's settings.json (selected auth type only); injectable for tests. */
  readText?: ((path: string) => Promise<string>) | undefined;
}

/**
 * `gemini` is a `#!/usr/bin/env node` script: run it with its own bin dir first on PATH (nvm and Homebrew keep `node`
 * beside it). A Finder-launched app has launchd's thin PATH, where `env node` fails and the CLI looked "not working".
 */
export const geminiRun: Run = (file, args, timeoutMs) =>
  new Promise((resolve) => {
    const env = { ...process.env, NO_COLOR: '1', PATH: [dirname(file), process.env.PATH].filter(Boolean).join(':') };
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
    if (opts.ignoreSetting) return resolveCli({ home: this.home, env: this.env, setting, io: this.io }, GEMINI_SPEC);
    const key = setting ?? '';
    if (opts.fresh || !this.cached || this.cached.key !== key) {
      const resolution = resolveCli({ home: this.home, env: this.env, setting, io: this.io }, GEMINI_SPEC);
      this.cached = { key, resolution };
      void resolution.then((r) => { if (!r.found && this.cached?.resolution === resolution) this.cached = null; },
        () => { if (this.cached?.resolution === resolution) this.cached = null; });
    }
    return this.cached.resolution;
  }

  async agyFound(): Promise<boolean> {
    return (await resolveCli({ home: this.home, env: this.env, io: this.io }, AGY_SPEC)).found;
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
   * ACP whenever `gemini` works and some sign-in is configured; the terminal (agy) when gemini has no sign-in but
   * Antigravity is installed; otherwise ACP, so the chat says plainly how to sign in.
   */
  async choose(profileEnv: Record<string, string>): Promise<GeminiTransport> {
    const path = await this.usablePath();
    if (path === null) return (await this.agyFound()) ? 'terminal' : 'acp';
    const auth = await detectGeminiAuth({ profileEnv, hostEnv: { ...this.env }, home: this.home, readText: this.deps.readText });
    if (auth.auth !== 'none') return 'acp';
    return (await this.agyFound()) ? 'terminal' : 'acp';
  }

  /** Home / Settings pre-flight: found? version? signed in how? Always a fresh lookup. */
  async check(opts: { ignoreSetting?: boolean | undefined; profileEnv: Record<string, string> }): Promise<GeminiCheck> {
    const [r, agyFound, auth] = await Promise.all([
      this.resolve({ ignoreSetting: opts.ignoreSetting, fresh: true }),
      this.agyFound(),
      detectGeminiAuth({ profileEnv: opts.profileEnv, hostEnv: { ...this.env }, home: this.home, readText: this.deps.readText }),
    ]);
    const authPart = { auth: auth.auth, ...(auth.detail ? { authDetail: auth.detail } : {}) };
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

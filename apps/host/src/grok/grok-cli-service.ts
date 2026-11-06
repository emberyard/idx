import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { dirname } from 'node:path';
import { detectGrokAuth, parseGrokVersion } from '@idx/adapter-grok';
import { GROK_CLI } from '@idx/protocol/config';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import type { GrokCheck } from '@idx/protocol/schemas';
import type { Run } from '../claude/cli-service.js';
import { realIo, resolveCli, type CliSpec, type Resolution, type ResolverIo } from '../claude/cli-resolver.js';
import type { Log } from '../context.js';
import { loginEnvReady } from '../env/login-shell.js';

const GROK_SPEC: CliSpec = { binaryName: GROK_CLI.binaryName, envPath: GROK_CLI.envPath, candidateDirs: GROK_CLI.candidateDirs };

/** IDX-96: waits for the merged login env first, so the child never gets launchd's thin PATH. Only `--version` runs here; it never reaches the network. */
export const grokRun: Run = (file, args, timeoutMs) => loginEnvReady().then(() => grokRunNow(file, args, timeoutMs));
const grokRunNow: Run = (file, args, timeoutMs) =>
  new Promise((resolve) => {
    const env = { ...process.env, ...GROK_CLI.privacyEnv, NO_COLOR: '1', PATH: [dirname(file), process.env.PATH].filter(Boolean).join(':') };
    const child = execFile(file, [...args], { timeout: timeoutMs, killSignal: 'SIGKILL', env }, (err, stdout) => {
      const e = err as (NodeJS.ErrnoException & { killed?: boolean; code?: number | string }) | null;
      resolve({
        code: e === null ? 0 : typeof e.code === 'number' ? e.code : null,
        stdout: String(stdout),
        timedOut: e?.killed === true,
        ...(e && typeof e.code !== 'number' ? { error: e.message } : {}),
      });
    });
    child.stdin?.end();
  });

export function grokNotFoundError(check: GrokCheck): RpcError {
  return new RpcError(RpcErrorCode.GrokNotFound, GROK_CLI.notFoundMessage, check);
}

export interface GrokCliServiceDeps {
  /** Settings ▸ Grok path (read on every resolve). */
  setting: () => string | undefined;
  env?: Readonly<Record<string, string | undefined>> | undefined;
  home?: string | undefined;
  io?: ResolverIo | undefined;
  run?: Run | undefined;
  log?: Log | undefined;
  /** OS for the CLI search. Omitted keeps the Mac search. The host passes `process.platform`. */
  platform?: string | undefined;
  /** Presence check for the saved login (never opens it); injectable for tests. */
  exists?: ((path: string) => Promise<boolean>) | undefined;
}

/**
 * IDX-458: finds the `grok` CLI like the Claude and Gemini services do (setting, $IDX_GROK_PATH, login-shell PATH, common
 * dirs) and runs the pre-flight: version and sign-in as far as it can be known without opening a credential. IDX never
 * runs the installer and never starts a login: a missing CLI is reported with the install command for the user to run.
 */
export class GrokCliService {
  private cached: { key: string; resolution: Promise<Resolution> } | null = null;
  private readonly verified = new Set<string>();
  private readonly env: Readonly<Record<string, string | undefined>>;
  private readonly home: string;
  private readonly io: ResolverIo;
  private readonly run: Run;

  constructor(private readonly deps: GrokCliServiceDeps) {
    this.env = deps.env ?? process.env;
    this.home = deps.home ?? homedir();
    this.io = deps.io ?? realIo;
    this.run = deps.run ?? grokRun;
  }

  invalidate(): void { this.cached = null; }

  resolve(opts: { ignoreSetting?: boolean | undefined; fresh?: boolean | undefined } = {}): Promise<Resolution> {
    const setting = opts.ignoreSetting ? undefined : this.deps.setting()?.trim() || undefined;
    const platform = this.deps.platform;
    if (opts.ignoreSetting) return resolveCli({ home: this.home, env: this.env, setting, io: this.io, ...(platform ? { platform } : {}) }, GROK_SPEC);
    const key = setting ?? '';
    if (opts.fresh || !this.cached || this.cached.key !== key) {
      const resolution = resolveCli({ home: this.home, env: this.env, setting, io: this.io, ...(platform ? { platform } : {}) }, GROK_SPEC);
      this.cached = { key, resolution };
      void resolution.then((r) => { if (!r.found && this.cached?.resolution === resolution) this.cached = null; },
        () => { if (this.cached?.resolution === resolution) this.cached = null; });
    }
    return this.cached.resolution;
  }

  /** The working `grok` to spawn, or null (missing, or `--version` does not answer like Grok). */
  async usablePath(): Promise<string | null> {
    let r = await this.resolve();
    if (r.found && !(await this.io.isExecutable(r.path))) r = await this.resolve({ fresh: true });
    if (!r.found) return null;
    if (!this.verified.has(r.path)) {
      const ver = await this.run(r.path, GROK_CLI.versionArgs, GROK_CLI.versionTimeoutMs);
      if (ver.code !== 0 || !parseGrokVersion(ver.stdout)) { this.invalidate(); return null; }
      this.verified.add(r.path);
    }
    return r.path;
  }

  /** For the ACP driver: the path, or a typed GrokNotFound (the UI shows the install command). */
  async path(): Promise<string> {
    const p = await this.usablePath();
    if (p !== null) return p;
    throw grokNotFoundError(await this.check({}));
  }

  /** Before a Grok chat is recorded. */
  async ensure(): Promise<void> {
    if ((await this.usablePath()) === null) throw grokNotFoundError(await this.check({}));
  }

  /** Settings / New chat pre-flight: found? version? a saved login or key? Always a fresh lookup. */
  async check(opts: { ignoreSetting?: boolean | undefined; profileEnv?: Record<string, string> | undefined }): Promise<GrokCheck> {
    const [r, auth] = await Promise.all([
      this.resolve({ ignoreSetting: opts.ignoreSetting, fresh: true }),
      detectGrokAuth({ profileEnv: opts.profileEnv, hostEnv: { ...this.env }, home: this.home, exists: this.deps.exists }),
    ]);
    const authPart = { auth: auth.auth, ...(auth.detail ? { authDetail: auth.detail } : {}) };
    if (!r.found) {
      return { found: false, tried: r.tried, error: GROK_CLI.notFoundMessage, ...authPart };
    }
    const base = { path: r.path, source: r.source, tried: r.tried, ...authPart };
    const ver = await this.run(r.path, GROK_CLI.versionArgs, GROK_CLI.versionTimeoutMs);
    const version = ver.code === 0 ? parseGrokVersion(ver.stdout) : undefined;
    if (!version) {
      this.verified.delete(r.path);
      const error = `${r.path} is not a working Grok (\`grok --version\` ${ver.timedOut ? 'timed out' : `failed${ver.error ? `: ${ver.error}` : ''}`})`;
      this.deps.log?.(`grok check: ${error}`);
      return { ...base, found: false, error };
    }
    this.verified.add(r.path);
    return { ...base, found: true, version };
  }
}

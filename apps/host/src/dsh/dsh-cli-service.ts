import { execFile } from 'node:child_process';
import { access } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { parseDshVersion } from '@idx/adapter-dsh';
import { DSH_CLI, expandHome } from '@idx/protocol/config';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import type { DshCheck } from '@idx/protocol/schemas';
import { loginEnvReady } from '../env/login-shell.js';
import { realIo, resolveCli, type CliSpec, type Resolution, type ResolverIo } from '../claude/cli-resolver.js';
import type { Log } from '../context.js';

export interface DshRunResult { code: number | null; stdout: string; timedOut: boolean }
export type DshRun = (file: string, args: readonly string[], timeoutMs: number) => Promise<DshRunResult>;

/** One-shot `dsh --version`. Stdin closed; the harness home is the host's own, nothing is written by `--version`. */
export const dshRun: DshRun = (file, args, timeoutMs) => loginEnvReady().then(() => new Promise((resolve) => {
  const env = { ...process.env, NO_COLOR: '1', PATH: [dirname(file), process.env.PATH].filter(Boolean).join(':') };
  const child = execFile(file, [...args], { timeout: timeoutMs, killSignal: 'SIGKILL', env }, (err, stdout) => {
    const e = err as (NodeJS.ErrnoException & { killed?: boolean; code?: number | string }) | null;
    resolve({ code: e === null ? 0 : typeof e.code === 'number' ? e.code : null, stdout: String(stdout), timedOut: e?.killed === true });
  });
  child.stdin?.end();
}));

export interface DshCliServiceDeps {
  /** Settings dsh path (read on every resolve). */
  setting: () => string | undefined;
  /** Settings switch. Absent = off. */
  enabled: () => boolean;
  env?: Readonly<Record<string, string | undefined>> | undefined;
  home?: string | undefined;
  io?: ResolverIo | undefined;
  run?: DshRun | undefined;
  /** Existence of a file, nothing else (tests). */
  exists?: ((path: string) => Promise<boolean>) | undefined;
  log?: Log | undefined;
  /** OS for the CLI search. Omitted keeps the Mac search. The host passes `process.platform`. */
  platform?: string | undefined;
}

type Found = { path: string; version: string; resolution: Extract<Resolution, { found: true }> };
type Miss = { tried: string[]; error?: string | undefined; ignoredPath?: string | undefined };

export function dshNotFoundError(check: DshCheck): RpcError {
  return new RpcError(RpcErrorCode.DshNotFound, DSH_CLI.notFoundMessage, check);
}

/**
 * IDX-971: finds the DeepSeek Harness binary (`dsh`) and says whether a DeepSeek key is in sight. Only `--version` is run. The key's content is
 * never read: `DEEPSEEK_API_KEY` in the host env, or the credentials file existing under `$DSH_HOME` (default ~/.dsh), counts as "found".
 */
export class DshCliService {
  private cached: Promise<Found | Miss> | null = null;
  private cachedKey = '';
  private lastVersion: string | undefined;
  private readonly env: Readonly<Record<string, string | undefined>>;
  private readonly home: string;
  private readonly io: ResolverIo;
  private readonly run: DshRun;

  constructor(private readonly deps: DshCliServiceDeps) {
    this.env = deps.env ?? process.env;
    this.home = deps.home ?? homedir();
    this.io = deps.io ?? realIo;
    this.run = deps.run ?? dshRun;
  }

  invalidate(): void { this.cached = null; }
  version(): string | undefined { return this.lastVersion; }
  enabled(): boolean { return this.deps.enabled(); }

  private async find(opts: { ignoreSetting?: boolean | undefined }): Promise<Found | Miss> {
    const setting = opts.ignoreSetting ? undefined : this.deps.setting()?.trim() || undefined;
    const spec: CliSpec = { binaryName: DSH_CLI.binaryNames[0]!, envPath: DSH_CLI.envPath, candidateDirs: DSH_CLI.candidateDirs };
    const r = await resolveCli({ home: this.home, env: this.env, setting, io: this.io, ...(this.deps.platform ? { platform: this.deps.platform } : {}) }, spec);
    if (!r.found) return { tried: r.tried, ignoredPath: r.ignoredPath };
    const ver = await this.run(r.path, DSH_CLI.versionArgs, DSH_CLI.versionTimeoutMs);
    const version = ver.code === 0 ? parseDshVersion(ver.stdout) : undefined;
    if (version) { this.lastVersion = version; return { path: r.path, version, resolution: r }; }
    return { tried: r.tried, error: `${r.path} is not a working DeepSeek Harness (\`--version\` ${ver.timedOut ? 'timed out' : 'did not print a version'})` };
  }

  private resolve(opts: { ignoreSetting?: boolean | undefined; fresh?: boolean | undefined } = {}): Promise<Found | Miss> {
    if (opts.ignoreSetting) return this.find(opts);
    const key = this.deps.setting()?.trim() ?? '';
    if (opts.fresh || !this.cached || this.cachedKey !== key) {
      const p = this.find(opts);
      this.cached = p;
      this.cachedKey = key;
      void p.then((r) => { if (!('path' in r) && this.cached === p) this.cached = null; }, () => { if (this.cached === p) this.cached = null; });
    }
    return this.cached!;
  }

  /** A DeepSeek key is in sight: the env variable, or the credentials file existing. Never its content. */
  async keyFound(): Promise<boolean> {
    const k = this.env[DSH_CLI.apiKeyEnv];
    if (k !== undefined && k !== '') return true;
    const dir = this.env[DSH_CLI.homeEnv]?.trim() || expandHome(DSH_CLI.homeDir, this.home);
    const file = join(dir, DSH_CLI.credentialsFile);
    return this.deps.exists ? this.deps.exists(file) : access(file).then(() => true, () => false);
  }

  async usablePath(): Promise<string | null> {
    const r = await this.resolve();
    if ('path' in r && (await this.io.isExecutable(r.path))) return r.path;
    const again = await this.resolve({ fresh: true });
    return 'path' in again ? again.path : null;
  }

  /** For the ACP driver: the path, or a typed DshNotFound (the chat shows the install hint; IDX never runs the installer). */
  async path(): Promise<string> {
    const p = await this.usablePath();
    if (p !== null) return p;
    throw dshNotFoundError(await this.check({}));
  }

  async ensure(): Promise<void> { await this.path(); }

  /** Always a fresh lookup. Runs `--version` only. */
  async check(opts: { ignoreSetting?: boolean | undefined }): Promise<DshCheck> {
    const r = await this.resolve({ ignoreSetting: opts.ignoreSetting, fresh: true });
    const keyFound = await this.keyFound();
    const enabled = this.deps.enabled();
    if (!('path' in r)) return { found: false, tried: r.tried, keyFound, enabled, error: r.error ?? DSH_CLI.notFoundMessage };
    return { found: true, path: r.path, source: r.resolution.source, version: r.version, tried: r.resolution.tried, keyFound, enabled };
  }
}

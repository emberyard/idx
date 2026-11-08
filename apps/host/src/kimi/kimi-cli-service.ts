import { execFile } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { parseKimiVersion, kimiHome } from '@idx/adapter-kimi';
import { KIMI_CLI } from '@idx/protocol/config';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import type { KimiCheck } from '@idx/protocol/schemas';
import { loginEnvReady } from '../env/login-shell.js';
import { realIo, resolveCli, type CliSpec, type Resolution, type ResolverIo } from '../claude/cli-resolver.js';
import type { Log } from '../context.js';

export interface KimiRunResult { code: number | null; stdout: string; timedOut: boolean; error?: string | undefined }
export type KimiRun = (file: string, args: readonly string[], timeoutMs: number, env?: Record<string, string>) => Promise<KimiRunResult>;

/** One-shot Kimi runs (`--version`). Stdin closed: nothing here can wait for input or start a sign-in. IDX never runs `kimi login`. */
export const kimiRun: KimiRun = (file, args, timeoutMs, extra) => loginEnvReady().then(() => new Promise((resolve) => {
  const env = { ...process.env, ...(extra ?? {}), NO_COLOR: '1', NO_OPEN_BROWSER: '1', PATH: [dirname(file), process.env.PATH].filter(Boolean).join(':') };
  const child = execFile(file, [...args], { timeout: timeoutMs, killSignal: 'SIGKILL', env }, (err, stdout) => {
    const e = err as (NodeJS.ErrnoException & { killed?: boolean; code?: number | string }) | null;
    resolve({ code: e === null ? 0 : typeof e.code === 'number' ? e.code : null, stdout: String(stdout), timedOut: e?.killed === true, ...(e && typeof e.code !== 'number' ? { error: e.message } : {}) });
  });
  child.stdin?.end();
}));

export interface KimiCliServiceDeps {
  /** Settings kimi path (read on every resolve). */
  setting: () => string | undefined;
  env?: Readonly<Record<string, string | undefined>> | undefined;
  home?: string | undefined;
  io?: ResolverIo | undefined;
  run?: KimiRun | undefined;
  /** Kimi's data folder for the sign-in check (tests pass a temp one). */
  dataHome?: string | undefined;
  log?: Log | undefined;
  /** OS for the CLI search. Omitted keeps the Mac search. The host passes `process.platform`. */
  platform?: string | undefined;
}

export function kimiNotFoundError(check: KimiCheck): RpcError {
  return new RpcError(RpcErrorCode.KimiNotFound, KIMI_CLI.notFoundMessage, check);
}

type Found = { path: string; version: string; resolution: Extract<Resolution, { found: true }> };

/**
 * IDX-969: finds the Kimi Code CLI (`kimi`). Pre-flight is `--version` plus a presence check of Kimi's own sign-in
 * (a saved login file or a provider key in `config.toml`; the key is never read into IDX). No login, no network.
 */
export class KimiCliService {
  private cached: Promise<Found | { tried: string[]; error?: string | undefined; ignoredPath?: string | undefined }> | null = null;
  private cachedKey = '';
  private readonly env: Readonly<Record<string, string | undefined>>;
  private readonly home: string;
  private readonly io: ResolverIo;
  private readonly run: KimiRun;

  constructor(private readonly deps: KimiCliServiceDeps) {
    this.env = deps.env ?? process.env;
    this.home = deps.home ?? homedir();
    this.io = deps.io ?? realIo;
    this.run = deps.run ?? kimiRun;
  }

  invalidate(): void { this.cached = null; }
  version(): string | undefined { return this.lastVersion; }
  private lastVersion: string | undefined;

  private async find(opts: { ignoreSetting?: boolean | undefined }): Promise<Found | { tried: string[]; error?: string | undefined; ignoredPath?: string | undefined }> {
    const setting = opts.ignoreSetting ? undefined : this.deps.setting()?.trim() || undefined;
    const spec: CliSpec = { binaryName: KIMI_CLI.binaryNames[0]!, envPath: KIMI_CLI.envPath, candidateDirs: KIMI_CLI.candidateDirs };
    const r = await resolveCli({ home: this.home, env: this.env, setting, io: this.io, ...(this.deps.platform ? { platform: this.deps.platform } : {}) }, spec);
    if (!r.found) return { tried: [...new Set(r.tried)], ...(r.ignoredPath ? { ignoredPath: r.ignoredPath } : {}) };
    const ver = await this.run(r.path, KIMI_CLI.versionArgs, KIMI_CLI.versionTimeoutMs);
    const version = ver.code === 0 ? parseKimiVersion(ver.stdout) : undefined;
    if (version) { this.lastVersion = version; return { path: r.path, version, resolution: r }; }
    return { tried: [...new Set(r.tried)], error: `${r.path} is not a working Kimi CLI (\`${basename(r.path)} --version\` ${ver.timedOut ? 'timed out' : 'did not print a version'})` };
  }

  private resolve(opts: { ignoreSetting?: boolean | undefined; fresh?: boolean | undefined } = {}): ReturnType<KimiCliService['find']> {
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

  async usablePath(): Promise<string | null> {
    const r = await this.resolve();
    if ('path' in r && (await this.io.isExecutable(r.path))) return r.path;
    const again = await this.resolve({ fresh: true });
    return 'path' in again ? again.path : null;
  }

  /** For the ACP driver: the path, or a typed KimiNotFound (the chat shows the install hint; IDX never runs the installer). */
  async path(): Promise<string> {
    const p = await this.usablePath();
    if (p !== null) return p;
    throw kimiNotFoundError(await this.check({ profileEnv: {} }));
  }

  async ensure(): Promise<void> { await this.path(); }

  /** Is a login or provider key present in Kimi's own data folder? `undefined` = cannot tell. Presence only; nothing is read into IDX. */
  async signedIn(): Promise<boolean | undefined> {
    const home = this.deps.dataHome ?? kimiHome(this.env);
    try {
      const creds = await readdir(join(home, 'credentials')).catch(() => [] as string[]);
      if (creds.some((f) => f.endsWith('.json'))) return true;
      const toml = await readFile(join(home, 'config.toml'), 'utf8').catch(() => undefined);
      if (toml === undefined) return creds.length === 0 ? false : undefined;
      return /^\s*api_key\s*=\s*"[^"]+"/m.test(toml);
    } catch { return undefined; }
  }

  async check(opts: { ignoreSetting?: boolean | undefined; profileEnv: Record<string, string> }): Promise<KimiCheck> {
    const r = await this.resolve({ ignoreSetting: opts.ignoreSetting, fresh: true });
    if (!('path' in r)) {
      return { found: false, tried: r.tried, error: r.error ?? KIMI_CLI.notFoundMessage, ...(r.ignoredPath ? { ignoredPath: r.ignoredPath } : {}) };
    }
    const binary = basename(r.path);
    const base = { path: r.path, binary, source: r.resolution.source, tried: r.resolution.tried, version: r.version };
    const signedIn = await this.signedIn();
    if (signedIn === undefined) this.deps.log?.('kimi check: could not tell whether Kimi is signed in');
    return { ...base, found: true, ...(signedIn !== undefined ? { signedIn } : {}), ...(signedIn === false ? { signInHint: KIMI_CLI.signInHint(binary) } : {}) };
  }
}

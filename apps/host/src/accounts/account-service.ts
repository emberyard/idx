import { execFile } from 'node:child_process';
import { lstat, mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { detectGeminiAuth } from '@idx/adapter-gemini';
import { ACCOUNTS, ACCOUNT_KIND_INFO, CLAUDE_CLI, DATA_PERMISSIONS, GEMINI_CLI, type AccountKindId } from '@idx/protocol/config';
import type { AccountStatus } from '@idx/protocol/schemas';
import type { Log } from '../context.js';
import type { ProfileService } from '../profiles/profile-service.js';
import { geminiAuthTypeFor, type LaunchEnv } from './account-env.js';

export type EnvRun = (file: string, args: readonly string[], env: Record<string, string>, timeoutMs: number) =>
  Promise<{ code: number | null; stdout: string; timedOut: boolean }>;

export const realEnvRun: EnvRun = (file, args, env, timeoutMs) =>
  new Promise((resolve) => {
    execFile(file, [...args], { timeout: timeoutMs, killSignal: 'SIGKILL', env }, (err, stdout) => {
      const e = err as (NodeJS.ErrnoException & { killed?: boolean; code?: number | string }) | null;
      resolve({ code: e === null ? 0 : typeof e.code === 'number' ? e.code : null, stdout: String(stdout), timedOut: e?.killed === true });
    });
  });

/** The env a child of this account sees: the host env minus the account's `unset`, plus its own vars. */
export function childEnv(base: Readonly<Record<string, string | undefined>>, launch: LaunchEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(base)) if (v !== undefined && !launch.unset.includes(k)) out[k] = v;
  return { ...out, ...launch.env };
}

export interface AccountServiceDeps {
  profiles: ProfileService;
  claudePath(): Promise<string>;
  geminiPath(): Promise<string>;
  env?: Readonly<Record<string, string | undefined>> | undefined;
  home?: string | undefined;
  run?: EnvRun | undefined;
  now(): number;
  log?: Log | undefined;
  /** Reads only Gemini's settings file (the chosen auth type), never a token file. */
  readText?: ((path: string) => Promise<string>) | undefined;
}

/**
 * IDX-68: account status and sign-in, from safe sources only. Claude: `claude auth status --json` run with the
 * account's env (the CLI reads its own login; IDX sees loggedIn / authMethod / email). Gemini: the account's env and
 * the auth type chosen in its Gemini settings file. Metered accounts are checked by their config only, so a status
 * check never calls a cloud API. IDX never opens a token file or a Keychain entry.
 */
export class AccountService {
  constructor(private readonly d: AccountServiceDeps) {}

  private get env(): Readonly<Record<string, string | undefined>> { return this.d.env ?? process.env; }

  /**
   * Makes an account's own CLI folder (0700), shares the user's chat history into it, and for Gemini names the auth
   * type in that folder's own settings file (the only file IDX writes there; never a token). Idempotent.
   */
  async prepareFolder(a: { id: string; kind: AccountKindId; folder: string }): Promise<void> {
    await mkdir(a.folder, { recursive: true, mode: DATA_PERMISSIONS.dirMode });
    const authType = geminiAuthTypeFor(a.kind);
    if (authType !== undefined) await writeSelectedType(join(a.folder, ACCOUNTS.geminiSettingsRelative), authType);
    const home = this.d.home ?? homedir();
    const ownClaude = this.env[ACCOUNTS.env.claudeConfigDir];
    const ownGemini = this.env[ACCOUNTS.env.geminiHome];
    const [userDir, subs] = a.kind === 'claude-subscription'
      ? [ownClaude && ownClaude.trim() !== '' ? ownClaude : join(home, ACCOUNTS.claudeDefaultConfigRelative), ACCOUNTS.claudeSharedSubdirs]
      : [ownGemini && ownGemini.trim() !== '' ? ownGemini : home, ACCOUNTS.geminiSharedSubdirs];
    for (const sub of subs) {
      const target = join(userDir, sub);
      const link = join(a.folder, sub);
      await mkdir(dirname(link), { recursive: true, mode: DATA_PERMISSIONS.dirMode });
      // Only when the user's folder has it and the account has none yet: never replaces anything.
      if (!(await exists(target)) || (await exists(link))) continue;
      await symlink(target, link).catch((e: unknown) => this.d.log?.(`account ${a.id}: could not share ${sub}`, e));
    }
  }

  /** What "Sign in" runs in the terminal: the CLI's own login with this account's non-secret vars. */
  async login(id: string): Promise<{ file: string; args: readonly string[]; assign: Record<string, string>; unset: readonly string[] }> {
    const kind = this.d.profiles.kind(id);
    const info = ACCOUNT_KIND_INFO[kind];
    if (!info.signIn) throw new Error(`${info.label} has no sign-in; it uses the details saved in Settings ▸ Accounts`);
    const launch = await this.d.profiles.resolveLaunch(id);
    // Sign-in kinds set no secrets (folders, flags); extra user variables stay in the PTY env, off the command line.
    const assign = nonSecretAssignments(launch.env);
    return info.provider === 'claude'
      ? { file: await this.d.claudePath(), args: CLAUDE_CLI.loginArgs, assign, unset: launch.unset }
      : { file: await this.d.geminiPath(), args: GEMINI_CLI.signInArgs, assign, unset: launch.unset };
  }

  async status(id: string): Promise<AccountStatus> {
    const base = { id, checkedAt: this.d.now() };
    const kind = this.d.profiles.kind(id);
    const info = ACCOUNT_KIND_INFO[kind];
    let launch: LaunchEnv;
    try {
      launch = await this.d.profiles.resolveLaunch(id);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return { ...base, state: 'incomplete', detail: msg.replace(/^[^:]*: /, '').replace(/\. Finish it in Settings ▸ Accounts\.$/, '') };
    }
    if (info.metered) return { ...base, state: 'configured', detail: meteredDetail(kind, launch.env) };
    if (info.provider === 'claude') return { ...base, ...(await this.claudeStatus(launch)) };
    return { ...base, ...(await this.geminiStatus(launch)) };
  }

  private async claudeStatus(launch: LaunchEnv): Promise<Pick<AccountStatus, 'state' | 'detail'>> {
    let file: string;
    try { file = await this.d.claudePath(); } catch { return { state: 'unknown', detail: CLAUDE_CLI.notFoundMessage }; }
    const r = await (this.d.run ?? realEnvRun)(file, CLAUDE_CLI.authStatusArgs, { ...childEnv(this.env, launch), NO_COLOR: '1' }, CLAUDE_CLI.authTimeoutMs);
    try {
      const j = JSON.parse(r.stdout) as { loggedIn?: unknown; authMethod?: unknown; email?: unknown; subscriptionType?: unknown; orgName?: unknown; apiProvider?: unknown };
      if (j.loggedIn !== true) return { state: 'not-signed-in' };
      const parts = [typeof j.subscriptionType === 'string' ? `Claude ${cap(j.subscriptionType)}` : typeof j.authMethod === 'string' ? describeMethod(j.authMethod) : undefined,
        typeof j.email === 'string' ? j.email : undefined, typeof j.orgName === 'string' ? j.orgName : undefined].filter(Boolean);
      return { state: 'signed-in', ...(parts.length ? { detail: parts.join(' · ') } : {}) };
    } catch {
      return { state: 'unknown', detail: r.timedOut ? '`claude auth status` timed out' : '`claude auth status` gave no answer' };
    }
  }

  private async geminiStatus(launch: LaunchEnv): Promise<Pick<AccountStatus, 'state' | 'detail'>> {
    const hostEnv: Record<string, string | undefined> = {};
    for (const [k, v] of Object.entries(this.env)) if (!launch.unset.includes(k)) hostEnv[k] = v;
    const auth = await detectGeminiAuth({ profileEnv: launch.env, hostEnv, home: this.d.home ?? homedir(), readText: this.d.readText });
    if (auth.auth === 'none') return { state: 'not-signed-in' };
    // Google sign-in tokens are never read: "chosen" is what IDX can know; a chat start confirms it.
    return { state: auth.auth === 'google-login' ? 'configured' : 'signed-in', ...(auth.detail ? { detail: auth.detail } : {}) };
  }
}

/** The account vars that may be written on a command line (folders, flags, ids; never a key). */
export const nonSecretAssignments = (env: Record<string, string>): Record<string, string> =>
  Object.fromEntries(Object.entries(env).filter(([k]) => ACCOUNTS.nonSecretEnv.includes(k)));

/** Sets `security.auth.selectedType` in a settings file IDX owns, keeping anything else the CLI wrote there. */
async function writeSelectedType(file: string, authType: string): Promise<void> {
  let j: Record<string, unknown> = {};
  try { j = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>; } catch { /* absent or unreadable: start fresh */ }
  const security = (typeof j.security === 'object' && j.security !== null ? j.security : {}) as Record<string, unknown>;
  const auth = (typeof security.auth === 'object' && security.auth !== null ? security.auth : {}) as Record<string, unknown>;
  if (auth.selectedType === authType) return;
  await mkdir(dirname(file), { recursive: true, mode: DATA_PERMISSIONS.dirMode });
  await writeFile(file, `${JSON.stringify({ ...j, security: { ...security, auth: { ...auth, selectedType: authType } } }, null, 2)}\n`, { mode: DATA_PERMISSIONS.fileMode });
}

const exists = (p: string): Promise<boolean> => lstat(p).then(() => true, () => false);
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const describeMethod = (m: string): string => (m === 'claude.ai' ? 'Claude subscription' : m === 'api_key' ? 'API key' : m);

function meteredDetail(kind: AccountKindId, env: Record<string, string>): string {
  switch (kind) {
    case 'claude-bedrock': return ['Bedrock', env.AWS_PROFILE ? `profile ${env.AWS_PROFILE}` : env.AWS_BEARER_TOKEN_BEDROCK ? 'Bedrock API key' : 'access keys', env.AWS_REGION].filter(Boolean).join(' · ');
    case 'claude-vertex': return ['Vertex', env.ANTHROPIC_VERTEX_PROJECT_ID, env.CLOUD_ML_REGION].filter(Boolean).join(' · ');
    case 'gemini-vertex': return ['Vertex', env.GOOGLE_CLOUD_PROJECT, env.GOOGLE_CLOUD_LOCATION].filter(Boolean).join(' · ');
    default: return 'API key saved';
  }
}

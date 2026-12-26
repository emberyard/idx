import { execFile } from 'node:child_process';
import { cachedLoginShell, loginEnvReady } from '../env/login-shell.js';
import { lstat, mkdir, readFile, readdir, realpath, stat, symlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { detectGeminiAuth, parseAgyModels } from '@idx/adapter-gemini';
import { revealPath } from '../files/reveal.js';
import { folderExists, folderInUse } from './account-folders.js';
import { carryGeminiRetention } from './gemini-retention.js';
import { ensureRetention, inspectRetention, isShort, repairRetention } from './retention.js';
import { applyGeminiSettings, applyMcp, applyShare, inspectGeminiSettings, inspectShare, itemsOf, pluginSeed, relink as relinkItem, setupGap, syncPlugins, type ShareMode, type ShareProvider, type ShareRow } from './share-setup.js';
import { ACCOUNT_CAPABILITIES, ACCOUNT_REFUSED, ACCOUNT_DIAGNOSE, ACCOUNTS, ACCOUNT_KIND_INFO, AGY_CHAT, ANTIGRAVITY, CLAUDE_CLI, CLI_MARK, CLI_READINESS, CODEX_CLI, CURSOR_CLI, KIMI_CLI, OPENCODE_CLI, GROK_CLI, DSH_CLI, expandHome, cursorBuildIsOld, DATA_PERMISSIONS, GEMINI_CLI, MODELS, UNITS, USAGE_SAMPLES, type AccountKindId, type UsageSampleSource } from '@idx/protocol/config';
import { ACP_OWN_FOLDER_KINDS } from '@idx/protocol/config-acp-agents';
import type { ModelOption } from '@idx/protocol/driver';
import { limitRoomAgain } from '@idx/protocol/limit-view';
import { diagnoseFindings, type DiagnoseFacts, type DiagnoseLinkFact } from '@idx/protocol/account-diagnose';
import type { AccountConfig, AccountDetails, AccountDiagnosis, AccountFolderState, AccountStatus, AccountUsage, ModelInfo, UsageCheck } from '@idx/protocol/schemas';
import type { Log } from '../context.js';
import type { ProfileService } from '../profiles/profile-service.js';
import { customModels, gatewayBase, gatewayUrlProblem, geminiAuthTypeFor, hostOf, isLocalUrl, normalizeBaseUrl, probeHomeBlock, type LaunchEnv } from './account-env.js';
import { clearAnswered, freshUsage, mergeRateLimit, type AccountMetaStore } from './account-meta.js';

/** IDX-78: what one model probe under an account's env reports (models + the SDK's accountInfo()). */
export interface AccountProbeResult { models: ModelOption[]; account?: Record<string, unknown> | undefined }
export type AccountProbe = (launch: LaunchEnv) => Promise<AccountProbeResult>;
export interface AccountModels { models: ModelInfo[]; source: 'cli' | 'configured' | 'acp' | 'cache' | 'none'; detail?: string | undefined; modes?: string[] | undefined; at?: number | undefined; stale?: boolean | undefined; refreshing?: boolean | undefined }
export type AccountInfoShape = import('@idx/protocol/schemas').AccountInfo;
export interface AccountSharing { applicable: boolean; mode: ShareMode; selected: string[]; rows: Array<Omit<ShareRow, 'target'> & { target?: string | undefined }>; note?: string | undefined }
export interface EndpointCheck { ok: boolean; url: string; status?: number | undefined; models: string[]; detail: string }
export type FetchFn = (url: string, init: { method: string; headers: Record<string, string>; redirect: 'manual'; signal: AbortSignal }) =>
  Promise<{ status: number; text(): Promise<string> }>;

/** IDX-274: what one CLI run reported. `stderr`, `elapsedMs` and `spawnError` are what Diagnose and the check messages are made of. */
export interface EnvRunResult {
  code: number | null; stdout: string; stderr?: string | undefined; timedOut: boolean; elapsedMs?: number | undefined;
  /** The CLI could not be started at all (ENOENT, EACCES…). */
  spawnError?: string | undefined;
}
export type EnvRun = (file: string, args: readonly string[], env: Record<string, string>, timeoutMs: number) => Promise<EnvRunResult>;

export const realEnvRun: EnvRun = (file, args, env, timeoutMs) =>
  new Promise((resolve) => {
    const started = Date.now();
    execFile(file, [...args], { timeout: timeoutMs, killSignal: 'SIGKILL', env, maxBuffer: CLAUDE_CLI.outputMaxBytes }, (err, stdout, stderr) => {
      const e = err as (NodeJS.ErrnoException & { killed?: boolean; code?: number | string }) | null;
      resolve({
        code: e === null ? 0 : typeof e.code === 'number' ? e.code : null, stdout: String(stdout), stderr: String(stderr),
        timedOut: e?.killed === true, elapsedMs: Date.now() - started,
        ...(e !== null && typeof e.code === 'string' ? { spawnError: e.code } : {}),
      });
    });
  });

/** IDX-274: a CLI message with anything secret-looking replaced, cut to its last `max` characters. */
export function redactTail(text: string, max: number = CLAUDE_CLI.stderrTailChars): string {
  const clean = text.replace(new RegExp(ACCOUNTS.signIn.secretLike, 'g'), ACCOUNTS.signIn.redacted).trim();
  return clean.length > max ? `…${clean.slice(-max)}` : clean;
}

/** The env a child of this account sees: the host env minus the account's `unset`, plus its own vars. */
export function childEnv(base: Readonly<Record<string, string | undefined>>, launch: LaunchEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(base)) if (v !== undefined && !launch.unset.includes(k)) out[k] = v;
  return { ...out, ...launch.env };
}

export interface AccountServiceDeps {
  profiles: ProfileService;
  /** Ticket 1387: the person switched this agent off; its accounts are never warmed. */
  agentOff?: ((agent: string) => boolean) | undefined;
  claudePath(): Promise<string>;
  /** ticket 1864: the installed `claude --version`, read fresh. Absent or undefined = not known. */
  claudeVersion?: (() => Promise<string | undefined>) | undefined;
  /** ticket 1864: re-reads the built-in Claude account's list when it is old or from another CLI version (it has its own cache). */
  refreshDefaultModels?: (() => Promise<unknown>) | undefined;
  /** ticket 1864: a reading shows room again before the stored reset time. */
  roomAgain?: ((accountId: string) => void) | undefined;
  geminiPath(): Promise<string>;
  /** IDX-459: the Cursor pre-flight (`--version` + `status`, never a login) under the account's env. Absent = Cursor status is unknown. */
  cursorCheck?: ((profileEnv: Record<string, string>) => Promise<{ found: boolean; signedIn?: boolean | undefined; version?: string | undefined; signInHint?: string | undefined; error?: string | undefined }>) | undefined;
  /** IDX-475: the Grok pre-flight (`--version` + saved-login file presence, never starts Grok) under the account's env. Absent = Grok status is unknown. */
  /** IDX-1167: the Codex pre-flight (`--version` + `codex login status`, never a login). Absent = Codex status is unknown. */
  codexCheck?: ((profileEnv: Record<string, string>) => Promise<{ found: boolean; signedIn?: boolean | undefined; tooOld?: boolean | undefined; version?: string | undefined; signInHint?: string | undefined; error?: string | undefined } | undefined>) | undefined;
  /** IDX-969: the Kimi pre-flight (`--version` + a presence check of Kimi's own sign-in, never a login). Absent = Kimi status is unknown. */
  kimiCheck?: ((profileEnv: Record<string, string>) => Promise<{ found: boolean; signedIn?: boolean | undefined; version?: string | undefined; signInHint?: string | undefined; error?: string | undefined }>) | undefined;
  /** IDX-970: the OpenCode pre-flight (`--version` only, never a login). Absent = OpenCode status is unknown. */
  opencodeCheck?: ((profileEnv: Record<string, string>) => Promise<{ found: boolean; signedIn?: boolean | undefined; version?: string | undefined; signInHint?: string | undefined; error?: string | undefined }>) | undefined;
  grokCheck?: ((profileEnv: Record<string, string>) => Promise<{ found: boolean; auth: string; version?: string | undefined; error?: string | undefined }>) | undefined;
  /** IDX-275: the resolved `agy` (throws a plain reason when it is not installed). Absent = Antigravity sign-in is unavailable. */
  agyPath?: (() => Promise<string>) | undefined;
  env?: Readonly<Record<string, string | undefined>> | undefined;
  home?: string | undefined;
  run?: EnvRun | undefined;
  /** Ticket 1389: tests pass 'darwin'; absent = this machine. */
  platform?: string | undefined;
  now(): number;
  log?: Log | undefined;
  /** Reads only Gemini's settings file (the chosen auth type), never a token file. */
  readText?: ((path: string) => Promise<string>) | undefined;
  /** IDX-78: last known plan / usage / model list per account. Absent in tests that don't need it. */
  meta?: AccountMetaStore | undefined;
  /** IDX-747: where every usage reading is also kept as history. Absent in tests that don't need it. */
  samples?: Pick<import('../usage/usage-samples.js').UsageSamples, 'record'> | undefined;
  /** IDX-78: the CLI's model list + accountInfo() under an account's env (no turn runs). Absent = none. */
  probe?: AccountProbe | undefined;
  /** IDX-78: the endpoint "Check" (tests pass a fake). */
  fetch?: FetchFn | undefined;
  /** IDX-1371: the "Show local models when Ollama is running" setting. Absent = on. */
  showLocalModels?: (() => boolean) | undefined;
  /** IDX-1371: where the zero-setup offer looks (tests point it at a loopback stub). Default `ACCOUNTS.custom.localOffer.baseUrl`. */
  localOfferBase?: string | undefined;
  /**
   * IDX-98: a Gemini account's catalog with no chat (`initialize` + `session/new`, no prompt, no tokens) under its env.
   * Absent = Gemini lists are only learnt from running chats.
   */
  geminiProbe?: ((launch: LaunchEnv) => Promise<{ models: ModelInfo[]; modes: string[] }>) | undefined;
  /**
   * IDX-532: a Grok account's catalog with no chat and no prompt (`initialize` + `session/new` in an empty folder, then the process is
   * killed): models with each one's effort levels. Absent = Grok lists are only learnt from running chats.
   */
  grokProbe?: ((launch: LaunchEnv) => Promise<{ models: ModelInfo[] }>) | undefined;
  /** IDX-532: the same for a Cursor account (models + modes). Never sends `authenticate` or a prompt. */
  cursorProbe?: ((launch: LaunchEnv) => Promise<{ models: ModelInfo[]; modes: string[] }>) | undefined;
  /** IDX-1167: the same for a Codex account (`model/list` over `codex app-server`, no thread, no prompt). */
  codexProbe?: ((launch: LaunchEnv) => Promise<{ models: ModelInfo[]; modes: string[] }>) | undefined;
  /** IDX-969: the same for a Kimi account (models + modes from `session/new`). Never sends `authenticate` or a prompt. */
  kimiProbe?: ((launch: LaunchEnv) => Promise<{ models: ModelInfo[]; modes: string[] }>) | undefined;
  /** IDX-970: the same for an OpenCode account (models + modes from `session/new`). Never sends `authenticate` or a prompt. */
  opencodeProbe?: ((launch: LaunchEnv) => Promise<{ models: ModelInfo[]; modes: string[] }>) | undefined;
  /** IDX-1700: puts Venice's own price, privacy and uncensored facts on the `venice/*` rows of an OpenCode list (never stored with the remembered list; a failure returns the list unchanged). */
  veniceJoin?: ((models: readonly ModelInfo[]) => Promise<ModelInfo[]>) | undefined;
  /** IDX-370: when this account's newest real reply (any chat, not a limit message) was written, from the chat store. Absent = unknown. */
  lastAnswerAt?: ((accountId: string, since: number) => number | undefined) | undefined;
  /** IDX-277: Reveal in Finder for a folder (tests pass a recorder). Default: `open -R`. */
  reveal?: ((path: string) => Promise<void>) | undefined;
  /** IDX-274: file existence (tests pass a fake). Default: lstat. */
  exists?: ((path: string) => Promise<boolean>) | undefined;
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
  async prepareFolder(a: { id: string; kind: AccountKindId; folder: string; sharing?: { mode: ShareMode; selected: string[] } | undefined }): Promise<void> {
    await mkdir(a.folder, { recursive: true, mode: DATA_PERMISSIONS.dirMode });
    if ((ACP_OWN_FOLDER_KINDS as readonly string[]).includes(a.kind)) {
      if (a.kind === 'acp-home') {
        await mkdir(join(a.folder, '.config'), { recursive: true, mode: DATA_PERMISSIONS.dirMode });
        await mkdir(join(a.folder, '.local', 'share'), { recursive: true, mode: DATA_PERMISSIONS.dirMode });
      }
      return;
    }
    if (a.kind === 'antigravity-google') { await this.prepareAntigravityHome(a); return; }
    const authType = geminiAuthTypeFor(a.kind);
    // Gemini settings: with Share my setup they are rebuilt from the user's own (IDX-286); otherwise only the sign-in choice is written.
    const geminiShare = a.sharing && ACCOUNTS.share.kinds.includes(a.kind) && ACCOUNT_KIND_INFO[a.kind].provider === 'gemini';
    if (authType !== undefined && !geminiShare) await writeSelectedType(join(a.folder, ACCOUNTS.geminiSettingsRelative), authType);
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
    // Share my setup (ticket 279): links to the user's own config, by reference. Only for a folder the app made.
    if (a.sharing && ACCOUNTS.share.kinds.includes(a.kind)) {
      await applyShare({ provider: ACCOUNT_KIND_INFO[a.kind].provider as ShareProvider, folder: a.folder, sourceRoot: userDir, mode: a.sharing.mode, selected: a.sharing.selected })
        .catch((e: unknown) => this.d.log?.(`account ${a.id}: could not apply Share my setup`, e));
      if (ACCOUNT_KIND_INFO[a.kind].provider === 'claude') {
        // IDX-1418: a settings copy this module made keeps following the plugins you turn on (only ids it has not set itself are added).
        await syncPlugins({ folder: a.folder, sourceRoot: userDir, mode: a.sharing.mode, selected: a.sharing.selected }, 'copy', this.d.now())
          .catch((e: unknown) => this.d.log?.(`account ${a.id}: could not add your plugins`, e));
        await applyMcp({ folder: a.folder, claudeJson: ownClaude && ownClaude.trim() !== '' ? join(ownClaude, ACCOUNTS.share.mcp.sourceFile) : join(home, ACCOUNTS.share.mcp.sourceFile), mode: a.sharing.mode, selected: a.sharing.selected })
          .catch((e: unknown) => this.d.log?.(`account ${a.id}: could not write the shared MCP servers`, e));
      }
      if (geminiShare) {
        await applyGeminiSettings({ folder: a.folder, sourceRoot: userDir, mode: a.sharing.mode, selected: a.sharing.selected, ...(authType !== undefined ? { authType } : {}) })
          .catch((e: unknown) => this.d.log?.(`account ${a.id}: could not copy Gemini settings`, e));
      }
    }
    // IDX-1508: last, so a home whose settings are rebuilt from yours (retention included) is a no-op; any other Gemini home still keeps
    // chats as long as you do (its `.gemini/tmp` is your store).
    if (authType !== undefined) {
      await carryGeminiRetention(join(a.folder, ACCOUNTS.geminiSettingsRelative), join(userDir, ACCOUNTS.geminiSettingsRelative), this.d.now())
        .catch((e: unknown) => this.d.log?.(`account ${a.id}: could not carry Gemini chat retention`, e));
    }
    // IDX-1508: last, after Share my setup had its chance to link or copy your settings. A folder with no settings file gets your chat
    // retention (the shared `projects` store is swept by it); a shorter value in a file of the account's own is reported, never changed.
    if (ACCOUNT_KIND_INFO[a.kind].provider === 'claude') {
      const r = await ensureRetention({ folder: a.folder, sourceRoot: userDir, now: this.d.now() })
        .catch((e: unknown) => { this.d.log?.(`account ${a.id}: could not check chat retention`, e); return undefined; });
      if (r?.action === 'wrote' || r?.action === 'raised') this.d.log?.(`account ${a.id}: chat retention set to ${r.facts?.days ?? '?'} days (${r.action})`);
      if (r?.action === 'short' && r.facts && !this.#retentionWarned.has(a.id)) {
        this.#retentionWarned.add(a.id);
        this.d.log?.(`account ${a.id}: its own settings keep chats ${r.facts.days} days, your setup ${r.facts.yours}; Diagnose offers a Repair`);
      }
    }
  }

  /** IDX-1508: accounts whose shorter retention was already logged this run (once each). */
  readonly #retentionWarned = new Set<string>();

  /** Ticket 282: the version each CLI reports for itself (`--version`), looked up at most every few minutes; undefined when it cannot be run. */
  readonly #versions = new Map<string, { at: number; version: string | undefined }>();
  async info(id: string): Promise<AccountInfoShape> {
    this.#mustExist(id);
    const kind = this.d.profiles.kind(id);
    const meta = ACCOUNT_KIND_INFO[kind];
    const agent = meta.agent === 'antigravity' ? 'antigravity' : meta.provider;
    let version: string | undefined;
    if (agent === 'acp') {
      const models = this.d.meta?.get(id).models;
      const note = this.d.profiles.note(id);
      return { id, agent, usedBy: this.d.profiles.usedBy(id), ...(models && models.list.length > 0 ? { models: { count: models.list.length, listedAt: models.at } } : {}), ...(note ? { note } : {}) };
    }
    const cached = this.#versions.get(agent);
    if (cached && this.d.now() - cached.at < ACCOUNTS.info.versionTtlMs) version = cached.version;
    else {
      const getPath = agent === 'claude' ? this.d.claudePath : agent === 'gemini' ? this.d.geminiPath : this.d.agyPath;
      const args = agent === 'claude' ? CLAUDE_CLI.versionArgs : GEMINI_CLI.versionArgs;
      try {
        const file = getPath ? await getPath() : undefined;
        if (file) {
          const r = await (this.d.run ?? realEnvRun)(file, agent === 'antigravity' ? ['--version'] : args, { ...(this.env as Record<string, string>), NO_COLOR: '1' }, CLAUDE_CLI.versionTimeoutMs);
          version = /\d+\.\d+\.\d+[\w.-]*/.exec(r.stdout)?.[0];
        }
      } catch { /* not installed: Not reported */ }
      this.#versions.set(agent, { at: this.d.now(), version });
    }
    const models = this.d.meta?.get(id).models;
    const note = this.d.profiles.note(id);
    return {
      id, agent, ...(version ? { version } : {}), usedBy: this.d.profiles.usedBy(id),
      ...(models && models.list.length > 0 ? { models: { count: models.list.length, listedAt: models.at } } : {}),
      ...(note ? { note } : {}),
    };
  }

  /** Ticket 279: "What this account inherits": each item as Linked, Own copy, Not shared or Missing at source (nothing is changed). */
  async sharing(id: string): Promise<AccountSharing> {
    this.#mustExist(id);
    const p = this.d.profiles.get(id);
    const cur = this.d.profiles.sharing(id);
    if (!cur || !p.folder) return { applicable: false, mode: ACCOUNTS.share.legacyMode, selected: [], rows: [], note: ACCOUNTS.share.copy.reasonDefaultOnly };
    const claude = p.provider === 'claude';
    const sourceRoot = claude ? this.d.profiles.defaultClaudeDir() : this.d.profiles.defaultGeminiHome();
    const rows = await inspectShare({ provider: claude ? 'claude' : 'gemini', folder: p.folder, sourceRoot, mode: cur.mode, selected: cur.selected });
    if (claude && ACCOUNTS.share.kinds.includes(p.kind ?? 'claude-default')) {
      const seed = await pluginSeed({ sourceRoot, mode: cur.mode, selected: cur.selected });
      rows.push({ ...seed.row, target: p.folder });
      const mcp = await applyMcp({ folder: p.folder, claudeJson: this.d.profiles.defaultClaudeJson(), mode: cur.mode, selected: cur.selected }, false);
      rows.push({ ...mcp.row, target: join(p.folder, ACCOUNTS.share.mcp.file) });
    }
    if (!claude) {
      const row = await inspectGeminiSettings({ folder: p.folder, sourceRoot, mode: cur.mode, selected: cur.selected });
      rows.push({ ...row, target: join(p.folder, ACCOUNTS.geminiSettingsRelative) });
    }
    return { applicable: true, mode: cur.mode, selected: cur.selected, rows };
  }

  async setSharing(id: string, mode: ShareMode, selected: string[]): Promise<AccountSharing> {
    this.#mustExist(id);
    await this.d.profiles.setSharing(id, mode, selected);
    return this.sharing(id);
  }

  /** Ticket 279: put one link back. A file the CLI or the user put there is only replaced when asked, and is kept as a backup. */
  async relinkShare(id: string, item: string, replace: boolean): Promise<AccountSharing> {
    this.#mustExist(id);
    const p = this.d.profiles.get(id);
    const cur = this.d.profiles.sharing(id);
    if (!cur || !p.folder) throw new Error(ACCOUNTS.share.copy.reasonDefaultOnly);
    const claude = p.provider === 'claude';
    await relinkItem({ provider: claude ? 'claude' : 'gemini', folder: p.folder, sourceRoot: claude ? this.d.profiles.defaultClaudeDir() : this.d.profiles.defaultGeminiHome(), mode: cur.mode, selected: cur.selected }, item, replace, this.d.now());
    return this.sharing(id);
  }

  /**
   * IDX-275: an Antigravity account's HOME. Only links to the user's own git/ssh/config and shared agy skills are made
   * (never the agy login or conversations, never the Library/Keychains folder: not sharing them IS the isolation).
   */
  private async prepareAntigravityHome(a: { id: string; folder: string }): Promise<void> {
    const home = this.d.home ?? homedir();
    for (const rel of ANTIGRAVITY.sharedFromHome) {
      const target = join(home, rel);
      const link = join(a.folder, rel);
      await mkdir(dirname(link), { recursive: true, mode: DATA_PERMISSIONS.dirMode });
      if (!(await exists(target)) || (await exists(link))) continue;
      await symlink(target, link).catch((e: unknown) => this.d.log?.(`account ${a.id}: could not share ${rel}`, e));
    }
  }

  /**
   * What "Sign in" runs in the terminal: the CLI's own login with this account's non-secret vars. IDX-78: `logout` =
   * the CLI's own sign-out (`claude auth logout`) instead; Gemini has no sign-out command, so it is refused.
   */
  async login(id: string, logout = false): Promise<{ file: string; args: readonly string[]; assign: Record<string, string>; unset: readonly string[]; cwd: string }> {
    this.#mustExist(id);
    const kind = this.d.profiles.kind(id);
    const info = ACCOUNT_KIND_INFO[kind];
    if (info.agent === 'cursor') throw new Error(CURSOR_CLI.signInHint('cursor-agent')); // IDX-459: IDX never starts a Cursor sign-in
    if (info.agent === 'kimi') throw new Error(KIMI_CLI.signInHint('kimi')); // IDX-969: IDX never starts a Kimi sign-in
    if (info.agent === 'codex') throw new Error(CODEX_CLI.signInHint('codex')); // IDX-1167: IDX never starts a Codex sign-in (the owner runs `codex login` in a terminal)
    if (info.agent === 'opencode') throw new Error(OPENCODE_CLI.signInHint('opencode')); // IDX-970: IDX never starts an OpenCode sign-in
    if (!info.signIn) throw new Error(`${info.label} has no sign-in; it uses the details saved in Settings ▸ Agents and accounts`);
    if (info.agent === 'antigravity') {
      if (logout) throw new Error('Sign out inside agy (its own /logout); IDX does not do it for you');
      if (!this.d.agyPath) throw new Error(ANTIGRAVITY.copy.notFound);
      const launch = await this.d.profiles.resolveLaunch(id);
      // agy's own first-run login in IDX's terminal: no arguments, nothing typed for the user.
      // Like the others, it runs in the account's own folder, never in a project (a project's .env would be loaded).
      return { file: await this.d.agyPath(), args: [], assign: nonSecretAssignments(launch.env), unset: launch.unset, cwd: this.d.profiles.folder(id) ?? this.d.home ?? homedir() };
    }
    if (logout && info.provider !== 'claude') throw new Error('The Gemini CLI has no sign-out command; use Switch account to sign in again');
    const launch = await this.d.profiles.resolveLaunch(id);
    // Sign-in kinds set no secrets (folders, flags); extra user variables stay in the PTY env, off the command line.
    const assign = nonSecretAssignments(launch.env);
    // IDX-274: the sign-in runs in the account's own folder (else home), never in a project: its .env would be loaded.
    const cwd = this.d.profiles.folder(id) ?? this.d.home ?? homedir();
    return info.provider === 'claude'
      ? { file: await this.d.claudePath(), args: logout ? CLAUDE_CLI.logoutArgs : CLAUDE_CLI.loginArgs, assign, unset: launch.unset, cwd }
      : { file: await this.d.geminiPath(), args: GEMINI_CLI.signInArgs, assign, unset: launch.unset, cwd };
  }

  /** `patient`: Retry after a timeout, and the check after a finished sign-in, wait longer (CLAUDE_CLI.authRetryTimeoutMs). */
  async status(id: string, patient = false): Promise<AccountStatus> {
    const st = await this.#status(id, patient);
    // IDX-274: the last check survives a reload ("Checked 12:03"); details are kept separately.
    const { details: _details, ...rest } = st;
    this.d.meta?.patch(id, { status: rest });
    this.d.profiles.markChecked(id, st.checkedAt);
    return st;
  }

  /** IDX-274: the last check of every account that still exists. */
  lastStatus(): AccountStatus[] {
    if (!this.d.meta) return [];
    const ids = new Set(this.d.profiles.list().map((p) => p.id));
    return Object.entries(this.d.meta.all()).flatMap(([id, e]) => (ids.has(id) && e.status ? [{ ...e.status, id }] : []));
  }

  /** IDX-274: a tab or a button for an account that was removed says so, in words, instead of "Unknown profile: <id>". */
  #mustExist(id: string): void {
    if (!this.d.profiles.exists(id)) throw new Error(ACCOUNTS.copy.accountRemoved);
  }

  /** ticket 1864: DeepSeek Harness has only its own key (env or credentials file, existence only). Nothing else signs it in. */
  private async dshStatus(launch: LaunchEnv): Promise<Pick<AccountStatus, 'state' | 'detail'>> {
    await loginEnvReady();
    const env: Record<string, string | undefined> = { ...childEnv(this.env, launch) };
    const dir = env[DSH_CLI.homeEnv]?.trim() || expandHome(DSH_CLI.homeDir, this.d.home ?? homedir());
    const found = (env[DSH_CLI.apiKeyEnv] ?? '') !== '' || (await this.#exists(join(dir, DSH_CLI.credentialsFile)));
    return found ? { state: 'configured', detail: DSH_CLI.settings.keyFound } : { state: 'unknown', detail: DSH_CLI.settings.couldNotCheck };
  }

  async #status(id: string, patient: boolean): Promise<AccountStatus> {
    this.#mustExist(id);
    const base = { id, checkedAt: this.d.now() };
    const kind = this.d.profiles.kind(id);
    const info = ACCOUNT_KIND_INFO[kind];
    let launch: LaunchEnv;
    try {
      launch = await this.d.profiles.resolveLaunch(id);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return { ...base, state: 'incomplete', detail: msg.replace(/^[^:]*: /, '').replace(/\. Finish it in Settings ▸ Agents and accounts\.$/, '') };
    }
    if (kind === 'claude-custom') {
      const p = this.d.profiles.get(id);
      const details = customDetails(p.config ?? {}, p.metered === true);
      return { ...base, state: 'configured', detail: [details.plan, details.endpoint].filter(Boolean).join(' · '), details: this.remember(id, details) };
    }
    if (info.metered) {
      const details = meteredDetails(kind, launch.env);
      return { ...base, state: 'configured', detail: meteredDetail(kind, launch.env), details: this.remember(id, details) };
    }
    if (info.agent === 'antigravity') return { ...base, ...(await this.antigravityStatus(id, kind)) };
    // IDX-458: IDX never starts Grok to ask; Settings ▸ Grok runs the version and saved-login check (grok.check).
    if (info.agent === 'grok') {
      // IDX-475: the same version + saved-login-file check Settings runs (never starts Grok, never opens the token).
      const g = await this.d.grokCheck?.(launch.env).catch(() => undefined);
      if (!g) return { ...base, state: 'unknown', detail: CLI_READINESS.accountDetail.grokSignedOut };
      if (!g.found) return { ...base, state: 'incomplete', detail: g.error ?? GROK_CLI.notFoundMessage, problem: 'cli-missing' };
      if (g.auth === 'none') return { ...base, state: 'not-signed-in', detail: CLI_READINESS.accountDetail.grokSignedOut };
      return { ...base, state: 'signed-in', detail: ['Grok', g.version].filter(Boolean).join(' ') };
    }
    if (info.agent === 'cursor') {
      // IDX-459: `--version` + `status` only; the sign-in itself is the user's, in a terminal.
      const c = await this.d.cursorCheck?.(launch.env).catch(() => undefined);
      if (!c) return { ...base, state: 'unknown', detail: 'Could not check Cursor' };
      if (!c.found) return { ...base, state: 'incomplete', detail: c.error ?? CURSOR_CLI.notFoundMessage, problem: 'cli-missing' };
      if (c.signedIn === false) return { ...base, state: 'not-signed-in', detail: c.signInHint ?? CURSOR_CLI.signInHint('cursor-agent') };
      // IDX-475: an old build is said once, with the update command to run by hand (never run for you).
      if (cursorBuildIsOld(c.version)) return { ...base, state: c.signedIn === true ? 'signed-in' : 'unknown', detail: CLI_READINESS.accountDetail.cursorOldBuild(c.version!) };
      return { ...base, state: c.signedIn === true ? 'signed-in' : 'unknown', detail: ['Cursor', c.version].filter(Boolean).join(' ') };
    }
    if (info.agent === 'codex') {
      // IDX-1167: `--version` + `codex login status` (exit 0 = signed in); the sign-in itself is the owner's, in a terminal.
      const k = await this.d.codexCheck?.(launch.env).catch(() => undefined);
      if (!k) return { ...base, state: 'unknown', detail: 'Could not check Codex' };
      if (!k.found) return { ...base, state: 'incomplete', detail: k.error ?? CODEX_CLI.notFoundMessage, problem: 'cli-missing' };
      if (k.tooOld === true) return { ...base, state: 'incomplete', detail: k.error ?? CODEX_CLI.tooOldHint(k.version, CODEX_CLI.minVersion), problem: 'cli-missing' };
      if (k.signedIn === false) return { ...base, state: 'not-signed-in', detail: k.signInHint ?? CODEX_CLI.signInHint('codex') };
      return { ...base, state: k.signedIn === true ? 'signed-in' : 'unknown', detail: ['Codex', k.version].filter(Boolean).join(' ') };
    }
    if (info.agent === 'kimi') {
      // IDX-969: `--version` + a presence check of Kimi's own sign-in; the sign-in itself is the user's, in a terminal.
      const k = await this.d.kimiCheck?.(launch.env).catch(() => undefined);
      if (!k) return { ...base, state: 'unknown', detail: 'Could not check Kimi' };
      if (!k.found) return { ...base, state: 'incomplete', detail: k.error ?? KIMI_CLI.notFoundMessage, problem: 'cli-missing' };
      if (k.signedIn === false) return { ...base, state: 'not-signed-in', detail: k.signInHint ?? KIMI_CLI.signInHint('kimi') };
      return { ...base, state: k.signedIn === true ? 'signed-in' : 'unknown', detail: ['Kimi', k.version].filter(Boolean).join(' ') };
    }
    if (info.agent === 'opencode') {
      // IDX-970: `--version` only; a provider key is the user's, added with `opencode auth` in a terminal.
      const k = await this.d.opencodeCheck?.(launch.env).catch(() => undefined);
      if (!k) return { ...base, state: 'unknown', detail: 'Could not check OpenCode' };
      if (!k.found) return { ...base, state: 'incomplete', detail: k.error ?? OPENCODE_CLI.notFoundMessage, problem: 'cli-missing' };
      if (k.signedIn === false) return { ...base, state: 'not-signed-in', detail: k.signInHint ?? OPENCODE_CLI.signInHint('opencode') };
      return { ...base, state: 'signed-in', detail: ['OpenCode', k.version].filter(Boolean).join(' ') }; // found and working; OpenCode's free models need no sign-in
    }
    if (info.agent === 'dsh') return { ...base, ...(await this.dshStatus(launch)) };
    const st = info.provider === 'claude' ? await this.claudeStatus(launch, patient) : await this.geminiStatus(launch, kind);
    return { ...base, ...st, ...(st.details ? { details: this.remember(id, st.details) } : {}) };
  }

  /**
   * IDX-275 Check, local only (no agy run, no network, no token read). Says "signed in" only when the account's own
   * folder holds the saved-login file agy writes (size > 0, expiry unknown); otherwise it says it cannot tell.
   */
  private async antigravityStatus(id: string, kind: AccountKindId): Promise<{ state: AccountStatus['state']; detail: string; details?: AccountDetails }> {
    const cfg = this.d.profiles.get(id).config ?? {};
    const email = typeof cfg.googleEmail === 'string' && cfg.googleEmail.trim() !== '' ? cfg.googleEmail.trim() : undefined;
    const type = cfg.googleAccountType === 'workspace' ? 'Workspace' : cfg.googleAccountType === 'personal' ? 'Personal' : undefined;
    const details: AccountDetails = { authMethod: 'Google sign-in', ...(type ? { plan: type } : {}), ...(email ? { email } : {}) };
    const folder = this.d.profiles.folder(id);
    if (kind === 'antigravity-google' && folder !== undefined) {
      const saved = await stat(join(folder, ANTIGRAVITY.tokenFileRelative)).then((x) => x.isFile() && x.size > 0, () => false);
      if (saved) return { state: 'signed-in', detail: ANTIGRAVITY.copy.signedInFolder, details };
      return { state: 'unknown', detail: ANTIGRAVITY.copy.noSignInFile, details };
    }
    return { state: 'unknown', detail: ANTIGRAVITY.copy.unknownCheck, details };
  }

  /** Merges what a check or the CLI just said into the last known details (newer fields win). */
  private remember(id: string, d: AccountDetails): AccountDetails {
    if (!this.d.meta) return d;
    const merged = { ...(this.d.meta.get(id).details ?? {}), ...d, updatedAt: this.d.now() };
    this.d.meta.patch(id, { details: merged });
    return merged;
  }

  /** IDX-78: the SDK's accountInfo() for an account (from a chat start or a model probe): plan, email, organization. */
  recordAccountInfo(id: string, info: Record<string, unknown>): AccountDetails {
    const str = (k: string): string | undefined => (typeof info[k] === 'string' && (info[k] as string).trim() !== '' ? (info[k] as string).trim() : undefined);
    const plan = str('subscriptionType');
    const d: AccountDetails = {
      ...(plan ? { plan: planName(plan) } : {}),
      ...(str('email') ? { email: str('email') } : {}),
      ...(str('organization') ? { organization: str('organization') } : {}),
      ...(str('apiProvider') ? { apiProvider: str('apiProvider') } : {}),
      ...(str('tokenSource') && !plan ? { authMethod: describeMethod(str('tokenSource')!) } : {}),
    };
    return this.remember(id, d);
  }

  /** IDX-78: a rate_limit_event's info for this account; returns the merged usage (persisted) or undefined. */
  recordUsage(id: string, info: unknown): AccountUsage | undefined {
    return this.#record(id, info, 'chat-event');
  }

  /**
   * IDX-747: a reading the host asked for (the SDK usage call, via Re-check or the poll). Merged by the same rule as a chat's event; the
   * figures, the check (ok, source, time) and the history rows are all stored. Returns the merged usage.
   */
  recordReading(id: string, info: unknown): AccountUsage | undefined {
    return this.#record(id, info, 'sdk-usage');
  }

  #record(id: string, info: unknown, source: UsageSampleSource): AccountUsage | undefined {
    const now = this.d.now();
    const prev = this.d.meta?.get(id).usage;
    const merged = mergeRateLimit(prev, id, info, now, { reading: source === 'sdk-usage' });
    // A reading that says nothing usable (a poll with no windows) still proves the account was asked: its check moves, its figures stay.
    const base = merged ?? (source === 'sdk-usage' ? prev : undefined);
    if (!base) return undefined;
    const next: AccountUsage = { ...base, check: { at: now, source, basis: 'measured', ok: true } };
    if (this.d.meta) this.d.meta.patch(id, { usage: next });
    this.d.samples?.record(id, next.windows, source, now);
    if (limitRoomAgain(prev, next, now)) this.d.roomAgain?.(id);
    return next;
  }

  /**
   * IDX-747: a reading failed. The last figures stay (never 0, never blanked); only the check says when it failed and why, in plain words.
   * With no figures yet the account still gets an (empty) usage so "Could not check" has somewhere to show.
   */
  recordCheckFailure(id: string, source: UsageSampleSource, kind: string, nextAt?: number, messageOverride?: string): AccountUsage {
    const now = this.d.now();
    const prev = this.d.meta?.get(id).usage;
    const message = messageOverride ?? USAGE_SAMPLES.copy.failure[kind] ?? USAGE_SAMPLES.copy.failure.failed!;
    const check: UsageCheck = { at: now, source, basis: 'measured', ok: false, failure: { kind, message }, ...(nextAt !== undefined ? { nextAt } : {}) };
    const next: AccountUsage = prev ? { ...prev, check } : { accountId: id, windows: [], check, updatedAt: now };
    if (this.d.meta) this.d.meta.patch(id, { usage: next });
    return next;
  }

  /** IDX-747: the stored usage of one account (with its check), or undefined. */
  usageOf(id: string): AccountUsage | undefined { return this.d.meta?.get(id).usage; }

  /** IDX-747: when the next automatic reading is due (shown as "next check"). */
  recordNextCheck(id: string, nextAt: number | undefined): AccountUsage | undefined {
    const prev = this.d.meta?.get(id).usage;
    if (!prev?.check) return undefined;
    const { nextAt: _old, ...rest } = prev.check;
    const next: AccountUsage = { ...prev, check: { ...rest, ...(nextAt !== undefined ? { nextAt } : {}) } };
    if (this.d.meta) this.d.meta.patch(id, { usage: next });
    return next;
  }

  /** IDX-370: the account answered at `at`: ends older rejections, stored. Returns the new usage, or undefined when nothing changed. */
  recordAnswered(id: string, at: number): AccountUsage | undefined {
    const prev = this.d.meta?.get(id).usage;
    let next = prev ? clearAnswered(prev, at) : undefined;
    // Ticket 1649: a real reply after the CLI refused this account proves it works again.
    const base = next ?? prev;
    if (base?.check?.failure?.kind === ACCOUNT_REFUSED.kind && at > base.check.at) {
      const { failure: _gone, ...check } = base.check;
      next = { ...base, check: { ...check, ok: true } };
    }
    if (next && this.d.meta) this.d.meta.patch(id, { usage: next });
    return next;
  }

  /**
   * Ticket 1649: the account's CLI refused it (a turn failed with the CLI's own "can't use your subscription" words). The figures stay; the
   * check says it failed and keeps those words, so the account shows as not usable instead of "N% left" until a later reply or reading.
   */
  recordRefused(id: string, reason: string): AccountUsage {
    return this.recordCheckFailure(id, 'chat-event', ACCOUNT_REFUSED.kind, undefined, reason.replace(/\s+/g, ' ').trim().slice(0, ACCOUNT_REFUSED.keepChars));
  }

  /** When each account's stored replies were last searched for a reply after its refusal. Live replies arrive through `recordAnswered`; only a reply read back later (a terminal chat) needs another look. */
  readonly #searched = new Map<string, { since: number; at: number }>();

  #answeredSince(id: string, u: AccountUsage): number | undefined {
    const refused = u.windows.filter((w) => w.status === 'rejected').map((w) => w.statusAt ?? u.updatedAt);
    if (refused.length === 0 && u.status !== 'rejected') return undefined;
    const since = refused.length > 0 ? Math.min(...refused) : u.updatedAt;
    const last = this.#searched.get(id);
    if (last?.since === since && this.d.now() - last.at < USAGE_SAMPLES.focusRefreshAfterMs) return undefined;
    this.#searched.set(id, { since, at: this.d.now() });
    return this.d.lastAnswerAt?.(id, since);
  }

  /** IDX-78: every account's last known usage (accounts that still exist only). */
  usage(): AccountUsage[] {
    if (!this.d.meta) return [];
    const ids = new Set(this.d.profiles.list().map((p) => p.id));
    return Object.entries(this.d.meta.all()).flatMap(([id, e]) => {
      if (!ids.has(id) || !e.usage) return [];
      // IDX-370: expire on load. A verdict older than the account's newest good reply is not standing (Home shows this with no chat).
      const answered = this.#answeredSince(id, e.usage);
      const settled = answered !== undefined ? this.recordAnswered(id, answered) ?? e.usage : e.usage;
      return [freshUsage(settled, this.d.now())];
    });
  }

  /** IDX-78: a removed account's remembered plan / usage / models go too. */
  forget(id: string): void {
    this.d.meta?.remove(id);
  }

  /**
   * IDX-277: the folder tied to an account, as facts: it exists or not, a CLI may be using it, and the plain-words warnings
   * (all allowed): the same signed-in identity in two accounts, or the default setup already signed in as this account.
   * Identity is what each CLI reported at its last Check (email, plus organization when both have one); never read from a login file.
   */
  async folderState(id: string): Promise<AccountFolderState> {
    this.#mustExist(id);
    const me = this.d.profiles.get(id);
    const folder = me.folder;
    const warnings: AccountFolderState['warnings'] = [];
    const exists = folder !== undefined && await folderExists(folder);
    const inUse = folder !== undefined && exists && await folderInUse(me.provider, folder);
    if (inUse) warnings.push({ kind: 'in-use', text: ACCOUNTS.folder.copy.inUse });
    const mine = this.d.meta?.get(id).details;
    const email = mine?.email?.trim().toLowerCase();
    if (email) {
      for (const other of this.d.profiles.list()) {
        if (other.id === id || other.provider !== me.provider) continue;
        const o = this.d.meta?.get(other.id).details;
        if (o?.email?.trim().toLowerCase() !== email) continue;
        if (mine?.organization && o.organization && mine.organization !== o.organization) continue;
        const isDefault = other.provider !== 'acp' && other.id === ACCOUNTS.defaultIds[other.provider];
        warnings.push({ kind: isDefault ? 'same-as-default' : 'same-identity', text: isDefault ? ACCOUNTS.folder.copy.sameAsDefault(other.label) : ACCOUNTS.folder.copy.sameIdentity(other.label) });
      }
    }
    return { id, ...(folder ? { path: folder } : {}), exists, inUse, warnings };
  }

  /** IDX-277: Reveal in Finder for the account's folder; says so in words when it is not on disk. */
  async revealFolder(id: string): Promise<void> {
    this.#mustExist(id);
    const folder = this.d.profiles.get(id).folder;
    if (folder === undefined || !(await folderExists(folder))) throw new Error(ACCOUNTS.folder.copy.missing);
    await (this.d.reveal ?? ((p: string) => revealPath({ path: p, app: 'finder' })))(folder);
  }

  /** IDX-277: Reveal in Finder for a leftover folder (only one on the list). */
  async revealRetired(path: string): Promise<void> {
    if (!this.d.profiles.isRetired(path)) throw new Error(ACCOUNTS.folder.copy.refusedUnknown);
    if (!(await folderExists(path))) throw new Error(ACCOUNTS.folder.copy.missing);
    await (this.d.reveal ?? ((p: string) => revealPath({ path: p, app: 'finder' })))(path);
  }

  /** IDX-78: last known details per account (for the chat header / chip before a check ran in this window). */
  details(id: string): AccountDetails | undefined {
    return this.d.meta?.get(id).details;
  }

  /** IDX-78: a model list a running CLI reported for this account (Claude supportedModels / Gemini ACP). */
  recordModels(id: string, list: ModelInfo[], source: 'cli' | 'acp', modes?: readonly string[], cliVersion?: string): void {
    if (list.length === 0 || !this.d.meta) return;
    const prev = this.d.meta.get(id).models;
    const keep = modes && modes.length > 0 ? [...modes] : prev?.modes;
    // IDX-532: a running chat's capture has no version of its own; the probe's stays until a probe (or a chat) says otherwise.
    const version = cliVersion ?? prev?.cliVersion;
    this.d.meta.patch(id, { models: { list, source, at: this.d.now(), v: ACCOUNTS.usage.modelsSchema, ...(keep ? { modes: keep } : {}), ...(version ? { cliVersion: version } : {}) } });
    this.#versionStale.delete(id);
    this.#lastProbe.delete(id);
  }

  /** IDX-98: an account's sign-in changed: its remembered list may belong to the old one. */
  forgetModels(id: string): void {
    if (this.d.meta?.get(id).models) this.d.meta.patch(id, { models: undefined });
  }

  /** IDX-98: one probe per account at a time (a second caller shares it). */
  readonly #probing = new Map<string, Promise<void>>();

  /** Ticket 1389: the launch env for a list or status process; refuses (nothing started) when the account's own HOME would hide the login keychain on macOS. */
  async #probeLaunch(id: string, opts?: { prepare?: boolean }): Promise<LaunchEnv> {
    const launch = await this.d.profiles.resolveLaunch(id, opts);
    const why = probeHomeBlock(this.env, launch, this.d.platform ?? process.platform, this.d.profiles.kind(id));
    if (why !== undefined) throw new Error(why);
    return launch;
  }

  /** Runs `fn` once per account at a time; failures are logged, never thrown. */
  #refresh(id: string, fn: () => Promise<void>): Promise<void> {
    const running = this.#probing.get(id);
    if (running) return running;
    const p = Promise.resolve().then(fn).catch((e: unknown) => { this.d.log?.(`account ${id}: model list probe failed`, e); })
      .finally(() => { this.#probing.delete(id); });
    this.#probing.set(id, p);
    return p;
  }

  /** IDX-532: accounts whose remembered Grok / Cursor list was taken with another CLI version (it is refreshed, and marked stale until then). */
  readonly #versionStale = new Set<string>();
  /** IDX-532: how the last promptless probe of a Grok / Cursor account ended: when, and why it failed (or that the CLI really lists nothing). */
  readonly #lastProbe = new Map<string, { at: number; error?: string | undefined; empty?: boolean | undefined }>();

  /** IDX-532: can this Grok / Cursor account be probed now? Found and signed in (checked with the CLI's own `--version` / status, never a login). */
  async #cliState(id: string, agent: 'grok' | 'cursor' | 'kimi' | 'opencode' | 'codex'): Promise<{ ok: boolean; version?: string | undefined; reason?: string | undefined }> {
    const launch = await this.#probeLaunch(id);
    if (agent === 'grok') {
      const g = await this.d.grokCheck?.(launch.env).catch(() => undefined);
      if (!g) return { ok: true };
      if (!g.found) return { ok: false, reason: g.error ?? GROK_CLI.notFoundMessage };
      if (g.auth === 'none') return { ok: false, version: g.version, reason: CLI_READINESS.accountDetail.grokSignedOut };
      return { ok: true, version: g.version };
    }
    if (agent === 'codex') {
      const k = await this.d.codexCheck?.(launch.env).catch(() => undefined);
      if (!k) return { ok: true };
      if (!k.found) return { ok: false, reason: k.error ?? CODEX_CLI.notFoundMessage };
      if (k.tooOld === true) return { ok: false, version: k.version, reason: k.error ?? CODEX_CLI.tooOldHint(k.version, CODEX_CLI.minVersion) };
      if (k.signedIn === false) return { ok: false, version: k.version, reason: k.signInHint ?? CODEX_CLI.signInHint('codex') };
      return { ok: true, version: k.version };
    }
    if (agent === 'kimi') {
      const k = await this.d.kimiCheck?.(launch.env).catch(() => undefined);
      if (!k) return { ok: true };
      if (!k.found) return { ok: false, reason: k.error ?? KIMI_CLI.notFoundMessage };
      if (k.signedIn === false) return { ok: false, version: k.version, reason: k.signInHint ?? KIMI_CLI.signInHint('kimi') };
      return { ok: true, version: k.version };
    }
    if (agent === 'opencode') {
      const k = await this.d.opencodeCheck?.(launch.env).catch(() => undefined);
      if (!k) return { ok: true };
      if (!k.found) return { ok: false, reason: k.error ?? OPENCODE_CLI.notFoundMessage };
      if (k.signedIn === false) return { ok: false, version: k.version, reason: k.signInHint ?? OPENCODE_CLI.signInHint('opencode') };
      return { ok: true, version: k.version };
    }
    const c = await this.d.cursorCheck?.(launch.env).catch(() => undefined);
    if (!c) return { ok: true };
    if (!c.found) return { ok: false, reason: c.error ?? CURSOR_CLI.notFoundMessage };
    if (c.signedIn === false) return { ok: false, version: c.version, reason: c.signInHint ?? CURSOR_CLI.signInHint('cursor-agent') };
    return { ok: true, version: c.version };
  }

  /**
   * IDX-532: one promptless catalog probe for a Grok / Cursor account (`initialize` + `session/new` in an empty folder, process killed).
   * Skipped (with the reason kept) when the CLI is missing or signed out. Failures are kept as words for the picker, never thrown.
   */
  #probeAgent(id: string, agent: 'grok' | 'cursor' | 'kimi' | 'opencode' | 'codex'): Promise<void> {
    return this.#refresh(id, async () => {
      const probe = this.#probeOf(agent);
      if (!probe) return;
      try {
        const state = await this.#cliState(id, agent);
        if (!state.ok) { this.#lastProbe.set(id, { at: this.d.now(), error: state.reason }); return; }
        const r = await probe(await this.#probeLaunch(id));
        const modes = (r as { modes?: string[] }).modes;
        if (r.models.length === 0) { this.#lastProbe.set(id, { at: this.d.now(), empty: true }); return; }
        this.recordModels(id, r.models, 'acp', modes, state.version);
      } catch (e) {
        this.#lastProbe.set(id, { at: this.d.now(), error: e instanceof Error ? e.message : String(e) });
        throw e;
      }
    });
  }

  #probeOf(agent: 'grok' | 'cursor' | 'kimi' | 'opencode' | 'codex'): AccountServiceDeps['grokProbe'] | AccountServiceDeps['cursorProbe'] {
    return agent === 'grok' ? this.d.grokProbe : agent === 'codex' ? this.d.codexProbe : agent === 'kimi' ? this.d.kimiProbe : agent === 'opencode' ? this.d.opencodeProbe : this.d.cursorProbe;
  }

  /** IDX-532: a failed probe is not repeated for every menu open. */
  #probeDue(id: string): boolean {
    const l = this.#lastProbe.get(id);
    return l === undefined || this.d.now() - l.at >= MODELS.probeRetryMs;
  }

  /**
   * IDX-532: the Grok / Cursor answer for the picker. A remembered list answers at once (marked `stale` when it is older than the
   * time-to-live or came from another CLI version, with a refresh started in the background and `refreshing` set); with nothing
   * remembered this waits for the promptless probe (the menu shows "Loading models…"), and says why when it fails.
   */
  async #agentModels(id: string, agent: 'grok' | 'cursor' | 'kimi' | 'opencode' | 'codex' | 'dsh', probing = true): Promise<AccountModels> {
    const got = await this.#agentModelsRaw(id, agent, probing);
    if (agent !== 'opencode' || !this.d.veniceJoin || got.models.length === 0) return got;
    return { ...got, models: await this.d.veniceJoin(got.models).catch(() => got.models) };
  }

  async #agentModelsRaw(id: string, agent: 'grok' | 'cursor' | 'kimi' | 'opencode' | 'codex' | 'dsh', probing = true): Promise<AccountModels> {
    const probed = agent === 'dsh' ? undefined : agent;
    const probe = probed === undefined ? undefined : this.#probeOf(probed);
    const name = agent === 'grok' ? 'Grok' : agent === 'codex' ? 'Codex' : agent === 'kimi' ? 'Kimi' : agent === 'opencode' ? 'OpenCode' : agent === 'dsh' ? 'DeepSeek Harness' : 'Cursor';
    // IDX-1270: only a list this agent reported counts; a Claude list ('cli') recorded on this account by the old fall-through is ignored.
    const read = () => { const m = this.d.meta?.get(id).models; return m?.source === 'acp' ? m : undefined; };
    const answer = (c: NonNullable<ReturnType<typeof read>>): AccountModels => {
      const fresh = c.v === ACCOUNTS.usage.modelsSchema && this.d.now() - c.at < ACCOUNTS.usage.modelsTtlMs && !this.#versionStale.has(id);
      if (probing && !fresh && probe && probed && !this.#probing.has(id) && this.#probeDue(id)) void this.#probeAgent(id, probed);
      const refreshing = this.#probing.has(id);
      const error = this.#lastProbe.get(id)?.error;
      return {
        models: c.list, source: 'acp', ...(c.modes ? { modes: c.modes } : {}), at: c.at,
        ...(fresh ? {} : { stale: true }), ...(refreshing ? { refreshing: true } : {}),
        ...(!fresh && !refreshing && error ? { detail: error } : {}),
      };
    };
    const cached = read();
    if (cached) return answer(cached);
    // Ticket 1389: opening a menu never starts the CLI; the list comes from the background refresh or an explicit Refresh.
    if (!probing) return { models: [], source: 'none', ...(this.#probing.has(id) ? { refreshing: true } : {}), detail: this.#lastProbe.get(id)?.error ?? `${name} lists its models in the background` };
    if (!probe || !probed) return { models: [], source: 'none', detail: agent === 'grok' ? `${name} lists its models when a chat starts` : `${name} lists its models once a chat is open` };
    await this.#probeAgent(id, probed).catch(() => undefined);
    const after = read();
    if (after) return answer(after);
    const last = this.#lastProbe.get(id);
    if (last?.empty) return { models: [], source: 'acp' }; // the CLI answered and truly lists none
    return { models: [], source: 'none', detail: last?.error ?? `${name} did not list its models` };
  }

  /** IDX-98: true while an account's catalog probe runs. */
  probing(id: string): boolean { return this.#probing.has(id); }

  #probeGemini(id: string): Promise<void> {
    return this.#refresh(id, async () => {
      const probe = this.d.geminiProbe;
      if (!probe) return;
      const r = await probe(await this.#probeLaunch(id));
      this.recordModels(id, r.models, 'acp', r.modes);
    });
  }

  #probeClaude(id: string): Promise<void> {
    return this.#refresh(id, async () => {
      const probe = this.d.probe;
      if (!probe) return;
      const version = await this.d.claudeVersion?.().catch(() => undefined);
      const r = await probe(await this.#probeLaunch(id));
      this.recordModels(id, r.models.map(toInfo), 'cli', undefined, version);
      if (r.account) this.recordAccountInfo(id, r.account);
    });
  }

  /**
   * IDX-98: warms every account's model list in the background (host start, an added or changed account): one no-turn
   * probe per account whose list is missing or older than `ACCOUNTS.usage.modelsTtlMs`, one account at a time. Saved-id
   * accounts (custom endpoint, Bedrock, Vertex) need none; the built-in Claude account has its own cold-start probe.
   */
  async warm(ids?: readonly string[]): Promise<void> {
    for (const p of this.d.profiles.list()) {
      if (ids && !ids.includes(p.id)) continue;
      const kind = this.d.profiles.kind(p.id);
      if (this.d.agentOff?.(ACCOUNT_KIND_INFO[kind].agent) === true) continue; // Ticket 1387
      if (ACCOUNT_KIND_INFO[kind].agent === 'antigravity') continue; // never started in the background: agy talks to Google
      const cliAgent = ACCOUNT_KIND_INFO[kind].agent;
      if (cliAgent === 'grok' || cliAgent === 'cursor' || cliAgent === 'kimi' || cliAgent === 'opencode' || cliAgent === 'codex') {
        // IDX-532: a promptless probe in an empty folder (never a prompt, never a project), when the list is missing, old, or taken with another CLI version.
        if (!this.#probeOf(cliAgent)) continue;
        const have = this.d.meta?.get(p.id).models;
        const state = await this.#cliState(p.id, cliAgent).catch(() => ({ ok: false } as const));
        if (!state.ok) continue;
        const changed = have !== undefined && have.cliVersion !== undefined && state.version !== undefined && have.cliVersion !== state.version;
        if (changed) this.#versionStale.add(p.id);
        const fresh = have !== undefined && have.v === ACCOUNTS.usage.modelsSchema && this.d.now() - have.at < ACCOUNTS.usage.modelsTtlMs;
        if (fresh && !changed) continue;
        await this.#probeAgent(p.id, cliAgent).catch(() => undefined);
        continue;
      }
      if (kind === 'claude-default') { await this.d.refreshDefaultModels?.().catch(() => undefined); continue; }
      if (ACCOUNT_CAPABILITIES[kind].modelsSource === 'configured') continue;
      const cached = this.d.meta?.get(p.id).models;
      // ticket 1864: a Claude list read by another CLI version (or before the version was kept) is read again.
      const version = cached && cliAgent === 'claude' ? await this.d.claudeVersion?.().catch(() => undefined) : undefined;
      const changed = version !== undefined && cached?.cliVersion !== version;
      if (!changed && cached && cached.v === ACCOUNTS.usage.modelsSchema && this.d.now() - cached.at < ACCOUNTS.usage.modelsTtlMs) continue;
      // A tool without its own catalog probe is left alone. It is not asked with another tool's probe.
      if (cliAgent !== 'claude' && cliAgent !== 'gemini') continue;
      await (ACCOUNT_KIND_INFO[kind].provider === 'gemini' ? this.#probeGemini(p.id) : this.#probeClaude(p.id));
    }
  }

  /** `agy models` under the account's own sign-in: the models that account can run, remembered per account. [] when agy is missing, signed out or silent. */
  async #agyModels(id: string): Promise<ModelInfo[]> {
    if (!this.d.agyPath) return [];
    try {
      const launch = await this.#probeLaunch(id, { prepare: false });
      const file = await this.d.agyPath();
      const r = await (this.d.run ?? realEnvRun)(file, AGY_CHAT.modelsArgs, { ...childEnv(this.env, launch), NO_COLOR: '1' }, AGY_CHAT.probeTimeoutMs);
      if (r.code !== 0) return [];
      const list = parseAgyModels(r.stdout).map((m): ModelInfo => ({ value: m.value, displayName: m.displayName, description: m.description }));
      this.recordModels(id, list, 'cli');
      return list;
    } catch { return []; }
  }

  /**
   * IDX-78 host API for the model picker: the models one account offers. Never calls AWS / Google Cloud: Bedrock and
   * Vertex accounts list the ids saved on them; a custom endpoint its typed ids; Gemini its CLI's last ACP list.
   * Subscription / API-key accounts: the SDK's supportedModels() under the account's own env (cached).
   */
  async models(id: string, opts: { probe?: boolean } = {}): Promise<AccountModels> {
    const kind = this.d.profiles.kind(id);
    // Ticket 1389: `probe: false` (the picker opening) never starts a CLI: the remembered list answers, marked stale when old. A switched-off agent is never probed either.
    const probe = opts.probe !== false && this.d.agentOff?.(ACCOUNT_KIND_INFO[kind].agent) !== true;
    if (!probe) {
      const agent = ACCOUNT_KIND_INFO[kind].agent;
      if (agent === 'grok' || agent === 'cursor' || agent === 'kimi' || agent === 'codex' || agent === 'opencode' || agent === 'dsh') return this.#agentModels(id, agent, false);
      // Saved ids and a local server's own list start no CLI; everything else answers from what is remembered.
      if (ACCOUNT_CAPABILITIES[kind].modelsSource !== 'configured') {
        const have = this.d.meta?.get(id).models;
        const refreshing = this.#probing.has(id) ? { refreshing: true as const } : {};
        if (!have || have.list.length === 0) return { models: [], source: 'none', ...refreshing, ...(agent === 'antigravity' ? { detail: 'Antigravity lists its models once a chat is open' } : {}) };
        const fresh = have.v === ACCOUNTS.usage.modelsSchema && this.d.now() - have.at < ACCOUNTS.usage.modelsTtlMs;
        return { models: have.list, source: agent === 'gemini' ? 'acp' : have.source, at: have.at, ...(fresh ? {} : { stale: true }), ...refreshing, ...(have.modes ? { modes: have.modes } : {}) };
      }
    }
    if (ACCOUNT_KIND_INFO[kind].agent === 'antigravity') {
      // IDX-1270: agy is never started just to list models (it talks to Google). The list its last chat-view chat reported on this
      // account is shown (each Google sign-in has its own plan, so its own list); with none yet, the terminal shows them.
      const last = this.d.meta?.get(id).models;
      const fresh = last !== undefined && last.list.length > 0 && last.v === ACCOUNTS.usage.modelsSchema && this.d.now() - last.at < ACCOUNTS.usage.modelsTtlMs;
      if (last && last.list.length > 0 && fresh) return { models: last.list, source: last.source, at: last.at, ...(last.modes ? { modes: last.modes } : {}) };
      // The account's own list, read once with `agy models` (no prompt, no quota) and kept with its time; never a list from config.
      const listed = await this.#agyModels(id);
      if (listed.length > 0) return { models: listed, source: 'cli', at: this.d.now() };
      if (last && last.list.length > 0) return { models: last.list, source: last.source, at: last.at, ...(last.modes ? { modes: last.modes } : {}) };
      return { models: [], source: 'none', detail: 'Antigravity did not list its models for this account' };
    }
    // IDX-1270: DeepSeek Harness has no promptless probe; it was falling through to the Claude probe and showing Claude's models.
    if (ACCOUNT_KIND_INFO[kind].agent === 'dsh') return this.#agentModels(id, 'dsh');
    // Ticket 499 / IDX-459 / IDX-532: Grok and Cursor lists are remembered per account (a running chat or the promptless probe wrote them).
    if (ACCOUNT_KIND_INFO[kind].agent === 'grok') return this.#agentModels(id, 'grok');
    if (ACCOUNT_KIND_INFO[kind].agent === 'cursor') return this.#agentModels(id, 'cursor');
    if (ACCOUNT_KIND_INFO[kind].agent === 'kimi') return this.#agentModels(id, 'kimi');
    if (ACCOUNT_KIND_INFO[kind].agent === 'codex') return this.#agentModels(id, 'codex');
    if (ACCOUNT_KIND_INFO[kind].agent === 'opencode') return this.#agentModels(id, 'opencode');
    const p = this.d.profiles.get(id);
    const c = p.config ?? {};
    const configured = (ids: string[]): ModelInfo[] => ids.map((v) => ({ value: v, displayName: v, description: 'Saved on this account' }));
    if (kind === 'claude-custom') {
      const ids = customModels(c);
      // IDX-1371: a local server (Ollama) lists what it has right now; the saved ids stay, after the live ones.
      if (c.endpointMode === 'local' && isLocalUrl(c.baseUrl)) {
        const live = await this.#localModels(id, c);
        if (live !== null) {
          const have = new Set(live.map((m) => m.value));
          const saved = ids.filter((v) => !have.has(v)).map((v): ModelInfo => ({ value: v, displayName: v, description: ACCOUNTS.custom.discoverCopy.savedOnly }));
          return { models: [...live, ...saved], source: 'configured' };
        }
        const url = normalizeBaseUrl(c.baseUrl);
        const host = url ? new URL(url).host : (c.baseUrl ?? '');
        return { models: configured(ids), source: 'configured', detail: ACCOUNTS.custom.discoverCopy.notRunning(host) };
      }
      return { models: configured(ids), source: 'configured', ...(ids.length ? {} : { detail: 'Add model ids in Settings ▸ Agents and accounts' }) };
    }
    if (kind === 'claude-bedrock' || kind === 'claude-vertex') {
      const ids = [...new Set([c.model, c.opusModel, c.sonnetModel, c.haikuModel].filter((v): v is string => typeof v === 'string' && v.trim() !== ''))];
      return { models: configured(ids), source: 'configured', ...(ids.length ? {} : { detail: 'No model ids saved; the CLI picks its default. Add them under Advanced.' }) };
    }
    const fresh = (c: { at: number; v?: number | undefined } | undefined): boolean => c !== undefined && c.v === ACCOUNTS.usage.modelsSchema && this.d.now() - c.at < ACCOUNTS.usage.modelsTtlMs;
    const read = () => this.d.meta?.get(id).models;
    const gemini = ACCOUNT_KIND_INFO[kind].provider === 'gemini';
    const refresh = (): Promise<void> => (gemini ? this.#probeGemini(id) : this.#probeClaude(id));
    const canProbe = gemini ? this.d.geminiProbe !== undefined : this.d.probe !== undefined;
    let cached = read();
    if (cached) {
      // IDX-98: a known list answers at once; a stale one is refreshed in the background (the picker never waits).
      if (!fresh(cached) && canProbe) void refresh();
      return { models: cached.list, source: gemini ? 'acp' : fresh(cached) ? cached.source : 'cache', ...(cached.modes ? { modes: cached.modes } : {}) };
    }
    if (!canProbe) return { models: [], source: 'none', ...(gemini ? { detail: 'Gemini CLI has not listed its models yet' } : {}) };
    // Nothing known yet: this one waits for the (no-turn) probe; the menu shows its loading row meanwhile.
    await refresh();
    cached = read();
    if (cached) return { models: cached.list, source: gemini ? 'acp' : 'cli', ...(cached.modes ? { modes: cached.modes } : {}) };
    return { models: [], source: 'none', detail: gemini ? 'Gemini CLI did not list its models (is it signed in?)' : 'The CLI did not list its models' };
  }

  /**
   * IDX-1371: zero setup. With the setting on and no Ollama account yet, the installed chat models of an Ollama on its default LOOPBACK
   * address (one quick GET, cached like `#localModels`); else none. Never a pull or a download; never a non-loopback address.
   */
  async localOffer(): Promise<{ models: ModelInfo[]; baseUrl?: string }> {
    const O = ACCOUNTS.custom.localOffer;
    if (this.d.showLocalModels && !this.d.showLocalModels()) return { models: [] };
    const base = normalizeBaseUrl(this.d.localOfferBase ?? O.baseUrl);
    if (base === undefined) return { models: [] };
    const target = new URL(base);
    if (!O.loopbackHosts.includes(target.hostname)) return { models: [] };
    const portOf = (u: URL): string => u.port || (u.protocol === 'https:' ? '443' : '80');
    // An account already pointing at a local Ollama (any loopback name, same port) means the offer is not needed.
    const have = this.d.profiles.listPublic().some((p) => {
      if (this.d.profiles.kind(p.id) !== 'claude-custom') return false;
      const u = normalizeBaseUrl(this.d.profiles.get(p.id).config?.baseUrl);
      if (u === undefined) return false;
      const url = new URL(u);
      return O.loopbackHosts.includes(url.hostname) && portOf(url) === portOf(target);
    });
    if (have) return { models: [] };
    const list = await this.#localModels('__local-offer__', { baseUrl: base });
    return list && list.length > 0 ? { models: list, baseUrl: base } : { models: [] };
  }

  /** IDX-1371: the last live list per local account, so opening the picker twice in a row asks the server once. */
  #localCache = new Map<string, { at: number; list: ModelInfo[] }>();

  /**
   * IDX-1371: the models a local custom endpoint serves right now, or null when nothing answered. GETs only the saved base URL
   * (`ACCOUNTS.custom.discover.paths`), never following a redirect, with the account's own token when one is saved. Models that only
   * embed (Ollama says `capabilities: ["embedding"]`) are left out: they cannot chat.
   */
  async #localModels(id: string, c: AccountConfig): Promise<ModelInfo[] | null> {
    const D = ACCOUNTS.custom.discover;
    const hit = this.#localCache.get(id);
    if (hit && this.d.now() - hit.at < D.cacheMs) return hit.list;
    const base = normalizeBaseUrl(c.baseUrl);
    if (base === undefined) return null;
    const headers: Record<string, string> = { accept: 'application/json' };
    const launch = await this.d.profiles.resolveLaunch(id).catch(() => undefined);
    const token = launch?.env.ANTHROPIC_AUTH_TOKEN ?? launch?.env.ANTHROPIC_API_KEY;
    if (token !== undefined && token !== '' && token !== ACCOUNTS.custom.placeholderToken) {
      if (c.authHeader === 'x-api-key') headers['x-api-key'] = token; else headers.authorization = `Bearer ${token}`;
    }
    const doFetch: FetchFn = this.d.fetch ?? ((u, init) => fetch(u, init));
    for (const path of D.paths) {
      try {
        const r = await doFetch(`${base}${path}`, { method: 'GET', headers, redirect: 'manual', signal: AbortSignal.timeout(D.timeoutMs) });
        if (r.status < 200 || r.status > 299) continue;
        const list = localModelList(await r.text(), D.maxBytes, D.maxModels);
        if (list === null) continue;
        this.#localCache.set(id, { at: this.d.now(), list });
        return list;
      } catch {
        return null; // nothing listening: the other path will not answer either
      }
    }
    return null;
  }

  /**
   * IDX-78 "Check" for a custom endpoint. GETs only the configured base URL's model list / health paths, never an
   * Anthropic host, never following a redirect (the token must not travel on). `id` supplies the saved URL + token;
   * the other params override them (unsaved form values).
   */
  async checkEndpoint(p: { id?: string | undefined; baseUrl?: string | undefined; authToken?: string | undefined; authHeader?: string | undefined }): Promise<EndpointCheck> {
    let base = p.baseUrl;
    let token = p.authToken;
    let header = p.authHeader;
    if (p.id !== undefined) {
      if (this.d.profiles.kind(p.id) !== 'claude-custom') throw new Error('Check works on custom endpoint accounts only');
      const saved = this.d.profiles.get(p.id).config ?? {};
      // The saved token goes only to the saved address: an unsaved URL typed in the form gets no saved credential.
      const sameHost = base === undefined || normalizeBaseUrl(base) === normalizeBaseUrl(saved.baseUrl);
      base ??= saved.baseUrl;
      header ??= saved.authHeader;
      if (token === undefined && sameHost) {
        const launch = await this.d.profiles.resolveLaunch(p.id).catch(() => undefined);
        const t = launch?.env.ANTHROPIC_AUTH_TOKEN ?? launch?.env.ANTHROPIC_API_KEY;
        if (t !== undefined && t !== ACCOUNTS.custom.placeholderToken) token = t;
      }
    }
    const url = normalizeBaseUrl(base);
    if (url === undefined) return { ok: false, url: base ?? '', models: [], detail: 'Enter an http:// or https:// base URL' };
    const host = hostOf(url);
    if (ACCOUNTS.custom.blockedHostSuffixes.some((h) => host === h || host.endsWith(`.${h}`))) {
      return { ok: false, url, models: [], detail: 'That is an Anthropic address; use a Claude account for it. Check only calls your own endpoint.' };
    }
    const headers: Record<string, string> = { accept: 'application/json', 'anthropic-version': '2023-06-01' };
    if (token !== undefined && token.trim() !== '') {
      if (header === 'x-api-key') headers['x-api-key'] = token.trim();
      else headers.authorization = `Bearer ${token.trim()}`;
    }
    const doFetch: FetchFn = this.d.fetch ?? ((u, init) => fetch(u, init));
    let last: EndpointCheck = { ok: false, url, models: [], detail: 'No answer' };
    for (const path of ACCOUNTS.custom.checkPaths) {
      const target = `${url}${path}`;
      try {
        const r = await doFetch(target, { method: 'GET', headers, redirect: 'manual', signal: AbortSignal.timeout(ACCOUNTS.custom.checkTimeoutMs) });
        const body = (await r.text()).slice(0, ACCOUNTS.custom.checkMaxBytes);
        const H = ACCOUNTS.custom.http;
        if (r.status >= H.redirectMin && r.status <= H.redirectMax) { last = { ok: false, url: target, status: r.status, models: [], detail: `Redirected (HTTP ${r.status}); use the final address as the base URL` }; continue; }
        if (H.refused.includes(r.status)) return { ok: false, url: target, status: r.status, models: [], detail: `Reachable, but the token was refused (HTTP ${r.status}). Check the token and the header type.` };
        if (r.status < H.okMin || r.status > H.okMax) { last = { ok: false, url: target, status: r.status, models: [], detail: `HTTP ${r.status}` }; continue; }
        const models = modelIds(body);
        // A 200 with no names (some servers answer /v1/models with an empty list) must not hide /api/tags.
        if (models.length === 0) { last = { ok: true, url: target, status: r.status, models: [], detail: 'Reachable' }; continue; }
        const local = isLocalUrl(url);
        const note = local ? ` ${ACCOUNTS.custom.copy.contextWarning}` : '';
        return { ok: true, url: target, status: r.status, models, detail: `Reachable · ${models.length} model${models.length === 1 ? '' : 's'} listed.${note}` };
      } catch (e) {
        const why = e instanceof Error ? (e.name === 'TimeoutError' ? 'timed out' : e.message) : String(e);
        last = { ok: false, url: target, models: [], detail: `Not reachable (${why})` };
        if (!/HTTP|Redirect/.test(why)) break; // nothing listening: the other paths will not answer either
      }
    }
    return last;
  }

  /**
   * IDX-1688 "Check" for a gateway address: one GET to the address, nothing sent with it (no token, no key, no login), no redirect
   * followed, capped at `ACCOUNTS.gateway.checkTimeoutMs`. Any HTTP answer means the gateway is there; only no answer is "Not reachable".
   */
  async checkGateway(p: { url: string }): Promise<{ ok: boolean; url: string; status?: number; detail: string }> {
    const G = ACCOUNTS.gateway.copy;
    const bad = gatewayUrlProblem(p.url);
    const url = gatewayBase(p.url);
    if (url === undefined) return { ok: false, url: p.url, detail: p.url.trim() === '' ? G.enterFirst : bad ?? G.invalid };
    const doFetch: FetchFn = this.d.fetch ?? ((u, init) => fetch(u, init));
    try {
      const r = await doFetch(url, { method: 'GET', headers: { accept: '*/*' }, redirect: 'manual', signal: AbortSignal.timeout(ACCOUNTS.gateway.checkTimeoutMs) });
      return { ok: true, url, status: r.status, detail: `${G.reachable} (HTTP ${r.status})` };
    } catch (e) {
      const why = e instanceof Error ? (e.name === 'TimeoutError' ? 'timed out' : e.message) : String(e);
      return { ok: false, url, detail: `${G.notReachable} (${why})` };
    }
  }

  private async claudeStatus(launch: LaunchEnv, patient = false): Promise<Pick<AccountStatus, 'state' | 'detail' | 'details' | 'problem' | 'elapsedMs'>> {
    let file: string;
    try { file = await this.d.claudePath(); } catch { return { state: 'unknown', problem: 'cli-missing', detail: CLAUDE_CLI.notFoundMessage }; }
    await loginEnvReady(); // IDX-96: the env below is built from the merged login env
    const timeoutMs = patient ? CLAUDE_CLI.authRetryTimeoutMs : CLAUDE_CLI.authTimeoutMs;
    const r = await (this.d.run ?? realEnvRun)(file, CLAUDE_CLI.authStatusArgs, { ...childEnv(this.env, launch), NO_COLOR: '1' }, timeoutMs);
    const elapsed = r.elapsedMs !== undefined ? { elapsedMs: r.elapsedMs } : {};
    if (r.spawnError) {
      return r.spawnError === 'ENOENT'
        ? { state: 'unknown', problem: 'cli-missing', detail: CLAUDE_CLI.notFoundMessage, ...elapsed }
        : { state: 'unknown', problem: 'error', detail: `Claude Code could not be started (${r.spawnError})`, ...elapsed };
    }
    const j = parseJsonObject(r.stdout) as { loggedIn?: unknown; authMethod?: unknown; email?: unknown; subscriptionType?: unknown; orgName?: unknown; apiProvider?: unknown } | undefined;
    if (j === undefined) {
      const seconds = Math.round(timeoutMs / UNITS.secondMs);
      if (r.timedOut) {
        return { state: 'unknown', problem: 'timed-out', ...elapsed, detail: patient
          ? `Timed out: \`claude auth status\` did not answer in ${seconds} s even with the longer wait. Run Diagnose and send the result.`
          : `Timed out: \`claude auth status\` did not answer in ${seconds} s. Something is slow when the CLI starts (your shell startup files, a hook or the network).` };
      }
      const tail = redactTail(r.stderr ?? '', CLAUDE_CLI.stderrLineChars);
      return tail
        ? { state: 'unknown', problem: 'error', detail: `\`claude auth status\` failed (exit ${r.code ?? 'none'}): ${tail}`, ...elapsed }
        : { state: 'unknown', problem: 'no-answer', detail: `\`claude auth status\` exited (${r.code ?? 'no code'}) and printed nothing usable`, ...elapsed };
    }
    if (j.loggedIn !== true) return { state: 'not-signed-in', ...elapsed };
    const s = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined);
    const plan = s(j.subscriptionType) ? planName(s(j.subscriptionType)!) : undefined;
    const details: AccountDetails = {
      ...(plan ? { plan } : s(j.authMethod) ? { plan: describeMethod(s(j.authMethod)!) } : {}),
      ...(s(j.email) ? { email: s(j.email) } : {}),
      ...(s(j.orgName) ? { organization: s(j.orgName) } : {}),
      ...(s(j.authMethod) ? { authMethod: describeMethod(s(j.authMethod)!) } : {}),
      ...(s(j.apiProvider) ? { apiProvider: s(j.apiProvider) } : {}),
    };
    const parts = [plan ? `Claude ${plan}` : details.plan, details.email, details.organization].filter(Boolean);
    return { state: 'signed-in', ...(parts.length ? { detail: parts.join(' · ') } : {}), details, ...elapsed };
  }

  private async geminiStatus(launch: LaunchEnv, kind?: AccountKindId): Promise<Pick<AccountStatus, 'state' | 'detail' | 'details'>> {
    await loginEnvReady(); // IDX-274: the key in the user's shell reaches this app through the merged login env; wait for it
    const hostEnv: Record<string, string | undefined> = {};
    for (const [k, v] of Object.entries(this.env)) if (!launch.unset.includes(k)) hostEnv[k] = v;
    const home = this.d.home ?? homedir();
    const auth = await detectGeminiAuth({
      profileEnv: launch.env, hostEnv, home, readText: this.d.readText,
      exists: (p) => this.#exists(p), mentionedIn: (name) => this.#shellMentions(name, home),
    });
    // IDX-274: a Google sign-in IDX made for an account lives in that account's folder: the email the CLI cached there (not a token) says who is signed in.
    if (kind === 'gemini-google') {
      const geminiHome = launch.env[GEMINI_CLI.homeEnv] ?? home;
      const who = await this.#geminiGoogleAccount(geminiHome);
      const project = launch.env.GOOGLE_CLOUD_PROJECT?.trim() || undefined;
      if (who === undefined) return { state: 'not-signed-in' };
      const details: AccountDetails = { plan: project ? 'Google work sign-in' : 'Google sign-in', authMethod: 'Google sign-in', email: who, ...(project ? { project } : {}) };
      return { state: 'signed-in', detail: `Google sign-in · ${who}`, details };
    }
    if (auth.auth === 'none') return { state: 'not-signed-in' };
    const env = { ...hostEnv, ...launch.env };
    const project = env.GOOGLE_CLOUD_PROJECT?.trim() || undefined;
    const location = auth.auth === 'vertex' ? env.GOOGLE_CLOUD_LOCATION?.trim() || undefined : undefined;
    const method = GEMINI_METHOD[auth.auth] ?? auth.auth;
    // Google sign-in for Code Assist Standard / Enterprise names a project; a personal Google account does not.
    const plan = auth.auth === 'google-login' ? (project ? 'Google work sign-in' : 'Google sign-in') : method;
    const details: AccountDetails = { plan, authMethod: method, ...(project ? { project } : {}), ...(location ? { location } : {}) };
    // Google sign-in tokens are never read: "chosen" is what IDX can know; a chat start confirms it.
    return { state: auth.auth === 'google-login' ? 'configured' : 'signed-in', ...(auth.detail ? { detail: auth.detail } : {}), details };
  }

  #exists(p: string): Promise<boolean> { return (this.d.exists ?? exists)(p); }

  /** The account email the Gemini CLI cached in its own folder (`active` in its google_accounts.json). Never a token; absent = not signed in. */
  async #geminiGoogleAccount(geminiHome: string): Promise<string | undefined> {
    const read = this.d.readText ?? ((p: string) => readFile(p, 'utf8'));
    const text = await read(join(geminiHome, ACCOUNTS.signIn.geminiAccountsFile)).catch(() => '');
    try {
      const active = (JSON.parse(text) as { active?: unknown }).active;
      return typeof active === 'string' && active.trim() !== '' ? active.trim() : undefined;
    } catch { return undefined; }
  }

  /** Which shell startup file names this variable (`~/.zshrc`)? The name only: the value is never read out. */
  async #shellMentions(name: string, home: string): Promise<string | undefined> {
    const read = this.d.readText ?? ((p: string) => readFile(p, 'utf8'));
    for (const f of ACCOUNTS.signIn.shellFiles) {
      const text = await read(join(home, f)).catch(() => '');
      if (new RegExp(`(^|[^A-Za-z0-9_])${name}\\s*=`, 'm').test(text)) return `~/${f}`;
    }
    return undefined;
  }

  /**
   * IDX-274 Settings ▸ Accounts ▸ Diagnose: what a person needs to send when sign-in still fails. Folder, whether the CLI
   * ran there, its version, the status call's exit code and redacted stderr tail, what the CLI says its config folder is,
   * which inherited variables outrank the login, and where the login lives. Nothing here opens a token or login file.
   */
  async diagnose(id: string): Promise<AccountDiagnosis> {
    this.#mustExist(id);
    const kind = this.d.profiles.kind(id);
    const info = ACCOUNT_KIND_INFO[kind];
    const p = this.d.profiles.get(id);
    const folder = this.d.profiles.folder(id);
    const claude = info.provider === 'claude';
    const cls = ACCOUNT_DIAGNOSE.classOf[kind];
    const out: AccountDiagnosis = { id, label: p.label, kind, at: this.d.now(), folderExists: false, folderHas: [], outranking: [], credentialsNote: '', text: '', signInClass: cls };
    // 1. The folder: exists, is a folder, can be read. Names only; nothing inside is opened.
    if (folder) {
      out.folder = folder;
      out.folderState = await folderStateOf(folder);
      out.folderExists = out.folderState !== 'missing';
      if (out.folderState === 'ok') {
        const names = await readdir(folder).catch(() => [] as string[]);
        out.folderHas = ACCOUNTS.signIn.folderFiles.filter((f) => (f.includes('/') ? false : names.includes(f)));
      }
    }
    out.credentialsNote = claude ? ACCOUNTS.signIn.credentialsNote : ACCOUNTS.signIn.geminiCredentialsNote;
    // 2. The shared-setup links: each one, where it points, intact or not (lstat only).
    const linkFacts: DiagnoseLinkFact[] = [];
    out.links = [];
    const sharing = out.folderState === 'missing' || out.folderState === undefined ? undefined : await this.sharing(id).catch(() => undefined);
    if (sharing?.applicable) {
      const items = new Map(itemsOf(claude ? 'claude' : 'gemini').map((i) => [i.id, i]));
      for (const r of sharing.rows) {
        const item = items.get(r.id);
        if (!item) continue; // settings / plugin / MCP rows are not links; Shares with your setup lists them
        const wanted = sharing.mode === 'share' || (sharing.mode === 'selected' && sharing.selected.includes(r.id));
        const sourceExists = await lstat(r.source).then(() => true, () => false);
        const target = r.target ?? '';
        const ok = r.state !== 'broken' && !(wanted && r.state === 'not-shared' && sourceExists);
        out.links.push({ id: r.id, label: r.label, target, source: r.source, state: r.state, ok });
        if (item.guarded) continue; // settings are decided by the scan, never forced: no repair
        linkFacts.push({ id: r.id, label: r.label, source: r.source, target, state: r.state, wanted, sourceExists });
      }
    }
    // 2b. IDX-1418: what of your setup (plugins on, MCP servers) the account does not have. Read only; Repair `share-sync` brings it in.
    let gap: DiagnoseFacts['setupGap'];
    if (sharing?.applicable && claude && folder) {
      gap = await setupGap({ folder, sourceRoot: this.d.profiles.defaultClaudeDir(), claudeJson: this.d.profiles.defaultClaudeJson(), mode: sharing.mode, selected: sharing.selected }).catch(() => undefined);
    }
    // 2c. IDX-1508: how long this account's folder keeps chats against your own setup. Read only; Repair `retention` fixes it.
    let retention: DiagnoseFacts['retention'];
    if (claude && folder && out.folderState === 'ok') {
      const r = await inspectRetention({ folder, sourceRoot: this.d.profiles.defaultClaudeDir() }).catch(() => undefined);
      if (r && isShort(r)) retention = { days: r.days, yours: r.yours, target: r.target, file: r.file, exists: r.exists };
    }
    // 3. The CLI's own read-only status (10 s), or for key/cloud accounts whether a key is saved (never its value).
    const lines: string[] = [];
    let launch: LaunchEnv | undefined;
    let incomplete: string | undefined;
    try { launch = await this.d.profiles.resolveLaunch(id, { prepare: false }); } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      incomplete = msg.replace(/^[^:]*: /, '').replace(/\. Finish it in Settings ▸ Agents and accounts\.$/, '');
      lines.push(`Account setup: ${msg}`);
    }
    await loginEnvReady();
    const run = this.d.run ?? realEnvRun;
    const pathOf = info.agent === 'claude' ? this.d.claudePath : info.agent === 'gemini' ? this.d.geminiPath : info.agent === 'antigravity' ? this.d.agyPath : undefined;
    const file = pathOf ? await pathOf().catch(() => undefined) : undefined;
    if (file) out.cliPath = file;
    const login = cachedLoginShell();
    const cli: DiagnoseFacts['cli'] = { found: file !== undefined };
    let outsideHint: string | undefined;
    if (launch) {
      const env: Record<string, string> = { ...childEnv(this.env, launch), NO_COLOR: '1' };
      if (file && (claude || info.provider === 'gemini')) {
        const v = await run(file, claude ? CLAUDE_CLI.versionArgs : GEMINI_CLI.versionArgs, env, CLAUDE_CLI.versionTimeoutMs);
        const ver = /\d+\.\d+\.\d+[\w.-]*/.exec(v.stdout)?.[0];
        if (ver) out.cliVersion = ver;
      }
      out.outranking = (claude ? ACCOUNTS.claudeCredentialEnv : ACCOUNTS.geminiCredentialEnv)
        .filter((k) => !launch!.unset.includes(k) && launch!.env[k] === undefined && typeof this.env[k] === 'string' && this.env[k]!.trim() !== '' && !ACCOUNTS.claudeLoginDirEnv.includes(k) && k !== GEMINI_CLI.homeEnv);
      if (info.metered) {
        const names = ACCOUNT_DIAGNOSE.credentialEnv[kind] ?? [];
        const present = names.some((k) => (env[k] ?? '').trim() !== '');
        if (names.length > 0) out.credentialPresent = present;
        const d = ACCOUNT_DIAGNOSE.customEndpointKinds.includes(kind) ? customDetails(p.config ?? {}, p.metered === true) : meteredDetails(kind, launch.env);
        out.identity = [d.plan, d.project, d.location, d.endpoint].filter(Boolean).join(' · ') || undefined;
      } else if (claude && file && (folder === undefined || out.folderState === 'ok')) {
        // A missing or unreadable folder is reported as it is: the CLI is not asked, because asking would make the folder.
        const r = await run(file, CLAUDE_CLI.authStatusArgs, env, ACCOUNT_DIAGNOSE.statusTimeoutMs);
        out.statusExitCode = r.code;
        out.statusTimedOut = r.timedOut;
        if (r.elapsedMs !== undefined) out.statusElapsedMs = r.elapsedMs;
        const tail = redactTail(r.stderr ?? '');
        if (tail) out.statusStderrTail = tail;
        const j = parseJsonObject(r.stdout) as { loggedIn?: unknown; authMethod?: unknown; configDirectory?: unknown; email?: unknown; subscriptionType?: unknown; orgName?: unknown } | undefined;
        if (j) {
          if (typeof j.loggedIn === 'boolean') out.loggedIn = j.loggedIn;
          if (typeof j.authMethod === 'string') out.authMethod = j.authMethod;
          if (typeof j.configDirectory === 'string') {
            out.reportedConfigDirectory = j.configDirectory;
            const want = launch.env[ACCOUNTS.env.claudeConfigDir];
            if (want) out.folderMatches = (await same(want, j.configDirectory));
          }
          const s = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined);
          const who = [s(j.subscriptionType) ? `Claude ${planName(s(j.subscriptionType)!)}` : undefined, s(j.email), s(j.orgName)].filter(Boolean).join(' · ');
          if (who) out.identity = who;
        }
        cli.timedOut = r.timedOut;
        cli.errored = !r.timedOut && j === undefined;
        if (j && typeof j.loggedIn === 'boolean') cli.signedIn = j.loggedIn;
      } else if (info.provider === 'gemini' && info.agent === 'gemini') {
        const st = await this.geminiStatus(launch, kind);
        cli.signedIn = st.state === 'not-signed-in' ? false : true;
        if (st.detail) out.identity = st.detail;
      } else if (info.agent === 'antigravity') {
        const st = await this.antigravityStatus(id, kind);
        if (ACCOUNT_DIAGNOSE.folderLoginKinds.includes(kind)) cli.signedIn = st.state === 'signed-in';
        if (st.state === 'signed-in') out.identity = [st.details?.plan, st.details?.email].filter(Boolean).join(' · ') || st.detail;
        outsideHint = ANTIGRAVITY.copy.noSignInFile;
      } else if (info.agent === 'codex') {
        const k = await Promise.race([this.d.codexCheck?.(launch.env).catch(() => undefined), new Promise<'timeout'>((res) => setTimeout(() => res('timeout'), ACCOUNT_DIAGNOSE.statusTimeoutMs).unref?.())]);
        if (k === 'timeout') { cli.found = true; cli.timedOut = true; }
        else if (k === undefined) { cli.found = true; cli.errored = true; }
        else { cli.found = k.found; if (k.found && k.signedIn !== undefined) cli.signedIn = k.signedIn; if (k.version) out.cliVersion = k.version; outsideHint = k.signInHint ?? CODEX_CLI.signInHint('codex'); }
      } else if (info.agent === 'kimi') {
        const k = await Promise.race([this.d.kimiCheck?.(launch.env).catch(() => undefined), new Promise<'timeout'>((res) => setTimeout(() => res('timeout'), ACCOUNT_DIAGNOSE.statusTimeoutMs).unref?.())]);
        if (k === 'timeout') { cli.found = true; cli.timedOut = true; }
        else if (k === undefined) { cli.found = true; cli.errored = true; }
        else { cli.found = k.found; if (k.found && k.signedIn !== undefined) cli.signedIn = k.signedIn; if (k.version) out.cliVersion = k.version; outsideHint = k.signInHint ?? KIMI_CLI.signInHint('kimi'); }
      } else if (info.agent === 'opencode') {
        const k = await Promise.race([this.d.opencodeCheck?.(launch.env).catch(() => undefined), new Promise<'timeout'>((res) => setTimeout(() => res('timeout'), ACCOUNT_DIAGNOSE.statusTimeoutMs).unref?.())]);
        if (k === 'timeout') { cli.found = true; cli.timedOut = true; }
        else if (k === undefined) { cli.found = true; cli.errored = true; }
        else { cli.found = k.found; if (k.found && k.signedIn !== undefined) cli.signedIn = k.signedIn; if (k.version) out.cliVersion = k.version; outsideHint = k.signInHint ?? OPENCODE_CLI.signInHint('opencode'); }
      } else if (info.agent === 'cursor' || info.agent === 'grok') {
        const timeout = new Promise<'timeout'>((res) => setTimeout(() => res('timeout'), ACCOUNT_DIAGNOSE.statusTimeoutMs).unref?.());
        if (info.agent === 'cursor') {
          const c = await Promise.race([this.d.cursorCheck?.(launch.env).catch(() => undefined), timeout]);
          if (c === 'timeout') { cli.found = true; cli.timedOut = true; }
          else if (c === undefined) { cli.found = true; cli.errored = true; }
          else { cli.found = c.found; if (c.found && c.signedIn !== undefined) cli.signedIn = c.signedIn; if (c.version) out.cliVersion = c.version; outsideHint = c.signInHint ?? CURSOR_CLI.signInHint('cursor-agent'); }
        } else {
          const g = await Promise.race([this.d.grokCheck?.(launch.env).catch(() => undefined), timeout]);
          if (g === 'timeout') { cli.found = true; cli.timedOut = true; }
          else if (g === undefined) { cli.found = true; cli.errored = true; }
          else { cli.found = g.found; if (g.found) cli.signedIn = g.auth !== 'none'; if (g.version) out.cliVersion = g.version; outsideHint = CLI_READINESS.accountDetail.grokSignedOut; }
        }
      }
    }
    // 4. What the app already knows: the last check time and the plan / usage line.
    const last = this.lastStatus().find((s) => s.id === id);
    if (last) out.lastCheckedAt = last.checkedAt;
    if (!out.identity) {
      const known = this.d.meta?.get(id).details;
      const fromKnown = [known?.plan, known?.email].filter(Boolean).join(' · ');
      out.identity = fromKnown || (cli.found === false || last?.problem === 'cli-missing' ? ACCOUNT_DIAGNOSE.copy.unknownCli : last?.detail) || undefined;
    }
    const usage = this.usage().find((u) => u.accountId === id);
    const pct = (usage?.windows ?? []).filter((w) => w.percent !== undefined).map((w) => `${w.id.replace(/_/g, ' ')} ${Math.round(w.percent!)}%`);
    if (pct.length > 0) out.usageLine = pct.join(' · ');
    // 5. One next step per problem.
    out.findings = diagnoseFindings({
      cls, cliName: CLI_MARK.products[info.agent], outsideSignInHint: outsideHint, folder, folderState: out.folderState, links: linkFacts, cli,
      credentialPresent: out.credentialPresent, incomplete, folderMatches: out.folderMatches, outranking: out.outranking, setupGap: gap, retention,
    });
    const yes = (b: boolean | undefined): string => (b === undefined ? 'unknown' : b ? 'yes' : 'no');
    const C = ACCOUNT_DIAGNOSE.copy;
    lines.unshift(
      `Account: ${p.label} (${info.label} · ${ACCOUNT_DIAGNOSE.classLabel[cls]})`,
      `Folder: ${out.folder ?? 'none (uses the CLI default)'}${out.folder ? ` · ${out.folderState === 'ok' ? 'exists, readable' : out.folderState === 'unreadable' ? 'exists, cannot be read' : out.folderState === 'not-a-folder' ? 'is a file, not a folder' : 'missing'}` : ''}`,
      `Has in folder: ${out.folderHas.length ? out.folderHas.join(', ') : 'nothing the CLI normally leaves'}${claude ? ` · the CLI has run there: ${yes(out.folderHas.includes('.claude.json') || undefined)}` : ''}`,
      `${C.linksLabel}: ${out.links.length === 0 ? C.noLinks : out.links.map((l) => `${l.label} ${l.ok ? (l.state === 'linked' ? C.linkOk : l.state === 'own' || l.state === 'copy-clean' ? C.linkOwn : l.state) : l.state === 'broken' ? C.linkBroken : C.linkMissing} (${l.target} → ${l.source})`).join('; ')}`,
      `CLI: ${out.cliPath ?? (cli.found ? 'found' : 'not found')}${out.cliVersion ? ` · version ${out.cliVersion}` : ''}`,
    );
    if (claude && !info.metered) {
      lines.push(
        out.statusExitCode === undefined ? 'Status check: not run' : `Status check: exit ${out.statusExitCode ?? 'none'}${out.statusTimedOut ? ' (timed out)' : ''}${out.statusElapsedMs !== undefined ? ` in ${out.statusElapsedMs} ms` : ''}`,
        `Signed in according to the CLI: ${yes(out.loggedIn)}${out.authMethod ? ` (${out.authMethod})` : ''}`,
        `CLI says its config folder is: ${out.reportedConfigDirectory ?? 'not reported'}${out.folderMatches === undefined ? '' : out.folderMatches ? ' (the folder IDX gave it)' : ' (NOT the folder IDX gave it)'}`,
        `Status stderr tail: ${out.statusStderrTail ?? 'empty'}`,
      );
    }
    if (out.credentialPresent !== undefined) lines.push(`Key or token: ${out.credentialPresent ? C.credentialPresent : C.credentialMissing}`);
    lines.push(
      `${C.identityLabel}: ${out.identity ?? C.notReported}`,
      `${C.usageLabel}: ${out.usageLine ?? C.notReported}`,
      `${C.checkedLabel}: ${out.lastCheckedAt !== undefined ? new Date(out.lastCheckedAt).toISOString() : C.neverChecked}`,
      `Variables in this app's environment that outrank a login: ${out.outranking.length ? out.outranking.join(', ') : 'none'}`,
      `Login shell: ${login ? `${login.shell}${login.timedOut ? ' (timed out when IDX read its environment)' : ''}` : 'not read yet'}`,
      `Where the login lives: ${out.credentialsNote}`,
      out.findings.length === 0 ? C.allGood : `${C.problems(out.findings.length)}:`,
      ...out.findings.map((f, i) => `${i + 1}. ${f.title}. ${C.nextStep}: ${f.next}`),
    );
    out.text = lines.join('\n');
    return out;
  }

  /**
   * IDX-289: one Repair from a Diagnose finding. The diagnosis is made again first and the repair is refused unless it is still offered,
   * so a stale button changes nothing. `make-folder` makes the folder and its shared links exactly as adding the account did; `relink:<item>`
   * puts one link back (a file in the way is never replaced). Nothing signs in; no token or login file is touched.
   */
  async repair(id: string, repair: string): Promise<AccountDiagnosis> {
    const now = await this.diagnose(id);
    const offered = (now.findings ?? []).some((f) => f.repair?.id === repair);
    if (!offered) throw new Error(ACCOUNT_DIAGNOSE.copy.repairRefused);
    if (repair === 'make-folder') {
      const folder = this.d.profiles.folder(id);
      if (!folder) throw new Error(ACCOUNT_DIAGNOSE.copy.repairRefused);
      await this.prepareFolder({ id, kind: this.d.profiles.kind(id), folder, sharing: this.d.profiles.sharing(id) });
    } else if (repair.startsWith('relink:')) {
      await this.relinkShare(id, repair.slice('relink:'.length), false);
    } else if (repair === 'share-sync') {
      const folder = this.d.profiles.folder(id);
      const cur = this.d.profiles.sharing(id);
      if (!folder || !cur) throw new Error(ACCOUNT_DIAGNOSE.copy.repairRefused);
      await syncPlugins({ folder, sourceRoot: this.d.profiles.defaultClaudeDir(), mode: cur.mode, selected: cur.selected }, 'own', this.d.now());
      await applyMcp({ folder, claudeJson: this.d.profiles.defaultClaudeJson(), mode: cur.mode, selected: cur.selected });
    } else if (repair === 'retention') {
      const folder = this.d.profiles.folder(id);
      if (!folder) throw new Error(ACCOUNT_DIAGNOSE.copy.repairRefused);
      await repairRetention({ folder, sourceRoot: this.d.profiles.defaultClaudeDir(), now: this.d.now() });
    } else throw new Error(ACCOUNT_DIAGNOSE.copy.repairRefused);
    return this.diagnose(id);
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
/** The first JSON object in a CLI's output (a startup banner before it does not matter), or undefined. */
function parseJsonObject(text: string): Record<string, unknown> | undefined {
  const tryParse = (t: string): Record<string, unknown> | undefined => {
    try { const j = JSON.parse(t) as unknown; return typeof j === 'object' && j !== null && !Array.isArray(j) ? (j as Record<string, unknown>) : undefined; } catch { return undefined; }
  };
  return tryParse(text) ?? (text.indexOf('{') >= 0 && text.lastIndexOf('}') > text.indexOf('{') ? tryParse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)) : undefined);
}
/** Two paths name the same folder (symlinks followed when they exist). */
async function same(a: string, b: string): Promise<boolean> {
  const real = (p: string): Promise<string> => realpath(p).catch(() => resolve(p));
  return (await real(a)) === (await real(b));
}
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
/** "max" / "Claude Max" → "Max" (the CLI reports no usage tier such as 20x; a custom name can carry it). */
export const planName = (s: string): string => cap(s.trim().replace(/^claude\s+/i, ''));
const GEMINI_METHOD: Record<string, string> = { 'api-key': 'API key', 'google-login': 'Google sign-in', vertex: 'Vertex AI', gateway: 'API gateway' };
const toInfo = (m: ModelOption): ModelInfo => ({
  value: m.value, displayName: m.displayName, ...(m.description ? { description: m.description } : {}),
  ...(m.resolvedModel ? { resolvedModel: m.resolvedModel } : {}),
  ...(m.supportsEffort === undefined ? {} : { supportsEffort: m.supportsEffort }),
  ...(m.effortLevels === undefined ? {} : { effortLevels: m.effortLevels }),
  ...(m.supportsFastMode === undefined ? {} : { supportsFastMode: m.supportsFastMode }),
  ...(m.cliDefault === true ? { cliDefault: true } : {}),
});

/** Model ids from a /v1/models (`data[].id`), Ollama /api/tags (`models[].name`) or similar answer. */
export function modelIds(body: string): string[] {
  let j: unknown;
  try { j = JSON.parse(body); } catch { return []; }
  const o = typeof j === 'object' && j !== null ? (j as Record<string, unknown>) : {};
  const list = Array.isArray(o.data) ? o.data : Array.isArray(o.models) ? o.models : Array.isArray(j) ? j : [];
  const ids = list.flatMap((m: unknown) => {
    if (typeof m === 'string') return [m];
    if (typeof m !== 'object' || m === null) return [];
    const r = m as Record<string, unknown>;
    const id = r.id ?? r.name ?? r.model;
    return typeof id === 'string' && id.length <= ACCOUNTS.custom.modelIdMax ? [id] : [];
  });
  return [...new Set(ids)].slice(0, ACCOUNTS.custom.modelsMax);
}

/**
 * IDX-1371: a local server's model list as picker rows. Ollama's `/api/tags` (`models[]` with `name`, `size`, `details.parameter_size`,
 * `details.quantization_level`; `details.context_length` and `capabilities` when the server sends them) or an OpenAI-style `/v1/models`
 * (`data[].id`). Null when the body is neither. Only what the server said; nothing is guessed from a name.
 */
export function localModelList(body: string, maxBytes: number, maxModels: number): ModelInfo[] | null {
  if (body.length > maxBytes) return null;
  let j: unknown;
  try { j = JSON.parse(body); } catch { return null; }
  const o = typeof j === 'object' && j !== null ? (j as Record<string, unknown>) : null;
  if (!o) return null;
  const rows = Array.isArray(o.models) ? o.models : Array.isArray(o.data) ? o.data : null;
  if (!rows) return null;
  const str = (v: unknown, max = 32): string | undefined => (typeof v === 'string' && v.trim() !== '' && v.length <= max ? v.trim() : undefined);
  const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined);
  const out: ModelInfo[] = [];
  const seen = new Set<string>();
  for (const m of rows) {
    if (typeof m !== 'object' || m === null) continue;
    const r = m as Record<string, unknown>;
    const name = str(r.name ?? r.model ?? r.id, ACCOUNTS.custom.modelIdMax);
    if (!name || seen.has(name)) continue;
    const caps = Array.isArray(r.capabilities) ? r.capabilities.filter((x): x is string => typeof x === 'string') : null;
    if (caps && caps.includes('embedding') && !caps.includes('completion')) continue;
    seen.add(name);
    const d = typeof r.details === 'object' && r.details !== null ? (r.details as Record<string, unknown>) : {};
    const size = num(r.size);
    const ctx = num(d.context_length);
    const params = str(d.parameter_size);
    const quant = str(d.quantization_level);
    out.push({
      value: name, displayName: name,
      facts: { local: true, ...(size ? { sizeBytes: size } : {}), ...(params ? { parameterSize: params } : {}), ...(quant ? { quantization: quant } : {}), ...(ctx ? { contextTokens: Math.round(ctx) } : {}) },
    });
    if (out.length >= maxModels) break;
  }
  return out;
}

/** IDX-78: a custom endpoint's auto label: Local / Gateway and the host (never the token). */
function customDetails(c: AccountConfig, metered: boolean): AccountDetails {
  const url = normalizeBaseUrl(c.baseUrl);
  const host = url ? new URL(url).host : undefined;
  const plan = metered ? (c.endpointMode === 'local' && !isLocalUrl(c.baseUrl) ? 'Gateway (not a local address)' : 'Gateway') : 'Local';
  return { plan, authMethod: c.authHeader === 'x-api-key' ? 'x-api-key' : 'Bearer token', ...(host ? { endpoint: host } : {}) };
}

function meteredDetails(kind: AccountKindId, env: Record<string, string>): AccountDetails {
  switch (kind) {
    case 'claude-api-key': return { plan: 'API key', authMethod: 'API key' };
    case 'claude-bedrock': return { plan: 'Bedrock', authMethod: env.AWS_PROFILE ? 'AWS profile' : env.AWS_BEARER_TOKEN_BEDROCK ? 'Bedrock API key' : 'Access keys', ...(env.AWS_PROFILE ? { project: env.AWS_PROFILE } : {}), ...(env.AWS_REGION ? { location: env.AWS_REGION } : {}) };
    case 'claude-vertex': return { plan: 'Vertex', authMethod: 'Google Cloud', ...(env.ANTHROPIC_VERTEX_PROJECT_ID ? { project: env.ANTHROPIC_VERTEX_PROJECT_ID } : {}), ...(env.CLOUD_ML_REGION ? { location: env.CLOUD_ML_REGION } : {}) };
    case 'gemini-api-key': return { plan: 'API key', authMethod: 'API key' };
    case 'gemini-vertex': return { plan: 'Vertex AI', authMethod: 'Vertex AI', ...(env.GOOGLE_CLOUD_PROJECT ? { project: env.GOOGLE_CLOUD_PROJECT } : {}), ...(env.GOOGLE_CLOUD_LOCATION ? { location: env.GOOGLE_CLOUD_LOCATION } : {}) };
    default: return {};
  }
}
const describeMethod = (m: string): string => (m === 'claude.ai' ? 'Claude subscription' : m === 'api_key' ? 'API key' : m);

function meteredDetail(kind: AccountKindId, env: Record<string, string>): string {
  switch (kind) {
    case 'claude-bedrock': return ['Bedrock', env.AWS_PROFILE ? `profile ${env.AWS_PROFILE}` : env.AWS_BEARER_TOKEN_BEDROCK ? 'Bedrock API key' : 'access keys', env.AWS_REGION].filter(Boolean).join(' · ');
    case 'claude-vertex': return ['Vertex', env.ANTHROPIC_VERTEX_PROJECT_ID, env.CLOUD_ML_REGION].filter(Boolean).join(' · ');
    case 'gemini-vertex': return ['Vertex', env.GOOGLE_CLOUD_PROJECT, env.GOOGLE_CLOUD_LOCATION].filter(Boolean).join(' · ');
    default: return 'API key saved';
  }
}

/** IDX-289: is the account folder there, a folder, and readable (a stat and one directory read; nothing inside is opened). */
async function folderStateOf(folder: string): Promise<'ok' | 'missing' | 'unreadable' | 'not-a-folder'> {
  try {
    const st = await stat(folder);
    if (!st.isDirectory()) return 'not-a-folder';
    await readdir(folder);
    return 'ok';
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'unreadable';
  }
}

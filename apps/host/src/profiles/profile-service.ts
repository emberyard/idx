import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { ACCOUNTS, ACCOUNT_KIND_INFO, ACCOUNT_KINDS, ANTIGRAVITY, GOOGLE_ROUTES, SECRETS, type AccountKindId } from '@idx/protocol/config';
import { ACP_COPY, ACP_OWN_FOLDER_KINDS } from '@idx/protocol/config-acp-agents';
import { CLAUDE_SIGNINS } from '@idx/protocol/config-claude-signins';
import type { AccountConfig, ClaudeSignInCandidate, FolderValidation, Profile, Provider, RetiredFolder } from '@idx/protocol/schemas';
import { pluginSeed, type ShareMode } from '../accounts/share-setup.js';
import { deleteFolderFiles, folderInUse, folderNames, folderSize, plainAbsolute, relation, samePlace, unsafeToDelete } from '../accounts/account-folders.js';
import { scanClaudeSignIns, validateSlot as validateSlotFolder, type SignInFs, type UsedSlot } from '../accounts/claude-signins.js';
import { accountFolder, buildAccountEnv, gatewayBase, gatewayUrlProblem, geminiAuthTypeFor, geminiDefaultMetered, meteredAccount, missingConfig, type LaunchEnv } from '../accounts/account-env.js';
import type { HostDeps } from '../context.js';
import { conflict, notFound } from '../errors.js';
import type { SecretStore } from '../secrets/secret-store.js';
import { parseColumn } from '../util/tolerant.js';

/**
 * What `profiles.env` (and a secret field of `profiles.config`) holds per variable. Since IDX-34 every value is a
 * `{kind:'secret', ref}` into the `secrets` table; a bare string is a pre-IDX-34 plaintext value that
 * `encryptPlaintext` replaces on the first unlock.
 */
export type StoredEnvValue = string | { kind: 'secret'; ref: string };
type StoredEnv = Record<string, StoredEnvValue>;
type StoredConfig = Record<string, StoredEnvValue>;

interface ProfileRow {
  id: string; label: string; provider: Provider; env: string; model: string | null; kind: string; config: string;
  folder: string | null; folder_origin: string | null; folder_created_at: number | null; last_checked_at: number | null;
  sharing_mode: string | null; sharing_items: string | null; note: string | null;
}

export const REDACTED = '••••';
/** Values shorter than this are fully masked: showing their last 2 chars would reveal too much of them. */
const MIN_HINT_LENGTH = 8;

/**
 * Every env value is masked for the wire, no name heuristics (DB_PASS, DATABASE_URL, GITHUB_PAT… all leak under an
 * allow/deny list). Keys stay visible; long values keep their last 2 chars so the user can tell keys apart.
 */
export const maskEnvValue = (v: string): string => (v.length >= MIN_HINT_LENGTH ? `${REDACTED}${v.slice(-2)}` : REDACTED);

const isRef = (v: StoredEnvValue): v is { kind: 'secret'; ref: string } => typeof v === 'object' && v !== null && v.kind === 'secret';
// IDX-550: an env/config column that cannot be read counts as empty (and is logged); the account still lists and starts.
const parseEnv = (json: string): StoredEnv => { const v = parseColumn<unknown>(json, {}, { table: 'profiles', id: '?', column: 'env/config' }); return (typeof v === 'object' && v !== null && !Array.isArray(v) ? v : {}) as StoredEnv; };
const isSecretField = (k: string): boolean => ACCOUNTS.secretFields.includes(k);
const CONFIG_KEYS = new Set<string>([
  'configDir', 'secureStorageDir', 'geminiHome', 'apiKey', 'awsProfile', 'awsAccessKeyId', 'awsSecretAccessKey', 'awsSessionToken',
  'awsBearerToken', 'region', 'gcpProject', 'gcpCredentialsFile', 'googleApiKey', 'model', 'opusModel', 'sonnetModel', 'haikuModel',
  'baseUrl', 'gatewayUrl', 'authToken', 'authHeader', 'models', 'endpointMode', 'googleAccountType', 'googleEmail', 'codeAssistLicence',
  'acpAgentId', 'acpName', 'acpMark', 'acpHomeEnv',
]);
/** IDX-78: config fields with a fixed set of values. */
const ENUM_KEYS: Record<string, readonly string[]> = { authHeader: ACCOUNTS.custom.authHeaders, endpointMode: ACCOUNTS.custom.modes, googleAccountType: ANTIGRAVITY.googleAccountTypes, codeAssistLicence: [GOOGLE_ROUTES.licenceValue] };
/** IDX-1688: the gateway address is checked and stored in its normal form (no trailing slash). */
const checkValue = (k: string, v: string): string => {
  if (k !== ACCOUNTS.gateway.key) return v;
  const why = gatewayUrlProblem(v);
  if (why !== undefined) throw conflict(why);
  return gatewayBase(v) ?? v;
};
const checkEnum = (k: string, v: string): void => {
  const allowed = ENUM_KEYS[k];
  if (allowed && !allowed.includes(v)) throw conflict(`${k} must be one of: ${allowed.join(', ')}`);
};
/** The plain (non-secret) config of a stored row, for metered checks. */
const plainOf = (c: StoredConfig): { endpointMode?: string; baseUrl?: string } => ({
  ...(typeof c.endpointMode === 'string' ? { endpointMode: c.endpointMode } : {}),
  ...(typeof c.baseUrl === 'string' ? { baseUrl: c.baseUrl } : {}),
});
const ISOLATED = new Set<string>(ACP_OWN_FOLDER_KINDS);
const kindOf = (r: ProfileRow): AccountKindId =>
  (ACCOUNT_KINDS as readonly string[]).includes(r.kind) ? (r.kind as AccountKindId) : r.provider === 'acp' ? 'acp' : r.provider === 'gemini' ? 'gemini-default' : r.provider === 'cursor' ? 'cursor-default' : r.provider === 'dsh' ? 'dsh-default' : r.provider === 'grok' ? 'grok-default' : r.provider === 'kimi' ? 'kimi-default' : r.provider === 'codex' ? 'codex-default' : r.provider === 'opencode' ? 'opencode-default' : 'claude-default';

export interface ProfileServiceOptions {
  /** IDX-274: the user's home and environment, to know the folders the built-in accounts use (tests pass their own). */
  home?: string | undefined;
  env?: Readonly<Record<string, string | undefined>> | undefined;
  /** IDX-68: makes an account's own CLI folder (and shares the user's Claude chat history into it). */
  /** When this returns false, Kimi is hidden. Absent, or true, means listed. */
  kimiEnabled?: (() => boolean) | undefined;
  /** When this returns false, OpenCode is hidden. Absent, or true, means listed. */
  opencodeEnabled?: (() => boolean) | undefined;
  /** IDX-1167: is Codex offered as an agent (Labs > Codex as an agent)? Absent = offered (unit tests of accounts). The host always passes it. */
  codexOffered?: (() => boolean) | undefined;
  /** Ticket 1384: false when this agent's CLI is known to be missing or broken on this Mac (the host's background look). */
  agentUsable?: ((agent: string) => boolean) | undefined;
  /** Ticket 1387: the person switched this agent off. Its accounts stay listed (chats keep their name), marked off and not available. */
  agentOff?: ((agent: string) => boolean) | undefined;
  /** IDX-1340: how Claude sign-in folders are listed (tests pass a fake; names only, never contents). */
  signInFs?: SignInFs | undefined;
  prepareFolder?: ((account: { id: string; kind: AccountKindId; folder: string; sharing?: { mode: ShareMode; selected: string[] } | undefined }) => Promise<void>) | undefined;
}

function usedAt(t: number | undefined): { lastUsedAt?: number } { return t === undefined ? {} : { lastUsedAt: t }; }

/**
 * Accounts (IDX-68; "profiles" in the DB and on the wire). Each has a kind (ACCOUNT_KIND_INFO), plain + sealed config
 * and the user's extra env. The two defaults (`personal`, `gemini`) are the user's existing setup and change nothing.
 * IDX never reads or stores a Claude/Gemini login token: sign-in runs each CLI's own login with the account's env.
 */
export class ProfileService {
  constructor(private readonly deps: HostDeps, private readonly secrets: SecretStore, private readonly opts: ProfileServiceOptions = {}) {
    this.ensureAntigravityDefault();
    this.ensureGrokDefault();
    this.ensureCursorDefault();
    this.ensureKimiDefault();
    this.ensureCodexDefault();
    this.ensureOpenCodeDefault();
    this.ensureDshDefault();
    this.recordFolders();
  }

  /**
   * IDX-275: the built-in "Antigravity (your setup)" account. Made here (idempotent, no migration) so it never collides
   * with other schema work; it changes no env and holds no secret.
   */
  private ensureAntigravityDefault(): void {
    this.deps.db.prepare('INSERT OR IGNORE INTO profiles (id, label, provider, env, kind, config) VALUES (?, ?, ?, ?, ?, ?)')
      .run(ACCOUNTS.antigravityDefaultId, 'Antigravity', 'gemini', '{}', 'antigravity-default', '{}');
  }

  /**
   * IDX-458: the built-in "Grok (your setup)" account: plain `grok` with the host env, whatever sign-in the user already has.
   * Made here (idempotent, no migration); it changes no env, holds no secret and has no folder.
   */
  private ensureGrokDefault(): void {
    this.deps.db.prepare('INSERT OR IGNORE INTO profiles (id, label, provider, env, kind, config) VALUES (?, ?, ?, ?, ?, ?)')
      .run(ACCOUNTS.defaultIds.grok, 'Grok', 'grok', '{}', 'grok-default', '{}');
  }

  /** IDX-459: the built-in "Cursor (your setup)" account. Made here (idempotent) like Antigravity's; it changes no env and holds no secret. */
  private ensureCursorDefault(): void {
    this.deps.db.prepare('INSERT OR IGNORE INTO profiles (id, label, provider, env, kind, config) VALUES (?, ?, ?, ?, ?, ?)')
      .run(ACCOUNTS.defaultIds.cursor, 'Cursor', 'cursor', '{}', 'cursor-default', '{}');
  }

  /** IDX-998: the built-in Kimi account, same shape as Cursor. Idempotent. The old switch no longer hides it. */
  private ensureKimiDefault(): void {
    this.deps.db.prepare('INSERT OR IGNORE INTO profiles (id, label, provider, env, kind, config) VALUES (?, ?, ?, ?, ?, ?)')
      .run(ACCOUNTS.defaultIds.kimi, 'Kimi', 'kimi', '{}', 'kimi-default', '{}');
  }

  /** IDX-1167: the built-in Codex account, same shape as Kimi (the owner's own `codex` sign-in). Idempotent. */
  private ensureCodexDefault(): void {
    this.deps.db.prepare('INSERT OR IGNORE INTO profiles (id, label, provider, env, kind, config) VALUES (?, ?, ?, ?, ?, ?)')
      .run(ACCOUNTS.defaultIds.codex, 'Codex', 'codex', '{}', 'codex-default', '{}');
  }

  /** Older callers passed the Settings switch. The account stays listed either way. */
  syncKimi(_enabled: boolean): void {
    this.ensureKimiDefault();
  }

  /** IDX-998: the built-in OpenCode account. Idempotent. The old switch no longer hides it. */
  private ensureOpenCodeDefault(): void {
    this.deps.db.prepare('INSERT OR IGNORE INTO profiles (id, label, provider, env, kind, config) VALUES (?, ?, ?, ?, ?, ?)')
      .run(ACCOUNTS.defaultIds.opencode, 'OpenCode', 'opencode', '{}', 'opencode-default', '{}');
  }

  /** Older callers passed the Settings switch. The account stays listed either way. */
  syncOpenCode(_enabled: boolean): void {
    this.ensureOpenCodeDefault();
  }

  /** IDX-971 / IDX-998: the built-in DeepSeek Harness account. Seeded with the other tools. Idempotent. */
  ensureDshDefault(): void {
    this.deps.db.prepare('INSERT OR IGNORE INTO profiles (id, label, provider, env, kind, config) VALUES (?, ?, ?, ?, ?, ?)')
      .run(ACCOUNTS.defaultIds.dsh, 'DeepSeek Harness', 'dsh', '{}', 'dsh-default', '{}');
  }

  /** Every account with every secret masked. Raw values never leave the host. */
  list(): Profile[] {
    return (this.deps.db.prepare('SELECT * FROM profiles ORDER BY label').all() as ProfileRow[]).map((r) => this.toPublic(r));
  }

  /** What `profile.list` sends to windows. A missing callback keeps the account listed. */
  listPublic(): Profile[] {
    let rows = this.list();
    // IDX-1447 / IDX-1387: the old Codex (Labs), Kimi and OpenCode switches count as off. The account stays listed, marked off, so its chats keep their name.
    const legacyOff = (p: Profile): boolean =>
      (p.provider === 'codex' && this.opts.codexOffered !== undefined && !this.opts.codexOffered())
      || (p.provider === 'kimi' && this.opts.kimiEnabled !== undefined && !this.opts.kimiEnabled())
      || (p.provider === 'opencode' && this.opts.opencodeEnabled !== undefined && !this.opts.opencodeEnabled());
    rows = rows.map((p) => (legacyOff(p) ? { ...p, available: false, off: true } : p));
    // Ticket 1384: an account of an agent that cannot run here is still listed (its chats keep their name), marked so no window offers it.
    const usable = this.opts.agentUsable;
    const off = this.opts.agentOff;
    const agentOf = (p: Profile): string => ACCOUNT_KIND_INFO[kindOf({ kind: p.kind ?? '', provider: p.provider } as never)].agent;
    if (off) rows = rows.map((p) => (p.provider !== 'acp' && off(agentOf(p)) ? { ...p, available: false, off: true } : p));
    if (usable) rows = rows.map((p) => (p.provider !== 'acp' && p.off !== true && !usable(agentOf(p)) ? { ...p, available: false } : p));
    return rows;
  }

  /** The Settings switch for DeepSeek Harness (read on every list). Set once by the host. */
  dshEnabled: (() => boolean) | undefined;

  get(id: string): Profile {
    return this.toPublic(this.row(id));
  }

  kind(id: string): AccountKindId {
    return kindOf(this.row(id));
  }

  /** Billed per token: by kind, or because the account's extra variables carry a metered credential (names only). */
  isMetered(id: string): boolean {
    const r = this.row(id);
    return this.meteredOf(r, Object.keys(parseEnv(r.env)), plainOf(parseEnv(r.config)));
  }

  /** IDX-1821: `meteredAccount`, plus the built-in Gemini account reading the CLI's own auth setting (a key or Vertex is billed). */
  private meteredOf(r: ProfileRow, envNames: readonly string[], config: { endpointMode?: string; baseUrl?: string }): boolean {
    const kind = kindOf(r);
    if (meteredAccount(kind, envNames, config)) return true;
    if (kind !== 'gemini-default' || r.provider !== 'gemini') return false;
    const hostEnv = this.opts.env ?? process.env;
    return geminiDefaultMetered(this.geminiSelectedType(), ACCOUNTS.geminiBilledEnv.filter((k) => (hostEnv[k] ?? '').trim() !== ''));
  }

  /** The `security.auth.selectedType` of the plain gemini's settings: undefined = none set, 'unreadable' = could not be read. Only that one key is looked at. */
  private geminiSelectedType(): string | undefined {
    const file = join(this.defaultGeminiHome(), ACCOUNTS.geminiSettingsRelative);
    let text: string;
    try { text = readFileSync(file, 'utf8'); } catch (e) { return (e as NodeJS.ErrnoException).code === 'ENOENT' ? undefined : 'unreadable'; }
    try {
      const t = ((JSON.parse(text) as { security?: { auth?: { selectedType?: unknown } } } | null)?.security?.auth?.selectedType);
      return typeof t === 'string' && t.trim() !== '' ? t.trim() : undefined;
    } catch { return 'unreadable'; }
  }

  /** The provider's built-in "your setup" account (never metered): what a chat falls back to, never a metered one. */
  defaultFor(provider: Provider): string {
    if (provider === 'acp') throw conflict(ACP_COPY.noBuiltIn);
    return ACCOUNTS.defaultIds[provider];
  }

  /**
   * The plaintext env for a driver spawn. Waits (bounded) for the desktop to unlock the store when the account has
   * saved secrets; rejects with the user-facing reason if it stays locked or is unavailable.
   */
  async resolveEnv(id: string): Promise<Record<string, string>> {
    return (await this.resolveLaunch(id)).env;
  }

  /** IDX-68: the account's full env change for a spawn: inherited vars to remove, then its own vars. */
  async resolveLaunch(id: string, opts: { prepare?: boolean } = {}): Promise<LaunchEnv> {
    const r = this.row(id);
    const env = parseEnv(r.env);
    const config = parseEnv(r.config);
    if ([...Object.values(env), ...Object.values(config)].some(isRef)) await this.secrets.whenUnlocked(SECRETS.unlockWaitMs);
    const open = (v: StoredEnvValue): string => (isRef(v) ? this.secrets.read(v.ref) : v);
    const kind = kindOf(r);
    const plainConfig = Object.fromEntries(Object.entries(config).map(([k, v]) => [k, open(v)])) as AccountConfig;
    const missing = missingConfig(kind, plainConfig);
    if (missing) throw conflict(`${r.label}: ${missing}. Finish it in Settings ▸ Agents and accounts.`);
    if (opts.prepare !== false) await this.prepare(id); // idempotent: also makes folders for accounts that predate them (migrated rows). Diagnose passes false: it only reads.
    const launch = buildAccountEnv({
      id: r.id, kind, config: plainConfig, dataRoot: this.deps.paths.root,
      extraEnv: Object.fromEntries(Object.entries(env).map(([k, v]) => [k, open(v)])),
    });
    // IDX-287: plugins and MCP servers of the user's own setup, by reference (Claude, Share my setup only).
    const folder = this.folder(id);
    const share = ACCOUNTS.share.kinds.includes(kind) && ACCOUNT_KIND_INFO[kind].provider === 'claude' && folder !== undefined ? this.sharing(id) : undefined;
    if (share && folder) {
      const seed = await pluginSeed({ sourceRoot: this.defaultClaudeDir(), mode: share.mode, selected: share.selected });
      if (seed.path !== undefined && !(ACCOUNTS.share.plugins.seedEnv in launch.env)) launch.env[ACCOUNTS.share.plugins.seedEnv] = seed.path;
      const mcp = join(folder, ACCOUNTS.share.mcp.file);
      if ((share.mode === 'share' || (share.mode === 'selected' && share.selected.includes(ACCOUNTS.share.mcp.id))) && existsSync(mcp)) launch.mcpConfig = mcp;
    }
    return launch;
  }

  /** IDX-68: Settings ▸ Accounts ▸ Add. Secret fields are sealed first (asks the desktop for the key when needed). */
  async create(kind: AccountKindId, label: string, config: Partial<AccountConfig> = {}, sharing?: ShareMode): Promise<Profile> {
    const info = ACCOUNT_KIND_INFO[kind];
    if (!info.addable && !ISOLATED.has(kind)) throw conflict(`${info.label} is built in and cannot be added again`);
    const cleaned = this.cleanConfig(config);
    if (kind === 'acp-home') {
      const agentId = cleaned.acpAgentId;
      if (!agentId) throw conflict(ACP_COPY.needsAgent);
      const agent = this.deps.db.prepare('SELECT name, mark FROM acp_agents WHERE id = ?').get(agentId) as { name: string; mark: string } | undefined;
      if (!agent) throw notFound('agent', agentId);
      if (!cleaned.acpName) cleaned.acpName = agent.name;
      if (!cleaned.acpMark) cleaned.acpMark = agent.mark;
    }
    this.guardLabel(label);
    await this.guardFolder(info.provider, cleaned);
    if (kind === CLAUDE_SIGNINS.kind) await this.guardSlot(cleaned.secureStorageDir ?? '');
    if (Object.keys(cleaned).some(isSecretField)) await this.secrets.whenUnlocked(SECRETS.saveWaitMs);
    const id = randomUUID();
    this.deps.db.transaction(() => {
      const stored: StoredConfig = {};
      for (const [k, v] of Object.entries(cleaned)) stored[k] = isSecretField(k) ? { kind: 'secret', ref: this.secrets.put(v, maskEnvValue(v)) } : v;
      // Share my setup is the default for a new sign-in account that has a folder of its own (Rahul, 15 Oct 2026).
      const mode = this.shareable(kind, stored) ? sharing ?? 'share' : null;
      this.deps.db.prepare('INSERT INTO profiles (id, label, provider, env, kind, config, sharing_mode) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(id, label.trim(), info.provider, '{}', kind, JSON.stringify(stored), mode);
    })();
    // IDX-274: the row exists first, the folder second; if the folder cannot be made, neither is left behind.
    try {
      await this.prepare(id);
    } catch (e) {
      this.delete(id, { retire: false });
      throw e;
    }
    return this.get(id);
  }

  /** Whether an account row exists (the one lookup a sign-in terminal, a check and the account list all share). */
  exists(id: string): boolean {
    return this.deps.db.prepare('SELECT 1 FROM profiles WHERE id = ?').get(id) !== undefined;
  }

  /** IDX-68: rename and/or change config fields (null clears one; absent keeps it). */
  async update(id: string, patch: { label?: string | undefined; config?: Record<string, string | null> | undefined }): Promise<Profile> {
    const current = this.row(id);
    const config = patch.config ?? {};
    for (const [k, v] of Object.entries(config)) {
      if (!CONFIG_KEYS.has(k)) throw conflict(`Unknown account setting: ${k}`);
      if (v !== null && v.trim() !== '') { checkEnum(k, v.trim()); config[k] = this.plainFolder(k, checkValue(k, v.trim())); }
    }
    if (patch.label !== undefined && patch.label.trim() !== '' && patch.label.trim() !== current.label) this.guardLabel(patch.label, id);
    await this.guardFolder(current.provider, Object.fromEntries(Object.entries(config).filter((e): e is [string, string] => e[1] !== null && e[1].trim() !== '').map(([k, v]) => [k, v.trim()])), id);
    if (kindOf(current) === CLAUDE_SIGNINS.kind && config.secureStorageDir !== undefined) await this.guardSlot(config.secureStorageDir ?? '', id);
    if (Object.entries(config).some(([k, v]) => v !== null && v.trim() !== '' && isSecretField(k))) await this.secrets.whenUnlocked(SECRETS.saveWaitMs);
    this.deps.db.transaction(() => {
      const r = this.row(id);
      const stored = parseEnv(r.config);
      for (const [k, raw] of Object.entries(config)) {
        const previous = stored[k];
        const v = raw?.trim() ?? '';
        if (v === '') delete stored[k];
        else stored[k] = isSecretField(k) ? { kind: 'secret', ref: this.secrets.put(v, maskEnvValue(v)) } : v;
        if (previous !== undefined && isRef(previous)) this.secrets.remove(previous.ref);
      }
      const label = patch.label?.trim() || r.label;
      this.deps.db.prepare('UPDATE profiles SET label = ?, config = ? WHERE id = ?').run(label, JSON.stringify(stored), id);
    })();
    await this.prepare(id);
    return this.get(id);
  }

  /**
   * IDX-68: removes an added account. Its saved secrets go; its chats move to the provider's default account (never to
   * another metered one). IDX's own folder for it is left on disk (it holds the CLI's own login; the user signs out
   * with the CLI first if they want it revoked).
   */
  delete(id: string, opts: { retire?: boolean } = {}): void {
    const r = this.row(id);
    const kind = kindOf(r);
    if (kind === 'acp') throw conflict(ACP_COPY.removeAccount);
    if (!ACCOUNT_KIND_INFO[kind].addable && !ISOLATED.has(kind) && ([...Object.values(ACCOUNTS.defaultIds), ACCOUNTS.antigravityDefaultId] as string[]).includes(id)) throw conflict('The built-in accounts cannot be removed');
    // IDX-277: the folder is never touched. It is remembered on the quiet "Folders IDX no longer uses" list instead.
    const folder = opts.retire === false ? undefined : this.folder(id);
    const lastUsedAt = this.lastUsed(id);
    this.deps.db.transaction(() => {
      if (folder !== undefined && existsSync(folder)) {
        this.deps.db.prepare('INSERT OR REPLACE INTO retired_folders (path, label, provider, origin, removed_at, last_used_at) VALUES (?, ?, ?, ?, ?, ?)')
          .run(folder, r.label, r.provider, r.folder_origin ?? 'idx-made', this.deps.now(), lastUsedAt ?? null);
      }
      for (const v of [...Object.values(parseEnv(r.env)), ...Object.values(parseEnv(r.config))]) if (isRef(v)) this.secrets.remove(v.ref);
      // An Antigravity account's chats go to the Antigravity default, never to the Gemini CLI default (a different agent).
      // An extra account of an added agent goes back to that agent's own first account.
      let fallback: string;
      if (kind === 'acp-home') {
        const agentId = typeof parseEnv(r.config).acpAgentId === 'string' ? parseEnv(r.config).acpAgentId as string : '';
        const row = this.deps.db.prepare(`SELECT id FROM profiles WHERE kind = 'acp' AND json_extract(config, '$.acpAgentId') = ?`).get(agentId) as { id: string } | undefined;
        if (!row) throw conflict(ACP_COPY.needsAgent);
        fallback = row.id;
      } else fallback = ACCOUNT_KIND_INFO[kind].agent === 'antigravity' ? ACCOUNTS.antigravityDefaultId : this.defaultFor(r.provider);
      this.deps.db.prepare('UPDATE sessions SET profile_id = ? WHERE profile_id = ?').run(fallback, id);
      this.deps.db.prepare('DELETE FROM account_consents WHERE profile_id = ?').run(id);
      this.deps.db.prepare('DELETE FROM profiles WHERE id = ?').run(id);
    })();
  }

  hasConsent(id: string, projectId: string): boolean {
    return this.deps.db.prepare('SELECT 1 FROM account_consents WHERE profile_id = ? AND project_id = ?').get(id, projectId) !== undefined;
  }

  /** IDX-68: the user confirmed a metered account for this project (once). */
  consent(id: string, projectId: string): Profile {
    this.row(id);
    this.deps.db.prepare('INSERT OR IGNORE INTO account_consents (profile_id, project_id, created_at) VALUES (?, ?, ?)').run(id, projectId, this.deps.now());
    return this.get(id);
  }

  /**
   * IDX-68 hard rule: a metered account runs only in a project where the user confirmed it. `consentNow` = the user
   * just confirmed it in this request (recorded). Throws the user-facing reason otherwise.
   */
  requireConsent(id: string, projectId: string, consentNow: boolean | undefined): void {
    if (!this.isMetered(id)) return;
    if (consentNow === true) { this.consent(id, projectId); return; }
    if (!this.hasConsent(id, projectId)) throw conflict(ACCOUNTS.copy.meteredRequired);
  }

  /**
   * Sets one env var (null clears it) and returns the masked copy for the wire. A value is sealed first: when the key
   * is not loaded yet this asks the desktop for it (the first Keychain access) and waits; with no usable store it
   * refuses. Clearing never needs the key.
   */
  async setEnv(id: string, name: string, value: string | null): Promise<Profile> {
    this.row(id); // 404 before anything else
    if (value !== null) await this.secrets.whenUnlocked(SECRETS.saveWaitMs);
    this.deps.db.transaction(() => {
      const env = parseEnv(this.row(id).env);
      const previous = env[name];
      if (value === null) delete env[name];
      else env[name] = { kind: 'secret', ref: this.secrets.put(value, maskEnvValue(value)) };
      this.deps.db.prepare('UPDATE profiles SET env = ? WHERE id = ?').run(JSON.stringify(env), id);
      if (previous !== undefined && isRef(previous)) this.secrets.remove(previous.ref);
    })();
    return this.get(id);
  }

  /** Whether any account still holds a pre-IDX-34 plaintext value (the key is needed to migrate it). */
  hasPlaintext(): boolean {
    return (this.deps.db.prepare('SELECT env, config FROM profiles').all() as Array<{ env: string; config: string }>)
      .some((r) => Object.values(parseEnv(r.env)).some((v) => !isRef(v))
        || Object.entries(parseEnv(r.config)).some(([k, v]) => isSecretField(k) && !isRef(v)));
  }

  /**
   * IDX-34 migration: seals every pre-IDX-34 plaintext env value (and secret config field) and overwrites its row.
   * Runs on the first unlock (SQL migrations cannot encrypt). Returns how many values moved.
   */
  encryptPlaintext(): number {
    let moved = 0;
    this.deps.db.transaction(() => {
      for (const r of this.deps.db.prepare('SELECT id, env, config FROM profiles').all() as Array<Pick<ProfileRow, 'id' | 'env' | 'config'>>) {
        const env = parseEnv(r.env);
        const config = parseEnv(r.config);
        let changed = false;
        for (const [k, v] of Object.entries(env)) {
          if (isRef(v)) continue;
          env[k] = { kind: 'secret', ref: this.secrets.put(v, maskEnvValue(v)) };
          changed = true;
          moved++;
        }
        for (const [k, v] of Object.entries(config)) {
          if (!isSecretField(k) || isRef(v)) continue;
          config[k] = { kind: 'secret', ref: this.secrets.put(v, maskEnvValue(v)) };
          changed = true;
          moved++;
        }
        if (changed) this.deps.db.prepare('UPDATE profiles SET env = ?, config = ? WHERE id = ?').run(JSON.stringify(env), JSON.stringify(config), r.id);
      }
    })();
    if (moved > 0) this.deps.db.pragma('wal_checkpoint(TRUNCATE)');
    return moved;
  }

  /** The folder IDX made (or uses) for an account's CLI login, if it has one. */
  folder(id: string): string | undefined {
    const r = this.row(id);
    const kind = kindOf(r);
    const config = parseEnv(r.config);
    const own = (k: string): string | undefined => (typeof config[k] === 'string' && (config[k] as string).trim() !== '' ? (config[k] as string) : undefined);
    if (kind === 'claude-subscription') return own('configDir') ?? accountFolder(this.deps.paths.root, id, kind);
    if (kind === 'gemini-google') return own('geminiHome') ?? accountFolder(this.deps.paths.root, id, kind);
    return accountFolder(this.deps.paths.root, id, kind);
  }

  private async prepare(id: string): Promise<void> {
    const r = this.row(id);
    const kind = kindOf(r);
    const config = parseEnv(r.config);
    // Only folders IDX owns are made/linked; an "existing folder" the user named is used as it is.
    const ownsFolder = (kind === 'claude-subscription' && config.configDir === undefined)
      || (geminiAuthTypeFor(kind) !== undefined && config.geminiHome === undefined)
      || kind === 'antigravity-google'
      || (ACP_OWN_FOLDER_KINDS as readonly string[]).includes(kind);
    const folder = accountFolder(this.deps.paths.root, id, kind);
    if (ownsFolder && folder && this.opts.prepareFolder) await this.opts.prepareFolder({ id, kind, folder, sharing: this.sharing(id) });
    this.recordFolder(id, this.deps.now());
  }

  /**
   * IDX-277: writes down which folder an account uses and who made it (`idx-made`, or `adopted` when the user named an existing
   * one). The first record keeps its time; a changed folder starts a new one. Idempotent, never moves or writes in a folder.
   */
  private recordFolder(id: string, createdAt: number): void {
    const r = this.row(id);
    const folder = this.folder(id);
    if (folder === undefined) return;
    const config = parseEnv(r.config);
    const adopted = (kindOf(r) === 'claude-subscription' && typeof config.configDir === 'string' && config.configDir.trim() !== '')
      || (kindOf(r) === 'gemini-google' && typeof config.geminiHome === 'string' && config.geminiHome.trim() !== '');
    const origin = adopted ? 'adopted' : 'idx-made';
    if (r.folder === folder && r.folder_origin === origin) return;
    this.deps.db.prepare('UPDATE profiles SET folder = ?, folder_origin = ?, folder_created_at = ? WHERE id = ?')
      .run(folder, origin, r.folder === folder ? (r.folder_created_at ?? createdAt) : createdAt, id);
    this.deps.db.prepare('DELETE FROM retired_folders WHERE path = ?').run(folder); // taken into use again
  }

  /** IDX-277 migration (design section 7): rows that predate recorded folders get theirs written down, never moved or rewritten. */
  private recordFolders(): void {
    for (const r of this.deps.db.prepare('SELECT id, folder FROM profiles WHERE folder IS NULL').all() as Array<{ id: string; folder: string | null }>) {
      let at = this.deps.now();
      const f = this.folder(r.id);
      if (f === undefined) continue;
      try { at = Math.round(statSync(f).birthtimeMs) || at; } catch { /* not on disk yet: recorded when it is made */ }
      this.recordFolder(r.id, at);
    }
  }

  /** Whether "Share my setup" applies: a sign-in account whose folder the app made (an adopted folder is used as it is). */
  private shareable(kind: AccountKindId, config: StoredConfig): boolean {
    // An existing folder the user named (`configDir` / `geminiHome`) is used as it is.
    return ACCOUNTS.share.kinds.includes(kind) && config.configDir === undefined && config.geminiHome === undefined;
  }

  /** How the account uses the user's own setup; undefined when sharing does not apply to it. */
  sharing(id: string): { mode: ShareMode; selected: string[] } | undefined {
    const r = this.row(id);
    if (!this.shareable(kindOf(r), parseEnv(r.config))) return undefined;
    const mode = (ACCOUNTS.share.modes as readonly string[]).includes(r.sharing_mode ?? '') ? (r.sharing_mode as ShareMode) : ACCOUNTS.share.legacyMode;
    let selected: string[] = [];
    try { const j = JSON.parse(r.sharing_items ?? '[]') as unknown; if (Array.isArray(j)) selected = j.filter((x): x is string => typeof x === 'string'); } catch { /* none */ }
    return { mode, selected };
  }

  /** Picks how the account uses the user's own setup, then re-applies it (links are made or removed; nothing else is touched). */
  async setSharing(id: string, mode: ShareMode, selected: string[] = []): Promise<Profile> {
    if (!this.sharing(id)) throw conflict(ACCOUNTS.share.copy.reasonDefaultOnly);
    this.deps.db.prepare('UPDATE profiles SET sharing_mode = ?, sharing_items = ? WHERE id = ?').run(mode, JSON.stringify(selected), id);
    await this.prepare(id);
    return this.get(id);
  }

  /** The newest chat that ran on this account (epoch ms), or undefined when none did. */
  private lastUsed(id: string): number | undefined {
    const row = this.deps.db.prepare('SELECT MAX(last_event_at) AS t FROM sessions WHERE profile_id = ?').get(id) as { t: number | null } | undefined;
    return row?.t ?? undefined;
  }

  /** Ticket 282: the user's own one-line note (empty clears it). Never sent anywhere. */
  setNote(id: string, note: string): void {
    this.row(id);
    this.deps.db.prepare('UPDATE profiles SET note = ? WHERE id = ?').run(note.trim().slice(0, ACCOUNTS.info.noteMax) || null, id);
  }

  note(id: string): string | undefined { return this.row(id).note ?? undefined; }

  /** Ticket 282: how many projects and chats have used this account, and when last (the app's own records). */
  usedBy(id: string): { projects: number; chats: number; lastUsedAt?: number } {
    const r = this.deps.db.prepare('SELECT COUNT(DISTINCT project_id) AS p, COUNT(*) AS c, MAX(last_event_at) AS t FROM sessions WHERE profile_id = ?').get(id) as { p: number; c: number; t: number | null };
    return { projects: r.p, chats: r.c, ...(r.t === null ? {} : { lastUsedAt: r.t }) };
  }

  /** IDX-277: the Check of an account just finished. */
  markChecked(id: string, at: number): void {
    this.deps.db.prepare('UPDATE profiles SET last_checked_at = ? WHERE id = ?').run(at, id);
  }

  /** IDX-277: folders left on disk by removed accounts, with their size (counted up to a cap) and whether a CLI may be using them. */
  async retired(): Promise<RetiredFolder[]> {
    const rows = this.deps.db.prepare('SELECT * FROM retired_folders ORDER BY removed_at DESC').all() as Array<{
      path: string; label: string; provider: Provider; origin: 'idx-made' | 'adopted'; removed_at: number; last_used_at: number | null;
    }>;
    const out: RetiredFolder[] = [];
    for (const r of rows) {
      const exists = existsSync(r.path);
      const size = exists ? await folderSize(r.path) : undefined;
      out.push({
        path: r.path, label: r.label, provider: r.provider, origin: r.origin, removedAt: r.removed_at,
        ...(r.last_used_at === null ? {} : { lastUsedAt: r.last_used_at }),
        exists, inUse: exists ? await folderInUse(r.provider, r.path) : false,
        ...(size ? { sizeBytes: size.bytes, sizeComplete: size.complete } : {}),
      });
    }
    return out;
  }

  /** Whether a path is on the leftover list (the only paths Reveal and Delete accept besides an account's own folder). */
  isRetired(path: string): boolean {
    return this.deps.db.prepare('SELECT 1 FROM retired_folders WHERE path = ?').get(path) !== undefined;
  }

  /** IDX-277: forget a leftover entry. The folder is not touched. */
  dismissRetired(path: string): void {
    this.deps.db.prepare('DELETE FROM retired_folders WHERE path = ?').run(path);
  }

  /**
   * IDX-277 "Also delete files". Only a folder on the leftover list, only with the removed account's name typed, never one a CLI may be
   * using, never an adopted one unless the user says they made it, never a place an account or a default setup still uses.
   * Sign-ins in the Mac's secure storage are not touched.
   */
  async deleteRetired(path: string, confirmName: string, iMadeIt: boolean): Promise<void> {
    const copy = ACCOUNTS.folder.copy;
    const r = this.deps.db.prepare('SELECT * FROM retired_folders WHERE path = ?').get(path) as
      { path: string; label: string; provider: Provider; origin: string } | undefined;
    if (!r) throw conflict(copy.refusedUnknown);
    if (r.label.trim() === '' || confirmName.trim() !== r.label) throw conflict(copy.refusedName);
    if (!plainAbsolute(r.path)) throw conflict(copy.refusedUnsafe);
    if (r.origin === 'adopted' && !iMadeIt) throw conflict(copy.refusedAdopted);
    if (await folderInUse(r.provider, r.path)) throw conflict(copy.refusedInUse);
    const home = this.opts.home ?? homedir();
    const target = samePlace(r.path, home);
    const why = unsafeToDelete(target, { home: samePlace(home, home), dataRoot: samePlace(this.deps.paths.root, home), protectedPlaces: this.protectedPlaces() });
    if (why) throw conflict(why);
    await deleteFolderFiles(r.path);
    this.dismissRetired(path);
  }

  /** Every place that is still in use: the folders of existing accounts and the default roots of both CLIs. */
  private protectedPlaces(): string[] {
    const home = this.opts.home ?? homedir();
    const places = this.list().flatMap((a) => (a.folder ? [samePlace(a.folder, home)] : []));
    places.push(...this.defaultRoots().map((d) => samePlace(d, home)));
    return places;
  }

  /** The home the plain `gemini` uses (its `.gemini` folder lives inside). */
  defaultGeminiHome(): string {
    return (this.opts.env ?? process.env)[ACCOUNTS.env.geminiHome]?.trim() || (this.opts.home ?? homedir());
  }

  /** The Claude config folder the plain `claude` uses. */
  defaultClaudeDir(): string {
    const home = this.opts.home ?? homedir();
    return (this.opts.env ?? process.env)[ACCOUNTS.env.claudeConfigDir]?.trim() || join(home, ACCOUNTS.claudeDefaultConfigRelative);
  }

  /** The file that holds the user's own MCP servers: `.claude.json` beside a custom config folder, else in the home folder (docs: user scope). */
  defaultClaudeJson(): string {
    const home = this.opts.home ?? homedir();
    const custom = (this.opts.env ?? process.env)[ACCOUNTS.env.claudeConfigDir]?.trim();
    return custom ? join(custom, ACCOUNTS.share.mcp.sourceFile) : join(home, ACCOUNTS.share.mcp.sourceFile);
  }

  /** The folders the built-in accounts use: Claude's config folder, and Gemini's `.gemini` inside its home. */
  private defaultRoots(): string[] {
    const home = this.opts.home ?? homedir();
    const env = this.opts.env ?? process.env;
    const claude = env[ACCOUNTS.env.claudeConfigDir]?.trim() || join(home, ACCOUNTS.claudeDefaultConfigRelative);
    const gemini = join(env[ACCOUNTS.env.geminiHome]?.trim() || home, '.gemini');
    return [claude, gemini];
  }

  /** IDX-274: two accounts with one name cannot be told apart in a chat's chip ("Personal" twice). Case and spaces do not count. */
  private guardLabel(label: string, selfId?: string): void {
    const want = label.trim().toLowerCase();
    if (want === '') throw conflict(ACCOUNTS.copy.nameRequired);
    const clash = this.list().find((a) => a.id !== selfId && a.label.trim().toLowerCase() === want);
    if (clash) throw conflict(ACCOUNTS.copy.duplicateName(clash.label));
  }

  /**
   * Ticket 281: the checks for a folder the user already has, as a table (exists and is a folder, looks like a CLI folder, not the
   * default setup, not inside or holding another folder in use, not used by another account here, not in use by a running CLI).
   * Names and times only. A `block` stops the account being saved; a `warn` explains and allows.
   */
  async validateFolder(provider: Provider, typed: string, selfId?: string): Promise<FolderValidation> {
    const V = ACCOUNTS.validate.copy;
    // IDX-459: a Cursor account has no folder IDX manages; its sign-in is the CLI's own.
    if (provider === 'cursor') return { path: typed, ok: false, checks: [{ id: 'exists', state: 'block', text: 'Cursor accounts do not use a folder.' }] };
    if (provider === 'codex') return { path: typed, ok: false, checks: [{ id: 'exists', state: 'block', text: 'Codex accounts do not use a folder.' }] };
    if (provider === 'kimi') return { path: typed, ok: false, checks: [{ id: 'exists', state: 'block', text: 'Kimi accounts do not use a folder.' }] };
    if (provider === 'opencode') return { path: typed, ok: false, checks: [{ id: 'exists', state: 'block', text: 'OpenCode accounts do not use a folder.' }] };
    if (provider === 'acp') return { path: typed, ok: false, checks: [{ id: 'exists', state: 'block', text: 'An added agent keeps its own folder.' }] };
    const home = this.opts.home ?? homedir();
    const env = this.opts.env ?? process.env;
    const path = samePlace(typed.trim(), home);
    const checks: FolderValidation['checks'] = [];
    if (typed.split(/[\\/]/).includes('..')) checks.push({ id: 'plain', state: 'block', text: ACCOUNTS.copy.folderDotDot });
    const st = await stat(path).catch(() => undefined);
    if (!st) checks.push({ id: 'exists', state: 'block', text: V.missing });
    else if (!st.isDirectory()) checks.push({ id: 'exists', state: 'block', text: V.notFolder });
    else {
      checks.push({ id: 'exists', state: 'ok', text: V.exists });
      const names = await folderNames(path);
      const markers = provider === 'claude' ? ACCOUNTS.folder.looksLike.claude : ACCOUNTS.folder.looksLike.gemini;
      if (names.length === 0) checks.push({ id: 'looks', state: 'ok', text: V.empty });
      else if (names.some((n) => markers.includes(n))) checks.push({ id: 'looks', state: 'ok', text: provider === 'claude' ? V.looksClaude : V.looksGemini });
      else checks.push({ id: 'looks', state: 'warn', text: V.looksOther(provider === 'claude' ? 'Claude Code' : 'Gemini') });
    }
    // Everything already in use, whichever CLI it belongs to: both default setups and every account's folder.
    const owners: Array<{ label: string; place: string; isDefault: boolean; exactOnly?: boolean }> = [];
    const defaultsOf = [
      { provider: 'claude' as const, place: env[ACCOUNTS.env.claudeConfigDir]?.trim() || join(home, ACCOUNTS.claudeDefaultConfigRelative) },
      { provider: 'gemini' as const, place: join(env[ACCOUNTS.env.geminiHome]?.trim() || home, '.gemini') },
    ];
    for (const d of defaultsOf) {
      const acct = this.list().find((a) => a.id === ACCOUNTS.defaultIds[d.provider]);
      if (acct && acct.id !== selfId) owners.push({ label: acct.label, place: samePlace(d.place, home), isDefault: true });
    }
    // The Gemini home itself (the folder that holds .gemini) is the default account's folder too.
    const geminiDefaultHome = this.list().find((a) => a.id === ACCOUNTS.defaultIds.gemini);
    if (geminiDefaultHome && geminiDefaultHome.id !== selfId) owners.push({ label: geminiDefaultHome.label, place: samePlace(env[ACCOUNTS.env.geminiHome]?.trim() || home, home), isDefault: true, exactOnly: true });
    for (const a of this.list()) {
      if (a.id === selfId || !a.folder || (Object.values(ACCOUNTS.defaultIds) as string[]).includes(a.id)) continue;
      owners.push({ label: a.label, place: samePlace(a.folder, home), isDefault: false });
    }
    const sameHome = owners.find((o) => o.place === path);
    // The Gemini home is a whole user folder: only the same place or a folder holding it counts, not everything inside it.
    const related = owners.find((o) => { const r = relation(path, o.place); return o.exactOnly ? r === 'same' || r === 'holds' : r !== 'apart'; });
    if (sameHome) checks.push({ id: 'free', state: 'block', text: ACCOUNTS.copy.duplicateFolder(sameHome.label) });
    else if (related?.isDefault) checks.push({ id: 'free', state: 'block', text: ACCOUNTS.copy.folderIsDefault(related.label) });
    else if (related) checks.push({ id: 'free', state: 'block', text: ACCOUNTS.copy.folderNested(related.label) });
    else checks.push({ id: 'free', state: 'ok', text: `${V.notDefault} ${V.free}` });
    if (st?.isDirectory() && await folderInUse(provider, path)) checks.push({ id: 'in-use', state: 'warn', text: V.inUse });
    return { path, ok: !checks.some((c) => c.state === 'block'), checks };
  }

  /** IDX-274: one sign-in folder belongs to one account; a folder the user names must pass `validateFolder` (a block refuses it). */
  private async guardFolder(provider: Provider, config: Record<string, string>, selfId?: string): Promise<void> {
    const typed = provider === 'claude' ? config.configDir : config.geminiHome;
    if (typed === undefined || typed.trim() === '') return;
    const checks = (await this.validateFolder(provider, typed, selfId)).checks;
    // Whose folder it is says more than that it is missing, so that block is reported first.
    const block = checks.find((c) => c.state === 'block' && c.id === 'free') ?? checks.find((c) => c.state === 'block');
    if (block) throw conflict(block.text);
  }

  /** IDX-1340: the Keychain slot folders and Claude folders accounts here already use, with their labels. */
  private usedSlots(selfId?: string): UsedSlot[] {
    const out: UsedSlot[] = [];
    for (const r of this.deps.db.prepare('SELECT * FROM profiles').all() as ProfileRow[]) {
      if (r.id === selfId || r.provider !== 'claude') continue;
      const c = parseEnv(r.config);
      for (const k of ['secureStorageDir', 'configDir'] as const) {
        const v = c[k];
        if (typeof v === 'string' && v.trim() !== '') out.push({ label: r.label, path: v });
      }
    }
    return out;
  }

  private defaultClaudeConfigDir(): string {
    const env = this.opts.env ?? process.env;
    return env[ACCOUNTS.env.claudeConfigDir]?.trim() || join(this.opts.home ?? homedir(), ACCOUNTS.claudeDefaultConfigRelative);
  }

  /** IDX-1340: Claude sign-ins already on this Mac (names only; never a file's contents). */
  claudeSignIns(): Promise<ClaudeSignInCandidate[]> {
    return scanClaudeSignIns({ home: this.opts.home ?? homedir(), used: this.usedSlots(), ...(this.opts.signInFs ? { fs: this.opts.signInFs } : {}) });
  }

  /** IDX-1340: the checks for a Keychain slot folder typed by hand. */
  validateSlot(typed: string, selfId?: string): Promise<FolderValidation> {
    return validateSlotFolder({ typed, home: this.opts.home ?? homedir(), defaultConfigDir: this.defaultClaudeConfigDir(), used: this.usedSlots(selfId), ...(this.opts.signInFs ? { fs: this.opts.signInFs } : {}) });
  }

  private async guardSlot(path: string, selfId?: string): Promise<void> {
    if (path.trim() === '') throw conflict('Needs its Keychain slot folder');
    const r = await this.validateSlot(path, selfId);
    const block = r.checks.find((c) => c.state === 'block');
    if (block) throw conflict(block.text);
  }

  private cleanConfig(config: Partial<AccountConfig>): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(config)) {
      if (!CONFIG_KEYS.has(k)) throw conflict(`Unknown account setting: ${k}`);
      if (typeof v === 'string' && v.trim() !== '') { checkEnum(k, v.trim()); out[k] = this.plainFolder(k, checkValue(k, v.trim())); }
    }
    return out;
  }

  /**
   * A folder the user typed is stored in one plain form: `~` expanded, no trailing slash, and no `..` at all (after a symlink a
   * lexical `..` names another place than the one that was checked). Other settings pass through unchanged.
   */
  private plainFolder(key: string, value: string): string {
    if (key !== 'configDir' && key !== 'geminiHome' && key !== 'secureStorageDir') return value;
    if (value.split(/[\\/]/).includes('..')) throw conflict(ACCOUNTS.copy.folderDotDot);
    const home = this.opts.home ?? homedir();
    return resolve(value === '~' ? home : value.startsWith('~/') ? join(home, value.slice(2)) : value);
  }

  private row(id: string): ProfileRow {
    const row = this.deps.db.prepare('SELECT * FROM profiles WHERE id = ?').get(id) as ProfileRow | undefined;
    if (!row) throw notFound('profile', id);
    return row;
  }

  private toPublic(r: ProfileRow): Profile {
    const env = parseEnv(r.env);
    const config = parseEnv(r.config);
    const kind = kindOf(r);
    const mask = (v: StoredEnvValue): string => (isRef(v) ? (this.secrets.hint(v.ref) ?? REDACTED) : maskEnvValue(v));
    const metered = this.meteredOf(r, Object.keys(env), plainOf(config));
    const consented = metered
      ? (this.deps.db.prepare('SELECT project_id FROM account_consents WHERE profile_id = ?').all(r.id) as Array<{ project_id: string }>).map((x) => x.project_id)
      : [];
    const folder = this.folder(r.id);
    return {
      id: r.id,
      label: r.label,
      provider: r.provider,
      env: Object.fromEntries(Object.entries(env).map(([k, v]) => [k, mask(v)])),
      ...(r.model === null ? {} : { model: r.model }),
      kind,
      config: Object.fromEntries(Object.entries(config).map(([k, v]) => [k, isSecretField(k) ? mask(v) : (v as string)])) as AccountConfig,
      metered,
      consentedProjects: consented,
      ...(folder ? { folder } : {}),
      ...(folder && r.folder_origin ? { folderOrigin: r.folder_origin as 'idx-made' | 'adopted' } : {}),
      ...(folder && r.folder_created_at !== null ? { folderCreatedAt: r.folder_created_at } : {}),
      ...(folder ? usedAt(this.lastUsed(r.id)) : {}),
      ...(folder && r.last_checked_at !== null ? { lastCheckedAt: r.last_checked_at } : {}),
      ...(this.shareable(kind, config) ? { sharingMode: this.sharing(r.id)?.mode as ShareMode } : {}),
    };
  }
}

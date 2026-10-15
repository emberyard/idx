import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { ACCOUNTS, ACCOUNT_KIND_INFO, ACCOUNT_KINDS, ANTIGRAVITY, SECRETS, type AccountKindId } from '@idx/protocol/config';
import type { AccountConfig, Profile, Provider } from '@idx/protocol/schemas';
import { accountFolder, buildAccountEnv, geminiAuthTypeFor, meteredAccount, missingConfig, type LaunchEnv } from '../accounts/account-env.js';
import type { HostDeps } from '../context.js';
import { conflict, notFound } from '../errors.js';
import type { SecretStore } from '../secrets/secret-store.js';

/**
 * What `profiles.env` (and a secret field of `profiles.config`) holds per variable. Since IDX-34 every value is a
 * `{kind:'secret', ref}` into the `secrets` table; a bare string is a pre-IDX-34 plaintext value that
 * `encryptPlaintext` replaces on the first unlock.
 */
export type StoredEnvValue = string | { kind: 'secret'; ref: string };
type StoredEnv = Record<string, StoredEnvValue>;
type StoredConfig = Record<string, StoredEnvValue>;

interface ProfileRow { id: string; label: string; provider: Provider; env: string; model: string | null; kind: string; config: string }

export const REDACTED = '••••';
/** Values shorter than this are fully masked: showing their last 2 chars would reveal too much of them. */
const MIN_HINT_LENGTH = 8;

/**
 * Every env value is masked for the wire, no name heuristics (DB_PASS, DATABASE_URL, GITHUB_PAT… all leak under an
 * allow/deny list). Keys stay visible; long values keep their last 2 chars so the user can tell keys apart.
 */
export const maskEnvValue = (v: string): string => (v.length >= MIN_HINT_LENGTH ? `${REDACTED}${v.slice(-2)}` : REDACTED);

const isRef = (v: StoredEnvValue): v is { kind: 'secret'; ref: string } => typeof v === 'object' && v !== null && v.kind === 'secret';
const parseEnv = (json: string): StoredEnv => JSON.parse(json) as StoredEnv;
const isSecretField = (k: string): boolean => ACCOUNTS.secretFields.includes(k);
const CONFIG_KEYS = new Set<string>([
  'configDir', 'secureStorageDir', 'geminiHome', 'apiKey', 'awsProfile', 'awsAccessKeyId', 'awsSecretAccessKey', 'awsSessionToken',
  'awsBearerToken', 'region', 'gcpProject', 'gcpCredentialsFile', 'googleApiKey', 'model', 'opusModel', 'sonnetModel', 'haikuModel',
  'baseUrl', 'authToken', 'authHeader', 'models', 'endpointMode', 'googleAccountType', 'googleEmail',
]);
/** IDX-78: config fields with a fixed set of values. */
const ENUM_KEYS: Record<string, readonly string[]> = { authHeader: ACCOUNTS.custom.authHeaders, endpointMode: ACCOUNTS.custom.modes, googleAccountType: ANTIGRAVITY.googleAccountTypes };
const checkEnum = (k: string, v: string): void => {
  const allowed = ENUM_KEYS[k];
  if (allowed && !allowed.includes(v)) throw conflict(`${k} must be one of: ${allowed.join(', ')}`);
};
/** The plain (non-secret) config of a stored row, for metered checks. */
const plainOf = (c: StoredConfig): { endpointMode?: string; baseUrl?: string } => ({
  ...(typeof c.endpointMode === 'string' ? { endpointMode: c.endpointMode } : {}),
  ...(typeof c.baseUrl === 'string' ? { baseUrl: c.baseUrl } : {}),
});
const kindOf = (r: ProfileRow): AccountKindId =>
  (ACCOUNT_KINDS as readonly string[]).includes(r.kind) ? (r.kind as AccountKindId) : r.provider === 'gemini' ? 'gemini-default' : 'claude-default';

/** IDX-274: a folder compared as the same place however it is spelled (`~/x`, a trailing slash, a symlink). */
const samePlace = (p: string, home: string): string => {
  const abs = resolve(p === '~' ? home : p.startsWith('~/') ? join(home, p.slice(2)) : p);
  try { return realpathSync.native(abs); } catch { return abs; }
};

export interface ProfileServiceOptions {
  /** IDX-274: the user's home and environment, to know the folders the built-in accounts use (tests pass their own). */
  home?: string | undefined;
  env?: Readonly<Record<string, string | undefined>> | undefined;
  /** IDX-68: makes an account's own CLI folder (and shares the user's Claude chat history into it). */
  prepareFolder?: ((account: { id: string; kind: AccountKindId; folder: string }) => Promise<void>) | undefined;
}

/**
 * Accounts (IDX-68; "profiles" in the DB and on the wire). Each has a kind (ACCOUNT_KIND_INFO), plain + sealed config
 * and the user's extra env. The two defaults (`personal`, `gemini`) are the user's existing setup and change nothing.
 * IDX never reads or stores a Claude/Gemini login token: sign-in runs each CLI's own login with the account's env.
 */
export class ProfileService {
  constructor(private readonly deps: HostDeps, private readonly secrets: SecretStore, private readonly opts: ProfileServiceOptions = {}) {
    this.ensureAntigravityDefault();
  }

  /**
   * IDX-275: the built-in "Antigravity (your setup)" account. Made here (idempotent, no migration) so it never collides
   * with other schema work; it changes no env and holds no secret.
   */
  private ensureAntigravityDefault(): void {
    this.deps.db.prepare('INSERT OR IGNORE INTO profiles (id, label, provider, env, kind, config) VALUES (?, ?, ?, ?, ?, ?)')
      .run(ACCOUNTS.antigravityDefaultId, 'Antigravity', 'gemini', '{}', 'antigravity-default', '{}');
  }

  /** Every account with every secret masked. Raw values never leave the host. */
  list(): Profile[] {
    return (this.deps.db.prepare('SELECT * FROM profiles ORDER BY label').all() as ProfileRow[]).map((r) => this.toPublic(r));
  }

  /** What `profile.list` sends to windows (same as `list`: there is no unmasked profile shape any more). */
  listPublic(): Profile[] {
    return this.list();
  }

  get(id: string): Profile {
    return this.toPublic(this.row(id));
  }

  kind(id: string): AccountKindId {
    return kindOf(this.row(id));
  }

  /** Billed per token: by kind, or because the account's extra variables carry a metered credential (names only). */
  isMetered(id: string): boolean {
    const r = this.row(id);
    return meteredAccount(kindOf(r), Object.keys(parseEnv(r.env)), plainOf(parseEnv(r.config)));
  }

  /** The provider's built-in "your setup" account (never metered): what a chat falls back to, never a metered one. */
  defaultFor(provider: Provider): string {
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
  async resolveLaunch(id: string): Promise<LaunchEnv> {
    const r = this.row(id);
    const env = parseEnv(r.env);
    const config = parseEnv(r.config);
    if ([...Object.values(env), ...Object.values(config)].some(isRef)) await this.secrets.whenUnlocked(SECRETS.unlockWaitMs);
    const open = (v: StoredEnvValue): string => (isRef(v) ? this.secrets.read(v.ref) : v);
    const kind = kindOf(r);
    const plainConfig = Object.fromEntries(Object.entries(config).map(([k, v]) => [k, open(v)])) as AccountConfig;
    const missing = missingConfig(kind, plainConfig);
    if (missing) throw conflict(`${r.label}: ${missing}. Finish it in Settings ▸ Accounts.`);
    await this.prepare(id); // idempotent: also makes folders for accounts that predate them (migrated rows)
    return buildAccountEnv({
      id: r.id, kind, config: plainConfig, dataRoot: this.deps.paths.root,
      extraEnv: Object.fromEntries(Object.entries(env).map(([k, v]) => [k, open(v)])),
    });
  }

  /** IDX-68: Settings ▸ Accounts ▸ Add. Secret fields are sealed first (asks the desktop for the key when needed). */
  async create(kind: AccountKindId, label: string, config: Partial<AccountConfig> = {}): Promise<Profile> {
    const info = ACCOUNT_KIND_INFO[kind];
    if (!info.addable) throw conflict(`${info.label} is built in and cannot be added again`);
    const cleaned = this.cleanConfig(config);
    this.guardLabel(label);
    this.guardFolder(info.provider, cleaned);
    if (Object.keys(cleaned).some(isSecretField)) await this.secrets.whenUnlocked(SECRETS.saveWaitMs);
    const id = randomUUID();
    this.deps.db.transaction(() => {
      const stored: StoredConfig = {};
      for (const [k, v] of Object.entries(cleaned)) stored[k] = isSecretField(k) ? { kind: 'secret', ref: this.secrets.put(v, maskEnvValue(v)) } : v;
      this.deps.db.prepare('INSERT INTO profiles (id, label, provider, env, kind, config) VALUES (?, ?, ?, ?, ?, ?)')
        .run(id, label.trim(), info.provider, '{}', kind, JSON.stringify(stored));
    })();
    // IDX-274: the row exists first, the folder second; if the folder cannot be made, neither is left behind.
    try {
      await this.prepare(id);
    } catch (e) {
      this.delete(id);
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
      if (v !== null && v.trim() !== '') checkEnum(k, v.trim());
    }
    if (patch.label !== undefined && patch.label.trim() !== '' && patch.label.trim() !== current.label) this.guardLabel(patch.label, id);
    this.guardFolder(current.provider, Object.fromEntries(Object.entries(config).filter((e): e is [string, string] => e[1] !== null && e[1].trim() !== '').map(([k, v]) => [k, v.trim()])), id);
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
  delete(id: string): void {
    const r = this.row(id);
    const kind = kindOf(r);
    if (!ACCOUNT_KIND_INFO[kind].addable && ([...Object.values(ACCOUNTS.defaultIds), ACCOUNTS.antigravityDefaultId] as string[]).includes(id)) throw conflict('The built-in accounts cannot be removed');
    this.deps.db.transaction(() => {
      for (const v of [...Object.values(parseEnv(r.env)), ...Object.values(parseEnv(r.config))]) if (isRef(v)) this.secrets.remove(v.ref);
      // An Antigravity account's chats go to the Antigravity default, never to the Gemini CLI default (a different agent).
      const fallback = ACCOUNT_KIND_INFO[kind].agent === 'antigravity' ? ACCOUNTS.antigravityDefaultId : this.defaultFor(r.provider);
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
      || kind === 'antigravity-google';
    const folder = accountFolder(this.deps.paths.root, id, kind);
    if (ownsFolder && folder && this.opts.prepareFolder) await this.opts.prepareFolder({ id, kind, folder });
  }

  /** IDX-274: two accounts with one name cannot be told apart in a chat's chip ("Personal" twice). Case and spaces do not count. */
  private guardLabel(label: string, selfId?: string): void {
    const want = label.trim().toLowerCase();
    const clash = this.list().find((a) => a.id !== selfId && a.label.trim().toLowerCase() === want);
    if (clash) throw conflict(ACCOUNTS.copy.duplicateName(clash.label));
  }

  /**
   * IDX-274: one sign-in folder belongs to one account. A folder typed under Advanced must not be another account's
   * folder, nor the one the built-in "your setup" account already uses (that would be the same login twice).
   */
  private guardFolder(provider: Provider, config: Record<string, string>, selfId?: string): void {
    const typed = provider === 'claude' ? config.configDir : config.geminiHome;
    if (typed === undefined || typed.trim() === '') return;
    const home = this.opts.home ?? homedir();
    const env = this.opts.env ?? process.env;
    const want = samePlace(typed.trim(), home);
    const dflt = provider === 'claude'
      ? env[ACCOUNTS.env.claudeConfigDir]?.trim() || join(home, ACCOUNTS.claudeDefaultConfigRelative)
      : env[ACCOUNTS.env.geminiHome]?.trim() || home;
    const defaultId = ACCOUNTS.defaultIds[provider];
    const owners: Array<{ label: string; place: string }> = [];
    const def = this.list().find((a) => a.id === defaultId);
    if (def && selfId !== def.id) owners.push({ label: def.label, place: samePlace(dflt, home) });
    for (const a of this.list()) {
      if (a.id === selfId || a.provider !== provider || a.id === defaultId || !a.folder) continue;
      owners.push({ label: a.label, place: samePlace(a.folder, home) });
    }
    const clash = owners.find((o) => o.place === want);
    if (clash) throw conflict(ACCOUNTS.copy.duplicateFolder(clash.label));
  }

  private cleanConfig(config: Partial<AccountConfig>): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(config)) {
      if (!CONFIG_KEYS.has(k)) throw conflict(`Unknown account setting: ${k}`);
      if (typeof v === 'string' && v.trim() !== '') { checkEnum(k, v.trim()); out[k] = v.trim(); }
    }
    return out;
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
    const metered = meteredAccount(kind, Object.keys(env), plainOf(config));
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
    };
  }
}

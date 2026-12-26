import { isIPv4, isIPv6 } from 'node:net';
import { join } from 'node:path';
import { ACCOUNTS, ACCOUNT_KIND_INFO, ANTIGRAVITY, AGY_CHAT, parseModelIds, type AccountKindId } from '@idx/protocol/config';
import { ACP_OWN_FOLDER_KINDS } from '@idx/protocol/config-acp-agents';
import type { AccountConfig, Profile } from '@idx/protocol/schemas';

/** What an account does to its CLI's env: inherited `unset` vars are removed first, then `env` is applied. */
export interface LaunchEnv {
  env: Record<string, string>;
  unset: string[];
  /** IDX-287: the account's shared MCP servers file, when Share my setup wrote one. */
  mcpConfig?: string | undefined;
}

export interface AccountEnvInput {
  id: string;
  kind: AccountKindId;
  /** Plain config plus decrypted secret fields (host-only; never sent to a window). */
  config: AccountConfig;
  /** The user's own extra variables (Settings ▸ Accounts ▸ Extra variables); applied last. */
  extraEnv?: Record<string, string> | undefined;
  /** The IDX data root (per-account CLI folders live under `<root>/accounts/<id>/`). */
  dataRoot: string;
}

/**
 * Ticket 1389: kinds that may start a list or status process with their own HOME on macOS, each with the reason. Empty on purpose:
 * a command-line program started under a HOME with no login keychain makes macOS show "Keychain Not Found" on the person's screen.
 */
export const PROBE_HOME_ALLOWED: Readonly<Partial<Record<AccountKindId, string>>> = {};

/**
 * Ticket 1389: why a list or status process must NOT be started with this launch env (never started, so nothing can ask for the keychain),
 * or undefined when it is safe. macOS only: a HOME other than the host's own hides the login keychain from the child.
 */
export function probeHomeBlock(base: Readonly<Record<string, string | undefined>>, launch: Pick<LaunchEnv, 'env'>, platform: string, kind: AccountKindId): string | undefined {
  if (platform !== 'darwin') return undefined;
  const home = launch.env.HOME;
  if (home === undefined || home === base.HOME || PROBE_HOME_ALLOWED[kind] !== undefined) return undefined;
  return 'This account keeps its own home folder, so its list is read from a chat, not a background check.';
}

const has = (v: string | undefined): v is string => typeof v === 'string' && v.trim() !== '';
const without = (list: readonly string[], keep: Record<string, string>): string[] => list.filter((k) => !(k in keep));

/** The folder IDX makes for an account (Claude config dir / Gemini home). */
export function accountFolder(dataRoot: string, id: string, kind: AccountKindId): string | undefined {
  if (kind === 'claude-subscription') return join(dataRoot, ACCOUNTS.dirName, id, ACCOUNTS.claudeDirName);
  if (geminiAuthTypeFor(kind) !== undefined) return join(dataRoot, ACCOUNTS.dirName, id, ACCOUNTS.geminiHomeName);
  if (kind === 'antigravity-google') return join(dataRoot, ACCOUNTS.dirName, id, ANTIGRAVITY.homeName);
  if ((ACP_OWN_FOLDER_KINDS as readonly string[]).includes(kind)) return join(dataRoot, ACCOUNTS.dirName, id);
  return undefined;
}

/** The auth type a managed Gemini account's own settings file names (ACP reads it, not env). */
export function geminiAuthTypeFor(kind: AccountKindId): string | undefined {
  switch (kind) {
    case 'gemini-api-key': return ACCOUNTS.geminiAuthTypes.apiKey;
    case 'gemini-google': return ACCOUNTS.geminiAuthTypes.google;
    case 'gemini-vertex': return ACCOUNTS.geminiAuthTypes.vertex;
    default: return undefined;
  }
}

/**
 * True when the account bills per token: by kind, or because its extra variables carry a metered credential. A custom
 * endpoint is metered unless the user marked it "Local (free)" (IDX-78); a gateway follows the metered rules.
 */
export function meteredAccount(kind: AccountKindId, extraEnvNames: readonly string[], config?: Pick<AccountConfig, 'endpointMode' | 'baseUrl'> | undefined): boolean {
  const byKind = kind === 'claude-custom' ? !(config?.endpointMode === 'local' && isLocalUrl(config.baseUrl)) : ACCOUNT_KIND_INFO[kind].metered;
  return byKind || extraEnvNames.some((k) => ACCOUNTS.meteredEnv.includes(k));
}

/**
 * IDX-1821: is the built-in Gemini (your setup) account billed per token? `selectedType` is the CLI's own
 * `security.auth.selectedType` (undefined = no setting, 'unreadable' = the file is there but cannot be read as JSON).
 * Only a plain Google sign-in is a plan; anything unknown counts as billed. With no setting, a credential variable in the env means billed.
 */
export function geminiDefaultMetered(selectedType: string | undefined, envNames: readonly string[]): boolean {
  if (selectedType === undefined) return envNames.some((k) => ACCOUNTS.geminiBilledEnv.includes(k));
  return !ACCOUNTS.geminiPlanAuthTypes.includes(selectedType);
}

/** IDX-78: a custom endpoint's model ids, in the order typed (comma or newline separated, de-duplicated). */
export function customModels(c: Pick<AccountConfig, 'models'>): string[] {
  return parseModelIds(c.models, ACCOUNTS.custom.modelsMax);
}

/** IDX-97: the model ids a Gemini account saved from its model menu (same `models` field); none for other providers. */
export function accountCustomModels(p: Pick<Profile, 'provider' | 'config'>): string[] {
  return p.provider === 'gemini' ? customModels(p.config ?? {}) : [];
}

/**
 * IDX-78: "Local (free)" only counts for a server on this Mac or the local network (loopback, RFC 1918, link-local,
 * `.local`). A remote URL marked local is still metered: it could be a paid gateway.
 */
export function isLocalUrl(raw: string | undefined): boolean {
  const base = normalizeBaseUrl(raw);
  if (base === undefined) return false;
  const host = hostOf(base);
  const C = ACCOUNTS.custom;
  if (isIPv4(host)) return C.localIpv4.some((re) => re.test(host));
  if (isIPv6(host)) return C.localIpv6.some((re) => re.test(host));
  return C.localHostnames.some((re) => re.test(host));
}

/** IDX-78: a URL's host, lower case, without IPv6 brackets or trailing dots ("api.anthropic.com." is that host). */
export function hostOf(url: string): string {
  return new URL(url).hostname.replace(/^\[|\]$/g, '').replace(/\.+$/, '').toLowerCase();
}

/** IDX-78: a usable http(s) base URL without a trailing slash, or undefined. */
export function normalizeBaseUrl(raw: string | undefined): string | undefined {
  if (!has(raw)) return undefined;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return undefined;
    if (u.username !== '' || u.password !== '') return undefined; // a credential belongs in the token field
    return u.toString().replace(/\/+$/, '');
  } catch {
    return undefined;
  }
}

/**
 * IDX-1688: why a gateway address cannot be used, or undefined when it is fine. https to any host; plain http only to this
 * Mac or a Tailscale address (`ACCOUNTS.gateway.httpHosts`). Never a user:password in it.
 */
export function gatewayUrlProblem(raw: string | undefined): string | undefined {
  if (!has(raw)) return undefined;
  const base = normalizeBaseUrl(raw);
  const bad = ACCOUNTS.gateway.copy.invalid;
  if (base === undefined) return bad;
  if (base.startsWith('https:')) return undefined;
  return ACCOUNTS.gateway.httpHosts.some((re) => re.test(hostOf(base))) ? undefined : bad;
}

/** IDX-1688: the normalised gateway address of a subscription account, or undefined (unset or not usable). */
export function gatewayBase(raw: string | undefined): string | undefined {
  return gatewayUrlProblem(raw) === undefined ? normalizeBaseUrl(raw) : undefined;
}

/** The Claude config folder a subscription account uses (its own, or the advanced "existing folder"). */
export function claudeConfigDirFor(i: Pick<AccountEnvInput, 'id' | 'config' | 'dataRoot'>): string {
  return has(i.config.configDir) ? i.config.configDir : accountFolder(i.dataRoot, i.id, 'claude-subscription')!;
}

/** What is missing before the account can run, in words; undefined when complete. */
export function missingConfig(kind: AccountKindId, c: AccountConfig): string | undefined {
  switch (kind) {
    case 'claude-keychain':
      return has(c.secureStorageDir) ? undefined : 'Needs its Keychain slot folder';
    case 'claude-api-key':
    case 'gemini-api-key':
      return has(c.apiKey) ? undefined : 'Needs an API key';
    case 'claude-bedrock': {
      const keys = has(c.awsAccessKeyId) || has(c.awsSecretAccessKey);
      if (keys && !(has(c.awsAccessKeyId) && has(c.awsSecretAccessKey))) return 'Needs both the access key ID and the secret';
      return has(c.awsProfile) || keys || has(c.awsBearerToken) ? undefined : 'Needs an AWS profile, access keys or a Bedrock API key';
    }
    case 'claude-vertex':
      return has(c.gcpProject) ? (has(c.region) ? undefined : 'Needs a region') : 'Needs a Google Cloud project';
    case 'claude-custom':
      if (!has(c.baseUrl)) return 'Needs a base URL';
      if (normalizeBaseUrl(c.baseUrl) === undefined) return 'Needs an http:// or https:// base URL (no user:password in it)';
      return customModels(c).length > 0 ? undefined : 'Needs at least one model id';
    case 'gemini-vertex':
      return has(c.gcpProject) || has(c.googleApiKey) ? (has(c.region) || has(c.googleApiKey) ? undefined : 'Needs a location') : 'Needs a Google Cloud project';
    default:
      return undefined;
  }
}

/**
 * The exact env change each account type makes to its CLI. Defaults change nothing (zero setup: plain `claude` /
 * `gemini`). Every other type removes the inherited credentials that would outrank or mix with its own (Claude
 * precedence: cloud provider > ANTHROPIC_AUTH_TOKEN > ANTHROPIC_API_KEY > … > /login), then sets its own.
 * Pure: reads no file, touches no Keychain.
 */
export function buildAccountEnv(i: AccountEnvInput): LaunchEnv {
  const c = i.config;
  const env: Record<string, string> = {};
  const E = ACCOUNTS.env;
  const pinModels = (): void => {
    const m = ACCOUNTS.claudeModelEnv;
    if (has(c.model)) env[m.model] = c.model;
    if (has(c.opusModel)) env[m.opus] = c.opusModel;
    if (has(c.sonnetModel)) env[m.sonnet] = c.sonnetModel;
    if (has(c.haikuModel)) env[m.haiku] = c.haikuModel;
  };
  let unsetFrom: readonly string[] = [];
  switch (i.kind) {
    case 'claude-default':
    case 'gemini-default':
    case 'grok-default': // IDX-458: plain `grok` with the host env; nothing added, nothing removed
      break;
    case 'antigravity-default':
      // IDX-275: zero setup, plain `agy` with the host env. Only the routing marker is added (never a credential).
      env[ANTIGRAVITY.agentEnv] = ANTIGRAVITY.agentValue;
      break;
    case 'antigravity-google':
      // IDX-275: this account's own HOME is the whole isolation (agy has no config-dir setting; its login and
      // conversations live under $HOME/.gemini/antigravity-cli, and a fresh HOME cannot reach the shared Keychain).
      env.HOME = accountFolder(i.dataRoot, i.id, i.kind)!;
      env[ANTIGRAVITY.agentEnv] = ANTIGRAVITY.agentValue;
      // A business/ADC switch inherited from the shell must not turn a personal sign-in into another kind.
      unsetFrom = [AGY_CHAT.adcEnv];
      break;
    case 'claude-subscription':
      env[E.claudeConfigDir] = claudeConfigDirFor(i);
      if (has(c.secureStorageDir)) env[E.claudeSecureStorage] = c.secureStorageDir;
      // IDX-1688: a gateway address sets ONLY the base URL; the saved sign-in stays the credential (no key, token or helper).
      { const gw = gatewayBase(c.gatewayUrl); if (gw !== undefined) env[E.anthropicBaseUrl] = gw; }
      unsetFrom = [...ACCOUNTS.claudeCredentialEnv, ...ACCOUNTS.claudeLoginDirEnv, ...ACCOUNTS.awsCredentialEnv, ...ACCOUNTS.claudeVertexEnv];
      break;
    case 'claude-keychain':
      // IDX-1340: the default Claude folder (shared on purpose), its own Keychain slot. CLAUDE_CONFIG_DIR is left as the default
      // setup has it; only the credentials that would outrank this login are removed.
      if (has(c.secureStorageDir)) env[E.claudeSecureStorage] = c.secureStorageDir;
      { const gw = gatewayBase(c.gatewayUrl); if (gw !== undefined) env[E.anthropicBaseUrl] = gw; } // IDX-1688, as above
      unsetFrom = [...ACCOUNTS.claudeCredentialEnv, ...ACCOUNTS.awsCredentialEnv, ...ACCOUNTS.claudeVertexEnv];
      break;
    case 'claude-api-key':
      if (has(c.apiKey)) env[E.anthropicApiKey] = c.apiKey;
      unsetFrom = [...ACCOUNTS.claudeCredentialEnv, ...ACCOUNTS.claudeVertexEnv];
      break;
    case 'claude-bedrock':
      env[E.useBedrock] = '1';
      if (has(c.awsBearerToken)) env.AWS_BEARER_TOKEN_BEDROCK = c.awsBearerToken;
      else if (has(c.awsAccessKeyId) && has(c.awsSecretAccessKey)) {
        env.AWS_ACCESS_KEY_ID = c.awsAccessKeyId;
        env.AWS_SECRET_ACCESS_KEY = c.awsSecretAccessKey;
        if (has(c.awsSessionToken)) env.AWS_SESSION_TOKEN = c.awsSessionToken;
      } else if (has(c.awsProfile)) env.AWS_PROFILE = c.awsProfile;
      // Optional since Claude Code reads the profile's region too; set it to override (docs: region resolution order).
      if (has(c.region)) env.AWS_REGION = c.region;
      pinModels();
      unsetFrom = [...ACCOUNTS.claudeCredentialEnv, ...ACCOUNTS.awsCredentialEnv, ...ACCOUNTS.claudeVertexEnv, ...ACCOUNTS.claudeModelPinEnv];
      break;
    case 'claude-vertex':
      env[E.useVertex] = '1';
      if (has(c.region)) env.CLOUD_ML_REGION = c.region;
      if (has(c.gcpProject)) env.ANTHROPIC_VERTEX_PROJECT_ID = c.gcpProject;
      if (has(c.gcpCredentialsFile)) env.GOOGLE_APPLICATION_CREDENTIALS = c.gcpCredentialsFile;
      pinModels();
      unsetFrom = [...ACCOUNTS.claudeCredentialEnv, ...ACCOUNTS.awsCredentialEnv, ...ACCOUNTS.claudeModelPinEnv];
      break;
    case 'claude-custom': {
      // IDX-78, exactly the documented gateway variables (llm-gateway-connect): the base URL plus ONE credential
      // variable. Bearer (ANTHROPIC_AUTH_TOKEN) is the docs' default and what Ollama uses; x-api-key = ANTHROPIC_API_KEY.
      const base = normalizeBaseUrl(c.baseUrl);
      if (base !== undefined) env[E.anthropicBaseUrl] = base;
      const token = has(c.authToken) ? c.authToken : ACCOUNTS.custom.placeholderToken;
      env[c.authHeader === 'x-api-key' ? E.anthropicApiKey : E.anthropicAuthToken] = token;
      // Model names (model-config): the first id is the session default and what every alias resolves to, so neither
      // a background (haiku) task nor a subagent asks the endpoint for a Claude model it does not serve. Explicit
      // per-alias pins on the account win.
      const [first] = customModels(c);
      const m = ACCOUNTS.claudeModelEnv;
      if (first !== undefined) {
        env[m.model] = first;
        env[m.opus] = has(c.opusModel) ? c.opusModel : first;
        env[m.sonnet] = has(c.sonnetModel) ? c.sonnetModel : first;
        env[m.haiku] = has(c.haikuModel) ? c.haikuModel : first;
      }
      // Everything inherited that could outrank or redirect it: other credentials (incl. a shell ANTHROPIC_BASE_URL /
      // custom headers / cloud switches), AWS + Vertex, and inherited model pins. The user's login folder stays (chat
      // history), but its claude.ai login is never used: an explicit token variable outranks /login.
      unsetFrom = [...ACCOUNTS.claudeCredentialEnv, ...ACCOUNTS.awsCredentialEnv, ...ACCOUNTS.claudeVertexEnv, ...ACCOUNTS.claudeModelPinEnv];
      break;
    }
    case 'gemini-api-key':
      env[E.geminiHome] = accountFolder(i.dataRoot, i.id, i.kind)!;
      if (has(c.apiKey)) env[E.geminiApiKey] = c.apiKey;
      env[E.geminiAuthType] = ACCOUNTS.geminiAuthTypes.apiKey;
      unsetFrom = ACCOUNTS.geminiCredentialEnv;
      break;
    case 'gemini-google':
      env[E.geminiHome] = has(c.geminiHome) ? c.geminiHome : accountFolder(i.dataRoot, i.id, i.kind)!;
      // Tokens stay in this account's own folder, not the one shared Keychain entry every `gemini` uses.
      env[E.geminiFileStorage] = 'true';
      env[E.geminiAuthType] = ACCOUNTS.geminiAuthTypes.google;
      if (has(c.gcpProject)) env.GOOGLE_CLOUD_PROJECT = c.gcpProject; // Code Assist Standard / Enterprise
      unsetFrom = ACCOUNTS.geminiCredentialEnv;
      break;
    case 'gemini-vertex':
      env[E.geminiHome] = accountFolder(i.dataRoot, i.id, i.kind)!;
      env[E.googleVertex] = 'true';
      env[E.geminiAuthType] = ACCOUNTS.geminiAuthTypes.vertex;
      if (has(c.gcpProject)) env.GOOGLE_CLOUD_PROJECT = c.gcpProject;
      if (has(c.region)) env.GOOGLE_CLOUD_LOCATION = c.region;
      if (has(c.googleApiKey)) env.GOOGLE_API_KEY = c.googleApiKey;
      if (has(c.gcpCredentialsFile)) env.GOOGLE_APPLICATION_CREDENTIALS = c.gcpCredentialsFile;
      unsetFrom = ACCOUNTS.geminiCredentialEnv;
      break;
    case 'codex-home':
      env.CODEX_HOME = accountFolder(i.dataRoot, i.id, i.kind)!;
      break;
    case 'kimi-home':
      env.KIMI_CODE_HOME = accountFolder(i.dataRoot, i.id, i.kind)!;
      break;
    case 'grok-home':
      env.GROK_HOME = accountFolder(i.dataRoot, i.id, i.kind)!;
      break;
    case 'cursor-home':
      env.CURSOR_CONFIG_DIR = accountFolder(i.dataRoot, i.id, i.kind)!;
      break;
    case 'opencode-config':
      env.OPENCODE_CONFIG_DIR = accountFolder(i.dataRoot, i.id, i.kind)!;
      break;
    case 'acp-home': {
      const folder = accountFolder(i.dataRoot, i.id, i.kind)!;
      env.HOME = folder;
      env.XDG_CONFIG_HOME = join(folder, '.config');
      env.XDG_DATA_HOME = join(folder, '.local', 'share');
      if (has(c.acpHomeEnv) && /^[A-Z][A-Z0-9_]*$/.test(c.acpHomeEnv)) env[c.acpHomeEnv] = folder;
      break;
    }
  }
  // The user's extra variables apply last, as before (MCP keys etc.).
  Object.assign(env, i.extraEnv ?? {});
  return { env, unset: [...new Set(without(unsetFrom, env))] };
}


/**
 * IDX-97: Gemini answered that it does not know this model (an id typed in the model menu). Only a failure that names
 * the id and says not found / unsupported / invalid counts; quota, network or auth failures never do.
 */
export function isUnknownModelError(message: string, model: string): boolean {
  if (model.trim() === '' || !message.toLowerCase().includes(model.toLowerCase())) return false;
  return /not[ _]found|\b404\b|not supported|unsupported|unknown model|invalid model|does not exist/i.test(message);
}

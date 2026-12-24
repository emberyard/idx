/**
 * Added agents: a command the person types, or a row from the public ACP agent registry
 * (agents array, fetched 21 Nov 2026). Names, commands and versions are copied from that
 * registry. Nothing here is invented, and nothing is downloaded when a row is added.
 * This file is safe to load in a window: it has no Node built-ins.
 */

export const ACP_USAGE = {
  gemini: 'Gemini reports the tokens of each reply (`_meta.quota.token_count`), not a plan window. `/stats` only runs inside Gemini itself, and IDX does not call Google with a saved sign-in.',
  opencode: 'OpenCode reports tokens and a cost for each reply (`usage_update`), not a plan window. There is no plan-limit reading to show.',
  dsh: 'DeepSeek Harness reports context used after a reply, not a plan window. No plan endpoint is documented, and usage bytes were not captured.',
  acp: 'An added agent has no shared plan window. When it sends usage_update (used and size) or a prompt usage block, those tokens are kept on that reply. Otherwise usage is not reported.',
} as const

/** Why a plan window is not shown. Undefined when this kind is not one of the three that report no plan. */
export function usageWhy(kind: string | undefined): string | undefined {
  if (kind === undefined) return undefined
  if (kind.startsWith('gemini')) return ACP_USAGE.gemini
  if (kind.startsWith('opencode')) return ACP_USAGE.opencode
  if (kind.startsWith('dsh')) return ACP_USAGE.dsh
  if (kind === 'acp' || kind === 'acp-home') return ACP_USAGE.acp
  return undefined
}

export const ACP_UPDATE_WHY = {
  cursor: 'Cursor updates itself. IDX does not run an update for it.',
  undocumented: 'No update command is documented, so IDX does not run one.',
} as const

export const ACP_UPDATE_MANUAL: readonly { id: string; name: string; why: string }[] = [
  { id: 'cursor', name: 'Cursor', why: ACP_UPDATE_WHY.cursor },
  { id: 'kimi', name: 'Kimi', why: ACP_UPDATE_WHY.undocumented },
  { id: 'antigravity', name: 'Antigravity', why: ACP_UPDATE_WHY.undocumented },
  { id: 'dsh', name: 'DeepSeek Harness', why: ACP_UPDATE_WHY.undocumented },
]

/** What an extra account keeps to itself. Shown on the account card. Sign-in stays the agent's own command. */
export const ACP_ISOLATION = {
  codex: 'CODEX_HOME is this account\'s own folder. Sign in with codex login in a terminal, with that folder set.',
  kimi: 'KIMI_CODE_HOME is this account\'s own folder. Sign in with kimi login in a terminal, with that folder set.',
  grok: 'GROK_HOME is this account\'s own folder. Run grok once in a terminal to sign in.',
  cursor: 'CURSOR_CONFIG_DIR is this account\'s config folder. Sign-in may still be the Keychain sign-in Cursor uses for every account, so usage can be the same reading.',
  opencode: 'OPENCODE_CONFIG_DIR is an extra directory. It does not replace the sign-in OpenCode already uses. Sign in with opencode login in a terminal.',
  dsh: 'No separate settings folder is documented, so IDX keeps one account.',
  acp: 'An extra account gets its own home folder, plus XDG_CONFIG_HOME and XDG_DATA_HOME inside it.',
} as const

/** Kinds that get a folder of their own under the data directory. The built-in account does not. */
export const ACP_OWN_FOLDER_KINDS = ['codex-home', 'kimi-home', 'grok-home', 'cursor-home', 'opencode-config', 'acp-home'] as const

/** The sentence an extra account shows. Undefined for a built-in account that shares the usual folder. */
export function isolationOf(kind: string | undefined): string | undefined {
  if (kind === 'codex-home') return ACP_ISOLATION.codex
  if (kind === 'kimi-home') return ACP_ISOLATION.kimi
  if (kind === 'grok-home') return ACP_ISOLATION.grok
  if (kind === 'cursor-home') return ACP_ISOLATION.cursor
  if (kind === 'opencode-config') return ACP_ISOLATION.opencode
  if (kind === 'acp-home') return ACP_ISOLATION.acp
  return undefined
}

export const ACP_HARNESS = {
  handshakeTimeoutMs: 20_000,
  killGraceMs: 2_000,
  stopWaitExtraMs: 1_000,
  quietHintMs: 45_000,
  acpProtocolVersion: 1,
} as const

export const ACP_COPY = {
  quietHint: 'This agent has been quiet for a while. It may still be working.',
  signInHint: (bin: string): string => `${bin} is not signed in. Sign in with its own command in a terminal, then send again.`,
  updateHint: (version: string | undefined): string => version ? `This agent reported ${version}.` : 'This agent did not report a version.',
  emptyTurn: 'The agent finished without a reply.',
  genericMark: 'Aa',
  removeChats: 'This agent still has chats. Archive them first.',
  removeAccount: 'Remove the agent to take this account away.',
  otherAgent: 'That account belongs to another agent. Continue the chat in that agent instead.',
  noBuiltIn: 'An added agent has no single built-in account.',
  needsAgent: 'This account needs the agent it belongs to.',
  alreadyAdded: 'Already added.',
  nameEmpty: 'Type a name for this agent.',
  quotes: 'Spaces separate arguments. Quotes are not read.',
  commandEmpty: 'Type the command that starts this agent.',
  commandLong: 'That command is too long.',
  commandDots: 'The command cannot contain ..',
  commandShape: 'Use a command name or a full path. Spaces and shell marks are not read.',
  commandRelative: 'A path must start with /.',
  argShape: 'An argument can only use letters, numbers and . _ @ / + -.',
  envLine: 'Each line is KEY=VALUE.',
  envName: 'A variable name is capital letters, numbers and underscores.',
  envMax: 'At most 30 variables.',
  homeEnv: 'A home variable is capital letters, numbers and underscores, and starts with a letter.',
} as const

const TOKEN = /^[A-Za-z0-9._@/+-]+$/
const ENV_KEY = /^[A-Z_][A-Z0-9_]*$/
const HOME_ENV = /^[A-Z][A-Z0-9_]*$/

export type AcpCheck<T> = { ok: true; value: T } | { ok: false; error: string }

/** One token, a known runner (npx or uvx), or an absolute path. No shell. */
export function validateAcpCommand(raw: string): AcpCheck<string> {
  const command = raw.trim()
  if (command === '') return { ok: false, error: ACP_COPY.commandEmpty }
  if (command.length >= 200) return { ok: false, error: ACP_COPY.commandLong }
  if (command.includes('..')) return { ok: false, error: ACP_COPY.commandDots }
  if (!TOKEN.test(command)) return { ok: false, error: ACP_COPY.commandShape }
  if (command.includes('/') && !command.startsWith('/')) return { ok: false, error: ACP_COPY.commandRelative }
  return { ok: true, value: command }
}

/** Space-separated words. Quotes are refused, not parsed. Empty is allowed. */
export function validateAcpArgs(raw: string): AcpCheck<string[]> {
  if (raw.includes('"') || raw.includes("'") || raw.includes('\n')) return { ok: false, error: ACP_COPY.quotes }
  if (raw.trim() === '') return { ok: true, value: [] }
  const args = raw.trim().split(/\s+/)
  for (const a of args) {
    if (a.length >= 200 || !TOKEN.test(a)) return { ok: false, error: ACP_COPY.argShape }
  }
  return { ok: true, value: args }
}

/** Lines of KEY=VALUE. Blank lines are skipped. */
export function validateAcpEnv(raw: string): AcpCheck<Record<string, string>> {
  const env: Record<string, string> = {}
  for (const line of raw.split('\n')) {
    const t = line.trim()
    if (t === '') continue
    const i = t.indexOf('=')
    if (i <= 0) return { ok: false, error: ACP_COPY.envLine }
    const key = t.slice(0, i)
    if (!ENV_KEY.test(key)) return { ok: false, error: ACP_COPY.envName }
    env[key] = t.slice(i + 1)
  }
  if (Object.keys(env).length > 30) return { ok: false, error: ACP_COPY.envMax }
  return { ok: true, value: env }
}

/** Optional variable that points at the account folder. Empty means none. */
export function validateAcpHomeEnv(raw: string | undefined): AcpCheck<string | undefined> {
  const name = (raw ?? '').trim()
  if (name === '') return { ok: true, value: undefined }
  if (!HOME_ENV.test(name)) return { ok: false, error: ACP_COPY.homeEnv }
  return { ok: true, value: name }
}

/** Two letters from the name. I, l, 1, O and 0 are dropped. Fewer than two letters uses Aa. */
export function acpMark(name: string): string {
  const letters = [...name].filter((c) => /[A-Za-z]/.test(c) && !'Il1O0'.includes(c))
  if (letters.length < 2) return ACP_COPY.genericMark
  return `${letters[0]!.toUpperCase()}${letters[1]!.toLowerCase()}`
}

export interface AcpCatalogEntry {
  id: string
  name: string
  version: string
  runner: 'npx' | 'uvx' | 'path'
  command: string
  args: readonly string[]
  env: Readonly<Record<string, string>>
  altCommand?: string
  mark: string
  note: string
}

/** Known ACP agents, minus the nine this app already ships. Registry versions, not remembered ones. */
export const ACP_CATALOG: readonly AcpCatalogEntry[] = [
  { id: "agoragentic-acp", name: "Agoragentic", version: "1.3.0", runner: "npx", command: "npx", args: ["agoragentic-mcp@1.3.0", "--acp"], env: {}, mark: "Ag", note: "The registry runs this with npx. The app does not add flags the registry does not list, and does not install it until a chat starts." },
  { id: "amp-acp", name: "Amp", version: "0.13.0", runner: "path", command: "amp-acp", args: [], env: {}, mark: "Am", note: "Command name taken from the registry archive entry. The app does not download the archive. It is not installed until that command is on PATH." },
  { id: "auggie", name: "Auggie CLI", version: "0.37.0", runner: "npx", command: "npx", args: ["@augmentcode/auggie@0.37.0", "--acp"], env: { "AUGMENT_DISABLE_AUTO_UPDATE": "1" }, mark: "Au", note: "The registry runs this with npx. The app does not add flags the registry does not list, and does not install it until a chat starts." },
  { id: "autohand", name: "Autohand Code", version: "0.9.12", runner: "path", command: "autohand", args: ["--acp"], env: {}, mark: "Au", note: "Command name taken from the registry archive entry. The app does not download the archive. It is not installed until that command is on PATH." },
  { id: "bob", name: "Bob", version: "2.1.0", runner: "npx", command: "npx", args: ["@ibm/bob@2.1.0", "acp"], env: {}, mark: "Bo", note: "The registry runs this with npx. The app does not add flags the registry does not list, and does not install it until a chat starts." },
  { id: "cline", name: "Cline", version: "3.0.75", runner: "npx", command: "npx", args: ["cline@3.0.75", "--acp"], env: {}, mark: "Ci", note: "The registry runs this with npx. The app does not add flags the registry does not list, and does not install it until a chat starts." },
  { id: "codebuddy-code", name: "Codebuddy Code", version: "2.185.0", runner: "npx", command: "npx", args: ["@tencent-ai/codebuddy-code@2.185.0", "--acp"], env: {}, mark: "Co", note: "The registry runs this with npx. The app does not add flags the registry does not list, and does not install it until a chat starts." },
  { id: "cortex-code", name: "Cortex Code", version: "1.0.73", runner: "path", command: "cortex", args: ["acp", "serve"], env: {}, mark: "Co", note: "Command name taken from the registry archive entry. The app does not download the archive. It is not installed until that command is on PATH." },
  { id: "corust-agent", name: "Corust Agent", version: "0.6.0", runner: "path", command: "corust-agent-acp", args: [], env: {}, mark: "Co", note: "Command name taken from the registry archive entry. The app does not download the archive. It is not installed until that command is on PATH." },
  { id: "crow-cli", name: "crow-cli", version: "0.1.49", runner: "path", command: "crow-cli", args: ["acp"], env: {}, mark: "Cr", note: "Command name taken from the registry archive entry. The app does not download the archive. It is not installed until that command is on PATH." },
  { id: "deepagents", name: "DeepAgents", version: "0.1.7", runner: "npx", command: "npx", args: ["deepagents-acp@0.1.7"], env: {}, mark: "De", note: "The registry runs this with npx. The app does not add flags the registry does not list, and does not install it until a chat starts." },
  { id: "devin", name: "Devin", version: "3000.14.30821", runner: "path", command: "devin", args: ["acp"], env: {}, mark: "De", note: "Command name taken from the registry archive entry. The app does not download the archive. It is not installed until that command is on PATH." },
  { id: "dimcode", name: "DimCode", version: "0.5.30", runner: "npx", command: "npx", args: ["dimcode@0.5.30", "acp"], env: {}, mark: "Di", note: "The registry runs this with npx. The app does not add flags the registry does not list, and does not install it until a chat starts." },
  { id: "dirac", name: "Dirac", version: "0.6.1", runner: "npx", command: "npx", args: ["dirac-cli@0.6.1", "--acp"], env: {}, mark: "Di", note: "The registry runs this with npx. The app does not add flags the registry does not list, and does not install it until a chat starts." },
  { id: "factory-droid", name: "Factory Droid", version: "1.17.0", runner: "npx", command: "npx", args: ["droid@1.17.0", "exec", "--output-format", "acp-daemon"], env: { "DROID_DISABLE_AUTO_UPDATE": "true", "FACTORY_DROID_AUTO_UPDATE_ENABLED": "false" }, mark: "Fa", note: "The registry runs this with npx. The app does not add flags the registry does not list, and does not install it until a chat starts." },
  { id: "fast-agent", name: "fast-agent", version: "0.10.63", runner: "uvx", command: "uvx", args: ["fast-agent-acp==0.10.63", "-x"], env: { "FAST_AGENT_MODEL": "codexplan" }, mark: "Fa", note: "The registry runs this with uvx. The app does not add flags the registry does not list, and does not install it until a chat starts." },
  { id: "github-copilot-cli", name: "GitHub Copilot", version: "1.0.114", runner: "npx", command: "npx", args: ["@github/copilot@1.0.114", "--acp"], env: {}, mark: "Gi", note: "The registry runs this with npx. The app does not add flags the registry does not list, and does not install it until a chat starts." },
  { id: "glm-acp-agent", name: "GLM Agent", version: "1.17.1", runner: "npx", command: "npx", args: ["glm-acp-agent@1.17.1"], env: {}, mark: "Gl", note: "The registry runs this with npx. The app does not add flags the registry does not list, and does not install it until a chat starts." },
  { id: "goose", name: "goose", version: "1.60.2", runner: "path", command: "goose", args: ["acp"], env: {}, mark: "Go", note: "Command name taken from the registry archive entry. The app does not download the archive. It is not installed until that command is on PATH." },
  { id: "harn", name: "Harn", version: "0.10.202", runner: "path", command: "harn", args: ["serve", "acp"], env: {}, mark: "Ha", note: "Command name taken from the registry archive entry. The app does not download the archive. It is not installed until that command is on PATH." },
  { id: "junie", name: "Junie", version: "4100.11.0", runner: "path", command: "junie", args: ["--acp=true"], env: {}, mark: "Ju", note: "Command name taken from the registry archive entry. The app does not download the archive. It is not installed until that command is on PATH." },
  { id: "kilo", name: "Kilo", version: "7.8.32", runner: "npx", command: "npx", args: ["@kilocode/cli@7.8.32", "acp"], env: {}, mark: "Ki", note: "The registry runs this with npx. The app does not add flags the registry does not list, and does not install it until a chat starts." },
  { id: "kimchi", name: "Kimchi", version: "1.37.5", runner: "path", command: "kimchi", args: ["--mode", "acp"], env: {}, mark: "Ki", note: "Command name taken from the registry archive entry. The app does not download the archive. It is not installed until that command is on PATH." },
  { id: "kiro", name: "Kiro CLI", version: "3.0.0", runner: "path", command: "kiro-cli", args: ["acp", "--agent-engine=v3"], env: {}, mark: "Ki", note: "Command name taken from the registry archive entry. The app does not download the archive. It is not installed until that command is on PATH." },
  { id: "minimax-code", name: "MiniMax Code", version: "0.7.9", runner: "npx", command: "npx", args: ["@minimax-ai/code-acp@0.7.9", "acp"], env: {}, mark: "Mi", note: "The registry runs this with npx. The app does not add flags the registry does not list, and does not install it until a chat starts." },
  { id: "minion-code", name: "Minion Code", version: "0.1.44", runner: "uvx", command: "uvx", args: ["minion-code@0.1.44", "acp"], env: {}, mark: "Mi", note: "The registry runs this with uvx. The app does not add flags the registry does not list, and does not install it until a chat starts." },
  { id: "mistral-vibe", name: "Mistral Vibe", version: "3.1.1", runner: "path", command: "vibe-acp", args: [], env: {}, mark: "Mi", note: "Command name taken from the registry archive entry. The app does not download the archive. It is not installed until that command is on PATH." },
  { id: "muse-code", name: "Muse Code", version: "1.4.24", runner: "path", command: "muse", args: ["acp"], env: { "MUSE_EXPERIMENTAL_ACP": "on" }, mark: "Mu", note: "Command name taken from the registry archive entry. The app does not download the archive. It is not installed until that command is on PATH." },
  { id: "nova", name: "Nova", version: "1.1.68", runner: "npx", command: "npx", args: ["@compass-ai/nova@1.1.68", "acp"], env: {}, mark: "No", note: "The registry runs this with npx. The app does not add flags the registry does not list, and does not install it until a chat starts." },
  { id: "pi-acp", name: "pi ACP", version: "0.0.35", runner: "npx", command: "npx", args: ["pi-acp@0.0.35"], env: {}, mark: "Pi", note: "The registry runs this with npx. The app does not add flags the registry does not list, and does not install it until a chat starts." },
  { id: "poolside", name: "Poolside", version: "1.0.16", runner: "path", command: "pool-darwin-arm64", args: ["acp"], env: {}, altCommand: "pool-darwin-amd64", mark: "Po", note: "Command name taken from the registry archive entry. The app does not download the archive. It is not installed until that command is on PATH. On an Intel Mac the registry names pool-darwin-amd64 instead." },
  { id: "qoder", name: "Qoder CLI", version: "1.1.94", runner: "npx", command: "npx", args: ["@qoder-ai/qodercli@1.1.94", "--acp"], env: {}, mark: "Qo", note: "The registry runs this with npx. The app does not add flags the registry does not list, and does not install it until a chat starts." },
  { id: "qwen-code", name: "Qwen Code", version: "0.28.3", runner: "npx", command: "npx", args: ["@qwen-code/qwen-code@0.28.3", "--acp", "--experimental-skills"], env: {}, mark: "Qw", note: "The registry runs this with npx. The app does not add flags the registry does not list, and does not install it until a chat starts." },
  { id: "sigit", name: "siGit Code", version: "1.7.10", runner: "npx", command: "npx", args: ["@smbcloud/sigit@1.7.10"], env: {}, mark: "Si", note: "The registry runs this with npx. The app does not add flags the registry does not list, and does not install it until a chat starts." },
  { id: "stakpak", name: "Stakpak", version: "0.3.88", runner: "path", command: "stakpak", args: ["acp"], env: {}, mark: "St", note: "Command name taken from the registry archive entry. The app does not download the archive. It is not installed until that command is on PATH." },
  { id: "vtcode", name: "VT Code", version: "0.96.14", runner: "path", command: "vtcode", args: ["acp"], env: { "VT_ACP_ENABLED": "1", "VT_ACP_ZED_ENABLED": "1" }, mark: "Vt", note: "Command name taken from the registry archive entry. The app does not download the archive. It is not installed until that command is on PATH." },

]

export const ACP_CATALOG_SOURCE = 'ACP agent registry, agents array, fetched 21 Nov 2026'

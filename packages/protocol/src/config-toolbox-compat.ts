import { agentHeld } from './config-default-on.js';
import { TOOLBOX_AGENTS, agentGetsGateway } from './config-toolbox.js';

/**
 * What each agent can use. Filled from the vendor pages fetched on 21 Nov 2026.
 * A cell says Works natively, Works through the app, or Not possible, and one line why.
 * A path a page did not name is not scanned.
 */

export type ToolboxCapability =
  | 'toolServers'
  | 'skills'
  | 'commands'
  | 'plugins'
  | 'hooks'
  | 'browser'
  | 'memory'
  | 'secrets';

export type ToolboxCompatHow = 'Works natively' | 'Works through the app' | 'Not possible';

export interface ToolboxCompatCell {
  how: ToolboxCompatHow;
  why: string;
  doc: string | null;
}

export const TOOLBOX_COMPAT_DOCS = {
  claudeMcp: 'https://code.claude.com/docs/en/mcp',
  claudeSkills: 'https://code.claude.com/docs/en/skills',
  claudeChrome: 'https://code.claude.com/docs/en/chrome',
  claudeErrors: 'https://code.claude.com/docs/en/errors',
  codexMcp: 'https://developers.openai.com/codex/mcp',
  codexSkills: 'https://developers.openai.com/codex/skills',
  codexConfig: 'https://developers.openai.com/codex/config-basic',
  cursorMcp: 'https://cursor.com/docs/cli/mcp',
  cursorSkills: 'https://cursor.com/docs/context/skills',
  cursorPlugins: 'https://cursor.com/docs/reference/plugins',
  cursorCloud: 'https://cursor.com/docs/cloud-agent/capabilities',
  cursorAcp: 'https://cursor.com/docs/cli/acp',
  cursorHooks: 'https://cursor.com/docs/agent/hooks',
  geminiMcp: 'https://geminicli.com/docs/cli/tutorials/mcp-setup/',
  geminiExt: 'https://geminicli.com/docs/extensions/',
  geminiMd: 'https://geminicli.com/docs/cli/gemini-md/',
  opencodeMcp: 'https://opencode.ai/docs/mcp-servers/',
  opencodePlugins: 'https://opencode.ai/docs/plugins/',
  grokSkills: 'https://docs.x.ai/build/features/skills-plugins-marketplaces',
  grokMcp: 'https://docs.x.ai/developers/docs-mcp',
  grokCommands: 'https://docs.x.ai/build/modes-and-commands',
  kimiMcp: 'https://moonshotai.github.io/kimi-code/en/customization/mcp',
  kimiSkills: 'https://moonshotai.github.io/kimi-code/en/customization/skills.html',
} as const;

/** Program names probed with a path check only. Nothing is started. */
export const TOOLBOX_PROBE_BINS: Record<string, string> = {
  claude: 'claude',
  gemini: 'gemini',
  cursor: 'cursor-agent',
  grok: 'grok',
  kimi: 'kimi',
  opencode: 'opencode',
  dsh: 'dsh',
  codex: 'codex',
  antigravity: 'agy',
};

const D = TOOLBOX_COMPAT_DOCS;

export const TOOLBOX_CAPABILITIES: readonly { id: ToolboxCapability; label: string }[] = [
  { id: 'toolServers', label: 'Tool servers' },
  { id: 'skills', label: 'Skills' },
  { id: 'commands', label: 'Commands' },
  { id: 'plugins', label: 'Plugins' },
  { id: 'hooks', label: 'Hooks' },
  { id: 'browser', label: 'Browser use' },
  { id: 'memory', label: 'Memory and instructions' },
  { id: 'secrets', label: 'Secrets' },
];

const native = (why: string, doc: string | null): ToolboxCompatCell => ({ how: 'Works natively', why, doc });
const through = (why: string, doc: string | null): ToolboxCompatCell => ({ how: 'Works through the app', why, doc });
const no = (why: string, doc: string | null = null): ToolboxCompatCell => ({ how: 'Not possible', why, doc });

const MATRIX: Record<ToolboxCapability, Record<string, ToolboxCompatCell>> = {
  toolServers: {
    claude: through('The app hands its tool server to a Claude chat. A local command in ~/.claude.json can be copied in. A claude.ai connector stays in the account.', D.claudeMcp),
    gemini: through('The app hands its tool server to a Gemini chat. Import reads mcpServers in ~/.gemini/settings.json and in a Gemini extension.', D.geminiMcp),
    cursor: through('The app hands its tool server to a Cursor chat. Import reads ~/.cursor/mcp.json. A connector whose keys stay on the Cursor account is not copied.', D.cursorMcp),
    grok: through('The app hands its tool server to a Grok chat. Import reads [mcp_servers] in ~/.grok/config.toml. A remote address is saved and not started.', D.grokMcp),
    kimi: through('The app hands its tool server to a Kimi chat. Import reads ~/.kimi-code/mcp.json and ~/.kimi/mcp.json. An address with no command is not started.', D.kimiMcp),
    opencode: through('The app hands its tool server to an OpenCode chat. Import reads the project opencode.json. Account tokens in the OpenCode auth file are not copied.', D.opencodeMcp),
    dsh: through('The app can hand its tool server to a DeepSeek chat. No vendor page named a file to read, so nothing of DeepSeek is scanned or written.', null),
    codex: native('Codex is not handed the app server. Apply writes a marked block in ~/.codex/config.toml. Key names can be written. Values are not.', D.codexMcp),
    antigravity: no('An Antigravity chat is a terminal. The app does not inject a tool server, and no vendor page named a file to write.'),
  },
  skills: {
    claude: through('A skill is loaded through the app. Apply can also link the folder into ~/.claude/skills, which Claude reads. A skill downloaded from the claude.ai account is not copied.', D.claudeSkills),
    gemini: through('A skill is loaded through the app. Apply can also link the folder into ~/.gemini/skills. An extension can bundle a skill.', D.geminiExt),
    cursor: through('A skill is loaded through the app. Cursor also reads ~/.cursor/skills and .cursor/skills, so those folders are scanned and not rewritten.', D.cursorSkills),
    grok: through('A skill is loaded through the app. Grok reads ~/.grok/skills and .grok/skills, so those folders are scanned and not rewritten.', D.grokSkills),
    kimi: through('A skill is loaded through the app. Kimi reads ~/.kimi-code/skills and ~/.kimi/skills, so those folders are scanned and not rewritten.', D.kimiSkills),
    opencode: through('A skill is loaded through the app. No OpenCode page named a skill folder, so no OpenCode skill folder is scanned or written.', D.opencodeMcp),
    dsh: through('A skill is loaded through the app. No vendor page named a DeepSeek skill folder, so none is scanned or written.', null),
    codex: native('Apply adds a [[skills.config]] path inside a marked block. The skill text is also inserted from the message box, because Codex is not handed the app tools.', D.codexSkills),
    antigravity: no('No vendor page named an Antigravity skill file. The skill text can still be inserted from the message box.'),
  },
  commands: {
    claude: through('A command is inserted from the message box. Import reads .claude/commands. Claude still runs those files itself.', D.claudeSkills),
    gemini: through('A command is inserted from the message box. A Gemini extension can bundle commands. No separate command folder was named, so none is scanned.', D.geminiExt),
    cursor: through('A command is inserted from the message box. No Cursor page named a command folder to copy, so none is scanned.', D.cursorSkills),
    grok: through('A command is inserted from the message box. Grok lists its own commands itself. No command file to copy was named.', D.grokCommands),
    kimi: through('A command is inserted from the message box. No Kimi page named a command file, so none is scanned.', D.kimiMcp),
    opencode: through('A command is inserted from the message box. No OpenCode page named a command file, so none is scanned.', D.opencodeMcp),
    dsh: through('A command is inserted from the message box. No vendor page named a DeepSeek command file.', null),
    codex: through('A command is inserted from the message box. Codex is not handed the app tools, so the text itself is inserted.', D.codexSkills),
    antigravity: through('A command is inserted from the message box. No vendor page named a file to write.', null),
  },
  plugins: {
    claude: through('Tool servers, skills and commands from a plugin can be unpacked into the catalogue. A hook inside a plugin stays in Claude.', D.claudeSkills),
    gemini: native('A Gemini extension is a folder with gemini-extension.json. This app reads the tool servers and skills inside it and does not copy the extension program.', D.geminiExt),
    cursor: native('A Cursor plugin can bundle skills, tool servers, rules, commands and hooks. Secret values stay in the Cursor dashboard and are not copied.', D.cursorPlugins),
    grok: native('Grok reads .grok/plugins and ~/.grok/plugins. This app reads skills inside them and does not copy the plugin program.', D.grokSkills),
    kimi: no('Kimi has a plugin command. No file to read was named, so nothing is scanned or written.', D.kimiMcp),
    opencode: native('OpenCode reads .opencode/plugin and ~/.config/opencode/plugin. This app lists them and does not copy the program.', D.opencodePlugins),
    dsh: no('No vendor page named a DeepSeek plugin file.'),
    codex: native('A Codex plugin can bundle skills and tool servers. Hooks in that plugin stay in Codex.', D.codexConfig),
    antigravity: no('No vendor page named an Antigravity plugin file.'),
  },
  hooks: {
    claude: no('A hook runs inside Claude. This app lists that fact and does not copy the hook.', D.claudeSkills),
    gemini: native('A Gemini extension can bundle hooks. This app does not copy a hook into another agent.', D.geminiExt),
    cursor: native('Cursor writes hooks.json. The page did not name the folder, so this app does not guess a path and does not copy a hook.', D.cursorHooks),
    grok: native('Grok reads ~/.grok/hooks and .grok/hooks when hooks are trusted. This app lists them and does not copy the hook program.', D.grokSkills),
    kimi: no('No Kimi page named a hooks file.'),
    opencode: no('No OpenCode page named a hooks file.'),
    dsh: no('No vendor page named a DeepSeek hooks file.'),
    codex: native('Codex reads hooks.json. This app lists that and does not copy a hook into another agent.', D.codexConfig),
    antigravity: no('No vendor page named an Antigravity hooks file.'),
  },
  browser: {
    claude: native('Claude can control Chrome with the signed-in browser. The app browser pane is separate and is also available in a Claude chat.', D.claudeChrome),
    gemini: through('The app browser pane can be used from a Gemini chat. No Gemini page named a browser tool to copy.', D.geminiMcp),
    cursor: native('Cursor documents a browser_use subagent. The app browser pane is separate.', D.cursorAcp),
    grok: through('The app browser pane can be used from a Grok chat. Grok\'s own browser is a cloud computer and is not copied.', D.grokCommands),
    kimi: through('The app browser pane can be used from a Kimi chat. A browser tool is a local server the person adds, not a built-in file to copy.', D.kimiMcp),
    opencode: through('The app browser pane can be used from an OpenCode chat. No OpenCode page named a browser tool to copy.', D.opencodeMcp),
    dsh: through('The app browser pane can be used from a DeepSeek chat. No vendor page named a browser of its own.', null),
    codex: no('Codex is not handed the app browser pane. No page read here named a Codex browser tool to copy.', D.codexConfig),
    antigravity: no('An Antigravity chat is a terminal. The app does not hand it the browser pane.'),
  },
  memory: {
    claude: native('Claude reads CLAUDE.md. This app can copy that text into its own memory. The file is not changed.', D.claudeSkills),
    gemini: native('Gemini reads GEMINI.md. This app can copy that text into its own memory. The file is not changed.', D.geminiMd),
    cursor: native('Cursor reads rule files under .cursor/rules. This app can copy a rule it finds. The file is not changed.', D.cursorSkills),
    grok: native('Grok reads the project CLAUDE.md, AGENTS.md and .grok/rules. This app can copy that text. The file is not changed.', D.grokCommands),
    kimi: through('The app can give a note it stored. No Kimi page named a memory file, so none is written.', D.kimiSkills),
    opencode: through('The app can give a note it stored. No OpenCode page named a memory file, so none is written.', D.opencodeMcp),
    dsh: through('The app can give a note it stored. No vendor page named a DeepSeek memory file.', null),
    codex: native('Codex has a memories switch, off until the person switches it on. This app does not write that file. A note the app already stored can still be given.', D.codexConfig),
    antigravity: no('No vendor page named an Antigravity memory file, and this chat is not handed the app tools.'),
  },
  secrets: {
    claude: through('A key stays in the app and is passed to a tool server only when that server starts. A named secret is asked for, once per chat, always, or never.', D.claudeMcp),
    gemini: through('A key stays in the app. Gemini\'s ${VAR} lines are not copied with a resolved value. A named secret is asked for before it is read.', D.geminiMcp),
    cursor: through('A key stays in the app. A Cursor connector whose keys stay on the account is not copied. A named secret is asked for before it is read.', D.cursorCloud),
    grok: through('A key stays in the app and is passed only when a tool server starts. A named secret is asked for before it is read.', D.grokMcp),
    kimi: through('A key stays in the app. The Kimi auth cache is not copied. A named secret is asked for before it is read.', D.kimiMcp),
    opencode: through('A key stays in the app. The OpenCode auth file is not copied. A named secret is asked for before it is read.', D.opencodeMcp),
    dsh: through('A key stays in the app and is passed only when a tool server starts. No vendor page named a DeepSeek secret file.', null),
    codex: native('Apply writes key names only into the Codex file. Values stay in the app and are never written there.', D.codexMcp),
    antigravity: no('No vendor page named a place to put a key, and this chat is not handed the app tools.'),
  },
};

export const TOOLBOX_COMPAT = {
  secretTool: 'tb_secret',
  /** IDX-1477: runs one command with named secrets in its environment; the values never come back as text. */
  runSecretTool: 'tb_run_with_secret',
  secretName: /^[A-Za-z0-9._/-]{1,120}$/,
  /** IDX-1477: limits for tb_run_with_secret. */
  /** How long a secret tool waits for the person's Allow / Never before it gives up. */
  secretWaitMs: 120_000,
  runSecret: {
    maxNames: 8, commandMax: 4000, timeoutMs: 60_000, outputChars: 20_000, maxBuffer: 1_000_000,
    /** A value shorter than this is not looked for in the output (it would match ordinary text); the result says so. */
    minMaskChars: 4,
    /** Names a secret may not be passed as: they change how the shell or the programs it starts behave. */
    reservedEnv: ['PATH', 'HOME', 'TMPDIR', 'LANG', 'SHELL', 'USER', 'LOGNAME', 'PWD', 'OLDPWD', 'IFS', 'ENV', 'BASH_ENV', 'CDPATH', 'PS4', 'SHELLOPTS', 'BASHOPTS', 'NODE_OPTIONS', 'PYTHONPATH', 'PYTHONSTARTUP', 'PERL5OPT', 'RUBYOPT', 'GIT_SSH_COMMAND', 'ZDOTDIR'] as readonly string[],
    reservedPrefixes: ['LD_', 'DYLD_', 'LC_', 'IDX_'] as readonly string[],
  },
  /** IDX-1477: what the agent sees for the two secret tools. */
  tools: {
    secretTitle: 'Check a secret',
    secretHelp: 'Check that one named secret exists in the secret store the person set. Returns the name and its status, never the value. To use the value, call tb_run_with_secret: the app puts it in the command\'s environment. The person allows each secret per chat, always, or never.',
    runTitle: 'Run a command with secrets',
    runHelp: 'Run one shell command in this chat\'s folder with named secrets as environment variables (a name like my-key becomes MY_KEY). The values stay in the app: they are not shown to you, and any copy of a value in the output is replaced with •••. Inputs: command (text), names (list of secret names). The person allows each secret per chat, always, or never.',
  },
  activityCap: 40,
  docs: TOOLBOX_COMPAT_DOCS,
  capabilities: TOOLBOX_CAPABILITIES,
  /** Hosts that Anthropic says must be connected on claude.ai. There is no local package. */
  claudeCloudHosts: ['microsoft365.mcp.claude.com', 'gmail.mcp.claude.com', 'gcal.mcp.claude.com'] as const,
  /** IDX-1327: rows of one kind shown before "Show all". */
  listFirst: 6,
  copy: {
    bringIn: 'Bring in what you already have',
    trust: 'Trust this',
    trustAll: 'I trust everything I already had',
    /** IDX-1335 (finding 6): the trust prompt says exactly what runs and where it was found. Servers from a project folder are never in trust-all. */
    runs: 'Runs',
    runsRemote: 'Connects to',
    fromFile: (file: string): string => `Found in ${file}`,
    addedByHand: 'Added by you in IDX',
    projectOwnTrust: 'This one comes from a project folder, so it needs its own Trust.',
    confirmFirst: 'Confirm this tool server once before an agent can use it.',
    cloudClaude: 'This lives in the Claude account, so it cannot be copied. Connect it in Claude. No local program is named for it.',
    cloudCursor: 'This connector keeps its keys on the Cursor account, so it cannot be copied.',
    cloudSdk: 'This runs inside that agent only, so it cannot be copied.',
    cloudSkill: 'This skill is downloaded from the account, so it cannot be copied.',
    unknownRegistry: 'This command is not from npm, PyPI, Docker, or a file path on this Mac.',
    unpinned: 'This package has no version, so a later change cannot be seen. Confirm it again if you update it.',
    worksWith: 'Works with:',
    powersCommand: 'Runs a local command',
    powersNetwork: 'Reaches the network',
    powersFiles: 'Can read files you can read',
    secretAsk: (agent: string, name: string): string => `${agent} is asking to check that the secret ${name} exists. The value is not shown to it.`,
    /** IDX-1477: one card for every secret a tb_run_with_secret call names, with the exact command. */
    runAsk: (agent: string, names: readonly string[]): string => `${agent} wants to run this command with the secret${names.length === 1 ? '' : 's'} ${names.join(', ')} in its environment:`,
    /** IDX-1477: the person's own Bypass holds (Settings > Trust) matched this command, so a stored Always does not skip the card. */
    runHeld: (reason: string): string => `Held by your Run without asking holds: ${reason}`,
    allowChat: 'Allow in this chat',
    allowAlways: 'Always',
    allowNever: 'Never',
    secretRefused: 'Not allowed.',
    secretEmpty: 'The secret store did not return a value.',
    secretName: 'That secret name cannot be used.',
    /** IDX-1477: tb_secret's answer. The value is never in it. */
    secretReady: (name: string, envName: string): string => `The secret ${name} is available. Its value stays in the app. To use it, call tb_run_with_secret with names ["${name}"]; the command reads it as $${envName}.`,
    runNeedsCommand: 'Give a command to run.',
    runNeedsNames: (max: number): string => `Give 1 to ${max} secret names.`,
    runNoFolder: 'This chat has no folder to run a command in.',
    runTimedOut: (seconds: number): string => `The command was stopped after ${seconds} seconds.`,
    runTooMuch: (bytes: number): string => `The command was stopped: it printed more than ${Math.round(bytes / 1000)} KB.`,
    runCut: (chars: number): string => `Output cut to the first ${chars} characters.`,
    runReserved: (name: string): string => `The secret name ${name} would replace a system variable. Use another name.`,
    runShort: (name: string): string => `The secret ${name} is shorter than 4 characters, so it cannot be hidden in the output.`,
    runStartFailed: 'The command could not start.',
    runExit: (code: number | string): string => `Exit code ${code}.`,
    runMasked: 'A secret value in the output was replaced with •••.',
    /** IDX-1477: the per-store switch that lets tb_secret return the value as text (off by default). */
    secretValues: 'Let agents read secret values',
    secretValuesNote: 'Off: an agent only learns that a secret exists and can run a command with it. On: tb_secret returns the value as text, so it is in the chat, its saved history and the AI provider\'s logs.',
    noStore: 'No secret store is confirmed.',
    addStore: 'Add a secret store',
    storeCommand: 'Command that prints one secret. Use {name}.',
    storeNeedsName: 'The command needs {name} where the secret name goes.',
    activityLine: (agent: string, tool: string): string => `${agent} called ${tool}`,
    compatTitle: 'What each agent can use',
    /** IDX-1327: the short state on a closed row, and what its fold is called. */
    needsOk: 'Needs your OK',
    stateOff: 'Off',
    compatSummary: (ok: number, total: number): string => `${ok} of ${total} agents`,
    compatAll: (kinds: number): string => `${kinds} kinds of thing, one line per agent`,
    showAll: (n: number): string => `Show all ${n}`,
    showFewer: 'Show fewer',
    here: 'On this Mac',
    cannot: (why: string): string => why,
  },
  cell(capability: ToolboxCapability, agentId: string): ToolboxCompatCell {
    const found = MATRIX[capability][agentId];
    if (found) return found;
    if (agentGetsGateway(agentId)) {
      return through('The app hands this to an agent it can reach.', null);
    }
    return no('This agent is not handed the app tools, and no vendor page named a file to write.');
  },
} as const;

export function toolboxCompatRows(): { id: ToolboxCapability; label: string; cells: { agent: string; name: string; how: ToolboxCompatHow; why: string; doc: string | null }[] }[] {
  return TOOLBOX_CAPABILITIES.map((cap) => ({
    id: cap.id,
    label: cap.label,
    // IDX-1327: an agent the app does not offer yet (HELD_AGENTS) has no line here.
    cells: TOOLBOX_AGENTS.filter((agent) => !agentHeld(agent.id)).map((agent) => {
      const cell = TOOLBOX_COMPAT.cell(cap.id, agent.id);
      return { agent: agent.id, name: agent.name, how: cell.how, why: cell.why, doc: cell.doc };
    }),
  }));
}

const KNOWN_LAUNCHERS = new Set(['npx', 'npm', 'pnpm', 'yarn', 'bunx', 'uvx', 'uv', 'pipx', 'pip', 'docker', 'podman', 'node', 'python', 'python3', 'bun', 'deno']);

export function commandBase(command: string | null): string {
  if (!command) return '';
  const part = command.split(/[/\\]/).pop() ?? command;
  return part.toLowerCase();
}

export function isLocalCommand(command: string | null): boolean {
  if (!command) return false;
  return command.startsWith('/') || command.startsWith('.') || command.startsWith('~') || command.includes('/') || command.includes('\\');
}

/** A launcher that is not npm, PyPI, Docker, a known runtime, or a file path. */
export function registryWarning(command: string | null): string | null {
  if (!command || isLocalCommand(command)) return null;
  if (KNOWN_LAUNCHERS.has(commandBase(command))) return null;
  return TOOLBOX_COMPAT.copy.unknownRegistry;
}

/** `name@1.2.3` or `@scope/name@1.2.3`, the whole token. */
const NPM_PIN = /^(?:@[^/@\s]+\/)?[^@\s/]+@([0-9]+\.[0-9]+\.[0-9][\w.+-]*)$/;
/** `name==1.2.3` (extras allowed), the whole token. */
const PY_PIN = /^[A-Za-z0-9][\w.[\],-]*==([0-9]+\.[0-9]+\.[0-9][\w.+-]*)$/;
/** `registry/image:1.2.3` or `image@sha256:<64 hex>`, the whole token. */
const IMAGE_PIN = /^[a-z0-9][\w./-]*(?::[\w.-]*?([0-9]+\.[0-9]+\.[0-9][\w.-]*)|@(sha256:[0-9a-f]{64}))$/;

/**
 * IDX-1342 (security review 22 Nov, finding 19): the package specs a launcher runs, read positionally. Null when the line is not a package
 * run this can read (then there is no pin). Options that name the package (`-p`, `--package`, `--from`, `--spec`) win over the first word.
 */
function packageSpecs(base: string, args: readonly string[]): string[] | null {
  let rest = [...args];
  let named: readonly string[] = ['--package', '-p'];
  let valued: readonly string[] = [];
  if (base === 'npm') {
    if (!['exec', 'x'].includes(rest[0] ?? '')) return null;
    rest = rest.slice(1);
    valued = ['--call', '-c'];
  } else if (base === 'pnpm' || base === 'yarn') {
    if (rest[0] !== 'dlx') return null;
    rest = rest.slice(1);
  } else if (base === 'npx') {
    valued = ['--call', '-c'];
  } else if (base === 'uvx' || base === 'uv') {
    if (base === 'uv') { if (rest[0] !== 'tool' || rest[1] !== 'run') return null; rest = rest.slice(2); }
    named = ['--from'];
    valued = ['--with', '-w', '--python', '-p', '--index', '--index-url'];
  } else if (base === 'pipx') {
    if (rest[0] !== 'run') return null;
    rest = rest.slice(1);
    named = ['--spec'];
    valued = ['--python', '--pip-args', '--index-url'];
  } else if (base !== 'bunx') {
    return null;
  }
  const picked: string[] = [];
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]!;
    if (a === '--') { if (picked.length === 0 && rest[i + 1]) return [rest[i + 1]!]; break; }
    const eq = a.indexOf('=');
    const flag = a.startsWith('-') ? (eq > 0 ? a.slice(0, eq) : a) : null;
    if (flag && named.includes(flag)) {
      const v = eq > 0 ? a.slice(eq + 1) : rest[++i];
      if (v) picked.push(v);
      continue;
    }
    if (flag && valued.includes(flag)) { if (eq < 0) i++; continue; }
    if (flag) continue;
    return picked.length > 0 ? picked : [a];
  }
  return picked.length > 0 ? picked : null;
}

/** The image a `docker run` / `podman run` line names: tokens that look like an image reference with a tag or digest. */
function imagePin(args: readonly string[]): string | null {
  if (args[0] !== 'run') return null;
  for (const a of args.slice(1)) {
    if (a.startsWith('-') || a.includes('=')) continue;
    const m = IMAGE_PIN.exec(a);
    if (m) return m[1] ?? m[2] ?? null;
  }
  return null;
}

export function packagePin(command: string | null, args: readonly string[]): string | null {
  const base = commandBase(command);
  if (base === 'docker' || base === 'podman') return imagePin(args);
  const specs = packageSpecs(base, args);
  if (!specs || specs.length === 0) return null;
  const py = base === 'uvx' || base === 'uv' || base === 'pipx';
  let pin: string | null = null;
  for (const s of specs) {
    const m = NPM_PIN.exec(s) ?? (py ? PY_PIN.exec(s) : null);
    if (!m?.[1]) return null;
    pin ??= m[1];
  }
  return pin;
}

export function unpinnedWarning(command: string | null, args: readonly string[]): string | null {
  const base = commandBase(command);
  if (!['npx', 'npm', 'pnpm', 'yarn', 'bunx', 'uvx', 'uv', 'pipx', 'docker', 'podman'].includes(base)) return null;
  if (packagePin(command, args)) return null;
  return TOOLBOX_COMPAT.copy.unpinned;
}

export function serverPowers(input: { command: string | null; args: readonly string[]; url: string | null }): string[] {
  const out: string[] = [];
  if (input.command) out.push(TOOLBOX_COMPAT.copy.powersCommand);
  const blob = `${input.command ?? ''} ${input.args.join(' ')} ${input.url ?? ''}`.toLowerCase();
  const networked = !!input.url || /https?:\/\//.test(blob) || ['npx', 'npm', 'pnpm', 'yarn', 'bunx', 'uvx', 'uv', 'pipx', 'docker', 'podman', 'curl', 'wget'].includes(commandBase(input.command));
  if (networked) out.push(TOOLBOX_COMPAT.copy.powersNetwork);
  if (input.command) out.push(TOOLBOX_COMPAT.copy.powersFiles);
  return out;
}

export function hostOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(url) ? url : `https://${url}`;
    return new URL(withScheme).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** A connector that lives in one vendor account. It is shown and never copied. */
export function cloudAccount(input: { name: string; command?: string | null | undefined; url?: string | null | undefined; type?: string | null | undefined; synced?: boolean | undefined }): { cloud: boolean; note: string | null } {
  if (input.synced) return { cloud: true, note: TOOLBOX_COMPAT.copy.cloudSkill };
  if (input.type === 'sdk') return { cloud: true, note: TOOLBOX_COMPAT.copy.cloudSdk };
  if (input.name.trim().toLowerCase().startsWith('claude.ai ')) return { cloud: true, note: TOOLBOX_COMPAT.copy.cloudClaude };
  const host = hostOf(input.url);
  if (host && (host.endsWith('.mcp.claude.com') || (TOOLBOX_COMPAT.claudeCloudHosts as readonly string[]).includes(host))) {
    return { cloud: true, note: TOOLBOX_COMPAT.copy.cloudClaude };
  }
  if (host && !input.command && (host === 'cursor.com' || host.endsWith('.cursor.com') || host === 'api2.cursor.sh')) {
    return { cloud: true, note: TOOLBOX_COMPAT.copy.cloudCursor };
  }
  return { cloud: false, note: null };
}

export function worksWith(capability: ToolboxCapability): string {
  const names = TOOLBOX_AGENTS.filter((agent) => !agentHeld(agent.id) && TOOLBOX_COMPAT.cell(capability, agent.id).how !== 'Not possible').map((agent) => agent.name);
  return `${TOOLBOX_COMPAT.copy.worksWith} ${names.join(', ')}`;
}

export function capabilityForKind(kind: string): ToolboxCapability {
  if (kind === 'skill') return 'skills';
  if (kind === 'command') return 'commands';
  if (kind === 'plugin') return 'plugins';
  if (kind === 'store' || kind === 'memory') return kind === 'memory' ? 'memory' : 'secrets';
  return 'toolServers';
}

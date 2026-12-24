import { PRODUCT_NAME } from './config.js';

/**
 * One Toolbox for every agent: tool servers, skills, commands and plugins live in the app and are shared.
 * Rules only. No model, no network. Vendor paths below were read from the vendor's own pages on 21 Nov 2026.
 * A path that page did not name is `unconfirmed` and is not scanned and not written.
 */

/** How the app serves this kind for this agent. `gateway` = the app's one tool server. `native` = the agent's own file, and only inside a marked block or a link the app created, after Apply. */
export type ToolboxHow = 'gateway' | 'native' | 'not possible';
export type ToolboxConfidence = 'docs' | 'unconfirmed';

export interface ToolboxKindFact {
  how: ToolboxHow;
  doc: string | null;
  confidence: ToolboxConfidence;
  note: string;
}

export interface ToolboxAgentFact {
  id: string;
  name: string;
  /** Session kind this switch maps to. Null when this app has no separate kind (Antigravity rides on another agent). */
  kind: string | null;
  mcp: ToolboxKindFact;
  skills: ToolboxKindFact;
  commands: ToolboxKindFact;
  plugins: ToolboxKindFact;
}

const CLAUDE_MCP = 'https://code.claude.com/docs/en/mcp';
const CLAUDE_SKILLS = 'https://code.claude.com/docs/en/skills';
const CLAUDE_COMMANDS = 'https://code.claude.com/docs/en/commands';
const CLAUDE_PLUGINS = 'https://code.claude.com/docs/en/plugins-reference';
const CODEX_MCP = 'https://developers.openai.com/codex/mcp';
const CODEX_SKILLS = 'https://developers.openai.com/codex/skills';
const CODEX_PLUGINS = 'https://developers.openai.com/codex/plugins';
const CODEX_HOOKS = 'https://developers.openai.com/codex/hooks';
const CURSOR_MCP = 'https://cursor.com/docs/context/mcp';
const GEMINI_MCP = 'https://geminicli.com/docs/tools/mcp-server/';
const GEMINI_SKILLS = 'https://geminicli.com/docs/cli/creating-skills/';
const OPENCODE_MCP = 'https://opencode.ai/docs/mcp-servers/';

const gatewayMcp = (note: string, doc: string | null, confidence: ToolboxConfidence = 'docs'): ToolboxKindFact =>
  ({ how: 'gateway', doc, confidence, note });
const none = (note: string): ToolboxKindFact => ({ how: 'not possible', doc: null, confidence: 'unconfirmed', note });

export const TOOLBOX_AGENTS: readonly ToolboxAgentFact[] = [
  {
    id: 'claude', name: 'Claude', kind: 'claude',
    mcp: gatewayMcp("The app server is already handed to a Claude chat. Import reads ~/.claude.json and the project .mcp.json. Those files are not rewritten.", CLAUDE_MCP),
    skills: gatewayMcp('A skill is loaded through the app. Apply can also link the folder into ~/.claude/skills, which Claude reads, including a symlink.', CLAUDE_SKILLS),
    commands: gatewayMcp('A command is inserted from the message box. Import reads .claude/commands.', CLAUDE_COMMANDS),
    plugins: { how: 'gateway', doc: CLAUDE_PLUGINS, confidence: 'docs', note: 'Tool servers, skills and commands from a plugin are unpacked. Hooks run only in Claude and are listed as not shared.' },
  },
  {
    id: 'gemini', name: 'Gemini', kind: 'gemini',
    mcp: gatewayMcp('The app server is already handed to a Gemini chat. Import reads ~/.gemini/settings.json and the project .gemini/settings.json.', GEMINI_MCP),
    skills: gatewayMcp('A skill is loaded through the app. Apply can also link the folder into ~/.gemini/skills.', GEMINI_SKILLS),
    commands: gatewayMcp('A command is inserted from the message box.', null, 'unconfirmed'),
    plugins: { how: 'gateway', doc: 'https://geminicli.com/docs/extensions/writing-extensions/', confidence: 'docs', note: 'An extension can bundle skills and tool servers. Hooks are not confirmed as something this app can share.' },
  },
  {
    id: 'cursor', name: 'Cursor', kind: 'cursor',
    mcp: gatewayMcp('The app server is already handed to a Cursor chat. Import reads ~/.cursor/mcp.json and the project .cursor/mcp.json.', CURSOR_MCP),
    skills: gatewayMcp('A skill is loaded through the app. The Cursor skill folder was not confirmed, so nothing is written into .cursor for a skill.', null, 'unconfirmed'),
    commands: gatewayMcp('A command is inserted from the message box.', null, 'unconfirmed'),
    plugins: none('Cursor plugins and hooks were not confirmed. Nothing is written for them.'),
  },
  {
    id: 'grok', name: 'Grok', kind: 'grok',
    mcp: gatewayMcp('A Grok chat is handed the app server when the Toolbox has something to share. No Grok config file is written.', null, 'unconfirmed'),
    skills: gatewayMcp('A skill is loaded through the app. No file under the Grok config folder is written.', null, 'unconfirmed'),
    commands: gatewayMcp('A command is inserted from the message box.', null, 'unconfirmed'),
    plugins: none('Grok plugins and hooks were not confirmed.'),
  },
  {
    id: 'kimi', name: 'Kimi', kind: 'kimi',
    mcp: gatewayMcp('The app server is already handed to a Kimi chat. The Kimi tool-server file was not confirmed, so it is not scanned and not written.', null, 'unconfirmed'),
    skills: gatewayMcp('A skill is loaded through the app.', null, 'unconfirmed'),
    commands: gatewayMcp('A command is inserted from the message box.', null, 'unconfirmed'),
    plugins: none('Kimi plugins and hooks were not confirmed.'),
  },
  {
    id: 'opencode', name: 'OpenCode', kind: 'opencode',
    mcp: gatewayMcp('The app server is already handed to an OpenCode chat. Import reads the project opencode.json (mcp.servers). The global file path was not confirmed, so it is not scanned.', OPENCODE_MCP),
    skills: gatewayMcp('A skill is loaded through the app. The OpenCode skill folder was not confirmed.', null, 'unconfirmed'),
    commands: gatewayMcp('A command is inserted from the message box.', null, 'unconfirmed'),
    plugins: none('OpenCode plugins and hooks were not confirmed.'),
  },
  {
    id: 'dsh', name: 'DeepSeek', kind: 'dsh',
    mcp: gatewayMcp('The app server is already handed to a DeepSeek chat. Its tool-server file was not confirmed, so it is not scanned and not written.', null, 'unconfirmed'),
    skills: gatewayMcp('A skill is loaded through the app.', null, 'unconfirmed'),
    commands: gatewayMcp('A command is inserted from the message box.', null, 'unconfirmed'),
    plugins: none('DeepSeek plugins and hooks were not confirmed.'),
  },
  {
    id: 'codex', name: 'Codex', kind: 'codex',
    mcp: { how: 'native', doc: CODEX_MCP, confidence: 'docs', note: 'Codex is not handed the app server (its write modes refuse when a tool server is injected). Apply writes a marked block in ~/.codex/config.toml. Import reads that file and the project .codex/config.toml. Keys are names only, never values.' },
    skills: { how: 'native', doc: CODEX_SKILLS, confidence: 'docs', note: 'Apply adds a [[skills.config]] path inside a marked block. The default skills folder was not named on the page, so a folder is scanned only when that file already points at it, or when a SKILL.md is found there by the path it lists.' },
    commands: gatewayMcp('A command is inserted from the message box. Codex is not handed the app tools, so the text itself is inserted.', CODEX_SKILLS),
    plugins: { how: 'native', doc: CODEX_PLUGINS, confidence: 'docs', note: `Skills and tool servers are unpacked. Hooks run only in Codex and are listed as not shared (${CODEX_HOOKS}).` },
  },
  {
    id: 'antigravity', name: 'Antigravity', kind: null,
    mcp: { how: 'not possible', doc: null, confidence: 'unconfirmed', note: 'An Antigravity chat is a terminal. The app does not inject a tool server into it. No vendor page confirmed a file to write.' },
    skills: none('Not confirmed. The skill text can still be inserted from the message box.'),
    commands: gatewayMcp('A command is inserted from the message box.', null, 'unconfirmed'),
    plugins: none('Not confirmed.'),
  },
];

/** Agents that must not be given the app's tool server. Any other kind, including one added later, gets it. */
export const TOOLBOX_NO_GATEWAY = ['codex', 'antigravity', 'shell'] as const;

export const TOOLBOX = {
  file: 'toolbox.json',
  skillsDir: 'toolbox-skills',
  /** Prefixed so a Toolbox tool never collides with the app's own control tools. */
  prefix: 'tb_',
  skillsList: 'tb_skills_list',
  skillLoad: 'tb_skill_load',
  markers: { begin: '# idx-toolbox:begin', end: '# idx-toolbox:end' },
  skillMarkers: { begin: '# idx-toolbox-skills:begin', end: '# idx-toolbox-skills:end' },
  maxFileBytes: 262144,
  probeTimeoutMs: 12_000,
  idleMs: 20_000,
  agents: TOOLBOX_AGENTS,
  noGateway: TOOLBOX_NO_GATEWAY,
  /** The kind written into Files the app changed. */
  kind: 'toolbox',
  fileMode: 0o644,
  copy: {
    loadFailed: "Tools didn't load",
    tryAgain: 'Try again',
    servers: 'Tool servers',
    skills: 'Skills',
    commands: 'Commands',
    plugins: 'Plugins',
    intro: `Install a tool server, a skill or a command once. Every agent can use it. An agent's own files are only read, until you press Apply for that agent.`,
    serversMore: 'A local program the app starts when an agent asks. One connection, shared. A chat that is already open uses a change the next time it starts.',
    skillsFold: (n: number): string => (n > 0 ? `Skills and commands (${n})` : 'Skills and commands'),
    skillsMore: 'A skill written once. Agents that can load a skill folder get a link when you Apply. The others ask the app to load it.',
    commandsMore: 'Shown in the / menu of every agent. Picking one inserts the command text.',
    pluginsMore: 'What can be shared (tool servers, skills, commands) is unpacked into the sections above. What cannot is listed here.',
    empty: 'Nothing here yet.',
    sourceAdded: 'Added here',
    sourceImported: (agent: string): string => `Imported from ${agent}`,
    scopeYou: 'You',
    scopeProject: 'This project',
    healthOff: 'Off',
    healthUnchecked: 'Not checked yet',
    healthRemote: 'Saved. The app does not start a remote server.',
    healthConnected: (n: number): string => (n === 1 ? 'Connected · 1 tool' : `Connected · ${n} tools`),
    healthFailed: (why: string): string => `Could not connect. ${why}`,
    keysSkipped: 'Keys were not copied because saved keys are locked. Add them again after unlocking.',
    notPortableHooks: 'Hooks run only inside that agent. They are listed here and are not shared.',
    nextChat: 'A chat that is already open uses this the next time it starts.',
    bring: 'Bring into the Toolbox',
    bringAll: 'Bring all',
    look: 'Look for what agents already have',
    noneFound: 'Nothing new to bring in.',
    addServer: 'Add a tool server',
    addSkill: 'Add a skill',
    addCommand: 'Add a command',
    check: 'Check',
    remove: 'Remove',
    save: 'Save',
    cancel: 'Cancel',
    name: 'Name',
    command: 'Command',
    args: 'Arguments',
    about: 'What it does',
    body: 'Skill text',
    text: 'Command text',
    url: 'Address',
    offThisChat: 'Off in this chat',
    preview: 'Preview and apply',
    previewTitle: (agent: string): string => `Point ${agent} at this?`,
    previewIntro: 'Exactly this will be written. Nothing else is touched. A copy of the file is kept first.',
    apply: 'Apply',
    /** IDX-1807.3: the one Add menu, the agents list and each agent's status. */
    addMenu: 'Add…',
    agentsList: 'Agents',
    statusApplied: 'Applied',
    statusNotApplied: 'Not applied',
    secretNote: 'Keys stay in the app. A file the app writes for an agent gets the key names only, never the values.',
    notShared: 'Not shared',
    allLater: 'On for every agent, including one added later.',
    chosenAgents: 'On only for the agents switched on. An agent added later stays off until you switch it on.',
    skillListTitle: 'List skills',
    skillListHelp: 'List the skills installed once in the app. Before following a skill, load it by name.',
    skillLoadTitle: 'Load skill',
    skillLoadHelp: 'Load one skill by name and return its text. Follow that text.',
    serverToolHelp: (server: string, tool: string, about: string): string => `${about || tool} From the tool server ${server}, shared by ${PRODUCT_NAME}.`,
    missingName: 'Give it a name.',
    missingCommand: 'Give the command that starts the tool server.',
    missingBody: 'Write the skill text.',
    missingText: 'Write the command text.',
    missingProject: 'Choose a project.',
    notFound: 'That item is no longer in the Toolbox.',
    offForAgent: 'That is off for this agent.',
    offForChat: 'That is off for this chat.',
    noCaller: `This only works from a chat inside ${PRODUCT_NAME}.`,
    remoteNotStarted: 'This server has an address. The app does not start remote servers.',
    programMissing: (command: string): string => `The program was not found (${command}).`,
    timedOut: 'The tool server did not answer in time.',
    stopped: (detail: string): string => (detail ? `The tool server stopped. ${detail}` : 'The tool server stopped.'),
    badProtocol: 'The tool server did not speak the expected protocol.',
    unknownTool: 'That tool is not on this server.',
    linkBlocked: 'A skill with this name is already there. Nothing was replaced.',
    nothingToWrite: 'Nothing to write for this agent.',
    applyDone: 'Applied. Undo is in Settings, under Files the app changed.',
    changeMark: (agent: string): string => `${agent}: pointed at the Toolbox`,
    foundProblem: (file: string): string => `Could not read ${file}.`,
  },
} as const;

/** True when this agent kind is handed the app's one tool server. A kind that does not exist yet still gets it. */
export function agentGetsGateway(kind: string): boolean {
  return !(TOOLBOX_NO_GATEWAY as readonly string[]).includes(kind);
}

export function toolboxAgentName(id: string): string {
  return TOOLBOX_AGENTS.find((a) => a.id === id)?.name ?? id;
}

import { planBlockFile, removeBlock, type FilePlan } from './intel-render.js';
import { APP_MEMORY } from './config-memory.js';
import { TOOLBOX, TOOLBOX_AGENTS, agentGetsGateway } from './config-toolbox.js';
import { TOOLBOX_COMPAT, capabilityForKind, packagePin } from './config-toolbox-compat.js';

/** One row in the app's catalogue. Secrets are store refs, never plaintext. */
export interface ToolboxItem {
  id: string;
  kind: 'server' | 'skill' | 'command' | 'plugin';
  name: string;
  about: string;
  source: 'added' | 'imported';
  fromAgent: string | null;
  scope: 'user' | 'project';
  projectId: string | null;
  /** Null means every agent, including one added later. */
  agents: Record<string, boolean> | null;
  future: boolean;
  enabled: boolean;
  transport: 'stdio' | 'remote' | null;
  command: string | null;
  args: string[];
  /** Secret-store ids keyed by the variable name. */
  env: Record<string, string>;
  url: string | null;
  body: string | null;
  text: string | null;
  notPortable: { kind: string; reason: string }[];
  keysNote: string | null;
  health: { state: 'connected' | 'failed' | 'unchecked' | 'off' | 'remote'; tools: number; error: string | null; at: number | null };
  toolsCache: { name: string; description: string; readOnly: boolean }[];
  /** A tool server is off for every agent until this is true. Missing means an old row the host has not settled yet. */
  trusted?: boolean;
  /** Command, arguments, package pin and binary stamp. A change clears trust. */
  fingerprint?: string | null;
  /** Who was on at the source. Restored when the person trusts the server. Null means on for every agent after trust. */
  resume?: Record<string, boolean> | null;
  /** A command that prints one named secret. It is not a tool server process. */
  secretStore?: boolean;
  /** IDX-1477: the person let tb_secret return this store's values as text. Off (absent) by default. */
  valuesToChat?: boolean;
  /** IDX-1335 (finding 6): the file this server was read from (an agent's own config or a project's `.mcp.json`). Null for one added by hand. */
  sourceFile?: string | null;
}

export interface ToolboxActivity {
  at: number;
  agent: string;
  tool: string;
  item: string;
}

export interface ToolboxCatalogue {
  version: 1;
  items: ToolboxItem[];
  chatOff: Record<string, string[]>;
  activity?: ToolboxActivity[];
  /** agent+name, or chat+agent+name. Never a secret value. */
  grants?: Record<string, 'chat' | 'always' | 'never'>;
}

/** Something read from an agent's own files. `env` is plaintext and must be sealed before it is stored. */
export interface ToolboxIncoming {
  key: string;
  kind: ToolboxItem['kind'] | 'memory';
  name: string;
  about: string;
  fromAgent: string;
  scope: 'user' | 'project';
  projectId: string | null;
  enabledThere: boolean;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  body?: string;
  text?: string;
  notPortable?: { kind: string; reason: string }[];
  /** Set when the row lives in a vendor account. It is never stored as a runnable server. */
  cloud?: boolean;
  cloudNote?: string | null;
  type?: string;
  /** IDX-1335: the file the row was read from. */
  sourceFile?: string;
}

export interface ExposedTool {
  name: string;
  title: string;
  description: string;
  readOnly: boolean;
  args: 'skill' | 'any' | 'secret' | 'runSecret';
  /** Upstream server id and original tool name, for a namespaced server tool. */
  serverId?: string;
  upstream?: string;
}

const KNOWN = TOOLBOX_AGENTS.map((a) => a.id);

export function emptyCatalogue(): ToolboxCatalogue {
  return { version: 1, items: [], chatOff: {}, activity: [], grants: {} };
}

export function blankHealth(): ToolboxItem['health'] {
  return { state: 'unchecked', tools: 0, error: null, at: null };
}

export function agentOn(item: Pick<ToolboxItem, 'enabled' | 'agents' | 'future' | 'trusted'>, agent: string): boolean {
  if (!item.enabled) return false;
  if (item.trusted === false) return false;
  if (item.agents === null) return true;
  if (Object.prototype.hasOwnProperty.call(item.agents, agent)) return item.agents[agent] === true;
  return item.future;
}

export function agentsForImport(from: string, enabledThere: boolean, known: readonly string[] = KNOWN): Record<string, boolean> {
  const agents: Record<string, boolean> = {};
  for (const id of known) agents[id] = false;
  if (enabledThere) agents[from] = true;
  return agents;
}

/** Turn one agent on or off. A catalogue that was "everyone" becomes an explicit map, and a later agent stays on. */
export function toggleAgent(item: ToolboxItem, agent: string, on: boolean, known: readonly string[] = KNOWN): ToolboxItem {
  if (item.agents === null && on) return item;
  const agents: Record<string, boolean> = {};
  if (item.agents === null) {
    for (const id of known) agents[id] = true;
  } else {
    for (const id of known) agents[id] = item.agents[id] ?? item.future;
    for (const [id, value] of Object.entries(item.agents)) if (!(id in agents)) agents[id] = value;
  }
  agents[agent] = on;
  const everyone = known.every((id) => agents[id] === true) && item.future;
  if (everyone) return { ...item, agents: null, future: true, enabled: true };
  const any = Object.values(agents).some(Boolean) || item.future;
  return { ...item, agents, future: item.agents === null ? true : item.future, enabled: any };
}

export function setAllAgents(item: ToolboxItem): ToolboxItem {
  return { ...item, agents: null, future: true, enabled: true };
}

export function mergeKey(kind: string, scope: string, projectId: string | null, name: string): string {
  return `${kind}\0${scope}\0${projectId ?? ''}\0${name.trim().toLowerCase()}`;
}

export function mergeIncoming(
  items: ToolboxItem[],
  incoming: ToolboxIncoming[],
  sealed: (env: Record<string, string> | undefined) => { env: Record<string, string>; note: string | null },
  newId: () => string,
): { items: ToolboxItem[]; added: number; merged: number; skipped: number } {
  const next = items.map((i) => ({ ...i }));
  let added = 0;
  let merged = 0;
  let skipped = 0;
  for (const inc of incoming) {
    if (inc.cloud || inc.kind === 'memory') { skipped++; continue; }
    const key = mergeKey(inc.kind, inc.scope, inc.projectId, inc.name);
    const at = next.findIndex((i) => mergeKey(i.kind, i.scope, i.projectId, i.name) === key);
    // IDX-1420: seal only the keys that are kept. A re-import of an item that already holds its keys used to seal a new copy and drop the
    // reference, so each re-import left more stored secrets behind.
    const secretsNow = (): { env: Record<string, string>; note: string | null } => sealed(inc.env);
    const server = inc.kind === 'server';
    if (at < 0) {
      const secrets = secretsNow();
      added++;
      const resume = server ? agentsForImport(inc.fromAgent, inc.enabledThere) : null;
      next.push({
        id: newId(), kind: inc.kind, name: inc.name, about: inc.about, source: 'imported', fromAgent: inc.fromAgent,
        scope: inc.scope, projectId: inc.projectId,
        agents: server ? heldAgents(resume!) : agentsForImport(inc.fromAgent, inc.enabledThere),
        future: false, enabled: server ? false : inc.enabledThere,
        ...(server ? { trusted: false, fingerprint: null, resume } : {}),
        transport: inc.url && !inc.command ? 'remote' : inc.command ? 'stdio' : null,
        command: inc.command ?? null, args: inc.args ?? [], env: secrets.env, url: inc.url ?? null, body: inc.body ?? null,
        text: inc.text ?? null, notPortable: inc.notPortable ?? [], keysNote: secrets.note, health: server ? { state: 'off', tools: 0, error: null, at: null } : healthFor(inc), toolsCache: [],
        ...(server ? { sourceFile: inc.sourceFile ?? null } : {}),
      });
      continue;
    }
    merged++;
    const cur = next[at]!;
    const secrets = Object.keys(cur.env).length > 0 ? { env: cur.env, note: cur.keysNote ?? null } : secretsNow();
    if (server && cur.trusted !== true) {
      const resume = { ...(cur.resume ?? agentsForImport(inc.fromAgent, false)), ...(inc.enabledThere ? { [inc.fromAgent]: true } : {}) };
      next[at] = {
        ...cur, about: cur.about || inc.about, resume, trusted: false, enabled: false, agents: heldAgents(resume),
        env: Object.keys(cur.env).length > 0 ? cur.env : secrets.env, keysNote: cur.keysNote ?? secrets.note,
        body: cur.body ?? inc.body ?? null, text: cur.text ?? inc.text ?? null,
        notPortable: cur.notPortable.length > 0 ? cur.notPortable : (inc.notPortable ?? []),
        sourceFile: cur.sourceFile ?? inc.sourceFile ?? null,
      };
      continue;
    }
    const agents = cur.agents === null ? null : { ...cur.agents, ...(inc.enabledThere ? { [inc.fromAgent]: true } : {}) };
    next[at] = {
      ...cur,
      about: cur.about || inc.about,
      agents,
      enabled: cur.enabled || inc.enabledThere,
      env: Object.keys(cur.env).length > 0 ? cur.env : secrets.env,
      keysNote: cur.keysNote ?? secrets.note,
      body: cur.body ?? inc.body ?? null,
      text: cur.text ?? inc.text ?? null,
      notPortable: cur.notPortable.length > 0 ? cur.notPortable : (inc.notPortable ?? []),
    };
  }
  return { items: next, added, merged, skipped };
}

function heldAgents(resume: Record<string, boolean>): Record<string, boolean> {
  const agents: Record<string, boolean> = {};
  for (const id of Object.keys(resume)) agents[id] = false;
  return agents;
}

/** Trust restores who was on at the source, or turns an added server on for later agents. */
export function applyTrust(item: ToolboxItem, fingerprint: string): ToolboxItem {
  const health = item.url && !item.command
    ? { state: 'remote' as const, tools: 0, error: null, at: null }
    : { state: 'unchecked' as const, tools: 0, error: null, at: null };
  if (item.resume) {
    const agents = { ...item.resume };
    return { ...item, trusted: true, fingerprint, enabled: Object.values(agents).some(Boolean), agents, future: false, health };
  }
  return { ...item, trusted: true, fingerprint, enabled: true, agents: null, future: true, health };
}

/**
 * What trust was given for. IDX-1411: the environment is part of it (names and stored values: a secret is its sealed id, so no secret text is
 * here), because `NODE_OPTIONS` or `LD_PRELOAD` added to a trusted server changes what the command runs.
 */
export function trustFingerprint(command: string | null, args: readonly string[], binStamp: string | null, env: Readonly<Record<string, string>>): string {
  const pairs = Object.keys(env).sort().map((k) => [k, env[k] ?? '']);
  return JSON.stringify([command ?? '', [...args], packagePin(command, args) ?? '', binStamp ?? '', pairs]);
}

/** The fingerprint written before IDX-1411 (no environment). Only used to move an existing trusted row to the new form once. */
export function legacyTrustFingerprint(command: string | null, args: readonly string[], binStamp: string | null): string {
  return JSON.stringify([command ?? '', [...args], packagePin(command, args) ?? '', binStamp ?? '']);
}

export function pushActivity(list: readonly ToolboxActivity[] | undefined, row: ToolboxActivity): ToolboxActivity[] {
  return [...(list ?? []), row].slice(-TOOLBOX_COMPAT.activityCap);
}

/** Plain sentence when this agent cannot use the capability. Null when it can. */
export function refusalFor(agent: string, kind: string): string | null {
  const cell = TOOLBOX_COMPAT.cell(capabilityForKind(kind), agent);
  if (cell.how === 'Not possible') return cell.why;
  return null;
}

export function maskSecrets(text: string): string {
  let out = text;
  for (const pattern of APP_MEMORY.secretPatterns) {
    out = out.replace(new RegExp(pattern.re, 'g'), '…');
  }
  return out;
}

/** IDX-1335: a flag or variable name that carries a secret value (`--api-key`, `TOKEN=`, `--password`). */
const SECRET_NAME = /(?:^|[-_.])(?:api[-_]?key|key|token|secret|password|passwd|pass|pwd|auth|bearer|credential|credentials|private[-_]?key)s?$/i;

/** One argument as the trust prompt shows it: secret-looking values masked, quoted when the shell would split it. */
function shownArg(arg: string, afterSecretFlag: boolean): string {
  let text = afterSecretFlag && arg !== '' && !arg.startsWith('-') ? '•••' : maskSecrets(arg);
  const eq = /^(-{0,2}[A-Za-z_][\w.-]*)=(.+)$/.exec(text);
  if (eq && SECRET_NAME.test(eq[1]!.replace(/^-+/, ''))) text = `${eq[1]}=•••`;
  return /^[\w@%+=:,./~•…-]+$/.test(text) ? text : `'${text.replaceAll("'", "'\\''")}'`;
}

/**
 * IDX-1335 (security review finding 6): the exact command line a tool server would run, every argument in order, for the trust prompt.
 * A value that looks like a key, token or password is masked (by its own shape, or because the flag before it names a secret); nothing
 * else is shortened. Keys kept in the app's secret store are environment variables and never appear here.
 */
export function shownCommandLine(command: string | null, args: readonly string[]): string | null {
  if (!command) return null;
  const out = [shownArg(command, false)];
  for (let i = 0; i < args.length; i++) {
    const prev = i > 0 ? args[i - 1]! : '';
    const secretFlag = /^-{1,2}[A-Za-z][\w.-]*$/.test(prev) && SECRET_NAME.test(prev.replace(/^-+/, ''));
    out.push(shownArg(args[i]!, secretFlag));
  }
  return out.join(' ');
}

/** IDX-1477: the environment variable a secret name is passed as (`my-key.v2` → `MY_KEY_V2`). */
export function secretEnvName(name: string): string {
  const out = name.toUpperCase().replace(/[^A-Z0-9_]/g, '_');
  return /^[0-9]/.test(out) ? `_${out}` : out;
}

/** Split a store command. `{name}` is replaced. No shell. */
export function storeArgv(template: string, name: string): string[] | null {
  if (!TOOLBOX_COMPAT.secretName.test(name)) return null;
  if (!template.includes('{name}')) return null;
  const parts = template.trim().split(/\s+/).filter((part) => part !== '');
  if (parts.length === 0 || !parts[0]) return null;
  return parts.map((part) => part.replaceAll('{name}', name));
}

function healthFor(inc: ToolboxIncoming): ToolboxItem['health'] {
  if (!inc.enabledThere) return { state: 'off', tools: 0, error: null, at: null };
  if (inc.url && !inc.command) return { state: 'remote', tools: 0, error: null, at: null };
  return blankHealth();
}

export function serverSlug(name: string): string {
  const s = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 24);
  return s || 'server';
}

export function assignSlugs(names: { id: string; name: string }[]): Map<string, string> {
  const used = new Set<string>();
  const out = new Map<string, string>();
  for (const n of names) {
    let slug = serverSlug(n.name);
    let i = 2;
    while (used.has(slug)) slug = `${serverSlug(n.name).slice(0, 20)}_${i++}`;
    used.add(slug);
    out.set(n.id, slug);
  }
  return out;
}

export function toolToken(name: string): string {
  const s = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
  return s || 'tool';
}

export function isToolboxTool(name: string): boolean {
  return name === TOOLBOX.skillsList || name === TOOLBOX.skillLoad || name.startsWith(TOOLBOX.prefix);
}

/**
 * IDX-1411: a project-scoped item belongs to its own project's chats only; a user (global) item is visible everywhere.
 * A project item with a project id is hidden from a chat with no project too (IDX-1420: the slash-command list follows the same rule).
 */
export function inChatProject(item: ToolboxItem, chatProjectId: string | null | undefined): boolean {
  if (item.scope !== 'project' || !item.projectId) return true;
  return item.projectId === chatProjectId;
}

/** Tools one chat should see. `chatOff` is the item ids that chat turned off; `projectId` is the chat's project (null for none). */
export function exposeTools(items: readonly ToolboxItem[], agent: string, chatOff: readonly string[], projectId: string | null | undefined): ExposedTool[] {
  const off = new Set(chatOff);
  const gateway = agentGetsGateway(agent);
  items = items.filter((i) => inChatProject(i, projectId));
  const servers = gateway ? items.filter((i) => i.kind === 'server' && !i.secretStore && i.transport === 'stdio' && agentOn(i, agent) && !off.has(i.id)) : [];
  const slugs = assignSlugs(servers.map((s) => ({ id: s.id, name: s.name })));
  const tools: ExposedTool[] = [];
  const skills = items.filter((i) => i.kind === 'skill' && agentOn(i, agent) && !off.has(i.id));
  if (skills.length > 0) {
    tools.push({ name: TOOLBOX.skillsList, title: TOOLBOX.copy.skillListTitle, description: TOOLBOX.copy.skillListHelp, readOnly: true, args: 'any' });
    tools.push({ name: TOOLBOX.skillLoad, title: TOOLBOX.copy.skillLoadTitle, description: TOOLBOX.copy.skillLoadHelp, readOnly: true, args: 'skill' });
  }
  for (const server of servers) {
    const slug = slugs.get(server.id)!;
    for (const tool of server.toolsCache) {
      tools.push({
        name: `${TOOLBOX.prefix}${slug}__${toolToken(tool.name)}`,
        title: tool.name,
        description: TOOLBOX.copy.serverToolHelp(server.name, tool.name, tool.description),
        readOnly: tool.readOnly,
        args: 'any',
        serverId: server.id,
        upstream: tool.name,
      });
    }
  }
  const store = items.find((i) => i.secretStore && agentOn(i, agent) && !off.has(i.id) && refusalFor(agent, 'store') === null);
  if (store) {
    tools.push({
      name: TOOLBOX_COMPAT.secretTool, title: TOOLBOX_COMPAT.tools.secretTitle, description: TOOLBOX_COMPAT.tools.secretHelp,
      readOnly: true, args: 'secret', serverId: store.id, upstream: TOOLBOX_COMPAT.secretTool,
    });
    tools.push({
      name: TOOLBOX_COMPAT.runSecretTool, title: TOOLBOX_COMPAT.tools.runTitle, description: TOOLBOX_COMPAT.tools.runHelp,
      readOnly: false, args: 'runSecret', serverId: store.id, upstream: TOOLBOX_COMPAT.runSecretTool,
    });
  }
  return tools;
}

export function matchExposed(tools: readonly ExposedTool[], name: string): ExposedTool | undefined {
  return tools.find((t) => t.name === name);
}

export function healthLine(item: ToolboxItem): string {
  if (!item.enabled) return TOOLBOX.copy.healthOff;
  if (item.health.state === 'off') return TOOLBOX.copy.healthOff;
  if (item.health.state === 'remote') return TOOLBOX.copy.healthRemote;
  if (item.health.state === 'failed') return TOOLBOX.copy.healthFailed(item.health.error ?? 'It failed.');
  if (item.health.state === 'connected') return TOOLBOX.copy.healthConnected(item.health.tools);
  return TOOLBOX.copy.healthUnchecked;
}

export interface SlashInsert { name: string; description: string; insert: string }

/** Commands (and, for an agent with no gateway, the skill text) for the message box. */
export function commandInserts(items: readonly ToolboxItem[], agent: string | null, projectId: string | undefined): SlashInsert[] {
  const out: SlashInsert[] = [];
  const seen = new Set<string>();
  const gateway = agent === null || agentGetsGateway(agent);
  for (const item of items) {
    if (!item.enabled) continue;
    if (!inChatProject(item, projectId)) continue; // IDX-1420: a chat with no project sees no project's commands
    if (agent && !agentOn(item, agent)) continue;
    if (item.kind === 'command') {
      const name = commandSlug(item.name);
      if (seen.has(name)) continue;
      seen.add(name);
      out.push({ name, description: item.about || item.name, insert: (item.text ?? '').trim() || `/${name}` });
    }
  }
  for (const item of items) {
    if (item.kind !== 'skill' || !item.enabled) continue;
    if (!inChatProject(item, projectId)) continue;
    if (agent && !agentOn(item, agent)) continue;
    const name = commandSlug(item.name);
    if (seen.has(name)) continue;
    seen.add(name);
    const body = (item.body ?? '').trim();
    const insert = gateway
      ? `Use the skill ${item.name}. Call ${TOOLBOX.skillLoad} with name ${JSON.stringify(item.name)} and follow what it returns.`
      : body || `Use the skill ${item.name}.`;
    out.push({ name, description: item.about || 'Skill', insert });
  }
  return out;
}

export function commandSlug(name: string): string {
  const s = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  return s || 'command';
}

export function redact(text: string, secrets: readonly string[]): string {
  let out = text;
  for (const secret of secrets) {
    if (secret.length < 4) continue;
    out = out.split(secret).join('…');
  }
  return out.replace(/\s+/g, ' ').trim().slice(0, 240);
}

// ---- reading an agent's files (pure) ----

export interface ParsedServer {
  name: string;
  command?: string;
  args: string[];
  env: Record<string, string>;
  url?: string;
  enabled: boolean;
  type?: string;
}

export function parseMcpDocument(json: unknown): ParsedServer[] {
  if (!json || typeof json !== 'object') return [];
  const root = json as Record<string, unknown>;
  const block = root.mcpServers;
  if (!block || typeof block !== 'object' || Array.isArray(block)) return [];
  const disabled = new Set<string>();
  const rawOff = root.disabledMcpServers ?? root.disabledServers;
  if (Array.isArray(rawOff)) for (const n of rawOff) if (typeof n === 'string') disabled.add(n);
  return serversFromMap(block as Record<string, unknown>, disabled);
}

export function parseOpenCodeDocument(json: unknown): ParsedServer[] {
  if (!json || typeof json !== 'object') return [];
  const mcp = (json as Record<string, unknown>).mcp;
  if (!mcp || typeof mcp !== 'object' || Array.isArray(mcp)) return [];
  const nested = (mcp as Record<string, unknown>).servers;
  const source = nested && typeof nested === 'object' && !Array.isArray(nested) ? nested as Record<string, unknown> : null;
  if (!source) return [];
  const out: ParsedServer[] = [];
  for (const [name, value] of Object.entries(source)) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    const row = value as Record<string, unknown>;
    const enabled = row.disabled !== true && row.enabled !== false;
    const env = stringMap(row.environment ?? row.env);
    if (row.type === 'remote' || (typeof row.url === 'string' && !row.command)) {
      const url = typeof row.url === 'string' ? row.url : '';
      out.push(url ? { name, args: [], env, url, enabled } : { name, args: [], env, enabled });
      continue;
    }
    const command = row.command;
    if (Array.isArray(command) && typeof command[0] === 'string') {
      out.push({ name, command: command[0], args: command.slice(1).filter((x): x is string => typeof x === 'string'), env, enabled });
    } else if (typeof command === 'string') {
      out.push({ name, command, args: stringList(row.args), env, enabled });
    }
  }
  return out;
}

function serversFromMap(block: Record<string, unknown>, disabled: Set<string>): ParsedServer[] {
  const out: ParsedServer[] = [];
  for (const [name, value] of Object.entries(block)) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    const row = value as Record<string, unknown>;
    const enabled = row.disabled !== true && row.enabled !== false && !disabled.has(name);
    const env = stringMap(row.env);
    const url = typeof row.url === 'string' ? row.url : undefined;
    const command = typeof row.command === 'string' ? row.command : undefined;
    const type = typeof row.type === 'string' ? row.type : undefined;
    out.push({ name, ...(command ? { command } : {}), args: stringList(row.args), env, ...(url ? { url } : {}), ...(type ? { type } : {}), enabled });
  }
  return out;
}

export interface CodexParse {
  servers: ParsedServer[];
  skillPaths: { path: string; enabled: boolean }[];
}

/** The subset of Codex config this app reads: `[mcp_servers.*]` and `[[skills.config]]`. */
export function parseCodexConfig(text: string): CodexParse {
  const servers = new Map<string, ParsedServer>();
  const skillPaths: { path: string; enabled: boolean }[] = [];
  let server: string | null = null;
  let inEnv = false;
  let skill: { path: string; enabled: boolean } | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('#') || line === '') continue;
    const table = /^\[mcp_servers\.([A-Za-z0-9_-]+)(?:\.(env))?\]$/.exec(line);
    if (table) {
      if (skill) skillPaths.push(skill);
      skill = null;
      server = table[1]!;
      inEnv = table[2] === 'env';
      if (!servers.has(server)) servers.set(server, { name: server, args: [], env: {}, enabled: true });
      continue;
    }
    if (line === '[[skills.config]]') {
      if (skill) skillPaths.push(skill);
      server = null;
      skill = { path: '', enabled: true };
      continue;
    }
    if (line.startsWith('[')) { if (skill) skillPaths.push(skill); skill = null; server = null; continue; }
    const kv = /^([A-Za-z0-9_]+)\s*=\s*(.+)$/.exec(line);
    if (!kv) continue;
    const key = kv[1]!;
    const value = kv[2]!.trim();
    if (skill) {
      if (key === 'path') skill.path = unquote(value);
      if (key === 'enabled') skill.enabled = value !== 'false';
      continue;
    }
    if (!server) continue;
    const row = servers.get(server)!;
    if (inEnv) { row.env[key] = unquote(value); continue; }
    if (key === 'command') row.command = unquote(value);
    else if (key === 'args') row.args = parseStringArray(value);
    else if (key === 'enabled' || key === 'disabled') row.enabled = key === 'enabled' ? value !== 'false' : value !== 'true';
    else if (key === 'url') row.url = unquote(value);
  }
  if (skill) skillPaths.push(skill);
  return { servers: [...servers.values()], skillPaths: skillPaths.filter((s) => s.path !== '') };
}

export function parseSkillText(folder: string, text: string): { name: string; about: string; body: string } {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text.trim());
  let name = folder;
  let about = '';
  const body = text.trim();
  if (fm) {
    const yaml = fm[1] ?? '';
    const rest = (fm[2] ?? '').trim();
    const n = /^name:\s*(.+)$/m.exec(yaml);
    const d = /^description:\s*(.+)$/m.exec(yaml);
    if (n?.[1]) name = n[1].trim().replace(/^["']|["']$/g, '');
    if (d?.[1]) about = d[1].trim().replace(/^["']|["']$/g, '');
    if (!about) about = firstSentence(rest);
  } else about = firstSentence(body);
  return { name: name || folder, about: about || 'A skill', body };
}

export function parseCommandText(fileName: string, text: string): { name: string; about: string; text: string } {
  const name = fileName.replace(/\.md$/i, '');
  const heading = /^#\s+(.+)$/m.exec(text);
  const about = (heading?.[1] ?? firstSentence(text) ?? name).slice(0, 200);
  return { name, about, text: text.trim() };
}

export function looseJson(text: string): unknown {
  try { return JSON.parse(text); } catch { /* comments or a trailing comma */ }
  const stripped = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/,(\s*[}\]])/g, '$1');
  return JSON.parse(stripped);
}

function firstSentence(text: string): string {
  const line = text.split('\n').map((l) => l.trim()).find((l) => l !== '' && !l.startsWith('#'));
  return (line ?? '').slice(0, 200);
}

function stringMap(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(value)) if (typeof v === 'string') out[k] = v;
  return out;
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((x): x is string => typeof x === 'string') : [];
}

function unquote(value: string): string {
  const t = value.trim().replace(/,\s*$/, '');
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    try { return JSON.parse(t.startsWith("'") ? `"${t.slice(1, -1).replace(/"/g, '\\"')}"` : t) as string; } catch { return t.slice(1, -1); }
  }
  return t;
}

function parseStringArray(value: string): string[] {
  const t = value.trim().replace(/,\s*$/, '');
  if (t.startsWith('[')) {
    try {
      const parsed = JSON.parse(t) as unknown;
      if (Array.isArray(parsed)) return parsed.filter((x): x is string => typeof x === 'string');
    } catch { /* a toml array of quoted strings */ }
    return [...t.slice(1, -1).matchAll(/"([^"]*)"/g)].map((m) => m[1]!).filter((s) => s !== '');
  }
  return [];
}

// ---- native write plans (nothing is written here) ----

export function codexServerBlock(servers: { name: string; command: string; args: string[]; envNames: string[] }[]): string {
  const lines: string[] = [TOOLBOX.markers.begin];
  for (const s of servers) {
    const id = s.name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'server';
    lines.push(`[mcp_servers.${id}]`);
    lines.push(`command = ${JSON.stringify(s.command)}`);
    lines.push(`args = ${JSON.stringify(s.args)}`);
    if (s.envNames.length > 0) lines.push(`env_vars = ${JSON.stringify(s.envNames)}`);
  }
  lines.push(TOOLBOX.markers.end);
  return lines.join('\n');
}

export function codexSkillBlock(paths: string[]): string {
  const lines: string[] = [TOOLBOX.skillMarkers.begin];
  for (const path of paths) {
    lines.push('[[skills.config]]');
    lines.push(`path = ${JSON.stringify(path)}`);
    lines.push('enabled = true');
  }
  lines.push(TOOLBOX.skillMarkers.end);
  return lines.join('\n');
}

export function planMarked(existing: string | null, block: string, markers: { begin: string; end: string }): FilePlan {
  return planBlockFile(existing, block, markers, TOOLBOX.maxFileBytes);
}

export function undoMarked(existing: string, createdByApp: boolean, markers: { begin: string; end: string }) {
  return removeBlock(existing, createdByApp, markers);
}

/** A symlink the app would add. `other` means a real folder or a link the app does not own: leave it. */
export function skillLinkPlan(state: 'missing' | 'ours' | 'other'): { action: 'link' | 'unchanged' | 'blocked'; reason?: string } {
  if (state === 'other') return { action: 'blocked', reason: TOOLBOX.copy.linkBlocked };
  if (state === 'ours') return { action: 'unchanged' };
  return { action: 'link' };
}

export function blockHasSecret(text: string, secrets: readonly string[]): boolean {
  return secrets.some((s) => s.length >= 4 && text.includes(s));
}

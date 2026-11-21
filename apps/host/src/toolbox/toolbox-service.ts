import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DATA_PERMISSIONS } from '@idx/protocol/config';
import { ORCH_MCP } from '@idx/protocol/config-control';
import { TOOLBOX, TOOLBOX_AGENTS, agentGetsGateway, toolboxAgentName } from '@idx/protocol/config-toolbox';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import type { SlashCommand, ToolboxBridgeTool, ToolboxPreview, ToolboxStatus } from '@idx/protocol/schemas';
import {
  agentOn, commandInserts, commandSlug, emptyCatalogue, exposeTools, healthLine, matchExposed, mergeIncoming, redact, setAllAgents, toggleAgent,
  type ToolboxCatalogue, type ToolboxIncoming, type ToolboxItem,
} from '@idx/protocol/toolbox';
import type { QuietFiles } from '../trust/quiet-files.js';
import { applyNative, previewNative, undoToolboxFile, type NativeProject } from './native.js';
import { scanAgents } from './scan.js';
import { UpstreamPool, type SpawnSpec } from './stdio-client.js';

export interface ToolboxDeps {
  dataDir: string;
  home: string;
  projects: { list(): NativeProject[] };
  secrets: { put(plaintext: string, hint: string): string; read(ref: string): string; remove(ref: string): void };
  quiet: QuietFiles;
  sessions: { get(id: string): { id: string; kind: string; projectId: string } | undefined };
  identity?: { verify(claimed: string | undefined, token: string | undefined): string | undefined } | undefined;
  controlOn: () => boolean;
  now: () => number;
  log: (message: string, err?: unknown) => void;
  pool?: UpstreamPool | undefined;
}

interface AddInput {
  kind: 'server' | 'skill' | 'command';
  name: string;
  about?: string | undefined;
  scope: 'user' | 'project';
  projectId?: string | undefined;
  command?: string | undefined;
  args?: string[] | undefined;
  env?: Record<string, string> | undefined;
  url?: string | undefined;
  body?: string | undefined;
  text?: string | undefined;
}

/**
 * The app's catalogue of tool servers, skills, commands and plugins. One file in the app's data folder.
 * An agent's own files are read by the scan and written only by Apply, inside a marked block or a link.
 */
export class ToolboxService {
  private pending: ToolboxIncoming[] = [];
  private problems: string[] = [];
  private readonly pool: UpstreamPool;

  constructor(private readonly d: ToolboxDeps) {
    this.pool = d.pool ?? new UpstreamPool();
    d.quiet.registerUndo(TOOLBOX.kind, (e) => {
      undoToolboxFile(e.file, e.createdFile === true, (e as { marker?: string }).marker, d.dataDir);
    });
  }

  stop(): void { this.pool.stop(); }

  status(chatId?: string): ToolboxStatus { return this.view(this.load(), chatId); }

  scan(): ToolboxStatus {
    const found = scanAgents(this.d.home, this.d.projects.list().map((p) => ({ id: p.id, path: p.path })));
    this.pending = found.incoming;
    this.problems = found.problems;
    return this.view(this.load());
  }

  import(keys: string[]): ToolboxStatus {
    const want = new Set(keys);
    const picked = this.pending.filter((row) => want.has(row.key));
    const cat = this.load();
    const merged = mergeIncoming(cat.items, picked, (env) => this.seal(env), () => randomUUID());
    cat.items = merged.items;
    this.save(cat);
    const done = new Set(picked.map((row) => row.key));
    this.pending = this.pending.filter((row) => !done.has(row.key));
    return this.view(cat);
  }

  async add(input: AddInput): Promise<ToolboxStatus> {
    const name = input.name.trim();
    if (!name) throw new RpcError(RpcErrorCode.InvalidParams, TOOLBOX.copy.missingName);
    if (input.scope === 'project' && !input.projectId) throw new RpcError(RpcErrorCode.InvalidParams, TOOLBOX.copy.missingProject);
    if (input.kind === 'server' && !input.command?.trim() && !input.url?.trim()) throw new RpcError(RpcErrorCode.InvalidParams, TOOLBOX.copy.missingCommand);
    if (input.kind === 'skill' && !input.body?.trim()) throw new RpcError(RpcErrorCode.InvalidParams, TOOLBOX.copy.missingBody);
    if (input.kind === 'command' && !input.text?.trim()) throw new RpcError(RpcErrorCode.InvalidParams, TOOLBOX.copy.missingText);
    const sealed = this.seal(input.env);
    const item: ToolboxItem = {
      id: randomUUID(), kind: input.kind, name, about: (input.about ?? '').trim(), source: 'added', fromAgent: null,
      scope: input.scope, projectId: input.scope === 'project' ? input.projectId ?? null : null,
      agents: null, future: true, enabled: true,
      transport: input.kind === 'server' ? (input.command?.trim() ? 'stdio' : 'remote') : null,
      command: input.command?.trim() || null, args: input.args ?? [], env: sealed.env, url: input.url?.trim() || null,
      body: input.body ?? null, text: input.text ?? null, notPortable: [], keysNote: sealed.note,
      health: input.url && !input.command ? { state: 'remote', tools: 0, error: null, at: null } : { state: 'unchecked', tools: 0, error: null, at: null },
      toolsCache: [],
    };
    if (item.kind === 'skill') this.writeSkill(item);
    const cat = this.load();
    cat.items.push(item);
    if (item.kind === 'server' && item.transport === 'stdio') await this.probeItem(item);
    this.save(cat);
    return this.view(cat);
  }

  async set(p: { id: string; enabled?: boolean | undefined; agent?: string | undefined; on?: boolean | undefined; all?: boolean | undefined; chatId?: string | undefined; chatOff?: boolean | undefined }): Promise<ToolboxStatus> {
    const cat = this.load();
    const at = cat.items.findIndex((i) => i.id === p.id);
    if (at < 0) throw new RpcError(RpcErrorCode.NotFound, TOOLBOX.copy.notFound);
    let item = cat.items[at]!;
    if (p.all === true) item = setAllAgents(item);
    else if (p.agent && p.on !== undefined) item = toggleAgent(item, p.agent, p.on);
    if (p.enabled !== undefined && p.all !== true && !p.agent) item = { ...item, enabled: p.enabled };
    if (!item.enabled) item = { ...item, health: { state: 'off', tools: 0, error: null, at: this.d.now() } };
    if (p.chatId && p.chatOff !== undefined) {
      const list = new Set(cat.chatOff[p.chatId] ?? []);
      if (p.chatOff) list.add(item.id); else list.delete(item.id);
      cat.chatOff[p.chatId] = [...list];
    }
    cat.items[at] = item;
    if (item.enabled && item.kind === 'server' && item.transport === 'stdio' && (p.enabled === true || p.on === true || p.all === true)) await this.probeItem(item);
    this.save(cat);
    return this.view(cat);
  }

  remove(id: string): ToolboxStatus {
    const cat = this.load();
    const item = cat.items.find((i) => i.id === id);
    if (!item) throw new RpcError(RpcErrorCode.NotFound, TOOLBOX.copy.notFound);
    for (const ref of Object.values(item.env)) { try { this.d.secrets.remove(ref); } catch { /* already gone */ } }
    cat.items = cat.items.filter((i) => i.id !== id);
    for (const chat of Object.keys(cat.chatOff)) cat.chatOff[chat] = (cat.chatOff[chat] ?? []).filter((x) => x !== id);
    this.save(cat);
    return this.view(cat);
  }

  async probe(id: string): Promise<ToolboxStatus> {
    const cat = this.load();
    const item = cat.items.find((i) => i.id === id);
    if (!item || item.kind !== 'server') throw new RpcError(RpcErrorCode.NotFound, TOOLBOX.copy.notFound);
    await this.probeItem(item);
    this.save(cat);
    return this.view(cat);
  }

  preview(p: { agent: string; scope: 'user' | 'project'; projectId?: string | undefined }): ToolboxPreview {
    return previewNative(this.load().items, p.agent, p.scope, p.projectId, this.native());
  }

  apply(p: { agent: string; scope: 'user' | 'project'; projectId?: string | undefined }): ToolboxStatus {
    const cat = this.load();
    applyNative(cat.items, p.agent, p.scope, p.projectId, this.native());
    return this.view(cat);
  }

  /** Sync: a chat should be handed the app server because a skill or a local tool server is on for it. */
  hasGatewayWork(kind: string, chatId?: string): boolean {
    if (!agentGetsGateway(kind)) return false;
    const cat = this.load();
    const off = new Set(chatId ? cat.chatOff[chatId] ?? [] : []);
    return cat.items.some((item) => {
      if (!agentOn(item, kind) || off.has(item.id)) return false;
      if (item.kind === 'skill') return true;
      return item.kind === 'server' && item.transport === 'stdio' && !!item.command;
    });
  }

  /** True only for a gateway agent that is not already handed the server another way. */
  handsServer(kind: string): boolean {
    if (!agentGetsGateway(kind) || (ORCH_MCP.serverAgents as readonly string[]).includes(kind)) return false;
    return this.hasGatewayWork(kind);
  }

  readNames(chatId: string, kind: string): string[] {
    const cat = this.load();
    return exposeTools(cat.items, kind, cat.chatOff[chatId] ?? []).filter((t) => t.readOnly).map((t) => t.name);
  }

  commands(kind: string | null, projectId: string | undefined): SlashCommand[] {
    return commandInserts(this.load().items, kind, projectId).map((c) => ({ name: c.name, description: c.description, insert: c.insert }));
  }

  async bridge(p: { caller?: string | undefined; callerToken?: string | undefined }): Promise<{ control: boolean; tools: ToolboxBridgeTool[] }> {
    const control = this.d.controlOn();
    let chatId = p.caller;
    if (this.d.identity) {
      chatId = this.d.identity.verify(p.caller, p.callerToken);
      if (!chatId) return { control, tools: [] };
    }
    if (!chatId) return { control, tools: [] };
    const session = this.d.sessions.get(chatId);
    if (!session) return { control, tools: [] };
    await this.warm(session.kind, chatId);
    const cat = this.load();
    const tools = exposeTools(cat.items, session.kind, cat.chatOff[chatId] ?? []);
    return { control, tools: tools.map(({ name, title, description, readOnly, args }) => ({ name, title, description, readOnly, args })) };
  }

  async handle(tool: string, args: Record<string, unknown>, chatId: string | undefined): Promise<{ text: string; isError: boolean }> {
    if (!chatId) return { text: TOOLBOX.copy.noCaller, isError: true };
    const session = this.d.sessions.get(chatId);
    if (!session) return { text: TOOLBOX.copy.noCaller, isError: true };
    const cat = this.load();
    const off = cat.chatOff[chatId] ?? [];
    const exposed = exposeTools(cat.items, session.kind, off);
    const hit = matchExposed(exposed, tool);
    if (!hit) return { text: this.hiddenReason(cat, session.kind, off, tool), isError: true };
    if (tool === TOOLBOX.skillsList) {
      const lines = cat.items.filter((i) => i.kind === 'skill' && agentOn(i, session.kind) && !off.includes(i.id)).map((i) => `${i.name}: ${i.about}`);
      return { text: lines.join('\n'), isError: false };
    }
    if (tool === TOOLBOX.skillLoad) {
      const name = typeof args.name === 'string' ? args.name : '';
      const skill = cat.items.find((i) => i.kind === 'skill' && agentOn(i, session.kind) && !off.includes(i.id) && (i.name === name || commandSlug(i.name) === name));
      if (!skill) return { text: TOOLBOX.copy.notFound, isError: true };
      return { text: skill.body ?? '', isError: false };
    }
    const server = cat.items.find((i) => i.id === hit.serverId);
    if (!server || !server.command) return { text: TOOLBOX.copy.remoteNotStarted, isError: true };
    try {
      const spec = this.spec(server);
      const result = await this.pool.call(spec, hit.upstream ?? hit.title, args);
      server.health = { state: 'connected', tools: server.toolsCache.length, error: null, at: this.d.now() };
      this.save(cat);
      return result;
    } catch (err) {
      const message = redact(err instanceof Error ? err.message : String(err), this.plainSecrets(server));
      server.health = { state: 'failed', tools: 0, error: message, at: this.d.now() };
      this.save(cat);
      return { text: message, isError: true };
    }
  }

  private hiddenReason(cat: ToolboxCatalogue, kind: string, off: readonly string[], tool: string): string {
    const exposed = exposeTools(cat.items, kind, []);
    if (matchExposed(exposed, tool)) return TOOLBOX.copy.offForChat;
    return TOOLBOX.copy.offForAgent;
  }

  private async warm(kind: string, chatId: string): Promise<void> {
    const cat = this.load();
    const off = new Set(cat.chatOff[chatId] ?? []);
    const need = cat.items.filter((i) => i.kind === 'server' && i.transport === 'stdio' && i.command && agentOn(i, kind) && !off.has(i.id) && i.toolsCache.length === 0 && i.health.state !== 'failed').slice(0, 3);
    if (need.length === 0) return;
    await Promise.all(need.map((item) => this.probeItem(item)));
    this.save(cat);
  }

  private async probeItem(item: ToolboxItem): Promise<void> {
    if (!item.enabled) { item.health = { state: 'off', tools: 0, error: null, at: this.d.now() }; return; }
    if (item.transport === 'remote' || (item.url && !item.command)) {
      item.health = { state: 'remote', tools: 0, error: null, at: this.d.now() };
      return;
    }
    if (!item.command) { item.health = { state: 'unchecked', tools: 0, error: null, at: this.d.now() }; return; }
    try {
      const tools = await this.pool.list(this.spec(item));
      item.toolsCache = tools;
      item.health = { state: 'connected', tools: tools.length, error: null, at: this.d.now() };
    } catch (err) {
      item.toolsCache = [];
      item.health = { state: 'failed', tools: 0, error: redact(err instanceof Error ? err.message : String(err), this.plainSecrets(item)), at: this.d.now() };
    }
  }

  private spec(item: ToolboxItem): SpawnSpec {
    const env: Record<string, string> = {};
    const secrets: string[] = [];
    for (const [name, ref] of Object.entries(item.env)) {
      const value = this.d.secrets.read(ref);
      env[name] = value;
      secrets.push(value);
    }
    return { id: item.id, command: item.command!, args: item.args, env, secrets };
  }

  private plainSecrets(item: ToolboxItem): string[] {
    const out: string[] = [];
    for (const ref of Object.values(item.env)) { try { out.push(this.d.secrets.read(ref)); } catch { /* locked or gone */ } }
    return out;
  }

  private seal(env: Record<string, string> | undefined): { env: Record<string, string>; note: string | null } {
    if (!env || Object.keys(env).length === 0) return { env: {}, note: null };
    const out: Record<string, string> = {};
    try {
      for (const [name, value] of Object.entries(env)) out[name] = this.d.secrets.put(value, name);
      return { env: out, note: null };
    } catch {
      for (const ref of Object.values(out)) { try { this.d.secrets.remove(ref); } catch { /* nothing stored */ } }
      return { env: {}, note: TOOLBOX.copy.keysSkipped };
    }
  }

  private writeSkill(item: ToolboxItem): void {
    const dir = join(this.d.dataDir, TOOLBOX.skillsDir, item.id);
    mkdirSync(dir, { recursive: true, mode: DATA_PERMISSIONS.dirMode });
    const name = item.name.replace(/[\r\n]/g, ' ');
    const about = (item.about || 'A skill').replace(/[\r\n]/g, ' ');
    writeFileSync(join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: ${about}\n---\n\n${item.body ?? ''}\n`, { mode: TOOLBOX.fileMode });
  }

  private native() {
    return { home: this.d.home, dataDir: this.d.dataDir, projects: this.d.projects, quiet: this.d.quiet, secrets: [] as string[] };
  }

  private view(cat: ToolboxCatalogue, chatId?: string): ToolboxStatus {
    const switches = TOOLBOX_AGENTS.filter((a) => a.kind !== null);
    const row = (item: ToolboxItem) => ({
      id: item.id, kind: item.kind, name: item.name, about: item.about,
      sourceLabel: item.source === 'imported' ? TOOLBOX.copy.sourceImported(toolboxAgentName(item.fromAgent ?? '')) : TOOLBOX.copy.sourceAdded,
      scopeLabel: item.scope === 'project' ? TOOLBOX.copy.scopeProject : TOOLBOX.copy.scopeYou,
      enabled: item.enabled, allAgents: item.agents === null,
      agents: switches.map((a) => ({ id: a.id, name: a.name, on: agentOn(item, a.id) })),
      health: healthLine(item), healthState: (!item.enabled ? 'off' : item.health.state) as ToolboxItem['health']['state'],
      tools: item.health.tools, notPortable: item.notPortable, keysNote: item.keysNote,
      chatOff: chatId ? (cat.chatOff[chatId] ?? []).includes(item.id) : false,
    });
    const of = (kind: ToolboxItem['kind']) => cat.items.filter((i) => i.kind === kind).map(row);
    return {
      intro: TOOLBOX.copy.intro, nextChat: TOOLBOX.copy.nextChat,
      servers: of('server'), skills: of('skill'), commands: of('command'), plugins: of('plugin'),
      found: this.pending.map((row) => ({
        key: row.key, kind: row.kind, name: row.name, about: row.about, fromAgent: row.fromAgent,
        agentName: toolboxAgentName(row.fromAgent), scopeLabel: row.scope === 'project' ? TOOLBOX.copy.scopeProject : TOOLBOX.copy.scopeYou,
        enabledThere: row.enabledThere,
      })),
      problems: this.problems,
      agents: TOOLBOX_AGENTS.map((a) => ({ id: a.id, name: a.name, how: a.mcp.how, note: a.mcp.note })),
    };
  }

  private file(): string { return join(this.d.dataDir, TOOLBOX.file); }

  private load(): ToolboxCatalogue {
    try {
      const raw = JSON.parse(readFileSync(this.file(), 'utf8')) as Partial<ToolboxCatalogue>;
      if (!raw || raw.version !== 1 || !Array.isArray(raw.items)) return emptyCatalogue();
      return { version: 1, items: raw.items.filter((i) => !!i && typeof i.id === 'string'), chatOff: raw.chatOff && typeof raw.chatOff === 'object' ? raw.chatOff : {} };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') this.d.log('toolbox catalogue could not be read', err);
      return emptyCatalogue();
    }
  }

  private save(cat: ToolboxCatalogue): void {
    const file = this.file();
    mkdirSync(dirname(file), { recursive: true, mode: DATA_PERMISSIONS.dirMode });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(cat), { mode: TOOLBOX.fileMode });
    renameSync(tmp, file);
  }
}

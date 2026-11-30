import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { accessSync, constants, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DATA_PERMISSIONS } from '@idx/protocol/config';
import { ORCH_MCP } from '@idx/protocol/config-control';
import { TOOLBOX, TOOLBOX_AGENTS, agentGetsGateway, toolboxAgentName } from '@idx/protocol/config-toolbox';
import {
  TOOLBOX_COMPAT, TOOLBOX_PROBE_BINS, capabilityForKind, registryWarning, serverPowers, toolboxCompatRows, unpinnedWarning, worksWith,
} from '@idx/protocol/config-toolbox-compat';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import type { SlashCommand, ToolboxBridgeTool, ToolboxPreview, ToolboxStatus } from '@idx/protocol/schemas';
import {
  agentOn, applyTrust, inChatProject, commandInserts, commandSlug, emptyCatalogue, exposeTools, healthLine, maskSecrets, matchExposed, mergeIncoming,
  pushActivity, redact, refusalFor, secretEnvName, setAllAgents, shownCommandLine, storeArgv, toggleAgent, trustFingerprint, legacyTrustFingerprint,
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
  /** Prints one secret. Tests pass a fake. The value is never logged. */
  runStore?: ((command: string, args: string[]) => Promise<{ code: number; stdout: string }>) | undefined;
  memory?: { save(input: { text: string; scope: 'you' | 'project'; projectId?: string; title?: string; agent?: string; origin: 'import'; kind: 'note' }): void } | undefined;
  which?: ((bin: string) => boolean) | undefined;
  secretWaitMs?: number | undefined;
  /** IDX-1477: the chat's own folder (`SessionService.cwdFor`), where tb_run_with_secret runs. */
  cwdFor?: ((chatId: string) => string | undefined) | undefined;
  /** IDX-1477: runs one shell command with extra environment. Tests pass a fake. The output may hold a value; it is masked before it leaves. */
  runWithEnv?: ((command: string, cwd: string, env: Record<string, string>) => Promise<RunResult>) | undefined;
  /** IDX-1477: tests shorten tb_run_with_secret's time limit. */
  runTimeoutMs?: number | undefined;
  /**
   * IDX-1477: the person's Bypass rules for a shell command (`ApprovalService.bypassVerdict('Bash', …)`). A command they chose to hold
   * always shows the card, even with a stored Always. No rule of its own: with nothing chosen to hold, nothing extra is asked.
   */
  judgeCommand?: ((command: string, cwd: string) => { held: boolean; reason: string }) | undefined;
}

/** `output` is stdout then stderr, unmasked (the caller masks it). `stopped`: why the app ended it, if it did. */
interface RunResult { code: number | string; output: string; stopped: 'timeout' | 'too-much' | 'start-failed' | null }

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
  store?: boolean | undefined;
}

/** One consent card. `check` = tb_secret for one name; `run` = tb_run_with_secret for all its names and the exact command. */
interface SecretAsk { id: string; kind: 'check' | 'run'; agent: string; names: string[]; chatId: string; projectId: string | null; command?: string | undefined; held?: string | undefined }
type Decision = 'chat' | 'always' | 'never' | 'timeout';

/**
 * The app's catalogue of tool servers, skills, commands and plugins. One file in the app's data folder.
 * An agent's own files are read by the scan and written only by Apply, inside a marked block or a link.
 */
export class ToolboxService {
  private pending: ToolboxIncoming[] = [];
  private problems: string[] = [];
  private readonly pool: UpstreamPool;
  private asks: SecretAsk[] = [];
  private readonly waiters = new Map<string, (decision: Decision) => void>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(private readonly d: ToolboxDeps) {
    this.pool = d.pool ?? new UpstreamPool();
    d.quiet.registerUndo(TOOLBOX.kind, (e) => {
      undoToolboxFile(e.file, e.createdFile === true, (e as { marker?: string }).marker, d.dataDir);
    });
  }

  stop(): void {
    this.pool.stop();
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    for (const wait of this.waiters.values()) wait('timeout');
    this.waiters.clear();
  }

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
    const kept: ToolboxIncoming[] = [];
    const done = new Set<string>();
    for (const row of picked) {
      if (row.cloud) {
        this.problems = [...this.problems, row.cloudNote || TOOLBOX_COMPAT.copy.cloudClaude];
        continue;
      }
      if (row.kind === 'memory') {
        this.keepMemory(row);
        done.add(row.key);
        continue;
      }
      kept.push(row);
      done.add(row.key);
    }
    const merged = mergeIncoming(cat.items, kept, (env) => this.seal(env), () => randomUUID());
    cat.items = merged.items;
    this.save(cat);
    this.pending = this.pending.filter((row) => !done.has(row.key));
    return this.view(cat);
  }

  async add(input: AddInput): Promise<ToolboxStatus> {
    const name = input.name.trim();
    if (!name) throw new RpcError(RpcErrorCode.InvalidParams, TOOLBOX.copy.missingName);
    if (input.scope === 'project' && !input.projectId) throw new RpcError(RpcErrorCode.InvalidParams, TOOLBOX.copy.missingProject);
    if (input.kind === 'server' && !input.store && !input.command?.trim() && !input.url?.trim()) throw new RpcError(RpcErrorCode.InvalidParams, TOOLBOX.copy.missingCommand);
    if (input.store && !input.command?.trim()) throw new RpcError(RpcErrorCode.InvalidParams, TOOLBOX.copy.missingCommand);
    if (input.store && input.command && !input.command.includes('{name}')) throw new RpcError(RpcErrorCode.InvalidParams, TOOLBOX_COMPAT.copy.storeNeedsName);
    if (input.store && input.command && maskSecrets(input.command) !== input.command) throw new RpcError(RpcErrorCode.InvalidParams, TOOLBOX_COMPAT.copy.secretEmpty);
    if (input.kind === 'skill' && !input.body?.trim()) throw new RpcError(RpcErrorCode.InvalidParams, TOOLBOX.copy.missingBody);
    if (input.kind === 'command' && !input.text?.trim()) throw new RpcError(RpcErrorCode.InvalidParams, TOOLBOX.copy.missingText);
    const sealed = this.seal(input.env);
    const server = input.kind === 'server';
    const item: ToolboxItem = {
      id: randomUUID(), kind: input.kind, name, about: (input.about ?? '').trim() || (input.store ? TOOLBOX_COMPAT.copy.storeCommand : ''), source: 'added', fromAgent: null,
      scope: input.scope, projectId: input.scope === 'project' ? input.projectId ?? null : null,
      agents: server ? Object.fromEntries(TOOLBOX_AGENTS.map((a) => [a.id, false])) : null,
      future: true, enabled: !server,
      ...(server ? { trusted: false, fingerprint: null, resume: null, ...(input.store ? { secretStore: true } : {}) } : {}),
      transport: server ? (input.store ? null : input.command?.trim() ? 'stdio' : 'remote') : null,
      command: input.command?.trim() || null, args: input.args ?? [], env: sealed.env, url: input.store ? null : input.url?.trim() || null,
      body: input.body ?? null, text: input.text ?? null, notPortable: [], keysNote: sealed.note,
      health: server ? { state: 'off', tools: 0, error: null, at: null } : input.url && !input.command ? { state: 'remote', tools: 0, error: null, at: null } : { state: 'unchecked', tools: 0, error: null, at: null },
      toolsCache: [],
    };
    if (item.kind === 'skill') this.writeSkill(item);
    const cat = this.load();
    cat.items.push(item);
    this.save(cat);
    return this.view(cat);
  }

  async set(p: { id: string; enabled?: boolean | undefined; agent?: string | undefined; on?: boolean | undefined; all?: boolean | undefined; chatId?: string | undefined; chatOff?: boolean | undefined; secretValues?: boolean | undefined }): Promise<ToolboxStatus> {
    const cat = this.load();
    const at = cat.items.findIndex((i) => i.id === p.id);
    if (at < 0) throw new RpcError(RpcErrorCode.NotFound, TOOLBOX.copy.notFound);
    let item = cat.items[at]!;
    if (item.kind === 'server' && item.trusted !== true && (p.enabled === true || p.on === true || p.all === true)) {
      throw new RpcError(RpcErrorCode.InvalidParams, TOOLBOX_COMPAT.copy.confirmFirst);
    }
    if (p.all === true) item = setAllAgents(item);
    else if (p.agent && p.on !== undefined) item = toggleAgent(item, p.agent, p.on);
    if (p.enabled !== undefined && p.all !== true && !p.agent) item = { ...item, enabled: p.enabled };
    if (!item.enabled) item = { ...item, health: { state: 'off', tools: 0, error: null, at: this.d.now() } };
    if (p.secretValues !== undefined && item.secretStore) {
      const { valuesToChat: _old, ...rest } = item;
      item = p.secretValues ? { ...rest, valuesToChat: true } : rest;
    }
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
    if (item.trusted !== true) throw new RpcError(RpcErrorCode.InvalidParams, TOOLBOX_COMPAT.copy.confirmFirst);
    await this.probeItem(item);
    this.save(cat);
    return this.view(cat);
  }

  async trust(id: string): Promise<ToolboxStatus> {
    const cat = this.load();
    const at = cat.items.findIndex((i) => i.id === id);
    const item = at >= 0 ? cat.items[at] : undefined;
    if (!item || item.kind !== 'server') throw new RpcError(RpcErrorCode.NotFound, TOOLBOX.copy.notFound);
    cat.items[at] = applyTrust(item, trustFingerprint(item.command, item.args, this.stamp(item), item.env));
    if (!cat.items[at]!.secretStore) await this.probeItem(cat.items[at]!);
    else cat.items[at]!.health = { state: 'connected', tools: 0, error: null, at: this.d.now() };
    this.save(cat);
    return this.view(cat);
  }

  /**
   * "I trust everything I already had": the servers brought in from the person's own agent settings. IDX-1335 (security review finding 6): never
   * one defined inside a project folder (a cloned repo's `.mcp.json` and the like); each of those needs its own Trust, after its command is shown.
   */
  async trustImported(): Promise<ToolboxStatus> {
    const cat = this.load();
    for (let i = 0; i < cat.items.length; i++) {
      const item = cat.items[i]!;
      if (!trustAllCovers(item)) continue;
      cat.items[i] = applyTrust(item, trustFingerprint(item.command, item.args, this.stamp(item), item.env));
      if (!cat.items[i]!.secretStore) await this.probeItem(cat.items[i]!);
    }
    this.save(cat);
    return this.view(cat);
  }

  secretDecide(id: string, decision: 'chat' | 'always' | 'never'): ToolboxStatus {
    const ask = this.asks.find((row) => row.id === id);
    if (!ask) throw new RpcError(RpcErrorCode.NotFound, TOOLBOX.copy.notFound);
    const cat = this.load();
    cat.grants = { ...(cat.grants ?? {}) };
    for (const name of ask.names) {
      const keys = grantKeys(ask.kind, ask.agent, ask.chatId, ask.projectId, name);
      cat.grants[decision === 'chat' ? keys.chat : keys.always] = decision;
    }
    this.save(cat);
    this.asks = this.asks.filter((row) => row.id !== id);
    const timer = this.timers.get(id);
    if (timer) clearTimeout(timer);
    this.timers.delete(id);
    this.waiters.get(id)?.(decision);
    this.waiters.delete(id);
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
    const projectId = chatId ? this.d.sessions.get(chatId)?.projectId ?? null : null;
    return cat.items.some((item) => {
      if (!agentOn(item, kind) || off.has(item.id) || !inChatProject(item, projectId)) return false;
      if (item.kind === 'skill') return true;
      return item.kind === 'server' && item.transport === 'stdio' && !!item.command;
    });
  }

  /** True only for a gateway agent that is not already handed the server another way. */
  handsServer(kind: string, chatId?: string): boolean {
    if (!agentGetsGateway(kind) || (ORCH_MCP.serverAgents as readonly string[]).includes(kind)) return false;
    return this.hasGatewayWork(kind, chatId);
  }

  readNames(chatId: string, kind: string): string[] {
    const cat = this.load();
    return exposeTools(cat.items, kind, cat.chatOff[chatId] ?? [], this.d.sessions.get(chatId)?.projectId ?? null).filter((t) => t.readOnly).map((t) => t.name);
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
    await this.warm(session.kind, chatId, session.projectId);
    const cat = this.load();
    const tools = exposeTools(cat.items, session.kind, cat.chatOff[chatId] ?? [], session.projectId);
    return { control, tools: tools.map(({ name, title, description, readOnly, args }) => ({ name, title, description, readOnly, args })) };
  }

  async handle(tool: string, args: Record<string, unknown>, chatId: string | undefined): Promise<{ text: string; isError: boolean }> {
    if (!chatId) return { text: TOOLBOX.copy.noCaller, isError: true };
    const session = this.d.sessions.get(chatId);
    if (!session) return { text: TOOLBOX.copy.noCaller, isError: true };
    const cat = this.load();
    const off = cat.chatOff[chatId] ?? [];
    if (tool === TOOLBOX_COMPAT.secretTool) return this.readSecret(cat, session.kind, chatId, args, off, session.projectId);
    if (tool === TOOLBOX_COMPAT.runSecretTool) return this.runWithSecret(cat, session.kind, chatId, args, off, session.projectId);
    const exposed = exposeTools(cat.items, session.kind, off, session.projectId);
    const hit = matchExposed(exposed, tool);
    if (!hit) return { text: this.hiddenReason(cat, session.kind, off, tool, session.projectId), isError: true };
    if (tool === TOOLBOX.skillsList) {
      const lines = cat.items.filter((i) => i.kind === 'skill' && agentOn(i, session.kind) && !off.includes(i.id) && inChatProject(i, session.projectId)).map((i) => `${i.name}: ${i.about}`);
      return { text: lines.join('\n'), isError: false };
    }
    if (tool === TOOLBOX.skillLoad) {
      const name = typeof args.name === 'string' ? args.name : '';
      const skill = cat.items.find((i) => i.kind === 'skill' && agentOn(i, session.kind) && !off.includes(i.id) && inChatProject(i, session.projectId) && (i.name === name || commandSlug(i.name) === name));
      if (!skill) return { text: TOOLBOX.copy.notFound, isError: true };
      return { text: skill.body ?? '', isError: false };
    }
    const server = cat.items.find((i) => i.id === hit.serverId);
    if (!server || !server.command) return { text: TOOLBOX.copy.remoteNotStarted, isError: true };
    try {
      const spec = this.spec(server);
      const result = await this.pool.call(spec, hit.upstream ?? hit.title, args);
      server.health = { state: 'connected', tools: server.toolsCache.length, error: null, at: this.d.now() };
      this.note(cat, session.kind, tool, server.name);
      return result;
    } catch (err) {
      const message = redact(err instanceof Error ? err.message : String(err), this.plainSecrets(server));
      server.health = { state: 'failed', tools: 0, error: message, at: this.d.now() };
      this.note(cat, session.kind, tool, server.name);
      return { text: message, isError: true };
    }
  }

  private hiddenReason(cat: ToolboxCatalogue, kind: string, off: readonly string[], tool: string, projectId: string | null): string {
    const named = cat.items.find((item) => item.kind === 'server' && item.trusted === false && inChatProject(item, projectId) && tool.includes(item.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 12)));
    if (named) return TOOLBOX_COMPAT.copy.confirmFirst;
    if (!agentGetsGateway(kind) && tool.startsWith(TOOLBOX.prefix) && tool !== TOOLBOX.skillsList && tool !== TOOLBOX.skillLoad && tool !== TOOLBOX_COMPAT.secretTool && tool !== TOOLBOX_COMPAT.runSecretTool) {
      return TOOLBOX_COMPAT.cell('toolServers', kind).why;
    }
    const exposed = exposeTools(cat.items, kind, [], projectId);
    if (matchExposed(exposed, tool)) return TOOLBOX.copy.offForChat;
    const why = refusalFor(kind, tool === TOOLBOX.skillLoad || tool === TOOLBOX.skillsList ? 'skill' : 'server');
    if (why) return why;
    return TOOLBOX.copy.offForAgent;
  }

  /** The confirmed secret store this chat may use, or the refusal text. */
  private storeFor(cat: ToolboxCatalogue, agent: string, off: readonly string[], projectId: string | null): { store: ToolboxItem } | { refusal: string } {
    const blocked = refusalFor(agent, 'store');
    if (blocked) return { refusal: blocked };
    const store = cat.items.find((item) => item.secretStore && item.trusted === true && agentOn(item, agent) && item.command && !off.includes(item.id) && inChatProject(item, projectId));
    if (store) return { store };
    const waiting = cat.items.find((item) => item.secretStore && item.trusted !== true && inChatProject(item, projectId));
    return { refusal: waiting ? TOOLBOX_COMPAT.copy.confirmFirst : TOOLBOX_COMPAT.copy.noStore };
  }

  /**
   * IDX-1477: the person's Allow. One card for every name of the call. A stored Never for any name refuses; stored grants for every name
   * skip the card unless `mustAsk` (the person's own Bypass hold matched the command). A check grant never covers a run.
   */
  private async consent(cat: ToolboxCatalogue, ask: Omit<SecretAsk, 'id'>, mustAsk: boolean): Promise<boolean> {
    const grants = cat.grants ?? {};
    const keys = ask.names.map((name) => grantKeys(ask.kind, ask.agent, ask.chatId, ask.projectId, name));
    if (keys.some((k) => grants[k.always] === 'never')) return false;
    if (!mustAsk && keys.every((k) => grants[k.always] === 'always' || grants[k.chat] === 'chat')) return true;
    const decision = await this.askSecret(ask);
    return decision === 'chat' || decision === 'always';
  }

  /** One value from the store, or null. The value stays in the host; callers must not log it or return it as text. */
  private async fetchValue(store: ToolboxItem, name: string): Promise<string | null> {
    const argv = storeArgv(store.command!, name);
    if (!argv) return null;
    const [command, ...rest] = argv;
    try {
      const run = this.d.runStore ?? runStoreCommand;
      const result = await run(command!, rest);
      if (result.code !== 0 || result.stdout.trim() === '') return null;
      return result.stdout.replace(/\r?\n$/, '');
    } catch {
      return null;
    }
  }

  /**
   * IDX-1477: tb_secret answers with the name and its status. The value comes back as text only when the person turned on
   * "Let agents read secret values" for that store (`valuesToChat`, off by default).
   */
  private async readSecret(cat: ToolboxCatalogue, agent: string, chatId: string, args: Record<string, unknown>, off: readonly string[], projectId: string | null): Promise<{ text: string; isError: boolean }> {
    const found = this.storeFor(cat, agent, off, projectId);
    if ('refusal' in found) return { text: found.refusal, isError: true };
    const name = typeof args.name === 'string' ? args.name : '';
    if (!storeArgv('x {name}', name)) return { text: TOOLBOX_COMPAT.copy.secretName, isError: true };
    if (!(await this.consent(cat, { kind: 'check', agent, chatId, projectId, names: [name] }, false))) return { text: TOOLBOX_COMPAT.copy.secretRefused, isError: true };
    const value = await this.fetchValue(found.store, name);
    if (value === null) return { text: TOOLBOX_COMPAT.copy.secretEmpty, isError: true };
    this.note(this.load(), agent, TOOLBOX_COMPAT.secretTool, found.store.name);
    if (found.store.valuesToChat === true) return { text: value, isError: false };
    return { text: TOOLBOX_COMPAT.copy.secretReady(name, secretEnvName(name)), isError: false };
  }

  /**
   * IDX-1477: tb_run_with_secret. One card names every secret and the exact command; the values are read in the host, put in the
   * command's environment and masked out of its output. Runs in the chat's own folder (`cwdFor`) through `/bin/sh -c`, in its own
   * process group, which is ended when the command ends or is stopped.
   */
  private async runWithSecret(cat: ToolboxCatalogue, agent: string, chatId: string, args: Record<string, unknown>, off: readonly string[], projectId: string | null): Promise<{ text: string; isError: boolean }> {
    const found = this.storeFor(cat, agent, off, projectId);
    if ('refusal' in found) return { text: found.refusal, isError: true };
    const limits = TOOLBOX_COMPAT.runSecret;
    const copy = TOOLBOX_COMPAT.copy;
    const command = typeof args.command === 'string' ? args.command.trim() : '';
    if (!command || command.length > limits.commandMax) return { text: copy.runNeedsCommand, isError: true };
    const names = Array.isArray(args.names) ? [...new Set(args.names)] : [];
    if (names.length === 0 || names.length > limits.maxNames || !names.every((n): n is string => typeof n === 'string')) return { text: copy.runNeedsNames(limits.maxNames), isError: true };
    if (!names.every((n) => storeArgv('x {name}', n))) return { text: copy.secretName, isError: true };
    const envNames = names.map(secretEnvName);
    if (new Set(envNames).size !== envNames.length) return { text: copy.secretName, isError: true };
    const reserved = names.find((_, i) => reservedEnvName(envNames[i]!));
    if (reserved !== undefined) return { text: copy.runReserved(reserved), isError: true };
    const cwd = this.d.cwdFor?.(chatId);
    if (!cwd) return { text: copy.runNoFolder, isError: true };
    let judged: { held: boolean; reason: string } = { held: false, reason: '' };
    try { judged = this.d.judgeCommand?.(command, cwd) ?? judged; } catch { judged = { held: true, reason: '' }; }
    const ask = { kind: 'run' as const, agent, chatId, projectId, names, command, ...(judged.held ? { held: judged.reason } : {}) };
    if (!(await this.consent(cat, ask, judged.held))) return { text: copy.secretRefused, isError: true };
    const env: Record<string, string> = {};
    const values: string[] = [];
    for (let i = 0; i < names.length; i++) {
      const value = await this.fetchValue(found.store, names[i]!);
      if (value === null) return { text: copy.secretEmpty, isError: true };
      env[envNames[i]!] = value;
      values.push(value);
    }
    const timeoutMs = this.d.runTimeoutMs ?? limits.timeoutMs;
    const run = this.d.runWithEnv ?? ((c: string, d: string, e: Record<string, string>) => runShellWithEnv(c, d, e, timeoutMs));
    const result = await run(command, cwd, env);
    this.note(this.load(), agent, TOOLBOX_COMPAT.runSecretTool, found.store.name);
    // Mask first, then cut: a cut never leaves part of a value behind. A tail that may be the start of a value (the run was stopped
    // mid-print) is dropped as well.
    const shown = maskValues(result.output, values);
    let body = result.stopped === 'too-much' ? dropValuePrefixTail(shown.text, values) : shown.text;
    const cut = body.length > limits.outputChars;
    if (cut) body = body.slice(0, limits.outputChars);
    const short = names.filter((_, i) => values[i]!.length < limits.minMaskChars).map((n) => copy.runShort(n));
    const tail = result.stopped === 'timeout' ? copy.runTimedOut(Math.round(timeoutMs / 1000))
      : result.stopped === 'too-much' ? copy.runTooMuch(limits.maxBuffer)
        : result.stopped === 'start-failed' ? copy.runStartFailed
          : copy.runExit(result.code);
    const text = [body.trim() === '' ? '' : body, shown.masked ? copy.runMasked : '', cut ? copy.runCut(limits.outputChars) : '', ...short, tail].filter((t) => t !== '').join('\n');
    return { text, isError: result.stopped !== null || result.code !== 0 };
  }

  /**
   * One card. It ends on the person's answer or after `secretWaitMs`, which is shorter than the CLI bridge's own call limit
   * (`hostCallTimeoutMs`), so an Allow given after the agent gave up finds no card and runs nothing.
   */
  private askSecret(ask: Omit<SecretAsk, 'id'>): Promise<Decision> {
    const id = randomUUID();
    return new Promise((resolve) => {
      this.asks.push({ ...ask, id });
      this.waiters.set(id, resolve);
      const timer = setTimeout(() => {
        this.asks = this.asks.filter((row) => row.id !== id);
        this.waiters.delete(id);
        this.timers.delete(id);
        resolve('timeout');
      }, this.d.secretWaitMs ?? TOOLBOX_COMPAT.secretWaitMs);
      timer.unref?.();
      this.timers.set(id, timer);
    });
  }

  private keepMemory(row: ToolboxIncoming): void {
    const text = maskSecrets(row.body ?? '').trim().slice(0, 2000);
    if (!text || !this.d.memory) {
      this.problems = [...this.problems, TOOLBOX.copy.foundProblem(row.name)];
      return;
    }
    try {
      this.d.memory.save({
        text, scope: row.scope === 'project' ? 'project' : 'you',
        ...(row.projectId ? { projectId: row.projectId } : {}),
        title: row.name, agent: row.fromAgent, origin: 'import', kind: 'note',
      });
    } catch {
      this.problems = [...this.problems, TOOLBOX.copy.foundProblem(row.name)];
    }
  }

  private note(cat: ToolboxCatalogue, agent: string, tool: string, item: string): void {
    cat.activity = pushActivity(cat.activity, { at: this.d.now(), agent: toolboxAgentName(agent), tool, item });
    this.save(cat);
  }

  private stamp(item: ToolboxItem): string | null {
    if (!item.command || !item.command.startsWith('/')) return null;
    try {
      const st = statSync(item.command);
      return `${st.size}:${Math.trunc(st.mtimeMs)}`;
    } catch {
      return 'missing';
    }
  }

  private async warm(kind: string, chatId: string, projectId: string | null): Promise<void> {
    const cat = this.load();
    const off = new Set(cat.chatOff[chatId] ?? []);
    const need = cat.items.filter((i) => i.kind === 'server' && i.transport === 'stdio' && i.command && agentOn(i, kind) && !off.has(i.id) && inChatProject(i, projectId) && i.toolsCache.length === 0 && i.health.state !== 'failed').slice(0, 3);
    if (need.length === 0) return;
    await Promise.all(need.map((item) => this.probeItem(item)));
    this.save(cat);
  }

  private async probeItem(item: ToolboxItem): Promise<void> {
    if (item.trusted === false || !item.enabled) { item.health = { state: 'off', tools: 0, error: null, at: this.d.now() }; return; }
    if (item.secretStore) { item.health = { state: 'connected', tools: 0, error: null, at: this.d.now() }; return; }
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
      ...(item.kind === 'server' ? {
        trusted: item.trusted === true,
        // IDX-1335 (finding 6): exactly what would run, and the file it came from.
        commandLine: shownCommandLine(item.command, item.args),
        ...(item.url && !item.command ? { address: maskSecrets(item.url) } : {}),
        sourceFile: item.sourceFile ? this.shortPath(item.sourceFile) : null,
        powers: serverPowers(item),
        worksWith: worksWith(item.secretStore ? 'secrets' : 'toolServers'),
        registryWarning: registryWarning(item.command),
        unpinned: unpinnedWarning(item.command, item.args),
        confirm: item.trusted === true ? null : TOOLBOX_COMPAT.copy.confirmFirst,
        ...(item.secretStore ? { secretStore: true, secretValues: item.valuesToChat === true } : {}),
      } : { worksWith: worksWith(capabilityForKind(item.kind)) }),
    });
    const of = (kind: ToolboxItem['kind']) => cat.items.filter((i) => i.kind === kind).map(row);
    return {
      intro: TOOLBOX.copy.intro, nextChat: TOOLBOX.copy.nextChat,
      servers: of('server'), skills: of('skill'), commands: of('command'), plugins: of('plugin'),
      found: this.pending.map((row) => ({
        key: row.key, kind: row.kind, name: row.name, about: row.about, fromAgent: row.fromAgent,
        agentName: toolboxAgentName(row.fromAgent), scopeLabel: row.scope === 'project' ? TOOLBOX.copy.scopeProject : TOOLBOX.copy.scopeYou,
        enabledThere: row.enabledThere,
        ...(row.kind === 'server' ? { commandLine: shownCommandLine(row.command ?? null, row.args ?? []), sourceFile: row.sourceFile ? this.shortPath(row.sourceFile) : null } : {}),
        ...(row.cloud ? { cloud: true, cloudNote: row.cloudNote ?? null } : {}),
      })),
      problems: this.problems,
      agents: TOOLBOX_AGENTS.map((a) => ({ id: a.id, name: a.name, how: a.mcp.how, note: a.mcp.note })),
      installed: this.installed(),
      compat: toolboxCompatRows().map((row) => ({
        ...row,
        cells: row.cells.map((cell) => ({ ...cell, here: this.installed().includes(cell.agent) })),
      })),
      activity: cat.activity ?? [],
      asks: this.asks.map((ask) => ({
        id: ask.id, agent: ask.agent, agentName: toolboxAgentName(ask.agent), secret: ask.names.join(', '), chatId: ask.chatId,
        kind: ask.kind, names: ask.names, ...(ask.command !== undefined ? { command: ask.command } : {}), ...(ask.held !== undefined ? { held: ask.held } : {}),
      })),
      canTrustImported: cat.items.some(trustAllCovers),
    };
  }

  private file(): string { return join(this.d.dataDir, TOOLBOX.file); }

  private load(): ToolboxCatalogue {
    try {
      const raw = JSON.parse(readFileSync(this.file(), 'utf8')) as Partial<ToolboxCatalogue>;
      if (!raw || raw.version !== 1 || !Array.isArray(raw.items)) return emptyCatalogue();
      const cat: ToolboxCatalogue = {
        version: 1,
        items: raw.items.filter((i) => !!i && typeof i.id === 'string'),
        chatOff: raw.chatOff && typeof raw.chatOff === 'object' ? raw.chatOff : {},
        activity: Array.isArray(raw.activity) ? raw.activity.slice(-TOOLBOX_COMPAT.activityCap) : [],
        grants: raw.grants && typeof raw.grants === 'object' ? raw.grants : {},
      };
      return this.settle(cat);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') this.d.log('toolbox catalogue could not be read', err);
      return emptyCatalogue();
    }
  }

  /** `~/…` for a file under home, so the prompt is short but exact. */
  private shortPath(file: string): string {
    const home = this.d.home;
    return home && file.startsWith(home + '/') ? `~${file.slice(home.length)}` : file;
  }

  /**
   * A server with no trust, or a command line that changed, stays off. IDX-1335 (security review finding 17): a row marked trusted with no
   * fingerprint was never trusted through this app (trust always stamps one), so it is untrusted: something wrote the file by hand.
   */
  private settle(cat: ToolboxCatalogue): ToolboxCatalogue {
    let changed = false;
    for (const item of cat.items) {
      if (item.kind !== 'server') continue;
      if (item.trusted === true && !item.fingerprint) {
        item.trusted = false;
        item.fingerprint = null;
        changed = true;
      }
      if (item.trusted !== true) {
        if (item.enabled) { item.enabled = false; item.health = { state: 'off', tools: 0, error: null, at: this.d.now() }; changed = true; }
        continue;
      }
      const next = trustFingerprint(item.command, item.args, this.stamp(item), item.env);
      // IDX-1411: a row trusted before the environment was part of the fingerprint keeps its trust once, as long as its command, args, pin and
      // binary are unchanged; it moves to the new form with the environment it has now. From then on any environment change resets trust.
      if (item.fingerprint && item.fingerprint === legacyTrustFingerprint(item.command, item.args, this.stamp(item))) {
        item.fingerprint = next;
        changed = true;
      }
      if (item.fingerprint && item.fingerprint !== next) {
        item.trusted = false;
        item.enabled = false;
        item.fingerprint = null;
        item.health = { state: 'off', tools: 0, error: null, at: this.d.now() };
        changed = true;
      }
    }
    if (changed) this.save(cat);
    return cat;
  }

  private installed(): string[] {
    const which = this.d.which ?? onPath;
    return TOOLBOX_AGENTS.filter((agent) => {
      const bin = TOOLBOX_PROBE_BINS[agent.id];
      if (!bin) return false;
      try { return which(bin); } catch { return false; }
    }).map((agent) => agent.id);
  }

  private save(cat: ToolboxCatalogue): void {
    const file = this.file();
    mkdirSync(dirname(file), { recursive: true, mode: DATA_PERMISSIONS.dirMode });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(cat), { mode: TOOLBOX.fileMode });
    renameSync(tmp, file);
  }
}

/** IDX-1335: what "I trust everything I already had" may trust: an untrusted server brought in from the person's own settings, never a project's. */
function trustAllCovers(item: ToolboxItem): boolean {
  return item.kind === 'server' && item.source === 'imported' && item.trusted !== true && item.scope !== 'project';
}

function onPath(bin: string): boolean {
  for (const dir of (process.env.PATH ?? '').split(':')) {
    if (!dir) continue;
    try { accessSync(join(dir, bin), constants.X_OK); return true; } catch { /* the next directory */ }
  }
  return false;
}

/**
 * IDX-1477: replace every copy of a secret value in `text` with •••: the plain value and its common encodings (base64, base64url, URL
 * encoding). A command can still transform a value some other way; this is a guard against accidents, not against a hostile command.
 */
function maskValues(text: string, values: readonly string[]): { text: string; masked: boolean } {
  let out = text;
  for (const value of values) {
    if (value.length < 4) continue;
    const b64 = Buffer.from(value, 'utf8').toString('base64');
    const forms = new Set([value, encodeURIComponent(value), b64, b64.replace(/=+$/, ''), b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')]);
    for (const form of [...forms].sort((a, b) => b.length - a.length)) if (form.length >= 4) out = out.split(form).join('•••');
  }
  return { text: out, masked: out !== text };
}


/**
 * IDX-1477: grant keys. A check keeps the old keys (agent+name, chat+agent+name); a run has its own, and its Always is per agent and
 * project, so allowing a check never allows a run and a run allowed in one project is asked again in another.
 */
function grantKeys(kind: 'check' | 'run', agent: string, chatId: string, projectId: string | null, name: string): { chat: string; always: string } {
  if (kind === 'check') return { chat: `${chatId}\0${agent}\0${name}`, always: `${agent}\0${name}` };
  return { chat: `run\0${chatId}\0${agent}\0${name}`, always: `run\0${agent}\0${projectId ?? ''}\0${name}` };
}

function reservedEnvName(env: string): boolean {
  const r = TOOLBOX_COMPAT.runSecret;
  return r.reservedEnv.includes(env) || r.reservedPrefixes.some((p) => env.startsWith(p));
}

/** A stopped print may end in the first characters of a value: drop such a tail. */
function dropValuePrefixTail(text: string, values: readonly string[]): string {
  let out = text;
  for (const value of values) {
    for (let k = value.length - 1; k >= 1; k--) {
      if (out.endsWith(value.slice(0, k))) { out = out.slice(0, out.length - k); break; }
    }
  }
  return out;
}

/**
 * IDX-1477: one command for tb_run_with_secret, in its own process group (`detached`). A small fixed environment plus the secrets. The
 * whole group is killed when the command ends, runs too long or prints too much, so no child left behind keeps a value in its
 * environment. The output is masked by the caller.
 */
function runShellWithEnv(command: string, cwd: string, env: Record<string, string>, timeoutMs: number): Promise<RunResult> {
  const limits = TOOLBOX_COMPAT.runSecret;
  return new Promise((resolve) => {
    const base = { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', LANG: process.env.LANG ?? 'en_US.UTF-8', TMPDIR: process.env.TMPDIR ?? '' };
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn('/bin/sh', ['-c', command], { cwd, env: { ...base, ...env }, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch {
      resolve({ code: 1, output: '', stopped: 'start-failed' });
      return;
    }
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let size = 0;
    let stopped: RunResult['stopped'] = null;
    let done = false;
    const killGroup = () => { if (child.pid !== undefined) { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ } } };
    const take = (into: Buffer[]) => (chunk: Buffer) => {
      if (stopped === 'too-much') return;
      const room = limits.maxBuffer - size;
      if (chunk.length > room) { into.push(chunk.subarray(0, Math.max(0, room))); size = limits.maxBuffer; stopped = 'too-much'; killGroup(); return; }
      into.push(chunk);
      size += chunk.length;
    };
    child.stdout?.on('data', take(out));
    child.stderr?.on('data', take(err));
    child.stdout?.on('error', () => undefined);
    child.stderr?.on('error', () => undefined);
    const timer = setTimeout(() => { if (stopped === null) stopped = 'timeout'; killGroup(); }, timeoutMs);
    const finish = (code: number | string) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      killGroup();
      const text = [Buffer.concat(out).toString('utf8'), Buffer.concat(err).toString('utf8')].filter((t) => t.trim() !== '').join('\n');
      resolve({ code, output: text, stopped });
    };
    // The shell ending ends its group at once: a child it left running would hold the pipes open and keep a value in its environment.
    child.on('exit', killGroup);
    child.on('error', () => { if (stopped === null) stopped = 'start-failed'; finish(1); });
    child.on('close', (code, signal) => finish(code ?? signal ?? 1));
  });
}

/** The secret value stays in this result. Callers must not log it. */
function runStoreCommand(command: string, args: string[]): Promise<{ code: number; stdout: string }> {
  return new Promise((resolve) => {
    execFile(command, args, { timeout: 8000, maxBuffer: 16_000, env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '' } }, (err, stdout) => {
      const coded = err as { code?: unknown } | null;
      const code = coded && typeof coded.code === 'number' ? coded.code : err ? 1 : 0;
      resolve({ code, stdout: String(stdout ?? '').slice(0, 4000) });
    });
  });
}

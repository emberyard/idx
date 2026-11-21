import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, relative, sep } from 'node:path';
import { APP_MEMORY, type MemoryAgent } from '@idx/protocol/config-memory';
import {
  agentReceives, channelForAgent, composePreface, instructionPlan, maskMemoryText, normalizeMemory, searchMemory, suggestLines,
  type ComposeItem, type InstructionRead, type MemoryDelivery, type MemoryKind, type MemoryOrigin, type MemoryScope,
} from '@idx/protocol/app-memory';
import type { AppMemoryFileRow, AppMemoryGiven, AppMemoryImportRow, AppMemoryItem, AppMemoryPage, AppMemorySuggestion } from '@idx/protocol/schemas';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import { DATA_PERMISSIONS } from '@idx/protocol/config';
import { claudeProjectKey } from '../projects/keep-stores.js';

/**
 * The notes the app keeps on this Mac and hands to every agent. One JSON file under the app data folder, replaced by a rename.
 * A file that cannot be read is left as it is: nothing is deleted, and a write is refused.
 */

interface SuggestionRow { id: string; text: string; kind: MemoryKind }
interface PendingRow { suggestions: SuggestionRow[]; rejected: string[]; projectId: string | null; agent: string | null; title: string | null }
interface FoundImport { row: AppMemoryImportRow; abs: string; root: string }
interface StoreFile { v: 1; items: AppMemoryItem[]; given: Record<string, AppMemoryGiven>; pending: Record<string, PendingRow> }

const EMPTY: StoreFile = { v: 1, items: [], given: {}, pending: {} };

export interface AppMemoryExtra {
  id: string;
  scope: MemoryScope;
  text: string;
}

export interface AppMemorySave {
  text: string;
  scope: MemoryScope;
  projectId?: string | undefined;
  sessionId?: string | undefined;
  messageId?: string | undefined;
  title?: string | undefined;
  agent?: string | undefined;
  kind?: MemoryKind | undefined;
  origin?: MemoryOrigin | undefined;
}

export interface AppMemoryServiceOpts {
  root: string;
  home: string;
  now: () => number;
  projectPath: (id: string) => string | undefined;
  log?: ((message: string, err?: unknown) => void) | undefined;
  /** Kept notes from an older suggestion list, included in what a chat is handed. */
  extraNotes?: ((projectId: string) => AppMemoryExtra[]) | undefined;
}

const SECRET_NAME = /^(?:\.env(?:\.|$)|id_rsa|.*(?:secret|credential|password|token).*)$/i;

function looksSecret(name: string): boolean {
  return SECRET_NAME.test(name) || name.endsWith('.pem');
}

function realpathSafe(p: string): string {
  return realpathSync(p);
}

export class AppMemoryService {
  private readonly file: string;
  private broken = false;

  constructor(private readonly opts: AppMemoryServiceOpts) {
    this.file = join(opts.root, APP_MEMORY.dir, APP_MEMORY.file);
  }

  /** What one new chat is handed. Throws when the store cannot be read, so the chat can still start. */
  delivery(projectId: string, agent: string): MemoryDelivery {
    const store = this.readOrThrow();
    const channel = channelForAgent(agent);
    const own = store.items
      .filter((i) => i.enabled && agentReceives(i.agents, agent))
      .filter((i) => i.scope === 'you' || i.projectId === projectId)
      .sort((a, b) => b.updatedAt - a.updatedAt || b.id.localeCompare(a.id))
      .map((i): ComposeItem => ({ id: i.id, scope: i.scope, text: i.text }));
    const extra = channel === 'none' ? [] : this.extra(projectId);
    const project = this.opts.projectPath(projectId);
    const files = channel === 'none' ? [] : instructionPlan(agent, this.instructionReads(agent, project));
    const composed = channel === 'none'
      ? { text: '', itemIds: [] as string[], instructions: [] }
      : composePreface([...own, ...extra], files);
    return { channel, agent, text: composed.text, itemIds: composed.itemIds, instructions: composed.instructions };
  }

  record(sessionId: string, agent: string, delivery: MemoryDelivery): void {
    const store = this.readOrThrow();
    store.given[sessionId] = {
      at: this.opts.now(),
      channel: delivery.channel,
      text: delivery.text,
      itemIds: delivery.itemIds,
      instructions: delivery.instructions,
      agent,
    };
    this.write(store);
  }

  given(sessionId: string): AppMemoryGiven | null {
    if (this.broken) return null;
    const store = this.load();
    return store.given[sessionId] ?? null;
  }

  /** A turn ended. Replace this chat's suggestions. Rejected lines stay rejected. Nothing is saved. */
  consider(input: { sessionId: string; projectId: string; agent: string; title: string; userText: string; assistantText: string }): void {
    if (this.broken) return;
    const store = this.load();
    if (this.broken) return;
    const prev = store.pending[input.sessionId] ?? { suggestions: [], rejected: [], projectId: null, agent: null, title: null };
    const taken = new Set(prev.rejected);
    for (const item of store.items) {
      if (item.scope === 'you' || item.projectId === input.projectId) taken.add(normalizeMemory(item.text));
    }
    const lines = suggestLines(input.userText, input.assistantText, taken);
    store.pending[input.sessionId] = {
      suggestions: lines.map((l) => ({ id: randomUUID(), text: l.text, kind: l.kind })),
      rejected: prev.rejected.slice(-200),
      projectId: input.projectId,
      agent: input.agent,
      title: input.title,
    };
    this.write(store);
  }

  pending(sessionId: string): { suggestions: AppMemorySuggestion[] } {
    if (this.broken) return { suggestions: [] };
    const row = this.load().pending[sessionId];
    return { suggestions: row?.suggestions ?? [] };
  }

  decide(sessionId: string, accept: readonly string[], reject: readonly string[], scope: MemoryScope = 'project'): { suggestions: AppMemorySuggestion[] } {
    const store = this.readOrThrow();
    const row = store.pending[sessionId] ?? { suggestions: [], rejected: [], projectId: null, agent: null, title: null };
    const keep = new Set(accept);
    const skip = new Set(reject);
    const left: SuggestionRow[] = [];
    let failure: RpcError | null = null;
    for (const s of row.suggestions) {
      if (keep.has(s.id)) {
        try {
          this.insert(store, {
            text: s.text,
            scope,
            projectId: scope === 'project' ? row.projectId ?? undefined : undefined,
            sessionId,
            title: row.title ?? undefined,
            agent: row.agent ?? undefined,
            kind: s.kind,
            origin: 'suggestion',
          });
        } catch (err) {
          failure = err instanceof RpcError ? err : new RpcError(RpcErrorCode.InternalError, APP_MEMORY.copy.failed);
          left.push(s);
        }
      } else if (skip.has(s.id)) row.rejected.push(normalizeMemory(s.text));
      else left.push(s);
    }
    row.suggestions = left;
    row.rejected = row.rejected.slice(-200);
    store.pending[sessionId] = row;
    this.write(store);
    if (failure) throw failure;
    return { suggestions: left };
  }

  page(scope: MemoryScope, projectId: string | undefined, query: string | undefined): AppMemoryPage {
    if (scope === 'project' && !projectId) return { items: [], instructions: [], imports: [], error: APP_MEMORY.copy.noProject };
    if (this.broken || this.markBroken()) return { items: [], instructions: [], imports: [], error: APP_MEMORY.copy.fileBroken };
    const store = this.load();
    const items = searchMemory(store.items.filter((i) => i.scope === scope && (scope === 'you' || i.projectId === projectId))
      .sort((a, b) => b.updatedAt - a.updatedAt), query ?? '');
    const project = projectId ? this.opts.projectPath(projectId) : undefined;
    return {
      items,
      instructions: this.listInstructions(scope, project),
      imports: this.listImports(scope, project),
      error: null,
    };
  }

  save(input: AppMemorySave): AppMemoryItem {
    const store = this.readOrThrow();
    const item = this.insert(store, input);
    this.write(store);
    return item;
  }

  update(id: string, patch: { text?: string | undefined; agents?: 'all' | MemoryAgent[] | undefined; kind?: MemoryKind | undefined }): AppMemoryItem {
    const store = this.readOrThrow();
    const item = store.items.find((i) => i.id === id);
    if (!item) throw new RpcError(RpcErrorCode.NotFound, APP_MEMORY.copy.failed);
    if (patch.text !== undefined) item.text = this.clean(patch.text);
    if (patch.agents !== undefined) item.agents = patch.agents;
    if (patch.kind !== undefined) item.kind = patch.kind;
    item.updatedAt = this.opts.now();
    this.write(store);
    return item;
  }

  setEnabled(id: string, enabled: boolean): AppMemoryItem {
    const store = this.readOrThrow();
    const item = store.items.find((i) => i.id === id);
    if (!item) throw new RpcError(RpcErrorCode.NotFound, APP_MEMORY.copy.failed);
    item.enabled = enabled;
    item.updatedAt = this.opts.now();
    this.write(store);
    return item;
  }

  remove(id: string): void {
    const store = this.readOrThrow();
    const next = store.items.filter((i) => i.id !== id);
    if (next.length === store.items.length) throw new RpcError(RpcErrorCode.NotFound, APP_MEMORY.copy.failed);
    store.items = next;
    this.write(store);
  }

  /** Copy a file the list just named. The path comes from the list, never from the caller. The file is not written. */
  importCopy(id: string, scope: MemoryScope, projectId: string | undefined): AppMemoryItem {
    if (scope === 'project' && !projectId) throw new RpcError(RpcErrorCode.InvalidParams, APP_MEMORY.copy.noProject);
    const project = projectId ? this.opts.projectPath(projectId) : undefined;
    const found = this.collectImports(scope, project).find((r) => r.row.id === id);
    if (!found) throw new RpcError(RpcErrorCode.NotFound, APP_MEMORY.copy.unreadable);
    const text = this.readAbs(found.abs, found.root);
    if (text === null) throw new RpcError(RpcErrorCode.InvalidParams, APP_MEMORY.copy.unreadable);
    return this.save({
      text,
      scope,
      projectId,
      title: found.row.title,
      agent: found.row.agent,
      origin: 'import',
      kind: 'note',
    });
  }

  private extra(projectId: string): ComposeItem[] {
    try {
      return (this.opts.extraNotes?.(projectId) ?? []).filter((n) => n.text.trim() !== '').map((n) => ({ id: n.id, scope: n.scope, text: n.text }));
    } catch (err) {
      this.opts.log?.('kept notes dropped', err);
      return [];
    }
  }

  private insert(store: StoreFile, input: AppMemorySave): AppMemoryItem {
    if (store.items.length >= APP_MEMORY.itemMax) throw new RpcError(RpcErrorCode.Conflict, APP_MEMORY.copy.full);
    if (input.scope === 'project' && !input.projectId) throw new RpcError(RpcErrorCode.InvalidParams, APP_MEMORY.copy.noProject);
    const text = this.clean(input.text);
    const now = this.opts.now();
    const item: AppMemoryItem = {
      id: randomUUID(),
      text,
      scope: input.scope,
      projectId: input.scope === 'project' ? input.projectId! : null,
      sourceSessionId: input.sessionId ?? null,
      sourceMessageId: input.messageId ?? null,
      sourceTitle: input.title ?? null,
      sourceAgent: input.agent ?? null,
      createdAt: now,
      updatedAt: now,
      enabled: true,
      agents: 'all',
      origin: input.origin ?? 'manual',
      kind: input.kind ?? 'note',
    };
    store.items.push(item);
    return item;
  }

  private clean(raw: string): string {
    const trimmed = raw.trim();
    if (trimmed.length > APP_MEMORY.textMax) throw new RpcError(RpcErrorCode.InvalidParams, APP_MEMORY.copy.tooLong);
    const masked = maskMemoryText(trimmed);
    if (masked.refused || masked.text === '') throw new RpcError(RpcErrorCode.InvalidParams, APP_MEMORY.copy.secretRefused);
    return masked.text;
  }

  private readOrThrow(): StoreFile {
    const store = this.load();
    if (this.broken) throw new RpcError(RpcErrorCode.Conflict, APP_MEMORY.copy.fileBroken);
    return store;
  }

  private markBroken(): boolean {
    this.load();
    return this.broken;
  }

  private load(): StoreFile {
    if (this.broken) return EMPTY;
    if (!existsSync(this.file)) return structuredClone(EMPTY);
    try {
      const parsed: unknown = JSON.parse(readFileSync(this.file, 'utf8'));
      const store = parseStore(parsed);
      if (!store) { this.broken = true; return EMPTY; }
      return store;
    } catch {
      this.broken = true;
      return EMPTY;
    }
  }

  private write(store: StoreFile): void {
    if (this.broken) throw new RpcError(RpcErrorCode.Conflict, APP_MEMORY.copy.fileBroken);
    const dir = join(this.opts.root, APP_MEMORY.dir);
    mkdirSync(dir, { recursive: true, mode: DATA_PERMISSIONS.dirMode });
    const tmp = join(dir, `.store-${process.pid}-${this.opts.now()}.tmp`);
    writeFileSync(tmp, `${JSON.stringify(store)}\n`, { mode: DATA_PERMISSIONS.fileMode });
    renameSync(tmp, this.file);
  }

  private instructionReads(agent: string, project: string | undefined): InstructionRead[] {
    const out: InstructionRead[] = [];
    for (const rel of APP_MEMORY.files.you) out.push(this.readRel('you', this.opts.home, rel));
    const extra: readonly string[] = agent === 'gemini' ? APP_MEMORY.owned.project : [];
    const rels = [...APP_MEMORY.files.project, ...extra];
    if (project) for (const rel of rels) out.push(this.readRel('project', project, rel));
    return out;
  }

  private readRel(scope: MemoryScope, root: string, rel: string): InstructionRead {
    const abs = join(root, rel);
    const blank = { scope, rel, exists: false, tooLarge: false, unreadable: false, text: '' };
    if (!existsSync(abs)) return blank;
    const got = contained(root, abs);
    if (!got) return { ...blank, exists: true, unreadable: true };
    let size = 0;
    try {
      const st = statSync(got);
      if (!st.isFile()) return blank;
      size = st.size;
    } catch {
      return { ...blank, exists: true, unreadable: true };
    }
    if (size > APP_MEMORY.maxFileBytes) return { ...blank, exists: true, tooLarge: true };
    try {
      return { scope, rel, exists: true, tooLarge: false, unreadable: false, text: readFileSync(got, 'utf8').slice(0, APP_MEMORY.instructionChars) };
    } catch {
      return { ...blank, exists: true, unreadable: true };
    }
  }

  private listInstructions(scope: MemoryScope, project: string | undefined): AppMemoryFileRow[] {
    const root = scope === 'you' ? this.opts.home : project;
    if (!root) return [];
    const rels: string[] = scope === 'you'
      ? [...APP_MEMORY.files.you, '.gemini/GEMINI.md']
      : [...APP_MEMORY.files.project, ...APP_MEMORY.owned.project];
    const rows: AppMemoryFileRow[] = [];
    for (const rel of rels) rows.push(this.fileRow(scope, root, rel));
    if (scope === 'project') {
      for (const dir of APP_MEMORY.owned.rules) rows.push(...this.ruleRows(root, dir));
    }
    return rows.filter((r) => r.bytes > 0 || r.reason !== null);
  }

  private fileRow(scope: MemoryScope, root: string, rel: string): AppMemoryFileRow {
    const abs = join(root, rel);
    if (!existsSync(abs)) return { scope, path: rel, bytes: 0, readable: false, reason: null };
    const got = contained(root, abs);
    if (!got) return { scope, path: rel, bytes: 0, readable: false, reason: APP_MEMORY.copy.unreadable };
    try {
      const st = statSync(got);
      if (!st.isFile()) return { scope, path: rel, bytes: 0, readable: false, reason: null };
      if (st.size > APP_MEMORY.maxFileBytes) return { scope, path: rel, bytes: st.size, readable: false, reason: APP_MEMORY.copy.tooLarge };
      return { scope, path: rel, bytes: st.size, readable: true, reason: null };
    } catch {
      return { scope, path: rel, bytes: 0, readable: false, reason: APP_MEMORY.copy.unreadable };
    }
  }

  private ruleRows(root: string, rel: string): AppMemoryFileRow[] {
    const abs = join(root, rel);
    if (!existsSync(abs)) return [];
    const got = contained(root, abs);
    if (!got) return [{ scope: 'project', path: rel, bytes: 0, readable: false, reason: APP_MEMORY.copy.unreadable }];
    try {
      const st = statSync(got);
      if (!st.isDirectory()) return [this.fileRow('project', root, rel)];
      const names = readdirSync(got).filter((n) => n.endsWith('.md') || n.endsWith('.mdc')).slice(0, 40);
      return names.map((n) => this.fileRow('project', root, join(rel, n)));
    } catch {
      return [{ scope: 'project', path: rel, bytes: 0, readable: false, reason: APP_MEMORY.copy.unreadable }];
    }
  }

  private listImports(scope: MemoryScope, project: string | undefined): AppMemoryImportRow[] {
    return this.collectImports(scope, project).map((f) => f.row);
  }

  private collectImports(scope: MemoryScope, project: string | undefined): FoundImport[] {
    const found: FoundImport[] = [];
    const pushFile = (agent: string, fileScope: MemoryScope, root: string, abs: string): void => {
      if (found.length >= APP_MEMORY.importMax) return;
      if (looksSecret(basename(abs))) return;
      const got = contained(root, abs);
      if (!got) return;
      let size = 0;
      try {
        const st = statSync(got);
        if (!st.isFile() || st.size > APP_MEMORY.maxFileBytes) return;
        size = st.size;
      } catch { return; }
      let text = '';
      try { text = readFileSync(got, 'utf8'); } catch { return; }
      const masked = maskMemoryText(text.slice(0, APP_MEMORY.excerptChars));
      const rel = relative(root, got);
      found.push({
        abs: got,
        root,
        row: {
          id: importId(got),
          agent,
          scope: fileScope,
          path: rel.startsWith('..') ? basename(got) : rel,
          title: basename(got),
          bytes: size,
          excerpt: masked.text.replace(/\s+/g, ' ').trim(),
        },
      });
    };
    if (scope === 'you') {
      pushFile('claude', 'you', this.opts.home, join(this.opts.home, '.claude', 'CLAUDE.md'));
      pushFile('gemini', 'you', this.opts.home, join(this.opts.home, '.gemini', 'GEMINI.md'));
    }
    if (scope === 'project' && project) {
      const home = this.opts.home;
      let realProject: string | null = null;
      try { realProject = realpathSafe(project); } catch { realProject = null; }
      if (realProject) {
        const mem = join(home, '.claude', 'projects', claudeProjectKey(realProject), 'memory');
        this.walkMd(mem, home, 0, (abs) => pushFile('claude', 'project', home, abs));
      }
      for (const rel of [...APP_MEMORY.files.project, ...APP_MEMORY.owned.project]) {
        pushFile('project', 'project', project, join(project, rel));
      }
      for (const dir of APP_MEMORY.owned.rules) this.walkMd(join(project, dir), project, 0, (abs) => pushFile('project', 'project', project, abs));
    }
    return found.slice(0, APP_MEMORY.importMax);
  }

  private walkMd(dir: string, root: string, depth: number, onFile: (abs: string) => void): void {
    if (depth > 2) return;
    const got = contained(root, dir);
    if (!got) return;
    let names: string[] = [];
    try {
      if (!statSync(got).isDirectory()) return;
      names = readdirSync(got);
    } catch { return; }
    for (const name of names) {
      if (name.startsWith('.') || looksSecret(name)) continue;
      const abs = join(got, name);
      const child = contained(root, abs);
      if (!child) continue;
      let st;
      try { st = statSync(child); } catch { continue; }
      if (st.isDirectory()) this.walkMd(child, root, depth + 1, onFile);
      else if (st.isFile() && (name.endsWith('.md') || name.endsWith('.mdc'))) onFile(child);
    }
  }

  private readAbs(abs: string, root: string): string | null {
    const got = contained(root, abs);
    if (!got) return null;
    try {
      const st = statSync(got);
      if (!st.isFile() || st.size > APP_MEMORY.maxFileBytes) return null;
      return readFileSync(got, 'utf8').slice(0, APP_MEMORY.textMax);
    } catch {
      return null;
    }
  }
}

function importId(realPath: string): string {
  return createHash('sha256').update(realPath).digest('hex').slice(0, 24);
}

function contained(root: string, target: string): string | null {
  if (!existsSync(target) || !existsSync(root)) return null;
  let base: string;
  let got: string;
  try {
    base = realpathSafe(root);
    got = realpathSafe(target);
  } catch {
    return null;
  }
  if (got === base) return got;
  const prefix = base.endsWith(sep) ? base : base + sep;
  return got.startsWith(prefix) ? got : null;
}

function parseStore(value: unknown): StoreFile | null {
  if (!value || typeof value !== 'object') return null;
  const o = value as Partial<StoreFile>;
  if (o.v !== 1 || !Array.isArray(o.items) || !o.given || typeof o.given !== 'object' || !o.pending || typeof o.pending !== 'object') return null;
  for (const item of o.items) if (!itemOk(item)) return null;
  return { v: 1, items: o.items, given: o.given, pending: o.pending };
}

function itemOk(value: unknown): value is AppMemoryItem {
  if (!value || typeof value !== 'object') return false;
  const i = value as Partial<AppMemoryItem>;
  return typeof i.id === 'string' && typeof i.text === 'string' && (i.scope === 'you' || i.scope === 'project')
    && typeof i.createdAt === 'number' && typeof i.enabled === 'boolean' && (i.kind === 'note' || i.kind === 'decision')
    && (i.agents === 'all' || Array.isArray(i.agents));
}

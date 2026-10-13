import { execFile } from 'node:child_process';
import { loginEnvReady } from '../env/login-shell.js';
import { existsSync, statSync } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { DAY_MS, DEFAULT_SESSION_TITLE, LEGACY_DEFAULT_SESSION_TITLES, QUICK_CHAT_ID_LENGTH, QUICK_CHAT_NAME_PREFIX } from '@idx/protocol/config';
import type { Project, ProjectKind } from '@idx/protocol/schemas';
import type { HostDeps } from '../context.js';
import { conflict, invalid, notFound } from '../errors.js';
import { newId } from '../util/ids.js';
import { isSandboxPath, quickChatFolderName, quickChatName, moveDir, sandboxSlug, titleFromPrompt, uniqueChildPath } from './sandbox.js';

const execFileAsync = promisify(execFile);
/** A quick chat still carrying its generated `chat-<id>` name. */
const QUICK_CHAT_PLACEHOLDER = new RegExp(`^${QUICK_CHAT_NAME_PREFIX}-[a-z0-9]{${QUICK_CHAT_ID_LENGTH}}$`);

interface ProjectRow {
  id: string; name: string; path: string; kind: ProjectKind;
  created_at: number; last_opened_at: number; pinned: number; archived: number; auto_named: number;
}

const toProject = (r: ProjectRow): Project => ({
  id: r.id,
  name: r.name,
  path: r.path,
  kind: r.kind,
  createdAt: r.created_at,
  lastOpenedAt: r.last_opened_at,
  pinned: r.pinned > 0,
  ...(r.pinned > 0 ? { pinRank: r.pinned } : {}),
  archived: r.archived === 1,
});

export class ProjectService {
  constructor(protected readonly deps: HostDeps) {}

  list(opts: { includeArchived?: boolean | undefined } = {}): Project[] {
    const where = opts.includeArchived ? '' : 'WHERE archived = 0';
    const rows = this.deps.db.prepare(`SELECT * FROM projects ${where} ORDER BY (pinned > 0) DESC, pinned ASC, last_opened_at DESC, rowid DESC`).all() as ProjectRow[];
    return rows.map(toProject);
  }

  get(id: string): Project {
    const row = this.deps.db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as ProjectRow | undefined;
    if (!row) throw notFound('project', id);
    return toProject(row);
  }

  findByPath(path: string): Project | undefined {
    const row = this.deps.db.prepare('SELECT * FROM projects WHERE path = ?').get(path) as ProjectRow | undefined;
    return row ? toProject(row) : undefined;
  }

  create(params: { path: string; name?: string | undefined }): Project {
    if (!isAbsolute(params.path)) throw invalid('Project path must be absolute');
    const path = resolve(params.path);
    if (!statSync(path, { throwIfNoEntry: false })?.isDirectory()) throw invalid(`Not a folder: ${path}`);
    const existing = this.findByPath(path);
    if (existing) return this.open(existing.id);
    const kind: ProjectKind = isSandboxPath(path, this.deps.paths.sandboxes) ? 'sandbox' : 'repo';
    return this.insert({ name: params.name?.trim() || basename(path), path, kind });
  }

  open(id: string): Project {
    this.get(id);
    this.deps.db.prepare('UPDATE projects SET last_opened_at = ?, archived = 0 WHERE id = ?').run(this.deps.now(), id);
    return this.changed(id);
  }

  archive(id: string): Project {
    this.get(id);
    this.deps.db.prepare('UPDATE projects SET archived = 1 WHERE id = ?').run(id);
    return this.changed(id);
  }

  /** Settings ▸ Archive ▸ Restore: un-archive without touching lastOpenedAt (that is project.open). */
  unarchive(id: string): Project {
    this.get(id);
    this.deps.db.prepare('UPDATE projects SET archived = 0 WHERE id = ?').run(id);
    return this.changed(id);
  }

  /** IDX-76: `pinned` holds the rank (1 = top of Pinned); pinning appends to the end of the order. */
  setPinned(id: string, pinned: boolean): Project {
    const cur = this.get(id);
    if (cur.pinned === pinned) return cur;
    if (pinned) {
      const max = (this.deps.db.prepare('SELECT MAX(pinned) AS m FROM projects').get() as { m: number | null }).m ?? 0;
      this.deps.db.prepare('UPDATE projects SET pinned = ? WHERE id = ?').run(max + 1, id);
    } else {
      this.deps.db.prepare('UPDATE projects SET pinned = 0 WHERE id = ?').run(id);
    }
    return this.changed(id);
  }

  /** IDX-76: rewrites the Pinned order (top first). Pinned projects left out keep their place after the listed ones. */
  reorderPinned(ids: readonly string[]): Project[] {
    const pinned = (this.deps.db.prepare('SELECT id FROM projects WHERE pinned > 0 ORDER BY pinned ASC, rowid ASC').all() as { id: string }[]).map((r) => r.id);
    const set = new Set(pinned);
    const order = [...ids.filter((id, i) => set.has(id) && ids.indexOf(id) === i), ...pinned.filter((id) => !ids.includes(id))];
    const upd = this.deps.db.prepare('UPDATE projects SET pinned = ? WHERE id = ?');
    order.forEach((id, i) => upd.run(i + 1, id));
    return order.map((id) => this.changed(id));
  }

  /** Display name only; the folder is not moved. A renamed sandbox is never auto-titled again. */
  rename(id: string, name: string): Project {
    this.get(id);
    const trimmed = name.trim();
    if (!trimmed) throw invalid('Project name must not be empty');
    this.deps.db.prepare('UPDATE projects SET name = ?, auto_named = 0 WHERE id = ?').run(trimmed, id);
    return this.changed(id);
  }

  /**
   * First prompt of a sandbox that still has its generated name: the prompt names it (once).
   * Returns the renamed project, or undefined when nothing changed.
   */
  autoTitle(id: string, text: string): Project | undefined {
    const row = this.deps.db.prepare('SELECT kind, auto_named FROM projects WHERE id = ?').get(id) as Pick<ProjectRow, 'kind' | 'auto_named'> | undefined;
    if (!row || row.kind !== 'sandbox' || row.auto_named !== 1) return undefined;
    const title = titleFromPrompt(text);
    if (!title) return undefined;
    this.deps.db.prepare('UPDATE projects SET name = ?, auto_named = 0 WHERE id = ?').run(title, id);
    return this.changed(id);
  }

  /**
   * Archives (never deletes) sandboxes with no activity for `days` days. Activity = the later of the
   * project's last open and its newest session event. `days` 0 = never. Returns the archived projects.
   */
  archiveIdleSandboxes(days: number): Project[] {
    if (days <= 0) return [];
    const cutoff = this.deps.now() - days * DAY_MS;
    const rows = this.deps.db.prepare(`
      SELECT p.id FROM projects p
      WHERE p.kind = 'sandbox' AND p.archived = 0
        AND MAX(p.last_opened_at, COALESCE((SELECT MAX(s.last_event_at) FROM sessions s WHERE s.project_id = p.id), 0)) < ?`)
      .all(cutoff) as Array<{ id: string }>;
    return rows.map((r) => this.archive(r.id));
  }

  /** Undo of a sandbox created moments ago (quick start rollback): drops the row and its folder. */
  async discardSandbox(id: string): Promise<void> {
    const project = this.get(id);
    if (project.kind !== 'sandbox' || !isSandboxPath(project.path, this.deps.paths.sandboxes)) throw conflict('Only sandboxes can be discarded');
    this.deps.db.prepare('DELETE FROM projects WHERE id = ?').run(id);
    await rm(project.path, { recursive: true, force: true });
  }

  /**
   * `autoNamed` marks a generated name that the first prompt may replace (an omitted name is always generated).
   * `firstPrompt` (IDX-61): the chat starts from this prompt, so its folder is named from it now
   * (`<date>-<first words>-<id>`). The folder is never renamed later: Claude Code runs in it from the start.
   */
  async createSandbox(params: { name?: string | undefined; autoNamed?: boolean | undefined; firstPrompt?: string | undefined } = {}): Promise<Project> {
    const given = params.name?.trim();
    // Unnamed: the same unique `chat-<id>` as a quick chat (a clock-based name collided within a minute).
    const displayName = given || quickChatName();
    const autoNamed = !given || params.autoNamed === true;
    const prompt = params.firstPrompt?.trim();
    const dir = uniqueChildPath(
      this.deps.paths.sandboxes,
      prompt ? quickChatFolderName(prompt, new Date(this.deps.now())) : sandboxSlug(displayName),
      (p) => existsSync(p) || this.findByPath(p) !== undefined,
    );
    await mkdir(dir, { recursive: true });
    try {
      await loginEnvReady(); // IDX-96: the user's git, not launchd's PATH
      await execFileAsync('git', ['init', '--quiet'], { cwd: dir });
    } catch (err) {
      this.deps.log(`git init failed in ${dir}`, err);
    }
    return this.insert({ name: displayName, path: dir, kind: 'sandbox', autoNamed });
  }

  async promote(params: { id: string; destDir: string }): Promise<Project> {
    const project = this.get(params.id);
    const root = this.deps.paths.sandboxes;
    if (project.kind !== 'sandbox' || !isSandboxPath(project.path, root)) {
      throw conflict('Only sandbox projects can be promoted');
    }
    if (!isAbsolute(params.destDir)) throw invalid('Destination must be an absolute path');
    const destDir = resolve(params.destDir);
    if (isSandboxPath(destDir, root) || destDir.toLowerCase() === root.toLowerCase()) {
      throw conflict('Destination must be outside the sandboxes folder');
    }
    if (!statSync(destDir, { throwIfNoEntry: false })?.isDirectory()) {
      throw invalid(`Destination folder does not exist: ${destDir}`);
    }
    // The folder takes the project's current name (a titled chat lands as `fix-login-bug`, not `chat-x7k2`).
    const dest = join(destDir, sandboxSlug(project.name));
    if (existsSync(dest)) throw conflict(`Already exists: ${dest}`);
    await moveDir(project.path, dest);
    this.deps.db.prepare("UPDATE projects SET path = ?, kind = 'repo', auto_named = 0 WHERE id = ?").run(dest, project.id);
    return this.changed(project.id);
  }

  /**
   * IDX-66: one quick chat = one conversation. "Save as project…" in place: the quick chat becomes a project, its folder
   * stays exactly where it is (Claude Code resumes by folder, so every conversation in it keeps working) and it may now
   * hold several chats. An untitled one takes its first chat's title. Idempotent: a project is returned unchanged.
   */
  saveAsProject(id: string): Project {
    const project = this.get(id);
    if (project.kind !== 'sandbox') return project;
    const name = QUICK_CHAT_PLACEHOLDER.test(project.name) ? this.firstChatTitle(id) ?? project.name : project.name;
    this.deps.db.prepare("UPDATE projects SET kind = 'repo', auto_named = 0, name = ? WHERE id = ?").run(name, id);
    return this.changed(id);
  }

  /** Conversations (not terminals, not archived) a project holds. */
  chatCount(id: string): number {
    const row = this.deps.db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE project_id = ? AND archived = 0 AND kind != 'shell'").get(id) as { n: number };
    return row.n;
  }

  /**
   * IDX-66 migration (every start, idempotent): a quick chat holding more than one conversation (⌘T / Fork before IDX-66)
   * becomes a project in place. Nothing moves or is deleted; archived quick chats are converted too, so a restore from
   * Settings ▸ Archive never brings back a multi-conversation quick chat. Returns the converted projects.
   */
  convertMultiChatSandboxes(): Project[] {
    const rows = this.deps.db.prepare(`
      SELECT p.id FROM projects p
      WHERE p.kind = 'sandbox'
        AND (SELECT COUNT(*) FROM sessions s WHERE s.project_id = p.id AND s.archived = 0 AND s.kind != 'shell') > 1
      ORDER BY p.created_at`).all() as Array<{ id: string }>;
    return rows.map((r) => this.saveAsProject(r.id));
  }

  private firstChatTitle(id: string): string | undefined {
    const rows = this.deps.db.prepare("SELECT title FROM sessions WHERE project_id = ? AND kind != 'shell' ORDER BY created_at").all(id) as Array<{ title: string }>;
    return rows.map((r) => r.title.trim()).find((t) => t && t !== DEFAULT_SESSION_TITLE && !LEGACY_DEFAULT_SESSION_TITLES.includes(t));
  }

  protected insert(p: { name: string; path: string; kind: ProjectKind; autoNamed?: boolean }): Project {
    const id = newId();
    const now = this.deps.now();
    this.deps.db
      .prepare('INSERT INTO projects (id, name, path, kind, created_at, last_opened_at, pinned, archived, auto_named) VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?)')
      .run(id, p.name, p.path, p.kind, now, now, p.autoNamed ? 1 : 0);
    return this.changed(id);
  }

  protected changed(id: string): Project {
    const project = this.get(id);
    this.deps.broadcast('project.changed', { project });
    return project;
  }
}

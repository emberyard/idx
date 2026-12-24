import { execFile } from 'node:child_process';
import { loginEnvReady } from '../env/login-shell.js';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { promisify } from 'node:util';
import { DAY_MS, SANDBOX_FOLDER_WORD, DEFAULT_SESSION_TITLE, LEGACY_DEFAULT_SESSION_TITLES, QUICK_CHAT_ID_LENGTH, QUICK_CHAT_NAME_PREFIX } from '@idx/protocol/config';
import { nameHintOf } from '@idx/protocol/name-hint';
import type { ArchiveReason, Project, ProjectKind } from '@idx/protocol/schemas';
import type { HostDeps } from '../context.js';
import { conflict, invalid, notFound } from '../errors.js';
import { newId } from '../util/ids.js';
import { isSandboxPath, quickChatFolderName, quickChatName, moveDir, sandboxSlug, uniqueChildPath } from './sandbox.js';
import { shortTitle } from './chat-title.js';

const execFileAsync = promisify(execFile);
/** A quick chat still carrying its generated `chat-<id>` name. */
const QUICK_CHAT_PLACEHOLDER = new RegExp(`^${QUICK_CHAT_NAME_PREFIX}-[a-z0-9]{${QUICK_CHAT_ID_LENGTH}}$`);

interface ProjectRow {
  id: string; name: string; path: string; kind: ProjectKind;
  created_at: number; last_opened_at: number; pinned: number; archived: number; auto_named: number; quick: number;
  archived_at?: number | null; archived_reason?: ArchiveReason | null; deleted_at?: number | null;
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
  ...(r.archived === 1 && r.archived_at ? { archivedAt: r.archived_at } : {}),
  ...(r.archived === 1 && r.archived_reason ? { archivedReason: r.archived_reason } : {}),
  quick: r.kind === 'sandbox' && r.quick === 1,
});

export class ProjectService {
  constructor(protected readonly deps: HostDeps) {}

  /** ticket 1933: where a removed sandbox's folder goes. Nothing is erased: it stays there until the person empties it. */
  trashDir = join(homedir(), '.Trash');

  list(opts: { includeArchived?: boolean | undefined } = {}): Project[] {
    // IDX-655: a deleted project is a tombstone (its chats live on in the Archive); it is in no list.
    const where = opts.includeArchived ? 'WHERE deleted_at IS NULL' : 'WHERE archived = 0 AND deleted_at IS NULL';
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
    // A folder the user added is a project even inside the sandboxes folder (never a quick chat).
    return this.insert({ name: params.name?.trim() || basename(path), path, kind, quick: false });
  }

  open(id: string): Project {
    this.get(id);
    this.revive(id);
    this.deps.db.prepare('UPDATE projects SET last_opened_at = ?, archived = 0, archived_at = NULL, archived_reason = NULL WHERE id = ?').run(this.deps.now(), id);
    return this.changed(id);
  }

  archive(id: string, reason: ArchiveReason = 'you'): Project {
    this.get(id);
    this.deps.db.prepare('UPDATE projects SET archived = 1, archived_at = ?, archived_reason = ? WHERE id = ?').run(this.deps.now(), reason, id);
    return this.changed(id);
  }

  /** Settings ▸ Archive ▸ Restore: un-archive without touching lastOpenedAt (that is project.open). */
  unarchive(id: string): Project {
    this.get(id);
    this.revive(id);
    this.deps.db.prepare('UPDATE projects SET archived = 0, archived_at = NULL, archived_reason = NULL WHERE id = ?').run(id);
    return this.changed(id);
  }

  /** IDX-655: true for a deleted project's tombstone (its chats are still in the Archive). */
  isDeleted(id: string): boolean {
    const row = this.deps.db.prepare('SELECT deleted_at FROM projects WHERE id = ?').get(id) as { deleted_at: number | null } | undefined;
    return !!row?.deleted_at;
  }

  /**
   * IDX-655: a deleted project comes back when one of its chats is restored (or its folder is added again): the tombstone is
   * cleared, its chats lose the "from" name, and a sandbox's own folder (deleted with the project) is made again, empty, so the
   * chat can resume there. Nothing else is touched. No-op for a live project.
   */
  private revive(id: string): void {
    if (!this.isDeleted(id)) return;
    const project = this.get(id);
    this.deps.db.transaction(() => {
      this.deps.db.prepare('UPDATE projects SET deleted_at = NULL WHERE id = ?').run(id);
      this.deps.db.prepare('UPDATE sessions SET origin_project_name = NULL WHERE project_id = ?').run(id);
    })();
    if (project.kind === 'sandbox' && isSandboxPath(project.path, this.deps.paths.sandboxes) && !existsSync(project.path)) mkdirSync(project.path, { recursive: true });
  }

  /** IDX-76: `pinned` holds the rank (1 = top of Pinned); pinning appends to the end of the order. */
  setPinned(id: string, pinned: boolean): Project {
    const cur = this.get(id);
    if (cur.pinned === pinned) return cur;
    if (pinned) {
      const max = (this.deps.db.prepare('SELECT MAX(pinned) AS m FROM projects').get() as { m: number | null }).m ?? 0;
      // IDX-110: a pinned quick chat shows as a Sandbox under Projects from now on (one-way).
      this.deps.db.prepare('UPDATE projects SET pinned = ?, quick = 0 WHERE id = ?').run(max + 1, id);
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
  autoTitle(id: string, text: string, images?: readonly string[] | undefined): Project | undefined {
    const row = this.deps.db.prepare('SELECT kind, auto_named FROM projects WHERE id = ?').get(id) as Pick<ProjectRow, 'kind' | 'auto_named'> | undefined;
    if (!row || row.kind !== 'sandbox' || row.auto_named !== 1) return undefined;
    const title = shortTitle(text, { images });
    if (!title) return undefined;
    this.deps.db.prepare('UPDATE projects SET name = ?, auto_named = 0 WHERE id = ?').run(title, id);
    return this.changed(id);
  }

  /** IDX-180: a quick chat's folder name follows its chat when the CLI's own title replaces the local one (never a user-chosen name). */
  retitleSandbox(id: string, from: string, to: string): Project | undefined {
    if (!to || from === to) return undefined;
    const r = this.deps.db.prepare("UPDATE projects SET name = ? WHERE id = ? AND kind = 'sandbox' AND name = ?").run(to, id, from);
    return r.changes > 0 ? this.changed(id) : undefined;
  }

  /**
   * Archives (never deletes) sandboxes with no activity for `days` days. Activity = the later of the
   * project's last open and its newest session event. `days` 0 = never. Returns the archived projects.
   * IDX-108: every sandbox (quick chat or sandbox project) is swept, except a pinned one: pinning says "keep this around".
   */
  archiveIdleSandboxes(days: number): Project[] {
    if (days <= 0) return [];
    const cutoff = this.deps.now() - days * DAY_MS;
    const rows = this.deps.db.prepare(`
      SELECT p.id FROM projects p
      WHERE p.kind = 'sandbox' AND p.archived = 0 AND p.pinned = 0 AND p.deleted_at IS NULL
        AND MAX(p.last_opened_at, COALESCE((SELECT MAX(s.last_event_at) FROM sessions s WHERE s.project_id = p.id), 0)) < ?`)
      .all(cutoff) as Array<{ id: string }>;
    return rows.map((r) => this.archive(r.id, 'idle'));
  }

  private idleSweepCount = 0;
  /** IDX-174: what the startup sweep archived, handed out once so the app can say so (nothing disappears silently). */
  noteIdleSweep(n: number): void { this.idleSweepCount += n; }
  takeIdleSweepCount(): number { const n = this.idleSweepCount; this.idleSweepCount = 0; return n; }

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
  async createSandbox(params: { name?: string | undefined; autoNamed?: boolean | undefined; firstPrompt?: string | undefined; asProject?: boolean | undefined; gitInit?: boolean | undefined } = {}): Promise<Project> {
    const given = params.name?.trim();
    // Unnamed: the same unique `chat-<id>` as a quick chat (a clock-based name collided within a minute).
    const displayName = given || quickChatName();
    const autoNamed = !given || params.autoNamed === true;
    const prompt = params.firstPrompt === undefined ? undefined : nameHintOf(params.firstPrompt); // a long hint is cut here too: it never fails a start
    const dir = uniqueChildPath(
      this.deps.paths.sandboxes,
      // IDX-109: an unnamed New sandbox gets `<date>-sandbox-<id>` (readable in Finder; the first prompt names the project).
      prompt ? quickChatFolderName(prompt, new Date(this.deps.now()))
        : params.asProject === true && !given ? quickChatFolderName(SANDBOX_FOLDER_WORD, new Date(this.deps.now())) : sandboxSlug(displayName),
      (p) => existsSync(p) || this.findByPath(p) !== undefined,
    );
    await mkdir(dir, { recursive: true });
    if (params.gitInit !== false) {
      try {
        await loginEnvReady(); // IDX-96: the user's git, not launchd's PATH
        await execFileAsync('git', ['init', '--quiet'], { cwd: dir });
      } catch (err) {
        this.deps.log(`git init failed in ${dir}`, err);
      }
    }
    // IDX-109: "New sandbox" is a project from the start; a quick chat's sandbox is listed under Quick chats.
    return this.insert({ name: displayName, path: dir, kind: 'sandbox', autoNamed, quick: params.asProject !== true });
  }

  /**
   * IDX-108 Keep as project: the sandbox's folder moves to `<destDir>/<name>` and the project becomes a regular one (same
   * id, same chats). `moveStores` then moves the CLIs' own session stores (keyed by the folder path) so every chat
   * resumes. No symlink is left at the old path: Claude Code realpaths its cwd, so a link would not keep a chat
   * resumable, and IDX's sandboxes folder must hold only folders it owns.
   */
  async promote(params: { id: string; destDir: string }, moveStores?: (from: string, to: string) => Promise<unknown>, stopChats?: () => Promise<unknown>): Promise<Project> {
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
    if (this.findByPath(dest)) throw conflict(`Already a project: ${dest}`);
    await stopChats?.(); // ticket 1926: only once the move can go ahead: a refused destination stops nothing
    await moveDir(project.path, dest);
    this.deps.db.prepare("UPDATE projects SET path = ?, kind = 'repo', auto_named = 0, quick = 0 WHERE id = ?").run(dest, project.id);
    if (moveStores) {
      try {
        await moveStores(project.path, dest);
      } catch (err) {
        // The folder move stands (the user's files are where they asked); a chat whose store did not move starts fresh.
        this.deps.log(`keep: moving CLI session stores failed for ${project.id}`, err);
      }
    }
    return this.changed(project.id);
  }

  /**
   * IDX-108: Settings ▸ Archive ▸ Delete… (after a confirm). Only an archived project.
   * IDX-655 (Rahul, 27 Oct: "we never delete chats, archive only"): the project leaves every list, but EVERY chat row stays. Its
   * chats are archived (those already archived keep their date and reason) with the project's name recorded, so the Archive
   * lists them "from <name>" and Restore brings one back (with its project). The project row stays as a tombstone (`deleted_at`)
   * holding the folder path the chats resume in. Views, attention and account consents go. A sandbox's folder, which IDX owns,
   * is deleted; a repo's folder never is. CLI transcripts (the CLI's own files) are never touched.
   */
  async remove(id: string): Promise<void> {
    const project = this.get(id);
    if (!project.archived) throw conflict('Archive the project first');
    if (this.isDeleted(id)) return;
    const db = this.deps.db;
    const now = this.deps.now();
    db.transaction(() => {
      db.prepare(`UPDATE sessions SET archived = 1, archived_at = COALESCE(archived_at, ?), archived_reason = COALESCE(archived_reason, 'you'),
        origin_project_name = ? WHERE project_id = ? AND archived = 0`).run(now, project.name, id);
      db.prepare('UPDATE sessions SET origin_project_name = ? WHERE project_id = ?').run(project.name, id);
      db.prepare('DELETE FROM views WHERE project_id = ?').run(id);
      db.prepare('DELETE FROM attention WHERE project_id = ?').run(id);
      db.prepare('DELETE FROM account_consents WHERE project_id = ?').run(id);
      db.prepare('UPDATE projects SET deleted_at = ?, pinned = 0 WHERE id = ?').run(now, id);
    })();
    if (project.kind === 'sandbox' && isSandboxPath(project.path, this.deps.paths.sandboxes)) {
      // ticket 1933: moved, never erased. A move that fails leaves the folder where it is.
      try {
        await mkdir(this.trashDir, { recursive: true });
        // The time in the name: two folders of one name never meet, and nothing in the Trash is replaced.
        await rename(project.path, join(this.trashDir, `${basename(project.path)} ${new Date().toISOString().replace(/[:.]/g, '-')}`));
      } catch (err) { this.deps.log(`sandbox folder of ${id} was not moved to the Trash; it is kept`, err); }
    }
    this.deps.broadcast('project.removed', { id });
  }

  /**
   * IDX-110: a quick chat shows as a Sandbox under Projects from now on (it got a second chat, was pinned, or the user
   * asked). The folder and the kind stay: it is still IDX's sandbox. An untitled one takes its first chat's title.
   * Idempotent: anything that is not a quick chat is returned unchanged.
   */
  saveAsProject(id: string): Project {
    const project = this.get(id);
    if (project.kind !== 'sandbox' || !project.quick) return project;
    const name = QUICK_CHAT_PLACEHOLDER.test(project.name) ? this.firstChatTitle(id) ?? project.name : project.name;
    this.deps.db.prepare('UPDATE projects SET quick = 0, name = ? WHERE id = ?').run(name, id);
    return this.changed(id);
  }

  /** Conversations (not terminals, not archived) a project holds. */
  chatCount(id: string): number {
    const row = this.deps.db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE project_id = ? AND archived = 0 AND kind != 'shell'").get(id) as { n: number };
    return row.n;
  }

  /**
   * IDX-108/110 startup sweep (every start, idempotent; nothing moves or is deleted):
   * - a project whose folder is inside IDX's sandboxes folder is a sandbox (v0.1.15 "saved as a project in place" quick
   *   chats were kind 'repo' there): it becomes a sandbox project (Sandbox label, Keep, idle archive);
   * - a quick chat holding more than one conversation, or pinned, shows under Projects. Archived ones are converted too.
   * Returns the projects that changed.
   */
  normalizeSandboxes(): Project[] {
    const root = this.deps.paths.sandboxes;
    const changed = new Set<string>();
    const repos = this.deps.db.prepare("SELECT id, path FROM projects WHERE kind = 'repo' AND deleted_at IS NULL").all() as Array<{ id: string; path: string }>;
    for (const r of repos) {
      if (!isSandboxPath(r.path, root)) continue;
      this.deps.db.prepare("UPDATE projects SET kind = 'sandbox', quick = 0 WHERE id = ?").run(r.id);
      changed.add(r.id);
    }
    const multi = this.deps.db.prepare(`
      SELECT p.id FROM projects p
      WHERE p.kind = 'sandbox' AND p.quick = 1 AND p.deleted_at IS NULL
        AND (p.pinned > 0 OR (SELECT COUNT(*) FROM sessions s WHERE s.project_id = p.id AND s.archived = 0 AND s.kind != 'shell') > 1)
      ORDER BY p.created_at`).all() as Array<{ id: string }>;
    for (const r of multi) { this.saveAsProject(r.id); changed.add(r.id); }
    return [...changed].map((id) => this.changed(id));
  }

  /** IDX-110: a quick chat that now holds more than one conversation shows under Projects (one-way). */
  graduateIfMany(id: string): void {
    const p = this.get(id);
    if (p.kind === 'sandbox' && p.quick && this.chatCount(id) > 1) this.saveAsProject(id);
  }

  private firstChatTitle(id: string): string | undefined {
    const rows = this.deps.db.prepare("SELECT title FROM sessions WHERE project_id = ? AND kind != 'shell' ORDER BY created_at").all(id) as Array<{ title: string }>;
    return rows.map((r) => r.title.trim()).find((t) => t && t !== DEFAULT_SESSION_TITLE && !LEGACY_DEFAULT_SESSION_TITLES.includes(t));
  }

  protected insert(p: { name: string; path: string; kind: ProjectKind; autoNamed?: boolean; quick?: boolean }): Project {
    const id = newId();
    const now = this.deps.now();
    this.deps.db
      .prepare('INSERT INTO projects (id, name, path, kind, created_at, last_opened_at, pinned, archived, auto_named, quick) VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, ?)')
      .run(id, p.name, p.path, p.kind, now, now, p.autoNamed ? 1 : 0, p.kind === 'sandbox' && p.quick !== false ? 1 : 0);
    return this.changed(id);
  }

  protected changed(id: string): Project {
    const project = this.get(id);
    this.deps.broadcast('project.changed', { project });
    return project;
  }
}

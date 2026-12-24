import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync, type Dirent } from 'node:fs';
import { lstat, readdir, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { TRY_N_WAYS } from '@idx/protocol/config-try-n-ways';
import { WORKTREE_TASK, copyIsIdle, effectivePatterns, parseIncludeText, resolvePrompt, safeCopyRel, setupCommand } from '@idx/protocol/config-worktree';
import type { OrchBringIn, OrchWorkFile, Session } from '@idx/protocol/schemas';
import { isProtectedBranch } from '../git/git-allow.js';
import type { Db } from '../db/database.js';
import { projectCanBeCopied } from './can-copy.js';
import { cloneFile, seedCopy, seedIncluded } from './copy-seed.js';
import { keepUnheld, restoreKept, statusZ } from './keep-files.js';
import { gitGuard, guardArgs, levelFor } from '../git/safe-git.js';
import { SHIP_HOST } from '@idx/protocol/config-review';

const W = WORKTREE_TASK;

/** The first git subcommand in `args` (`-c` and its value are skipped). */
export function gitVerb(args: readonly string[]): string {
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === '-c' || a === '-C') { i += 1; continue; }
    if (a.startsWith('-')) continue;
    return a;
  }
  return '';
}

/**
 * Ticket 625: the only git commands this feature runs. Deleting a branch, resetting, cleaning or pushing is refused here,
 * and `worktree remove` runs only after the safe-delete check has passed (`allowRemove`).
 */
export function assertGitAllowed(args: readonly string[], allowRemove: boolean): void {
  const verb = gitVerb(args);
  if (verb === 'reset' || verb === 'clean' || verb === 'push' || verb === 'rebase') throw new Error(`refused git ${verb}`);
  if (verb === 'branch' && args.some((a) => a === '-D' || a === '-d')) throw new Error('refused to delete a branch');
  if (verb === 'worktree' && args.includes('remove') && !allowRemove) throw new Error('refused to remove a worktree without the safe-delete check');
}

export type Git = (cwd: string, args: readonly string[], allowRemove?: boolean) => Promise<string>;

export const realGit: Git = async (cwd, args, allowRemove = false) => {
  assertGitAllowed(args, allowRemove);
  const guard = await gitGuard(cwd, { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_PAGER: 'cat', LC_ALL: 'C' }, levelFor(args));
  if (!guard.ok) throw new Error(guard.reason === 'unknown' ? SHIP_HOST.copy.settingsUnchecked : SHIP_HOST.copy.ownProgram);
  const env = guard.env;
  return new Promise<string>((resolve, reject) => {
    execFile('git', ['-C', cwd, ...guardArgs(args)], {
      timeout: W.gitTimeoutMs, maxBuffer: W.maxBufferBytes, windowsHide: true, env,
    }, (err, stdout, stderr) => (err ? reject(new Error(String(stderr || err.message).trim().slice(0, W.gitErrorChars))) : resolve(String(stdout))));
  });
};

export interface BranchBadge {
  sessionId: string;
  branch: string;
  worktree: boolean;
  dirty: boolean;
  ahead: number | null;
  behind: number | null;
  copy: boolean;
  /** ticket 1925: the folder of this chat's own copy. */
  folder?: string;
}

export interface CopyPreview {
  sessionId: string;
  branch: string;
  path: string;
  dirtyLines: string[];
  unpushed: string[];
  unpushedNote: string;
  working: boolean;
}

/** Where a worker's work is, once everything it left unsaved is on its branch. */
export interface WorkInfo { branch: string; folder: string; base: string; files: OrchWorkFile[] }

interface UndoRow { undoId: string; path: string; branch: string; repo: string; sessionId: string; at: number; lane: boolean }

/** True when a git process has its working folder in one of `folders`. Unknown (lsof failed) counts as true. */
export function gitProcessIn(folders: readonly string[]): Promise<boolean> {
  const real = folders.map((f) => { try { return realpathSync(f); } catch { return f; } });
  return new Promise((done) => {
    execFile('lsof', ['-a', '-c', 'git', '-d', 'cwd', '-Fn'], { timeout: W.gitTimeoutMs, maxBuffer: W.maxBufferBytes }, (err, stdout, stderr) => {
      // lsof exits 1 with nothing to say when no process matches.
      if (err && !(err.code === 1 && String(stderr).trim() === '')) { done(true); return; }
      done(String(stdout).split('\n').some((l) => l.startsWith('n') && real.some((f) => l.slice(1) === f || l.slice(1).startsWith(f + sep))));
    });
  });
}

export interface WorktreeDeps {
  /** ticket 1867 (tests): is a git process working in one of these folders? */
  gitBusy?: ((folders: readonly string[]) => Promise<boolean>) | undefined;
  db: Db;
  now: () => number;
  log: (msg: string, err?: unknown) => void;
  /** Data folder. Copies live in `<root>/chat-copies`. */
  root: string;
  allows: (projectId: string) => boolean;
  projects: { get(id: string): { id: string; path: string } };
  chats: () => Array<Pick<Session, 'id' | 'projectId' | 'status'>>;
  /** ticket 1933: does this chat have a program or helper still running in the background? */
  running?: ((sessionId: string) => boolean) | undefined;
  cwd: (session: Pick<Session, 'id' | 'projectId'>) => string;
  note: (sessionId: string, command: string, output: string, failed: boolean, durationMs: number) => void;
  git?: Git;
  shell?: (cwd: string, command: string) => Promise<{ code: number | null; output: string; ms: number }>;
  /** Last real activity (ms). Tests pass this; the service reads the sessions table when it is absent. */
  lastUsed?: (sessionId: string) => number;
}

/** A chat whose person chose the project folder over a copy (kept across restarts). */
const IN_FOLDER_KEY = 'copy-in-folder:';

/** Ticket 625: copies, the branch badge, the setup command, and safe delete. */
export class WorktreeService {
  private readonly git: Git;
  private readonly cache = new Map<string, { at: number; badge: Omit<BranchBadge, 'sessionId' | 'copy'> }>();
  private readonly undos = new Map<string, UndoRow>();
  /** Set only for the remove that already checked the copy is idle. */
  private allowRemove = false;
  /** Chats that asked for a copy and could not have one. They work in the project folder. Lost when the host restarts. */
  private readonly inFolder = new Set<string>();
  private sweepTimer: ReturnType<typeof setInterval> | undefined;

  constructor(private readonly d: WorktreeDeps) {
    this.git = (cwd, args, allowRemove = false) => {
      assertGitAllowed(args, allowRemove || this.allowRemove);
      return (d.git ?? realGit)(cwd, args, true);
    };
  }

  /** True when a copy was wanted and could not be made, so this chat works in the project folder. */
  inProjectFolder(sessionId: string): boolean {
    return this.inFolder.has(sessionId);
  }

  /** FS-12: the person chose the project folder for this chat after its copy could not be made. */
  markInProjectFolder(sessionId: string): void {
    this.inFolder.add(sessionId);
    this.d.db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(`${IN_FOLDER_KEY}${sessionId}`, '1');
  }

  /**
   * Ticket 1916: the chat had its own copy and it is gone (brought in, swept, deleted, a try discarded), and the person has not chosen the
   * project folder for it. Such a chat never runs until the copy is back.
   */
  copyRemoved(sessionId: string): boolean {
    if (this.pathFor(sessionId) || this.lane(sessionId) || !this.gone(sessionId)) return false;
    return !this.d.db.prepare('SELECT 1 FROM settings WHERE key = ?').get(`${IN_FOLDER_KEY}${sessionId}`);
  }

  /** Makes the removed copy again from its branch, at the same path (the CLI finds its conversation by folder). Throws when git cannot. */
  async restore(sessionId: string): Promise<void> {
    const row = this.gone(sessionId);
    if (!row) return;
    const project = this.d.projects.get(row.projectId);
    if (!existsSync(row.path)) {
      mkdirSync(dirname(row.path), { recursive: true });
      await this.git(await this.repoRoot(project.path), ['worktree', 'add', row.path, row.branch]);
      // ticket 1968: its kept files, then the listed files still missing.
      this.putBackKept(row.path);
      try { await seedIncluded(project.path, row.path); } catch (e) { this.d.log('copy seed failed', e); }
    }
    this.d.db.prepare('INSERT OR REPLACE INTO chat_copies (session_id, project_id, path, branch, removed_at) VALUES (?, ?, ?, ?, NULL)').run(sessionId, row.projectId, row.path, row.branch);
    this.cache.clear();
  }

  private gone(sessionId: string): { projectId: string; path: string; branch: string } | null {
    const own = this.d.db.prepare('SELECT project_id AS projectId, path, branch FROM chat_copies WHERE session_id = ? AND removed_at IS NOT NULL').get(sessionId) as { projectId: string; path: string; branch: string } | undefined;
    if (own) return own;
    // ticket 1968: a kept run whose copy was brought in (kept, no folder) is gone too: it never runs in the project folder unasked.
    const lane = this.d.db.prepare("SELECT r.project_id AS projectId, l.worktree AS path, l.branch, l.run_id AS runId, l.n FROM compare_lanes l JOIN compare_runs r ON r.id = l.run_id WHERE l.session_id = ? AND (l.state = 'discarded' OR (l.state = 'kept' AND l.worktree IS NULL)) AND l.branch IS NOT NULL")
      .get(sessionId) as { projectId: string; path: string | null; branch: string; runId: string; n: number } | undefined;
    return lane ? { projectId: lane.projectId, branch: lane.branch, path: lane.path ?? join(this.d.root, TRY_N_WAYS.folder, lane.runId, `lane-${lane.n}`) } : null;
  }

  /**
   * Kept files go back into a copy that was just made again. A failure leaves them kept. The setup command runs again only when nothing
   * was kept: it can write over the person's own files (an ignored `.env`, a local database).
   */
  private putBackKept(path: string): void {
    let kept = true;
    try { kept = restoreKept(this.d.root, path); } catch (e) { this.d.log(`kept files of ${path} were not all put back`, e); }
    if (!kept) this.d.db.prepare('DELETE FROM worktree_setup_ran WHERE path = ?').run(path);
  }

  /** The live copy for this chat, or null. */
  /** ticket 1925: every chat's own copy that is there now: windows may list files in them. */
  folders(): string[] {
    return (this.d.db.prepare('SELECT DISTINCT path FROM chat_copies WHERE removed_at IS NULL').all() as { path: string }[]).map((r) => r.path);
  }

  pathFor(sessionId: string): string | null {
    const r = this.d.db.prepare('SELECT path FROM chat_copies WHERE session_id = ? AND removed_at IS NULL').get(sessionId) as { path: string } | undefined;
    return r?.path ?? null;
  }

  setupGet(projectId: string): { command: string } {
    const r = this.d.db.prepare('SELECT command FROM project_setup WHERE project_id = ?').get(projectId) as { command: string } | undefined;
    return { command: r?.command ?? '' };
  }

  setupSet(projectId: string, raw: string): { command: string } {
    const parsed = setupCommand(raw);
    if (!parsed.ok) throw new Error(parsed.reason);
    if (parsed.command === '') this.d.db.prepare('DELETE FROM project_setup WHERE project_id = ?').run(projectId);
    else this.d.db.prepare('INSERT INTO project_setup (project_id, command) VALUES (?, ?) ON CONFLICT(project_id) DO UPDATE SET command = excluded.command').run(projectId, parsed.command);
    return { command: parsed.command };
  }

  /**
   * A new chat in a git project gets its own worktree, when the switch allows it. Never throws for "not a git repo".
   * A string, or `shareFrom`, is a hand-over: the new chat keeps the earlier chat's folder and makes no second copy.
   * When the earlier chat had no copy, this chat stays in the project folder too.
   * `ownCopy: false` stays in the project folder. `fromDir` is the folder the copy is made from (a director's copy);
   * the new branch points at that folder's HEAD, then unsaved and listed files are copied on top, uncommitted.
   */
  async prepare(session: Pick<Session, 'id' | 'projectId' | 'kind'>, opts?: string | { fromDir?: string; ownCopy?: boolean; shareFrom?: string }): Promise<void> {
    if (session.kind === 'shell') return;
    const shareFrom = typeof opts === 'string' ? opts : opts?.shareFrom;
    if (shareFrom) {
      const parent = this.copyOf(shareFrom);
      if (parent && !parent.lane && !this.pathFor(session.id)) {
        this.d.db.prepare('INSERT INTO chat_copies (session_id, project_id, path, branch, removed_at) VALUES (?, ?, ?, ?, NULL)').run(session.id, session.projectId, parent.path, parent.branch);
      }
      return;
    }
    const opt = typeof opts === 'string' ? undefined : opts;
    if (opt?.ownCopy === false) return;
    if (!this.d.allows(session.projectId)) return;
    if (this.pathFor(session.id) || this.lane(session.id)) return;
    const project = this.d.projects.get(session.projectId);
    let source = project.path;
    if (opt?.fromDir && opt.fromDir !== project.path) {
      try {
        if ((await this.git(opt.fromDir, ['rev-parse', '--is-inside-work-tree'])).trim() === 'true') source = opt.fromDir;
      } catch { /* the director folder is not a work tree: use the project */ }
    }
    if (!(await projectCanBeCopied((cwd, args) => this.git(cwd, args), source))) {
      this.inFolder.add(session.id);
      return;
    }
    const sha = (await this.git(source, ['rev-parse', '--verify', 'HEAD'])).trim();
    if (!sha) {
      this.inFolder.add(session.id);
      return;
    }
    const dir = join(this.d.root, W.folder, session.id);
    const branch = `${W.branchPrefix}${session.id.replace(/[^a-zA-Z0-9]/g, '').slice(0, W.branchSlugChars)}`;
    mkdirSync(join(this.d.root, W.folder), { recursive: true });
    // ticket 1925: a retry after the engine stopped mid-copy finds its own half: the branch, and perhaps the folder.
    if (!existsSync(join(dir, '.git'))) {
      const branched = await this.git(source, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]).then(() => true, () => false);
      await this.git(source, branched ? ['worktree', 'add', dir, branch] : ['worktree', 'add', '-b', branch, dir, sha]);
    } else if ((await this.git(dir, ['ls-files', '--deleted'])).trim() !== '') {
      throw new Error(W.copy.halfMade);
    }
    this.d.db.prepare('INSERT INTO chat_copies (session_id, project_id, path, branch, removed_at) VALUES (?, ?, ?, ?, NULL)').run(session.id, session.projectId, dir, branch);
    try {
      const seeded = await seedCopy((cwd, args) => this.git(cwd, args), source, dir, { maxBytes: W.seed.maxBytes, projectPath: project.path });
      if (seeded.warning) {
        try { this.d.note(session.id, W.seed.noteTitle, seeded.warning, false, 0); } catch (e) { this.d.log('copy note failed', e); }
      }
    } catch (e) { this.d.log('copy seed failed', e); }
  }

  /** After a chat starts: run the project's setup command once, if this folder is a linked worktree. Never throws. */
  maybeSetup(session: Pick<Session, 'id' | 'projectId'>): Promise<void> {
    return this.runSetup(session).catch((err: unknown) => this.d.log('setup command failed to start', err));
  }

  async badges(ids: readonly string[]): Promise<{ badges: BranchBadge[] }> {
    const out: BranchBadge[] = [];
    const chats = new Map(this.d.chats().map((c) => [c.id, c])); // ticket 1915: listed once per call, not once per id
    for (const id of ids.slice(0, W.maxBadges)) {
      const chat = chats.get(id);
      if (!chat) continue;
      const cwd = this.safeCwd(chat);
      if (!cwd) continue;
      const badge = await this.readBadge(cwd);
      if (!badge) continue;
      const folder = this.pathFor(id);
      const copy = folder !== null || this.lane(id) !== null;
      if (!badge.worktree && badge.branch === badge.base) continue;
      out.push({ sessionId: id, branch: badge.branch, worktree: badge.worktree, dirty: badge.dirty, ahead: badge.ahead, behind: badge.behind, copy, ...(folder ? { folder } : {}) });
    }
    return { badges: out };
  }

  async preview(sessionId: string): Promise<CopyPreview> {
    const copy = this.copyOf(sessionId);
    if (!copy) throw new Error(W.copy.notACopy);
    const facts = await this.facts(copy.path, copy.branch);
    return { sessionId, branch: copy.branch, path: copy.path, ...facts, working: this.working(copy.path) };
  }

  async remove(sessionId: string): Promise<{ undoId: string; branch: string }> {
    const chat = this.d.chats().find((c) => c.id === sessionId);
    if (chat && !this.d.allows(chat.projectId)) throw new Error(W.copy.off);
    const copy = this.copyOf(sessionId);
    if (!copy) throw new Error(W.copy.notACopy);
    if (this.working(copy.path)) throw new Error(W.copy.working);
    await this.commitUnsaved(copy.path);
    const now = this.d.now();
    const repo = await this.repoRoot(copy.path);
    const shared = !copy.lane && (this.d.db.prepare('SELECT COUNT(*) AS n FROM chat_copies WHERE path = ? AND removed_at IS NULL AND session_id != ?').get(copy.path, sessionId) as { n: number }).n > 0;
    if (!shared) {
      // ticket 1968: what git does not hold leaves the copy first. When it cannot, the copy stays.
      const putBack = await keepUnheld((cwd, args) => this.git(cwd, args), this.d.root, copy.path);
      this.allowRemove = true;
      try {
        await this.git(repo, ['worktree', 'remove', copy.path], true);
      } catch (e) {
        putBack();
        throw e;
      } finally { this.allowRemove = false; }
    }
    if (copy.lane) this.d.db.prepare("UPDATE compare_lanes SET state = 'discarded' WHERE session_id = ? AND worktree = ?").run(sessionId, copy.path);
    else this.d.db.prepare('UPDATE chat_copies SET removed_at = ? WHERE session_id = ?').run(now, sessionId);
    const undoId = randomUUID();
    this.undos.set(undoId, { undoId, path: copy.path, branch: copy.branch, repo, sessionId, at: now, lane: copy.lane });
    this.cache.clear();
    return { undoId, branch: copy.branch };
  }

  /**
   * A finished worker's work: anything unsaved is committed onto its branch (as before removing a copy), then the files it changed
   * against the commit its copy started from, found as the common ancestor with the lead's folder. Null when the chat has no copy.
   */
  async seal(sessionId: string, leadFolder: string): Promise<WorkInfo | null> {
    const copy = this.copyOf(sessionId);
    if (!copy) return null;
    await this.commitUnsaved(copy.path);
    const base = await this.startOf(copy.path, copy.branch, leadFolder);
    const files = base ? await this.changedFiles(copy.path, base, copy.branch).catch(() => []) : [];
    return { branch: copy.branch, folder: copy.path, base: base ?? '', files };
  }

  /**
   * Merge a worker's branch into the lead's folder: git merge only, never a push. Unsaved changes of the lead in the way, a protected
   * branch or a conflict stop it with nothing changed (a started merge is aborted) and the files are named. On a protected branch the
   * first call changes nothing and offers to apply the files as unsaved work; `asUncommitted` does that and commits nothing on the
   * protected branch. On success the worker's copy is removed; its branch stays.
   */
  async bringIn(workerSessionId: string, leadFolder: string, opts?: { asUncommitted?: boolean }): Promise<OrchBringIn> {
    const B = W.bring;
    const no = (reason: Extract<OrchBringIn, { ok: false }>['reason'], message: string, files: string[] = [], offerUncommitted?: boolean): OrchBringIn =>
      ({ ok: false, reason, files, message, ...(offerUncommitted ? { offerUncommitted: true } : {}) });
    const copy = this.copyOf(workerSessionId);
    if (!copy) return no('nowork', B.noCopy);
    if (this.working(copy.path)) return no('working', B.working);
    try {
      const branch = (await this.git(leadFolder, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
      if (branch === 'HEAD' || branch === '') return no('failed', B.detached);
      if (isProtectedBranch(branch, await this.defaultBranch(leadFolder))) {
        if (opts?.asUncommitted !== true) {
          const files = await this.previewNames(copy.path, copy.branch, leadFolder);
          return no('protected', B.protectedTarget(branch), files, true);
        }
        return await this.applyUnsaved(copy, leadFolder, workerSessionId);
      }
      if (await this.git(leadFolder, ['rev-parse', '-q', '--verify', 'MERGE_HEAD']).then(() => true, () => false)) return no('busy', B.busy);
      await this.commitUnsaved(copy.path);
      const alreadyIn = await this.git(leadFolder, ['merge-base', '--is-ancestor', copy.branch, 'HEAD']).then(() => true, () => false);
      const base = (await this.git(leadFolder, ['merge-base', copy.branch, 'HEAD'])).trim();
      const changed = alreadyIn ? [] : await this.changedFiles(leadFolder, base, copy.branch);
      const files = changed.map((f) => f.path);
      // Unsaved work of the lead on a file the merge touches would be overwritten: stop before git does, and say which.
      const unsaved = (await statusZ((cwd, args) => this.git(cwd, args), leadFolder)).map((e) => e.path);
      const clash = files.filter((f) => unsaved.some((u) => u === f || (u.endsWith('/') && f.startsWith(u))));
      // ticket 1968: git writes over an ignored file without a word, so those count too.
      if (clash.length === 0) clash.push(...await this.unheld(leadFolder, changed));
      if (clash.length > 0) return no('dirty', B.dirty(clash), clash);
      if (!alreadyIn && files.length > 0) {
        try {
          await this.git(leadFolder, [...W.gitIdentity, 'merge', '--no-edit', '-m', B.mergeMessage(copy.branch), copy.branch]);
        } catch (e) {
          const half = await this.git(leadFolder, ['rev-parse', '-q', '--verify', 'MERGE_HEAD']).then(() => true, () => false);
          let conflicted: string[] = [];
          if (half) {
            conflicted = (await this.git(leadFolder, ['diff', '--name-only', '-z', '--diff-filter=U']).catch(() => '')).split('\0').filter(Boolean);
            await this.git(leadFolder, ['merge', '--abort']);
          }
          this.cache.clear();
          return conflicted.length > 0 ? no('conflict', B.conflict(conflicted), conflicted) : no('failed', `${B.failed} ${(e as Error).message}`);
        }
      }
      this.cache.clear();
      let copyRemoved = false;
      try { await this.remove(workerSessionId); copyRemoved = true; } catch (e) { this.d.log('bring in: could not remove the worker copy', e); }
      return { ok: true, branch: copy.branch, files, alreadyIn, copyRemoved, message: alreadyIn ? B.alreadyIn(copy.branch) : B.done(files.length, copy.branch) };
    } catch (e) {
      return no('failed', `${B.failed} ${(e as Error).message}`);
    }
  }

  /**
   * ticket 1867: a git cut off in a copy leaves an empty index.lock that blocks every later clean-up. It is removed only when all hold:
   * this is a linked worktree's own admin folder (never the person's main .git), the file is empty and older than `W.staleLockMs`, and
   * no git process is working in the copy. Anything unsure leaves it.
   */
  private async clearStaleLock(path: string): Promise<void> {
    try {
      const admin = resolve(path, (await this.git(path, ['rev-parse', '--git-dir'])).trim());
      if (!dirname(admin).endsWith(`${sep}worktrees`)) return;
      const lock = join(admin, 'index.lock');
      const found = lstatSync(lock);
      if (!found.isFile() || found.size !== 0 || this.d.now() - found.mtimeMs < W.staleLockMs) return;
      if (await (this.d.gitBusy ?? gitProcessIn)([path, admin])) return;
      rmSync(lock);
      this.d.log(`removed an old empty index.lock of the copy ${path}`);
    } catch { /* no lock, or not readable: git says what is wrong */ }
  }

  private async commitUnsaved(path: string): Promise<void> {
    await this.clearStaleLock(path);
    try {
      await this.git(path, ['add', '-A']);
      if ((await this.git(path, ['status', '--porcelain'])).trim()) await this.git(path, [...W.gitIdentity, 'commit', '--no-verify', '-m', W.wipMessage]);
    } catch (e) {
      throw new Error(`${W.copy.saveFailed} ${(e as Error).message}`);
    }
  }

  /** Names of committed and unsaved changes, without committing. */
  private async previewNames(copyPath: string, branch: string, leadFolder: string): Promise<string[]> {
    const names = new Set<string>();
    try {
      const base = (await this.git(leadFolder, ['merge-base', branch, 'HEAD'])).trim();
      if (base) for (const f of await this.changedFiles(leadFolder, base, branch)) names.add(f.path);
    } catch { /* no shared history yet */ }
    for (const e of await statusZ((cwd, args) => this.git(cwd, args), copyPath, ['--untracked-files=all']).catch(() => [])) {
      const path = safeCopyRel(e.path);
      if (path) names.add(path);
    }
    return [...names];
  }

  /**
   * Put the worker's changes into the lead's work tree and leave them unsaved. The lead's HEAD does not move.
   * A file the lead also changed is merged; a conflict writes nothing. Unsaved lead work on a touched file stops it first.
   */
  private async applyUnsaved(copy: { path: string; branch: string }, leadFolder: string, workerSessionId: string): Promise<OrchBringIn> {
    const B = W.bring;
    const no = (reason: Extract<OrchBringIn, { ok: false }>['reason'], message: string, files: string[] = []): OrchBringIn => ({ ok: false, reason, files, message });
    const preview = await this.previewNames(copy.path, copy.branch, leadFolder);
    const unsaved = (await statusZ((cwd, args) => this.git(cwd, args), leadFolder, ['--untracked-files=all'])).map((e) => e.path);
    const clash = preview.filter((f) => unsaved.some((u) => u === f || (u.endsWith('/') && f.startsWith(u))));
    if (clash.length > 0) return no('dirty', B.dirty(clash), clash);
    await this.commitUnsaved(copy.path);
    const base = (await this.git(leadFolder, ['merge-base', copy.branch, 'HEAD'])).trim();
    const files = await this.changedFiles(copy.path, base, copy.branch);
    const over = await this.unheld(leadFolder, files);
    if (over.length > 0) return no('dirty', B.dirty(over), over);
    const conflicts: string[] = [];
    const plans: { path: string; op: 'copy' | 'delete' | 'merge'; body?: string }[] = [];
    for (const f of files) {
      const rel = safeCopyRel(f.path);
      if (rel !== f.path) return no('failed', B.badName(f.path), [f.path]);
      const touched = await this.leadTouched(leadFolder, base, rel);
      if (!touched) { plans.push({ path: rel, op: f.status === 'deleted' ? 'delete' : 'copy' }); continue; }
      if (f.status === 'deleted') { conflicts.push(rel); continue; }
      const body = await this.mergeThree(leadFolder, copy.path, base, rel);
      if (body === null) conflicts.push(rel);
      else plans.push({ path: rel, op: 'merge', body });
    }
    if (conflicts.length > 0) return no('conflict', B.conflict(conflicts), conflicts);
    // All or nothing: every source is looked at before the first write.
    for (const p of plans) {
      if (p.op !== 'copy') continue;
      let found = false;
      try { const st = lstatSync(join(copy.path, p.path)); found = st.isFile() || st.isSymbolicLink(); } catch { /* not there */ }
      if (!found) return no('failed', B.badName(p.path), [p.path]);
    }
    try {
      for (const p of plans) {
        if (p.op !== 'delete') continue;
        const abs = inside(leadFolder, p.path);
        if (abs) rmSync(abs, { force: true });
      }
      for (const p of plans) {
        if (p.op === 'delete') continue;
        const abs = inside(leadFolder, p.path);
        if (!abs) continue;
        if (p.op === 'merge') { mkdirSync(dirname(abs), { recursive: true }); writeFileSync(abs, p.body ?? ''); continue; }
        const from = join(copy.path, p.path);
        if (!lstatSync(from).isSymbolicLink()) { cloneFile(from, abs); continue; }
        mkdirSync(dirname(abs), { recursive: true });
        rmSync(abs, { force: true });
        symlinkSync(readlinkSync(from), abs);
      }
    } catch (e) {
      this.cache.clear();
      return no('failed', `${B.partly} ${(e as Error).message}`);
    }
    this.cache.clear();
    let copyRemoved = false;
    try { await this.remove(workerSessionId); copyRemoved = true; } catch (e) { this.d.log('bring in: could not remove the worker copy', e); }
    const paths = files.map((f) => f.path);
    return { ok: true, branch: copy.branch, files: paths, alreadyIn: paths.length === 0, copyRemoved, uncommitted: true, message: B.appliedUnsaved(paths.length, copy.branch) };
  }

  /** ticket 1968: added files that would land on a file of the lead that git does not hold (ignored or untracked). */
  private async unheld(lead: string, files: readonly OrchWorkFile[]): Promise<string[]> {
    const there = files.filter((f) => f.status === 'added' && existsSync(join(lead, f.path))).map((f) => f.path);
    if (there.length === 0) return [];
    const held = new Set((await this.git(lead, ['ls-files', '-z', '--', ...there.map((p) => `:(literal)${p}`)])).split('\0'));
    return there.filter((p) => !held.has(p));
  }

  /** True when the lead has committed a change to this path since `base`. A throw (the path differs, or git failed) counts as changed. */
  private async leadTouched(lead: string, base: string, rel: string): Promise<boolean> {
    try {
      await this.git(lead, ['diff', '--quiet', base, 'HEAD', '--', rel]);
      return false;
    } catch { return true; }
  }

  /** Three-way merge of one file. Null when the files do not merge cleanly (nothing is written by the caller). */
  private async mergeThree(lead: string, worker: string, base: string, rel: string): Promise<string | null> {
    const dir = mkdtempSync(join(tmpdir(), 'idx-merge-'));
    try {
      const current = await this.git(lead, ['show', `HEAD:${rel}`]);
      const ancestor = await this.git(lead, ['show', `${base}:${rel}`]);
      writeFileSync(join(dir, 'current'), current);
      writeFileSync(join(dir, 'base'), ancestor);
      return await this.git(lead, ['merge-file', '-p', join(dir, 'current'), join(dir, 'base'), join(worker, rel)]);
    } catch { return null; } finally {
      try { rmSync(dir, { recursive: true, force: true }); } catch { /* temp */ }
    }
  }

  private includePath(projectId: string): string {
    return join(this.d.projects.get(projectId).path, ...W.seed.includeFile.split('/'));
  }

  private prefsFile(): string { return join(this.d.root, 'copy-prefs.json'); }

  private readPrefs(): { keepDays?: number; choice?: Record<string, 'copy' | 'folder'> } {
    try {
      const parsed = JSON.parse(readFileSync(this.prefsFile(), 'utf8')) as { keepDays?: unknown; choice?: unknown };
      const choice: Record<string, 'copy' | 'folder'> = {};
      if (parsed.choice && typeof parsed.choice === 'object') {
        for (const [k, v] of Object.entries(parsed.choice as Record<string, unknown>)) {
          if (v === 'copy' || v === 'folder') choice[k] = v;
        }
      }
      return { ...(typeof parsed.keepDays === 'number' ? { keepDays: parsed.keepDays } : {}), choice };
    } catch { return {}; }
  }

  private writePrefs(prefs: { keepDays?: number; choice?: Record<string, 'copy' | 'folder'> }): void {
    mkdirSync(this.d.root, { recursive: true });
    writeFileSync(this.prefsFile(), JSON.stringify(prefs));
  }

  private async startOf(path: string, branch: string, leadFolder: string): Promise<string | null> {
    try { return (await this.git(leadFolder, ['merge-base', branch, 'HEAD'])).trim() || null; } catch { /* the lead's folder is not in this repository */ }
    try { return (await this.git(path, ['rev-list', '--max-parents=0', branch])).trim().split('\n')[0] || null; } catch { return null; }
  }

  private async changedFiles(cwd: string, base: string, branch: string): Promise<OrchWorkFile[]> {
    // ticket 1968: `-z`, so a name with accents or spaces arrives as it is on disk. A failure is a failure, never "no files".
    const out = (await this.git(cwd, ['diff', '--name-status', '--no-renames', '-z', `${base}..${branch}`])).split('\0');
    const kind: Record<string, OrchWorkFile['status']> = { A: 'added', M: 'modified', D: 'deleted', T: 'modified' };
    const files: OrchWorkFile[] = [];
    for (let i = 0; i + 1 < out.length; i += 2) {
      const status = kind[out[i]![0] ?? ''];
      if (status && out[i + 1]) files.push({ path: out[i + 1]!, status });
    }
    return files;
  }

  /** Unmerged files in this chat's copy, and the prompt that fills the message box. Empty when there is no conflict. */
  async conflicts(sessionId: string): Promise<{ files: { path: string; markers: number }[]; prompt: string }> {
    const copy = this.copyOf(sessionId);
    if (!copy) return { files: [], prompt: '' };
    const status = await statusZ((cwd, args) => this.git(cwd, args), copy.path).catch(() => []);
    const files: { path: string; markers: number }[] = [];
    for (const { xy, path: rel } of status) {
      // Porcelain v1: two columns. A content conflict is `UU`. `AA`/`DD` and a single `U` are unmerged too.
      if (!/^([AUD]U|U[AUD ]|AA|DD)$/.test(xy)) continue;
      if (rel === '' || rel.includes('..') || rel.startsWith('/') || rel.split('/').includes('.git')) continue;
      files.push({ path: rel, markers: this.markerCount(join(copy.path, rel)) });
      if (files.length >= W.maxConflictFiles) break;
    }
    return { files, prompt: files.length > 0 ? resolvePrompt(files) : '' };
  }

  /** Every live chat copy, with the install and build folders it could drop and whether it has sat unused. Does not delete anything. */
  async copies(): Promise<{ keepDays: number; copies: { sessionId: string; title: string; branch: string; idle: boolean; bytes: number; paths: string[]; totalBytes: number; usedAt: number; sizePartial?: boolean }[] }> {
    const keepDays = this.keepGet().days;
    const rows = this.d.db.prepare('SELECT session_id, path, branch FROM chat_copies WHERE removed_at IS NULL').all() as { session_id: string; path: string; branch: string }[];
    // IDX-1601: the folders are walked with async reads that count files against a limit, so a copy with a huge install never holds the host's thread.
    const copies: Awaited<ReturnType<WorktreeService['copies']>>['copies'] = [];
    for (const row of rows) {
      const found = await reclaimable(row.path);
      const size = await measureTree(row.path, W.seed.measureFiles);
      copies.push({
        sessionId: row.session_id,
        title: this.titleOf(row.session_id) || row.branch,
        branch: row.branch,
        idle: copyIsIdle(this.usedAt(row.session_id), this.d.now()),
        bytes: found.reduce((n, f) => n + f.bytes, 0),
        paths: found.map((f) => f.rel),
        totalBytes: size.bytes,
        usedAt: this.usedAt(row.session_id),
        ...(size.partial || found.some((f) => f.partial) ? { sizePartial: true } : {}),
      });
    }
    return { keepDays, copies };
  }

  /** Drop finished and idle copies older than the saved number of days. 0 keeps them. A working chat stays. The branch stays. */
  async sweep(): Promise<number> {
    const days = this.keepGet().days;
    if (days <= 0) return 0;
    const cutoff = this.d.now() - days * 24 * 60 * 60 * 1000;
    const rows = this.d.db.prepare('SELECT session_id, path FROM chat_copies WHERE removed_at IS NULL').all() as { session_id: string; path: string }[];
    let n = 0;
    for (const row of rows) {
      const chat = this.d.chats().find((c) => c.id === row.session_id);
      if (chat && (chat.status === 'working' || chat.status === 'needs_you')) continue;
      if (this.working(row.path)) continue;
      // ticket 1933: a preview or a job left running in the copy keeps it.
      if (this.d.running?.(row.session_id) || this.d.chats().some((c) => this.d.running?.(c.id) && this.safeCwd(c) === row.path)) continue;
      let at = this.usedAt(row.session_id);
      if (at <= 0) {
        try { at = statSync(row.path).mtimeMs; } catch { continue; }
      }
      if (at > cutoff) continue;
      try { await this.remove(row.session_id); n += 1; this.skipLogged.delete(row.session_id); } catch (e) {
        // ticket 1867: once per copy, not on every sweep.
        if (!this.skipLogged.has(row.session_id)) { this.skipLogged.add(row.session_id); this.d.log('copy sweep skipped one', e); }
      }
    }
    return n;
  }

  private readonly skipLogged = new Set<string>();

  startSweep(): void {
    this.stopSweep();
    const run = (): void => { void this.sweep().catch((e: unknown) => this.d.log('copy sweep failed', e)); };
    run();
    this.sweepTimer = setInterval(run, W.keep.everyMs);
    this.sweepTimer.unref?.();
  }

  stopSweep(): void {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    this.sweepTimer = undefined;
  }

  /** `undefined` when this project has not chosen. A new chat then stays in the project folder. */
  ownsCopy(projectId: string): boolean | undefined {
    const mode = this.readPrefs().choice?.[projectId];
    if (mode === 'folder') return false;
    if (mode === 'copy') return true;
    return undefined;
  }

  choiceGet(projectId: string): { mode: 'copy' | 'folder' } {
    return { mode: this.ownsCopy(projectId) === true ? 'copy' : 'folder' };
  }

  /** Bring this chat's own copy into the project folder. The project path is never the copy. */
  async bringChat(sessionId: string, opts?: { asUncommitted?: boolean }): Promise<OrchBringIn> {
    const chat = this.d.chats().find((c) => c.id === sessionId);
    if (!chat) return { ok: false, reason: 'nowork', files: [], message: W.bring.noCopy };
    let folder: string;
    try { folder = this.d.projects.get(chat.projectId).path; }
    catch { return { ok: false, reason: 'failed', files: [], message: W.bring.failed }; }
    return this.bringIn(sessionId, folder, opts);
  }

  choiceSet(projectId: string, mode: 'copy' | 'folder'): { mode: 'copy' | 'folder' } {
    const prefs = this.readPrefs();
    prefs.choice = { ...(prefs.choice ?? {}), [projectId]: mode };
    this.writePrefs(prefs);
    return { mode };
  }

  includeGet(projectId: string): { text: string; saved: boolean; patterns: string[] } {
    const file = this.includePath(projectId);
    try {
      const text = readFileSync(file, 'utf8');
      const parsed = parseIncludeText(text);
      if (parsed.ok) return { text, saved: true, patterns: parsed.patterns };
    } catch { /* no file yet: the defaults */ }
    const patterns = [...effectivePatterns(null)];
    return { text: `${patterns.join('\n')}\n`, saved: false, patterns };
  }

  includeSet(projectId: string, text: string): { text: string; patterns: string[] } {
    const parsed = parseIncludeText(text);
    if (!parsed.ok) throw new Error(parsed.reason);
    const root = resolve(this.d.projects.get(projectId).path);
    const dir = join(root, '.idx');
    const file = join(dir, 'copy-include');
    const rel = relative(root, file);
    if (rel.startsWith('..') || rel.startsWith('/') || rel.split(sep).includes('..')) throw new Error(W.seed.badPattern);
    try {
      if (lstatSync(dir).isSymbolicLink()) throw new Error(W.seed.badPattern);
    } catch (e) {
      if (e instanceof Error && e.message === W.seed.badPattern) throw e;
      const code = (e as { code?: string }).code;
      if (code !== 'ENOENT') throw e;
    }
    mkdirSync(dir, { recursive: true });
    const body = parsed.patterns.length > 0 ? `${parsed.patterns.join('\n')}\n` : '';
    writeFileSync(file, body);
    return { text: body, patterns: parsed.patterns };
  }

  keepGet(): { days: number } {
    const n = this.readPrefs().keepDays;
    return { days: clampDays(n) };
  }

  keepSet(days: number): { days: number } {
    const d = clampDays(days);
    const prefs = this.readPrefs();
    prefs.keepDays = d;
    this.writePrefs(prefs);
    return { days: d };
  }

  /**
   * Deletes the install and build folders the confirm listed, and only those. A mismatch or a recent copy deletes nothing.
   * `paths` are relative to the copy. Source and git are not in the reclaim list.
   */
  async reclaim(sessionId: string, paths: readonly string[]): Promise<{ freed: number }> {
    const copy = this.copyOf(sessionId);
    if (!copy || copy.lane) throw new Error(W.copy.notACopy);
    if (!copyIsIdle(this.usedAt(sessionId), this.d.now())) throw new Error(W.copy.reclaimBusy);
    if (this.working(copy.path)) throw new Error(W.copy.working);
    const found = await reclaimable(copy.path);
    const wanted = [...paths].map((p) => p.trim()).filter(Boolean).sort();
    const have = found.map((f) => f.rel).sort();
    if (wanted.length === 0 || wanted.join('\n') !== have.join('\n')) throw new Error(W.copy.reclaimMismatch);
    let freed = 0;
    for (const item of found) {
      await rm(item.abs, { recursive: true, force: false }); // IDX-1601: off the host's thread (a large install has many thousands of files)
      freed += item.bytes;
    }
    return { freed };
  }

  async undo(undoId: string): Promise<{ restored: boolean }> {
    const row = this.undos.get(undoId);
    if (!row || this.d.now() - row.at > W.undoMs) return { restored: false };
    await this.git(row.repo, ['worktree', 'add', row.path, row.branch]);
    this.putBackKept(row.path);
    if (row.lane) this.d.db.prepare("UPDATE compare_lanes SET state = 'active', worktree = ? WHERE session_id = ?").run(row.path, row.sessionId);
    else this.d.db.prepare('UPDATE chat_copies SET removed_at = NULL WHERE session_id = ?').run(row.sessionId);
    this.undos.delete(undoId);
    this.cache.clear();
    return { restored: true };
  }

  private async runSetup(session: Pick<Session, 'id' | 'projectId'>): Promise<void> {
    if (!this.d.allows(session.projectId)) return;
    const command = this.setupGet(session.projectId).command;
    if (!command) return;
    const cwd = this.safeCwd(session);
    if (!cwd) return;
    const badge = await this.readBadge(cwd);
    if (!badge?.worktree) return;
    const claimed = this.d.db.prepare('INSERT INTO worktree_setup_ran (path, at, ok) VALUES (?, ?, 0) ON CONFLICT(path) DO NOTHING').run(cwd, this.d.now());
    if (claimed.changes === 0) return;
    const shell = this.d.shell ?? defaultShell;
    let code: number | null = 1;
    let output = '';
    let ms = 0;
    try {
      const ran = await shell(cwd, command);
      code = ran.code; output = ran.output; ms = ran.ms;
    } catch (e) {
      output = (e as Error).message;
    }
    const failed = code !== 0;
    this.d.db.prepare('UPDATE worktree_setup_ran SET ok = ? WHERE path = ?').run(failed ? 0 : 1, cwd);
    const text = (output || (failed ? W.copy.setupFailed : '')).slice(-W.outputChars);
    this.d.note(session.id, command, text, failed, ms);
  }

  private safeCwd(session: Pick<Session, 'id' | 'projectId'>): string {
    try { return this.d.cwd(session); } catch { return ''; }
  }

  private lane(sessionId: string): { path: string; branch: string } | null {
    const r = this.d.db.prepare("SELECT worktree, branch FROM compare_lanes WHERE session_id = ? AND worktree IS NOT NULL AND state != 'discarded'").get(sessionId) as { worktree: string; branch: string | null } | undefined;
    return r ? { path: r.worktree, branch: r.branch ?? '' } : null;
  }

  private copyOf(sessionId: string): { path: string; branch: string; lane: boolean } | null {
    const own = this.d.db.prepare('SELECT path, branch FROM chat_copies WHERE session_id = ? AND removed_at IS NULL').get(sessionId) as { path: string; branch: string } | undefined;
    if (own) return { ...own, lane: false };
    const lane = this.lane(sessionId);
    return lane?.branch ? { path: lane.path, branch: lane.branch, lane: true } : null;
  }

  private usedAt(sessionId: string): number {
    if (this.d.lastUsed) return this.d.lastUsed(sessionId);
    try {
      const r = this.d.db.prepare('SELECT COALESCE(last_activity_at, created_at) AS a FROM sessions WHERE id = ?').get(sessionId) as { a: number | null } | undefined;
      return r?.a ?? 0;
    } catch { return 0; }
  }

  private titleOf(sessionId: string): string {
    try {
      const r = this.d.db.prepare('SELECT title FROM sessions WHERE id = ?').get(sessionId) as { title: string } | undefined;
      return r?.title ?? '';
    } catch { return ''; }
  }

  private markerCount(file: string): number {
    try {
      const text = readFileSync(file).subarray(0, W.conflictReadBytes).toString('utf8');
      return text.split('\n').filter((line) => line.startsWith('<<<<<<< ')).length;
    } catch { return 0; }
  }

  private working(path: string): boolean {
    return this.d.chats().some((c) => (c.status === 'working' || c.status === 'needs_you') && this.safeCwd(c) === path);
  }

  /** The main checkout. `--git-common-dir` is that checkout's `.git`, which is not itself a work tree. */
  private async repoRoot(cwd: string): Promise<string> {
    const common = (await this.git(cwd, ['rev-parse', '--git-common-dir'])).trim();
    const abs = resolve(cwd, common);
    return dirname(abs);
  }

  private async readBadge(cwd: string): Promise<(Omit<BranchBadge, 'sessionId' | 'copy'> & { base: string }) | null> {
    const hit = this.cache.get(cwd);
    if (hit && this.d.now() - hit.at < W.cacheMs) return hit.badge as Omit<BranchBadge, 'sessionId' | 'copy'> & { base: string };
    try {
      const inside = (await this.git(cwd, ['rev-parse', '--is-inside-work-tree'])).trim();
      if (inside !== 'true') return null;
      const branch = (await this.git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
      const gitDir = (await this.git(cwd, ['rev-parse', '--git-dir'])).trim();
      const common = (await this.git(cwd, ['rev-parse', '--git-common-dir'])).trim();
      const worktree = gitDir !== common;
      const dirty = (await this.git(cwd, ['status', '--porcelain'])).trim() !== '';
      const base = await this.defaultBranch(cwd);
      let ahead: number | null = null;
      let behind: number | null = null;
      try {
        const counts = (await this.git(cwd, ['rev-list', '--left-right', '--count', '@{upstream}...HEAD'])).trim().split(/\s+/);
        behind = Number(counts[0]);
        ahead = Number(counts[1]);
        if (!Number.isFinite(ahead)) ahead = null;
        if (!Number.isFinite(behind)) behind = null;
      } catch { /* no upstream */ }
      const badge = { branch, worktree, dirty, ahead, behind, base };
      this.cache.set(cwd, { at: this.d.now(), badge });
      return badge;
    } catch {
      return null;
    }
  }

  private async defaultBranch(cwd: string): Promise<string> {
    try { return (await this.git(cwd, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'])).trim().replace(/^origin\//, ''); } catch { /* local */ }
    for (const name of ['main', 'master']) {
      try { await this.git(cwd, ['show-ref', '--verify', '--quiet', `refs/heads/${name}`]); return name; } catch { /* next */ }
    }
    return 'main';
  }

  private async facts(cwd: string, branch: string): Promise<Pick<CopyPreview, 'dirtyLines' | 'unpushed' | 'unpushedNote'>> {
    const dirtyLines = (await statusZ((dir, args) => this.git(dir, args), cwd)).map((e) => `${e.xy} ${e.path}`);
    let unpushed: string[] = [];
    let unpushedNote = '';
    try {
      const upstream = (await this.git(cwd, ['rev-parse', '--abbrev-ref', '@{upstream}'])).trim();
      unpushed = (await this.git(cwd, ['log', '--oneline', '@{upstream}..HEAD'])).split('\n').filter((l) => l !== '');
      unpushedNote = upstream;
    } catch {
      const base = await this.defaultBranch(cwd);
      try { unpushed = (await this.git(cwd, ['log', '--oneline', `${base}..${branch}`])).split('\n').filter((l) => l !== ''); } catch { unpushed = []; }
      unpushedNote = base;
    }
    return { dirtyLines, unpushed, unpushedNote };
  }
}

function clampDays(n: number | undefined): number {
  if (n === undefined || !Number.isFinite(n)) return W.keep.defaultDays;
  return Math.min(W.keep.maxDays, Math.max(W.keep.minDays, Math.floor(n)));
}

/** A path that stays inside `root`. */
function inside(root: string, rel: string): string | null {
  const base = resolve(root);
  const abs = resolve(root, rel);
  if (abs !== base && !abs.startsWith(base + sep)) return null;
  if (rel.split('/').includes('..') || rel.split('/').includes('.git')) return null;
  return abs;
}

/** Bytes in a copy, stopping after `cap` files so a large install does not stall the list. Async reads: the host answers other calls meanwhile. */
async function measureTree(root: string, cap: number): Promise<{ bytes: number; partial: boolean }> {
  let bytes = 0;
  let seen = 0;
  let partial = false;
  const walk = async (dir: string): Promise<void> => {
    if (partial) return;
    let entries: Dirent[];
    try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (seen >= cap) { partial = true; return; }
      seen += 1;
      if (e.isSymbolicLink() || e.name === '.git') continue;
      const abs = join(dir, e.name);
      if (e.isDirectory()) await walk(abs);
      else {
        try { bytes += (await lstat(abs)).size; } catch { /* skip */ }
      }
    }
  };
  try { if ((await lstat(root)).isSymbolicLink()) return { bytes: 0, partial: false }; } catch { return { bytes: 0, partial: false }; }
  await walk(root);
  return { bytes, partial };
}

interface ReclaimHit { rel: string; abs: string; bytes: number; /** The size stopped at the file limit: it is a floor, not the total. */ partial: boolean }

/** Install and build folders under `root`. Symlinks are skipped. `.git` is never entered or returned. */
async function reclaimable(root: string): Promise<ReclaimHit[]> {
  let rootReal: string;
  try { rootReal = await realpath(root); } catch { return []; }
  const names = new Set<string>(W.reclaimNames);
  const out: ReclaimHit[] = [];
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > W.reclaimDepth) return;
    let entries: string[];
    try { entries = await readdir(dir); } catch { return; }
    for (const name of entries) {
      if (name === '.git') continue;
      const abs = join(dir, name);
      let st;
      try { st = await lstat(abs); } catch { continue; }
      if (!st.isDirectory() || st.isSymbolicLink()) continue;
      if (names.has(name)) {
        let real = abs;
        try { real = await realpath(abs); } catch { continue; }
        const rel = relative(rootReal, real);
        if (rel === '' || rel.startsWith('..') || rel.split(sep).includes('.git')) continue;
        if (!real.startsWith(rootReal + sep)) continue;
        const size = await measureTree(real, W.seed.measureFiles);
        out.push({ rel, abs: real, bytes: size.bytes, partial: size.partial });
      } else await walk(abs, depth + 1);
    }
  };
  await walk(rootReal, 0);
  return out;
}

function defaultShell(cwd: string, command: string): Promise<{ code: number | null; output: string; ms: number }> {
  return new Promise((resolve) => {
    const t0 = Date.now();
    execFile('/bin/sh', ['-c', command], { cwd, timeout: W.setupTimeoutMs, maxBuffer: W.maxBufferBytes, windowsHide: true }, (err, stdout, stderr) => {
      const output = `${String(stdout)}${stderr ? `\n${String(stderr)}` : ''}`.trim();
      const code = err ? (typeof (err as { code?: unknown }).code === 'number' ? (err as { code: number }).code : null) : 0;
      resolve({ code, output: output.slice(-W.outputChars), ms: Date.now() - t0 });
    });
  });
}

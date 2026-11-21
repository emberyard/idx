import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { WORKTREE_TASK, copyIsIdle, resolvePrompt, setupCommand } from '@idx/protocol/config-worktree';
import type { OrchBringIn, OrchWorkFile, Session } from '@idx/protocol/schemas';
import { isProtectedBranch } from '../git/git-allow.js';
import type { Db } from '../db/database.js';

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

export const realGit: Git = (cwd, args, allowRemove = false) => new Promise((resolve, reject) => {
  assertGitAllowed(args, allowRemove);
  execFile('git', ['-C', cwd, ...args], {
    timeout: W.gitTimeoutMs, maxBuffer: W.maxBufferBytes, windowsHide: true,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_PAGER: 'cat', LC_ALL: 'C' },
  }, (err, stdout, stderr) => (err ? reject(new Error(String(stderr || err.message).trim().slice(0, W.gitErrorChars))) : resolve(String(stdout))));
});

export interface BranchBadge {
  sessionId: string;
  branch: string;
  worktree: boolean;
  dirty: boolean;
  ahead: number | null;
  behind: number | null;
  copy: boolean;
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

export interface WorktreeDeps {
  db: Db;
  now: () => number;
  log: (msg: string, err?: unknown) => void;
  /** Data folder. Copies live in `<root>/chat-copies`. */
  root: string;
  allows: (projectId: string) => boolean;
  projects: { get(id: string): { id: string; path: string } };
  chats: () => Array<Pick<Session, 'id' | 'projectId' | 'status'>>;
  cwd: (session: Pick<Session, 'id' | 'projectId'>) => string;
  note: (sessionId: string, command: string, output: string, failed: boolean, durationMs: number) => void;
  git?: Git;
  shell?: (cwd: string, command: string) => Promise<{ code: number | null; output: string; ms: number }>;
  /** Last real activity (ms). Tests pass this; the service reads the sessions table when it is absent. */
  lastUsed?: (sessionId: string) => number;
}

/** Ticket 625: copies, the branch badge, the setup command, and safe delete. */
export class WorktreeService {
  private readonly git: Git;
  private readonly cache = new Map<string, { at: number; badge: Omit<BranchBadge, 'sessionId' | 'copy'> }>();
  private readonly undos = new Map<string, UndoRow>();
  /** Set only for the remove that already checked the copy is idle. */
  private allowRemove = false;

  constructor(private readonly d: WorktreeDeps) {
    this.git = (cwd, args, allowRemove = false) => {
      assertGitAllowed(args, allowRemove || this.allowRemove);
      return (d.git ?? realGit)(cwd, args, true);
    };
  }

  /** The live copy for this chat, or null. */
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
   * `shareFrom` is a hand-over: the new chat keeps working in the earlier chat's folder (same files), and makes no second copy.
   * When the earlier chat had no copy, this chat stays in the project folder too.
   */
  async prepare(session: Pick<Session, 'id' | 'projectId' | 'kind'>, shareFrom?: string): Promise<void> {
    if (session.kind === 'shell') return;
    if (shareFrom) {
      const parent = this.copyOf(shareFrom);
      if (parent && !parent.lane && !this.pathFor(session.id)) {
        this.d.db.prepare('INSERT INTO chat_copies (session_id, project_id, path, branch, removed_at) VALUES (?, ?, ?, ?, NULL)').run(session.id, session.projectId, parent.path, parent.branch);
      }
      return;
    }
    if (!this.d.allows(session.projectId)) return;
    if (this.pathFor(session.id) || this.lane(session.id)) return;
    const project = this.d.projects.get(session.projectId);
    try {
      const inside = (await this.git(project.path, ['rev-parse', '--is-inside-work-tree'])).trim();
      if (inside !== 'true') return;
      await this.git(project.path, ['rev-parse', '--verify', 'HEAD']);
    } catch { return; }
    const dir = join(this.d.root, W.folder, session.id);
    const branch = `${W.branchPrefix}${session.id.replace(/[^a-zA-Z0-9]/g, '').slice(0, W.branchSlugChars)}`;
    mkdirSync(join(this.d.root, W.folder), { recursive: true });
    await this.git(project.path, ['worktree', 'add', '-b', branch, dir, 'HEAD']);
    this.d.db.prepare('INSERT INTO chat_copies (session_id, project_id, path, branch, removed_at) VALUES (?, ?, ?, ?, NULL)').run(session.id, session.projectId, dir, branch);
  }

  /** After a chat starts: run the project's setup command once, if this folder is a linked worktree. Never throws. */
  maybeSetup(session: Pick<Session, 'id' | 'projectId'>): Promise<void> {
    return this.runSetup(session).catch((err: unknown) => this.d.log('setup command failed to start', err));
  }

  async badges(ids: readonly string[]): Promise<{ badges: BranchBadge[] }> {
    const out: BranchBadge[] = [];
    for (const id of ids.slice(0, W.maxBadges)) {
      const chat = this.d.chats().find((c) => c.id === id);
      if (!chat) continue;
      const cwd = this.safeCwd(chat);
      if (!cwd) continue;
      const badge = await this.readBadge(cwd);
      if (!badge) continue;
      const copy = this.pathFor(id) !== null || this.lane(id) !== null;
      if (!badge.worktree && badge.branch === badge.base) continue;
      out.push({ sessionId: id, branch: badge.branch, worktree: badge.worktree, dirty: badge.dirty, ahead: badge.ahead, behind: badge.behind, copy });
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
    try {
      await this.git(copy.path, ['add', '-A']);
      const dirty = (await this.git(copy.path, ['status', '--porcelain'])).trim();
      if (dirty) await this.git(copy.path, [...W.gitIdentity, 'commit', '--no-verify', '-m', W.wipMessage]);
    } catch (e) {
      throw new Error(`${W.copy.saveFailed} ${(e as Error).message}`);
    }
    const now = this.d.now();
    const repo = await this.repoRoot(copy.path);
    const shared = !copy.lane && (this.d.db.prepare('SELECT COUNT(*) AS n FROM chat_copies WHERE path = ? AND removed_at IS NULL AND session_id != ?').get(copy.path, sessionId) as { n: number }).n > 0;
    if (!shared) {
      this.allowRemove = true;
      try {
        await this.git(repo, ['worktree', 'remove', copy.path], true);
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
    const files = base ? await this.changedFiles(copy.path, base, copy.branch) : [];
    return { branch: copy.branch, folder: copy.path, base: base ?? '', files };
  }

  /**
   * Merge a worker's branch into the lead's folder: git merge only, never a push. Unsaved changes of the lead in the way, a protected
   * branch or a conflict stop it with nothing changed (a started merge is aborted) and the files are named. On success the worker's
   * copy is removed; its branch stays.
   */
  async bringIn(workerSessionId: string, leadFolder: string): Promise<OrchBringIn> {
    const B = W.bring;
    const no = (reason: Extract<OrchBringIn, { ok: false }>['reason'], message: string, files: string[] = []): OrchBringIn => ({ ok: false, reason, files, message });
    const copy = this.copyOf(workerSessionId);
    if (!copy) return no('nowork', B.noCopy);
    if (this.working(copy.path)) return no('working', B.working);
    try {
      const branch = (await this.git(leadFolder, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
      if (branch === 'HEAD' || branch === '') return no('failed', B.detached);
      if (isProtectedBranch(branch, await this.defaultBranch(leadFolder))) return no('protected', B.protectedTarget(branch));
      if (await this.git(leadFolder, ['rev-parse', '-q', '--verify', 'MERGE_HEAD']).then(() => true, () => false)) return no('busy', B.busy);
      await this.commitUnsaved(copy.path);
      const alreadyIn = await this.git(leadFolder, ['merge-base', '--is-ancestor', copy.branch, 'HEAD']).then(() => true, () => false);
      const base = (await this.git(leadFolder, ['merge-base', copy.branch, 'HEAD'])).trim();
      const files = alreadyIn ? [] : (await this.changedFiles(leadFolder, base, copy.branch)).map((f) => f.path);
      // Unsaved work of the lead on a file the merge touches would be overwritten: stop before git does, and say which.
      const unsaved = (await this.git(leadFolder, ['status', '--porcelain'])).split('\n').map((l) => l.replace(/\r$/, '')).filter((l) => l.length > 3)
        .map((l) => l.slice(3).replace(/^.* -> /, '').replace(/^"|"$/g, ''));
      const clash = files.filter((f) => unsaved.some((u) => u === f || (u.endsWith('/') && f.startsWith(u))));
      if (clash.length > 0) return no('dirty', B.dirty(clash), clash);
      if (!alreadyIn && files.length > 0) {
        try {
          await this.git(leadFolder, [...W.gitIdentity, 'merge', '--no-edit', '-m', B.mergeMessage(copy.branch), copy.branch]);
        } catch (e) {
          const half = await this.git(leadFolder, ['rev-parse', '-q', '--verify', 'MERGE_HEAD']).then(() => true, () => false);
          let conflicted: string[] = [];
          if (half) {
            conflicted = (await this.git(leadFolder, ['diff', '--name-only', '--diff-filter=U']).catch(() => '')).split('\n').map((l) => l.trim()).filter(Boolean);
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

  private async commitUnsaved(path: string): Promise<void> {
    try {
      await this.git(path, ['add', '-A']);
      if ((await this.git(path, ['status', '--porcelain'])).trim()) await this.git(path, [...W.gitIdentity, 'commit', '--no-verify', '-m', W.wipMessage]);
    } catch (e) {
      throw new Error(`${W.copy.saveFailed} ${(e as Error).message}`);
    }
  }

  private async startOf(path: string, branch: string, leadFolder: string): Promise<string | null> {
    try { return (await this.git(leadFolder, ['merge-base', branch, 'HEAD'])).trim() || null; } catch { /* the lead's folder is not in this repository */ }
    try { return (await this.git(path, ['rev-list', '--max-parents=0', branch])).trim().split('\n')[0] || null; } catch { return null; }
  }

  private async changedFiles(cwd: string, base: string, branch: string): Promise<OrchWorkFile[]> {
    const out = await this.git(cwd, ['diff', '--name-status', '--no-renames', `${base}..${branch}`]).catch(() => '');
    const kind: Record<string, OrchWorkFile['status']> = { A: 'added', M: 'modified', D: 'deleted', T: 'modified' };
    return out.split('\n').map((l) => l.replace(/\r$/, '')).filter(Boolean).flatMap((l) => {
      const [st, ...rest] = l.split('\t');
      const path = rest.join('\t');
      return st && path && kind[st[0]!] ? [{ path, status: kind[st[0]!]! }] : [];
    });
  }

  /** Unmerged files in this chat's copy, and the prompt that fills the message box. Empty when there is no conflict. */
  async conflicts(sessionId: string): Promise<{ files: { path: string; markers: number }[]; prompt: string }> {
    const copy = this.copyOf(sessionId);
    if (!copy) return { files: [], prompt: '' };
    let status = '';
    try { status = await this.git(copy.path, ['status', '--porcelain']); } catch { return { files: [], prompt: '' }; }
    const files: { path: string; markers: number }[] = [];
    for (const raw of status.split('\n')) {
      const line = raw.replace(/\r$/, '');
      // Porcelain v1: two columns, one space. A content conflict is `UU`. `AA`/`DD` and a single `U` are unmerged too.
      if (!/^([AUD]U|U[AUD ]|AA|DD) /.test(line)) continue;
      const rel = line.slice(3).replace(/^"|"$/g, '').replace(/\\"/g, '"');
      if (rel === '' || rel.includes('..') || rel.startsWith('/') || rel.split('/').includes('.git')) continue;
      files.push({ path: rel, markers: this.markerCount(join(copy.path, rel)) });
      if (files.length >= W.maxConflictFiles) break;
    }
    return { files, prompt: files.length > 0 ? resolvePrompt(files) : '' };
  }

  /** Every live chat copy, with the install and build folders it could drop and whether it has sat unused. */
  copies(): { copies: { sessionId: string; title: string; branch: string; idle: boolean; bytes: number; paths: string[] }[] } {
    const rows = this.d.db.prepare('SELECT session_id, path, branch FROM chat_copies WHERE removed_at IS NULL').all() as { session_id: string; path: string; branch: string }[];
    const copies = rows.map((row) => {
      const found = reclaimable(row.path);
      return {
        sessionId: row.session_id,
        title: this.titleOf(row.session_id) || row.branch,
        branch: row.branch,
        idle: copyIsIdle(this.usedAt(row.session_id), this.d.now()),
        bytes: found.reduce((n, f) => n + f.bytes, 0),
        paths: found.map((f) => f.rel),
      };
    });
    return { copies };
  }

  /**
   * Deletes the install and build folders the confirm listed, and only those. A mismatch or a recent copy deletes nothing.
   * `paths` are relative to the copy. Source and git are not in the reclaim list.
   */
  reclaim(sessionId: string, paths: readonly string[]): { freed: number } {
    const copy = this.copyOf(sessionId);
    if (!copy || copy.lane) throw new Error(W.copy.notACopy);
    if (!copyIsIdle(this.usedAt(sessionId), this.d.now())) throw new Error(W.copy.reclaimBusy);
    if (this.working(copy.path)) throw new Error(W.copy.working);
    const found = reclaimable(copy.path);
    const wanted = [...paths].map((p) => p.trim()).filter(Boolean).sort();
    const have = found.map((f) => f.rel).sort();
    if (wanted.length === 0 || wanted.join('\n') !== have.join('\n')) throw new Error(W.copy.reclaimMismatch);
    let freed = 0;
    for (const item of found) {
      rmSync(item.abs, { recursive: true, force: false });
      freed += item.bytes;
    }
    return { freed };
  }

  async undo(undoId: string): Promise<{ restored: boolean }> {
    const row = this.undos.get(undoId);
    if (!row || this.d.now() - row.at > W.undoMs) return { restored: false };
    await this.git(row.repo, ['worktree', 'add', row.path, row.branch]);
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
    const dirtyLines = (await this.git(cwd, ['status', '--porcelain'])).split('\n').map((l) => l.trimEnd()).filter((l) => l !== '');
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

interface ReclaimHit { rel: string; abs: string; bytes: number }

/** Install and build folders under `root`. Symlinks are skipped. `.git` is never entered or returned. */
function reclaimable(root: string): ReclaimHit[] {
  let rootReal: string;
  try { rootReal = realpathSync(root); } catch { return []; }
  const names = new Set<string>(W.reclaimNames);
  const out: ReclaimHit[] = [];
  const walk = (dir: string, depth: number): void => {
    if (depth > W.reclaimDepth) return;
    let entries: string[];
    try { entries = readdirSync(dir); } catch { return; }
    for (const name of entries) {
      if (name === '.git') continue;
      const abs = join(dir, name);
      let st;
      try { st = lstatSync(abs); } catch { continue; }
      if (!st.isDirectory() || st.isSymbolicLink()) continue;
      if (names.has(name)) {
        let real = abs;
        try { real = realpathSync(abs); } catch { continue; }
        const rel = relative(rootReal, real);
        if (rel === '' || rel.startsWith('..') || rel.split(sep).includes('.git')) continue;
        if (!real.startsWith(rootReal + sep)) continue;
        out.push({ rel, abs: real, bytes: treeBytes(real) });
      } else walk(abs, depth + 1);
    }
  };
  walk(rootReal, 0);
  return out;
}

function treeBytes(dir: string): number {
  let n = 0;
  let entries: string[];
  try { entries = readdirSync(dir); } catch { return 0; }
  for (const name of entries) {
    const abs = join(dir, name);
    let st;
    try { st = lstatSync(abs); } catch { continue; }
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) n += treeBytes(abs);
    else n += st.size;
  }
  return n;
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

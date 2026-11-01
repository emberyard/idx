import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { WORKTREE_TASK, setupCommand } from '@idx/protocol/config-worktree';
import type { Session } from '@idx/protocol/schemas';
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

  /** A new chat in a git project gets its own worktree, when the switch allows it. Never throws for "not a git repo". */
  async prepare(session: Pick<Session, 'id' | 'projectId' | 'kind'>): Promise<void> {
    if (session.kind === 'shell') return;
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
    const repo = await this.repoRoot(copy.path);
    this.allowRemove = true;
    try {
      await this.git(repo, ['worktree', 'remove', copy.path], true);
    } finally { this.allowRemove = false; }
    const now = this.d.now();
    if (copy.lane) this.d.db.prepare("UPDATE compare_lanes SET state = 'discarded' WHERE session_id = ? AND worktree = ?").run(sessionId, copy.path);
    else this.d.db.prepare('UPDATE chat_copies SET removed_at = ? WHERE session_id = ?').run(now, sessionId);
    const undoId = randomUUID();
    this.undos.set(undoId, { undoId, path: copy.path, branch: copy.branch, repo, sessionId, at: now, lane: copy.lane });
    this.cache.clear();
    return { undoId, branch: copy.branch };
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

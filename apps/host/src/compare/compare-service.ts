import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { TRY_N_WAYS } from '@idx/protocol/config-try-n-ways';
import type { CompareLane, CompareListResult, CompareRun, CompareStartParams, Project, Session } from '@idx/protocol/schemas';
import type { Db } from '../db/database.js';
import type { LabsService } from '../labs/labs-service.js';
import { branchFor, compareAnswers, type DiffStat, laneTitle, parseNumstat, portFor, riskNotes } from './compare-rules.js';

const T = TRY_N_WAYS;

/** Runs git in `cwd`; resolves stdout, rejects with git's message. */
export type Git = (cwd: string, args: readonly string[]) => Promise<string>;
/** Runs a shell command line in `cwd` (the person's own install / test command). */
export type Shell = (cwd: string, command: string) => Promise<{ code: number | null; tail: string; ms: number }>;

export const realGit: Git = (cwd, args) => new Promise((resolve, reject) => {
  execFile('git', ['-C', cwd, ...T.gitIdentity, ...args], {
    timeout: T.git.timeoutMs, maxBuffer: T.git.maxBufferBytes, windowsHide: true,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_PAGER: 'cat', LC_ALL: 'C' },
  }, (err, stdout, stderr) => (err ? reject(new Error(String(stderr || err.message).trim())) : resolve(String(stdout))));
});

export const realShell: Shell = (cwd, command) => new Promise((resolve) => {
  const t0 = Date.now();
  execFile('/bin/sh', ['-c', command], { cwd, timeout: T.command.timeoutMs, maxBuffer: T.git.maxBufferBytes, windowsHide: true }, (err, stdout, stderr) => {
    const out = `${String(stdout)}${String(stderr)}`.trim();
    const code = err ? (typeof (err as { code?: unknown }).code === 'number' ? (err as { code: number }).code : null) : 0;
    resolve({ code, tail: out.slice(-T.command.tailChars), ms: Date.now() - t0 });
  });
});

interface RunRow { id: string; project_id: string; mode: 'code' | 'research'; task: string; base_sha: string | null; test_command: string | null; kept_lane: number | null; created_at: number }
interface LaneRow { run_id: string; n: number; session_id: string; worktree: string | null; branch: string | null; port: number | null; state: CompareLane['state']; test_state: 'none' | 'running' | 'passed' | 'failed'; test_exit: number | null; test_tail: string; test_ms: number | null; install_error: string | null }

export interface CompareDeps {
  db: Db;
  now: () => number;
  log: (msg: string, err?: unknown) => void;
  /** The data folder (worktrees live under `<root>/try-n-ways`). */
  root: string;
  labs: Pick<LabsService, 'allows'>;
  projects: { get(id: string): Project };
  sessions: {
    create(input: { projectId: string; kind: Session['kind']; profileId?: string | undefined; model?: string | undefined; title: string; permissionMode?: Session['permissionMode'] | undefined; meteredConsent?: boolean | undefined; deferStart: boolean }): Promise<Session>;
    send(id: string, input: { text: string }): Promise<unknown>;
    get(id: string): Session;
    archive(id: string): Promise<unknown>;
    lastAnswer(id: string): string | null;
    measured(id: string): { ms: number; costUsd?: number | undefined; outTokens?: number | undefined; turns: number };
  };
  git?: Git | undefined;
  shell?: Shell | undefined;
  /** Changed notice for the renderer (a lane's session moved or a run changed). */
  changed?: ((runId: string) => void) | undefined;
}

/** What `SessionService.workspaceFor` asks: the worktree of a run's lane, null when the chat is not a lane or its copy is gone. */
export function laneWorktreeOf(db: Db, sessionId: string): string | null {
  const r = db.prepare("SELECT worktree FROM compare_lanes WHERE session_id = ? AND worktree IS NOT NULL AND state != 'discarded'").get(sessionId) as { worktree: string } | undefined;
  return r?.worktree ?? null;
}

const err = (m: string): Error => Object.assign(new Error(m), { name: 'ConflictError' });

/**
 * IDX-597: Try it N ways. One task, N chats. Code mode: a git worktree and branch per run on one base commit (outside the person's folder);
 * research mode: no copy. Nothing is merged, deleted or chosen by itself: keep and discard are the person's clicks, and removing a copy
 * saves its work to its branch first. Everything is refused while the Labs switch is Off.
 */
export class CompareService {
  private readonly git: Git;
  private readonly shell: Shell;
  private readonly busy = new Map<string, Promise<unknown>>();

  constructor(private readonly d: CompareDeps) {
    this.git = d.git ?? realGit;
    this.shell = d.shell ?? realShell;
  }

  private allowed(projectId: string): boolean { return this.d.labs.allows(T.labId, { projectId }); }
  private requireLab(projectId: string): void { if (!this.allowed(projectId)) throw err(T.copy.labOff); }

  list(p: { projectId?: string | undefined } = {}): CompareListResult {
    const rows = (p.projectId
      ? this.d.db.prepare('SELECT * FROM compare_runs WHERE project_id = ? ORDER BY created_at DESC').all(p.projectId)
      : this.d.db.prepare('SELECT * FROM compare_runs ORDER BY created_at DESC').all()) as RunRow[];
    const enabled = p.projectId ? this.allowed(p.projectId) : this.d.labs.allows(T.labId, {});
    const count = this.d.db.prepare('SELECT COUNT(*) AS c FROM compare_lanes WHERE run_id = ?');
    return {
      enabled,
      runs: rows.map((r) => ({ id: r.id, projectId: r.project_id, mode: r.mode, task: r.task, createdAt: r.created_at, lanes: (count.get(r.id) as { c: number }).c, keptLane: r.kept_lane })),
    };
  }

  async start(p: CompareStartParams): Promise<CompareRun> {
    this.requireLab(p.projectId);
    const task = p.task.trim();
    if (!task) throw err('Write the task first.');
    if (task.length > T.maxTaskChars) throw err(`The task is longer than ${T.maxTaskChars} characters.`);
    if (p.lanes.length < T.runs.min || p.lanes.length > T.runs.max) throw err(`Pick ${T.runs.min} to ${T.runs.max} runs.`);
    const project = this.d.projects.get(p.projectId);
    let baseSha: string | null = null;
    if (p.mode === 'code') {
      try { await this.git(project.path, ['rev-parse', '--is-inside-work-tree']); } catch { throw err(T.copy.noGit); }
      try { baseSha = (await this.git(project.path, ['rev-parse', 'HEAD'])).trim(); } catch { throw err(T.copy.needsCommit); }
    }
    const runId = randomUUID();
    const total = p.lanes.length;
    const made: Array<{ n: number; dir: string; branch: string }> = [];
    try {
      if (p.mode === 'code') {
        for (let n = 1; n <= total; n++) {
          const dir = join(this.d.root, T.folder, runId, `lane-${n}`);
          mkdirSync(join(this.d.root, T.folder, runId), { recursive: true });
          const branch = branchFor(runId, n);
          await this.git(project.path, ['worktree', 'add', '-b', branch, dir, baseSha!]);
          made.push({ n, dir, branch });
        }
      }
    } catch (e) {
      await this.removeCopies(project.path, made, true);
      throw err(`Could not make the copies: ${(e as Error).message}`);
    }
    this.d.db.prepare('INSERT INTO compare_runs (id, project_id, mode, task, base_sha, test_command, kept_lane, created_at) VALUES (?, ?, ?, ?, ?, ?, NULL, ?)')
      .run(runId, project.id, p.mode, task, baseSha, p.testCommand?.trim().slice(0, T.command.maxChars) || null, this.d.now());
    const ins = this.d.db.prepare('INSERT INTO compare_lanes (run_id, n, session_id, worktree, branch, port, state) VALUES (?, ?, ?, ?, ?, ?, ?)');
    const created: Session[] = [];
    try {
      for (let n = 1; n <= total; n++) {
        const spec = p.lanes[n - 1]!;
        const copy = made.find((m) => m.n === n);
        const s = await this.d.sessions.create({
          projectId: project.id, kind: spec.kind ?? 'claude', profileId: spec.profileId, model: spec.model, meteredConsent: spec.meteredConsent,
          title: laneTitle(n, total, task), permissionMode: p.mode === 'research' ? 'plan' : undefined, deferStart: true,
        });
        created.push(s);
        // The lane row is written before the first message so the chat's first launch already finds its worktree (`laneWorktreeOf`).
        ins.run(runId, n, s.id, copy?.dir ?? null, copy?.branch ?? null, p.mode === 'code' ? portFor(n) : null, 'active');
      }
    } catch (e) {
      for (const s of created) await this.d.sessions.archive(s.id).catch(() => undefined);
      this.d.db.prepare('DELETE FROM compare_lanes WHERE run_id = ?').run(runId);
      this.d.db.prepare('DELETE FROM compare_runs WHERE id = ?').run(runId);
      await this.removeCopies(project.path, made, true);
      throw e;
    }
    // Each lane installs (if asked) and then gets the task, in the background: Start returns at once and the view fills in.
    const install = p.installCommand?.trim().slice(0, T.command.maxChars) || null;
    for (const lane of this.laneRows(runId)) {
      void this.launchLane(runId, lane, task, install).catch((e: unknown) => this.d.log(`try-n-ways lane ${lane.n} failed to start`, e));
    }
    return this.get(runId);
  }

  private async launchLane(runId: string, lane: LaneRow, task: string, install: string | null): Promise<void> {
    if (lane.worktree && install) {
      const r = await this.shell(lane.worktree, install);
      if (r.code !== 0) this.d.db.prepare('UPDATE compare_lanes SET install_error = ? WHERE run_id = ? AND n = ?').run(r.tail || T.copy.installFailed, runId, lane.n);
    }
    const text = lane.port ? `${task}\n\n${T.copy.portAsk(lane.port)}` : task;
    await this.d.sessions.send(lane.session_id, { text });
    this.d.changed?.(runId);
  }

  private runRow(id: string): RunRow {
    const r = this.d.db.prepare('SELECT * FROM compare_runs WHERE id = ?').get(id) as RunRow | undefined;
    if (!r) throw err('That run is gone.');
    return r;
  }

  private laneRows(runId: string): LaneRow[] {
    return this.d.db.prepare('SELECT * FROM compare_lanes WHERE run_id = ? ORDER BY n').all(runId) as LaneRow[];
  }

  private async diffOf(lane: LaneRow, baseSha: string | null): Promise<DiffStat | null> {
    if (!lane.worktree || !baseSha) return null;
    try {
      const numstat = await this.git(lane.worktree, ['diff', '--numstat', baseSha]);
      const deleted = (await this.git(lane.worktree, ['diff', '--diff-filter=D', '--name-only', baseSha])).split('\n');
      const untracked = (await this.git(lane.worktree, ['ls-files', '--others', '--exclude-standard'])).split('\n');
      return parseNumstat(numstat, deleted, untracked);
    } catch { return null; } // unknown, never 0
  }

  async get(id: string): Promise<CompareRun> {
    const run = this.runRow(id);
    const lanes: CompareLane[] = [];
    for (const row of this.laneRows(id)) {
      let session: Session | null = null;
      try { session = this.d.sessions.get(row.session_id); } catch { session = null; }
      const diff = row.state === 'discarded' ? null : await this.diffOf(row, run.base_sha);
      let m: ReturnType<CompareDeps['sessions']['measured']> | null = null;
      try { m = session ? this.d.sessions.measured(row.session_id) : null; } catch { m = null; }
      lanes.push({
        n: row.n, sessionId: row.session_id, title: session?.title ?? '', kind: session?.kind ?? '', model: session?.model ?? null,
        worktree: row.state === 'discarded' ? null : row.worktree, branch: row.branch, port: row.port, state: row.state,
        status: session?.status ?? null,
        answer: session ? this.d.sessions.lastAnswer(row.session_id) : null,
        diff, tests: { state: row.test_state, exitCode: row.test_exit, tail: row.test_tail, ms: row.test_ms },
        installError: row.install_error,
        ms: m && m.turns > 0 ? m.ms : null, costUsd: m?.costUsd ?? null, outTokens: m?.outTokens ?? null,
        risks: riskNotes(diff),
      });
    }
    const cmp = compareAnswers(lanes.map((l) => ({ n: l.n, text: l.answer })));
    return { id: run.id, projectId: run.project_id, mode: run.mode, task: run.task, baseSha: run.base_sha, createdAt: run.created_at, testCommand: run.test_command, keptLane: run.kept_lane, lanes, agree: cmp.agree, differ: cmp.differ };
  }

  async runTests(id: string, n: number): Promise<CompareRun> {
    const run = this.runRow(id);
    this.requireLab(run.project_id);
    const lane = this.lane(id, n);
    if (!run.test_command) throw err('No test command was set for this run.');
    if (!lane.worktree || lane.state === 'discarded') throw err('This run has no copy to test.');
    if (lane.test_state === 'running') return this.get(id);
    const upd = this.d.db.prepare('UPDATE compare_lanes SET test_state = ?, test_exit = ?, test_tail = ?, test_ms = ? WHERE run_id = ? AND n = ?');
    upd.run('running', null, '', null, id, n);
    this.d.changed?.(id);
    const r = await this.shell(lane.worktree, run.test_command);
    upd.run(r.code === 0 ? 'passed' : 'failed', r.code, r.tail, r.ms, id, n);
    this.d.changed?.(id);
    return this.get(id);
  }

  private lane(id: string, n: number): LaneRow {
    const l = this.laneRows(id).find((x) => x.n === n);
    if (!l) throw err('That run is not part of this comparison.');
    return l;
  }

  /** Keep one: it continues as the person's own. The others are put away (archived chats, copies still on disk until Discard copy). */
  async keep(id: string, n: number): Promise<CompareRun> {
    const run = this.runRow(id);
    this.requireLab(run.project_id);
    this.lane(id, n);
    if (run.kept_lane !== null && run.kept_lane !== n) throw err('Another run is already kept.');
    this.d.db.transaction(() => {
      this.d.db.prepare('UPDATE compare_runs SET kept_lane = ? WHERE id = ?').run(n, id);
      this.d.db.prepare("UPDATE compare_lanes SET state = 'kept' WHERE run_id = ? AND n = ?").run(id, n);
    })();
    for (const l of this.laneRows(id)) {
      if (l.n === n || l.state !== 'active') continue;
      this.d.db.prepare("UPDATE compare_lanes SET state = 'archived' WHERE run_id = ? AND n = ?").run(id, l.n);
      await this.d.sessions.archive(l.session_id).catch((e: unknown) => this.d.log(`try-n-ways archive ${l.session_id} failed`, e));
    }
    this.d.changed?.(id);
    return this.get(id);
  }

  /** Discard a copy: unsaved work is committed to the lane's branch first, then the worktree is removed. The branch and the chat stay. */
  async discard(id: string, n: number): Promise<CompareRun> {
    const run = this.runRow(id);
    this.requireLab(run.project_id);
    const lane = this.lane(id, n);
    if (run.kept_lane === n) throw err(T.copy.cannotDiscardKept);
    if (lane.state === 'discarded') return this.get(id);
    let session: Session | null = null;
    try { session = this.d.sessions.get(lane.session_id); } catch { session = null; }
    if (session && (session.status === 'working' || session.status === 'needs_you')) throw err(T.copy.cannotDiscardWorking);
    if (lane.worktree) {
      const project = this.d.projects.get(run.project_id);
      await this.saveAndRemove(project.path, { n, dir: lane.worktree, branch: lane.branch ?? '' });
    }
    this.d.db.prepare("UPDATE compare_lanes SET state = 'discarded' WHERE run_id = ? AND n = ?").run(id, n);
    if (session && !session.archived) await this.d.sessions.archive(lane.session_id).catch(() => undefined);
    this.d.changed?.(id);
    return this.get(id);
  }

  private async saveAndRemove(projectPath: string, c: { n: number; dir: string; branch: string }): Promise<void> {
    try {
      await this.git(c.dir, ['add', '-A']);
      const dirty = (await this.git(c.dir, ['status', '--porcelain'])).trim();
      if (dirty) await this.git(c.dir, ['commit', '--no-verify', '-m', T.wipMessage]);
    } catch (e) { throw err(`Could not save the work in this copy, so it was not removed: ${(e as Error).message}`); }
    await this.git(projectPath, ['worktree', 'remove', '--force', c.dir]);
  }

  /** Roll back copies made by a start that failed half-way (nothing of the person's is in them yet). */
  private async removeCopies(projectPath: string, made: ReadonlyArray<{ n: number; dir: string; branch: string }>, deleteBranch: boolean): Promise<void> {
    for (const c of made) {
      await this.git(projectPath, ['worktree', 'remove', '--force', c.dir]).catch(() => { rmSync(c.dir, { recursive: true, force: true }); });
      if (deleteBranch) await this.git(projectPath, ['branch', '-D', c.branch]).catch(() => undefined);
    }
    await this.git(projectPath, ['worktree', 'prune']).catch(() => undefined);
  }
}

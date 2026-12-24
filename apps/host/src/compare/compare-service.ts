import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { judgeTool } from '@idx/protocol/approvals';
import { TRY_N_WAYS } from '@idx/protocol/config-try-n-ways';
import type { CompareCleanupResult, CompareLane, CompareListResult, CompareRun, CompareStartParams, Message, OrchBringIn, Project, Session } from '@idx/protocol/schemas';
import type { Db } from '../db/database.js';
import type { LabsService } from '../labs/labs-service.js';
import { projectCanBeCopied } from '../worktree/can-copy.js';
import { keepUnheld } from '../worktree/keep-files.js';
import { answersOnlyCall, branchFor, commandsFromPackage, compareAnswers, type DiffStat, laneTitle, parseNumstat, portFor, riskNotes, runnerFromLocks, summaryOf } from './compare-rules.js';
import { gitGuard, guardArgs, levelFor } from '../git/safe-git.js';
import { SHIP_HOST } from '@idx/protocol/config-review';

const T = TRY_N_WAYS;

/** Runs git in `cwd`; resolves stdout, rejects with git's message. */
export type Git = (cwd: string, args: readonly string[]) => Promise<string>;
/** Runs a shell command line in `cwd` (the person's own install / test command). */
export type Shell = (cwd: string, command: string) => Promise<{ code: number | null; tail: string; ms: number }>;

export const realGit: Git = async (cwd, args) => {
  const guard = await gitGuard(cwd, { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_PAGER: 'cat', LC_ALL: 'C' }, levelFor(args));
  if (!guard.ok) throw new Error(guard.reason === 'unknown' ? SHIP_HOST.copy.settingsUnchecked : SHIP_HOST.copy.ownProgram);
  const env = guard.env;
  return new Promise<string>((resolve, reject) => {
    execFile('git', ['-C', cwd, ...T.gitIdentity, ...guardArgs(args)], {
      timeout: T.git.timeoutMs, maxBuffer: T.git.maxBufferBytes, windowsHide: true, env,
    }, (err, stdout, stderr) => (err ? reject(new Error(String(stderr || err.message).trim())) : resolve(String(stdout))));
  });
};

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
    send(id: string, input: { text: string; delivery?: 'now' | 'queue' | 'redirect' | undefined }): Promise<unknown>;
    get(id: string): Session;
    archive(id: string): Promise<unknown>;
    interrupt?(id: string): Promise<unknown>;
    lastAnswer(id: string): string | null;
    measured(id: string): { ms: number; costUsd?: number | undefined; outTokens?: number | undefined; turns: number };
    /** Append a row to a chat (the kept answer goes back to the chat that started the try). */
    post?(id: string, message: Message): void;
  };
  /** The same bring-in and copy removal a worker uses. Branch deletion stays here (that path refuses it). */
  copies?: {
    bringIn(sessionId: string, leadFolder: string, opts?: { asUncommitted?: boolean }): Promise<OrchBringIn>;
    remove(sessionId: string): Promise<{ undoId: string; branch: string }>;
  } | undefined;
  git?: Git | undefined;
  shell?: Shell | undefined;
  /** ticket 1919: how many more agents the app may start on this Mac now (`Admission.free`). */
  roomFor?: (() => number) | undefined;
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
  /** Session ids whose first send has not finished. They hold a slot even before the chat says Working. */
  private readonly inflight = new Set<string>();
  /** Session ids we launched. Idle and done drop out of the slot count the next time it is read. */
  private readonly running = new Set<string>();
  /** Launch slots and queue places claimed by a start that has not placed its lanes yet. */
  private heldLaunch = 0;
  private heldQueue = 0;
  private pumping = false;
  private pumpAgain = false;

  constructor(private readonly d: CompareDeps) {
    this.git = d.git ?? realGit;
    this.shell = d.shell ?? realShell;
  }

  private allowed(projectId: string): boolean { return this.d.labs.allows(T.labId, { projectId }); }
  private requireLab(projectId: string): void { if (!this.allowed(projectId)) throw err(T.copy.labOff); }

  list(p: { projectId?: string | undefined; includeArchived?: boolean | undefined } = {}): CompareListResult {
    const rows = (p.projectId
      ? this.d.db.prepare('SELECT * FROM compare_runs WHERE project_id = ? ORDER BY created_at DESC').all(p.projectId)
      : this.d.db.prepare('SELECT * FROM compare_runs ORDER BY created_at DESC').all()) as RunRow[];
    const enabled = p.projectId ? this.allowed(p.projectId) : this.d.labs.allows(T.labId, {});
    const laneIds = this.d.db.prepare('SELECT session_id FROM compare_lanes WHERE run_id = ? ORDER BY n');
    const shown = p.includeArchived ? rows : rows.filter((r) => this.flag(this.archKey(r.id)) !== '1');
    return {
      enabled,
      runs: shown.map((r) => {
        const ids = (laneIds.all(r.id) as { session_id: string }[]).map((l) => l.session_id);
        let needsYou = false;
        for (const id of ids) {
          try { if (this.d.sessions.get(id).status === 'needs_you') needsYou = true; } catch { /* the chat is gone */ }
        }
        return {
          id: r.id, projectId: r.project_id, mode: r.mode, task: r.task, createdAt: r.created_at,
          lanes: ids.length, keptLane: r.kept_lane, laneSessionIds: ids, needsYou,
          ...(this.flag(this.archKey(r.id)) === '1' ? { archived: true } : {}),
        };
      }),
    };
  }

  /** Whether this project can be copied. A missing project, or one with nothing to copy, answers false. */
  async canCopy(projectId: string): Promise<{ copies: boolean }> {
    if (!this.allowed(projectId)) return { copies: false };
    try {
      return { copies: await projectCanBeCopied(this.git, this.d.projects.get(projectId).path) };
    } catch {
      return { copies: false };
    }
  }

  async start(p: CompareStartParams): Promise<CompareRun> {
    this.requireLab(p.projectId);
    const task = p.task.trim();
    if (!task) throw err('Write the task first.');
    if (task.length > T.maxTaskChars) throw err(`The task is longer than ${T.maxTaskChars} characters.`);
    if (p.lanes.length < T.runs.min || p.lanes.length > T.runs.max) throw err(`Pick ${T.runs.min} to ${T.runs.max} runs.`);
    const total = p.lanes.length;
    const claim = this.claim(total);
    let placed = false;
    const release = (): void => {
      if (placed) return;
      placed = true;
      this.heldLaunch -= claim.launch;
      this.heldQueue -= total - claim.launch;
    };
    try {
      try { await this.sweep(false); } catch (e) { this.d.log('try-n-ways cleanup before start', e); }
    const project = this.d.projects.get(p.projectId);
    let copying = false;
    let baseSha: string | null = null;
    if (p.mode === 'code') {
      copying = await projectCanBeCopied(this.git, project.path);
      if (copying) {
        try { baseSha = (await this.git(project.path, ['rev-parse', 'HEAD'])).trim(); } catch { baseSha = null; }
        if (!baseSha) copying = false;
      }
    }
    const answersOnly = !copying;
    const mode: 'code' | 'research' = answersOnly ? 'research' : 'code';
    const permissionMode = this.inheritedMode(p.sourceSessionId);
    const runId = randomUUID();
    const made: Array<{ n: number; dir: string; branch: string }> = [];
    try {
      if (!answersOnly && baseSha) {
        for (let n = 1; n <= total; n++) {
          const dir = join(this.d.root, T.folder, runId, `lane-${n}`);
          mkdirSync(join(this.d.root, T.folder, runId), { recursive: true });
          const branch = branchFor(runId, n);
          await this.git(project.path, ['worktree', 'add', '-b', branch, dir, baseSha]);
          made.push({ n, dir, branch });
        }
      }
    } catch {
      await this.removeCopies(project.path, made, true);
      throw err(T.copy.startFailed);
    }
    this.d.db.prepare('INSERT INTO compare_runs (id, project_id, mode, task, base_sha, test_command, kept_lane, created_at) VALUES (?, ?, ?, ?, ?, ?, NULL, ?)')
      .run(runId, project.id, mode, task, answersOnly ? null : baseSha, p.testCommand?.trim().slice(0, T.command.maxChars) || null, this.d.now());
    if (p.sourceSessionId) this.setFlag(this.srcKey(runId), p.sourceSessionId);
    const ins = this.d.db.prepare('INSERT INTO compare_lanes (run_id, n, session_id, worktree, branch, port, state) VALUES (?, ?, ?, ?, ?, ?, ?)');
    const created: Session[] = [];
    try {
      for (let n = 1; n <= total; n++) {
        const spec = p.lanes[n - 1]!;
        const copy = made.find((m) => m.n === n);
        const label = spec.label?.trim().slice(0, 200);
        if (label) this.setFlag(this.labelKey(runId, n), label);
        const s = await this.d.sessions.create({
          projectId: project.id, kind: spec.kind ?? 'claude', profileId: spec.profileId, model: spec.model, meteredConsent: spec.meteredConsent,
          title: laneTitle(n, total, task), permissionMode, deferStart: true,
        });
        created.push(s);
        // The lane row is written before the first message so the chat's first launch already finds its copy (`laneWorktreeOf`).
        ins.run(runId, n, s.id, copy?.dir ?? null, copy?.branch ?? null, answersOnly ? null : portFor(n), 'active');
      }
    } catch (e) {
      for (const s of created) await this.d.sessions.archive(s.id).catch(() => undefined);
      this.d.db.prepare('DELETE FROM compare_lanes WHERE run_id = ?').run(runId);
      this.d.db.prepare('DELETE FROM compare_runs WHERE id = ?').run(runId);
      await this.removeCopies(project.path, made, true);
      throw e;
    }
    const install = p.installCommand?.trim().slice(0, T.command.maxChars) || null;
    if (install) this.setFlag(this.installKey(runId), install);
    // Place every lane before the first await: the ones that fit start, the rest wait. The claim is spent as they are placed.
    let launchLeft = claim.launch;
    for (const lane of this.laneRows(runId)) {
      if (launchLeft > 0) {
        launchLeft--;
        this.heldLaunch--;
        this.running.add(lane.session_id);
        this.inflight.add(lane.session_id);
        void this.launchLane(runId, lane, task).finally(() => { this.inflight.delete(lane.session_id); void this.pump(); }).catch((e: unknown) => this.d.log(`try-n-ways lane ${lane.n} failed to start`, e));
      } else {
        this.heldQueue--;
        this.setFlag(this.qKey(runId, lane.n), '1');
      }
    }
    placed = true;
    return await this.get(runId);
    } catch (e) {
      release();
      throw e;
    }
  }

  private async launchLane(runId: string, lane: LaneRow, task: string): Promise<void> {
    this.clearFlag(this.qKey(runId, lane.n));
    if (this.flag(this.haltKey(runId, lane.n)) === '1') return;
    const install = this.flag(this.installKey(runId));
    if (lane.worktree && install) {
      const r = await this.shell(lane.worktree, install);
      if (r.code !== 0) this.d.db.prepare('UPDATE compare_lanes SET install_error = ? WHERE run_id = ? AND n = ?').run(r.tail || T.copy.installFailed, runId, lane.n);
    }
    if (this.flag(this.haltKey(runId, lane.n)) === '1') return;
    const note = this.flag(this.noteKey(runId));
    const steer = this.flag(this.steerKey(runId, lane.n));
    const answersOnly = this.runRow(runId).mode === 'research';
    let text = answersOnly ? `${T.copy.answersOnly}\n\n${task}` : lane.port ? `${task}\n\n${T.copy.portAsk(lane.port)}` : task;
    if (note) text += `\n\n${note}`;
    if (steer) text += `\n\n${steer}`;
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
    const project = this.safeProject(run.project_id);
    const cmds = project ? this.projectCommands(project.path) : { dev: null, test: null };
    const detectedTest = !run.test_command && cmds.test ? cmds.test : null;
    const lanes: CompareLane[] = [];
    for (const row of this.laneRows(id)) {
      let session: Session | null = null;
      try { session = this.d.sessions.get(row.session_id); } catch { session = null; }
      const diff = row.state === 'discarded' ? null : await this.diffOf(row, run.base_sha);
      let m: ReturnType<CompareDeps['sessions']['measured']> | null = null;
      try { m = session ? this.d.sessions.measured(row.session_id) : null; } catch { m = null; }
      const answer = session ? this.d.sessions.lastAnswer(row.session_id) : null;
      const queued = this.flag(this.qKey(id, row.n)) === '1';
      const halted = this.flag(this.haltKey(id, row.n)) === '1';
      const label = this.flag(this.labelKey(id, row.n));
      lanes.push({
        n: row.n, sessionId: row.session_id, title: session?.title ?? '', ...(label ? { label } : {}), kind: session?.kind ?? '', model: session?.model ?? null,
        worktree: row.state === 'discarded' ? null : row.worktree, branch: row.branch, port: row.port, state: row.state,
        status: session?.status ?? null,
        answer,
        diff, tests: { state: row.test_state, exitCode: row.test_exit, tail: row.test_tail, ms: row.test_ms },
        installError: row.install_error,
        ms: m && m.turns > 0 ? m.ms : null, costUsd: m?.costUsd ?? null, outTokens: m?.outTokens ?? null,
        risks: riskNotes(diff),
        queued, halted,
        ...(queued && this.slotsUsed() < T.caps.lanesAtOnce && (this.d.roomFor?.() ?? 1) <= 0 ? { waitingRoom: true } : {}),
        summary: summaryOf(answer),
        previewUrl: cmds.dev && row.port ? `http://127.0.0.1:${row.port}` : null,
      });
    }
    const cmp = compareAnswers(lanes.map((l) => ({ n: l.n, text: l.answer })));
    const brought = this.flag(this.bringKey(id));
    const sourceSessionId = this.flag(this.srcKey(id));
    return {
      id: run.id, projectId: run.project_id, mode: run.mode, task: run.task, ...(sourceSessionId ? { sourceSessionId } : {}), baseSha: run.base_sha, createdAt: run.created_at,
      testCommand: run.test_command ?? detectedTest, keptLane: run.kept_lane, lanes, agree: cmp.agree, differ: cmp.differ,
      ...(this.flag(this.archKey(id)) === '1' ? { archived: true } : {}),
      devCommand: cmds.dev, testDetected: detectedTest !== null,
      ...(brought ? { broughtIn: brought } : {}),
    };
  }

  async runTests(id: string, n: number): Promise<CompareRun> {
    const run = this.runRow(id);
    this.requireLab(run.project_id);
    const lane = this.lane(id, n);
    const project = this.safeProject(run.project_id);
    const cmd = run.test_command || (project ? this.projectCommands(project.path).test : null);
    if (!cmd) throw err('No test command was set for this run.');
    if (!lane.worktree || lane.state === 'discarded') throw err('This run has no copy to test.');
    if (lane.test_state === 'running') return this.get(id);
    const upd = this.d.db.prepare('UPDATE compare_lanes SET test_state = ?, test_exit = ?, test_tail = ?, test_ms = ? WHERE run_id = ? AND n = ?');
    upd.run('running', null, '', null, id, n);
    this.d.changed?.(id);
    const r = await this.shell(lane.worktree, cmd);
    upd.run(r.code === 0 ? 'passed' : 'failed', r.code, r.tail, r.ms, id, n);
    this.d.changed?.(id);
    return this.get(id);
  }

  private lane(id: string, n: number): LaneRow {
    const l = this.laneRows(id).find((x) => x.n === n);
    if (!l) throw err('That run is not part of this comparison.');
    return l;
  }

  /**
   * Keep one. A copy is brought into the project first; a failed bring-in leaves every copy.
   * The kept answer is added to the chat that started the try. The other runs are stopped and their copies removed.
   * Their branches stay, so unsaved work is not lost. The try itself stays, showing the kept run.
   */
  async keep(id: string, n: number, asUncommitted?: boolean): Promise<CompareRun> {
    const run = this.runRow(id);
    this.requireLab(run.project_id);
    const lane = this.lane(id, n);
    if (run.kept_lane !== null && run.kept_lane !== n) throw err('Another run is already kept.');
    if (lane.worktree && this.d.copies) {
      const project = this.d.projects.get(run.project_id);
      const brought = await this.d.copies.bringIn(lane.session_id, project.path, asUncommitted ? { asUncommitted: true } : undefined);
      // A protected branch: nothing changed, and the page offers to apply the files as unsaved work instead.
      if (!brought.ok && brought.offerUncommitted) return { ...(await this.get(id)), applyOffer: { n, message: brought.message } };
      if (!brought.ok) throw err(brought.message);
      this.setFlag(this.bringKey(id), brought.message);
      const gone = !existsSync(lane.worktree);
      this.d.db.prepare(`UPDATE compare_lanes SET state = 'kept'${gone ? ', worktree = NULL' : ''} WHERE run_id = ? AND n = ?`).run(id, n);
    } else {
      this.d.db.prepare("UPDATE compare_lanes SET state = 'kept' WHERE run_id = ? AND n = ?").run(id, n);
    }
    this.d.db.prepare('UPDATE compare_runs SET kept_lane = ? WHERE id = ?').run(n, id);
    this.keptNotice(run, n);
    const project = this.safeProject(run.project_id);
    for (const l of this.laneRows(id)) {
      if (l.n === n || l.state === 'discarded') continue;
      if (project) await this.parkLoser(project.path, l);
      else await this.parkLoser('', l);
    }
    this.d.changed?.(id);
    await this.pump();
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
    this.clearFlag(this.qKey(id, n));
    if (session && !session.archived) await this.d.sessions.archive(lane.session_id).catch(() => undefined);
    this.d.changed?.(id);
    await this.pump();
    return this.get(id);
  }

  /** Tell one lane what to change. A lane that has not started yet keeps the note for its first message. */
  async steer(id: string, n: number, text: string): Promise<CompareRun> {
    const run = this.runRow(id);
    this.requireLab(run.project_id);
    const note = text.trim();
    if (!note) throw err(T.copy.noteEmpty);
    const lane = this.lane(id, n);
    if (lane.state === 'discarded' || lane.state === 'archived') throw err(T.copy.cannotSteer);
    if (this.flag(this.qKey(id, n)) === '1') {
      this.setFlag(this.steerKey(id, n), note);
      return this.get(id);
    }
    try {
      await this.d.sessions.send(lane.session_id, { text: note, delivery: 'now' });
    } catch (e) { throw err((e as Error).message || T.copy.cannotSteer); }
    this.d.changed?.(id);
    return this.get(id);
  }

  /** Stop one lane. A queued lane is dropped and never starts. */
  async stop(id: string, n: number): Promise<CompareRun> {
    const run = this.runRow(id);
    this.requireLab(run.project_id);
    const lane = this.lane(id, n);
    if (lane.state === 'discarded') throw err(T.copy.cannotSteer);
    this.setFlag(this.haltKey(id, n), '1');
    this.clearFlag(this.qKey(id, n));
    this.inflight.delete(lane.session_id);
    if (this.d.sessions.interrupt) await this.d.sessions.interrupt(lane.session_id).catch((e: unknown) => this.d.log(`try-n-ways stop ${lane.session_id}`, e));
    this.d.changed?.(id);
    await this.pump();
    return this.get(id);
  }

  /** The same note to every lane still in the try. Working lanes take it as a queued message so the turn is not cut. */
  async note(id: string, text: string): Promise<CompareRun> {
    const run = this.runRow(id);
    this.requireLab(run.project_id);
    const note = text.trim();
    if (!note) throw err(T.copy.noteEmpty);
    this.setFlag(this.noteKey(id), note);
    for (const lane of this.laneRows(id)) {
      if (lane.state === 'discarded' || lane.state === 'archived') continue;
      if (this.flag(this.qKey(id, lane.n)) === '1' || this.flag(this.haltKey(id, lane.n)) === '1') continue;
      let status: Session['status'] | null = null;
      try { status = this.d.sessions.get(lane.session_id).status; } catch { continue; }
      const delivery = status === 'working' || status === 'needs_you' ? 'queue' : 'now';
      await this.d.sessions.send(lane.session_id, { text: note, delivery }).catch((e: unknown) => this.d.log(`try-n-ways note ${lane.session_id}`, e));
    }
    this.d.changed?.(id);
    return this.get(id);
  }

  /**
   * Bring one lane into the person's folder through the same path a worker uses, then remove the other copies and their branches.
   * A failed bring-in leaves every copy where it was. Research mode (no copy) only keeps the lane.
   */
  async pick(id: string, n: number): Promise<CompareRun> {
    const run = this.runRow(id);
    this.requireLab(run.project_id);
    const lane = this.lane(id, n);
    if (lane.state === 'discarded') throw err(T.copy.winnerGone);
    if (run.mode !== 'code' || !lane.worktree) return this.keep(id, n);
    if (this.laneBusy(lane.session_id)) {
      this.inflight.delete(lane.session_id);
      if (!this.d.sessions.interrupt) throw err(T.copy.stopFirst);
      await this.d.sessions.interrupt(lane.session_id);
      if (this.sessionBusy(lane.session_id)) throw err(T.copy.stopFirst);
    }
    if (!this.d.copies) throw err(T.copy.bringUnavailable);
    const project = this.d.projects.get(run.project_id);
    const brought = await this.d.copies.bringIn(lane.session_id, project.path);
    if (!brought.ok) throw err(brought.message);
    this.clearFlag(this.qKey(id, n));
    this.inflight.delete(lane.session_id);
    const gone = !existsSync(lane.worktree);
    this.d.db.prepare(`UPDATE compare_lanes SET state = 'kept'${gone ? ', worktree = NULL' : ''} WHERE run_id = ? AND n = ?`).run(id, n);
    this.d.db.prepare('UPDATE compare_runs SET kept_lane = ? WHERE id = ?').run(n, id);
    this.setFlag(this.bringKey(id), brought.message);
    for (const l of this.laneRows(id)) {
      if (l.n === n) continue;
      this.clearFlag(this.qKey(id, l.n));
      this.inflight.delete(l.session_id);
      if (this.sessionBusy(l.session_id) && this.d.sessions.interrupt) await this.d.sessions.interrupt(l.session_id).catch(() => undefined);
      if (this.sessionBusy(l.session_id)) continue;
      await this.dropLoser(project.path, l);
      await this.d.sessions.archive(l.session_id).catch(() => undefined);
    }
    this.d.changed?.(id);
    await this.pump();
    return this.get(id);
  }

  async archive(id: string): Promise<CompareRun> {
    const run = this.runRow(id);
    this.requireLab(run.project_id);
    this.setFlag(this.archKey(id), '1');
    this.d.changed?.(id);
    return this.get(id);
  }

  async keepRun(id: string): Promise<CompareRun> {
    const run = this.runRow(id);
    this.requireLab(run.project_id);
    this.clearFlag(this.archKey(id));
    this.d.changed?.(id);
    return this.get(id);
  }

  /** Remove old copies and leftover branches. A lane that is working or waiting is left alone. */
  async cleanup(): Promise<CompareCleanupResult> {
    return this.sweep(true);
  }

  private async saveAndRemove(projectPath: string, c: { n: number; dir: string; branch: string }): Promise<void> {
    try {
      await this.git(c.dir, ['add', '-A']);
      const dirty = (await this.git(c.dir, ['status', '--porcelain'])).trim();
      if (dirty) await this.git(c.dir, ['commit', '--no-verify', '-m', T.wipMessage]);
    } catch (e) { throw err(`Could not save the work in this copy, so it was not removed: ${(e as Error).message}`); }
    // ticket 1968: ignored files are kept first, and the removal is never forced.
    const putBack = await keepUnheld(this.git, this.d.root, c.dir).catch((e: unknown) => { throw err((e as Error).message); });
    try {
      await this.git(projectPath, ['worktree', 'remove', c.dir]);
    } catch (e) {
      putBack();
      throw e;
    }
  }

  /** Roll back copies made by a start that failed half-way (nothing of the person's is in them yet). */
  private async removeCopies(projectPath: string, made: ReadonlyArray<{ n: number; dir: string; branch: string }>, deleteBranch: boolean): Promise<void> {
    for (const c of made) {
      await this.git(projectPath, ['worktree', 'remove', '--force', c.dir]).catch(() => { rmSync(c.dir, { recursive: true, force: true }); });
      if (deleteBranch) await this.git(projectPath, ['branch', '-D', c.branch]).catch(() => undefined);
    }
    await this.git(projectPath, ['worktree', 'prune']).catch(() => undefined);
  }

  /** The mode every lane stores. Plan, a missing chat, or a throw becomes ask. Never plan. */
  private inheritedMode(sourceSessionId: string | undefined): NonNullable<Session['permissionMode']> {
    if (!sourceSessionId) return 'ask';
    try {
      const mode = this.d.sessions.get(sourceSessionId).permissionMode;
      if (!mode || mode === 'plan') return 'ask';
      return mode;
    } catch {
      return 'ask';
    }
  }

  /** The kept answer, added to the chat that started the try. An empty answer still leaves the "Kept from" line. */
  private keptNotice(run: RunRow, n: number): void {
    const src = this.flag(this.srcKey(run.id));
    if (!src || !this.d.sessions.post) return;
    const lane = this.laneRows(run.id).find((l) => l.n === n);
    if (!lane) return;
    const stored = this.flag(this.labelKey(run.id, n));
    let label = stored ?? '';
    if (!label) {
      try { label = this.d.sessions.get(lane.session_id).kind; } catch { label = 'agent'; }
    }
    const ts = this.d.now();
    this.d.sessions.post(src, {
      id: `kept-from-${run.id}-${n}`, sessionId: src, role: 'system', ts,
      parts: [{ type: 'notice', kind: 'info', title: T.copy.keptFrom(label) }],
    });
    const answer = this.d.sessions.lastAnswer(lane.session_id);
    if (!answer) return;
    this.d.sessions.post(src, {
      id: `kept-answer-${run.id}-${n}`, sessionId: src, role: 'assistant', ts,
      parts: [{ type: 'text', text: answer }],
    });
  }

  /**
   * Stop a lane that was not kept, save its copy onto its branch, and remove the copy. The branch stays.
   * A copy that cannot be saved is left on disk and the chat is still archived.
   */
  private async parkLoser(projectPath: string, lane: LaneRow): Promise<void> {
    this.setFlag(this.haltKey(lane.run_id, lane.n), '1');
    this.clearFlag(this.qKey(lane.run_id, lane.n));
    this.inflight.delete(lane.session_id);
    if (this.d.sessions.interrupt) await this.d.sessions.interrupt(lane.session_id).catch((e: unknown) => this.d.log(`try-n-ways stop ${lane.session_id}`, e));
    let removed = !lane.worktree || !existsSync(lane.worktree);
    if (!removed && lane.worktree && projectPath) {
      try {
        await this.saveAndRemove(projectPath, { n: lane.n, dir: lane.worktree, branch: lane.branch ?? '' });
        removed = true;
      } catch (e) {
        this.d.log(`try-n-ways could not save lane ${lane.n}`, e);
        removed = false;
      }
    }
    if (removed) this.d.db.prepare("UPDATE compare_lanes SET state = 'discarded', worktree = NULL WHERE run_id = ? AND n = ?").run(lane.run_id, lane.n);
    else this.d.db.prepare("UPDATE compare_lanes SET state = 'archived' WHERE run_id = ? AND n = ?").run(lane.run_id, lane.n);
    await this.d.sessions.archive(lane.session_id).catch((e: unknown) => this.d.log(`try-n-ways archive ${lane.session_id} failed`, e));
  }

  /**
   * Answers-only lanes: a safe read is allowed, a write is refused, a question follows the chat's own mode.
   * A code-mode copy returns null so its own mode applies, including Run without asking.
   * A throw from the judge is a refusal (an unreadable call may write).
   */
  answersOnlyGate(sessionId: string, tool: string, input: unknown, ctx: { cwd: string; home: string }): 'allow' | 'refuse' | 'ask' | null {
    const row = this.d.db.prepare('SELECT run_id FROM compare_lanes WHERE session_id = ?').get(sessionId) as { run_id: string } | undefined;
    if (!row) return null;
    let mode: 'code' | 'research';
    try { mode = this.runRow(row.run_id).mode; } catch { return null; }
    if (mode !== 'research') return null;
    try {
      return answersOnlyCall(judgeTool(tool, input, { cwd: ctx.cwd, home: ctx.home }));
    } catch {
      return 'refuse';
    }
  }

  private qKey(runId: string, n: number): string { return `tryways:q:${runId}:${n}`; }
  private srcKey(runId: string): string { return `tryways:src:${runId}`; }
  private labelKey(runId: string, n: number): string { return `tryways:label:${runId}:${n}`; }
  private archKey(runId: string): string { return `tryways:arch:${runId}`; }
  private installKey(runId: string): string { return `tryways:install:${runId}`; }
  private noteKey(runId: string): string { return `tryways:note:${runId}`; }
  private steerKey(runId: string, n: number): string { return `tryways:steer:${runId}:${n}`; }
  private haltKey(runId: string, n: number): string { return `tryways:halt:${runId}:${n}`; }
  private bringKey(runId: string): string { return `tryways:bring:${runId}`; }

  private flag(key: string): string | null {
    const r = this.d.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
    return r?.value ?? null;
  }

  private setFlag(key: string, value: string): void {
    this.d.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
  }

  private clearFlag(key: string): void {
    this.d.db.prepare('DELETE FROM settings WHERE key = ?').run(key);
  }

  private queuedCount(): number {
    const r = this.d.db.prepare("SELECT COUNT(*) AS c FROM settings WHERE key LIKE 'tryways:q:%' AND value = '1'").get() as { c: number };
    return r.c;
  }

  /** Working, waiting, or a launch that has not finished its first send. Idle and done do not hold a slot. */
  private liveSlots(): number {
    let n = 0;
    for (const id of [...this.running]) {
      if (this.inflight.has(id)) { n++; continue; }
      if (this.sessionBusy(id)) n++;
      else this.running.delete(id);
    }
    return n;
  }

  private sessionBusy(sessionId: string): boolean {
    try {
      const s = this.d.sessions.get(sessionId);
      return s.status === 'working' || s.status === 'needs_you';
    } catch { return false; }
  }

  private laneBusy(sessionId: string): boolean {
    return this.inflight.has(sessionId) || this.sessionBusy(sessionId);
  }

  /** Slots already taken, plus launches a start has claimed but not placed yet. */
  private slotsUsed(): number { return this.liveSlots() + this.heldLaunch; }

  private claim(total: number): { launch: number } {
    const live = this.liveSlots();
    const waiting = this.queuedCount();
    const launchRoom = Math.max(0, T.caps.lanesAtOnce - live - this.heldLaunch);
    const queueRoom = Math.max(0, T.caps.queueMax - waiting - this.heldQueue);
    if (total > launchRoom + queueRoom) throw err(T.copy.capFull(live + this.heldLaunch, waiting + this.heldQueue));
    const launch = Math.min(total, launchRoom, this.d.roomFor?.() ?? total);
    this.heldLaunch += launch;
    this.heldQueue += total - launch;
    return { launch };
  }

  private safeProject(id: string): Project | null {
    try { return this.d.projects.get(id); } catch { return null; }
  }

  /** Dev and test commands from the person's folder, not from a lane copy. */
  private projectCommands(projectPath: string): { dev: string | null; test: string | null } {
    try {
      const raw = readFileSync(join(projectPath, 'package.json'), 'utf8');
      const locks = ['pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb', 'package-lock.json'].filter((name) => existsSync(join(projectPath, name)));
      return commandsFromPackage(JSON.parse(raw) as unknown, runnerFromLocks(locks));
    } catch { return { dev: null, test: null }; }
  }

  /** ticket 1919: the lanes running or claimed now, for the machine-wide count. */
  runningAgents(): Array<string | null> {
    this.liveSlots(); // drops the ones that have ended
    return [...this.running, ...Array.from({ length: this.heldLaunch }, () => null)];
  }

  /** Start waiting lanes if there is room now (called when room may have opened). */
  async pump(): Promise<void> {
    if (this.pumping) { this.pumpAgain = true; return; }
    this.pumping = true;
    try {
      do {
        this.pumpAgain = false;
        while (this.slotsUsed() < T.caps.lanesAtOnce && (this.d.roomFor?.() ?? 1) > 0) {
          const next = this.oldestQueued();
          if (!next) break;
          this.clearFlag(this.qKey(next.run_id, next.n));
          this.running.add(next.session_id);
          this.inflight.add(next.session_id);
          const task = this.runRow(next.run_id).task;
          void this.launchLane(next.run_id, next, task).finally(() => { this.inflight.delete(next.session_id); void this.pump(); }).catch((e: unknown) => this.d.log(`try-n-ways lane ${next.n} failed to start`, e));
        }
      } while (this.pumpAgain);
    } finally { this.pumping = false; }
  }

  private oldestQueued(): LaneRow | null {
    return (this.d.db.prepare(
      `SELECT l.* FROM compare_lanes l
       JOIN settings s ON s.key = 'tryways:q:' || l.run_id || ':' || l.n AND s.value = '1'
       JOIN compare_runs r ON r.id = l.run_id
       WHERE l.state = 'active'
         AND NOT EXISTS (SELECT 1 FROM settings h WHERE h.key = 'tryways:halt:' || l.run_id || ':' || l.n)
       ORDER BY r.created_at ASC, l.n ASC LIMIT 1`).get() ?? null) as LaneRow | null;
  }

  /** Remove a loser's copy and its branch. A copy that cannot be saved is left in place, branch and all. */
  private async dropLoser(projectPath: string, lane: LaneRow): Promise<void> {
    if (lane.worktree && existsSync(lane.worktree)) {
      let removed = false;
      if (this.d.copies) {
        try { await this.d.copies.remove(lane.session_id); removed = true; } catch { removed = false; }
      }
      if (!removed) {
        try { await this.saveAndRemove(projectPath, { n: lane.n, dir: lane.worktree, branch: lane.branch ?? '' }); removed = true; }
        catch { return; }
      }
    }
    this.d.db.prepare("UPDATE compare_lanes SET state = 'discarded', worktree = NULL WHERE run_id = ? AND n = ?").run(lane.run_id, lane.n);
    if (lane.branch) await this.deleteBranch(projectPath, lane.branch);
  }

  private async deleteBranch(projectPath: string, branch: string): Promise<boolean> {
    try { await this.git(projectPath, ['branch', '-D', branch]); return true; } catch { return false; }
  }

  /** `-d`: git refuses when the branch holds work that is nowhere else, so an automatic clean-up never loses any. */
  private async deleteMergedBranch(projectPath: string, branch: string): Promise<boolean> {
    try { await this.git(projectPath, ['branch', '-d', branch]); return true; } catch { return false; }
  }

  /**
   * Newest `keepRuns` tries stay. Older ones are archived and lose their copies; a branch goes only when its work is already merged.
   * Clean up does the same for discarded lanes of any age. A working or waiting lane is never touched, and neither is a branch with no
   * lane row here (the other install may have made it).
   */
  private async sweep(aggressive: boolean): Promise<CompareCleanupResult> {
    const runs = this.d.db.prepare('SELECT * FROM compare_runs ORDER BY created_at DESC').all() as RunRow[];
    const out: CompareCleanupResult = { branches: 0, copies: 0, archived: 0 };
    if (runs.length === 0) return out;
    const keep = new Set(runs.slice(0, T.cleanup.keepRuns).map((r) => r.id));
    const paths = new Set<string>();
    for (const run of runs) {
      const project = this.safeProject(run.project_id);
      if (project) paths.add(project.path);
      const lanes = this.laneRows(run.id);
      const busy = lanes.some((l) => this.laneBusy(l.session_id));
      const aged = !keep.has(run.id);
      if (aged && !busy && this.flag(this.archKey(run.id)) !== '1') {
        this.setFlag(this.archKey(run.id), '1');
        out.archived++;
      }
      if (!project) continue;
      if (busy && !aggressive) continue;
      for (const lane of lanes) {
        if (this.laneBusy(lane.session_id)) continue;
        if (lane.state === 'kept') {
          if (aged && lane.worktree && existsSync(lane.worktree)) {
            try {
              await this.saveAndRemove(project.path, { n: lane.n, dir: lane.worktree, branch: lane.branch ?? '' });
              this.d.db.prepare('UPDATE compare_lanes SET worktree = NULL WHERE run_id = ? AND n = ?').run(run.id, lane.n);
              out.copies++;
            } catch { /* unsaved work stays */ }
          }
          continue;
        }
        const dropBranch = aged || (aggressive && lane.state === 'discarded');
        if (!dropBranch) continue;
        if (lane.worktree && existsSync(lane.worktree)) {
          try { await this.saveAndRemove(project.path, { n: lane.n, dir: lane.worktree, branch: lane.branch ?? '' }); out.copies++; }
          catch { continue; }
          this.d.db.prepare("UPDATE compare_lanes SET state = 'discarded', worktree = NULL WHERE run_id = ? AND n = ?").run(run.id, lane.n);
        } else if (lane.worktree) {
          this.d.db.prepare('UPDATE compare_lanes SET worktree = NULL WHERE run_id = ? AND n = ?').run(run.id, lane.n);
        }
        this.clearFlag(this.qKey(run.id, lane.n));
        if (lane.branch && await this.deleteMergedBranch(project.path, lane.branch)) out.branches++;
      }
    }
    for (const path of paths) {
      await this.git(path, ['worktree', 'prune']).catch(() => undefined);
    }
    return out;
  }
}

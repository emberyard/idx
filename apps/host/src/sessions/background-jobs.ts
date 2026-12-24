import { execFile } from 'node:child_process';
import { closeSync, fstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, resolve } from 'node:path';
import { zoneOf } from '@idx/protocol/approvals';
import { BACKGROUND_JOBS, WORKFLOW_ROWS } from '@idx/protocol/config';
import { MASTER_CHAT } from '@idx/protocol/config-master';
import { serviceName, type ServiceName } from '@idx/protocol/service-name';
import { detectDetached, endlessJob, jobCpuPercent, jobTitleFrom, nextCpuQuiet, logLines, parseJobCpu, plainCommand, selfMatchingPgrep, tailLines, type JobCpuRow } from '@idx/protocol/jobs';
import type { Message, Part } from '@idx/protocol/schemas';
import type { LedgerJob } from './job-ledger.js';
import { SECRET_MARK } from '@idx/protocol/secret-mask';

type TaskPart = Extract<Part, { type: 'task' }>;

/** One line of `ps -axo pid=,etime=,args=`. */
export interface ProcRow { pid: number; pgid: number; elapsedMs: number; args: string }

export interface BackgroundJobsDeps {
  now(): number;
  /** Store a message row and send it to the windows (upsert by id). */
  put(sessionId: string, message: Message): void;
  /** The chat's folder (its project's path): where its shell commands start. */
  folder(sessionId: string): string | undefined;
  /** A stored message (the task row a tail or a stop names). */
  getMessage(id: string): Message | undefined;
  /** The newest messages of a chat (to find the tool result naming an SDK task's output file). */
  recentMessages(sessionId: string): readonly Message[];
  /**
   * IDX-403: a background job ended. `outcome`: completed / failed (the agent reported it), ended (a detached job's process is gone, its
   * exit code unknown), stopped (by the person or the agent).
   */
  onEnded(sessionId: string, task: TaskPart, outcome: 'completed' | 'failed' | 'stopped' | 'ended'): void;
  log(msg: string): void;
  /** IDX-699: the set of running background jobs changed (the keep-awake count). */
  changed?: (() => void) | undefined;
  /** IDX-1644: the SDK tasks (helpers and background shells) of one chat changed. */
  sdkChanged?: ((sessionId: string) => void) | undefined;
  /** IDX-1644: at launch a detached job of a chat was found again: `running` (its process survived) or `cut` (it died with the restart). */
  adopted?: ((sessionId: string, task: { name: string; startedAt: number | null }, state: 'cut' | 'running') => void) | undefined;
  /** IDX-699: whether the chat's CLI process is running (a job reported by a CLI that has gone is not counted). */
  isLive?: ((sessionId: string) => boolean) | undefined;
  /** IDX-732 P5: the job history (started / ended / watched again), kept across restarts. Optional so older wiring and tests compile. */
  history?: { jobStart(j: { id: string; sessionId: string; kind: 'sdk' | 'detached'; taskType: string | null; at: number; stuck: 'self-match' | null }): void; jobEnd(id: string, outcome: 'completed' | 'failed' | 'stopped' | 'ended', at: number): void; jobResume(id: string): void } | undefined;
  /** IDX-566: the record of detached jobs (always on in the app; absent only in tests of the older pid-only watch). */
  ledger?: {
    record(j: Omit<LedgerJob, 'status' | 'endedAt' | 'endReason' | 'lastOutput'>): void;
    get(id: string): LedgerJob | undefined;
    finish(id: string, status: 'ended' | 'stopped', at: number, reason: string | null, lastOutput: string | null): void;
    prune?(before: number): number;
  } | undefined;
  home?: string | undefined;
  /** Seams for tests: process checks, the process list, file reads, signals and the clock. */
  alive?: ((pid: number) => boolean) | undefined;
  ps?: (() => Promise<ProcRow[]>) | undefined;
  /** IDX-758: one `ps` of pid, process group and %cpu for the poll. Absent = the real `ps`. */
  psCpu?: (() => Promise<JobCpuRow[]>) | undefined;
  readTail?: ((path: string, bytes: number) => string | null) | undefined;
  realpath?: ((path: string) => string) | undefined;
  /** Signal one job: `group` = its whole process group (only when the job leads its own group), else just the pid. */
  kill?: ((target: { pid: number; group: boolean }) => void) | undefined;
  setInterval?: ((fn: () => void, ms: number) => unknown) | undefined;
  clearInterval?: ((t: unknown) => void) | undefined;
}

/** IDX-1604: one background job or helper as the watcher holds it. */
export interface JobSnap { id: string; sessionId: string; kind: 'sdk' | 'detached'; helper: boolean; name: string; startedAt: number | null; seenAt: number | null; pid: number | null; proven: boolean; tokens: number | null; endless?: boolean | undefined; /** ticket 1919: what the command is, when it says (a preview server can be stopped in one go). */ role?: ServiceName['role'] | undefined }

/** `[[dd-]hh:]mm:ss` (ps etime) in ms. */
export function etimeMs(s: string): number {
  const m = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/.exec(s.trim());
  if (!m) return NaN;
  const [day, hour, minute, second] = BACKGROUND_JOBS.etimeUnitsMs;
  return Number(m[1] ?? 0) * day! + Number(m[2] ?? 0) * hour! + Number(m[3]) * minute! + Number(m[4]) * second!;
}

export function parsePs(text: string): ProcRow[] {
  const out: ProcRow[] = [];
  for (const line of text.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line);
    if (!m) continue;
    const elapsedMs = etimeMs(m[3]!);
    if (Number.isFinite(elapsedMs)) out.push({ pid: Number(m[1]), pgid: Number(m[2]), elapsedMs, args: m[4]! });
  }
  return out;
}

const realPs = (): Promise<ProcRow[]> => new Promise((done) => {
  execFile('/bin/ps', ['-axo', 'pid=,pgid=,etime=,args='], { timeout: BACKGROUND_JOBS.psTimeoutMs, maxBuffer: BACKGROUND_JOBS.psMaxBytes }, (err, stdout) => done(err ? [] : parsePs(stdout)));
});
/** IDX-758: one process list for every watched job. `%cpu` is the system's own recent average, not a new timer. */
const realPsCpu = (): Promise<JobCpuRow[]> => new Promise((done) => {
  execFile('/bin/ps', ['-axo', 'pid=,pgid=,pcpu='], { timeout: BACKGROUND_JOBS.psTimeoutMs, maxBuffer: BACKGROUND_JOBS.psMaxBytes }, (err, stdout) => done(err ? [] : parseJobCpu(stdout)));
});
const realAlive = (pid: number): boolean => {
  try { process.kill(pid, 0); return true; } catch (err) { return (err as NodeJS.ErrnoException).code === 'EPERM'; }
};
function realReadTail(path: string, bytes: number): string | null {
  let fd: number | undefined;
  try {
    fd = openSync(path, 'r');
    const st = fstatSync(fd);
    if (!st.isFile()) return null;
    const len = Math.min(bytes, st.size);
    const buf = Buffer.alloc(len);
    readSync(fd, buf, 0, len, st.size - len);
    return buf.toString('utf8');
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/** IDX-1861: the last guard before a signal. Pid 0 is our own process group, -1 is every process: neither is ever a job. */
export function signalJob(t: { pid: number; group: boolean }, kill: (pid: number, signal: NodeJS.Signals) => void = (pid, signal) => { process.kill(pid, signal); }): void {
  if (!isJobPid(t.pid)) throw new Error(`refusing to signal pid ${t.pid}`);
  kill(t.group ? -t.pid : t.pid, 'SIGTERM');
}
const isJobPid = (pid: number): boolean => Number.isInteger(pid) && pid > 1;
/**
 * IDX-1861: a process that was already running before the job's call cannot be the job (within the window `match` allows). No known job
 * start = no verdict.
 */
function olderThanJob(startedAt: number | undefined, procStartedAt: number): boolean {
  return startedAt !== undefined && procStartedAt < startedAt - BACKGROUND_JOBS.matchWindowMs;
}
/** The process list row is the recorded process: same start time (within the tolerance), else the same program words. Never decided by pid alone. */
function sameProcess(rec: LedgerJob, row: ProcRow, now: number): boolean {
  return rec.procStartedAt !== null
    ? Math.abs((now - row.elapsedMs) - rec.procStartedAt) <= BACKGROUND_JOBS.survive.startToleranceMs
    : signature(rec.command).every((w) => row.args.split(/\s+/).map(base).includes(w));
}

const base = (p: string): string => p.split('/').filter(Boolean).pop() ?? p;
/** The words a process list line must hold to be this job: its program and its first argument, by base name. */
function signature(command: string): string[] {
  return plainCommand(command).split(/\s+/).filter((w) => w !== '' && !w.startsWith('-') && !w.includes(SECRET_MARK)).slice(0, 2).map(base);
}

/** The SDK's "Output is being written to: <path>" line in the tool result that started a task. */
const outputLine = /Output is being written to: (\S+?)\.?(\s|$)/;

interface Watched { sessionId: string; messageId: string; pid: number }
interface Pending { sessionId: string; command: string; ts: number; /** IDX-1404: the call's own sentence. */ purpose?: string }

/**
 * IDX-398 / IDX-399 / IDX-403 (host side): background jobs beyond the SDK's own task events.
 *  - Detached jobs: a shell call (any CLI) whose command sent something to the background with `&` gets a task row of its own
 *    (`job:<toolUseId>:<n>`, type `detached_shell`), watched by pid until its process is gone, then marked ended (exit code unknown).
 *  - Tail: the last lines of a running job's output file, read only in the project or a scratch folder (never a credential path).
 *  - Ends: every background job that ends (SDK task or detached) is reported once to `onEnded` (attention, IDX-403).
 */
export class BackgroundJobs {
  private readonly pending = new Map<string, Pending>();
  private readonly watched = new Map<string, Watched>();
  /** Last status seen per SDK task (so only a running -> ended edge counts, never a replayed history row). */
  private readonly lastStatus = new Map<string, TaskPart['status']>();
  /** IDX-699: SDK background tasks seen running (task id -> chat), until a row says otherwise. */
  private readonly sdkRunning = new Map<string, string>();
  /** IDX-1587: when each SDK task was last seen running (its record is the only proof; there is no process to look at). */
  private readonly sdkSeenAt = new Map<string, number>();
  /** IDX-1604: what the running list needs to name an SDK task (kept while it runs, dropped with it). */
  private readonly sdkInfo = new Map<string, { name: string; startedAt: number; taskType: string; tokens: number | null; endless: boolean; role?: ServiceName['role'] | undefined }>();
  /** IDX-1883: the command of each shell call the SDK runs in the background (by tool-use id), to know a job that never ends. */
  private readonly sdkCommands = new Map<string, string>();
  private timer: unknown = null;
  private ticking = false;
  /** IDX-758: latest processor sample per task id, taken on the liveness poll. */
  private readonly cpu = new Map<string, { pct: number; quietSince: number | null }>();
  private sampling = false;

  constructor(private readonly d: BackgroundJobsDeps) {}

  private get home(): string { return this.d.home ?? homedir(); }

  /** Every stored message of a chat passes through here (after it is stored). */
  observe(sessionId: string, m: Message): void {
    for (const p of m.parts) {
      if (p.type === 'tool_use' && BACKGROUND_JOBS.shellTools.includes(p.name)) {
        const input = (p.input ?? {}) as { command?: unknown; run_in_background?: unknown; description?: unknown };
        // The SDK tracks run_in_background itself (task events); only a command it does not track is ours.
        const purpose = typeof input.description === 'string' && input.description.trim() !== '' ? input.description.trim() : undefined;
        if (typeof input.command === 'string' && input.run_in_background === true) this.sdkCommands.set(p.id, input.command);
        if (typeof input.command === 'string' && input.run_in_background !== true && /&/.test(input.command)) this.pending.set(p.id, { sessionId, command: input.command, ts: m.ts, ...(purpose ? { purpose } : {}) });
      } else if (p.type === 'tool_result' && this.pending.has(p.id)) {
        const call = this.pending.get(p.id)!;
        this.pending.delete(p.id);
        if (p.isError !== true) void this.started(call, p.id, typeof p.output === 'string' ? p.output : '');
      } else if (p.type === 'task' && !p.detached) {
        if (p.background && p.status === 'running') {
          this.sdkSeenAt.set(p.taskId, this.d.now());
          const role = serviceName(this.sdkCommands.get(p.toolUseId ?? '') ?? '', null)?.role;
          this.sdkInfo.set(p.taskId, { ...(role ? { role } : {}), name: p.purpose ?? plainCommand(p.description), startedAt: p.startedAt ?? this.d.now(), taskType: p.taskType, tokens: p.tokens ?? null, endless: p.persistent === true || p.taskType !== 'local_agent' && endlessJob(this.sdkCommands.get(p.toolUseId ?? '') ?? p.description) !== null });
          if (!this.sdkRunning.has(p.taskId)) {
            this.sdkRunning.set(p.taskId, sessionId); this.d.changed?.(); this.d.sdkChanged?.(sessionId);
            if (p.taskType !== 'local_agent') this.d.history?.jobStart({ id: p.taskId, sessionId, kind: 'sdk', taskType: p.taskType, at: p.startedAt ?? this.d.now(), stuck: selfMatchingPgrep(p.description) === null ? null : 'self-match' });
          }
        }
        else if (this.sdkRunning.delete(p.taskId)) { this.sdkSeenAt.delete(p.taskId); this.sdkInfo.delete(p.taskId); this.d.changed?.(); this.d.sdkChanged?.(sessionId); }
        const prev = this.lastStatus.get(p.taskId);
        this.lastStatus.set(p.taskId, p.status);
        if (prev === 'running' && p.status !== 'running' && p.background && p.taskType !== 'local_agent') {
          const outcome = p.status === 'failed' ? 'failed' : p.status === 'stopped' ? 'stopped' : 'completed';
          this.d.history?.jobEnd(p.taskId, outcome, this.d.now());
          this.d.onEnded(sessionId, p, outcome);
        }
      }
    }
  }

  /**
   * IDX-699: background jobs running now: SDK tasks reported running by a chat whose CLI is still up, and detached jobs whose process
   * IDX watches. Sub-agents of the running turn are not counted here (the turn itself is Working).
   */
  runningCount(): number {
    let n = this.watched.size;
    for (const sid of this.sdkRunning.values()) if (this.d.isLive?.(sid) ?? true) n += 1;
    return n;
  }

  /**
   * Background jobs per chat, split by what can be proven (IDX-1587). `live`: a detached job whose process exists now, or an SDK task seen active
   * within `MASTER_CHAT.unconfirmedJobMs` on a chat whose CLI is up. `leftover`: a record nothing confirms (pid gone before the next pass, or an
   * SDK task not seen for a while). `stale`: no sign of life for `MASTER_CHAT.staleAfterMs`. Only `live` may make a chat Working.
   */
  runningBySession(): Map<string, { live: number; leftover: number; stale: number; helpers: number }> {
    const out = new Map<string, { live: number; leftover: number; stale: number; helpers: number }>();
    const bump = (sid: string, k: 'live' | 'leftover' | 'stale', helper = false): void => {
      const c = out.get(sid) ?? { live: 0, leftover: 0, stale: 0, helpers: 0 };
      c[k] += 1;
      // IDX-1620: a live sub-agent (the SDK's local_agent task) is a HELPER, not a job: `live` still includes it, `helpers` says how many of them it is.
      if (helper && k === 'live') c.helpers += 1;
      out.set(sid, c);
    };
    const now = this.d.now();
    for (const w of this.watched.values()) bump(w.sessionId, this.alive(w.pid) ? 'live' : 'leftover');
    for (const [taskId, sid] of this.sdkRunning) {
      if (!(this.d.isLive?.(sid) ?? true)) continue;
      const age = now - (this.sdkSeenAt.get(taskId) ?? now);
      bump(sid, age > MASTER_CHAT.staleAfterMs ? 'stale' : age > MASTER_CHAT.unconfirmedJobMs ? 'leftover' : 'live', this.sdkInfo.get(taskId)?.taskType === 'local_agent');
    }
    return out;
  }

  /** IDX-1838: jobs and helpers that run inside an agent's own process right now, so they end when the engine does (a detached job is not one). */
  endingWithAgent(): number {
    const now = this.d.now();
    return [...this.sdkRunning].filter(([taskId, sid]) => (this.d.isLive?.(sid) ?? true) && now - (this.sdkSeenAt.get(taskId) ?? now) <= MASTER_CHAT.unconfirmedJobMs).length;
  }

  /** ticket 1921: the running background agents and workflows of one chat: what a Stop of everything must end. */
  agentTasks(sessionId: string): string[] {
    return [...this.sdkRunning].filter(([taskId, sid]) => sid === sessionId && ['local_agent', WORKFLOW_ROWS.taskType as string].includes(this.sdkInfo.get(taskId)?.taskType ?? '')).map(([taskId]) => taskId);
  }

  /**
   * IDX-1604: every background job and helper this watcher holds, for the running list. Synchronous and bounded by what is running; nothing is
   * read from disk. `proven`: a detached job whose pid exists now, or an SDK task seen active lately on a chat whose CLI is up. Anything else is a
   * record only (a leftover).
   */
  snapshot(): JobSnap[] {
    const out: JobSnap[] = [];
    const now = this.d.now();
    for (const w of this.watched.values()) {
      const t = this.taskOf(w.messageId);
      const role = t ? serviceName(t.description, null)?.role : undefined;
      out.push({ ...(role ? { role } : {}), id: t?.taskId ?? w.messageId, sessionId: w.sessionId, kind: 'detached', helper: false, name: t ? (t.purpose ?? plainCommand(t.description)) : w.messageId, startedAt: t?.startedAt ?? null, seenAt: null, pid: w.pid, proven: this.alive(w.pid), tokens: null, endless: t !== undefined && endlessJob(t.description) !== null });
    }
    for (const [taskId, sid] of this.sdkRunning) {
      const info = this.sdkInfo.get(taskId);
      const seen = this.sdkSeenAt.get(taskId) ?? null;
      const proven = (this.d.isLive?.(sid) ?? true) && seen !== null && now - seen <= MASTER_CHAT.unconfirmedJobMs;
      out.push({ id: taskId, sessionId: sid, kind: 'sdk', helper: info?.taskType === 'local_agent', name: info?.name ?? taskId, startedAt: info?.startedAt ?? null, seenAt: seen, pid: null, proven, tokens: info?.tokens ?? null, endless: info?.endless === true, ...(info?.role ? { role: info.role } : {}) });
    }
    return out;
  }

  /**
   * IDX-1604: remove a stale record (an SDK task a chat no longer proves, or a detached job whose process is gone). Never signals a process: a
   * detached job whose pid is alive is refused. True = a record was removed.
   */
  clearRecord(taskId: string): boolean {
    const w = [...this.watched.values()].find((x) => this.taskOf(x.messageId)?.taskId === taskId);
    if (w) {
      if (this.alive(w.pid)) return false;
      this.tick();
      return true;
    }
    if (!this.sdkRunning.has(taskId)) return false;
    this.sdkRunning.delete(taskId); this.sdkSeenAt.delete(taskId); this.sdkInfo.delete(taskId);
    this.d.changed?.();
    return true;
  }

  /** A detached job's row from its shell call. */
  private async started(call: Pending, toolUseId: string, output: string): Promise<void> {
    const jobs = detectDetached(call.command, output);
    const folder = this.d.folder(call.sessionId);
    for (const [i, job] of jobs.entries()) {
      const taskId = `detached-${toolUseId}-${i}`;
      const messageId = `${BACKGROUND_JOBS.messagePrefix}${toolUseId}:${i}`;
      const logPath = job.logPath && folder ? this.resolvePath(job.dir ? this.resolvePath(folder, job.dir) : folder, job.logPath) : undefined;
      let pid = job.pid !== undefined && this.alive(job.pid) ? job.pid : undefined;
      // IDX-1861: a printed number naming a process that is older than the call is not this job. An unreadable list gives no verdict.
      if (pid !== undefined) {
        const rows = await (this.d.ps ?? realPs)().catch(() => [] as ProcRow[]);
        const row = rows.find((r) => r.pid === pid);
        if (rows.length > 0 && (!row || olderThanJob(call.ts, this.d.now() - row.elapsedMs))) pid = undefined;
      }
      if (pid === undefined && job.pid === undefined) pid = await this.match(job.command, call.ts);
      const part: TaskPart = {
        type: 'task', taskId, toolUseId, taskType: BACKGROUND_JOBS.taskType, description: job.command,
        // IDX-1404: one job per call keeps the call's sentence; several jobs from one line are told apart by their commands.
        ...(call.purpose && jobs.length === 1 ? { purpose: call.purpose } : {}),
        status: pid === undefined ? 'completed' : 'running', background: true, startedAt: call.ts, detached: true,
        ...(pid !== undefined ? { pid } : { endedAt: this.d.now(), exitUnknown: true }),
        ...(logPath ? { outputFile: logPath } : {}),
      };
      this.d.put(call.sessionId, { id: messageId, sessionId: call.sessionId, role: 'system', parts: [part], ts: this.d.now() });
      if (pid !== undefined) await this.record(taskId, messageId, call, job.command, pid, folder, logPath);
      this.d.history?.jobStart({ id: taskId, sessionId: call.sessionId, kind: 'detached', taskType: BACKGROUND_JOBS.taskType, at: call.ts, stuck: selfMatchingPgrep(job.command) === null ? null : 'self-match' });
      if (pid === undefined) this.ended(call.sessionId, part, messageId);
      else this.watch({ sessionId: call.sessionId, messageId, pid });
    }
  }

  private survives(_sessionId: string): boolean { return this.d.ledger !== undefined; }

  /** IDX-566: write the job's record (with the process's own start time, so a later program on the same pid is told apart). */
  private async record(taskId: string, messageId: string, call: Pending, command: string, pid: number, folder: string | undefined, logPath: string | undefined): Promise<void> {
    if (!this.survives(call.sessionId)) return;
    try {
      const rows = await (this.d.ps ?? realPs)().catch(() => [] as ProcRow[]);
      const row = rows.find((r) => r.pid === pid);
      this.d.ledger!.record({ id: taskId, sessionId: call.sessionId, messageId, pid, command, cwd: folder ?? null, logPath: logPath ?? null, startedAt: call.ts, procStartedAt: row ? this.d.now() - row.elapsedMs : null, pgid: row?.pgid ?? null });
    } catch (err) { this.d.log(`record background job ${taskId}: ${String(err)}`); }
  }

  /** A path as the command wrote it, from the chat's folder (`~` = home). */
  private resolvePath(folder: string, p: string): string {
    const expanded = p.replace(/^~(?=\/|$)/, this.home).replace(/^\$HOME(?=\/|$)/, this.home);
    return isAbsolute(expanded) ? resolve(expanded) : resolve(folder, expanded);
  }

  /** The process a command started, when its pid was not printed: same program and first argument, started around the call. */
  private async match(command: string, callTs: number): Promise<number | undefined> {
    const want = signature(command);
    if (want.length === 0) return undefined;
    const rows = await (this.d.ps ?? realPs)().catch(() => [] as ProcRow[]);
    const now = this.d.now();
    const hits = rows.filter((r) => {
      if (!isJobPid(r.pid) || r.pid === process.pid) return false;
      const started = now - r.elapsedMs;
      if (started < callTs - BACKGROUND_JOBS.matchWindowMs) return false;
      const words = r.args.split(/\s+/).map(base);
      return want.every((w) => words.includes(w));
    });
    return hits.sort((a, b) => a.elapsedMs - b.elapsedMs)[0]?.pid;
  }

  private alive(pid: number): boolean { return isJobPid(pid) && (this.d.alive ?? realAlive)(pid); }

  private watch(w: Watched): void {
    if (!isJobPid(w.pid)) return;
    this.watched.set(w.messageId, w);
    this.d.changed?.();
    if (this.timer !== null) return;
    this.timer = (this.d.setInterval ?? ((fn: () => void, ms: number) => { const t = setInterval(fn, ms); t.unref?.(); return t; }))(() => this.tick(), BACKGROUND_JOBS.pollMs);
  }

  /** One liveness pass over every watched detached job (tests call it directly). The processor sample is the same pass, not a second timer. */
  tick(): void {
    if (this.ticking) return;
    this.ticking = true;
    try {
      for (const w of [...this.watched.values()]) {
        if (this.alive(w.pid)) continue;
        this.watched.delete(w.messageId);
        this.d.changed?.();
        const m = this.d.getMessage(w.messageId);
        const t = m?.parts.find((p): p is TaskPart => p.type === 'task');
        if (t) this.cpu.delete(t.taskId);
        if (!m || !t || t.status !== 'running') continue;
        const part: TaskPart = { ...t, status: 'completed', endedAt: this.d.now(), exitUnknown: true };
        this.d.put(w.sessionId, { ...m, parts: [part] });
        this.ended(w.sessionId, part, w.messageId);
      }
      void this.sampleCpu();
    } finally {
      this.ticking = false;
      if (this.watched.size === 0 && this.timer !== null) { (this.d.clearInterval ?? ((t: unknown) => clearInterval(t as ReturnType<typeof setInterval>)))(this.timer); this.timer = null; }
    }
  }

  /** IDX-758: one `ps` for every job this poll still watches. A missing pid is left without a sample (silence alone does not flag it). */
  private async sampleCpu(): Promise<void> {
    if (this.sampling || this.watched.size === 0) return;
    this.sampling = true;
    try {
      const rows = await (this.d.psCpu ?? realPsCpu)();
      const now = this.d.now();
      const live = new Set<string>();
      for (const w of this.watched.values()) {
        const task = this.taskOf(w.messageId);
        if (!task) continue;
        const pct = jobCpuPercent(w.pid, rows);
        if (pct === null) continue;
        live.add(task.taskId);
        const prev = this.cpu.get(task.taskId);
        this.cpu.set(task.taskId, { pct, quietSince: nextCpuQuiet(prev?.quietSince, pct, now) });
      }
      for (const id of this.cpu.keys()) if (!live.has(id)) this.cpu.delete(id);
    } catch (err) {
      this.d.log(`job cpu sample: ${String(err)}`);
    } finally {
      this.sampling = false;
    }
  }

  /**
   * IDX-1627: change one task row (its status, error or `needsYou` mark) in the chat it belongs to. Nothing when the row is not among the
   * newest messages (only a job that just ended is ever changed here).
   */
  stamp(sessionId: string, taskId: string, patch: Partial<TaskPart>): boolean {
    for (const m of this.d.recentMessages(sessionId)) {
      if (!m.parts.some((p) => p.type === 'task' && p.taskId === taskId)) continue;
      this.d.put(sessionId, { ...m, parts: m.parts.map((p) => (p.type === 'task' && p.taskId === taskId ? { ...p, ...patch } : p)) });
      return true;
    }
    return false;
  }

  /** IDX-1627: the plain name of a job, from the call that started it (never a word of its output). */
  nameOf(sessionId: string, task: TaskPart): string {
    const messages = this.d.recentMessages(sessionId);
    return jobTitleFrom(task, (toolUseId) => {
      for (let i = messages.length - 1; i >= 0; i--) for (const p of messages[i]!.parts) if (p.type === 'tool_use' && p.id === toolUseId) return p.input;
      return undefined;
    });
  }

  /** The quiet row that says a detached job ended (its exit code is not known), and the attention report. */
  private ended(sessionId: string, part: TaskPart, messageId: string, reason?: string): void {
    const name = part.purpose ?? plainCommand(part.description);
    this.d.history?.jobEnd(part.taskId, 'ended', this.d.now());
    let detail: string = BACKGROUND_JOBS.copy.endedDetail;
    if (this.survives(sessionId)) {
      // IDX-566: the last output is kept with the record and shown with the quiet row.
      const last = this.lastOutput(sessionId, part.outputFile);
      this.d.ledger!.finish(part.taskId, 'ended', this.d.now(), reason ?? null, last.length > 0 ? last.join('\n') : null);
      if (reason) detail += ` ${reason}`;
      if (last.length > 0) detail += ` ${BACKGROUND_JOBS.survive.copy.lastOutput(last)}`;
    }
    this.d.put(sessionId, {
      id: `job-ended:${messageId}`, sessionId, role: 'system', ts: this.d.now(),
      parts: [{ type: 'notice', kind: 'task_done', taskId: part.taskId, title: BACKGROUND_JOBS.copy.ended(name), detail, tone: 'info' }],
    });
    this.d.onEnded(sessionId, part, 'ended');
  }

  /** Host start: detached jobs a previous host watched are watched again (their processes outlive IDX). */
  adopt(rows: readonly Message[]): Promise<void> {
    if (this.d.ledger !== undefined && rows.some((m) => this.survives(m.sessionId))) return this.adoptRecorded(rows);
    for (const m of rows) {
      const t = m.parts.find((p): p is TaskPart => p.type === 'task');
      if (!t || !t.detached || t.status !== 'running' || t.pid === undefined) continue;
      if (!isJobPid(t.pid)) { this.finishGone(m, t, BACKGROUND_JOBS.survive.copy.wrongProcess, true); continue; }
      this.d.history?.jobResume(t.taskId);
      this.watch({ sessionId: m.sessionId, messageId: m.id, pid: t.pid });
    }
    if (this.watched.size > 0) this.tick();
    return Promise.resolve();
  }

  /**
   * IDX-566 (Labs On): a job with a record is watched again only when its process is still the same one (same start time, else the same
   * program words); a gone process, or a pid now used by another program, ends the job with its last output. Nothing is ever signalled.
   * A job without a record (started before the switch) and a process list that could not be read fall back to the pid-only watch.
   */
  private async adoptRecorded(rows: readonly Message[]): Promise<void> {
    const ps = await (this.d.ps ?? realPs)().catch(() => [] as ProcRow[]);
    const now = this.d.now();
    try { this.d.ledger!.prune?.(now - BACKGROUND_JOBS.survive.keepFinishedDays * BACKGROUND_JOBS.etimeUnitsMs[0]!); } catch (err) { this.d.log(`prune background jobs: ${String(err)}`); }
    for (const m of rows) {
      const t = m.parts.find((p): p is TaskPart => p.type === 'task');
      if (!t || !t.detached || t.status !== 'running' || t.pid === undefined) continue;
      const rec = this.d.ledger!.get(t.taskId);
      const row = ps.find((r) => r.pid === t.pid);
      // IDX-1861: rows stored before the pid rule: a start time that does not fit the job's start means the number was never this job's.
      const recorded = rec?.procStartedAt ?? null;
      const procStart = recorded ?? (row ? now - row.elapsedMs : null);
      const late = recorded === null && procStart !== null && t.startedAt !== undefined && procStart > t.startedAt + BACKGROUND_JOBS.survive.lateStartMs;
      if (!isJobPid(t.pid) || (procStart !== null && olderThanJob(t.startedAt, procStart)) || late) { this.finishGone(m, t, BACKGROUND_JOBS.survive.copy.wrongProcess, true); continue; }
      const name = t.purpose ?? plainCommand(t.description);
      const watch = (): void => { this.d.adopted?.(m.sessionId, { name, startedAt: t.startedAt ?? null }, 'running'); this.d.history?.jobResume(t.taskId); this.watch({ sessionId: m.sessionId, messageId: m.id, pid: t.pid! }); };
      if (!this.alive(t.pid)) { this.finishGone(m, t, BACKGROUND_JOBS.survive.copy.goneAfterRestart); continue; }
      if (!rec || !row) { watch(); continue; }
      if (sameProcess(rec, row, now)) watch(); else this.finishGone(m, t, BACKGROUND_JOBS.survive.copy.pidReused);
    }
    if (this.watched.size > 0) this.tick();
  }

  private finishGone(m: Message, t: TaskPart, reason: string, dropPid = false): void {
    this.d.adopted?.(m.sessionId, { name: t.purpose ?? plainCommand(t.description), startedAt: t.startedAt ?? null }, 'cut');
    const part: TaskPart = { ...t, status: 'completed', endedAt: this.d.now(), exitUnknown: true };
    if (dropPid) delete part.pid;
    this.d.put(m.sessionId, { ...m, parts: [part] });
    this.ended(m.sessionId, part, m.id, reason);
  }

  /** IDX-1399: the pids of the detached jobs IDX watches (they have their own rows; the chat-program scan skips them). */
  watchedPids(): number[] { return [...this.watched.values()].map((w) => w.pid); }

  /** True when `taskId` is a detached job IDX watches (Stop goes to its process, not to the agent). */
  isDetached(sessionId: string, taskId: string): boolean {
    return [...this.watched.values()].some((w) => w.sessionId === sessionId && this.taskOf(w.messageId)?.taskId === taskId);
  }

  private taskOf(messageId: string): TaskPart | undefined {
    return this.d.getMessage(messageId)?.parts.find((p): p is TaskPart => p.type === 'task');
  }

  /**
   * Stop a detached job (the person already confirmed in the window). Before any signal the process is looked up again: it must still be
   * the recorded process (same start time, else same program words). A pid now used by another program is never signalled (the job is
   * only marked stopped). When the process list cannot be read, nothing is signalled and the call fails. The signal goes to the job's
   * whole process group only when the job leads its own group (pgid = pid) and that group is not IDX's own; otherwise to that one pid.
   * Never by name. False when the job is not one IDX watches.
   */
  async stop(sessionId: string, taskId: string): Promise<boolean> {
    const w = [...this.watched.values()].find((x) => x.sessionId === sessionId && this.taskOf(x.messageId)?.taskId === taskId);
    if (!w) return false;
    let target: { pid: number; group: boolean } | null = null;
    if (this.alive(w.pid)) {
      const rows = await (this.d.ps ?? realPs)().catch(() => [] as ProcRow[]);
      const row = rows.find((r) => r.pid === w.pid);
      if (!row) throw new Error(BACKGROUND_JOBS.copy.cannotCheck);
      const rec = this.d.ledger?.get(taskId);
      const same = !olderThanJob(this.taskOf(w.messageId)?.startedAt, this.d.now() - row.elapsedMs) && (rec === undefined || sameProcess(rec, row, this.d.now()));
      if (same) {
        const own = rows.find((r) => r.pid === process.pid)?.pgid;
        const leads = row.pgid === w.pid && w.pid > 1 && row.pgid !== own && (rec?.pgid === null || rec?.pgid === undefined || rec.pgid === row.pgid);
        target = { pid: w.pid, group: leads };
      }
    }
    if (target) {
      try { (this.d.kill ?? signalJob)(target); } catch (err) { this.d.log(`stop detached job ${taskId}: ${String(err)}`); }
    }
    this.watched.delete(w.messageId);
    this.d.changed?.();
    const m = this.d.getMessage(w.messageId);
    const t = this.taskOf(w.messageId);
    if (m && t) {
      const part: TaskPart = { ...t, status: 'stopped', endedAt: this.d.now(), error: BACKGROUND_JOBS.copy.stoppedByYou };
      this.d.put(sessionId, { ...m, parts: [part] });
      this.d.history?.jobEnd(part.taskId, 'stopped', this.d.now());
      if (this.survives(sessionId)) this.d.ledger!.finish(part.taskId, 'stopped', this.d.now(), BACKGROUND_JOBS.copy.stoppedByYou, null);
      this.d.onEnded(sessionId, part, 'stopped');
    }
    return true;
  }

  /**
   * IDX-399: the last lines of a job's output. The file is the one the job itself names (the SDK's output file, the tool result's
   * "Output is being written to", or a detached job's log) and is read only in the chat's folder or a scratch folder.
   */
  tail(sessionId: string, taskId: string, full = false): { lines: string[]; reason?: 'no_file' | 'refused' | 'unreadable'; truncated?: boolean; cpu?: { pct: number; quietMs: number } } {
    const cpu = this.cpuOf(taskId);
    const task = this.findTask(sessionId, taskId);
    const file = task ? this.fileOf(sessionId, task) : undefined;
    // IDX-1410: `full` is the log view in Details: the same file and the same refusals, only more of its end.
    if (full) return { ...this.readFile(sessionId, file, BACKGROUND_JOBS.logBytes, BACKGROUND_JOBS.logLines, BACKGROUND_JOBS.logLineMaxChars, true), ...cpu };
    return { ...this.tailFile(sessionId, file), ...cpu };
  }

  /** The last lines of a finished job's output file (same refusals as `tail`; nothing readable = none). */
  private lastOutput(sessionId: string, file: string | undefined): string[] {
    return this.tailFile(sessionId, file, BACKGROUND_JOBS.survive.lastOutputLines).lines;
  }

  private tailFile(sessionId: string, file: string | undefined, lines: number = BACKGROUND_JOBS.tailLines): { lines: string[]; reason?: 'no_file' | 'refused' | 'unreadable' } {
    const r = this.readFile(sessionId, file, BACKGROUND_JOBS.tailBytes, lines, BACKGROUND_JOBS.tailLineMaxChars);
    return r.reason ? { lines: [], reason: r.reason } : { lines: r.lines };
  }

  /** The job's own file, read only in the chat's folder or a scratch folder (never a credential path); the last `bytes` of it as lines. */
  private readFile(sessionId: string, file: string | undefined, bytes: number, lines: number, maxChars: number, full = false): { lines: string[]; reason?: 'no_file' | 'refused' | 'unreadable'; truncated?: boolean } {
    if (!file) return { lines: [], reason: 'no_file' };
    const folder = this.d.folder(sessionId);
    if (!folder) return { lines: [], reason: 'refused' };
    let real: string;
    try { real = (this.d.realpath ?? realpathSync)(file); } catch { return { lines: [], reason: 'unreadable' }; }
    const zone = zoneOf(real, { cwd: folder, home: this.home });
    if (zone !== 'project' && zone !== 'scratch' && zone !== 'cli-scratch') return { lines: [], reason: 'refused' };
    const raw = (this.d.readTail ?? realReadTail)(real, bytes);
    if (raw === null) return { lines: [], reason: 'unreadable' };
    // A read that filled the whole window started mid-file: its first line is cut, so it is dropped.
    const cut = Buffer.byteLength(raw, 'utf8') >= bytes;
    const text = cut ? raw.slice(raw.indexOf('\n') + 1) : raw;
    if (!full) return { lines: tailLines(text, lines, maxChars) };
    const out = logLines(text, lines, maxChars);
    // The view says when it shows only the end: the read started mid-file, or the file has more lines than are sent.
    const more = cut || text.replace(/\n$/, '').split('\n').length > lines;
    return more ? { lines: out, truncated: true } : { lines: out };
  }

  /** IDX-758: the latest sample for this job, if the poll has seen its pid. `quietMs` is 0 while it is using the processor. */
  private cpuOf(taskId: string): { cpu?: { pct: number; quietMs: number } } {
    const s = this.cpu.get(taskId);
    if (!s) return {};
    const quietMs = s.quietSince === null ? 0 : Math.max(0, Math.floor(this.d.now() - s.quietSince));
    return { cpu: { pct: s.pct, quietMs } };
  }

  private findTask(sessionId: string, taskId: string): TaskPart | undefined {
    for (const w of this.watched.values()) {
      if (w.sessionId !== sessionId) continue;
      const t = this.taskOf(w.messageId);
      if (t?.taskId === taskId) return t;
    }
    const sdk = this.d.getMessage(`task:${taskId}`);
    if (sdk && sdk.sessionId === sessionId) return sdk.parts.find((p): p is TaskPart => p.type === 'task');
    // IDX-1410: a detached job that has ended (no longer watched) keeps its row (`job:<toolUseId>:<n>`); its log stays viewable, however old.
    const det = /^detached-(.+)-(\d+)$/.exec(taskId);
    const row = det ? this.d.getMessage(`${BACKGROUND_JOBS.messagePrefix}${det[1]}:${det[2]}`) : undefined;
    if (row && row.sessionId === sessionId) { const t = row.parts.find((p): p is TaskPart => p.type === 'task' && p.taskId === taskId); if (t) return t; }
    for (const m of this.d.recentMessages(sessionId)) {
      if (m.sessionId !== sessionId) continue;
      const t = m.parts.find((p): p is TaskPart => p.type === 'task' && p.taskId === taskId);
      if (t) return t;
    }
    return undefined;
  }

  private fileOf(sessionId: string, task: TaskPart): string | undefined {
    if (task.outputFile) return task.outputFile;
    if (!task.toolUseId) return undefined;
    const msgs = this.d.recentMessages(sessionId);
    for (let i = msgs.length - 1; i >= 0; i--) {
      for (const p of msgs[i]!.parts) {
        if (p.type !== 'tool_result' || p.id !== task.toolUseId || typeof p.output !== 'string') continue;
        return outputLine.exec(p.output)?.[1];
      }
    }
    return undefined;
  }

  dispose(): void {
    if (this.timer !== null) (this.d.clearInterval ?? ((t: unknown) => clearInterval(t as ReturnType<typeof setInterval>)))(this.timer);
    this.timer = null;
    this.watched.clear();
  }
}

import { randomUUID } from 'node:crypto';
import { MODELS } from '@idx/protocol/config';
import { stricterMode } from '@idx/protocol/config-control';
import { overThreshold, type GateAccount } from '@idx/protocol/config-orchestration';
import {
  SCHEDULES, cadenceError, fireDecision, nextFire, scheduleTitle, windowWord,
  type ScheduleCadence,
} from '@idx/protocol/config-schedules';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import type {
  CompareStartParams, OrchDelegateParams, OrchDelegateResult, PermissionMode, ScheduleDraft, ScheduleItem, ScheduleRun, ScheduleRunState, SchedulesSnapshot, SessionKind,
} from '@idx/protocol/schemas';
import type { Db } from '../db/database.js';

const HOUR = 3_600_000;
/** Kinds Try it N ways can start. DeepSeek Harness is not one of them; a schedule says so instead of dropping to one chat. */
const TRY_KINDS = new Set(['claude', 'codex', 'gemini', 'grok', 'cursor', 'kimi', 'opencode']);

interface SchedRow {
  id: string;
  project_id: string;
  prompt: string;
  kind: string;
  profile_id: string;
  permission_mode: string;
  allow_without_asking: number;
  cadence_json: string;
  where_chat: 'new' | 'same';
  session_id: string | null;
  skip_if_running: number;
  stop_after_min: number | null;
  pause_near_limit: number;
  catch_up: number;
  shape: 'one' | 'try' | 'lead';
  try_count: number | null;
  worker_count: number | null;
  paused: number;
  pause_reason: string | null;
  paused_by: 'you' | 'limit' | null;
  next_at: number | null;
  created_at: number;
  updated_at: number;
}

interface RunRow {
  id: string;
  schedule_id: string;
  started_at: number;
  finished_at: number | null;
  state: ScheduleRunState;
  reason: string | null;
  session_ids: string;
}

export interface ScheduleChat {
  id: string;
  status: string;
  archived: boolean;
  projectId: string;
  lastError?: string | undefined;
  lastEventAt?: number | undefined;
  permissionMode?: PermissionMode | undefined;
  /** A restart cut its turn off (`held`: it will not carry on by itself). */
  cutOff?: { at: number; held: boolean } | undefined;
  /** The person pressed Stop on the last turn. */
  youStopped?: boolean | undefined;
}

export type ScheduleAlert = keyof typeof SCHEDULES.copy.alerts;

/** A run that did not end well: told on the Mac (with the reason) and the phone (name and state only). */
export interface ScheduleNotice {
  scheduleId: string;
  projectId: string;
  sessionId: string | null;
  alert: ScheduleAlert;
  title: string;
  body: string;
}

export interface ScheduleDeps {
  db: Db;
  now: () => number;
  log: (msg: string, err?: unknown) => void;
  notify?: ((n: ScheduleNotice) => void) | undefined;
  /** Stops a lead chat's workers, queued ones included. */
  stopWorkers?: ((mainId: string) => Promise<unknown>) | undefined;
  tryN: (projectId: string) => boolean;
  lead: () => boolean;
  accounts: () => readonly GateAccount[];
  project: (id: string) => { id: string; name: string } | undefined;
  profile: (id: string) => { id: string; provider: string; label: string } | undefined;
  profilesFor: (kind: string) => readonly { id: string; provider: string; label: string }[];
  session: (id: string) => ScheduleChat | undefined;
  create: (p: { projectId: string; kind: SessionKind; profileId: string; title: string; permissionMode: PermissionMode; meteredConsent: true; asPicked: true }) => Promise<ScheduleChat>;
  send: (id: string, text: string) => Promise<unknown>;
  interrupt: (id: string) => Promise<unknown>;
  /** ticket 1972: brings a remembered chat down to the schedule's mode; never raises it. */
  lowerMode?: ((id: string, mode: PermissionMode) => Promise<unknown>) | undefined;
  /** ticket 1972: the app will carry this chat on by itself (a passing error or a limit reset). */
  carryingOn?: ((id: string) => boolean) | undefined;
  /** ticket 1972: a passing error is being retried, so the run is not over. A limit reset can be days away and does not count. */
  retrying?: ((id: string) => boolean) | undefined;
  /** ticket 1919: how many more agents the app may start on this Mac now (`Admission.free`). */
  roomFor?: (() => number) | undefined;
  compare?: ((p: CompareStartParams) => Promise<{ lanes: { sessionId: string }[] }>) | undefined;
  delegate?: ((p: OrchDelegateParams) => Promise<OrchDelegateResult>) | undefined;
}

function plain(err: unknown): string {
  if (err instanceof Error && err.message.trim()) return err.message.trim();
  return SCHEDULES.copy.runFailed;
}

function kindLabel(kind: string): string {
  return kind in MODELS.providerLabel ? MODELS.providerLabel[kind as keyof typeof MODELS.providerLabel] : kind;
}

function readCadence(json: string): ScheduleCadence | null {
  try {
    const v = JSON.parse(json) as ScheduleCadence;
    if (!v || typeof v !== 'object' || !('kind' in v)) return null;
    return v;
  } catch {
    return null;
  }
}

function readIds(json: string): string[] {
  try {
    const v = JSON.parse(json) as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length > 0) : [];
  } catch {
    return [];
  }
}

/**
 * Starts chats on a cadence while this process is up. A missed slot is caught up once (or skipped once) and the next
 * time jumps forward, so a long gap never replays every slot. The clock is injected so tests move it.
 */
export class ScheduleService {
  /** ticket 1919: due schedules held because this Mac is full; they start on a later tick, not counted as missed. */
  private readonly waitingRoom = new Set<string>();
  /** ticket 1972: due 'same chat' schedules held while their chat is busy. Not waiting for room, and not "due soon". */
  private readonly waitingChat = new Set<string>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private busy = false;
  private startedAt: number | null = null;
  private notices: ScheduleNotice[] = [];

  constructor(private readonly d: ScheduleDeps) {}

  start(): void {
    if (this.timer) return;
    this.startedAt = this.d.now();
    void this.tick();
    this.timer = setInterval(() => { void this.tick(); }, SCHEDULES.tickMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async tick(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      await this.refreshOpen();
      await this.applyStops();
      this.applyLimits();
      await this.fireDue();
    } catch (err) {
      this.d.log('schedules tick failed', err);
    } finally {
      this.flushNotices();
      this.busy = false;
    }
  }

  /** ticket 1919: chats of runs that are working, for the machine-wide count. */
  runningAgents(): string[] {
    const rows = this.d.db.prepare("SELECT session_ids FROM work_schedule_runs WHERE state = 'running' AND finished_at IS NULL").all() as Array<{ session_ids: string }>;
    return rows.flatMap((r) => readIds(r.session_ids)).filter((id) => this.d.session(id)?.status === 'working');
  }

  /** An unpaused run is due soon (the Mac is worth keeping awake for it). */
  dueSoon(): number {
    const now = this.d.now();
    return (this.d.db.prepare('SELECT COUNT(*) AS n FROM work_schedules WHERE paused = 0 AND next_at BETWEEN ? AND ?').get(now - SCHEDULES.graceMs, now + SCHEDULES.awakeAheadMs) as { n: number }).n;
  }

  private tell(row: SchedRow, alert: ScheduleAlert, body: string, sessionId: string | null = null): void {
    this.notices.push({ scheduleId: row.id, projectId: row.project_id, sessionId, alert, title: scheduleTitle(row.prompt), body });
  }

  private flushNotices(): void {
    if (this.startedAt !== null && this.d.now() - this.startedAt < SCHEDULES.noticeHoldMs) return;
    for (const n of this.notices.splice(0)) {
      try { this.d.notify?.(n); } catch (err) { this.d.log('schedule notice failed', err); }
    }
  }

  list(): SchedulesSnapshot {
    const items = (this.d.db.prepare('SELECT * FROM work_schedules ORDER BY created_at ASC').all() as SchedRow[]).map((r) => this.toItem(r));
    const runs = (this.d.db.prepare('SELECT * FROM work_schedule_runs ORDER BY started_at DESC LIMIT ?').all(SCHEDULES.runsKept) as RunRow[]).map((r) => this.toRun(r));
    return { items, runs, tryN: this.d.tryN(''), lead: this.d.lead() };
  }

  save(draft: ScheduleDraft): ScheduleItem {
    const prompt = draft.prompt.trim();
    if (!prompt) throw new RpcError(RpcErrorCode.InvalidParams, SCHEDULES.copy.promptRequired);
    if (prompt.length > SCHEDULES.promptMax) throw new RpcError(RpcErrorCode.InvalidParams, SCHEDULES.copy.promptRequired);
    if (draft.kind === 'shell') throw new RpcError(RpcErrorCode.InvalidParams, SCHEDULES.copy.shellRefused);
    if (draft.shape === 'try' && !TRY_KINDS.has(draft.kind)) throw new RpcError(RpcErrorCode.InvalidParams, SCHEDULES.copy.tryKind(kindLabel(draft.kind)));
    if (!this.d.project(draft.projectId)) throw new RpcError(RpcErrorCode.NotFound, SCHEDULES.copy.noProject);
    const now = this.d.now();
    const why = cadenceError(draft.cadence, now);
    if (why) throw new RpcError(RpcErrorCode.InvalidParams, why);
    let profileId = draft.profileId;
    if (profileId) {
      const profile = this.d.profile(profileId);
      if (!profile || profile.provider !== draft.kind) throw new RpcError(RpcErrorCode.InvalidParams, SCHEDULES.copy.accountMismatch);
    } else {
      const first = this.d.profilesFor(draft.kind)[0];
      if (!first) throw new RpcError(RpcErrorCode.InvalidParams, SCHEDULES.copy.noAccount);
      profileId = first.id;
    }
    const allow = draft.permissionMode === 'bypass' && draft.allowWithoutAsking === true;
    if (draft.permissionMode === 'bypass' && !allow) throw new RpcError(RpcErrorCode.InvalidParams, SCHEDULES.copy.withoutAskingRequired);
    let where = draft.where;
    let tryCount: number | null = null;
    let workerCount: number | null = null;
    if (draft.shape === 'try') {
      if (!this.d.tryN(draft.projectId) || !this.d.compare) throw new RpcError(RpcErrorCode.Conflict, SCHEDULES.copy.tryOff);
      if (!TRY_KINDS.has(draft.kind)) throw new RpcError(RpcErrorCode.InvalidParams, SCHEDULES.copy.tryKind(kindLabel(draft.kind)));
      if (draft.tryCount === undefined) throw new RpcError(RpcErrorCode.InvalidParams, SCHEDULES.copy.tryCountRequired);
      tryCount = draft.tryCount;
      where = 'new';
    } else if (draft.shape === 'lead') {
      if (!this.d.lead() || !this.d.delegate) throw new RpcError(RpcErrorCode.Conflict, SCHEDULES.copy.leadOff);
      if (draft.workerCount === undefined) throw new RpcError(RpcErrorCode.InvalidParams, SCHEDULES.copy.workerCountRequired);
      workerCount = draft.workerCount;
      where = 'new';
    }
    const existing = draft.id ? this.row(draft.id) : undefined;
    if (draft.id && !existing) throw new RpcError(RpcErrorCode.NotFound, SCHEDULES.copy.notHere);
    const cadence = this.storedCadence(draft.cadence, existing, now);
    const nextAt = this.initialNext(cadence, existing, now);
    const id = existing?.id ?? randomUUID();
    const created = existing?.created_at ?? now;
    // ticket 1972: another agent or account, or a freer mode, is a new chat: a run uses what the schedule says now, and a chat
    // the person held back is never raised in place.
    const freshChat = existing !== undefined && (existing.kind !== draft.kind || existing.profile_id !== profileId
      || (existing.permission_mode !== draft.permissionMode && stricterMode(existing.permission_mode, draft.permissionMode) === existing.permission_mode));
    if (existing) {
      if (freshChat) this.d.db.prepare('UPDATE work_schedules SET session_id = NULL WHERE id = ?').run(id);
      this.d.db.prepare(`UPDATE work_schedules SET project_id = ?, prompt = ?, kind = ?, profile_id = ?, permission_mode = ?, allow_without_asking = ?, cadence_json = ?, where_chat = ?, skip_if_running = ?, stop_after_min = ?, pause_near_limit = ?, catch_up = ?, shape = ?, try_count = ?, worker_count = ?, next_at = ?, updated_at = ? WHERE id = ?`)
        .run(draft.projectId, prompt, draft.kind, profileId, draft.permissionMode, allow ? 1 : 0, JSON.stringify(cadence), where, draft.skipIfRunning ? 1 : 0, draft.stopAfterMinutes, draft.pauseNearLimit ? 1 : 0, draft.catchUp ? 1 : 0, draft.shape, tryCount, workerCount, nextAt, now, id);
    } else {
      this.d.db.prepare(`INSERT INTO work_schedules (id, project_id, prompt, kind, profile_id, permission_mode, allow_without_asking, cadence_json, where_chat, session_id, skip_if_running, stop_after_min, pause_near_limit, catch_up, shape, try_count, worker_count, paused, pause_reason, paused_by, next_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, 0, NULL, NULL, ?, ?, ?)`)
        .run(id, draft.projectId, prompt, draft.kind, profileId, draft.permissionMode, allow ? 1 : 0, JSON.stringify(cadence), where, draft.skipIfRunning ? 1 : 0, draft.stopAfterMinutes, draft.pauseNearLimit ? 1 : 0, draft.catchUp ? 1 : 0, draft.shape, tryCount, workerCount, nextAt, created, now);
    }
    return this.toItem(this.must(id));
  }

  remove(id: string): { ok: true } {
    if (!this.row(id)) throw new RpcError(RpcErrorCode.NotFound, SCHEDULES.copy.notHere);
    this.d.db.prepare('DELETE FROM work_schedule_runs WHERE schedule_id = ?').run(id);
    this.d.db.prepare('DELETE FROM work_schedules WHERE id = ?').run(id);
    return { ok: true };
  }

  setPaused(id: string, paused: boolean): ScheduleItem {
    const row = this.must(id);
    const now = this.d.now();
    if (paused) {
      this.d.db.prepare(`UPDATE work_schedules SET paused = 1, paused_by = 'you', pause_reason = NULL, updated_at = ? WHERE id = ?`).run(now, row.id);
    } else {
      // Aim at the next time from now: resuming is not a request to run the slot that passed during the pause.
      const cadence = readCadence(row.cadence_json);
      const nextAt = row.paused === 1 && cadence ? nextFire(cadence, now) : row.next_at;
      this.d.db.prepare('UPDATE work_schedules SET paused = 0, paused_by = NULL, pause_reason = NULL, next_at = ?, updated_at = ? WHERE id = ?').run(nextAt, now, row.id);
    }
    return this.toItem(this.must(id));
  }

  /** The person is here, so pause and the near-limit hold do not apply. A run that is still open does. */
  async runNow(id: string): Promise<{ run: ScheduleRun }> {
    const row = this.must(id);
    if (this.isOpen(this.latestReal(row.id))) throw new RpcError(RpcErrorCode.Conflict, SCHEDULES.copy.stillRunning);
    return { run: await this.fireOne(row) };
  }

  private storedCadence(cadence: ScheduleCadence, existing: SchedRow | undefined, now: number): ScheduleCadence {
    if (cadence.kind !== 'hours') return cadence;
    const prev = existing ? readCadence(existing.cadence_json) : null;
    const anchor = prev && prev.kind === 'hours' && prev.every === cadence.every && prev.anchor !== undefined ? prev.anchor : now;
    return { kind: 'hours', every: cadence.every, anchor };
  }

  /** The first hourly fire is one interval after it is saved, not the moment of saving. */
  private initialNext(cadence: ScheduleCadence, existing: SchedRow | undefined, now: number): number | null {
    if (cadence.kind === 'hours' && cadence.anchor === now && !existing) return now + cadence.every * HOUR;
    if (cadence.kind === 'hours' && cadence.anchor === now) return now + cadence.every * HOUR;
    return nextFire(cadence, now);
  }

  private async fireDue(): Promise<void> {
    const rows = this.d.db.prepare('SELECT * FROM work_schedules WHERE paused = 0 ORDER BY next_at IS NULL, next_at ASC').all() as SchedRow[];
    for (const row of rows) {
      const cadence = readCadence(row.cadence_json);
      if (!cadence) continue;
      const decision = fireDecision({ nextAt: row.next_at, now: this.d.now(), catchUp: row.catch_up === 1, cadence });
      if (decision.action === 'wait') { this.waitingRoom.delete(row.id); this.waitingChat.delete(row.id); continue; }
      const run = decision.action === 'run' || this.waitingRoom.has(row.id) || this.waitingChat.has(row.id);
      // ticket 1972: a 'same chat' run never goes into a turn under way, a question, or a chat the app is about to carry on.
      if (run && row.shape === 'one' && row.where_chat === 'same' && row.session_id && !(row.skip_if_running === 1 && this.isOpen(this.latestReal(row.id)))) {
        const chat = this.d.session(row.session_id);
        if (chat && !chat.archived && (chat.status === 'working' || chat.status === 'needs_you' || this.d.carryingOn?.(chat.id) === true)) {
          this.waitingRoom.delete(row.id);
          this.waitingChat.add(row.id);
          continue;
        }
      }
      // A try queues its own runs. A run that the open-run rule below would skip is skipped, not held.
      if (run && row.shape !== 'try' && this.d.roomFor !== undefined && this.d.roomFor() <= 0 && !(row.skip_if_running === 1 && this.isOpen(this.latestReal(row.id)))) {
        this.waitingChat.delete(row.id);
        this.waitingRoom.add(row.id);
        continue;
      }
      this.waitingRoom.delete(row.id);
      this.waitingChat.delete(row.id);
      this.setNext(row.id, decision.nextAt);
      if (!run && decision.action === 'skip') {
        this.insertRun(row.id, 'skipped', decision.reason, [], false);
        this.tell(row, 'skipped', decision.reason);
        continue;
      }
      const previous = this.latestReal(row.id);
      if (row.skip_if_running === 1 && this.isOpen(previous)) {
        const why = previous!.state === 'needs_you' ? SCHEDULES.copy.skippedWaiting : SCHEDULES.copy.skippedRunning;
        this.insertRun(row.id, 'skipped', why, [], false);
        this.tell(row, 'skipped', why, readIds(previous!.session_ids)[0] ?? null);
        continue;
      }
      try {
        const run = await this.fireOne(row);
        // A chat that started and failed already raises its own "failed" notice.
        if ((run.state === 'failed' || (run.state === 'needs_you' && run.finishedAt !== null)) && !run.sessionIds.some((id) => this.d.session(id)?.status === 'error')) {
          this.tell(row, 'failed', SCHEDULES.copy.didNotRun(run.reason ?? SCHEDULES.copy.runFailed), run.sessionIds[0] ?? null);
        }
      } catch (err) {
        this.d.log('schedule fire failed', err);
        this.insertRun(row.id, 'failed', plain(err), [], false);
        this.tell(row, 'failed', SCHEDULES.copy.didNotRun(plain(err)));
      }
    }
  }

  private async fireOne(row: SchedRow): Promise<ScheduleRun> {
    if (row.shape === 'try') return this.startTry(row);
    if (row.shape === 'lead') return this.startLead(row);
    return this.startOne(row);
  }

  private modeOf(row: SchedRow): PermissionMode {
    if (row.permission_mode === 'bypass' && row.allow_without_asking !== 1) return 'ask';
    return row.permission_mode as PermissionMode;
  }

  private async startOne(row: SchedRow): Promise<ScheduleRun> {
    const mode = this.modeOf(row);
    let reason: string | null = null;
    let sessionId = row.where_chat === 'same' ? row.session_id : null;
    const existing = sessionId ? this.d.session(sessionId) : undefined;
    if (!existing || existing.archived || existing.projectId !== row.project_id) {
      if (row.where_chat === 'same' && sessionId) reason = SCHEDULES.copy.sameReplaced;
      const made = await this.d.create({
        projectId: row.project_id, kind: row.kind as SessionKind, profileId: row.profile_id,
        title: scheduleTitle(row.prompt), permissionMode: mode, meteredConsent: true, asPicked: true,
      });
      sessionId = made.id;
      if (row.where_chat === 'same') this.remember(row.id, made.id);
      if (made.status === 'error') return this.insertRun(row.id, 'failed', made.lastError || SCHEDULES.copy.runFailed, [made.id], false);
    } else {
      await this.d.lowerMode?.(existing.id, mode);
    }
    await this.d.send(sessionId!, row.prompt);
    if (row.where_chat === 'same') this.remember(row.id, sessionId!);
    return this.insertRun(row.id, 'running', reason, [sessionId!], true);
  }

  private async startTry(row: SchedRow): Promise<ScheduleRun> {
    if (!TRY_KINDS.has(row.kind)) return this.insertRun(row.id, 'failed', SCHEDULES.copy.tryKind(kindLabel(row.kind)), [], false);
    if (!this.d.tryN(row.project_id) || !this.d.compare) return this.insertRun(row.id, 'failed', SCHEDULES.copy.tryOff, [], false);
    const n = row.try_count ?? 0;
    if (n < SCHEDULES.tryCount.min || n > SCHEDULES.tryCount.max) return this.insertRun(row.id, 'failed', SCHEDULES.copy.tryCountRequired, [], false);
    const kind = row.kind as NonNullable<CompareStartParams['lanes'][number]['kind']>;
    const run = await this.d.compare({
      projectId: row.project_id, task: row.prompt, mode: 'research',
      lanes: Array.from({ length: n }, () => ({ kind, profileId: row.profile_id })),
    });
    return this.insertRun(row.id, 'running', null, run.lanes.map((l) => l.sessionId), true);
  }

  private async startLead(row: SchedRow): Promise<ScheduleRun> {
    if (!this.d.lead() || !this.d.delegate) return this.insertRun(row.id, 'failed', SCHEDULES.copy.leadOff, [], false);
    const n = row.worker_count ?? 0;
    if (n < SCHEDULES.workerCount.min || n > SCHEDULES.workerCount.max) return this.insertRun(row.id, 'failed', SCHEDULES.copy.workerCountRequired, [], false);
    const ids: string[] = [];
    try {
      const made = await this.d.create({
        projectId: row.project_id, kind: row.kind as SessionKind, profileId: row.profile_id,
        title: scheduleTitle(row.prompt), permissionMode: this.modeOf(row), meteredConsent: true, asPicked: true,
      });
      ids.push(made.id);
      if (made.status === 'error') return this.insertRun(row.id, 'failed', made.lastError || SCHEDULES.copy.runFailed, ids, false);
      await this.d.send(made.id, `${row.prompt}\n\n${SCHEDULES.copy.leadNote(n)}`);
      for (let i = 0; i < n; i++) {
        const res = await this.d.delegate({ mainId: made.id, task: row.prompt, cli: row.kind as SessionKind, profileId: row.profile_id });
        if (res.status === 'ask') return this.insertRun(row.id, 'needs_you', res.message, ids, false); // closed: no worker was started, so it is never turned into Done
        if (res.row.sessionId) ids.push(res.row.sessionId);
      }
      return this.insertRun(row.id, 'running', null, ids, true);
    } catch (err) {
      return this.insertRun(row.id, 'failed', plain(err), ids, false);
    }
  }

  private async refreshOpen(): Promise<void> {
    const open = this.d.db.prepare('SELECT * FROM work_schedule_runs WHERE finished_at IS NULL').all() as RunRow[];
    for (const run of open) {
      const ids = this.mergeIds(run);
      const chats = ids.map((id) => this.d.session(id)).filter((c): c is ScheduleChat => c !== undefined && !c.archived);
      const is = (status: string): boolean => chats.some((c) => c.status === status);
      const now = this.d.now();
      const cut = chats.find((c) => c.cutOff !== undefined && c.status !== 'working');
      const end = (state: ScheduleRunState, reason: string | null, alert?: ScheduleAlert): void => {
        this.finish(run.id, state, reason, ids);
        const row = this.row(run.schedule_id);
        if (alert && row) this.tell(row, alert, reason ?? SCHEDULES.copy.runFailed, ids[0] ?? null);
      };
      // ticket 1972: a run the app is retrying is not over: not failed or done, and 'Stop after' still holds. A wait for a limit
      // reset ends the run as before: nothing is running, so later runs are not skipped and the wait is not stopped.
      if (!is('needs_you') && !is('working') && chats.some((c) => this.d.retrying?.(c.id) === true)) this.touch(run.id, 'running', run.reason, ids);
      else if (is('error')) end('failed', SCHEDULES.copy.chatFailed); // the chat's own failure notice tells
      else if (is('needs_you')) this.touch(run.id, 'needs_you', run.reason, ids);
      else if (is('working') || this.queuedWorkers(ids) > 0 || now - run.started_at < SCHEDULES.settleMs
        || chats.some((c) => now - (c.lastEventAt ?? 0) < SCHEDULES.settleMs)) this.touch(run.id, 'running', run.reason, ids);
      else if (cut) {
        if (!cut.cutOff!.held && now - cut.cutOff!.at < SCHEDULES.cutOffWaitMs) this.touch(run.id, 'running', run.reason, ids);
        else end('stopped', SCHEDULES.copy.cutOff, 'stopped');
      } else if (chats.some((c) => c.youStopped)) end('stopped', SCHEDULES.copy.youStopped);
      else if (ids.length > 0 && chats.length === 0) end('failed', SCHEDULES.copy.chatGone, 'failed');
      else end('done', run.reason); // the chat's own "finished" notice tells
    }
  }

  private async applyStops(): Promise<void> {
    const open = this.d.db.prepare('SELECT * FROM work_schedule_runs WHERE finished_at IS NULL').all() as RunRow[];
    for (const run of open) {
      const row = this.row(run.schedule_id);
      if (!row?.stop_after_min) continue;
      if (this.d.now() - run.started_at < row.stop_after_min * 60_000) continue;
      const ids = this.mergeIds(run);
      for (const id of ids) {
        try {
          await this.d.stopWorkers?.(id);
          await this.d.interrupt(id);
        } catch (err) { this.d.log('stop interrupt failed', err); }
      }
      this.finish(run.id, 'stopped', SCHEDULES.copy.stopped(row.stop_after_min), ids);
      this.tell(row, 'stopped', SCHEDULES.copy.stopped(row.stop_after_min), ids[0] ?? null);
    }
  }

  private applyLimits(): void {
    const accounts = this.d.accounts();
    const now = this.d.now();
    for (const row of this.d.db.prepare('SELECT * FROM work_schedules').all() as SchedRow[]) {
      const account = accounts.find((a) => a.id === row.profile_id);
      const over = account ? overThreshold(account) : null;
      if (row.pause_near_limit === 1 && over && row.paused === 0) {
        const reason = SCHEDULES.copy.limit(account!.label, over.percent, windowWord(over.window));
        this.d.db.prepare(`UPDATE work_schedules SET paused = 1, paused_by = 'limit', pause_reason = ?, updated_at = ? WHERE id = ?`).run(reason, now, row.id);
        this.tell(row, 'paused', reason);
      } else if (row.paused_by === 'limit' && (row.pause_near_limit !== 1 || !over)) {
        this.d.db.prepare('UPDATE work_schedules SET paused = 0, paused_by = NULL, pause_reason = NULL, updated_at = ? WHERE id = ?').run(now, row.id);
      }
    }
  }

  private mergeIds(run: RunRow): string[] {
    const ids = new Set(readIds(run.session_ids));
    for (const id of this.childIds([...ids])) ids.add(id);
    const merged = [...ids];
    if (merged.length !== readIds(run.session_ids).length) {
      this.d.db.prepare('UPDATE work_schedule_runs SET session_ids = ? WHERE id = ?').run(JSON.stringify(merged), run.id);
    }
    return merged;
  }

  /** Workers can be queued without a chat id. Later ticks pick up the ones that have started. */
  private childIds(mainIds: readonly string[]): string[] {
    if (mainIds.length === 0) return [];
    try {
      const out: string[] = [];
      const q = this.d.db.prepare('SELECT session_id AS id FROM orch_children WHERE main_id = ? AND session_id IS NOT NULL');
      for (const mainId of mainIds) {
        for (const row of q.all(mainId) as { id: string }[]) if (row.id) out.push(row.id);
      }
      return out;
    } catch {
      return [];
    }
  }

  /** Workers of these chats still waiting for a slot: the run is not over. */
  private queuedWorkers(mainIds: readonly string[]): number {
    try {
      const q = this.d.db.prepare('SELECT COUNT(*) AS n FROM orch_children WHERE main_id = ? AND session_id IS NULL AND finished_at IS NULL AND stopped = 0');
      return mainIds.reduce((n, id) => n + (q.get(id) as { n: number }).n, 0);
    } catch {
      return 0;
    }
  }

  private latestReal(scheduleId: string): RunRow | undefined {
    return this.d.db.prepare(`SELECT * FROM work_schedule_runs WHERE schedule_id = ? AND state != 'skipped' ORDER BY started_at DESC LIMIT 1`).get(scheduleId) as RunRow | undefined;
  }

  private isOpen(run: RunRow | undefined): boolean {
    if (!run) return false;
    return run.finished_at === null;
  }

  private insertRun(scheduleId: string, state: ScheduleRunState, reason: string | null, sessionIds: string[], open: boolean): ScheduleRun {
    const now = this.d.now();
    const id = randomUUID();
    this.d.db.prepare('INSERT INTO work_schedule_runs (id, schedule_id, started_at, finished_at, state, reason, session_ids) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, scheduleId, now, open ? null : now, state, reason, JSON.stringify(sessionIds));
    return { id, scheduleId, startedAt: now, finishedAt: open ? null : now, state, reason, sessionIds };
  }

  private touch(id: string, state: ScheduleRunState, reason: string | null, sessionIds: string[]): void {
    this.d.db.prepare('UPDATE work_schedule_runs SET state = ?, reason = ?, session_ids = ?, finished_at = NULL WHERE id = ?').run(state, reason, JSON.stringify(sessionIds), id);
  }

  private finish(id: string, state: ScheduleRunState, reason: string | null, sessionIds: string[]): void {
    this.d.db.prepare('UPDATE work_schedule_runs SET state = ?, reason = ?, session_ids = ?, finished_at = ? WHERE id = ?').run(state, reason, JSON.stringify(sessionIds), this.d.now(), id);
  }

  private setNext(id: string, nextAt: number | null): void {
    this.d.db.prepare('UPDATE work_schedules SET next_at = ?, updated_at = ? WHERE id = ?').run(nextAt, this.d.now(), id);
  }

  private remember(id: string, sessionId: string): void {
    this.d.db.prepare('UPDATE work_schedules SET session_id = ?, updated_at = ? WHERE id = ?').run(sessionId, this.d.now(), id);
  }

  private row(id: string): SchedRow | undefined {
    return this.d.db.prepare('SELECT * FROM work_schedules WHERE id = ?').get(id) as SchedRow | undefined;
  }

  private must(id: string): SchedRow {
    const row = this.row(id);
    if (!row) throw new RpcError(RpcErrorCode.NotFound, SCHEDULES.copy.notHere);
    return row;
  }

  private needsYou(row: SchedRow): boolean {
    if (row.paused_by === 'limit') return true;
    const waiting = this.d.db.prepare(`SELECT 1 AS n FROM work_schedule_runs WHERE schedule_id = ? AND state = 'needs_you' AND finished_at IS NULL LIMIT 1`).get(row.id);
    if (waiting) return true;
    const latest = this.d.db.prepare(`SELECT state FROM work_schedule_runs WHERE schedule_id = ? AND state != 'skipped' ORDER BY started_at DESC LIMIT 1`).get(row.id) as { state: string } | undefined;
    return latest?.state === 'failed' || latest?.state === 'needs_you';
  }

  private toItem(row: SchedRow): ScheduleItem {
    const cadence = readCadence(row.cadence_json) ?? { kind: 'once' as const, at: 0 };
    return {
      id: row.id,
      projectId: row.project_id,
      prompt: row.prompt,
      kind: row.kind as ScheduleItem['kind'],
      profileId: row.profile_id,
      permissionMode: row.permission_mode as ScheduleItem['permissionMode'],
      allowWithoutAsking: row.allow_without_asking === 1,
      cadence,
      where: row.where_chat,
      sessionId: row.session_id,
      skipIfRunning: row.skip_if_running === 1,
      stopAfterMinutes: row.stop_after_min,
      pauseNearLimit: row.pause_near_limit === 1,
      catchUp: row.catch_up === 1,
      shape: row.shape,
      tryCount: row.try_count,
      workerCount: row.worker_count,
      paused: row.paused === 1,
      pauseReason: row.pause_reason,
      pausedBy: row.paused_by,
      nextAt: row.next_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      needsYou: this.needsYou(row),
      ...(this.waitingRoom.has(row.id) ? { waitingRoom: true } : {}),
      ...(this.waitingChat.has(row.id) ? { waitingChat: true } : {}),
    };
  }

  private toRun(row: RunRow): ScheduleRun {
    return {
      id: row.id,
      scheduleId: row.schedule_id,
      startedAt: row.started_at,
      finishedAt: row.finished_at,
      state: row.state,
      reason: row.reason,
      sessionIds: readIds(row.session_ids),
    };
  }
}

import { randomUUID } from 'node:crypto';
import { PERF, RESTART_RESUME, type RestartHeld } from '@idx/protocol/config';
import type { HostSettings, Message, Session } from '@idx/protocol/schemas';
import { conflict } from '../errors.js';
import {
  autoContinueOn, classifyInterrupted, crashLoop, heldNeedsYou, heldReason, mayAutoContinue, noteLaunch, parseCutTasks, progressSince, lastUserTask, restartAbility, restartNoteFor, stoppedByUser, transcriptTail,
  type AutoRun, type CutTask, type InterruptKind,
} from './restart-resume.js';
import type { SessionStore } from './session-store.js';

/** IDX-1765: the stored list of main chats a restart cut off (the `restart.cutoff` settings row). */
interface CutOffRecord {
  at: number;
  /** Written by a quit-time snapshot and not yet joined by the launch snapshot of the same restart. */
  open: boolean;
  items: Array<{ id: string; was: 'working' | 'waiting'; carried?: true; tasks?: CutTaskName[] }>;
}
interface CutTaskName { name: string; kind: 'helper' | 'job' }
export interface CutOffView { at: number | null; items: Array<{ sessionId: string; was: 'working' | 'waiting'; outcome: 'carried' | 'asking' | 'pending' | 'held'; held?: string; tasks?: CutTaskName[] }> }

/** The terminal side of a chat held by a tab (wired once the terminal service exists). */
export interface RestartTerminals {
  has(terminalId: string): boolean;
  /** The tab came back from a relaunch as a plain shell and has not run its saved command yet. */
  restoredPending(terminalId: string): boolean;
  atShellPrompt?(terminalId: string): Promise<boolean | null>;
  /** Run the tab's saved command (Resume); resolves when it has been typed into the shell. */
  rerun(terminalId: string): Promise<void>;
  write(terminalId: string, data: string): void;
  /** Output of the tab (any chunk); returns the unsubscribe. */
  listen(terminalId: string, cb: () => void): () => void;
}

export interface RestartPorts {
  store: SessionStore;
  now(): number;
  log(msg: string, err?: unknown): void;
  settings(): Pick<HostSettings, 'autoContinueInterrupted' | 'autoContinueByProject'>;
  /** Tell every window the chat changed. */
  emitSession(session: Session): void;
  emitMessage(sessionId: string, message: Message): void;
  /** The chat view's send (resumes the chat's CLI when needed). Ticket 1382: the note goes ahead of messages queued before the restart. */
  send(sessionId: string, text: string): Promise<unknown>;
  /** Ticket 1382: messages kept queued across the restart go back to the message box, except for the chats that carried on. */
  returnKeptQueue?(carried: ReadonlySet<string>): void;
  /** Ticket 1382: after a launch, the chats that carried on by themselves (the window shows one notice). */
  carriedOn?(sessionIds: readonly string[]): void;
  /** Review K-5: the chat's account is at its usage limit (the limit-reset flow carries it on at the reset). */
  atLimit?(session: Session): boolean;
  /** Review K-6: before the note, queued messages the agent itself held are checked against its own transcript (taken: dropped; unknown: back to the box). */
  checkAgentQueue?(sessionId: string): Promise<void>;
  /** ticket 1932: the note was typed into the chat's terminal: a turn is starting there. */
  noteTyped?(sessionId: string): void;
  terminals(): RestartTerminals | undefined;
  /** Antigravity is terminal-only and IDX never types into it. */
  isAntigravity(session: Session): boolean;
  /** A chat on a metered account is never woken by IDX on its own. */
  meteredQuiet(session: Session): boolean;
  /** Ticket 1384: the chat's agent is known to be missing or broken on this Mac now (never guessed: unknown is false). */
  agentGone?(session: Session): boolean;
  /** Ticket 1384: waits (bounded) for the first look at which agents can run, so a launch does not carry on a chat whose agent is gone. */
  agentsKnown?(): Promise<void>;
  /** The chat's CLI is a hook-less Gemini CLI in a terminal (typed once the tab goes quiet). */
  isGeminiTerminal(session: Session): boolean;
  sleep?(ms: number): Promise<void>;
  /** IDX-1644: a chat that was cut off and not carried on asks for the person (a Needs you item with the plain reason). */
  raiseNeedsYou?(session: Session, line: string): void;
  /** ticket 1959: a wait is set to continue this chat at its account's limit reset. */
  limitArmed?(sessionId: string): boolean;
  /** ticket 1993: sets the wait that continues a held chat at its account's reset, when the person's settings ask for that. */
  armLimit?(session: Session): void;
  /** ticket 1993: a limit continue already went to the chat since this host started. */
  limitSent?(sessionId: string): boolean;
  /** ticket 1993: ends the wait for a reset (`only` = one the app set itself). Returns how to put it back when nothing was delivered. */
  dropLimitWait?(sessionId: string, only?: 'auto'): (() => void) | undefined;
  /** IDX-1644: that item ends (the chat carried on, or the person dismissed the mark). */
  clearNeedsYou?(sessionId: string): void;
  /** IDX-1644: timer seam for the stable-period re-check (tests). */
  setTimer?(fn: () => void, ms: number): unknown;
  clearTimer?(t: unknown): void;
  /** IDX-1765: false for a helper, worker, sub-agent, lead worker or try lane (only the person's own chats are listed as cut off). Absent = a main chat. */
  isMain?(session: Session): boolean;
  /** IDX-1765: the cut-off list changed (windows read it again). */
  cutOffChanged?(at: number): void;
}

const wait = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms).unref?.(); });

/**
 * IDX-422: marks chats that a restart cut off and carries them on. The mark is `sessions.restart_interrupt`; the status the mark is
 * derived from is the one written on every transition, so it is as crash-safe as SQLite. Continue clears the mark first and sends
 * the note after, so the note is sent at most once; a failed send puts the mark back.
 */
export class RestartService {
  /** Terminal chats whose CLI said it started in this host run (Claude SessionStart hook). */
  private readonly claudeUp = new Set<string>();
  /** ticket 1932: tabs the restart note is being typed into right now. */
  private readonly typingIn = new Set<string>();
  /** Terminal chats waiting for their CLI before the note is typed: session id -> terminal id. */
  private readonly armed = new Map<string, { terminalId: string; mark: NonNullable<Session['restartInterrupt']>; auto: boolean; giveBack: (() => void) | undefined; cancel: () => void }>();

  constructor(private readonly p: RestartPorts) {}

  /** IDX-1662: the CLI in this terminal tab said it started (SessionStart), so it is past any trust screen. */
  cliUp(terminalId: string): boolean { return this.claudeUp.has(terminalId); }

  /** ticket 1932: the CLI left its tab (the shell stays): nothing is typed there until it says it started again. */
  cliGone(terminalId: string): void { this.claudeUp.delete(terminalId); }

  /** ticket 1932: true while the restart note is on its way into this tab: nothing else is typed there meanwhile. */
  typing(terminalId: string): boolean { return this.typingIn.has(terminalId); }

  // ---- marking ----

  /** Marks one chat (once). Returns true when it was newly marked. */
  mark(session: Session, was: InterruptKind, last: number = session.lastEventAt, endless = false): boolean {
    if (session.restartInterrupt) return false;
    const mark = { at: this.p.now(), was, last, ...(endless ? { endless: true as const } : {}) };
    if (!this.p.store.setRestartInterrupt(session.id, mark)) return false;
    this.keepCut(session.id);
    // A terminal chat shows its terminal, not the transcript: it gets the banner only (no row written into a store the CLI owns).
    if (!session.handoff) {
      const message: Message = {
        id: `restarted:${randomUUID()}`, sessionId: session.id, role: 'system', ts: mark.at,
        parts: [{ type: 'notice', kind: 'restarted', title: RESTART_RESUME.copy.row, detail: was === 'waiting' ? RESTART_RESUME.copy.rowWaiting : endless ? RESTART_RESUME.copy.rowEndless : RESTART_RESUME.copy.rowDetail, tone: 'info' }],
      };
      this.p.emitMessage(session.id, this.p.store.upsertMessage(message));
    }
    const fresh = this.p.store.getSession(session.id);
    if (fresh) this.p.emitSession(fresh);
    this.p.log(`session ${session.id}: interrupted by restart (${was})`);
    return true;
  }

  /**
   * The run-state snapshot, taken just before a quit / restart / host stop and again at the next launch (a crash leaves no quit).
   * `fromTranscript` adds the chats whose status was not written in time (launch only: at quit the statuses are exact).
   */
  snapshot(opts: { fromTranscript: boolean }): number {
    let marked = 0;
    const now = this.p.now();
    const cut: Array<{ id: string; was: 'working' | 'waiting' }> = [];
    for (const s of this.p.store.listSessions({ includeArchived: false })) {
      if (s.restartInterrupt) continue;
      const busy = s.status === 'working' || s.status === 'needs_you';
      // Ticket 1916: a finished reply with a helper or background job still running is cut off too: the restart ends them.
      const held = !busy && s.status !== 'error' && !s.handoff ? parseCutTasks(this.p.store.ledgerGet(`${RESTART_RESUME.ledger.liveTasksPrefix}${s.id}`)) : [];
      const holding = held.length > 0;
      const recent = now - s.lastEventAt <= RESTART_RESUME.transcriptWindowMs;
      if (!busy && !holding && !(opts.fromTranscript && recent && s.status !== 'error' && s.kind !== 'shell' && !s.handoff)) continue; // a terminal chat's rows are the CLI's own: status only
      const tail = !busy && opts.fromTranscript ? transcriptTail(this.p.store.listMessages(s.id, { limit: RESTART_RESUME.transcriptTailRows })) : 'complete';
      const kind = holding ? 'working' : classifyInterrupted({ session: s, pendingPermissions: s.status === 'needs_you' ? this.p.store.pendingPermissions(s.id).length : 0, tail, now });
      if (kind && this.mark(s, kind, holding ? now : s.lastEventAt, holding && held.every((t) => t.endless))) { marked++; if (this.isMain(s)) cut.push({ id: s.id, was: kind }); }
    }
    try { this.recordCutOff(cut, opts.fromTranscript); } catch (err) { this.p.log('recording the chats the restart cut off failed', err); }
    // IDX-1644: at launch nothing runs yet, so a live list of a chat that was not marked is left over from a crash: drop it.
    if (opts.fromTranscript) {
      for (const s of this.p.store.listSessions({ includeArchived: true })) {
        if (!s.restartInterrupt) this.p.store.ledgerSet(`${RESTART_RESUME.ledger.liveTasksPrefix}${s.id}`, undefined);
      }
    }
    return marked;
  }

  // ---- IDX-1644: helpers and background jobs a restart cuts off ----

  /** The chat's helpers and background jobs that run now (called when the set changes). Empty = they ended normally: the record goes. */
  noteLive(sessionId: string, tasks: readonly CutTask[]): void {
    try {
      this.p.store.ledgerSet(`${RESTART_RESUME.ledger.liveTasksPrefix}${sessionId}`, tasks.length === 0 ? undefined : JSON.stringify(tasks));
    } catch (err) { this.p.log(`recording the live tasks of ${sessionId} failed`, err); }
  }

  /**
   * IDX-1644: a detached job of a chat that a restart cut off, found again at launch. `running` = its process survived (watched again);
   * else it died with the restart. Kept for the restart note only; IDX never runs a command by itself. Chats not marked are left alone.
   */
  noteAdopted(sessionId: string, task: { name: string; startedAt: number | null }, state: 'cut' | 'running'): void {
    try {
      if (!this.p.store.getSession(sessionId)?.restartInterrupt) return;
      const key = `${RESTART_RESUME.ledger.cutTasksPrefix}${sessionId}`;
      const list = parseCutTasks(this.p.store.ledgerGet(key));
      if (list.some((t) => t.kind === 'job' && t.name === task.name && t.startedAt === task.startedAt)) return;
      list.push({ name: task.name, kind: 'job', startedAt: task.startedAt, ...(state === 'running' ? { state: 'running' as const } : {}) });
      this.p.store.ledgerSet(key, JSON.stringify(list));
    } catch (err) { this.p.log(`recording an adopted job of ${sessionId} failed`, err); }
  }

  /** The chat was marked: what ran then is what the restart cut off. Moved to its own row so new tasks cannot overwrite it. */
  private keepCut(sessionId: string): void {
    const live = `${RESTART_RESUME.ledger.liveTasksPrefix}${sessionId}`;
    const raw = this.p.store.ledgerGet(live);
    if (raw === undefined) return;
    const cut = `${RESTART_RESUME.ledger.cutTasksPrefix}${sessionId}`;
    if (this.p.store.ledgerGet(cut) === undefined) this.p.store.ledgerSet(cut, raw);
    this.p.store.ledgerSet(live, undefined);
  }

  private cutTasks(sessionId: string): CutTask[] {
    return parseCutTasks(this.p.store.ledgerGet(`${RESTART_RESUME.ledger.cutTasksPrefix}${sessionId}`));
  }

  private dropCut(sessionId: string): void {
    this.p.store.ledgerSet(`${RESTART_RESUME.ledger.cutTasksPrefix}${sessionId}`, undefined);
  }

  /** ticket 1915: the note for a chat cut off while working that the person writes to before it was carried on. */
  noteFor(sessionId: string): string | undefined {
    const s = this.p.store.getSession(sessionId);
    if (s?.restartInterrupt?.was !== 'working' || s.handoff) return undefined;
    return restartNoteFor(this.cutTasks(sessionId), lastUserTask(this.recent(sessionId)));
  }

  /** Any new activity in the chat ends the interruption (a message sent, a turn started). Never throws. */
  clear(sessionId: string): void {
    try {
      this.armed.get(sessionId)?.cancel();
      if (this.p.store.takeRestartInterrupt(sessionId) === undefined) return;
      this.dropCut(sessionId);
      this.settleCutOff(sessionId); // IDX-1765: the chat works or was answered again: it leaves the list
      this.p.clearNeedsYou?.(sessionId);
      const fresh = this.p.store.getSession(sessionId);
      if (fresh) this.p.emitSession(fresh);
    } catch (err) {
      this.p.log(`clearing the restart mark of ${sessionId} failed`, err);
    }
  }

  // ---- IDX-1765: the one list of main chats the restart cut off ----

  private isMain(s: Session): boolean {
    return s.kind !== 'shell' && this.p.isMain?.(s) !== false;
  }

  private readCutOff(): CutOffRecord | null {
    try {
      const v = JSON.parse(this.p.store.ledgerGet(RESTART_RESUME.ledger.cutOff) ?? 'null') as CutOffRecord | null;
      return v && typeof v.at === 'number' && Array.isArray(v.items) ? v : null;
    } catch { return null; }
  }

  private writeCutOff(rec: CutOffRecord | null): void {
    const raw = rec === null ? undefined : JSON.stringify(rec);
    if (this.p.store.ledgerGet(RESTART_RESUME.ledger.cutOff) === raw) return;
    this.p.store.ledgerSet(RESTART_RESUME.ledger.cutOff, raw);
    this.p.cutOffChanged?.(this.p.now());
  }

  /**
   * A snapshot found these main chats working or waiting. The quit snapshot and the launch snapshot of ONE restart are joined (the launch adds
   * the chats a crash left unmarked); the next restart replaces the list.
   */
  private recordCutOff(found: ReadonlyArray<{ id: string; was: 'working' | 'waiting' }>, atLaunch: boolean): void {
    const prev = this.readCutOff();
    const join = prev !== null && prev.open;
    const items = join ? [...prev.items] : [];
    for (const f of found) {
      if (items.some((i) => i.id === f.id)) continue;
      const tasks = this.cutTaskNames(f.id);
      items.push({ id: f.id, was: f.was, ...(tasks.length > 0 ? { tasks } : {}) });
    }
    this.writeCutOff({ at: join ? prev.at : this.p.now(), open: !atLaunch, items });
  }

  /** The helpers and jobs that died with the restart (a job whose process survived is not cut off), names only, capped. */
  private cutTaskNames(sessionId: string): CutTaskName[] {
    const { maxNames, nameChars } = RESTART_RESUME.cutTasks;
    return this.cutTasks(sessionId).filter((t) => t.state !== 'running')
      .map((t) => ({ name: t.name.replace(/\s+/g, ' ').trim().slice(0, nameChars), kind: t.kind })).filter((t) => t.name !== '').slice(0, maxNames * 2);
  }

  /** What was stored when the list was made, plus jobs found again at launch since (same kind and name once). */
  private tasksOf(i: CutOffRecord['items'][number]): CutTaskName[] {
    const out = [...(i.tasks ?? [])];
    for (const t of this.cutTaskNames(i.id)) if (!out.some((o) => o.kind === t.kind && o.name === t.name)) out.push(t);
    return out;
  }

  private markCarried(sessionId: string): void {
    const rec = this.readCutOff();
    const item = rec?.items.find((i) => i.id === sessionId);
    if (!rec || !item || item.carried) return;
    item.carried = true;
    this.writeCutOff(rec);
  }

  /** The chat works or was answered again by the person: its row leaves the list. */
  private settleCutOff(sessionId: string): void {
    const rec = this.readCutOff();
    if (!rec || !rec.items.some((i) => i.id === sessionId)) return;
    this.writeCutOff({ ...rec, items: rec.items.filter((i) => i.id !== sessionId) });
  }

  /** What happened to each chat the last restart cut off, read from the chat now. A row that settled (worked or answered again) is not listed. */
  cutOff(): CutOffView {
    const rec = this.readCutOff();
    if (!rec) return { at: null, items: [] };
    const items: CutOffView['items'] = [];
    for (const i of rec.items) {
      const s = this.p.store.getSession(i.id);
      if (!s || s.archived) continue;
      const tasks = this.tasksOf(i);
      const t = tasks.length > 0 ? { tasks } : {};
      if (i.carried) { items.push({ sessionId: i.id, was: i.was, outcome: 'carried', ...t }); continue; }
      const m = s.restartInterrupt;
      if (!m) continue; // answered or working again: settled
      if (i.was === 'waiting') items.push({ sessionId: i.id, was: i.was, outcome: 'asking', ...t });
      else if (m.endless) items.push({ sessionId: i.id, was: i.was, outcome: 'held', held: 'endless', ...t });
      else if (m.held) items.push({ sessionId: i.id, was: i.was, outcome: 'held', held: m.held, ...t });
      else items.push({ sessionId: i.id, was: i.was, outcome: 'pending', ...t });
    }
    return { at: rec.at, items };
  }

  /** Remove one row (or, with no id, all) from the list. Stored, so it survives a relaunch; nothing is sent to any chat. */
  dismissCutOff(sessionId?: string): void {
    const rec = this.readCutOff();
    if (!rec) return;
    this.writeCutOff({ ...rec, items: sessionId === undefined ? [] : rec.items.filter((i) => i.id !== sessionId) });
  }

  // ---- Continue ----

  async continue(sessionId: string, opts: { auto?: boolean } = {}): Promise<{ sent: boolean; typed?: 'now' | 'later' | 'no' }> {
    const before = this.p.store.getSession(sessionId);
    if (!before) return { sent: false };
    // A chat view whose request is still open (the stopped card) is answered there; once the resume has closed it (a chat that was in front
    // at launch), nothing is left to answer and Continue sends the note: the model asks for the tool again, which is asked again, never granted.
    if (!before.handoff && before.restartInterrupt?.was === 'waiting' && this.p.store.pendingPermissions(sessionId).length > 0) {
      throw conflict('This chat is waiting for your answer: answer the request above first');
    }
    // ticket 1993: the wait for the reset got there first: one continue, never two.
    if (opts.auto && this.p.limitSent?.(sessionId)) return { sent: false };
    const mark = this.p.store.takeRestartInterrupt(sessionId);
    if (!mark) return { sent: false };
    // Ended before the send, so the reset cannot send a second continue meanwhile; put back if nothing gets through.
    const giveBack = this.p.dropLimitWait?.(sessionId);
    this.p.clearNeedsYou?.(sessionId);
    const fresh = this.p.store.getSession(sessionId);
    if (fresh) this.p.emitSession(fresh);
    const startedAt = this.p.now();
    try {
      if (before.handoff) {
        const r = await this.continueInTerminal(before, mark, opts, giveBack);
        if (r.typed !== 'later') this.continued(sessionId, opts.auto === true, startedAt);
        return r;
      }
      this.noteSentAt.set(sessionId, this.p.now());
      await this.p.send(sessionId, restartNoteFor(this.cutTasks(sessionId), lastUserTask(this.recent(sessionId))));
      this.dropCut(sessionId);
      this.p.log(`session ${sessionId}: restart note sent${opts.auto ? ' (auto)' : ''}`);
      this.continued(sessionId, opts.auto === true, startedAt);
      return { sent: true };
    } catch (err) {
      // Nothing was delivered: the mark comes back so Continue can be pressed again (an automatic try says it could not).
      this.p.store.setRestartInterrupt(sessionId, opts.auto ? { ...mark, held: 'failed' } : mark);
      const back = this.p.store.getSession(sessionId);
      if (back) this.p.emitSession(back);
      giveBack?.();
      throw err;
    }
  }

  dismiss(sessionId: string): void {
    // ticket 1993: a dismissed chat is not continued at the reset either.
    if (this.p.store.getSession(sessionId)?.restartInterrupt) this.p.dropLimitWait?.(sessionId, 'auto');
    this.clear(sessionId);
  }

  private async continueInTerminal(s: Session, mark: NonNullable<Session['restartInterrupt']>, opts: { auto?: boolean }, giveBack?: () => void): Promise<{ sent: boolean; typed: 'now' | 'later' | 'no' }> {
    const terminals = this.p.terminals();
    const tid = s.handoff?.terminalId;
    if (!terminals || !tid || !terminals.has(tid)) throw conflict("Open this chat's terminal first, then press Continue");
    // IDX-429: no hooks, so there is no safe moment to type. Continue only re-runs the saved resume (`gemini --resume <uuid>`,
    // `grok --resume`, `cursor-agent --resume`) in this folder. Nothing is written into the CLI.
    if (this.p.isGeminiTerminal(s)) {
      if (terminals.restoredPending(tid)) await terminals.rerun(tid);
      return { sent: true, typed: 'no' };
    }
    const agy = this.p.isAntigravity(s);
    if (terminals.restoredPending(tid)) {
      this.claudeUp.delete(tid);
      if (agy) { await terminals.rerun(tid); return { sent: true, typed: 'no' }; } // Antigravity: resume only, never typed into
      this.arm(s, tid, mark, opts.auto === true, giveBack);
      await terminals.rerun(tid);
      return { sent: true, typed: 'later' };
    }
    if (agy) return { sent: true, typed: 'no' };
    if (this.claudeUp.has(tid)) {
      if (!(await this.type(tid, opts.auto ? 'auto' : 'continue', s.id))) throw conflict("Open this chat's terminal first, then press Continue");
      return { sent: true, typed: 'now' };
    }
    this.arm(s, tid, mark, opts.auto === true, giveBack); // Claude is starting: the note is typed when SessionStart arrives
    return { sent: true, typed: 'later' };
  }

  private arm(s: Session, tid: string, mark: NonNullable<Session['restartInterrupt']>, auto: boolean, giveBack?: () => void): void {
    this.armed.get(s.id)?.cancel();
    const done = (): void => { clearTimeout(cap); this.armed.delete(s.id); };
    const cap = setTimeout(() => {
      // The CLI never became ready: nothing was typed, so the mark returns and Continue can be pressed again.
      if (this.armed.get(s.id)?.cancel !== cancel) return;
      done();
      this.restoreMark(s.id, mark, giveBack);
      this.p.log(`session ${s.id}: the CLI was not ready to take the restart note; Continue is available again`);
    }, RESTART_RESUME.terminalReadyCapMs);
    cap.unref?.();
    const cancel = (): void => done();
    this.armed.set(s.id, { terminalId: tid, mark, auto, giveBack, cancel });
  }

  /** The CLI in a chat's terminal started (Claude SessionStart): types the note if Continue armed it, or the setting allows. */
  terminalReady(sessionId: string, terminalId: string): void {
    this.claudeUp.add(terminalId);
    const armed = this.armed.get(sessionId);
    if (armed && armed.terminalId === terminalId) {
      const mark = armed.mark;
      const auto = armed.auto;
      const giveBack = armed.giveBack;
      armed.cancel();
      const at = this.p.now();
      void this.type(terminalId, 'continue', sessionId).then((typed) => {
        if (typed) this.continued(sessionId, auto, at);
        else this.restoreMark(sessionId, mark, giveBack);
      }, (err: unknown) => {
        this.restoreMark(sessionId, mark, giveBack);
        this.p.log(`session ${sessionId}: the restart note was not typed`, err);
      });
      return;
    }
    const s = this.p.store.getSession(sessionId);
    if (!s?.restartInterrupt || !s.handoff) return;
    if (s.kind !== 'claude' || this.p.isAntigravity(s)) return;
    const held = this.p.meteredQuiet(s) ? 'metered' : this.heldFor(s) ?? (this.p.atLimit?.(s) ? 'limit' : null);
    if (held) { this.hold(s, held); return; }
    if (this.p.agentGone?.(s)) return; // ticket 1384
    if (!mayAutoContinue({ settings: this.p.settings(), session: s })) return;
    void this.continue(sessionId, { auto: true }).catch((err: unknown) => this.p.log(`auto-continue of terminal chat ${sessionId} failed`, err));
  }

  terminalEnded(sessionId: string, terminalId: string): void {
    this.claudeUp.delete(terminalId);
    const armed = this.armed.get(sessionId);
    if (!armed) return;
    const { mark, giveBack } = armed;
    armed.cancel();
    // Nothing was typed (the ready-cap would have put the mark back; cancel drops that timer).
    this.restoreMark(sessionId, mark, giveBack);
    this.p.log(`session ${sessionId}: the terminal ended before the restart note was typed; Continue is available again`);
  }

  private restoreMark(sessionId: string, mark: NonNullable<Session['restartInterrupt']>, giveBack?: () => void): void {
    giveBack?.();
    this.p.store.setRestartInterrupt(sessionId, mark);
    const back = this.p.store.getSession(sessionId);
    if (back) this.p.emitSession(back);
  }

  /** True when the note and Enter were both written. False when the terminal is already gone (the caller puts the mark back). */
  private async type(terminalId: string, why: 'continue' | 'auto', sessionId?: string): Promise<boolean> {
    const terminals = this.p.terminals();
    if (!terminals?.has(terminalId)) return false;
    this.typingIn.add(terminalId); // before the first await: whatever else reacts to the same signal sees it
    try { return await this.typeNote(terminals, terminalId, why, sessionId); } finally { this.typingIn.delete(terminalId); }
  }

  private async typeNote(terminals: RestartTerminals, terminalId: string, why: 'continue' | 'auto', sessionId?: string): Promise<boolean> {
    const sleep = this.p.sleep ?? wait;
    await sleep(RESTART_RESUME.terminalTypeDelayMs);
    if (!terminals.has(terminalId)) return false;
    if (await terminals.atShellPrompt?.(terminalId) === true) return false; // ticket 1932: never typed into the bare shell
    terminals.write(terminalId, restartNoteFor(sessionId === undefined ? [] : this.cutTasks(sessionId), sessionId === undefined ? undefined : lastUserTask(this.recent(sessionId))));
    await sleep(RESTART_RESUME.terminalTypeDelayMs); // typed text and Enter apart: Claude Code reads one chunk as a paste
    if (!terminals.has(terminalId)) return false;
    terminals.write(terminalId, '\r');
    if (sessionId !== undefined) { this.p.noteTyped?.(sessionId); this.dropCut(sessionId); }
    this.p.log(`terminal ${terminalId}: restart note typed (${why})`);
    return true;
  }

  // ---- auto-continue at launch ----

  /** Launch times inside the crash-loop window, this launch included (set by `noteLaunch`). */
  private launches: number[] = [];

  /** Ticket 1382: once per host start, before the launch snapshot. Keeps the start times of the last 10 minutes. */
  noteLaunch(): number {
    let stored: number[] = [];
    try { const v = JSON.parse(this.p.store.ledgerGet(RESTART_RESUME.ledger.launches) ?? '[]') as unknown; if (Array.isArray(v)) stored = v.filter((x): x is number => typeof x === 'number'); } catch { /* unreadable: start over */ }
    this.launches = noteLaunch(stored, this.p.now());
    this.p.store.ledgerSet(RESTART_RESUME.ledger.launches, JSON.stringify(this.launches));
    return this.launches.length;
  }

  private run(sessionId: string): AutoRun | undefined {
    try {
      const v = JSON.parse(this.p.store.ledgerGet(`${RESTART_RESUME.ledger.autoPrefix}${sessionId}`) ?? 'null') as AutoRun | null;
      return v && typeof v.n === 'number' && typeof v.since === 'number' ? v : undefined;
    } catch { return undefined; }
  }

  /** IDX-1703: when the restart note last went to each chat (memory only). */
  private readonly noteSentAt = new Map<string, number>();
  /** IDX-1703: the note went to this chat lately, so rows read back from its own store answer it. */
  noteRecent(sessionId: string): boolean {
    const at = this.noteSentAt.get(sessionId);
    return at !== undefined && this.p.now() - at <= RESTART_RESUME.markerWindowMs;
  }

  private recent(sessionId: string): Message[] {
    return this.p.store.listMessages(sessionId, { limit: RESTART_RESUME.transcriptTailRows });
  }

  /** Everything that keeps the app from carrying this chat on by itself (null = it does): the one rule for the next start and for `preview`. */
  private blocked(s: Session, loopPassed = false, launches?: readonly number[]): RestartHeld | null {
    return restartAbility(s, { antigravity: this.p.isAntigravity(s) }).held
      ?? (this.p.meteredQuiet(s) ? 'metered' : this.heldFor(s, loopPassed, launches) ?? (this.p.atLimit?.(s) ? 'limit' : null));
  }

  /**
   * ticket 1926: what a restart now would do with each chat that is working, so the restart question promises only what will happen:
   * `carries` = by itself; `tab` = a Claude terminal chat, when its tab is shown; `stops` = not by itself.
   */
  preview(): Array<{ sessionId: string; after: 'carries' | 'tab' | 'stops' }> {
    const now = this.p.now();
    const launches = noteLaunch(this.launches, now); // the start after this restart counts too
    return this.p.store.listSessions({ includeArchived: false }).filter((s) => s.status === 'working' && s.kind !== 'shell').map((s) => {
      const cut = { ...s, restartInterrupt: { at: now, was: 'working' as const, last: now } };
      const stops = this.blocked(cut, false, launches) !== null || this.p.agentGone?.(s) === true;
      return { sessionId: s.id, after: stops ? 'stops' : s.handoff ? 'tab' : 'carries' };
    });
  }

  /** Why this chat is not carried on by itself (null = it may be). Same rules for the chat view and a Claude terminal. */
  private heldFor(s: Session, loopPassed = false, launches: readonly number[] = this.launches): RestartHeld | null {
    const run = this.run(s.id);
    const messages = this.recent(s.id);
    return heldReason({
      on: autoContinueOn(this.p.settings(), s.projectId), session: s, now: this.p.now(), stopped: stoppedByUser(messages) || this.p.store.ledgerGet(`${RESTART_RESUME.ledger.stopPrefix}${s.id}`) !== undefined,
      appLoop: !loopPassed && crashLoop(launches), run, progress: run ? progressSince(messages, run.since) : false,
    });
  }

  /** Keeps the mark (Continue stays) and says in one line why it was not carried on. */
  private hold(s: Session, held: RestartHeld): void {
    if (!s.restartInterrupt) return;
    // IDX-1644: a chat that is not carried on asks for the person, with the plain reason (the Continue action is the mark's own).
    // ticket 1921: a dismissed hold stays dismissed for the same reason, also after the next restart.
    // ticket 1959: a limit hold is quiet only while something is set to continue the chat at the reset.
    // ticket 1993: a limit hold is carried on at the reset. Only the first time, so a wait the person cancelled is not set again.
    if (held === 'limit' && !s.handoff && s.restartInterrupt.held !== 'limit' && this.p.limitArmed?.(s.id) !== true) this.p.armLimit?.(s);
    // ticket 1959: a chat that waits for its terminal tab has not failed: no error item (and no failed alert); the mark itself lists it.
    const line = held === 'terminal' ? null : heldNeedsYou(held) ? RESTART_RESUME.copy.held[held] : held === 'limit' && this.p.limitArmed?.(s.id) !== true ? RESTART_RESUME.limitNoWait : null;
    if (line !== null && !(s.restartInterrupt.seen && s.restartInterrupt.held === held)) this.p.raiseNeedsYou?.(s, line);
    if (s.restartInterrupt.held === held) return;
    if (!this.p.store.setRestartInterrupt(s.id, { ...s.restartInterrupt, held })) return;
    const fresh = this.p.store.getSession(s.id);
    if (fresh) this.p.emitSession(fresh);
    this.p.log(`session ${s.id}: not carried on after the restart (${held})`);
  }

  // ---- IDX-1644: carry on once the host is stable ----

  private stableTimer: unknown = null;

  /** One timer: after the host has stayed up `loop.stableAfterMs`, the chats held only for restarting too often are looked at again. */
  private scheduleStable(first: readonly string[]): void {
    if (this.stableTimer !== null) return;
    const set = this.p.setTimer ?? ((fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t; });
    this.stableTimer = set(() => {
      this.stableTimer = null;
      void this.autoContinue({ first, loopPassed: true, only: 'app-loop' }).then(
        (ids) => { if (ids.length > 0) this.p.log(`carried on ${ids.length} chat(s) held by the restart loop rule, now that the app is stable`); },
        (err: unknown) => { this.p.log('carry-on after the app became stable failed', err); });
    }, RESTART_RESUME.loop.stableAfterMs);
  }

  /** Host shutdown: no timer is left behind. */
  dispose(): void {
    if (this.stableTimer === null) return;
    (this.p.clearTimer ?? ((t: unknown) => { clearTimeout(t as ReturnType<typeof setTimeout>); }))(this.stableTimer);
    this.stableTimer = null;
  }

  /** The note went: the restart line becomes "Continued after restart" where the chat carried on; an automatic one counts toward the loop check. */
  private continued(sessionId: string, auto: boolean, since: number): void {
    try {
      if (auto) this.markCarried(sessionId); else this.settleCutOff(sessionId); // IDX-1765
    } catch (err) { this.p.log(`cut-off list not updated for ${sessionId}`, err); }
    try {
      if (auto) {
        // `since` = just before the note went: the reply to this note is the progress the next restart looks for.
        const prev = this.run(sessionId);
        const n = prev && !progressSince(this.recent(sessionId).filter((m) => m.ts < since), prev.since) ? prev.n + 1 : 1;
        this.p.store.ledgerSet(`${RESTART_RESUME.ledger.autoPrefix}${sessionId}`, JSON.stringify({ n, since } satisfies AutoRun));
      }
      const s = this.p.store.getSession(sessionId);
      if (!s || s.handoff) return;
      const rows = this.recent(sessionId);
      const row = [...rows].reverse().find((m) => m.role === 'system' && m.parts.some((p) => p.type === 'notice' && p.kind === 'restarted'));
      if (!row) return;
      const message: Message = { ...row, parts: [{ type: 'notice', kind: 'restarted', title: RESTART_RESUME.copy.continuedRow, detail: auto ? RESTART_RESUME.copy.continuedAuto : RESTART_RESUME.copy.continuedByYou, tone: 'info' }] };
      this.p.emitMessage(sessionId, this.p.store.upsertMessage(message));
    } catch (err) {
      this.p.log(`restart line of ${sessionId} not updated`, err);
    }
  }

  /**
   * After a launch: chats that were WORKING carry on by themselves (ticket 1382: on unless the person turned it off, in every permission
   * mode). Every chat-view chat is continued here, whatever tabs are open (ticket 1915: a working chat keeps running with its tab closed): the chats on screen first (`first`, in window order), then the most
   * recently active, `PERF.eagerResumeConcurrency` at a time, each start spaced by `autoContinueSpacingMs`. Claude terminal chats continue
   * when their tab is shown and the CLI is up (`terminalReady`). A chat that was waiting on an approval or answer is never continued here.
   * Every chat that is not carried on keeps "Interrupted by restart" with Continue, and says why.
   */
  async autoContinue(opts: { first?: readonly string[]; loopPassed?: boolean; only?: RestartHeld } = {}): Promise<string[]> {
    const sent: string[] = [];
    const sleep = this.p.sleep ?? wait;
    const todo: Session[] = [];
    let loopHeld = false;
    await this.p.agentsKnown?.().catch(() => undefined);
    for (const s of this.p.store.listSessions({ includeArchived: false })) {
      // A reason kept from an earlier launch is weighed again (the loop may be over, the switch turned back on).
      // Ticket 1916: only servers or watchers were cut: waking the agent at every update would cost tokens for nothing. Continue stays.
      if (!s.restartInterrupt || s.restartInterrupt.was !== 'working' || s.restartInterrupt.endless || s.kind === 'shell') continue;
      if (opts.only !== undefined && s.restartInterrupt.held !== opts.only) continue; // the stable re-check looks only at the chats the loop rule held
      const held = this.blocked(s, opts.loopPassed === true);
      if (held) {
        this.hold(s, held);
        if (held === 'app-loop' && opts.loopPassed !== true) loopHeld = true;
        continue;
      }
      // Ticket 1384: an agent that is gone is never woken; the window says why from the account's own mark (no new wire value).
      if (this.p.agentGone?.(s)) { this.p.log(`session ${s.id}: not carried on after the restart (agent not installed)`); continue; }
      // A Claude terminal waits for its tab. ticket 1959: one that is not on screen says so and asks for the person.
      if (s.handoff) { if (!opts.first?.includes(s.id)) this.hold(s, 'terminal'); continue; }
      todo.push(s);
    }
    const front = opts.first ?? [];
    const rank = (s: Session): number => { const i = front.indexOf(s.id); return i === -1 ? front.length : i; };
    todo.sort((a, b) => rank(a) - rank(b) || (b.restartInterrupt?.last ?? b.lastEventAt) - (a.restartInterrupt?.last ?? a.lastEventAt));
    if (loopHeld) this.scheduleStable(opts.first ?? []);
    if (todo.length > 0) await sleep(RESTART_RESUME.autoContinueDelayMs);
    let next = 0;
    const worker = async (): Promise<void> => {
      while (next < todo.length) {
        const s = todo[next++]!;
        try {
          await this.p.checkAgentQueue?.(s.id);
          const r = await this.continue(s.id, { auto: true });
          if (r.sent) sent.push(s.id);
        } catch (err) {
          this.p.log(`auto-continue of ${s.id} failed`, err);
        }
        await sleep(RESTART_RESUME.autoContinueSpacingMs);
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, Math.min(PERF.eagerResumeConcurrency, todo.length)) }, worker));
    // Messages queued before the restart wait behind the note only for a chat that carried on; every other chat gets them back in the box.
    this.p.returnKeptQueue?.(new Set(sent));
    if (sent.length > 0) this.p.carriedOn?.(sent);
    return sent;
  }
}

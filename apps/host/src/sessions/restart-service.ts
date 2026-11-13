import { randomUUID } from 'node:crypto';
import { RESTART_RESUME } from '@idx/protocol/config';
import type { HostSettings, Message, Session } from '@idx/protocol/schemas';
import { conflict } from '../errors.js';
import { classifyInterrupted, mayAutoContinue, transcriptTail, type InterruptKind } from './restart-resume.js';
import type { SessionStore } from './session-store.js';

/** The terminal side of a chat held by a tab (wired once the terminal service exists). */
export interface RestartTerminals {
  has(terminalId: string): boolean;
  /** The tab came back from a relaunch as a plain shell and has not run its saved command yet. */
  restoredPending(terminalId: string): boolean;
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
  /** The chat view's send (resumes the chat's CLI when needed). */
  send(sessionId: string, text: string): Promise<unknown>;
  terminals(): RestartTerminals | undefined;
  /** Antigravity is terminal-only and IDX never types into it. */
  isAntigravity(session: Session): boolean;
  /** A chat on a metered account is never woken by IDX on its own. */
  meteredQuiet(session: Session): boolean;
  /** The chat's CLI is a hook-less Gemini CLI in a terminal (typed once the tab goes quiet). */
  isGeminiTerminal(session: Session): boolean;
  sleep?(ms: number): Promise<void>;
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
  /** Terminal chats waiting for their CLI before the note is typed: session id -> terminal id. */
  private readonly armed = new Map<string, { terminalId: string; mark: NonNullable<Session['restartInterrupt']>; cancel: () => void }>();

  constructor(private readonly p: RestartPorts) {}

  // ---- marking ----

  /** Marks one chat (once). Returns true when it was newly marked. */
  mark(session: Session, was: InterruptKind): boolean {
    if (session.restartInterrupt) return false;
    const mark = { at: this.p.now(), was };
    if (!this.p.store.setRestartInterrupt(session.id, mark)) return false;
    // A terminal chat shows its terminal, not the transcript: it gets the banner only (no row written into a store the CLI owns).
    if (!session.handoff) {
      const message: Message = {
        id: `restarted:${randomUUID()}`, sessionId: session.id, role: 'system', ts: mark.at,
        parts: [{ type: 'notice', kind: 'restarted', title: RESTART_RESUME.copy.row, detail: was === 'waiting' ? RESTART_RESUME.copy.rowWaiting : RESTART_RESUME.copy.rowDetail, tone: 'info' }],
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
    for (const s of this.p.store.listSessions({ includeArchived: false })) {
      if (s.restartInterrupt) continue;
      const busy = s.status === 'working' || s.status === 'needs_you';
      const recent = now - s.lastEventAt <= RESTART_RESUME.transcriptWindowMs;
      if (!busy && !(opts.fromTranscript && recent && s.status !== 'error' && s.kind !== 'shell' && !s.handoff)) continue; // a terminal chat's rows are the CLI's own: status only
      const tail = !busy && opts.fromTranscript ? transcriptTail(this.p.store.listMessages(s.id, { limit: RESTART_RESUME.transcriptTailRows })) : 'complete';
      const kind = classifyInterrupted({ session: s, pendingPermissions: s.status === 'needs_you' ? this.p.store.pendingPermissions(s.id).length : 0, tail, now });
      if (kind && this.mark(s, kind)) marked++;
    }
    return marked;
  }

  /** Any new activity in the chat ends the interruption (a message sent, a turn started). Never throws. */
  clear(sessionId: string): void {
    try {
      this.armed.get(sessionId)?.cancel();
      if (this.p.store.takeRestartInterrupt(sessionId) === undefined) return;
      const fresh = this.p.store.getSession(sessionId);
      if (fresh) this.p.emitSession(fresh);
    } catch (err) {
      this.p.log(`clearing the restart mark of ${sessionId} failed`, err);
    }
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
    const mark = this.p.store.takeRestartInterrupt(sessionId);
    if (!mark) return { sent: false };
    const fresh = this.p.store.getSession(sessionId);
    if (fresh) this.p.emitSession(fresh);
    try {
      if (before.handoff) return await this.continueInTerminal(before, mark, opts);
      await this.p.send(sessionId, RESTART_RESUME.note);
      this.p.log(`session ${sessionId}: restart note sent${opts.auto ? ' (auto)' : ''}`);
      return { sent: true };
    } catch (err) {
      // Nothing was delivered: the mark comes back so Continue can be pressed again.
      this.p.store.setRestartInterrupt(sessionId, mark);
      const back = this.p.store.getSession(sessionId);
      if (back) this.p.emitSession(back);
      throw err;
    }
  }

  dismiss(sessionId: string): void {
    this.clear(sessionId);
  }

  private async continueInTerminal(s: Session, mark: NonNullable<Session['restartInterrupt']>, opts: { auto?: boolean }): Promise<{ sent: boolean; typed: 'now' | 'later' | 'no' }> {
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
      this.arm(s, tid, mark);
      await terminals.rerun(tid);
      return { sent: true, typed: 'later' };
    }
    if (agy) return { sent: true, typed: 'no' };
    if (this.claudeUp.has(tid)) {
      if (!(await this.type(tid, opts.auto ? 'auto' : 'continue'))) throw conflict("Open this chat's terminal first, then press Continue");
      return { sent: true, typed: 'now' };
    }
    this.arm(s, tid, mark); // Claude is starting: the note is typed when SessionStart arrives
    return { sent: true, typed: 'later' };
  }

  private arm(s: Session, tid: string, mark: NonNullable<Session['restartInterrupt']>): void {
    this.armed.get(s.id)?.cancel();
    const done = (): void => { clearTimeout(cap); this.armed.delete(s.id); };
    const cap = setTimeout(() => {
      // The CLI never became ready: nothing was typed, so the mark returns and Continue can be pressed again.
      if (this.armed.get(s.id)?.cancel !== cancel) return;
      done();
      this.restoreMark(s.id, mark);
      this.p.log(`session ${s.id}: the CLI was not ready to take the restart note; Continue is available again`);
    }, RESTART_RESUME.terminalReadyCapMs);
    cap.unref?.();
    const cancel = (): void => done();
    this.armed.set(s.id, { terminalId: tid, mark, cancel });
  }

  /** The CLI in a chat's terminal started (Claude SessionStart): types the note if Continue armed it, or the setting allows. */
  terminalReady(sessionId: string, terminalId: string): void {
    this.claudeUp.add(terminalId);
    const armed = this.armed.get(sessionId);
    if (armed && armed.terminalId === terminalId) {
      const mark = armed.mark;
      armed.cancel();
      void this.type(terminalId, 'continue').then((typed) => {
        if (!typed) this.restoreMark(sessionId, mark);
      }, (err: unknown) => {
        this.restoreMark(sessionId, mark);
        this.p.log(`session ${sessionId}: the restart note was not typed`, err);
      });
      return;
    }
    const s = this.p.store.getSession(sessionId);
    if (!s?.restartInterrupt || !s.handoff) return;
    if (s.kind !== 'claude' || this.p.isAntigravity(s) || this.p.meteredQuiet(s)) return;
    if (!mayAutoContinue({ settings: this.p.settings(), session: s })) return;
    void this.continue(sessionId, { auto: true }).catch((err: unknown) => this.p.log(`auto-continue of terminal chat ${sessionId} failed`, err));
  }

  terminalEnded(sessionId: string, terminalId: string): void {
    this.claudeUp.delete(terminalId);
    const armed = this.armed.get(sessionId);
    if (!armed) return;
    const mark = armed.terminalId === terminalId ? armed.mark : undefined;
    armed.cancel();
    // The tab closed before the note was typed. Put the mark back, the same way a CLI that never starts does.
    if (mark) this.restoreMark(sessionId, mark);
  }

  private restoreMark(sessionId: string, mark: NonNullable<Session['restartInterrupt']>): void {
    this.p.store.setRestartInterrupt(sessionId, mark);
    const back = this.p.store.getSession(sessionId);
    if (back) this.p.emitSession(back);
  }

  /** True when the note and Enter were both written. False when the terminal is already gone (the caller puts the mark back). */
  private async type(terminalId: string, why: 'continue' | 'auto'): Promise<boolean> {
    const terminals = this.p.terminals();
    if (!terminals?.has(terminalId)) return false;
    const sleep = this.p.sleep ?? wait;
    await sleep(RESTART_RESUME.terminalTypeDelayMs);
    if (!terminals.has(terminalId)) return false;
    terminals.write(terminalId, RESTART_RESUME.note);
    await sleep(RESTART_RESUME.terminalTypeDelayMs); // typed text and Enter apart: Claude Code reads one chunk as a paste
    if (!terminals.has(terminalId)) return false;
    terminals.write(terminalId, '\r');
    this.p.log(`terminal ${terminalId}: restart note typed (${why})`);
    return true;
  }

  // ---- auto-continue at launch ----

  /**
   * After a launch: chats of the given (open) projects that were WORKING carry on, when the setting (or the project's own choice) is on.
   * Chat-view chats are continued here, one after another; terminal chats continue when their tab is first shown and the CLI is up
   * (`terminalReady`). A chat that was waiting on an approval or answer is never continued here.
   */
  async autoContinue(projectIds: ReadonlySet<string>): Promise<string[]> {
    const settings = this.p.settings();
    const sent: string[] = [];
    const sleep = this.p.sleep ?? wait;
    if (settings.autoContinueInterrupted !== true && !Object.values(settings.autoContinueByProject ?? {}).some(Boolean)) return sent;
    await sleep(RESTART_RESUME.autoContinueDelayMs);
    for (const s of this.p.store.listSessions({ includeArchived: false })) {
      if (!projectIds.has(s.projectId) || !s.restartInterrupt || s.handoff) continue;
      if (s.kind === 'shell' || this.p.isAntigravity(s) || this.p.meteredQuiet(s)) continue;
      if (!mayAutoContinue({ settings: this.p.settings(), session: s })) continue;
      try {
        const r = await this.continue(s.id, { auto: true });
        if (r.sent) sent.push(s.id);
      } catch (err) {
        this.p.log(`auto-continue of ${s.id} failed`, err);
      }
      await sleep(RESTART_RESUME.autoContinueSpacingMs);
    }
    return sent;
  }
}

import { TIME_LEDGER, type TimeAgentEnd, type TimeClearCause, type TimeGapCause, type TimeSpanBasis, type TimeSpanKind, type TimeWaitCause } from '@idx/protocol/config-time-ledger';
import type { AttentionKind, SessionStatus } from '@idx/protocol/schemas';

/** What a span names (ids only). */
export interface SpanFacts {
  projectId?: string | null | undefined;
  sessionId?: string | null | undefined;
  cli?: string | null | undefined;
  ticketKey?: string | null | undefined;
  windowId?: string | null | undefined;
}

export interface OpenSpan extends SpanFacts {
  id: string;
  kind: TimeSpanKind;
  start: number;
  basis: TimeSpanBasis;
  cause?: string | null | undefined;
}

/** Where spans go (the DB in the service; an array in tests). */
export interface SpanWriter {
  open(span: OpenSpan): void;
  close(id: string, end: number, endCause: string | null): void;
}

/** A chat as the ledger needs it: its project, CLI, ticket key and how its status is known. */
export interface ChatFacts { projectId: string; cli: string; ticketKey: string | null; basis: TimeSpanBasis }

export interface SpanMachineDeps {
  write: SpanWriter;
  newId: () => string;
  chat: (sessionId: string) => ChatFacts | undefined;
  /** The project in front of a window (focus on the Projects page or a new-chat draft names no chat). */
  windowProject?: ((windowId: string) => string | null) | undefined;
  idleLimitMs?: number | undefined;
}

export interface Presence { idleMs: number; locked: boolean; asleep: boolean; appFocused?: boolean | undefined; at: number }

interface FocusReport { windowId: string; sessionId: string | null; at: number }
interface Live { id: string; start: number }
interface FocusLive extends Live { windowId: string; sessionId: string | null }
interface WaitLive extends Live { cause: TimeWaitCause }
interface GapLive extends Live { cause: TimeGapCause }

const WAIT_KINDS: ReadonlySet<string> = new Set(TIME_LEDGER.waitCauses);

/**
 * IDX-732: the span state machine. Pure: every input carries its own time, every output is a writer call. Inputs are what IDX
 * already knows: the window in front and the chat it shows (renderer focus reports), desktop main's presence (system idle time,
 * screen lock, sleep), chat status changes and the attention items (needs-you). Outputs:
 *
 * - focus: an IDX window is in front AND input within `idleLimitMs` AND not locked / asleep. Ends at the last input when idle.
 * - review: focus on a chat whose reply is finished (status `done`), until a new turn starts or focus moves (part of focus).
 * - agent: a chat's status is `working`, per chat. A Mac asleep ends it (a CLI cannot work then); waking starts it again.
 * - wait: an attention item permission / question / error, from its `since` to the item clearing, with how it cleared.
 * - gap: idle / locked / asleep (and `off` when recording stops), so what was not measured is a row with a reason.
 */
export class SpanMachine {
  private readonly limit: number;
  private presence: Presence | null = null;
  private focusReports = new Map<string, FocusReport>();
  private readonly status = new Map<string, SessionStatus>();
  private readonly agents = new Map<string, Live>();
  private readonly waits = new Map<string, WaitLive>();
  private focus: FocusLive | null = null;
  private review: (Live & { sessionId: string }) | null = null;
  private gap: GapLive | null = null;
  private readonly pendingClear = new Map<string, { cause: TimeClearCause; at: number }>();
  /** Earliest time this recorder has already seen. A wait may start at its own `since` only after that, so a restart does not write hours of waiting that no agent time was recorded for. */
  private awakeFrom = Number.POSITIVE_INFINITY;
  private running = true;

  constructor(private readonly d: SpanMachineDeps) {
    this.limit = d.idleLimitMs ?? TIME_LEDGER.idleLimitMs;
  }

  // ---- inputs ----

  /** A renderer says whether its window is in front and which chat it shows. */
  focusReport(windowId: string, focused: boolean, sessionId: string | null, at: number): void {
    if (focused) this.focusReports.set(windowId, { windowId, sessionId, at });
    else this.focusReports.delete(windowId);
    this.evaluate(at);
  }

  presenceReport(p: Presence): void {
    this.awakeFrom = Math.min(this.awakeFrom, p.at);
    const wasAsleep = this.presence?.asleep === true;
    this.presence = p;
    if (!wasAsleep && p.asleep) this.sleep(p.at);
    else if (wasAsleep && !p.asleep) this.wake(p.at);
    this.evaluate(p.at);
  }

  /** A chat's status changed (the host's `session.event` status broadcast). */
  statusChange(sessionId: string, status: SessionStatus, at: number): void {
    this.awakeFrom = Math.min(this.awakeFrom, at);
    this.status.set(sessionId, status);
    const live = this.agents.get(sessionId);
    if (status === 'working') {
      if (!live && this.running && this.presence?.asleep !== true) this.openAgent(sessionId, at);
    } else if (live) {
      this.close(live, at, endOf(status));
      this.agents.delete(sessionId);
    }
    this.evaluate(at);
  }

  /** A status known at start (no span opens for it; a later change does). */
  seed(sessionId: string, status: SessionStatus): void { this.status.set(sessionId, status); }

  /**
   * The host was frozen from `from` to `to` (the Mac slept without a sleep report reaching the host): focus and agent spans end at
   * `from`, the stretch is an `asleep` gap, and agents still working start again at `to`.
   */
  frozen(from: number, to: number): void {
    if (!this.running || to <= from) return;
    this.endReview(from);
    if (this.focus) { this.close(this.focus, from, null); this.focus = null; }
    for (const [, live] of this.agents) this.close(live, from, 'asleep');
    this.agents.clear();
    if (this.gap) { this.close(this.gap, from, null); this.gap = null; }
    const id = this.d.newId();
    this.d.write.open({ id, kind: 'gap', start: from, basis: 'exact', cause: 'asleep' });
    this.d.write.close(id, to, null);
    if (this.presence?.asleep !== true) for (const [sid, st] of this.status) if (st === 'working') this.openAgent(sid, to);
  }

  /** The full attention list (the host's `attention.changed` broadcast). */
  attention(items: ReadonlyArray<{ sessionId: string; kind: AttentionKind; since: number }>, at: number): void {
    const floor = this.awakeFrom;
    this.awakeFrom = Math.min(this.awakeFrom, at);
    const seen = new Set<string>();
    for (const it of items) {
      if (!WAIT_KINDS.has(it.kind)) continue;
      seen.add(it.sessionId);
      const cause = it.kind as TimeWaitCause;
      const live = this.waits.get(it.sessionId);
      if (live?.cause === cause) continue;
      if (live) { this.close(live, at, 'auto'); this.waits.delete(it.sessionId); }
      if (!this.running) continue;
      // `since` is the request's own time only when this recorder was already awake then. Otherwise the span starts now.
      const start = it.since >= floor && it.since <= at ? it.since : at;
      this.openWait(it.sessionId, cause, start);
    }
    for (const [sessionId, live] of [...this.waits]) {
      if (seen.has(sessionId)) continue;
      this.close(live, at, this.clearCause(sessionId, at));
      this.waits.delete(sessionId);
    }
  }

  /** Something on the phone named this chat (an answer, a stop): a wait clearing soon after was answered from the phone. */
  notePhone(sessionId: string, at: number): void { this.pendingClear.set(sessionId, { cause: 'phone', at }); }

  /** The person dismissed the chat's attention item. */
  noteDismiss(sessionId: string, at: number): void { this.pendingClear.set(sessionId, { cause: 'dismissed', at }); }

  /** Re-evaluate on a timer (idle crossing the limit without any event, a stale presence report). */
  tick(at: number): void { this.evaluate(at); }

  /** Recording switched off: every open span ends now and one `off` gap opens. */
  stop(at: number): void {
    if (!this.running) return;
    this.closeAll(at, 'off');
    this.running = false;
    this.gap = { id: this.d.newId(), start: at, cause: 'off' };
    this.d.write.open({ id: this.gap.id, kind: 'gap', start: at, basis: 'exact', cause: 'off' });
  }

  /** Recording switched back on: the `off` gap ends, spans open again for what is true now. */
  resume(at: number): void {
    if (this.running) return;
    this.running = true;
    if (this.gap) { this.close(this.gap, at, null); this.gap = null; }
    this.reopen(at);
  }

  /** Reset: the rows are gone; forget the ids and open fresh spans for what is true now (without writing a close). */
  forget(at: number): void {
    this.agents.clear(); this.waits.clear(); this.focus = null; this.review = null; this.gap = null;
    if (this.running) this.reopen(at);
    else { this.gap = { id: this.d.newId(), start: at, cause: 'off' }; this.d.write.open({ id: this.gap.id, kind: 'gap', start: at, basis: 'exact', cause: 'off' }); }
  }

  /** The host is stopping: close everything at `at` (a graceful quit; a crash is handled by the heartbeat on the next start). */
  shutdown(at: number): void { this.closeAll(at, null); }

  /** Test / debug view of what is open. */
  snapshot(): { focus: string | null; review: string | null; gap: string | null; agents: string[]; waits: string[]; running: boolean } {
    return {
      focus: this.focus ? this.focus.sessionId ?? `window:${this.focus.windowId}` : null,
      review: this.review?.sessionId ?? null,
      gap: this.gap?.cause ?? null,
      agents: [...this.agents.keys()], waits: [...this.waits.keys()], running: this.running,
    };
  }

  // ---- the rules ----

  private evaluate(at: number): void {
    if (!this.running) return;
    const p = this.presence;
    const fresh = p !== null && at - p.at <= TIME_LEDGER.presenceStaleMs;
    // The last input this report knows about: an idle stretch starts there (not when a tick noticed it) and ends at the next input.
    const lastInput = p ? Math.min(at, Math.max(0, p.at - p.idleMs)) : at;
    // No presence yet = unknown (nothing counted, no gap invented). Presence that stopped arriving = the app is not running: "IDX closed".
    const gapCause: TimeGapCause | null = p === null ? null : !fresh ? 'closed' : p.asleep ? 'asleep' : p.locked ? 'locked' : p.idleMs >= this.limit ? 'idle' : null;

    let idleEndedAt: number | null = null;
    if ((this.gap?.cause ?? null) !== gapCause) {
      if (this.gap) {
        const end = this.gap.cause === 'idle' && gapCause === null ? Math.max(this.gap.start, lastInput) : at;
        if (this.gap.cause === 'idle') idleEndedAt = end;
        this.close(this.gap, end, null);
        this.gap = null;
      }
      if (gapCause) {
        const start = gapCause === 'idle' ? Math.max(lastInput, this.focus?.start ?? 0) : gapCause === 'closed' ? Math.min(at, Math.max(p!.at, this.focus?.start ?? 0)) : at;
        this.gap = { id: this.d.newId(), start, cause: gapCause };
        this.d.write.open({ id: this.gap.id, kind: 'gap', start, basis: 'exact', cause: gapCause });
      }
    }

    // focus
    const front = this.frontReport();
    const target = fresh && gapCause === null && p!.appFocused !== false ? front : null;
    let openedAt: number | null = null;
    const same = this.focus !== null && target !== null && this.focus.windowId === target.windowId && this.focus.sessionId === target.sessionId;
    if (!same) {
      const end = !this.focus ? at : gapCause === 'idle' ? Math.max(this.focus.start, lastInput) : gapCause === 'closed' ? Math.max(this.focus.start, Math.min(at, p!.at)) : at;
      this.endReview(end);
      if (this.focus) { this.close(this.focus, end, null); this.focus = null; }
      if (target) {
        // Back from idle: your time starts at the input that ended it (the idle gap closed there), not at the tick that noticed.
        const start = idleEndedAt ?? at;
        const sid = target.sessionId;
        const facts = sid ? this.d.chat(sid) : undefined;
        const projectId = facts?.projectId ?? this.d.windowProject?.(target.windowId) ?? null;
        this.focus = { id: this.d.newId(), start, windowId: target.windowId, sessionId: sid };
        openedAt = start;
        this.d.write.open({ id: this.focus.id, kind: 'focus', start, basis: 'exact', projectId, sessionId: sid, cli: facts?.cli ?? null, ticketKey: facts?.ticketKey ?? null, windowId: target.windowId });
      }
    }

    // review: part of focus while the chat in front has a finished reply
    const reviewing = this.focus?.sessionId != null && this.status.get(this.focus.sessionId) === 'done' ? this.focus.sessionId : null;
    if ((this.review?.sessionId ?? null) !== reviewing) {
      this.endReview(at);
      if (reviewing && this.focus) {
        const facts = this.d.chat(reviewing);
        const start = openedAt ?? at;
        this.review = { id: this.d.newId(), start, sessionId: reviewing };
        this.d.write.open({ id: this.review.id, kind: 'review', start, basis: 'derived', projectId: facts?.projectId ?? null, sessionId: reviewing, cli: facts?.cli ?? null, ticketKey: facts?.ticketKey ?? null, windowId: this.focus.windowId });
      }
    }
  }

  /** The window reported in front most recently (macOS has one key window; a stale second report never double counts). */
  private frontReport(): FocusReport | null {
    let best: FocusReport | null = null;
    for (const r of this.focusReports.values()) if (!best || r.at >= best.at) best = r;
    return best;
  }

  private endReview(at: number): void {
    if (!this.review) return;
    this.close(this.review, Math.max(this.review.start, at), null);
    this.review = null;
  }

  private sleep(at: number): void {
    for (const [, live] of this.agents) this.close(live, at, 'asleep');
    this.agents.clear();
  }

  private wake(at: number): void {
    if (!this.running) return;
    for (const [sid, st] of this.status) if (st === 'working' && !this.agents.has(sid)) this.openAgent(sid, at);
  }

  private reopen(at: number): void {
    for (const [sid, st] of this.status) if (st === 'working' && this.presence?.asleep !== true) this.openAgent(sid, at);
    this.evaluate(at);
  }

  /** Wait items are re-opened by the next attention broadcast; the service passes the current list right after resume / forget. */
  private openAgent(sessionId: string, at: number): void {
    const facts = this.d.chat(sessionId);
    const live = { id: this.d.newId(), start: at };
    this.agents.set(sessionId, live);
    this.d.write.open({ id: live.id, kind: 'agent', start: at, basis: facts?.basis ?? 'exact', projectId: facts?.projectId ?? null, sessionId, cli: facts?.cli ?? null, ticketKey: facts?.ticketKey ?? null });
  }

  private openWait(sessionId: string, cause: TimeWaitCause, start: number): void {
    const facts = this.d.chat(sessionId);
    const live = { id: this.d.newId(), start, cause };
    this.waits.set(sessionId, live);
    this.d.write.open({ id: live.id, kind: 'wait', start, basis: 'exact', cause, projectId: facts?.projectId ?? null, sessionId, cli: facts?.cli ?? null, ticketKey: facts?.ticketKey ?? null });
  }

  private clearCause(sessionId: string, at: number): TimeClearCause {
    const p = this.pendingClear.get(sessionId);
    this.pendingClear.delete(sessionId);
    if (p && p.cause === 'phone' && at - p.at <= TIME_LEDGER.phoneClearMs) return 'phone';
    if (p && p.cause === 'dismissed' && at - p.at <= TIME_LEDGER.dismissClearMs) return 'dismissed';
    return this.status.get(sessionId) === 'working' ? 'answered' : 'auto';
  }

  private closeAll(at: number, agentEnd: TimeAgentEnd | null): void {
    this.endReview(at);
    if (this.focus) { this.close(this.focus, at, null); this.focus = null; }
    for (const [, live] of this.agents) this.close(live, at, agentEnd);
    this.agents.clear();
    for (const [, live] of this.waits) this.close(live, at, agentEnd === 'off' ? 'auto' : null);
    this.waits.clear();
    if (this.gap) { this.close(this.gap, at, null); this.gap = null; }
  }

  private close(live: Live, end: number, endCause: string | null): void {
    this.d.write.close(live.id, Math.max(live.start, end), endCause);
  }
}

function endOf(status: SessionStatus): TimeAgentEnd {
  switch (status) {
    case 'done': return 'done';
    case 'needs_you': return 'needs_you';
    case 'error': return 'error';
    default: return 'stopped';
  }
}

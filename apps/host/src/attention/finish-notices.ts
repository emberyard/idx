import { FINISH_NOTICE } from '@idx/protocol/config';
import type { SessionEvent, SessionStatus } from '@idx/protocol/schemas';
import { sentences, plainText } from '@idx/protocol/spoken';

/**
 * IDX-1883: the one place that decides "this chat finished, tell the person". A chat OWES a notice from the moment the person sends it a
 * message (typed on the Mac or a phone). It is paid once, when the chat has been quiet for `settleMs`: no turn, and no helper, worker or
 * background job of that chat running. A turn the chat starts by itself (a hand-back, a task notification, a schedule, another chat's
 * note) owes nothing. Errors and requests have their own notices; a stop, an archive, a judged reply or one read at this Mac
 * pays nothing.
 * The debt outlives an error and a restart (ticket 1921): work the app carries on by itself still tells the person. It is paid only after
 * the chat is seen working again, so a restart can never start a burst.
 */
export interface FinishNoticesDeps {
  now(): number;
  /**
   * Null = the chat is gone or archived. `result` = its finished reply: `unread`, `seen` (a window or a phone showed it) or `none`
   * (judged, or there never was one).
   */
  look(sessionId: string): { status: SessionStatus; projectId: string; result: 'unread' | 'seen' | 'none' } | null;
  /** Keyboard or pointer input at this Mac after `ts`. */
  usedMacSince(ts: number): boolean;
  /** What runs inside the chat now. `jobs` leaves out jobs known to never end. */
  holding(sessionId: string): { helpers: boolean; jobs: boolean };
  /** The newest reply's text, or null. */
  reply(sessionId: string): string | null;
  send(notice: { sessionId: string; projectId: string; body: string; tookMs: number }): void;
  log?: ((msg: string, err?: unknown) => void) | undefined;
  /** What is owed, chat id to the time of the message, kept across restarts. */
  load?: (() => Record<string, number>) | undefined;
  save?: ((owed: Record<string, number>) => void) | undefined;
  settleMs?: number | undefined;
  maxJobHoldMs?: number | undefined;
  maxHelperHoldMs?: number | undefined;
  /** Absent = a real interval, only while something is owed. Tests call `tick()`. */
  setInterval?: ((fn: () => void, ms: number) => unknown) | undefined;
  clearInterval?: ((t: unknown) => void) | undefined;
}

interface Owed {
  sentAt: number;
  /** A turn has run (or was running) since the message. */
  turned: boolean;
  /** When the chat stopped having a turn. */
  restedAt?: number | undefined;
  /** Since when nothing at all holds the notice. */
  quietAt?: number | undefined;
}

const busy = (s: SessionStatus): boolean => s === 'working' || s === 'needs_you';

/** The notice's body: the first sentence of the reply, by the same rules the phone's spoken summary uses. */
export function finishBody(reply: string | null): string {
  const first = reply ? sentences(plainText(reply))[0] : undefined;
  if (!first) return FINISH_NOTICE.fallbackBody;
  return first.length > FINISH_NOTICE.bodyMax ? `${first.slice(0, FINISH_NOTICE.bodyMax - 1).trimEnd()}…` : first;
}

export class FinishNotices {
  private readonly owed = new Map<string, Owed>();
  private timer: unknown = null;

  constructor(private readonly d: FinishNoticesDeps) {
    for (const [id, sentAt] of Object.entries(d.load?.() ?? {})) this.owed.set(id, { sentAt, turned: false });
    if (this.owed.size > 0) this.arm();
  }

  private keep(): void {
    try { this.d.save?.(Object.fromEntries([...this.owed].map(([id, o]) => [id, o.sentAt]))); } catch (err) { this.d.log?.('finish notices were not saved', err); }
  }

  /** The person sent this chat a message. A newer message replaces what was owed: one notice. */
  owe(sessionId: string): void {
    const now = this.d.look(sessionId);
    this.owed.set(sessionId, { sentAt: this.d.now(), turned: now !== null && busy(now.status) });
    this.keep();
    this.arm();
  }

  /** Nothing is owed any more: the person stopped the chat, or the message never reached the agent. */
  forget(sessionId: string): void {
    if (this.owed.delete(sessionId)) this.keep();
    this.disarm();
  }

  /** Every host broadcast passes here. */
  observe(event: string, payload: unknown): void {
    if (event !== 'session.event') return;
    const p = payload as { sessionId: string; event: SessionEvent };
    const o = this.owed.get(p.sessionId);
    if (!o || p.event.type !== 'status') return;
    if (p.event.status === 'error') { this.wait(o); return; }
    if (busy(p.event.status)) { o.turned = true; o.restedAt = undefined; o.quietAt = undefined; }
  }

  /** How many chats still owe a notice (tests). */
  get pending(): number { return this.owed.size; }

  tick(): void {
    const had = this.owed.size;
    for (const [id, o] of [...this.owed]) {
      try { this.consider(id, o); } catch (err) { this.owed.delete(id); this.d.log?.(`finish notice for ${id} dropped`, err); }
    }
    if (this.owed.size !== had) this.keep();
    this.disarm();
  }

  dispose(): void {
    this.owed.clear();
    this.disarm();
  }

  private consider(id: string, o: Owed): void {
    const s = this.d.look(id);
    if (!s) { this.owed.delete(id); return; }
    const now = this.d.now();
    if (s.status === 'error') this.wait(o);
    else if (busy(s.status)) { o.turned = true; o.restedAt = undefined; o.quietAt = undefined; return; }
    if (!o.turned) { if (now - o.sentAt > FINISH_NOTICE.maxOwedMs) this.owed.delete(id); return; }
    o.restedAt ??= now;
    const rested = now - o.restedAt;
    const h = this.d.holding(id);
    if ((h.helpers && rested < (this.d.maxHelperHoldMs ?? FINISH_NOTICE.maxHelperHoldMs)) || (h.jobs && rested < (this.d.maxJobHoldMs ?? FINISH_NOTICE.maxJobHoldMs))) {
      o.quietAt = undefined;
      return;
    }
    // A chat read stays `done`, so the status says nothing. `seen` alone only means a focused window had it in front, maybe with
    // nobody there (or the message was sent from the phone): input since the reply is what says the person really read it.
    if (s.result === 'none' || (s.result === 'seen' && this.d.usedMacSince(o.restedAt))) { this.owed.delete(id); return; }
    o.quietAt ??= now;
    if (now - o.quietAt < (this.d.settleMs ?? FINISH_NOTICE.settleMs)) return;
    this.owed.delete(id);
    this.d.send({ sessionId: id, projectId: s.projectId, body: finishBody(this.d.reply(id)), tookMs: now - o.sentAt });
  }

  /** A failed turn pays nothing; the next one that works does. */
  private wait(o: Owed): void {
    o.turned = false;
    o.restedAt = undefined;
    o.quietAt = undefined;
  }

  private arm(): void {
    if (this.timer !== null) return;
    this.timer = (this.d.setInterval ?? ((fn: () => void, ms: number) => { const t = setInterval(fn, ms); t.unref?.(); return t; }))(() => this.tick(), FINISH_NOTICE.tickMs);
  }

  private disarm(): void {
    if (this.timer === null || this.owed.size > 0) return;
    (this.d.clearInterval ?? ((t: unknown) => clearInterval(t as ReturnType<typeof setInterval>)))(this.timer);
    this.timer = null;
  }
}

import { PASSING_RETRY } from '@idx/protocol/config-passing-retry';

export interface PassingRetryDeps {
  now: () => number;
  log: (message: string) => void;
  /** Checked again when the wait ends: the setting is on and the chat still shows this error with nothing else waiting. */
  stillWanted: (sessionId: string, error: string) => boolean;
  /** Sends the Continue through the normal send, in the chat's own mode. */
  carryOn: (sessionId: string) => Promise<unknown>;
  changed: (items: Array<{ sessionId: string; at: number }>) => void;
  /** No carry-on is coming after all: what was held for it goes back to the person. */
  gaveUp: (sessionId: string) => void;
}

interface Waiting { at: number; error: string; timer: ReturnType<typeof setTimeout> }

/**
 * IDX-1899: after a passing error the chat carries on by itself, after each wait in `PASSING_RETRY.delaysMs` and no more often. Kept in memory
 * only, on purpose: a restart forgets every wait, so nothing is ever sent by surprise. Anything the person does in the chat ends the wait.
 */
export class PassingRetry {
  private readonly waiting = new Map<string, Waiting>();
  private readonly tries = new Map<string, number>();
  /** Chats the person stopped: the error a Stop can end in is never retried. */
  private readonly stopped = new Set<string>();

  constructor(private readonly d: PassingRetryDeps) {}

  list(): Array<{ sessionId: string; at: number }> {
    return [...this.waiting].map(([sessionId, w]) => ({ sessionId, at: w.at }));
  }

  isWaiting(sessionId: string): boolean { return this.waiting.has(sessionId); }

  /** A turn failed with a passing error. */
  failed(sessionId: string, error: string): void {
    const delay = PASSING_RETRY.delaysMs[this.tries.get(sessionId) ?? 0];
    if (delay === undefined || this.stopped.has(sessionId) || this.waiting.has(sessionId)) return;
    const timer = setTimeout(() => this.fire(sessionId), delay);
    timer.unref?.();
    this.waiting.set(sessionId, { at: this.d.now() + delay, error, timer });
    this.emit();
  }

  private fire(sessionId: string): void {
    const w = this.waiting.get(sessionId);
    if (!w) return;
    this.cancel(sessionId);
    try {
      if (!this.d.stillWanted(sessionId, w.error)) { this.d.gaveUp(sessionId); return; }
      this.tries.set(sessionId, (this.tries.get(sessionId) ?? 0) + 1);
      void this.d.carryOn(sessionId).catch((e: unknown) => { this.d.log(`carry on for ${sessionId} failed: ${e instanceof Error ? e.message : String(e)}`); this.d.gaveUp(sessionId); });
    } catch (e) { this.d.log(`carry on for ${sessionId} failed: ${e instanceof Error ? e.message : String(e)}`); }
  }

  /** The person cancelled the wait or dismissed the error. */
  drop(sessionId: string): void {
    if (!this.waiting.has(sessionId)) return;
    this.cancel(sessionId);
    this.d.gaveUp(sessionId);
  }

  /** End the wait without a word (a turn running again, a Stop, a reset). */
  cancel(sessionId: string): void {
    const w = this.waiting.get(sessionId);
    if (!w) return;
    clearTimeout(w.timer);
    this.waiting.delete(sessionId);
    this.emit();
  }

  /** The person pressed Stop: nothing carries on until they send again. */
  stop(sessionId: string): void {
    this.stopped.add(sessionId);
    this.cancel(sessionId);
  }

  /** The person sent a message, a turn ended well, or the chat went away: the count starts again. */
  reset(sessionId: string): void {
    this.tries.delete(sessionId);
    this.stopped.delete(sessionId);
    this.cancel(sessionId);
  }

  dispose(): void {
    for (const w of this.waiting.values()) clearTimeout(w.timer);
    this.waiting.clear();
  }

  private emit(): void { this.d.changed(this.list()); }
}

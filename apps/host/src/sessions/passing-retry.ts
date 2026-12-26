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
  gaveUp: (sessionId: string, byPerson?: boolean) => void;
  /** ticket 1915: the waits, kept over a restart. `write(undefined)` forgets them. */
  read: () => string | undefined;
  write: (value: string | undefined) => void;
}

interface Kept { id: string; at: number; error: string; tries: number }

interface Waiting { at: number; error: string; timer: ReturnType<typeof setTimeout> }

/**
 * IDX-1899: after a passing error the chat carries on by itself, after each wait in `PASSING_RETRY.delaysMs` and no more often. A wait under
 * way is kept over a restart, with its count (ticket 1915), so a promised carry-on still happens. Anything the person does in the chat ends it.
 */
export class PassingRetry {
  private readonly waiting = new Map<string, Waiting>();
  private readonly tries = new Map<string, number>();
  /** ticket 1972: Continue is being sent right now. */
  private readonly sending = new Set<string>();
  /** Chats the person stopped: the error a Stop can end in is never retried. */
  private readonly stopped = new Set<string>();

  constructor(private readonly d: PassingRetryDeps) {}

  list(): Array<{ sessionId: string; at: number }> {
    return [...this.waiting].map(([sessionId, w]) => ({ sessionId, at: w.at }));
  }

  isWaiting(sessionId: string): boolean { return this.waiting.has(sessionId); }

  /** A wait is running, or its Continue is on the way. */
  isCarrying(sessionId: string): boolean { return this.waiting.has(sessionId) || this.sending.has(sessionId); }

  /** A turn failed with a passing error. */
  failed(sessionId: string, error: string): void {
    const delay = PASSING_RETRY.delaysMs[this.tries.get(sessionId) ?? 0];
    if (delay === undefined || this.stopped.has(sessionId) || this.waiting.has(sessionId)) return;
    this.wait(sessionId, error, delay);
    this.emit();
  }

  /** At host start: the waits the last host had promised. A time that has passed is due now; `stillWanted` is still asked. */
  restore(): void {
    let kept: Kept[] = [];
    try { const v = JSON.parse(this.d.read() ?? '[]') as unknown; if (Array.isArray(v)) kept = v as Kept[]; } catch { /* unreadable: nothing was promised */ }
    for (const k of kept) {
      if (this.waiting.has(k.id)) continue;
      this.tries.set(k.id, k.tries);
      this.wait(k.id, k.error, Math.max(0, k.at - this.d.now()));
    }
    if (kept.length > 0) this.emit();
  }

  private wait(sessionId: string, error: string, delay: number): void {
    const timer = setTimeout(() => this.fire(sessionId), delay);
    timer.unref?.();
    this.waiting.set(sessionId, { at: this.d.now() + delay, error, timer });
  }

  private fire(sessionId: string): void {
    const w = this.waiting.get(sessionId);
    if (!w) return;
    this.cancel(sessionId);
    try {
      if (!this.d.stillWanted(sessionId, w.error)) { this.d.gaveUp(sessionId); return; }
      this.tries.set(sessionId, (this.tries.get(sessionId) ?? 0) + 1);
      this.sending.add(sessionId);
      void this.d.carryOn(sessionId)
        .catch((e: unknown) => { this.d.log(`carry on for ${sessionId} failed: ${e instanceof Error ? e.message : String(e)}`); this.d.gaveUp(sessionId); })
        .finally(() => this.sending.delete(sessionId));
    } catch (e) { this.d.log(`carry on for ${sessionId} failed: ${e instanceof Error ? e.message : String(e)}`); }
  }

  /** The person cancelled the wait or dismissed the error. */
  drop(sessionId: string): void {
    if (!this.waiting.has(sessionId)) return;
    this.cancel(sessionId);
    this.d.gaveUp(sessionId, true);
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

  private emit(): void {
    this.d.write(this.waiting.size === 0 ? undefined : JSON.stringify([...this.waiting].map(([id, w]): Kept => ({ id, at: w.at, error: w.error, tries: this.tries.get(id) ?? 0 }))));
    this.d.changed(this.list());
  }
}

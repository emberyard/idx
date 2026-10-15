import type { DeltaEvent } from '@idx/protocol/driver';
import type { SessionEvent } from '@idx/protocol/schemas';

type Delta = Extract<SessionEvent, { type: 'delta' }>;

/**
 * Coalesces a driver's streaming text deltas (one per token, often hundreds per second) into at most
 * one `delta` event per window and message part, even when deltas of several messages interleave. Same
 * wire event, longer `text`: the renderer applies it the same way. The owner calls `flush()` before
 * emitting any other event of the session, so ordering holds.
 */
export class DeltaBatcher {
  private pending: Delta[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private lastFlushAt = 0;

  constructor(private readonly emit: (event: Delta) => void, private readonly windowMs: number) {}

  push(d: DeltaEvent): void {
    // Merge into this message's latest pending part when it is the same kind (interleaved messages each
    // still leave as one event); a change of kind (thinking → text) starts a new part, keeping part order.
    let last: Delta | undefined;
    for (let i = this.pending.length - 1; i >= 0 && !last; i--) if (this.pending[i]!.messageId === d.messageId) last = this.pending[i];
    if (last && last.kind === d.kind) last.text += d.text;
    else this.pending.push({ type: 'delta', messageId: d.messageId, kind: d.kind, text: d.text });
    // IDX-254: after a quiet spell the first words leave on the next tick (not a whole window later); a stream still leaves at
    // most one event per window, so the renderer's load is unchanged.
    this.timer ??= setTimeout(() => { this.timer = null; this.flush(); }, Math.max(0, this.windowMs - (Date.now() - this.lastFlushAt)));
  }

  flush(): void {
    if (this.timer !== null) { clearTimeout(this.timer); this.timer = null; }
    if (this.pending.length === 0) return;
    this.lastFlushAt = Date.now();
    const out = this.pending;
    this.pending = [];
    for (const d of out) this.emit(d);
  }

  dispose(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.pending = [];
  }
}

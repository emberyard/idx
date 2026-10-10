import type { DeltaEvent } from '@idx/protocol/driver';
import type { SessionEvent } from '@idx/protocol/schemas';

type Delta = Extract<SessionEvent, { type: 'delta' }>;

/**
 * Coalesces a driver's streaming text deltas (one per token, often hundreds per second) into at most
 * one `delta` event per window and message part. Same wire event, longer `text`: the renderer applies it
 * the same way. The owner calls `flush()` before emitting any other event of the session, so ordering holds.
 */
export class DeltaBatcher {
  private pending: Delta[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly emit: (event: Delta) => void, private readonly windowMs: number) {}

  push(d: DeltaEvent): void {
    const last = this.pending.at(-1);
    if (last && last.messageId === d.messageId && last.kind === d.kind) last.text += d.text;
    else this.pending.push({ type: 'delta', messageId: d.messageId, kind: d.kind, text: d.text });
    this.timer ??= setTimeout(() => { this.timer = null; this.flush(); }, this.windowMs);
  }

  flush(): void {
    if (this.timer !== null) { clearTimeout(this.timer); this.timer = null; }
    if (this.pending.length === 0) return;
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

import { PERF } from '#config';
import type { SessionEvent } from '../host/rpc';

type Delta = Extract<SessionEvent, { type: 'delta' }>;
type Cancel = () => void;
export interface QueueScheduler {
  /** Next animation frame. */
  frame(cb: () => void): Cancel;
  /** Safety net when frames are throttled (hidden or occluded window). */
  fallback(cb: () => void): Cancel;
}

const browserScheduler: QueueScheduler = {
  frame: (cb) => {
    if (typeof requestAnimationFrame !== 'function') return () => undefined; // no frames (test DOM): the fallback timer flushes
    const id = requestAnimationFrame(cb);
    return () => cancelAnimationFrame(id);
  },
  fallback: (cb) => { const id = window.setTimeout(cb, PERF.deltaFlushFallbackMs); return () => window.clearTimeout(id); },
};

export interface SessionEventQueue {
  push(ev: SessionEvent): void;
  flush(): void;
  dispose(): void;
}

/**
 * Streaming deltas arrive many times a frame; applying each one re-renders the transcript. Deltas are held
 * and applied once per animation frame (runs for the same message part merged); every other event applies
 * immediately, after the deltas queued before it, so order is preserved.
 */
export function createSessionEventQueue(apply: (batch: SessionEvent[]) => void, scheduler: QueueScheduler = browserScheduler): SessionEventQueue {
  let pending: Delta[] = [];
  let cancels: Cancel[] = [];
  const unschedule = () => { for (const c of cancels) c(); cancels = []; };
  const take = (): SessionEvent[] => { const out = pending; pending = []; unschedule(); return out; };
  const flush = () => { if (pending.length > 0) apply(take()); };
  return {
    push(ev) {
      if (ev.type !== 'delta') { apply([...take(), ev]); return; }
      const last = pending.at(-1);
      if (last && last.sessionId === ev.sessionId && last.messageId === ev.messageId && last.kind === ev.kind) {
        pending[pending.length - 1] = { ...last, text: last.text + ev.text };
      } else pending.push(ev);
      if (cancels.length === 0) cancels = [scheduler.frame(flush), scheduler.fallback(flush)];
    },
    flush,
    dispose() { pending = []; unschedule(); },
  };
}

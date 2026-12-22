import { PERF } from '#config';
import type { SessionEvent } from '../host/rpc';

type Delta = Extract<SessionEvent, { type: 'delta' }>;
type Batched = Extract<SessionEvent, { type: 'delta' | 'message' }>;
const batched = (ev: SessionEvent): ev is Batched => ev.type === 'delta' || ev.type === 'message';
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

const queues = new Set<() => void>();
/** ticket 1870: a history page already holds the events that arrived before it: apply them first, so no held delta is added to it twice. */
export const flushSessionEvents = (): void => { for (const f of queues) f(); };

/**
 * Streaming deltas and messages arrive many times a frame (a reply streaming, a burst of history after a
 * resume); applying each one re-renders the transcript and lays the window out again. They are held and
 * applied once per animation frame (delta runs for the same message part merged). Every other event
 * (status, permission, session) applies immediately, after everything queued before it, so order is kept.
 */
export function createSessionEventQueue(apply: (batch: SessionEvent[]) => void, scheduler: QueueScheduler = browserScheduler): SessionEventQueue {
  let pending: Batched[] = [];
  let cancels: Cancel[] = [];
  const unschedule = () => { for (const c of cancels) c(); cancels = []; };
  const take = (): SessionEvent[] => { const out = pending; pending = []; unschedule(); return out; };
  const flush = () => { if (pending.length > 0) apply(take()); };
  queues.add(flush);
  return {
    push(ev) {
      if (!batched(ev)) { apply([...take(), ev]); return; }
      const last = pending.at(-1);
      if (ev.type === 'delta' && last?.type === 'delta' && last.sessionId === ev.sessionId && last.messageId === ev.messageId && last.kind === ev.kind) {
        pending[pending.length - 1] = { ...last, text: last.text + ev.text } satisfies Delta;
      } else pending.push(ev);
      if (cancels.length === 0) cancels = [scheduler.frame(flush), scheduler.fallback(flush)];
    },
    flush,
    dispose() { pending = []; unschedule(); queues.delete(flush); },
  };
}

import { CHAT_HISTORY } from '#config';

/**
 * ticket 697: turns the stream of wheel events a Mac trackpad sends into at most one "swipe left / right" per gesture.
 * A gesture is the run of events with gaps shorter than `settleMs` (the finger lift and the momentum tail count as part of it).
 * It fires once, when the sideways distance reaches `minDeltaX` and up/down stays within `maxDriftRatio` of it, so a diagonal
 * scroll through a long chat never counts. Returns -1 for a swipe right (Back, like a browser) and 1 for a swipe left (Forward).
 */
export interface SwipeTracker {
  feed(dx: number, dy: number, now: number): -1 | 1 | null;
  /** The gesture belongs to something else (a code block scrolling sideways): nothing fires until it ends. */
  claim(now: number): void;
}

export function createSwipeTracker(cfg: { minDeltaX: number; maxDriftRatio: number; settleMs: number } = CHAT_HISTORY.swipe): SwipeTracker {
  let last = Number.NEGATIVE_INFINITY;
  let x = 0;
  let y = 0;
  let done = false;
  const begin = (now: number) => {
    if (now - last > cfg.settleMs) { x = 0; y = 0; done = false; }
    last = now;
  };
  return {
    feed(dx, dy, now) {
      begin(now);
      if (done) return null;
      x += dx;
      y += dy;
      if (Math.abs(x) < cfg.minDeltaX) return null;
      if (Math.abs(y) > Math.abs(x) * cfg.maxDriftRatio) { done = true; return null; }
      done = true;
      return x < 0 ? -1 : 1;
    },
    claim(now) { begin(now); done = true; },
  };
}

/**
 * ticket 1606: the ONE writer of the transcript's "stay at the bottom" scroll. Every trigger (a scroll event, a resize, a content commit, the
 * visibility probe) only asks; the writer
 *  - writes at once (before paint) but only while the view is not already at the bottom, so many asks in a frame are one write,
 *  - writes nothing when already at the bottom (a no-op write still fires a scroll event and feeds the next ask),
 *  - waits while the reader is moving the view (a pin against a trackpad flick is the up/down shake),
 * and a pin that was deferred is written once after the reader stops.
 */
export interface PinHost {
  /** scrollHeight - clientHeight - scrollTop right now. */
  distance(): number;
  /** The one scrollTop write (to the end). */
  write(): void;
  now(): number;
  later(fn: () => void, ms: number): () => void;
  /** ticket 1690: still wanted? A pin deferred while the reader moved is dropped if they scrolled away meanwhile. */
  wanted?(): boolean;
}

export function createPinWriter(host: PinHost, quietMs: number) {
  let lastInput = Number.NEGATIVE_INFINITY;
  let cancel: (() => void) | null = null;
  const run = () => {
    cancel = null;
    if (host.wanted && !host.wanted()) return;
    if (Math.abs(host.distance()) <= 0.5) return;
    const wait = quietMs - (host.now() - lastInput);
    if (wait > 0) { cancel = host.later(run, wait); return; }
    host.write();
  };
  return {
    /** Ask for a pin. Written now (so it lands before paint); a second ask finds the view at the bottom and writes nothing. A deferred pin is asked once. */
    request(): void { if (cancel === null) run(); },
    /** The reader moved the view (wheel, touch, key, pointer). */
    input(): void { lastInput = host.now(); },
    /** An explicit jump: write now, whatever the reader did. */
    force(): void { cancel?.(); cancel = null; lastInput = Number.NEGATIVE_INFINITY; if (Math.abs(host.distance()) > 0.5) host.write(); },
    dispose(): void { cancel?.(); cancel = null; },
  };
}

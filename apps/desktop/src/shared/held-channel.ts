/**
 * IDX-41: a one-way channel whose messages are held until subscribers arrive, so a menu command sent to a window that
 * is still booting is delivered instead of dropped. The backlog is flushed on the next task after the first subscribe,
 * to every subscriber by then (React registers all of a commit's effects in one task, and each handles only some
 * commands). At most `max` are held; the oldest go first.
 */
export function heldChannel<T>(listen: (deliver: (msg: T) => void) => void, max: number): { subscribe(cb: (msg: T) => void): () => void } {
  const held: T[] = [];
  const subs = new Set<(msg: T) => void>();
  listen((msg) => {
    if (subs.size > 0 && held.length === 0) { for (const s of subs) s(msg); return; }
    held.push(msg);
    if (held.length > max) held.shift();
  });
  return {
    subscribe(cb) {
      subs.add(cb);
      if (held.length > 0) {
        setTimeout(() => { for (const msg of held.splice(0)) for (const s of subs) s(msg); }, 0);
      }
      return () => { subs.delete(cb); };
    },
  };
}

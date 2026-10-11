/**
 * IDX-41: a one-way channel whose messages are held until the first subscriber arrives (then flushed in order), so a
 * menu command sent to a window that is still booting is delivered instead of dropped. At most `max` are held; the
 * oldest go first.
 */
export function heldChannel<T>(listen: (deliver: (msg: T) => void) => void, max: number): { subscribe(cb: (msg: T) => void): () => void } {
  const held: T[] = [];
  const subs = new Set<(msg: T) => void>();
  listen((msg) => {
    if (subs.size > 0) { for (const s of subs) s(msg); return; }
    held.push(msg);
    if (held.length > max) held.shift();
  });
  return {
    subscribe(cb) {
      subs.add(cb);
      for (const msg of held.splice(0)) cb(msg);
      return () => { subs.delete(cb); };
    },
  };
}

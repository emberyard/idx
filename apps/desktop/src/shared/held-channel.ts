/**
 * IDX-41: a one-way channel whose messages are held until subscribers arrive, so a menu command sent to a window that
 * is still booting is delivered instead of dropped. The backlog is flushed on the next task after the first subscribe,
 * to every subscriber by then (React registers all of a commit's effects in one task, and each handles only some
 * commands). At most `max` are held; the oldest go first.
 */
export function heldChannel<T>(listen: (deliver: (msg: T) => void) => void, max: number): { subscribe(cb: (msg: T) => void): () => void } {
  const held: T[] = [];
  const subs = new Set<(msg: T) => void>();
  const tell = (msg: T): void => {
    for (const s of subs) {
      try { s(msg); } catch { /* one handler must not drop the message for the others */ }
    }
  };
  listen((msg) => {
    if (subs.size > 0 && held.length === 0) { tell(msg); return; }
    held.push(msg);
    if (held.length > max) held.shift();
  });
  return {
    subscribe(cb) {
      subs.add(cb);
      if (held.length > 0) {
        setTimeout(() => { for (const msg of held.splice(0)) tell(msg); }, 0);
      }
      return () => { subs.delete(cb); };
    },
  };
}

/**
 * Polish A: a channel that carries a current value (the host endpoint). Listening starts at preload time and every new
 * subscriber gets the latest value on the next task. The early window ("Starting…") subscribed from a React effect,
 * after its bundle loaded; when the host came up first, main's one hostChanged message arrived with no listener and the
 * window stayed on "Starting…" forever (about 1 launch in 4 on a fast machine).
 */
export function latestChannel<T>(listen: (deliver: (msg: T) => void) => void): { subscribe(cb: (msg: T) => void): () => void } {
  let latest: { v: T; n: number } | null = null;
  const subs = new Map<(msg: T) => void, number>(); // subscriber → number of the last value it got (0 = none)
  listen((msg) => {
    const n = (latest?.n ?? 0) + 1;
    latest = { v: msg, n };
    for (const [s, seen] of subs) {
      if (seen >= n) continue;
      try { s(msg); } catch { continue; }
      subs.set(s, n);
    }
  });
  return {
    subscribe(cb) {
      subs.set(cb, 0);
      if (latest) {
        setTimeout(() => {
          // Only if nothing newer reached it meanwhile (a live value already did): never replay a stale endpoint.
          const cur = latest;
          if (!cur || !subs.has(cb) || (subs.get(cb) ?? 0) >= cur.n) return;
          subs.set(cb, cur.n);
          cb(cur.v);
        }, 0);
      }
      return () => { subs.delete(cb); };
    },
  };
}

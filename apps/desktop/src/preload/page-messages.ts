/**
 * IDX-1361 (review 4 of #1317, L4-1): a local page that another folder's page caused (a frame it built, a link it was clicked through) gets
 * no `message` from any other origin. Without this, the page that caused it could still `postMessage` into it, and a target that writes
 * message data into itself as HTML would run that data in its folder's origin. The same rule as the query, hash and window.name: the target
 * gets no input chosen by the first page. Messages from its own folder's origin (and to itself) still arrive.
 *
 * How (checked on Electron 44.7.0 / Chromium 152): listeners of every world share one list per target, fired in the order they were added
 * (a capturing one has no head start at the target), and `stopImmediatePropagation()` in one world stops the rest in all worlds. So the
 * isolated-world preload adds its listener on `window` before any of the page's own script exists, and it is always first: the page cannot
 * remove it (it never sees the function), add one ahead of it, or reach the event before it (`message` is dispatched at `window` only).
 * A MessagePort or anything else in a foreign message never reaches the page either.
 */

/** Marks a window whose messages are locked (on the isolated-world global; a same-origin child frame's preload reads it from its parent). */
export const MESSAGE_LOCK_KEY = '__idxForeignMessagesDropped';

/** True when a message must not reach the page: it comes from another origin (an opaque origin never matches) and not from the page itself. */
export function isForeignMessage(origin: string, ownOrigin: string, fromSelf: boolean): boolean {
  if (fromSelf) return false;
  return ownOrigin === 'null' || origin !== ownOrigin;
}

type MsgTarget = {
  origin: string;
  addEventListener(type: string, fn: (e: { origin: string; source: unknown; stopImmediatePropagation(): void }) => void, capture: boolean): void;
};

/** Locks `win` (a window, or a same-origin child window): every later listener, in any world, misses a foreign message. Once per window. */
export function lockMessages(win: MsgTarget, onDrop?: (origin: string) => void): boolean {
  try {
    if ((win as unknown as Record<string, unknown>)[MESSAGE_LOCK_KEY] === true) return false;
    Object.defineProperty(win, MESSAGE_LOCK_KEY, { value: true });
  } catch { return false; } // another origin: its own preload or gate decides
  const drop = (e: { origin: string; source: unknown; stopImmediatePropagation(): void }): void => {
    if (!isForeignMessage(e.origin, win.origin, e.source === win)) return;
    e.stopImmediatePropagation();
    onDrop?.(e.origin);
  };
  win.addEventListener('message', drop, true);
  win.addEventListener('messageerror', drop, true);
  return true;
}

/** True when this document's same-origin parent is locked (a frame a locked page holds inherits the lock). */
export function parentIsLocked(win: { parent: unknown }): boolean {
  try { return win.parent !== win && (win.parent as Record<string, unknown>)[MESSAGE_LOCK_KEY] === true; } catch { return false; }
}

/**
 * The main-world half, for child frames that never run the preload (a frame a script builds stays on its first about:blank document):
 * the first time the page reaches such a frame's window through `contentWindow` or `contentDocument`, that window is locked with the
 * page's own pristine functions, so it is locked before the page can add a listener there. The isolated-world observer locks the same
 * windows a moment later in any case (a window reached only through `frames[i]` in the same task that built the frame is the gap).
 * Electron runs it through contextBridge.executeInMainWorld, which SERIALISES it: it must use nothing from outside its body.
 */
export function lockChildMessagesMainWorld(): void {
  const g = globalThis as unknown as Record<string, { prototype: object } | undefined> & { EventTarget?: { prototype: { addEventListener: (...a: unknown[]) => void } }; WeakSet: WeakSetConstructor };
  const add = g.EventTarget?.prototype.addEventListener;
  if (!add) return;
  const done = new g.WeakSet<object>();
  const lock = (w: unknown): void => {
    if (!w || typeof w !== 'object' || done.has(w)) return;
    let own: string;
    try { own = String((w as { origin: string }).origin); } catch { return; } // another origin
    done.add(w);
    const drop = (e: { origin: string; source: unknown; stopImmediatePropagation(): void }): void => {
      if (e.source === w) return;
      if (own === 'null' || e.origin !== own) e.stopImmediatePropagation();
    };
    try { add.call(w, 'message', drop, true); add.call(w, 'messageerror', drop, true); } catch { /* gone */ }
  };
  for (const cls of ['HTMLIFrameElement', 'HTMLFrameElement', 'HTMLObjectElement']) {
    const proto = g[cls]?.prototype;
    if (!proto) continue;
    for (const prop of ['contentWindow', 'contentDocument']) {
      const d = Object.getOwnPropertyDescriptor(proto, prop);
      if (!d || !d.get) continue;
      const get = d.get;
      Object.defineProperty(proto, prop, {
        ...d,
        get(this: unknown) {
          const v = get.call(this) as unknown;
          lock(prop === 'contentWindow' ? v : (v as { defaultView?: unknown } | null)?.defaultView);
          return v;
        },
      });
    }
  }
}

import { act } from '@testing-library/react';

/** A controllable ResizeObserver: tests call `resizeAll(width)` to simulate the element's measured width. */
export function installResizeObserver() {
  const observers = new Set<{ cb: ResizeObserverCallback; els: Element[]; self: ResizeObserver }>();
  class FakeRO {
    private rec: { cb: ResizeObserverCallback; els: Element[]; self: ResizeObserver };
    constructor(cb: ResizeObserverCallback) { this.rec = { cb, els: [], self: this as unknown as ResizeObserver }; observers.add(this.rec); }
    observe(el: Element) { this.rec.els.push(el); }
    unobserve() {}
    disconnect() { observers.delete(this.rec); }
  }
  const prev = globalThis.ResizeObserver;
  globalThis.ResizeObserver = FakeRO as unknown as typeof ResizeObserver;
  return {
    resizeAll(width: number, match?: (el: Element) => boolean) {
      act(() => {
        for (const o of [...observers]) {
          const els = o.els.filter((e) => !match || match(e));
          if (els.length === 0) continue;
          o.cb(els.map((target) => ({ target, contentRect: { width } } as unknown as ResizeObserverEntry)), o.self);
        }
      });
    },
    restore() { globalThis.ResizeObserver = prev; },
  };
}

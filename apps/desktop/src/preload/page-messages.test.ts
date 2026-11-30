import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { MESSAGE_LOCK_KEY, isForeignMessage, lockChildMessagesMainWorld, lockMessages, parentIsLocked } from './page-messages';

// IDX-1361 (L4-1): a page another folder's page caused gets no message from another origin.
const OWN = 'idx-page://b0b0';
const OTHER = 'idx-page://a1a1';

/** A stand-in for one window: listeners of every world in one list, in the order added; stopImmediatePropagation ends the dispatch. */
class FakeWindow {
  readonly got: string[] = [];
  private readonly listeners: Array<{ type: string; fn: (e: FakeEvent) => void }> = [];
  constructor(readonly origin: string) {}
  addEventListener(type: string, fn: (e: FakeEvent) => void): void { this.listeners.push({ type, fn }); }
  dispatch(type: string, origin: string, data: string, source: unknown = null): void {
    const e = new FakeEvent(origin, data, source);
    for (const l of this.listeners) { if (l.type !== type) continue; l.fn(e); if (e.stopped) return; }
  }
}
class FakeEvent {
  stopped = false;
  constructor(readonly origin: string, readonly data: string, readonly source: unknown) {}
  stopImmediatePropagation(): void { this.stopped = true; }
}

describe('IDX-1361: which messages are foreign', () => {
  it('another origin is foreign; the page\'s own origin is not', () => {
    expect(isForeignMessage(OTHER, OWN, false)).toBe(true);
    expect(isForeignMessage(OWN, OWN, false)).toBe(false);
    expect(isForeignMessage('https://x.test', OWN, false)).toBe(true);
  });
  it('an opaque sender never matches, even an opaque page (a sandboxed frame), unless it is the page itself', () => {
    expect(isForeignMessage('null', OWN, false)).toBe(true);
    expect(isForeignMessage('null', 'null', false)).toBe(true);
    expect(isForeignMessage('null', 'null', true)).toBe(false);
  });
});

describe('IDX-1361: lockMessages', () => {
  it('stops the page\'s own listeners, added later, for a foreign message; same-origin and self messages arrive', () => {
    const w = new FakeWindow(OWN);
    const drops: string[] = [];
    expect(lockMessages(w, (o) => drops.push(o))).toBe(true);
    w.addEventListener('message', (e) => w.got.push(`capture:${e.data}`));
    w.addEventListener('message', (e) => w.got.push(`bubble:${e.data}`));
    w.dispatch('message', OTHER, 'payload');
    w.dispatch('messageerror', OTHER, 'bad');
    w.dispatch('message', OWN, 'same');
    w.dispatch('message', 'null', 'self', w);
    expect(w.got).toEqual(['capture:same', 'bubble:same', 'capture:self', 'bubble:self']);
    expect(drops).toEqual([OTHER, OTHER]);
  });
  it('locks a window once, and marks it so a same-origin child frame inherits the lock', () => {
    const w = new FakeWindow(OWN);
    expect(lockMessages(w)).toBe(true);
    expect(lockMessages(w)).toBe(false);
    expect((w as unknown as Record<string, unknown>)[MESSAGE_LOCK_KEY]).toBe(true);
    const child = { parent: w };
    expect(parentIsLocked(child)).toBe(true);
    expect(parentIsLocked({ parent: new FakeWindow(OWN) })).toBe(false);
  });
  it('a top window (its own parent) or a parent of another origin (access throws) passes no lock on', () => {
    const top: { parent: unknown } = { parent: null }; top.parent = top;
    expect(parentIsLocked(top)).toBe(false);
    const crossOrigin = { get parent(): unknown { throw new Error('SecurityError'); } };
    expect(parentIsLocked(crossOrigin)).toBe(false);
  });
});

// The main-world half is serialised by Electron (executeInMainWorld): run from its source text in a fresh context with stand-ins.
const SETUP = `
class EventTarget { constructor() { this.l = []; } addEventListener(t, fn) { this.l.push({ t, fn }); }
  dispatch(t, origin, data, source) { const e = { origin, data, source, stopped: false, stopImmediatePropagation() { this.stopped = true; } };
    for (const x of this.l) { if (x.t !== t) continue; x.fn(e); if (e.stopped) return; } } }
class Win extends EventTarget { constructor(origin) { super(); this._o = origin; this.got = []; }
  get origin() { if (this._o === 'cross') throw new Error('SecurityError'); return this._o; } }
class HTMLIFrameElement { constructor(w) { this._w = w; } }
Object.defineProperty(HTMLIFrameElement.prototype, 'contentWindow', { configurable: true, get() { return this._w; } });
Object.defineProperty(HTMLIFrameElement.prototype, 'contentDocument', { configurable: true, get() { return this._w && this._w._o !== 'cross' ? { defaultView: this._w } : null; } });
Object.assign(globalThis, { EventTarget, HTMLIFrameElement });
`;
const run = (body: string): unknown => runInNewContext(`${SETUP}\n(${lockChildMessagesMainWorld.toString()})();\n${body}`);

describe('IDX-1361: the main-world lock for frames that never run the preload', () => {
  it('a script-built frame\'s window is locked the first time the page reaches it, before the page adds its listener', () => {
    expect(run(`const w = new Win('${OWN}'); const f = new HTMLIFrameElement(w);
      f.contentWindow.addEventListener('message', (e) => w.got.push(e.data));
      w.dispatch('message', '${OTHER}', 'payload'); w.dispatch('message', '${OWN}', 'same'); w.dispatch('message', 'null', 'self', w); w.got`))
      .toEqual(['same', 'self']);
  });
  it('through contentDocument.defaultView too, once per window; a frame of another origin is left to its own preload', () => {
    expect(run(`const w = new Win('${OWN}'); const f = new HTMLIFrameElement(w); f.contentDocument.defaultView; f.contentWindow; f.contentDocument;
      const c = new Win('cross'); const g = new HTMLIFrameElement(c); g.contentWindow;
      [w.l.length, c.l.length]`)).toEqual([2, 0]);
  });
});

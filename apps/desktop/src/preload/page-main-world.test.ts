import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { patchMainWorld } from './page-main-world';

// IDX-1360 (L2-3): the main-world half of the address mapping. Electron serialises the function (executeInMainWorld), so it is run here
// from its source text in a fresh context with minimal stand-ins for the DOM classes.
const SETUP = `
class Element { constructor() { this.attrs = {}; this.localName = 'x'; this.textContent = null; }
  getAttribute(n) { return n in this.attrs ? this.attrs[n] : null; } setAttribute(n, v) { this.attrs[n.toLowerCase()] = String(v); }
  setAttributeNS(_ns, n, v) { this.attrs[n.toLowerCase()] = String(v); } querySelectorAll() { return this.kids || []; }
  attachShadow(init) { return { mode: init.mode, host: this }; } }
const reflect = (cls, prop, attr) => Object.defineProperty(cls.prototype, prop, { configurable: true, enumerable: true,
  get() { return this.getAttribute(attr) || ''; }, set(v) { this.attrs[attr] = String(v); } });
class HTMLElement extends Element {}
class HTMLImageElement extends HTMLElement {} reflect(HTMLImageElement, 'src', 'src'); reflect(HTMLImageElement, 'srcset', 'srcset');
class HTMLIFrameElement extends HTMLElement {} reflect(HTMLIFrameElement, 'src', 'src');
class HTMLMediaElement extends HTMLElement {} reflect(HTMLMediaElement, 'src', 'src');
class HTMLLinkElement extends HTMLElement {} reflect(HTMLLinkElement, 'href', 'href');
const observed = [];
class MutationObserver { constructor(cb) { this.cb = cb; } observe(n, o) { observed.push({ n, o, cb: this.cb }); } }
// as in a page: the DOM classes are properties of the global object
Object.assign(globalThis, { Element, HTMLElement, HTMLImageElement, HTMLIFrameElement, HTMLMediaElement, HTMLLinkElement, MutationObserver });
`;
const run = (body: string): unknown => runInNewContext(`${SETUP}\n(${patchMainWorld.toString()})('idx-page://file');\n${body}`);

describe('IDX-1360 L2-3: images and frames built by script, and open shadow roots', () => {
  it('a detached new Image() (never added to the page) is mapped as its src is set', () => {
    expect(run(`const i = new HTMLImageElement(); i.src = 'file:///Users/sam/r/a.png'; i.srcset = 'file:///a.png 1x, file://localhost/b.png 2x'; [i.src, i.srcset]`))
      .toEqual(['idx-page://file/Users/sam/r/a.png', 'idx-page://file/a.png 1x, idx-page://file/b.png 2x']);
  });
  it('a frame built detached, by property or by setAttribute, is mapped before it is added', () => {
    expect(run(`const f = new HTMLIFrameElement(); f.src = 'FILE:///x/b.html'; const g = new HTMLIFrameElement(); g.setAttribute('SRC', 'file:///x/c.html#h'); [f.src, g.getAttribute('src')]`))
      .toEqual(['idx-page://file/x/b.html', 'idx-page://file/x/c.html#h']);
  });
  it('web addresses, text attributes and non-strings are untouched', () => {
    expect(run(`const i = new HTMLImageElement(); i.src = 'https://x.test/a.png'; i.setAttribute('title', 'file:///t'); i.setAttribute('style', 'background:url(file:///s.png)'); [i.src, i.getAttribute('title'), i.getAttribute('style')]`))
      .toEqual(['https://x.test/a.png', 'file:///t', 'background:url(idx-page://file/s.png)']);
  });
  it('an open shadow root gets an observer that maps what is added inside it; a closed one is left alone', () => {
    expect(run(`const h = new HTMLElement(); const r = h.attachShadow({ mode: 'open' }); h.attachShadow({ mode: 'closed' });
      const img = new Element(); img.attrs.src = 'file:///in/shadow.png'; observed[0].cb([{ type: 'childList', target: r, addedNodes: [img] }]);
      [observed.length, observed[0].n === r, img.getAttribute('src')]`)).toEqual([1, true, 'idx-page://file/in/shadow.png']);
  });
});

/**
 * IDX-1360 (review 2 of #1316, L2-3; function only, not security): the part of the address mapping that must run in the page's MAIN world.
 * The isolated-world MutationObserver (page-addresses.ts) sees only elements in the document. An image a script builds and never adds
 * (`new Image()` for a preload or a canvas), an element given its address before it is added, and elements inside an open shadow root
 * never reach it. Here the address setters and setAttribute of those elements map a file:// address as it is set, and every open shadow
 * root gets the same observer. The page can undo this, but that only stops its own images loading: the mapping grants nothing, and every
 * mapped address still goes through the session gate.
 *
 * Electron runs `patchMainWorld` through contextBridge.executeInMainWorld, which SERIALISES it: it must use nothing from outside its body.
 */
export function patchMainWorld(router: string): void {
  const w = globalThis as unknown as Record<string, { prototype: object } | undefined>;
  const FILE = /^(\s*)file:\/\/(?:localhost)?(?=\/)/i;
  const SRCSET = /(^|,)(\s*)file:\/\/(?:localhost)?(?=\/)/gi;
  const CSS_URL = /(url\(\s*['"]?)\s*file:\/\/(?:localhost)?(?=\/)/gi;
  const CSS_IMPORT = /(@import\s+['"])\s*file:\/\/(?:localhost)?(?=\/)/gi;
  const ATTRS = ['src', 'href', 'srcset', 'imagesrcset', 'poster', 'data', 'action', 'xlink:href', 'style'];
  const css = (v: string): string => v.replace(CSS_URL, `$1${router}`).replace(CSS_IMPORT, `$1${router}`);
  const map = (name: string, v: unknown): unknown => {
    if (typeof v !== 'string' || !/file:/i.test(v)) return v;
    if (name === 'style') return css(v);
    if (name === 'srcset' || name === 'imagesrcset') return v.replace(SRCSET, `$1$2${router}`);
    return ATTRS.includes(name) ? v.replace(FILE, `$1${router}`) : v;
  };
  // [element class, IDL property, the attribute it reflects]
  const props: Array<[string, string, string]> = [
    ['HTMLImageElement', 'src', 'src'], ['HTMLImageElement', 'srcset', 'srcset'],
    ['HTMLIFrameElement', 'src', 'src'], ['HTMLFrameElement', 'src', 'src'], ['HTMLEmbedElement', 'src', 'src'],
    ['HTMLMediaElement', 'src', 'src'], ['HTMLVideoElement', 'poster', 'poster'], ['HTMLTrackElement', 'src', 'src'],
    ['HTMLSourceElement', 'src', 'src'], ['HTMLSourceElement', 'srcset', 'srcset'], ['HTMLInputElement', 'src', 'src'],
    ['HTMLLinkElement', 'href', 'href'], ['HTMLLinkElement', 'imageSrcset', 'imagesrcset'], ['HTMLObjectElement', 'data', 'data'],
    ['HTMLAnchorElement', 'href', 'href'], ['HTMLAreaElement', 'href', 'href'],
  ];
  for (const [cls, prop, attr] of props) {
    const proto = w[cls]?.prototype;
    const d = proto ? Object.getOwnPropertyDescriptor(proto, prop) : undefined;
    if (!proto || !d || !d.set) continue;
    const set = d.set;
    Object.defineProperty(proto, prop, { ...d, set(this: unknown, v: unknown) { set.call(this, map(attr, v)); } });
  }
  const El = w.Element?.prototype as undefined | {
    setAttribute(n: string, v: string): void; setAttributeNS(ns: string | null, n: string, v: string): void;
    attachShadow?(init: unknown): unknown; getAttribute(n: string): string | null; localName: string; textContent: string | null; querySelectorAll(s: string): Iterable<unknown>;
  };
  if (!El) return;
  const setAttribute = El.setAttribute;
  El.setAttribute = function (this: unknown, n: string, v: string) { return setAttribute.call(this, n, map(String(n).toLowerCase(), v) as string); };
  const setAttributeNS = El.setAttributeNS;
  El.setAttributeNS = function (this: unknown, ns: string | null, n: string, v: string) {
    const local = String(n).toLowerCase();
    return setAttributeNS.call(this, ns, n, map(local.includes(':') ? local : local === 'href' ? 'xlink:href' : local, v) as string);
  };
  // Open shadow roots: the document's observer does not see inside them.
  const attachShadow = El.attachShadow;
  const MO = (globalThis as unknown as { MutationObserver?: new (cb: (r: Array<{ type: string; target: unknown; addedNodes: Iterable<unknown> }>) => void) => { observe(n: unknown, o: unknown): void } }).MutationObserver;
  if (!attachShadow || !MO) return;
  type E = { getAttribute(n: string): string | null; setAttribute(n: string, v: string): void; localName: string; textContent: string | null; querySelectorAll?(s: string): Iterable<E> };
  const isEl = (n: unknown): n is E => !!n && typeof (n as E).getAttribute === 'function';
  const fix = (el: E): void => {
    for (const a of ATTRS) {
      const v = el.getAttribute(a);
      if (v === null) continue;
      const m = map(a, v);
      if (m !== v) setAttribute.call(el, a, m as string);
    }
    if (el.localName === 'style' && el.textContent && /file:/i.test(el.textContent)) { const m = css(el.textContent); if (m !== el.textContent) el.textContent = m; }
  };
  const fixTree = (n: unknown): void => { if (!isEl(n)) return; fix(n); for (const c of n.querySelectorAll ? n.querySelectorAll('*') : []) fix(c); };
  El.attachShadow = function (this: unknown, init: unknown) {
    const root = attachShadow.call(this, init) as { mode?: string };
    if (root && root.mode === 'open') {
      new MO((records) => {
        for (const r of records) {
          if (r.type === 'attributes') fixTree(r.target);
          else for (const n of r.addedNodes) fixTree(n);
        }
      }).observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['src', 'href', 'srcset', 'imagesrcset', 'poster', 'data', 'action', 'style'] });
    }
    return root;
  };
}

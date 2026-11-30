/**
 * IDX-1359 (review of #1314, finding 4): the Browser pane's preload. Electron runs it in an ISOLATED world (sandbox + contextIsolation), in
 * every frame; the page's own script shares the DOM with it but cannot reach or change this code. It uses Electron only to report a real link
 * click to the view and to patch the main world (page-main-world.ts); it exposes nothing to the page.
 *
 * Only on a local page (idx-page://): a file:// address a script sets at run time (a frame, image, media, stylesheet or link built from a
 * JSON list of file:/// addresses, as the owner's design explorer does) is mapped to the router host `idx-page://file/<path>`. Chromium
 * refuses a file:// address from this origin inside the page, before any request exists, so no main-process hook can see it. The mapping
 * grants nothing (the page could write the router address itself) and every rule of the session gate applies to the mapped address.
 * Only attributes that carry addresses and <style> url()s change; text, script text and JSON never do.
 * IDX-1360: it now also reports real clicks on links (ipc, one channel, the link's address only) and maps addresses in the main world.
 */
import { contextBridge, ipcRenderer } from 'electron';
import { ADDRESS_ATTRIBUTES, PAGE_CLICK_CHANNEL, PAGE_ROUTER, PAGE_STRIP_CHANNEL, mapAttribute, mapCss } from '../shared/page-addresses';
import { patchMainWorld } from './page-main-world';
import { lockChildMessagesMainWorld, lockMessages, parentIsLocked } from './page-messages';

/** A local page, or a frame that inherits a local page's origin (srcdoc, about:blank built by script). */
const isLocal = location.protocol === 'idx-page:' || (location.protocol === 'about:' && String(self.origin).startsWith('idx-page://'));

if (isLocal) {
  // IDX-1360 (the rule; L3-1, L3-3): a page of another folder caused this load (the view knows; it asks nothing of the page). Before any of
  // this page's own script runs, nothing that page chose is left: the address loses its query and hash, and window.name is emptied.
  let crossFolder = false;
  if (location.protocol === 'idx-page:') {
    try { crossFolder = ipcRenderer.sendSync(PAGE_STRIP_CHANNEL, location.href) === true; } catch { /* the view is gone */ }
    if (crossFolder) {
      try { if (location.search !== '' || location.hash !== '') history.replaceState(history.state, '', location.pathname); } catch { /* keep going */ }
      try { window.name = ''; } catch { /* keep going */ }
    }
  }
  // IDX-1361 (L4-1): such a page, and every same-origin frame it holds, gets no message from another origin (page-messages.ts). Added
  // here, before the page's own script exists, so this listener is first on window and stops the page's listeners in every world.
  if (crossFolder || parentIsLocked(window)) {
    lockMessages(window as unknown as Parameters<typeof lockMessages>[0]);
    try { contextBridge.executeInMainWorld({ func: lockChildMessagesMainWorld }); } catch { /* the observer below still locks child frames */ }
    const lockFrames = (n: Node): void => {
      if (!(n instanceof Element)) return;
      const frames = n instanceof HTMLIFrameElement || n instanceof HTMLFrameElement || n instanceof HTMLObjectElement ? [n] : [...n.querySelectorAll('iframe,frame,object')];
      for (const f of frames) {
        try { const w = (f as HTMLIFrameElement).contentWindow; if (w) lockMessages(w as unknown as Parameters<typeof lockMessages>[0]); } catch { /* another origin */ }
      }
    };
    new MutationObserver((records) => { for (const r of records) r.addedNodes.forEach(lockFrames); }).observe(document, { subtree: true, childList: true });
  }
  // IDX-1360 (L2-3): images and frames a script builds before (or without) adding them, and open shadow roots: mapped in the main world.
  try { contextBridge.executeInMainWorld({ func: patchMainWorld, args: [PAGE_ROUTER] }); } catch { /* the observer below still maps the document */ }
  // IDX-1360 (L2-1): Electron reports no user gesture on will-navigate. A real click (isTrusted: a page cannot make one) on a link is
  // told to the view with the link's address, read here where the page cannot change the getter; the view lets a navigation to another
  // folder go only when it matches such a click. Sent before the click's default action, so it reaches the view before the navigation.
  addEventListener('click', (e) => {
    if (!e.isTrusted || e.button !== 0) return;
    for (const n of e.composedPath()) {
      if (!(n instanceof Element) || (n.localName !== 'a' && n.localName !== 'area')) continue;
      const raw = n instanceof HTMLAnchorElement || n instanceof HTMLAreaElement ? n.href : n instanceof SVGAElement ? n.href.baseVal : '';
      if (!raw) return;
      let url = '';
      try { url = new URL(raw, document.baseURI).href; } catch { return; }
      ipcRenderer.send(PAGE_CLICK_CHANNEL, url);
      return;
    }
  }, true);

  // MutationObserver's attributeFilter takes local names: 'href' covers xlink:href too.
  const watched = [...new Set(ADDRESS_ATTRIBUTES.map((a) => a.slice(a.indexOf(':') + 1)))];
  const fixElement = (el: Element): void => {
    for (const name of ADDRESS_ATTRIBUTES) {
      const v = el.getAttribute(name);
      if (v === null || !/file:/i.test(v)) continue;
      const mapped = mapAttribute(name, v);
      if (mapped !== v) el.setAttribute(name, mapped);
    }
    if (el.localName === 'style' && el.textContent && /file:/i.test(el.textContent)) {
      const mapped = mapCss(el.textContent);
      if (mapped !== el.textContent) el.textContent = mapped;
    }
  };
  const fixTree = (node: Node): void => {
    if (!(node instanceof Element)) {
      if (node.parentElement?.localName === 'style') fixElement(node.parentElement);
      return;
    }
    fixElement(node);
    for (const el of node.querySelectorAll('*')) fixElement(el);
  };
  new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === 'attributes' && r.target instanceof Element) fixElement(r.target);
      else if (r.type === 'childList') {
        r.addedNodes.forEach(fixTree);
        if (r.target instanceof Element && r.target.localName === 'style') fixElement(r.target);
      } else if (r.type === 'characterData' && r.target.parentElement?.localName === 'style') fixElement(r.target.parentElement);
    }
  }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: watched });
  // Anything already in the document when this runs (normally nothing: preloads run before the page's own script).
  if (document.documentElement) fixTree(document.documentElement);
}

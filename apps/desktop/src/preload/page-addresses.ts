/**
 * IDX-1359 (review of #1314, finding 4): the Browser pane's preload. Electron runs it in an ISOLATED world (sandbox + contextIsolation), in
 * every frame; the page's own script shares the DOM with it but cannot reach or change this code. It imports nothing from Electron and
 * exposes nothing to the page.
 *
 * Only on a local page (idx-page://): a file:// address a script sets at run time (a frame, image, media, stylesheet or link built from a
 * JSON list of file:/// addresses, as the owner's design explorer does) is mapped to the router host `idx-page://file/<path>`. Chromium
 * refuses a file:// address from this origin inside the page, before any request exists, so no main-process hook can see it. The mapping
 * grants nothing (the page could write the router address itself) and every rule of the session gate applies to the mapped address.
 * Only attributes that carry addresses and <style> url()s change; text, script text and JSON never do.
 */
import { ADDRESS_ATTRIBUTES, mapAttribute, mapCss } from '../shared/page-addresses';

if (location.protocol === 'idx-page:') {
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

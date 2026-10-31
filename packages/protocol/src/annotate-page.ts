import { ANNOTATE, type AnnotationTarget } from './config.js';

/**
 * IDX-516: the script main runs in an isolated world of the Browser page while Annotate is on. It draws a highlight (a closed shadow root on
 * the document element, `pointer-events: none`), follows the pointer, and turns a click (an element) or a drag (an area) into one pick that the
 * panel collects with `take()`. It reads the page and changes nothing in it except that overlay; it is removed by `stop()`. Kept as a plain-JS
 * string (not a function body) so no compiler helper can leak into the page; tested in a DOM by the renderer's tests.
 */
export interface AnnotatePick {
  target: AnnotationTarget;
  /** The picked box in viewport CSS px at pick time (what the screenshot crops). */
  view: { x: number; y: number; w: number; h: number };
}
/** What `take()` answers (JSON): whether the script is alive in this document, and a pick if there is one. */
export interface AnnotateTake { alive: boolean; pick: AnnotatePick | null; /** Esc was pressed in the page. */ esc?: boolean }

export function annotatePageScript(): string {
  const cfg = JSON.stringify({ limits: ANNOTATE.limits, styleProps: ANNOTATE.styleProps, dropAttrs: ANNOTATE.dropAttrs, overlay: ANNOTATE.overlay, areaWord: ANNOTATE.text.areaKind });
  return `(function (cfg) {
  var W = window;
  if (W.__idxAnnotate && W.__idxAnnotate.alive) return JSON.stringify({ alive: true, started: false });
  var L = cfg.limits, O = cfg.overlay;
  var st = { alive: true, esc: false, frozen: false, pick: null, down: null, drag: null, hover: null };
  var host = document.createElement('div');
  host.setAttribute('data-idx-annotate', '');
  host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:' + O.zIndex + ';pointer-events:none;';
  var root = host.attachShadow({ mode: 'closed' });
  var box = document.createElement('div');
  box.style.cssText = 'position:fixed;display:none;box-sizing:border-box;pointer-events:none;outline:' + O.outline + ';background:' + O.fill + ';';
  var label = document.createElement('div');
  label.style.cssText = 'position:fixed;display:none;pointer-events:none;font:11px/1.3 ui-monospace,Menlo,monospace;padding:2px 6px;border-radius:3px;white-space:nowrap;max-width:60vw;overflow:hidden;text-overflow:ellipsis;background:' + O.labelBg + ';color:' + O.labelFg + ';';
  root.appendChild(box); root.appendChild(label);
  document.documentElement.appendChild(host);

  function cut(s, n) { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n) : s; }
  function esc(s) { return (W.CSS && W.CSS.escape) ? W.CSS.escape(s) : String(s).replace(/[^a-zA-Z0-9_-]/g, '\\\\$&'); }
  function describe(el) {
    var d = el.tagName.toLowerCase();
    if (el.id) d += '#' + el.id;
    var c = typeof el.className === 'string' ? el.className.trim().split(/\\s+/).filter(Boolean).slice(0, 2) : [];
    if (c.length) d += '.' + c.join('.');
    return d;
  }
  // A selector that finds this element again: an id when unique, else tag.class:nth-of-type steps up to the first id or the body.
  function selectorOf(el) {
    if (!el || el.nodeType !== 1) return '';
    var parts = [], node = el, depth = 0;
    while (node && node.nodeType === 1 && node !== document.documentElement && depth < 8) {
      var tag = node.tagName.toLowerCase();
      if (node.id && document.querySelectorAll('#' + esc(node.id)).length === 1) { parts.unshift('#' + esc(node.id)); break; }
      var part = tag;
      var cls = typeof node.className === 'string' ? node.className.trim().split(/\\s+/).filter(function (x) { return x && x.length < 40; }).slice(0, 2) : [];
      if (cls.length) part += '.' + cls.map(esc).join('.');
      var p = node.parentElement;
      if (p) {
        var same = Array.prototype.filter.call(p.children, function (s) { return s.tagName === node.tagName; });
        if (same.length > 1) part += ':nth-of-type(' + (same.indexOf(node) + 1) + ')';
      }
      parts.unshift(part);
      if (tag === 'body') break;
      node = node.parentElement; depth++;
    }
    return cut(parts.join(' > '), L.selectorChars);
  }
  function trimmedHtml(el) {
    var c = el.cloneNode(true);
    var all = [c].concat(Array.prototype.slice.call(c.querySelectorAll('*')));
    all.forEach(function (n) {
      var t = n.tagName;
      if (t === 'SCRIPT' || t === 'STYLE' || t === 'NOSCRIPT' || t === 'TEMPLATE') { n.textContent = ''; }
      cfg.dropAttrs.forEach(function (a) { if (n.hasAttribute(a)) n.removeAttribute(a); });
      if (n.tagName === 'INPUT' && n.type === 'password') n.removeAttribute('value');
      Array.prototype.slice.call(n.attributes).forEach(function (a) { if (a.value.length > 160) n.setAttribute(a.name, a.value.slice(0, 160)); });
    });
    return cut(c.outerHTML, L.htmlChars);
  }
  function stylesOf(el) {
    var cs = W.getComputedStyle(el), out = {};
    cfg.styleProps.forEach(function (p) { var v = cs.getPropertyValue(p); if (v) out[p] = cut(v, L.styleValueChars); });
    return out;
  }
  function selectionText() { try { return cut(String(W.getSelection() || ''), L.selectionChars); } catch (e) { return ''; } }
  function rectOf(r) { return { x: r.left, y: r.top, w: r.width, h: r.height }; }
  function elementAt(x, y) {
    var el = document.elementFromPoint(x, y);
    while (el && el.shadowRoot && el.shadowRoot.elementFromPoint) { var inner = el.shadowRoot.elementFromPoint(x, y); if (!inner || inner === el) break; el = inner; }
    return el === host || el === document.documentElement ? document.body : el;
  }
  function show(r, text) {
    box.style.display = 'block';
    box.style.left = r.x + 'px'; box.style.top = r.y + 'px'; box.style.width = r.w + 'px'; box.style.height = r.h + 'px';
    label.textContent = text;
    label.style.display = 'block';
    label.style.left = Math.max(0, Math.min(r.x, W.innerWidth - 120)) + 'px';
    label.style.top = (r.y > 22 ? r.y - 22 : r.y + r.h + 2) + 'px';
  }
  function hide() { box.style.display = 'none'; label.style.display = 'none'; }
  function areaRect(a, b) {
    var x = Math.max(0, Math.min(a.x, b.x)), y = Math.max(0, Math.min(a.y, b.y));
    var x2 = Math.min(W.innerWidth, Math.max(a.x, b.x)), y2 = Math.min(W.innerHeight, Math.max(a.y, b.y));
    return { x: x, y: y, w: x2 - x, h: y2 - y };
  }
  function pickElement(el) {
    var r = el.getBoundingClientRect(), v = rectOf(r);
    st.pick = {
      view: v,
      target: {
        kind: 'element', selector: selectorOf(el), tag: el.tagName.toLowerCase(), html: trimmedHtml(el),
        text: cut(el.innerText || el.textContent || '', L.textChars), selection: selectionText(), styles: stylesOf(el),
        rect: { x: v.x + W.scrollX, y: v.y + W.scrollY, w: v.w, h: v.h }, viewport: { w: W.innerWidth, h: W.innerHeight }
      }
    };
    show(v, describe(el));
  }
  function pickArea(v) {
    var mid = elementAt(v.x + v.w / 2, v.y + v.h / 2);
    // The smallest element that holds the whole area (so the agent knows where in the page it is).
    while (mid && mid.parentElement && mid !== document.body) {
      var r = mid.getBoundingClientRect();
      if (r.left <= v.x + 1 && r.top <= v.y + 1 && r.right >= v.x + v.w - 1 && r.bottom >= v.y + v.h - 1) break;
      mid = mid.parentElement;
    }
    st.pick = {
      view: v,
      target: {
        kind: 'area', selector: mid ? selectorOf(mid) : '', tag: mid ? mid.tagName.toLowerCase() : '', html: '', text: '', selection: selectionText(), styles: {},
        rect: { x: v.x + W.scrollX, y: v.y + W.scrollY, w: v.w, h: v.h }, viewport: { w: W.innerWidth, h: W.innerHeight }
      }
    };
    show(v, cfg.areaWord + ' ' + Math.round(v.w) + ' x ' + Math.round(v.h));
  }
  // The page never sees the pointer while the mode is on: a click picks, it does not follow a link or press a button.
  function swallow(e) { e.preventDefault(); e.stopImmediatePropagation(); }
  function onMove(e) {
    swallow(e);
    if (st.frozen) return;
    if (st.down) {
      var dx = e.clientX - st.down.x, dy = e.clientY - st.down.y;
      if (st.drag || Math.sqrt(dx * dx + dy * dy) >= L.minDragPx) {
        st.drag = areaRect(st.down, { x: e.clientX, y: e.clientY });
        show(st.drag, cfg.areaWord + ' ' + Math.round(st.drag.w) + ' x ' + Math.round(st.drag.h));
        return;
      }
    }
    var el = elementAt(e.clientX, e.clientY);
    st.hover = el;
    if (el) show(rectOf(el.getBoundingClientRect()), describe(el)); else hide();
  }
  function onDown(e) { swallow(e); if (st.frozen || e.button !== 0) return; st.down = { x: e.clientX, y: e.clientY }; st.drag = null; }
  function onUp(e) {
    swallow(e);
    if (st.frozen || !st.down) return;
    var moved = st.drag;
    st.down = null; st.drag = null; st.frozen = true;
    if (moved && moved.w >= L.minDragPx && moved.h >= L.minDragPx) { pickArea(moved); return; }
    var el = elementAt(e.clientX, e.clientY);
    if (el) pickElement(el); else st.frozen = false;
  }
  function onKey(e) {
    if (e.key === 'Escape') { swallow(e); st.esc = true; }
  }
  function onScroll() { if (!st.frozen) hide(); }
  var types = ['mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu', 'pointerdown', 'pointerup', 'auxclick', 'touchstart', 'touchend', 'dragstart', 'submit'];
  var handlers = { mousemove: onMove, mousedown: onDown, mouseup: onUp, keydown: onKey, scroll: onScroll };
  types.forEach(function (t) { if (!handlers[t]) handlers[t] = swallow; });
  Object.keys(handlers).forEach(function (t) { W.addEventListener(t, handlers[t], true); });
  W.addEventListener('resize', hide, true);

  var api = {
    alive: true,
    take: function () { var p = st.pick, esc = st.esc; st.pick = null; st.esc = false; return JSON.stringify({ alive: true, pick: p, esc: esc }); },
    // Pick again: clear the highlight and listen to the pointer.
    resume: function () { st.frozen = false; st.pick = null; st.down = null; st.drag = null; hide(); },
    setVisible: function (v) { host.style.visibility = v ? 'visible' : 'hidden'; },
    stop: function () {
      Object.keys(handlers).forEach(function (t) { W.removeEventListener(t, handlers[t], true); });
      W.removeEventListener('resize', hide, true);
      host.remove(); api.alive = false; W.__idxAnnotate = null;
    }
  };
  W.__idxAnnotate = api;
  return JSON.stringify({ alive: true, started: true });
})(${cfg})`;
}

/** Calls into a running script (same isolated world). `op` is one of the api methods; an absent script answers `{alive:false}`. */
export function annotateCallScript(op: 'take' | 'resume' | 'stop' | 'show' | 'hideOverlay'): string {
  const call = op === 'show' ? 'a.setVisible(true)' : op === 'hideOverlay' ? 'a.setVisible(false)' : `a.${op}()`;
  return `(function(){var a=window.__idxAnnotate;if(!a||!a.alive)return JSON.stringify({alive:false,pick:null});var r=${call};return typeof r==='string'?r:JSON.stringify({alive:true,pick:null});})()`;
}

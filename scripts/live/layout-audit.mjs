// The layout audit run inside a page (shared by layout-check.mjs and display-check.mjs): categories and the in-page probe.
export const CATS = ['page', 'offscreen', 'clipped', 'spill', 'overlap', 'chain', 'squeezed', 'notitle', 'covered', 'glass'];

export const AUDIT = `(() => {
  if (window.__la) return true;
  const cs = (e) => getComputedStyle(e);
  const R = (e) => e.getBoundingClientRect();
  // A hover stack (ticket 1164: the shortcut sits in the same grid cell as the count, opacity 0 until hover) is not an overlap a person sees.
  const faded = (e) => { for (let p = e; p && p !== document.body; p = p.parentElement) { if (+cs(p).opacity < 0.05) return true; } return false; };
  const vis = (e) => { const r = R(e); const s = cs(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && !faded(e); };
  const skip = (e) => !!e.closest('[role=tooltip], [aria-hidden=true], .sr-only, [data-no-audit], svg, canvas, .xterm, iframe, webview');
  const clipper = (e) => { for (let p = e.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) { const s = cs(p); if (/(hidden|auto|scroll|clip)/.test(s.overflowX + s.overflowY)) return p; } return null; };
  const scrollable = (e, ax) => { const s = cs(e); return ax === 'y' ? /(auto|scroll)/.test(s.overflowY) && e.scrollHeight > e.clientHeight + 1 : /(auto|scroll)/.test(s.overflowX) && e.scrollWidth > e.clientWidth + 1; };
  const name = (e) => { let s = e.tagName.toLowerCase(); const a = e.getAttribute('aria-label') || e.getAttribute('data-testid') || e.getAttribute('role'); if (a) s += '[' + a.slice(0, 24) + ']'; else if (e.className && typeof e.className === 'string') s += '.' + e.className.split(/\\s+/).slice(0, 3).join('.'); return s; };
  window.__la = () => {
    const vw = innerWidth; const vh = innerHeight;
    const out = Object.fromEntries(${JSON.stringify(CATS)}.map((c) => [c, []]));
    const de = document.documentElement;
    if (de.scrollWidth > vw + 1 || document.body.scrollWidth > vw + 1) out.page.push('x ' + Math.max(de.scrollWidth, document.body.scrollWidth) + '>' + vw);
    if (de.scrollHeight > vh + 1 || document.body.scrollHeight > vh + 1) out.page.push('y ' + Math.max(de.scrollHeight, document.body.scrollHeight) + '>' + vh);
    const all = [...document.querySelectorAll('body *')];
    for (const e of all) {
      if (skip(e) || !vis(e)) continue;
      const s = cs(e); const r = R(e);
      const fixed = s.position === 'fixed';
      if ((r.right > vw + 1 || r.left < -1 || r.bottom > vh + 1) && !clipper(e) && !(e.closest('[role=menu]'))) out.offscreen.push(name(e) + ' ' + Math.round(r.left) + '..' + Math.round(r.right) + ' of ' + vw);
      const hasText = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      if (hasText && /(hidden|clip)/.test(s.overflowX) && e.scrollWidth > e.clientWidth + 1) {
        if (s.textOverflow !== 'ellipsis') out.clipped.push(name(e) + ' ' + e.scrollWidth + '>' + e.clientWidth + ' "' + e.textContent.trim().slice(0, 24) + '"');
        else { e.dispatchEvent(new PointerEvent('pointerover', { bubbles: true })); if (!e.closest('[title], [data-kit=truncate], [data-middle-cut], [data-path]') && !e.querySelector('[title]') && !e.getAttribute('aria-description') /* ticket 1191: a kit Truncate / MiddleText / path shows the cut text in the kit tooltip */) out.notitle.push(name(e) + ' "' + e.textContent.trim().slice(0, 24) + '"'); e.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, relatedTarget: document.body })); }
      }
      if (s.overflowX === 'visible' && !fixed && s.display !== 'inline' && s.display !== 'contents') {
        for (const c of e.children) {
          if (skip(c) || !vis(c)) continue;
          const cc = cs(c); if (cc.position === 'absolute' || cc.position === 'fixed') continue;
          const cr = R(c);
          if (cr.right > r.right + 1.5 && r.width > 0 && !clipper(c)) { out.spill.push(name(e) + ' > ' + name(c) + ' +' + Math.round(cr.right - r.right)); break; }
        }
      }
      if (/flex|grid/.test(s.display)) {
        const kids = [...e.children].filter((c) => vis(c) && cs(c).opacity !== '0' && !skip(c) && !/absolute|fixed|sticky/.test(cs(c).position));
        outer: for (let i = 0; i < kids.length; i++) for (let j = i + 1; j < kids.length; j++) {
          const a = R(kids[i]); const b = R(kids[j]);
          const w = Math.min(a.right, b.right) - Math.max(a.left, b.left); const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          // IDX-1433: the kit Row (ui/Row.tsx, ticket 1339) puts its trailing actions in the row's own grid cell beside the full-width row control; the body narrows
          // while they show, so no words are covered (the 'covered' check still catches that). That pair is the kit's contract, not an overlap.
          if (e.matches('[data-kit=row]') && (kids[i].matches('[data-row-trailing]') || kids[j].matches('[data-row-trailing]')) && !kids[i].matches('[data-row-below]') && !kids[j].matches('[data-row-below]')) continue;
          if (w > 2 && h > 2 && a.width > 4 && b.width > 4) { out.overlap.push(name(e) + ': ' + name(kids[i]) + ' x ' + name(kids[j]) + ' ' + Math.round(w) + 'x' + Math.round(h)); break outer; }
        }
      }
      for (const ax of ['y', 'x']) {
        if (!scrollable(e, ax)) continue;
        const ob = ax === 'y' ? s.overscrollBehaviorY : s.overscrollBehaviorX;
        if (ob !== 'auto') continue;
        for (let p = e.parentElement; p; p = p.parentElement) if (scrollable(p, ax) || (p === document.body && ax === 'y' && de.scrollHeight > vh + 1)) { out.chain.push(name(e) + ' (' + ax + ') inside ' + name(p)); break; }
      }
      if (/^(BUTTON|INPUT|TEXTAREA)$/.test(e.tagName) || e.getAttribute('role') === 'tab') {
        const cx = r.left + r.width / 2; const cy = r.top + r.height / 2;
        // a point scrolled out of (clipped by) a scroll container is not painted at all: nothing can be "covered" there
        const clippedOut = (() => { for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) { const ps = cs(p); if (/(hidden|auto|scroll|clip)/.test(ps.overflowX + ps.overflowY)) { const pr = R(p); if (cx < pr.left + 2 || cx > pr.right - 2 || cy < pr.top + 2 || cy > pr.bottom - 2) return true; } } return false; })();
        if (cx >= 0 && cy >= 0 && cx < vw && cy < vh && !clippedOut) {
          const top = document.elementFromPoint(cx, cy);
          // A dialog with dim off is still a full-window hit layer around [role=dialog]. That layer is the dialog, not a control covering another.
          const sticky = (() => { for (let p = top; p && p !== document.body; p = p.parentElement) { if (cs(p).position === 'sticky') return p; } return null; })();
          // ticket 1183: under narrowBelow the full sidebar is a drawer over the page. Controls under that drawer are covered on purpose until it closes.
          if (top && top !== e && !e.contains(top) && !top.contains(e) && !faded(top) && !(sticky && !sticky.contains(e)) && !top.closest('nav[aria-label="Sidebar"]') && !top.closest('[role=tooltip], [role=menu], [role=dialog], .dialog-backdrop, [data-sonner-toast], [data-toast], [data-toast-region], [data-placement=overlay]') && !top.querySelector('[role=dialog], [role=menu]') && !(top.closest('label') && top.closest('label') === e.closest('label')) && cs(top).pointerEvents !== 'none' && ((top.textContent || '').trim() || /^(IMG|INPUT|BUTTON)$/.test(top.tagName))) out.covered.push(name(e) + ' under ' + name(top));
        }
      }
      if (e.querySelector('button, input, textarea, [role=tab]') && !e.closest('[role=menu], [role=dialog], [role=tooltip], .dialog-backdrop') && !/^(menu|dialog|tooltip)$/.test(e.getAttribute('role') || '')) {
        const bg = s.backgroundColor.match(/[\d.]+/g) || []; const alpha = bg.length > 3 ? +bg[3] : (s.backgroundColor === 'transparent' ? 0 : 1);
        const translucent = (alpha > 0 && alpha < 0.99) || (s.backdropFilter && s.backdropFilter !== 'none') || (alpha === 0 && (s.position === 'sticky' || s.position === 'fixed'));
        if (translucent && r.width > 40 && r.height > 16) {
          let hit = null;
          for (const [px, py] of [[0.1, 0.5], [0.5, 0.2], [0.5, 0.8], [0.9, 0.5], [0.5, 0.5]]) {
            const x = r.left + r.width * px; const y = r.top + r.height * py;
            if (x < 0 || y < 0 || x >= vw || y >= vh) continue;
            const stack = document.elementsFromPoint(x, y); const i = stack.indexOf(e);
            if (i < 0) continue;
            hit = stack.slice(i + 1).find((u) => !u.contains(e) && !e.contains(u) && [...u.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && u.closest('body') && !['HTML', 'BODY'].includes(u.tagName));
            if (hit) break;
          }
          if (hit) out.glass.push(name(e) + ' (bg alpha ' + alpha + ') over text of ' + name(hit));
        }
      }
      if (/^(BUTTON|INPUT|SELECT|TEXTAREA)$/.test(e.tagName) && (r.width < 12 || r.height < 12) && e.type !== 'radio' && e.type !== 'checkbox' && e.type !== 'hidden' && !e.closest('[class*=resize]')) out.squeezed.push(name(e) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height));
    }
    return out;
  };
  return true;
})()`;

// IDX-1232: in-page UI defect probe. Returns plain data. The sweep crops each hit.
// Checks: overflow, clipped, ellipsis, overlap, gap, target, outside, contrast, wrap.

export const CHECKS = ['overflow', 'clipped', 'ellipsis', 'overlap', 'gap', 'target', 'outside', 'contrast', 'wrap'];

/** Injected once. `window.__uiSweep(phone)` returns defects. */
export const PROBE = `(() => {
  if (window.__uiSweep) return true;
  const cs = (e) => getComputedStyle(e);
  const box = (e) => e.getBoundingClientRect();
  const faded = (e) => { for (let p = e; p && p !== document.body; p = p.parentElement) { const o = +cs(p).opacity; if (o < 0.05) return true; } return false; };
  const vis = (e) => { const r = box(e); const s = cs(e); return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && s.display !== 'none' && s.pointerEvents !== 'none' && !faded(e); };
  const skip = (e) => !!e.closest('[aria-hidden="true"], .sr-only, [data-no-audit], svg, canvas, .xterm, iframe, webview, [role="tooltip"]');
  const textOf = (e) => [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').replace(/\\s+/g, ' ').trim();
  const interactive = (e) => /^(BUTTON|A|INPUT|SELECT|TEXTAREA|SUMMARY)$/.test(e.tagName) || /^(button|link|tab|menuitem|checkbox|radio|switch)$/.test(e.getAttribute('role') || '');
  const primary = (e) => /^(BUTTON|A|H1|H2|H3|H4|LABEL)$/.test(e.tagName) || /^(tab|menuitem)$/.test(e.getAttribute('role') || '') || e.hasAttribute('data-picker-label');
  const meantToScrollX = (e) => e.tagName === 'PRE' || e.tagName === 'CODE' || e.tagName === 'TEXTAREA' || e.hasAttribute('data-hscroll') || !!e.closest('pre, [data-hscroll]');
  const rootOf = (e) => {
    const hit = e.closest('[data-kit], [data-testid], [data-lab-scene]');
    if (hit) {
      const kit = hit.getAttribute('data-kit');
      const id = hit.getAttribute('data-testid');
      const scene = hit.getAttribute('data-lab-scene');
      return kit ? 'kit:' + kit : id ? 'test:' + id : 'scene:' + scene;
    }
    let p = e;
    for (let i = 0; i < 4 && p.parentElement && p.parentElement !== document.body; i++) p = p.parentElement;
    const cls = typeof p.className === 'string' ? p.className.trim().split(/\\s+/).filter((c) => c && !c.startsWith('css-'))[0] : '';
    return (p.tagName.toLowerCase()) + (cls ? '.' + cls : '');
  };
  const chCache = new Map();
  const chWidth = (e) => {
    const font = cs(e).font;
    if (chCache.has(font)) return chCache.get(font);
    const s = document.createElement('span');
    s.textContent = '0';
    s.style.cssText = 'position:absolute;left:-9999px;top:0;visibility:hidden;font:' + font;
    document.body.appendChild(s);
    const w = s.getBoundingClientRect().width || 8;
    s.remove();
    chCache.set(font, w);
    return w;
  };
  const parse = (c) => {
    const m = String(c).match(/rgba?\\(([^)]+)\\)/);
    if (!m) return null;
    const p = m[1].split(',').map((x) => parseFloat(x));
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  };
  const blend = (fg, bg) => ({
    r: fg.r * fg.a + bg.r * (1 - fg.a),
    g: fg.g * fg.a + bg.g * (1 - fg.a),
    b: fg.b * fg.a + bg.b * (1 - fg.a),
    a: 1,
  });
  const lum = (c) => {
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  };
  const bgOf = (e) => {
    let acc = { r: 255, g: 255, b: 255, a: 1 };
    const chain = [];
    for (let p = e; p; p = p.parentElement) chain.push(p);
    chain.reverse();
    for (const p of chain) {
      const c = parse(cs(p).backgroundColor);
      if (c && c.a > 0) acc = c.a >= 0.99 ? c : blend(c, acc);
    }
    return acc;
  };
  const clipper = (e) => {
    for (let p = e.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
      const s = cs(p);
      if (/(hidden|auto|scroll|clip)/.test(s.overflowX + s.overflowY)) return p;
    }
    return null;
  };
  const rect = (e) => { const r = box(e); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; };
  window.__uiSweep = (phone) => {
    const vw = innerWidth, vh = innerHeight;
    const minTap = phone ? 44 : 32;
    const out = [];
    const push = (check, e, detail) => out.push({ check, root: rootOf(e), text: (textOf(e) || e.getAttribute('aria-label') || '').slice(0, 80), detail, box: rect(e), dataSize: e.getAttribute('data-size') || '' });
    const de = document.documentElement;
    if (de.scrollWidth > vw + 2 || document.body.scrollWidth > vw + 2) {
      out.push({ check: 'overflow', root: 'page', text: '', detail: 'page ' + Math.max(de.scrollWidth, document.body.scrollWidth) + '>' + vw, box: { x: 0, y: 0, w: vw, h: Math.min(vh, 200) }, dataSize: '' });
    }
    const all = [...document.querySelectorAll('#storybook-root *, #root *, body *')].filter((e) => e.closest('#storybook-root, #root') || !document.querySelector('#storybook-root, #root'));
    const seen = new Set();
    for (const e of all) {
      if (seen.has(e) || skip(e) || !vis(e)) continue;
      seen.add(e);
      const s = cs(e);
      const r = box(e);
      const direct = textOf(e);
      const truncates = s.textOverflow === 'ellipsis' || e.hasAttribute('data-kit') && e.getAttribute('data-kit') === 'truncate' || !!e.closest('[data-kit="truncate"]');
      if (!meantToScrollX(e) && !truncates && e.scrollWidth > e.clientWidth + 2 && /(hidden|clip)/.test(s.overflowX)) {
        push('overflow', e, 'x ' + e.scrollWidth + '>' + e.clientWidth);
      } else if (!meantToScrollX(e) && s.overflowX === 'visible' && s.display !== 'inline' && s.display !== 'contents' && s.position !== 'fixed') {
        for (const c of e.children) {
          if (skip(c) || !vis(c)) continue;
          const cc = cs(c);
          if (cc.position === 'absolute' || cc.position === 'fixed') continue;
          const cr = box(c);
          if (cr.right > r.right + 2 && cr.width > 8) { push('overflow', e, 'spill +' + Math.round(cr.right - r.right) + ' by <' + c.tagName.toLowerCase() + '> "' + (textOf(c) || c.getAttribute('aria-label') || c.getAttribute('data-kit') || '').slice(0, 30) + '" in <' + e.tagName.toLowerCase() + ' ' + (e.getAttribute('data-testid') || e.getAttribute('data-kit') || e.getAttribute('data-setting-item') || '') + '> ' + Math.round(r.width) + 'w'); break; }
        }
      }
      if (direct && /(hidden|clip)/.test(s.overflowX + s.overflowY)) {
        const cutX = e.scrollWidth > e.clientWidth + 2;
        const cutY = e.scrollHeight > e.clientHeight + 2;
        if ((cutX || cutY) && s.textOverflow !== 'ellipsis' && !e.closest('[title]') && !e.hasAttribute('title')) {
          push('clipped', e, (cutX ? 'x ' : 'y ') + direct.slice(0, 40));
        }
        if (cutX && s.textOverflow === 'ellipsis' && primary(e)) push('ellipsis', e, direct.slice(0, 40));
      }
      if (direct.length >= 4 && r.width < chWidth(e) * 3 && s.whiteSpace !== 'nowrap' && r.height > parseFloat(s.lineHeight || s.fontSize) * 1.4) {
        push('wrap', e, direct.slice(0, 40) + ' @' + Math.round(r.width) + 'px');
      }
      if (interactive(e) && e.type !== 'hidden' && e.type !== 'radio' && e.type !== 'checkbox') {
        const label = e.closest('label');
        const hit = label && (e.type === 'checkbox' || e.type === 'radio') ? box(label) : r;
        if ((hit.width < minTap - 0.5 || hit.height < minTap - 0.5) && hit.width > 0) push('target', e, Math.round(hit.width) + 'x' + Math.round(hit.height) + ' < ' + minTap);
      }
      const fg = parse(s.color);
      if (direct && fg && !e.closest('[disabled], [aria-disabled="true"]') && parseFloat(s.fontSize) >= 10) {
        const bg = bgOf(e);
        const ink = fg.a < 1 ? blend(fg, bg) : fg;
        const L1 = lum(ink), L2 = lum(bg);
        const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
        const big = parseFloat(s.fontSize) >= 24 || (parseFloat(s.fontSize) >= 18.66 && parseInt(s.fontWeight, 10) >= 700);
        const need = big ? 3 : 4.5;
        if (ratio + 0.05 < need) push('contrast', e, ratio.toFixed(2) + '<' + need + ' "' + direct.slice(0, 32) + '"');
      }
      const fixedBar = (node) => { const st = cs(node); return (st.position === 'fixed' || st.position === 'sticky') && box(node).height >= 24 && box(node).height < vh * 0.5; };
      if ((interactive(e) || direct) && r.bottom > 0 && r.top < vh) {
        const outside = (r.right > vw + 2 || r.left < -2) && !clipper(e);
        if (outside) push('outside', e, Math.round(r.left) + '..' + Math.round(r.right) + ' of ' + vw);
        const cx = Math.min(vw - 2, Math.max(2, r.left + r.width / 2));
        const cy = Math.min(vh - 2, Math.max(2, r.top + r.height / 2));
        if (r.top >= 0 && r.left >= 0 && r.bottom <= vh && r.right <= vw) {
          const top = document.elementFromPoint(cx, cy);
          if (top && top !== e && !e.contains(top) && !top.contains(e)) {
            let bar = null;
            for (let p = top; p && p !== document.body; p = p.parentElement) if (fixedBar(p) && !p.contains(e)) { bar = p; break; }
            const ownLayer = bar && bar.closest('[data-kit="popover"], [data-kit="dropdown-menu"], [role="menu"], [role="dialog"]');
            if (bar && interactive(e) && !ownLayer) push('outside', e, 'under ' + rootOf(bar));
          }
        }
      }
    }
    const peers = all.filter((e) => vis(e) && !skip(e) && (interactive(e) || textOf(e)) && !e.closest('button, a, [role="button"]') || interactive(e));
    const blocks = [];
    const blockSeen = new Set();
    for (const e of all) {
      if (!vis(e) || skip(e)) continue;
      if (!(interactive(e) || textOf(e))) continue;
      if (!interactive(e) && e.closest('button, a, label, [role="button"]')) continue;
      if (blockSeen.has(e)) continue;
      blockSeen.add(e);
      blocks.push(e);
    }
    // A box counts only where it is visible: content scrolled out of its scroller, or cut by an ancestor, is not on screen and cannot overlap anything there.
    const visibleBox = (e) => {
      const r = box(e);
      let left = r.left, top = r.top, right = r.right, bottom = r.bottom;
      for (let p = e.parentElement; p && p !== document.documentElement; p = p.parentElement) {
        const o = cs(p);
        if (!/(auto|scroll|hidden|clip)/.test(o.overflowX + o.overflowY)) continue;
        const pr = box(p);
        if (/(auto|scroll|hidden|clip)/.test(o.overflowX)) { left = Math.max(left, pr.left); right = Math.min(right, pr.right); }
        if (/(auto|scroll|hidden|clip)/.test(o.overflowY)) { top = Math.max(top, pr.top); bottom = Math.min(bottom, pr.bottom); }
      }
      return { left, top, right, bottom, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
    };
    const hit = (a, b) => {
      const A = visibleBox(a), B = visibleBox(b);
      const w = Math.min(A.right, B.right) - Math.max(A.left, B.left);
      const h = Math.min(A.bottom, B.bottom) - Math.max(A.top, B.top);
      return { w, h, A, B };
    };
    for (let i = 0; i < blocks.length; i++) {
      for (let j = i + 1; j < blocks.length; j++) {
        const a = blocks[i], b = blocks[j];
        if (a.contains(b) || b.contains(a)) continue;
        const { w, h, A, B } = hit(a, b);
        if (w > 4 && h > 4 && A.width > 8 && B.width > 8) {
          const layerOf = (n) => { for (let p = n; p && p !== document.body; p = p.parentElement) { if (/absolute|fixed|sticky/.test(cs(p).position)) return p; } return null; };
          const la = layerOf(a), lb = layerOf(b);
          if (la !== lb) continue;
          push('overlap', a, rootOf(a) + ' x ' + rootOf(b) + ' ' + Math.round(w) + 'x' + Math.round(h) + ' with <' + b.tagName.toLowerCase() + '> "' + (textOf(b) || b.getAttribute('aria-label') || '').slice(0, 30) + '" at ' + Math.round(B.left) + ',' + Math.round(B.top) + ' ' + Math.round(B.width) + 'x' + Math.round(B.height));
          break;
        }
      }
    }
    const parents = new Set(blocks.map((e) => e.parentElement).filter(Boolean));
    for (const p of parents) {
      if (p.closest('button, a, [role="button"]')) continue;
      const s = cs(p);
      if (!/flex|grid/.test(s.display)) continue;
      const kids = [...p.children].filter((c) => blocks.includes(c) && vis(c));
      const row = s.flexDirection !== 'column';
      const ordered = kids.slice().sort((a, b) => row ? box(a).left - box(b).left : box(a).top - box(b).top);
      for (let i = 0; i < ordered.length - 1; i++) {
        const A = box(ordered[i]), B = box(ordered[i + 1]);
        const gap = row ? B.left - A.right : B.top - A.bottom;
        const cross = row ? Math.min(A.bottom, B.bottom) - Math.max(A.top, B.top) : Math.min(A.right, B.right) - Math.max(A.left, B.left);
        // A designed 4px space can measure a fraction under 4. That is the space, not a collision.
        if (gap >= 0 && gap < 3.5 && cross > 8) push('gap', ordered[i], Math.round(gap) + 'px to ' + rootOf(ordered[i + 1]));
      }
    }
    return out;
  };
  return true;
})()`;

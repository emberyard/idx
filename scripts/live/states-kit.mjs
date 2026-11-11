// IDX-1181 (polish P6): CDP input + measurement helpers (renderer page side and node side).
import { writeFileSync } from 'node:fs';
import { sleep } from './states-boot.mjs';
export const KEYS = { Tab: [9, 'Tab'], Enter: [13, 'Enter'], Escape: [27, 'Escape'], ArrowDown: [40, 'ArrowDown'], ArrowUp: [38, 'ArrowUp'], Shift: [16, 'ShiftLeft'], Slash: [191, 'Slash'], KeyK: [75, 'KeyK'], KeyN: [78, 'KeyN'], KeyB: [66, 'KeyB'], Backspace: [8, 'Backspace'] };
export const MOD = { alt: 1, ctrl: 2, meta: 4, shift: 8 };
export const mk = (M) => ({
  move: (x, y, buttons = 0) => M.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, buttons }),
  down: (x, y, button = 'left') => M.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, buttons: button === 'left' ? 1 : 2, clickCount: 1 }),
  up: (x, y, button = 'left') => M.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, buttons: 0, clickCount: 1 }),
  async click(x, y) { await this.move(x, y); await this.down(x, y); await this.up(x, y); },
  async rclick(x, y) { await this.move(x, y); await this.down(x, y, 'right'); await this.up(x, y, 'right'); },
  async key(name, mods = 0, text) {
    const [vk, code] = KEYS[name] ?? [name.toUpperCase().charCodeAt(0), `Key${name.toUpperCase()}`];
    const key = ({ KeyK: 'k', Slash: '/', KeyN: 'n', KeyB: 'b' })[name] ?? name;
    await M.send('Input.dispatchKeyEvent', { type: mods || !text ? 'rawKeyDown' : 'keyDown', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers: mods, ...(text && !mods ? { text } : {}) });
    await M.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers: mods });
  },
  async type(text) { for (const ch of text) { await M.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ch, text: ch }); await M.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch }); } },
  async shot(path, clip) { const r = await M.send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip: { ...clip, scale: 1 } } : {}) }); writeFileSync(path, Buffer.from(r.data, 'base64')); return path; },
});
// centre of the element returned by a finder expression
export const centre = (M, finder) => M.eval(`(() => { const el = (${finder}); if (!el) return null; const b = el.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2, w: b.width, h: b.height, x0: b.x, y0: b.y }; })()`);

// ---- page-side measurement (injected once per page as window.__cap) ----
export const PAGE_LIB = `(() => {
  if (window.__cap) return true;
  const r2 = (n) => Math.round(n * 100) / 100;
  const parse = (s) => {
    if (!s || s === 'transparent') return [0, 0, 0, 0];
    let m = s.match(/^rgba?\\(([^)]+)\\)$/);
    if (m) { const p = m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p[3] === undefined ? 1 : p[3]]; }
    m = s.match(/^color\\(srgb ([^)]+)\\)$/);
    if (m) { const p = m[1].split(/[ \\/]+/).filter(Boolean).map(Number); return [p[0] * 255, p[1] * 255, p[2] * 255, p[3] === undefined ? 1 : p[3]]; }
    const c = document.createElement('canvas'); c.width = c.height = 1; const x = c.getContext('2d', { willReadFrequently: true }); x.clearRect(0, 0, 1, 1); x.fillStyle = s; x.fillRect(0, 0, 1, 1); const d = x.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255];
  };
  const over = (top, bot) => { const a = top[3] + bot[3] * (1 - top[3]); if (a === 0) return [0, 0, 0, 0]; return [0, 1, 2].map((i) => (top[i] * top[3] + bot[i] * bot[3] * (1 - top[3])) / a).concat([a]); };
  const effBg = (el) => { const chain = []; for (let e = el; e; e = e.parentElement) chain.push(parse(getComputedStyle(e).backgroundColor)); let acc = [255, 255, 255, 1]; for (let i = chain.length - 1; i >= 0; i--) acc = over(chain[i], acc); return acc; };
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const ratio = (a, b) => { const l1 = lum(a), l2 = lum(b); return r2((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)); };
  const rgba = (c) => 'rgba(' + c.slice(0, 3).map(Math.round).join(',') + ',' + r2(c[3]) + ')';
  const shadows = (s) => { if (!s || s === 'none') return []; const parts = []; let d = 0, cur = ''; for (const ch of s) { if (ch === '(') d++; if (ch === ')') d--; if (ch === ',' && d === 0) { parts.push(cur.trim()); cur = ''; } else cur += ch; } if (cur.trim()) parts.push(cur.trim()); return parts.map((p) => { const inset = /\\binset\\b/.test(p); const q = p.replace(/\\binset\\b/, '').trim(); const col = q.match(/^(rgba?\\([^)]*\\)|color\\([^)]*\\)|oklab\\([^)]*\\)|oklch\\([^)]*\\)|[a-z]+)\\s*/i); const rest = q.slice(col ? col[0].length : 0).trim().split(/\\s+/).map((v) => parseFloat(v)); if (!col) { const m2 = q.match(/(rgba?\\([^)]*\\)|color\\([^)]*\\)|oklab\\([^)]*\\)|oklch\\([^)]*\\))\\s*$/i); return { raw: p, inset, color: m2 ? m2[1] : null, x: parseFloat(q), y: parseFloat(q.split(/\\s+/)[1]), blur: parseFloat(q.split(/\\s+/)[2]), spread: parseFloat(q.split(/\\s+/)[3]) || 0 }; } return { raw: p, inset, color: col[1], x: rest[0], y: rest[1], blur: rest[2], spread: rest[3] || 0 }; }); };
  const box = (e) => { const b = e.getBoundingClientRect(); return [r2(b.x), r2(b.y), r2(b.width), r2(b.height)]; };
  const styles = (el) => { const cs = getComputedStyle(el); const surf = el.parentElement ? effBg(el.parentElement) : [255, 255, 255, 1]; const bg = effBg(el); const txt = over(parse(cs.color), bg);
    const ow = parseFloat(cs.outlineWidth) || 0; const outline = cs.outlineStyle !== 'none' && ow > 0 ? { width: ow, style: cs.outlineStyle, offset: parseFloat(cs.outlineOffset) || 0, color: cs.outlineColor, colorEff: rgba(over(parse(cs.outlineColor), bg)), contrastVsSurface: ratio(over(parse(cs.outlineColor), surf), surf), contrastVsOwnBg: ratio(over(parse(cs.outlineColor), bg), bg) } : null;
    const sh = shadows(cs.boxShadow);
    return { bg: cs.backgroundColor, bgEff: rgba(bg), surfaceEff: rgba(surf), contrastBgVsSurface: ratio(bg, surf), color: cs.color, textContrast: ratio(txt, bg), borderColor: cs.borderTopColor, borderWidth: cs.borderTopWidth, borderStyle: cs.borderTopStyle, outline, boxShadow: cs.boxShadow, shadowLayers: sh.length, opacity: cs.opacity, transform: cs.transform, textDecoration: cs.textDecorationLine, fontWeight: cs.fontWeight, cursor: cs.cursor, transition: cs.transitionDuration + ' ' + cs.transitionTimingFunction + ' ' + cs.transitionProperty.slice(0, 60), radius: cs.borderTopLeftRadius, _bg: bg, _surf: surf }; };
  window.__cap = { r2, parse, over, effBg, lum, ratio, rgba, shadows, box, styles };
  return true;
})()`;

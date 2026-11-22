#!/usr/bin/env node
// IDX-1345: no text or control is clipped, cut off, squeezed or pushed out of its box. Run after `pnpm build`:
//   pnpm live:clip [outDir]      WIDTHS=2560,1728,1440,1100 (default all four)   SHOTS=1 crops every finding   SPOTS=<earlier clip-*.json> crops the same spots again
//
// Hidden scratch IDX Dev (fake driver, scratch data dir and HOME, CDP only; never the installed apps or the owner's profile). Seeds invented
// demo data with long names everywhere a name is drawn: two projects with long names, chats with long titles, a deep file path, a long git
// branch, an account with a long name and a long model, and a browser tab whose page title is 40 characters (served from 127.0.0.1). Then, in
// dark mode, at each width with the side panel closed and open (Files, Browser, Changes), on the chat, Home, Projects, All chats, Activity
// and Settings screens, and with the menus that list those names open, it measures the real DOM (no eyeballing):
//   cut        a line of text runs past the box that clips it (scrollWidth > clientWidth, or its glyphs past the clip box) with no ellipsis
//              and no middle cut  <- the guard: any one fails the run
//   path-end   a file name or path cut at its END with "…" (its useful part, the file name, is the part lost): use a middle cut
//   under      text runs under a neighbouring control, badge, close button or the scrollbar
//   squeezed   a label squeezed under 64 px and cut: its row gives the room to its neighbours
//   wrap       a button, tab, chip or menu item whose label wraps to two lines
//   off        a control that falls off its row, its clipping box or the window
//   float      a menu, pop-up or tooltip outside the window or cut by a parent
//   hidden     a scroll area whose first or last row cannot be scrolled fully into view, or sits behind a sticky header or footer
//   jump       a number or status chip drawn with proportional digits (its width changes as the number does, and its row jumps)
// Exit 0 only when no finding of a FAILING kind is left (all kinds fail; ALLOW below lists the measured exceptions with their reason).
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ROOT, hostRpc, launch, log, rendererFor, results, sleep, stallWatch, step, until, openAllProjects, openProject, livePorts } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-clip-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-clip-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const HEIGHT = { 2560: 1440, 1728: 1117, 1440: 900, 1100: 800 };
const WIDTHS = (process.env.WIDTHS ?? '2560,1728,1440,1100').split(',').map(Number);
const SHOTS = process.env.SHOTS === '1';
const PHASE = process.env.PHASE ?? 'run';
const SPOTS = process.env.SPOTS ? JSON.parse(readFileSync(process.env.SPOTS, 'utf8')).findings : null;
const FAILING = new Set((process.env.FAIL_KINDS ?? 'cut,path-end,squeezed,under,wrap,off,float,hidden,jump').split(','));
/** Measured exceptions: `kind|where` prefix -> reason. It may only shrink. */
const ALLOW = {};
const { list, check } = results();
let run; let M;
const stop = stallWatch(300000, async () => { await run?.close(); });

// Invented demo names (never the owner's data). Long on purpose.
const N = {
  project: 'Northwind customer onboarding portal with identity verification',
  project2: 'Payments reconciliation service for the northern warehouses',
  chat: 'Investigate why the nightly export job fails on the last day of every month and fix the retry logic',
  chat2: 'Refactor IdentityVerificationStepWithDocumentUpload into smaller components',
  file: 'src/features/customer-onboarding/components/verification/IdentityVerificationStepWithDocumentUpload.tsx',
  branch: 'feature/NW-4821-customer-onboarding-identity-verification-with-document-upload',
  account: 'Northwind onboarding team shared Claude account (night shift)',
  model: 'claude-experimental-long-context-preview-2026-11-23-extended',
  tab: 'Quarterly onboarding metrics dashboard 2', // 40 characters
};

/* ---------- page-side probe ---------- */
const PROBE = String.raw`(() => {
  if (window.__clip) return true;
  const cs = (e) => getComputedStyle(e);
  const R = (e) => e.getBoundingClientRect();
  const faded = (e) => { for (let p = e; p && p.nodeType === 1; p = p.parentElement) { const s = cs(p); if (+s.opacity < 0.05 || s.visibility === 'hidden' || s.display === 'none') return true; } return false; };
  const skip = (e) => !!e.closest('[role=tooltip] [data-kit=kbd], .sr-only, [data-no-audit], svg, canvas, .xterm, iframe, webview, [contenteditable=true], textarea, input, pre, code[data-code], .cm-editor, [data-code-scroll], [data-terminal]') || (!!e.closest('[aria-hidden=true]') && !e.closest('[data-middle-text]'));
  // a box a person can scroll on x: it scrolls AND shows that it does (a hidden scrollbar hides the rest with no sign: that is a cut)
  // A one-line bar (under 48 px: tabs, a segmented control, chips) that scrolls sideways hides the rest with no cue either: that is a cut too.
  const isScrollX = (e) => { const s = cs(e); return /(auto|scroll)/.test(s.overflowX) && e.scrollWidth > e.clientWidth + 1 && s.scrollbarWidth !== 'none' && e.offsetHeight - e.clientHeight > 0 && e.clientHeight >= 48; };
  const clipBox = (c) => { const r = R(c); const l = r.left + c.clientLeft; const t = r.top + c.clientTop; return { left: l, top: t, right: l + c.clientWidth, bottom: t + c.clientHeight }; };
  const clipperOf = (e, ax = 'x') => { for (let p = e; p && p !== document.documentElement; p = p.parentElement) { const s = cs(p); const o = ax === 'x' ? s.overflowX : s.overflowY; if (o !== 'visible' || (p !== e && s.contain && /paint|strict|content/.test(s.contain))) return p; } return null; };
  const name = (e) => { const parts = []; for (let p = e, i = 0; p && p !== document.body && i < 4; p = p.parentElement) { const id = p.getAttribute('data-testid') || p.getAttribute('data-kit') || p.getAttribute('aria-label') || (p.getAttribute('role') && p.getAttribute('role') !== 'presentation' ? p.getAttribute('role') : null) || [...p.attributes].map((a) => a.name).find((n) => n.startsWith('data-') && !/^data-(state|side|align|shown|variant|size|reveal|radix)/.test(n))?.slice(5); if (id) { parts.unshift(id.slice(0, 32)); i += 1; } } return parts.join(' > ') || e.tagName.toLowerCase(); };
  const box = (r) => [r.left, r.top, r.right, r.bottom].map(Math.round);
  const lineCount = (rects) => { const tops = []; for (const q of rects) if (q.width > 0.5 && !tops.some((t) => Math.abs(t - q.top) < 4)) tops.push(q.top); return tops.length; };
  const ellipsized = (p, c) => { // the text's own box (or an inline chain up to the clipper) draws "…" at the cut
    for (let e = p; e; e = e.parentElement) { const s = cs(e); if (s.textOverflow === 'ellipsis' && e === c) return true; if (s.webkitLineClamp && s.webkitLineClamp !== 'none' && e === c) return true; if (e === c) return false; if (!/^inline$/.test(s.display)) return false; }
    return false;
  };
  const isPath = (t) => !/^https?:/.test(t) && !/\s/.test(t) && (/^(~|\.{0,2}\/)/.test(t) || /[\w.-]+\/[\w.-]+/.test(t) || /[\w-]{3,}\.[A-Za-z0-9]{1,6}$/.test(t));
  /** The part of a text rect that is drawn: cut by every ancestor that clips (x and y separately), null when nothing is left. */
  const drawn = (q, p) => { let l = q.left, t = q.top, r = q.right, b = q.bottom; for (let a = p; a && a !== document.documentElement; a = a.parentElement) { const s = cs(a); if (s.overflowX === 'visible' && s.overflowY === 'visible') continue; const c = clipBox(a); if (s.overflowX !== 'visible') { l = Math.max(l, c.left); r = Math.min(r, c.right); } if (s.overflowY !== 'visible') { t = Math.max(t, c.top); b = Math.min(b, c.bottom); } if (r - l < 0.5 || b - t < 0.5) return null; } return { left: l, top: t, right: r, bottom: b, width: r - l, height: b - t }; };
  /** Floating layers: what is under them is covered on purpose. */
  const LAYER = '[role=menu], [role=dialog], [role=tooltip], [role=listbox], [data-kit=popover], [data-link-bar], [data-composer-menu], [data-kit=toast]';
  const layerOf = (e) => e.closest(LAYER);
  /** Text is on screen for a person: at one of a few points along its drawn line, the top element is its own box (not a dialog or a sheet over it). */
  const painted = (p, d) => { const own = p.closest('button, a, [role=tab], [role=option], [role=menuitem], label') ?? p; for (const fx of [0.5, 0.15, 0.85]) { const x = d.left + d.width * fx; const y = (d.top + d.bottom) / 2; if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue; const e = document.elementFromPoint(x, y); if (e && (own.contains(e) || e.contains(p))) return true; } return false; };
  const CTRL = 'button, a[href], [role=button], [role=tab], [role=menuitem], [role=menuitemradio], [role=menuitemcheckbox], [role=option], [data-kit=chip], [data-kit=badge], input, select';
  window.__clip = () => {
    const out = []; const vw = innerWidth; const vh = innerHeight; const seen = new Set();
    const add = (kind, el, text, nums, r) => { const where = name(el); const key = kind + '|' + where + '|' + (text || '').slice(0, 24); if (seen.has(key)) return; seen.add(key); out.push({ kind, where, text: (text || '').slice(0, 80), nums, box: r ? box(r) : box(R(el)) }); };
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const ctrls = [...document.querySelectorAll(CTRL)].filter((c) => !faded(c) && !skip(c) && R(c).width > 0);
    for (let t = walker.nextNode(); t; t = walker.nextNode()) {
      const txt = t.textContent.trim(); if (!txt) continue;
      const p = t.parentElement; if (!p || skip(p) || faded(p)) continue;
      const rg = document.createRange(); rg.selectNodeContents(t);
      const rects = [...rg.getClientRects()].filter((q) => q.width > 0.5 && q.height > 0.5).map((q) => ({ q, d: drawn(q, p) })).filter((x) => x.d);
      if (!rects.length) continue;
      // only lines a person sees: drawn (not clamped or scrolled away) and not under a dialog, sheet or menu
      const live = rects.filter((x) => painted(p, x.d));
      if (!live.length) continue;
      const tr = { left: Math.min(...live.map((x) => x.q.left)), right: Math.max(...live.map((x) => x.q.right)), top: Math.min(...live.map((x) => x.q.top)), bottom: Math.max(...live.map((x) => x.q.bottom)) }; tr.width = tr.right - tr.left;
      // cut / path-end / squeezed / under the scrollbar: the first box up the tree that cuts this text on x (a scroll area that scrolls on x is fine)
      let c = null; let cb = null;
      for (let a = p; a && a !== document.documentElement; a = a.parentElement) {
        const s = cs(a); if (s.overflowX === 'visible') continue; if (isScrollX(a)) break;
        const q = clipBox(a); if (tr.right > q.right + 1 || tr.left < q.left - 1) { c = a; cb = q; break; }
      }
      if (c && !p.closest('[data-middle-text]')) {
        const past = Math.max(tr.right - cb.right, cb.left - tr.left);
        const pastBorder = tr.right - R(c).right; // glyphs past the clip box but inside the border box: under a scrollbar
        if (ellipsized(p, c)) {
          if (isPath(txt) && !p.closest('[data-path]')) add('path-end', p, txt, { textW: Math.round(tr.width), boxW: Math.round(cb.right - cb.left) });
          else if (cb.right - cb.left < 64 && txt.length >= 4 && !p.closest('[data-path]')) add('squeezed', p, txt, { boxW: Math.round(cb.right - cb.left), clipper: name(c) });
        } else add(pastBorder < 0 && c.offsetWidth - c.clientWidth > 4 ? 'under' : 'cut', p, txt, { scrollW: c.scrollWidth, clientW: c.clientWidth, past: Math.round(past), clipper: name(c) });
      } else if (!c && tr.right > vw + 1 && tr.left < vw) add('cut', p, txt, { textRight: Math.round(tr.right), window: vw, clipper: 'window' });
      { const lc = p.closest('[data-kit=truncate]'); if (lc && lc.scrollHeight > lc.clientHeight + 1 && lc.clientWidth < 64 && txt.length >= 4) add('squeezed', lc, txt, { boxW: lc.clientWidth, lines: lineCount(rects.map((x) => x.q)) }); }
      // wrap: a control's label (one text node) on two lines
      const ctl = p.closest('button, [role=tab], [role=menuitem], [role=menuitemradio], [role=menuitemcheckbox], [data-kit=chip], [data-kit=badge], kbd');
      if (ctl && !ctl.closest('[data-multiline]') && lineCount(live.map((x) => x.d)) > 1 && R(ctl).height < 64) add('wrap', ctl, txt, { lines: lineCount(live.map((x) => x.d)), w: Math.round(R(ctl).width), h: Math.round(R(ctl).height) });
      // under: the text runs under a control that is not its own (edge overlap, not a full-row overlay that contains it)
      for (const { d: q } of live) {
        for (const k of ctrls) {
          if (k.contains(p) || p.contains(k)) continue;
          if (layerOf(k) !== layerOf(p)) continue; // a menu over a row covers it on purpose
          const kr = drawn(R(k), k.parentElement ?? k); if (!kr) continue; // only the part of the control that is drawn (its pane may clip it)
          const w = Math.min(q.right, kr.right) - Math.max(q.left, kr.left); const h = Math.min(q.bottom, kr.bottom) - Math.max(q.top, kr.top);
          if (w <= 2 || h <= 3) continue;
          if (kr.left <= q.left + 1 && kr.right >= q.right - 1 && kr.top <= q.top + 1 && kr.bottom >= q.bottom - 1) continue; // an overlay that holds the whole line
          const cx = Math.max(q.left, kr.left) + w / 2; const cy = Math.max(q.top, kr.top) + h / 2;
          if (cx < 0 || cy < 0 || cx >= vw || cy >= vh) continue;
          const top = document.elementFromPoint(cx, cy); if (!top) continue;
          if ((k.contains(top) || p.contains(top) || top.contains(p)) && !faded(k)) { add('under', p, txt, { by: name(k), overlapW: Math.round(w), overlapH: Math.round(h) }, q); break; }
        }
      }
    }
    // off: a control that falls off its row, its clipping box or the window
    for (const k of ctrls) {
      if (k.matches('a[href]') && !k.closest('nav, [data-kit=row], [role=row], [role=toolbar], header')) continue; // links in running text wrap with their line
      const kr = R(k); if (kr.width < 2 || kr.height < 2) continue;
      const c = clipperOf(k.parentElement ?? k, 'x');
      if (c && !isScrollX(c) && c !== document.body) {
        const cb = clipBox(c); const cy = clipperOf(k.parentElement ?? k, 'y');
        const inY = !cy || (kr.bottom > clipBox(cy).top + 1 && kr.top < clipBox(cy).bottom - 1);
        if (inY && kr.right > cb.left + 1 && kr.left < cb.right - 1 && (kr.right > cb.right + 1 || kr.left < cb.left - 1)) add('off', k, k.getAttribute('aria-label') || k.innerText, { ctrl: box(kr), clip: box(cb), clipper: name(c) });
      }
      if (kr.right > vw + 1 && kr.left < vw) add('off', k, k.getAttribute('aria-label') || k.innerText, { ctrl: box(kr), window: vw });
      const row = k.parentElement?.closest('[data-kit=row], [role=row], [data-row-trailing]')?.closest('[data-kit=row], [role=row]');
      if (row && !k.closest('[role=menu], [role=dialog]')) { const rr = R(row); if (kr.right > rr.right + 1 || kr.bottom > rr.bottom + 1 || kr.top < rr.top - 1) add('off', k, k.getAttribute('aria-label') || k.innerText, { ctrl: box(kr), row: box(rr) }); }
    }
    // float: menus, pop-ups and tips inside the window and not cut by a parent
    for (const f of document.querySelectorAll('[role=menu], [role=listbox][data-popup], [role=tooltip], [role=dialog], [data-kit=popover], [data-composer-menu]')) {
      if (faded(f)) continue; const r = R(f); if (r.width < 4) continue;
      if (r.left < -0.5 || r.top < -0.5 || r.right > vw + 0.5 || r.bottom > vh + 0.5) add('float', f, f.getAttribute('aria-label') || f.innerText.slice(0, 30), { box: box(r), window: [vw, vh] });
      for (let a = f.parentElement; a && a !== document.body; a = a.parentElement) { const s = cs(a); if (/(hidden|clip|auto|scroll)/.test(s.overflowX + s.overflowY)) { const q = R(a); if (r.left < q.left - 0.5 || r.right > q.right + 0.5 || r.top < q.top - 0.5 || r.bottom > q.bottom + 0.5) { add('float', f, f.getAttribute('aria-label') || f.innerText.slice(0, 30), { box: box(r), cutBy: name(a), parent: box(q) }); break; } } }
    }
    // jump: number and status chips with proportional digits
    for (const k of document.querySelectorAll('[data-kit=chip], [data-kit=badge], [data-count], [data-kit=meter] *, [role=status], [role=tab] span, [data-row-trailing] span, [data-kit=row] [data-trail], [data-tab-count]')) {
      if (faded(k) || skip(k)) continue; const t = (k.childNodes.length === 1 && k.firstChild.nodeType === 3 ? k.textContent : '').trim();
      if (!t || t.length > 14 || !/\d/.test(t) || !/^[\d\s.,:%+×x\/·$€£kKmMhs-]*[a-z]{0,4}$/.test(t)) continue;
      if (!/tabular-nums/.test(cs(k).fontVariantNumeric)) add('jump', k, t, { fontVariantNumeric: cs(k).fontVariantNumeric, w: Math.round(R(k).width) });
    }
    return out;
  };
  // hidden: every scroll area on screen, scrolled to its end and back: the last (and first) row is fully visible, not under a sticky bar.
  window.__clipScroll = async () => {
    const out = []; const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const areas = [...document.querySelectorAll('body *')].filter((e) => { const s = cs(e); return /(auto|scroll)/.test(s.overflowY) && e.scrollHeight > e.clientHeight + 4 && e.clientHeight > 60 && !faded(e) && !skip(e); });
    for (const a of areas) {
      const was = a.scrollTop; const cb = clipBox(a); const sb = a.style.scrollBehavior; a.style.scrollBehavior = 'auto';
      for (const end of ['bottom', 'top']) {
        a.scrollTop = end === 'bottom' ? a.scrollHeight : 0; await frame(); await frame();
        const ink = []; const w = document.createTreeWalker(a, NodeFilter.SHOW_TEXT);
        for (let t = w.nextNode(); t; t = w.nextNode()) { if (!t.textContent.trim() || !t.parentElement || faded(t.parentElement) || t.parentElement.closest('.sr-only, svg, canvas, .xterm, iframe, webview') || (t.parentElement.closest('[aria-hidden=true]') && !t.parentElement.closest('[data-middle-text]'))) continue; const p = t.parentElement; let stuck = false; for (let q = p; q && q !== a; q = q.parentElement) { const ps = cs(q).position; if (ps === 'sticky' || ps === 'fixed' || ps === 'absolute') { stuck = true; break; } } if (stuck) continue; const rg = document.createRange(); rg.selectNodeContents(t); for (const q of rg.getClientRects()) if (q.width > 1 && q.height > 1) ink.push({ p, q }); }
        if (!ink.length) continue;
        const pick = end === 'bottom' ? ink.reduce((m, x) => (x.q.bottom > m.q.bottom ? x : m)) : ink.reduce((m, x) => (x.q.top < m.q.top ? x : m));
        const { p, q } = pick;
        const cut = end === 'bottom' ? q.bottom - cb.bottom : cb.top - q.top;
        const py = end === 'bottom' ? q.bottom - Math.min(4, q.height / 2) : q.top + Math.min(4, q.height / 2); const px = Math.min(q.right - 2, q.left + 6);
        const top = px >= 0 && py >= 0 && px < innerWidth && py < innerHeight ? document.elementFromPoint(px, py) : null;
        const covered = top && !p.contains(top) && !top.contains(p) && !(top.closest('[role=menu], [role=tooltip], [role=dialog]'));
        if (cut > 1 || covered) out.push({ kind: 'hidden', where: name(a), text: p.textContent.trim().slice(0, 60), nums: { end, cutPx: Math.round(cut), coveredBy: covered ? name(top) : null, scrollH: a.scrollHeight, clientH: a.clientHeight }, box: box(q) });
      }
      a.scrollTop = was; a.style.scrollBehavior = sb; await frame();
    }
    return out;
  };
  return true;
})()`;

// The frame for pictures is taken before the scroll-end check moves anything.
const probe = async () => { await M.eval(PROBE); const a = await M.eval('__clip()'); frame = null; if (SHOTS || SPOTS) await grabFrame(); const b = await M.eval('__clipScroll()'); return [...a, ...b]; };
/** Crop a measured box out of one full frame (boxes are CSS px; the frame is device px: the window's zoom and DPR scale it). */
let frame = null;
const grabFrame = async () => { const r = await M.send('Page.captureScreenshot', { format: 'png' }); frame = { buf: Buffer.from(r.data, 'base64'), k: await M.eval('devicePixelRatio') }; return frame; };
const crop = async (path, b, pad = 24) => {
  const f = frame ?? await grabFrame();
  const [l, t, r, bt] = b.map((v) => v * f.k); const p = pad * f.k;
  const x = Math.max(0, Math.round(l - p)); const y = Math.max(0, Math.round(t - p));
  const w = Math.max(40, Math.round(r - l + 2 * p)); const h = Math.max(24, Math.round(bt - t + 2 * p));
  const src = `${path}.frame.png`; writeFileSync(src, f.buf);
  try { execFileSync('magick', [src, '-crop', `${w}x${h}+${x}+${y}`, '+repage', path], { stdio: 'ignore' }); } finally { try { execFileSync('rm', ['-f', src]); } catch { /* gone */ } }
};
const FINDINGS = [];
/** The probe must see a planted case of every kind it fails on, or a silent probe would read as a clean screen. */
async function selfTest(width) {
  await M.eval(PROBE);
  const got = await M.eval(`(() => {
    const host = document.createElement('div'); host.id = '__clipPlant'; host.style.cssText = 'position:fixed;left:40%;top:40%;width:420px;z-index:2147483647;background:#333;display:flex;flex-direction:column;gap:6px;padding:6px';
    host.innerHTML = '<div style="width:120px;overflow:hidden;white-space:nowrap">plant-cut words that run past the box</div>'
      + '<div style="width:140px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">src/plant/folder/LongFileNamePlanted.tsx</div>'
      + '<div style="display:flex;width:200px;position:relative"><span style="white-space:nowrap">plant-under text runs on</span><button style="position:absolute;left:60px;top:0;width:40px;height:18px">x</button></div>'
      + '<div style="width:90px"><button style="width:80px">plant wrap label here</button></div>';
    document.body.appendChild(host);
    const f = __clip().filter((x) => /plant/i.test(x.text));
    host.remove();
    return [...new Set(f.map((x) => x.kind))];
  })()`);
  check(`[${width}] the probe sees planted cases (cut, path-end, under, wrap)`, ['cut', 'path-end', 'under', 'wrap'].every((k) => got.includes(k)), got);
}

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
async function measure(width, screen) {
  await sleep(300);
  // A box caught mid-animation reads as cut or off its row: wait (at most 3 s) until no finite animation or transition runs (spinners loop and are ignored).
  await until('settled', () => M.eval(`document.getAnimations().filter((a) => a.playState === 'running' && Number.isFinite(a.effect?.getComputedTiming?.().endTime)).length === 0`), 3000, 100).catch(() => log(`note: ${screen}: still animating after 3 s`));
  // ...and until the layout holds still: content that loads late (a project's card, a list) moves boxes without any animation.
  const layoutKey = `[...document.querySelectorAll('[data-testid], [role=button], button')].slice(0, 400).map((e) => { const r = e.getBoundingClientRect(); return Math.round(r.left) + ',' + Math.round(r.top) + ',' + Math.round(r.width); }).join(';')`;
  let prev = await M.eval(layoutKey);
  for (let i = 0; i < 12; i += 1) { await sleep(250); const now = await M.eval(layoutKey); if (now === prev) break; prev = now; }
  const got = await probe();
  const fresh = [];
  for (const f of got) {
    const key = `${f.kind}|${f.where}|${f.text.slice(0, 24)}`;
    const dupe = FINDINGS.find((x) => x.key === key && x.width === width);
    if (dupe) { if (!dupe.screens.includes(screen)) dupe.screens.push(screen); continue; }
    const row = { key, width, screen, screens: [screen], ...f };
    FINDINGS.push(row); fresh.push(row);
  }
  log(`${width} ${screen}: ${got.length} findings, ${fresh.length} new`);
  if (SHOTS) {
    mkdirSync(join(OUT, 'crops'), { recursive: true });
    for (const f of fresh.slice(0, 40)) await crop(join(OUT, 'crops', `${PHASE}-${width}-${f.kind}-${slug(f.where + '-' + f.text)}.png`), f.box).catch(() => null);
    writeFileSync(join(OUT, `${PHASE}-${width}-${slug(screen)}.png`), frame.buf);
  }
  if (SPOTS) {
    mkdirSync(join(OUT, 'crops'), { recursive: true });
    for (const s of SPOTS.filter((s) => s.width === width && s.screen === screen)) await crop(join(OUT, 'crops', `${PHASE}-${width}-${s.kind}-${slug(s.where + '-' + s.text)}.png`), s.box).catch(() => null);
  }
}

const go = async (expr, ready, ms = 8000) => { await M.eval(`(() => { ${expr}; return true; })()`); if (ready) await until(`screen ${expr}`, () => M.eval(ready), ms).catch(() => log('note: not ready', expr)); await sleep(700); };
const esc = async () => { for (let i = 0; i < 2; i += 1) { await M.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await M.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await sleep(150); } };
/** Open a menu from a real trigger (first match), measure, close. */
async function withMenu(width, screen, sel) {
  const ok = await M.eval(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.getBoundingClientRect().width > 0); if (!b) return false; b.scrollIntoView({ block: 'nearest' }); b.click(); return true; })()`);
  if (!ok) { log(`note: ${screen}: no trigger ${sel}`); return; }
  await until('menu', () => M.eval(`!!document.querySelector('[role=menu], [role=listbox], [role=dialog], [data-kit=popover]')`), 2500).catch(() => null);
  await measure(width, screen);
  await esc();
  await measure(width, `${screen} closed, focus back on its button`);
  await M.eval('document.activeElement?.blur?.()');
}

let server;
try {
  // The 40-character tab title, from a page on this machine (no network).
  server = createServer((_q, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end(`<!doctype html><title>${N.tab}</title><body style="background:#222;color:#ddd;font:14px system-ui">${N.tab}</body>`); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const PAGE = `http://127.0.0.1:${server.address().port}`;

  step('first launch');
  run = await launch(DIR, PORTS);
  let host = await hostRpc(DIR);
  const proj = await host.call('project.createSandbox', { asProject: true, name: N.project });
  const proj2 = await host.call('project.createSandbox', { asProject: true, name: N.project2 });
  host.close();
  await run.close(); run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);

  step('seed');
  const P = proj.path;
  const git = (...a) => execFileSync('git', ['-C', P, '-c', 'user.email=demo@example.invalid', '-c', 'user.name=Demo', ...a], { stdio: 'ignore', env: { ...process.env, HOME: join(DIR, 'home') } });
  if (!existsSync(join(P, '.git'))) git('init', '-q');
  git('checkout', '-q', '-b', N.branch);
  mkdirSync(join(P, N.file, '..'), { recursive: true });
  writeFileSync(join(P, N.file), 'export function IdentityVerificationStepWithDocumentUpload() {\n  return null;\n}\n');
  writeFileSync(join(P, 'README.md'), '# Demo\n');
  git('add', '-A'); git('commit', '-q', '-m', 'demo');
  writeFileSync(join(P, N.file), 'export function IdentityVerificationStepWithDocumentUpload() {\n  // a change for the Changes panel\n  return null;\n}\n');
  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  db.prepare('UPDATE profiles SET label = ?, model = ? WHERE id = ?').run(N.account, N.model, 'personal');
  const now = Date.now();
  const sess = (id, title, at, pid = proj.id) => db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at)
    VALUES (?, ?, 'personal', 'claude', ?, 'idle', NULL, ?, ?, ?)`).run(id, pid, title, at, at, at);
  sess('chat-c', N.chat, now - 1000);
  sess('chat-c2', N.chat2, now - 5000);
  sess('chat-c3', `${N.chat} (second attempt with the new retry budget)`, now - 9000, proj2.id);
  const msg = (id, role, parts, ts) => db.prepare('INSERT INTO messages (id, session_id, role, parts, ts, parent_tool_use_id) VALUES (?, ?, ?, ?, ?, ?)').run(id, 'chat-c', role, JSON.stringify(parts), ts, null);
  let ts = now - 800000;
  msg('u1', 'user', [{ type: 'text', text: `Open ${N.file} and check the branch ${N.branch}` }], ts += 1000);
  msg('a1', 'assistant', [{ type: 'text', text: `The step lives in \`${N.file}\`. The report is at ${PAGE}/report and the branch is \`${N.branch}\`.\n\n\`\`\`ts\nexport const answer = 42;\n\`\`\`` }], ts += 1000);
  msg('a1t', 'assistant', [{ type: 'tool_use', id: 'tu1', name: 'Read', input: { file_path: join(P, N.file) } }], ts += 1000);
  msg('a1r', 'user', [{ type: 'tool_result', tool_use_id: 'tu1', content: 'export function IdentityVerificationStepWithDocumentUpload() {}' }], ts += 1000);
  msg('a1b', 'assistant', [{ type: 'tool_use', id: 'tu2', name: 'Bash', input: { command: `grep -rn "IdentityVerificationStepWithDocumentUpload" src/features/customer-onboarding/components/verification --include=*.tsx | head -50` } }], ts += 1000);
  msg('a1c', 'user', [{ type: 'tool_result', tool_use_id: 'tu2', content: `${N.file}:1:export function IdentityVerificationStepWithDocumentUpload() {` }], ts += 1000);
  for (let i = 0; i < 6; i += 1) {
    msg(`u-f${i}`, 'user', [{ type: 'text', text: `follow-up question number ${i + 1}` }], ts += 1000);
    msg(`a-f${i}`, 'assistant', [{ type: 'text', text: `Answer ${i + 1}. ${'A line of plain prose that fills the column so the transcript scrolls. '.repeat(3)}` }], ts += 1000);
  }
  msg('u2', 'user', [{ type: 'text', text: 'and the last one?' }], ts += 1000);
  msg('a2', 'assistant', [{ type: 'text', text: 'That is all. The last line of the last answer must scroll fully into view above the message box.' }], ts += 1000);
  db.close();

  step('relaunch');
  const BIN = join(DIR, 'bin'); mkdirSync(BIN, { recursive: true });
  writeFileSync(join(BIN, 'claude'), `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live/fake-claude-perm.mjs'), 'utf8').replace(/^#!.*\n/, '')}`); chmodSync(join(BIN, 'claude'), 0o755);
  run = await launch(DIR, PORTS, { IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), FAKE_CLAUDE_LOG: join(DIR, 'claude.jsonl'), PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin`, IDX_EMPTY_CHAT_IDLE_MS: '120000' });
  {
    const h = await hostRpc(DIR);
    await until('host ready', () => h.call('host.ping', {}).then(() => true), 20000);
    for (const cmd of [`cat ${N.file}`, `git log --oneline ${N.branch}`]) {
      const s = await h.call('session.create', { projectId: proj.id, kind: 'claude', profileId: 'personal', permissionMode: 'ask' });
      await h.call('session.send', { id: s.id, input: { text: `!cmd ${cmd}` } });
    }
    h.close();
  }
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  M = await rendererFor(PORTS, first.id);
  await openAllProjects(M);
  await until('sidebar', () => M.eval(`document.querySelectorAll('[data-project-row]').length >= 1`));
  await M.eval(`localStorage.setItem('idx.prefs', JSON.stringify({ linkMode: 'panel', linkModeChosen: true })); localStorage.setItem('idx-theme', 'dark'); location.reload()`);
  M = await rendererFor(PORTS, first.id, 20000);
  await until('sidebar again', () => M.eval(`document.querySelectorAll('[data-project-row]').length >= 1`));
  await M.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await M.eval(`document.documentElement.dataset.theme = 'dark'; 0`);
  await openProject(M, proj2.id);
  await openProject(M, proj.id);
  const A = '__idxTest.actions';
  const openChat = async () => {
    await M.eval(`[...document.querySelectorAll('[data-project-row] button[aria-label^=Expand]')].forEach((b) => b.click())`);
    await until('chat row', () => M.eval(`!!document.querySelector('[data-chat-row="chat-c"] button')`), 10000).catch(() => null);
    await M.eval(`document.querySelector('[data-chat-row="chat-c"] button')?.click()`);
    await until('chat open', () => M.eval(`document.querySelector('[role=log]')?.innerText.includes('follow-up question')`), 15000).catch(() => null);
    await sleep(600);
  };

  for (const w of WIDTHS) {
    const h = HEIGHT[w] ?? 900;
    step(`width ${w}`);
    await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}}); __idxWindows.focus(${JSON.stringify(first.id)})`);
    await M.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
    await until('window laid out', () => M.eval(`document.documentElement.clientWidth >= ${w - 40}`), 8000).catch(() => null);
    try {
      await openChat();
      await go(`${A}.closePanel?.()`);
      await selfTest(w);
      await measure(w, 'chat, panel closed');
      await withMenu(w, 'chat, account and model menu', '[data-testid=model-picker], [data-testid=composer-model], button[aria-label*=odel]');
      await withMenu(w, 'chat, project row menu', '[data-project-row] [data-row-trailing] button[aria-haspopup=menu]');
      await withMenu(w, 'chat, chat row menu', '[data-chat-row="chat-c"] [data-row-trailing] button[aria-haspopup=menu], [data-chat-row="chat-c"] button[aria-haspopup=menu]');
      await go(`${A}.openFileInPanel(${JSON.stringify(proj.id)}, ${JSON.stringify(N.file)})`, `!!document.querySelector('[data-pane-tab], [role=tab]')`);
      await measure(w, 'chat, panel open: Files');
      await go(`${A}.openUrlInPanel(${JSON.stringify(proj.id)}, ${JSON.stringify(`${PAGE}/a`)})`);
      await go(`${A}.openUrlInPanel(${JSON.stringify(proj.id)}, ${JSON.stringify(`${PAGE}/b`)})`, `document.body.innerText.includes(${JSON.stringify(N.tab.slice(0, 20))})`);
      await measure(w, 'chat, panel open: Browser');
      await go(`${A}.openPanel('diff')`);
      await measure(w, 'chat, panel open: Changes');
      await go(`${A}.openPanel('details')`);
      await measure(w, 'chat, panel open: Details');
      await go(`${A}.closePanel?.()`);
    } catch (e) { check(`${w} chat screens: probe ran`, false, String(e).slice(0, 300)); }
    for (const [screen, expr, ready] of [
      ['Home', `${A}.openHome()`, null],
      ['Projects', `${A}.openProjects('projects')`, null],
      ['All chats', `${A}.openAllChats(null)`, null],
      ['Activity', `${A}.openActivity()`, null],
      ['Settings: Accounts', `${A}.openSettings('profiles')`, null],
      ['Settings: General', `${A}.openSettings('general')`, null],
      ['Settings: Permissions', `${A}.openSettings('permissions')`, null],
      ['Settings: Data', `${A}.openSettings('data')`, null],
    ]) {
      try { await go(expr, ready); await measure(w, screen); } catch (e) { check(`${w} ${screen}: probe ran`, false, String(e).slice(0, 300)); }
    }
    await go(`${A}.closeSettings?.()`);
  }
  const guard = await run.screenGuard();
  check('screen guard: nothing reached the real screen', guard.dialogs.length === 0 && guard.visible.length === 0, guard);
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 700));
  if (run) log('app output tail:', run.output().slice(-1500));
} finally {
  if (run) await run.close();
  server?.close();
  stop();
}
const allowed = (f) => Object.keys(ALLOW).find((k) => `${f.kind}|${f.where}`.startsWith(k));
const bad = FINDINGS.filter((f) => FAILING.has(f.kind) && !allowed(f));
for (const kind of [...FAILING]) {
  const n = bad.filter((f) => f.kind === kind);
  check(`no "${kind}" finding on the screens visited`, n.length === 0, n.slice(0, 6).map((f) => `${f.width} ${f.screen}: ${f.where} "${f.text.slice(0, 30)}" ${JSON.stringify(f.nums)}`));
}
writeFileSync(join(OUT, `clip-${PHASE}.json`), JSON.stringify({ findings: FINDINGS, allowed: FINDINGS.filter(allowed).map((f) => ({ key: f.key, why: ALLOW[allowed(f)] })), checks: list }, null, 2));
const failed = list.filter((r) => !r.ok);
log(`${FINDINGS.length} findings (${bad.length} failing). ${list.length - failed.length}/${list.length} checks passed. Results in ${OUT}`);
process.exit(failed.length === 0 && list.length > 0 ? 0 : 1);

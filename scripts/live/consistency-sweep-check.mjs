#!/usr/bin/env node
// IDX-1355: visual consistency. The same kind of thing looks and sits the same everywhere. Run after `pnpm build` (part of `pnpm live:consistency`):
//   node --no-warnings scripts/live/consistency-sweep-check.mjs [outDir]    SIZES=2560x1440,1440x900 (default both)   SHOTS=1 saves frames and crops
//
// Hidden scratch dev app (scratch data dir and HOME, CDP only; never the installed apps or the owner's profile), invented demo data only (the
// states-boot seed: two projects, a long answer with a table and code, a chat waiting on an approval, a failed chat, a streaming chat). Dark.
// On every screen (chat, each side panel tab, every page, every Settings page, the palette) it reads computed styles and boxes per ROLE (a kit
// component by data-kit + variant + size, a menu row, a list option, a tab, a title, a pane header, a tooltip) and opens every popup trigger it
// can reach (menus, lists, popovers, dialogs; the composer's / menu; a chat row's right-click menu). For each role it keeps the most common
// value of each measure and lists every place that differs. Kinds (FAIL = the guard fails on any one; the rest are reported in the inventory):
//   icon-mix     FAIL  a menu where some rows have an icon and some do not
//   kit-size     FAIL  a kit control whose height is not its size token (packages/tokens kit.ts), or a one-line menu row that is not size.menu-item
//   kit-radius   FAIL  a painted kit surface whose corner radius is not its radius token
//   kit-type     FAIL  one kit role + variant + size set at two font sizes or weights
//   type-scale   FAIL  text at a size or weight outside the type roles
//   literal      FAIL  a literal colour in a renderer component file, or an inline style that paints a literal colour
//   icon         an icon size or stroke weight that differs from the rest of its menu or role; an icon not centred on its label's line
//   gap          the icon-to-label gap or row padding differs between menus of the same kind; a shortcut hint at a different inset
//   pane-head    side-by-side pane headers at different heights or bottoms
//   spacing      padding or gap off the spacing scale, or uneven left/right padding inside a card, dialog or menu
//   radius       a nested corner that does not follow its outer radius
//   border       a border of a different weight or colour for the same kind of surface, or one side only on a rounded box
//   role-type    the same role (title, section label, chip) set differently in different places
//   case         a label in Title Case; "..." typed for "…"; trailing punctuation on a short label
//   state        the same state (selected, hover, disabled) drawn two ways in one role
//   contrast     body text under 4.5:1 (large text under 3:1) against what is behind it
//   motion       a transition off the motion tokens for its kit role, anything that animates layout, motion that ignores reduced motion
// Exit 0 only when no FAIL finding is left (ALLOW lists measured exceptions with their reason).
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { boot, log, sleep, until, W } from './states-boot.mjs';
import { KIT, motion as MOTION, radius as RADIUS, text as TEXT, typeRoles } from '../../packages/tokens/src/index.ts';
import { results, stallWatch, step } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-consistency-sweep-'));
mkdirSync(OUT, { recursive: true });
const SIZES = (process.env.SIZES ?? '2560x1440,1440x900').split(',').map((s) => s.split('x').map(Number));
const SHOTS = process.env.SHOTS === '1';
const PHASE = process.env.PHASE ?? 'run';
const SCREENS_RE = process.env.SCREENS ? new RegExp(process.env.SCREENS) : null;
const FAIL_KINDS = new Set((process.env.FAIL_KINDS ?? 'icon-mix,kit-size,kit-radius,kit-type,type-scale,literal').split(','));
/** Measured exceptions: [kind, a part of `where`, a part of `what`, reason]. It may only shrink. */
const ALLOW = [
  ['kit-size', 'actions > Send', '36 px', 'the composer send button is 36 px round on purpose (styles.css .composer-surface [data-send], design v5): the one primary action of the message box'],
  ['kit-size', 'actions > Send', '40 px', 'IDX-1619: the send button of a DRAFT message box (New chat and the Home box, the same Composer) is 40 px round, 36 px inside a chat (styles.css .composer-surface [data-send] and [data-in-chat], pinned by Composer.test.tsx); Home sizes nothing itself'],
  ['kit-type', 'kit:button|ghost|sm|text', 'weight 500', 'the model picker names the model at medium weight in the foreground ink on purpose (composer/switcher/ModelSwitcher.tsx): the one emphasised item in the message box trail; making it regular would change the main screen (listed for the lead, IDX-1355)'],
  ['kit-size', 'actions > Stop', '36 px', 'the composer stop button takes the send button\'s place at the same 36 px (styles.css .composer-surface [data-stop])'],
];
const { list, check } = results();

/* ---------- the token scales (from packages/tokens, never retyped) ---------- */
const PX = (v) => Number.parseFloat(v);
const TYPE_SIZES = new Set(Object.values(typeRoles).map((r) => PX(TEXT[r.text][0])));
const TYPE_WEIGHTS = new Set(Object.values(typeRoles).map((r) => Number(r.weight)));
const RADII = new Set([0, ...Object.values(RADIUS).map(PX)]);
const SPACING = new Set([0, 1, 2, 4, 6, 8, 10, 12, 16, 20, 24, 32, 40, 48, 64]);
/** Desktop radius per kit where the desktop token differs from the shared contract: tokens.ts names radius.dialog (14) for desktop dialogs and the settings box (IDX-1259 r2); the contract's xl is the phone sheet. */
const DESKTOP_RADIUS = { dialog: 'dialog' };
/** Named shapes a kit component offers (`data-shape`): their radius token. IconButton `round`, Card `transcript` (the transcript-card utility, radius xl). */
const SHAPE_RADIUS = { round: 'full', transcript: 'xl' };
/** Kits that carry no type of their own: they inherit it from the role that holds them. */
const INHERITS_TYPE = new Set(['truncate', 'text-link', 'virtual-list', 'fold', 'field', 'resize-handle', 'meter', 'status-glyph', 'loader', 'skeleton', 'date-time', 'radio-group', 'empty-state', 'card', 'dialog', 'popover', 'table', 'notice', 'dropdown-menu', 'listbox', 'toast']);
const KIT_DESKTOP = Object.fromEntries(Object.entries(KIT).map(([name, spec]) => [name.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase(), spec]));
/** Kits whose height is fixed by their size token (the rest set a minimum, or size by content). */
const FIXED_H = new Set(['button', 'icon-button', 'input', 'search-field', 'select', 'segmented', 'chip', 'badge', 'kbd', 'date-time']);

/* ---------- page-side probe ---------- */
const PROBE = String.raw`(() => {
  if (window.__cs) return true;
  const cs = (e) => getComputedStyle(e);
  const R = (e) => e.getBoundingClientRect();
  const r1 = (n) => Math.round(n * 10) / 10;
  const hiddenEl = (e) => { for (let p = e; p && p.nodeType === 1; p = p.parentElement) { const s = cs(p); if (+s.opacity < 0.05 || s.visibility === 'hidden' || s.display === 'none') return true; } return false; };
  const onScreen = (r) => r.width >= 1 && r.height >= 1 && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight;
  const SKIP = '.xterm, [data-terminal], .cm-editor, iframe, webview, [data-no-audit], [data-closing], .sr-only, [data-boot-veil]';
  const name = (e) => { const parts = []; for (let p = e, i = 0; p && p !== document.body && i < 4; p = p.parentElement) { const id = p.getAttribute('aria-label') || p.getAttribute('data-testid') || (p.getAttribute('data-kit') ? 'kit:' + p.getAttribute('data-kit') : null) || (p.getAttribute('role') && !/^(presentation|none|group)$/.test(p.getAttribute('role')) ? p.getAttribute('role') : null) || [...p.attributes].map((a) => a.name).find((n) => n.startsWith('data-') && !/^data-(state|side|align|shown|variant|size|reveal|radix|active|closing|interact|kit|testid|row-body|menu-label)/.test(n))?.slice(5) || (/^(NAV|MAIN|ASIDE|HEADER|H1|H2|H3)$/.test(p.tagName) ? p.tagName.toLowerCase() : null); if (id) { parts.unshift(String(id).slice(0, 36)); i += 1; } } return parts.join(' > ') || e.tagName.toLowerCase(); };
  const box = (e) => { const r = e.getBoundingClientRect ? R(e) : e; return [r.left, r.top, r.right, r.bottom].map(Math.round); };
  // colours: any CSS colour (oklch, color-mix…) to sRGB through a 1x1 canvas
  const cv = document.createElement('canvas'); cv.width = cv.height = 1; const cx = cv.getContext('2d', { willReadFrequently: true });
  const memo = new Map();
  const rgba = (c) => { if (!c || c === 'transparent' || c === 'rgba(0, 0, 0, 0)') return [0, 0, 0, 0]; if (memo.has(c)) return memo.get(c); cx.clearRect(0, 0, 1, 1); cx.fillStyle = 'rgba(0,0,0,0)'; cx.fillStyle = c; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; const v = [d[0], d[1], d[2], d[3] / 255]; memo.set(c, v); return v; };
  const hex = (c) => { const [r, g, b, a] = Array.isArray(c) ? c : rgba(c); if (a === 0) return 'none'; return '#' + [r, g, b].map((x) => x.toString(16).padStart(2, '0')).join('') + (a < 0.995 ? '/' + Math.round(a * 100) : ''); };
  const over = (top, bot) => { const a = top[3] + bot[3] * (1 - top[3]); if (a === 0) return [0, 0, 0, 0]; return [0, 1, 2].map((i) => (top[i] * top[3] + bot[i] * bot[3] * (1 - top[3])) / a).concat(a); };
  const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const ratio = (a, b) => { const x = lum(a); const y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  /** What is painted behind e: its own and its ancestors' backgrounds composited, the window background last. */
  const backdrop = (e) => { const stack = []; for (let p = e; p && p.nodeType === 1; p = p.parentElement) { const c = rgba(cs(p).backgroundColor); if (c[3] > 0) { stack.push(c); if (c[3] >= 0.995) break; } } let acc = rgba(cs(document.body).backgroundColor); if (acc[3] < 0.995) acc = over(acc, [0, 0, 0, 1]); for (let i = stack.length - 1; i >= 0; i -= 1) acc = over(stack[i], acc); return acc; };
  const opacityOf = (e) => { let o = 1; for (let p = e; p && p.nodeType === 1; p = p.parentElement) o *= +cs(p).opacity; return o; };
  const painted = (e) => { const s = cs(e); return rgba(s.backgroundColor)[3] > 0.02 || PX4(s.borderTopWidth) + PX4(s.borderBottomWidth) + PX4(s.borderLeftWidth) + PX4(s.borderRightWidth) > 0 || (s.boxShadow && s.boxShadow !== 'none'); };
  const PX4 = (v) => Number.parseFloat(v) || 0;
  const firstText = (e) => { const w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT); for (let t = w.nextNode(); t; t = w.nextNode()) { if (!t.textContent.trim()) continue; const p = t.parentElement; if (!p || p.closest('svg, [data-kit=kbd], kbd, .sr-only') || hiddenEl(p)) continue; const rg = document.createRange(); rg.selectNodeContents(t); const rs = [...rg.getClientRects()].filter((q) => q.width > 0.5); if (rs.length) return { t, p, r: rs[0] }; } return null; };
  const rec = (e) => {
    const s = cs(e); const r = R(e); const svg = e.querySelector(':scope svg'); const sr = svg ? R(svg) : null;
    // a hairline is one device pixel: 1 CSS px, or less under a display zoom; it reads as one weight
    const bw = [s.borderTopWidth, s.borderRightWidth, s.borderBottomWidth, s.borderLeftWidth].map(PX4).map((v) => (v > 0.4 && v <= 1.2 ? 1 : v));
    const bcs = [s.borderTopColor, s.borderRightColor, s.borderBottomColor, s.borderLeftColor];
    const side = bw.findIndex((x) => x > 0);
    return {
      h: Math.round(r.height), w: Math.round(r.width), fs: PX4(s.fontSize), fw: +s.fontWeight, lh: s.lineHeight === 'normal' ? 0 : PX4(s.lineHeight),
      pl: r1(PX4(s.paddingLeft)), pr: r1(PX4(s.paddingRight)), pt: r1(PX4(s.paddingTop)), pb: r1(PX4(s.paddingBottom)), gap: s.display.includes('flex') || s.display.includes('grid') ? r1(PX4(s.columnGap) || 0) : null,
      rad: r1(PX4(s.borderTopLeftRadius)), radAll: [s.borderTopLeftRadius, s.borderTopRightRadius, s.borderBottomRightRadius, s.borderBottomLeftRadius].map(PX4).join(' '),
      bw: bw.join(' '), bc: side >= 0 ? hex(bcs[side]) : 'none', bg: hex(s.backgroundColor), fg: hex(s.color), shadow: s.boxShadow === 'none' ? 'none' : 'shadow',
      td: s.transitionDuration, tf: s.transitionTimingFunction, tp: s.transitionProperty, op: r1(+s.opacity),
      icon: sr ? Math.round(sr.width) + 'x' + Math.round(sr.height) : null, stroke: svg ? (svg.getAttribute('stroke-width') ?? cs(svg).strokeWidth) : null,
      painted: painted(e), shape: e.dataset.shape ?? null, stripe: e.hasAttribute('data-stripe'),
      ...(/^(segmented|tabs)$/.test(e.dataset.kit ?? '') ? (() => { const it = e.querySelector('[role=radio], [role=tab], button'); return it ? { h: Math.round(R(it).height), itemRad: PX4(cs(it).borderTopLeftRadius) } : {}; })() : {}),
    };
  };
  /** The role of an element, or null. Kit components by kit + variant + size; then the roles the kit does not mark. */
  const roleOf = (e) => {
    // a named look (data-look) and the transcript scope (styles.css: everything small in [role=log] reads as meta) are their own roles
    if (e.dataset.kit) return 'kit:' + e.dataset.kit + '|' + (e.dataset.variant ?? '-') + '|' + (e.dataset.size ?? '-') + (e.dataset.look ? '|' + e.dataset.look : '') + (e.closest('[role=log]') ? '|transcript' : '');
    const role = e.getAttribute('role');
    if (role === 'tab') return 'tab|' + (e.closest('[role=tablist]')?.dataset.variant ?? '-');
    if (e.matches('.page-title, .section-title, .card-title')) return 'title:' + [...e.classList].find((c) => /-title$/.test(c));
    if (/^H[1-4]$/.test(e.tagName) && !e.closest('[data-md], .markdown, [data-message], [data-answer], article')) return 'heading:' + e.tagName.toLowerCase() + (e.closest('[role=dialog]') ? '|dialog' : '|page');
    if (e.matches('header, [role=banner]')) { if (e.closest('[data-kit=card], [data-kit=dialog] [data-kit=card], [data-kit=popover]')) return null; return e.matches('[data-kit=page-header]') || e.querySelector('.page-title') ? 'page-header' : 'pane-header'; }
    return null;
  };
  const ROLE_SEL = '[data-kit], [role=tab], .page-title, .section-title, .card-title, h1, h2, h3, h4, header, [role=banner]';
  const LAYER = '[role=menu], [role=listbox], [role=dialog], [role=tooltip], [data-kit=popover], [data-composer-menu]';
  const marks = new WeakMap(); let markN = 0; const byId = new Map();
  const keep = (e) => { if (!marks.has(e)) { marks.set(e, ++markN); byId.set(markN, e); } return marks.get(e); };
  let before = new Set();
  window.__cs = {
    /** Every role element on screen with its measures. */
    scan() {
      const out = [];
      for (const e of document.querySelectorAll(ROLE_SEL)) {
        if (e.closest(SKIP) || hiddenEl(e)) continue; const r = R(e); if (!onScreen(r)) continue;
        const role = roleOf(e); if (!role) continue;
        const m = rec(e);
        if (role.startsWith('kit:row')) { const body = e.querySelector('[data-row-body]') ?? e; const tops = []; const tw = document.createTreeWalker(body, NodeFilter.SHOW_TEXT); for (let x = tw.nextNode(); x; x = tw.nextNode()) { if (!x.textContent.trim() || hiddenEl(x.parentElement)) continue; const rg = document.createRange(); rg.selectNodeContents(x); for (const q of rg.getClientRects()) if (q.width > 0.5 && !tops.some((t) => Math.abs(t - q.top) < 4)) tops.push(q.top); } m.twoLine = tops.length > 1; const lead = e.querySelector('[data-row-leading] svg'); m.icon = lead ? Math.round(R(lead).width) + 'x' + Math.round(R(lead).height) : null; const ctl = e.querySelector('[data-row-body]')?.parentElement; if (ctl) { const c = cs(ctl); m.pl = PX4(c.paddingLeft); m.pr = PX4(c.paddingRight); m.h = Math.round(R(ctl).height); m.rad = PX4(c.borderTopLeftRadius); } }
        if (role.startsWith('pane-header')) m.bottom = Math.round(r.bottom);
        const t = firstText(e); if (t) { const ps = cs(t.p); m.tfs = PX4(ps.fontSize); m.tfw = +ps.fontWeight; m.label = t.t.textContent.trim().slice(0, 60); }
        out.push({ role, where: name(e), box: box(e), m, state: { selected: e.matches('[aria-selected=true], [aria-current]:not([aria-current=false]), [aria-pressed=true], [data-state=active], [data-active]'), disabled: e.matches('[disabled], [aria-disabled=true]') } });
      }
      return out;
    },
    /** Visible text: size and weight against the type roles, and contrast against what is behind it. */
    text() {
      const out = []; const seen = new Set();
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let t = walker.nextNode(); t; t = walker.nextNode()) {
        const txt = t.textContent.trim(); if (!txt) continue;
        const p = t.parentElement; if (!p || p.closest(SKIP + ', svg, pre, code, kbd, [data-code], [aria-hidden=true]') || hiddenEl(p)) continue;
        const rg = document.createRange(); rg.selectNodeContents(t); const q = [...rg.getClientRects()].find((x) => x.width > 0.5 && x.height > 0.5); if (!q || !onScreen(q)) continue;
        const el = document.elementFromPoint(Math.min(innerWidth - 1, Math.max(0, q.left + Math.min(q.width / 2, 6))), Math.min(innerHeight - 1, Math.max(0, q.top + q.height / 2)));
        if (!el || !(p.contains(el) || el.contains(p) || el === p)) continue; // under a layer
        const s = cs(p); const fs = PX4(s.fontSize); const fw = +s.fontWeight; const mono = /mono|menlo|consolas/i.test(s.fontFamily);
        const disabled = !!p.closest('[disabled], [aria-disabled=true], [data-disabled]');
        const fg = rgba(s.color); const o = opacityOf(p); const bg = backdrop(p); const eff = over([fg[0], fg[1], fg[2], fg[3] * o], bg);
        const cr = Math.round(ratio(eff, bg) * 100) / 100; const large = fs >= 24 || (fs >= 18.6 && fw >= 700);
        const key = name(p) + '|' + fs + '|' + fw + '|' + (cr < (large ? 3 : 4.5));
        if (seen.has(key)) continue; seen.add(key);
        out.push({ where: name(p), text: txt.slice(0, 50), fs, fw, mono, cr, large, disabled, fg: hex(s.color), bg: hex(bg), box: box(q) });
      }
      return out;
    },
    /** Inline styles that paint a literal colour (set from script, so no source scan sees them). */
    literal() {
      const out = [];
      for (const e of document.querySelectorAll('[style]')) {
        if (e.closest(SKIP + ', svg')) continue; const st = e.getAttribute('style') || '';
        const m = /(?:^|;)\s*(color|background(?:-color)?|border(?:-[a-z]+)?-color|fill|stroke|outline-color|box-shadow)\s*:\s*([^;]*(?:#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|oklch\()[^;]*)/i.exec(st);
        if (m && !hiddenEl(e) && onScreen(R(e))) out.push({ where: name(e), what: m[1] + ': ' + m[2].trim().slice(0, 60), box: box(e) });
      }
      return out;
    },
    /** Elements that transition or animate a layout property. */
    motion() {
      const out = []; const LAYOUT = /\b(width|height|top|left|right|bottom|margin[\w-]*|padding[\w-]*|max-height|max-width|min-height|min-width|grid-template[\w-]*|inset)\b/;
      for (const e of document.querySelectorAll('body *')) {
        const s = cs(e); if (s.transitionDuration.split(',').every((d) => PX4(d) === 0)) continue;
        if (e.closest(SKIP) || hiddenEl(e) || !onScreen(R(e))) continue;
        const props = s.transitionProperty.split(',').map((x) => x.trim());
        const bad = props.filter((x) => x === 'all' || LAYOUT.test(x));
        if (bad.length) out.push({ where: name(e), what: 'transition: ' + bad.join(', ') + ' ' + s.transitionDuration, box: box(e) });
      }
      for (const a of document.getAnimations()) {
        const kf = a.effect?.getKeyframes?.() ?? []; const props = [...new Set(kf.flatMap((k) => Object.keys(k)))].filter((k) => !/^(offset|easing|composite|computedOffset)$/.test(k));
        const bad = props.filter((k) => LAYOUT.test(k.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())));
        const t = a.effect?.target; if (bad.length && t) out.push({ where: name(t), what: 'animation ' + (a.animationName ?? '') + ': ' + bad.join(', '), box: box(t) });
      }
      return out;
    },
    /** Running animations right now (reduced-motion check): what moves (transform) and for how long. */
    moving() {
      const still = (t) => { if (!t) return true; const v = cs(t).transform; return v === 'none' || /^matrix\(1, 0, 0, 1, 0, 0\)$/.test(v) || /^matrix\((0\.99\d*|1), 0, 0, (0\.99\d*|1), 0, 0\)$/.test(v); };
      return document.getAnimations().filter((a) => a.playState === 'running' && !still(a.effect?.target)).map((a) => { const kf = a.effect?.getKeyframes?.() ?? []; const props = [...new Set(kf.flatMap((k) => Object.keys(k)))].filter((k) => !/^(offset|easing|composite|computedOffset)$/.test(k)); const t = a.effect?.target; return { where: t ? name(t) : '?', name: a.animationName ?? a.transitionProperty ?? '', props, ms: Math.round(a.effect?.getComputedTiming?.().duration ?? 0) }; }).filter((x) => x.ms > 1 && x.props.some((p) => /transform|translate|scale|rotate|left|top/.test(p)));
    },
    /** Pane headers: the top band of the sidebar, the chat and the side panel. */
    heads() {
      const out = [];
      for (const e of document.querySelectorAll('header, [role=banner], [data-sidebar-top-strip], [data-panel-head], [data-pane-head], aside [role=tablist]')) {
        if (e.closest(SKIP + ', [role=dialog], [role=menu]') || hiddenEl(e)) continue; const r = R(e); if (!onScreen(r) || r.height < 24 || r.height > 80 || r.top > 140) continue;
        const s = cs(e); const g = [...e.querySelectorAll('svg, button, [data-kit]')].map(R).find((q) => q.width > 4 && q.height > 4); const ft = firstText(e); const c = ft ? (ft.r.top + ft.r.bottom) / 2 : g ? (g.top + g.bottom) / 2 : null;
        out.push({ where: name(e), centre: c === null ? null : Math.round(c * 2) / 2, top: Math.round(r.top), bottom: Math.round(r.bottom), h: Math.round(r.height), left: Math.round(r.left), right: Math.round(r.right), bb: PX4(s.borderBottomWidth) + ' ' + hex(s.borderBottomColor), box: box(e) });
      }
      return out;
    },
    /** Nested corners: a painted child touching its painted parent's corner keeps (outer radius - inset). */
    nested() {
      const out = []; const seen = new Set();
      for (const o of document.querySelectorAll('[data-kit=card], [data-kit=dialog], [data-kit=dropdown-menu], [data-kit=listbox], [data-kit=popover], [data-kit=notice], [data-kit=toast], [data-sheet], [data-composer]')) {
        if (o.closest(SKIP) || hiddenEl(o)) continue; const os = cs(o); const R0 = PX4(os.borderTopLeftRadius); if (R0 < 4) continue; const orr = R(o); if (!onScreen(orr)) continue;
        for (const c of o.querySelectorAll('*')) {
          const cr = R(c); if (cr.width < 16 || cr.height < 12) continue; const ins = Math.min(cr.left - orr.left, cr.top - orr.top); const insR = Math.min(orr.right - cr.right, cr.top - orr.top);
          if (ins < 0 || ins > 6 || Math.abs((cr.left - orr.left) - (cr.top - orr.top)) > 6) continue; if (!painted(c) || hiddenEl(c)) continue;
          const r = PX4(cs(c).borderTopLeftRadius); const want = Math.max(0, R0 - ins);
          if (r > 0 && Math.abs(r - want) > 2) { const k = name(o) + '|' + r; if (!seen.has(k)) { seen.add(k); out.push({ where: name(c), outer: name(o), R: R0, inset: Math.round(ins), r, want: Math.round(want), box: box(o) }); } }
          void insR; break;
        }
      }
      return out;
    },
    /** Layers (menus, lists, popovers, dialogs) open now that were not open at mark(). */
    mark() { before = new Set([...document.querySelectorAll(LAYER)].filter((l) => !hiddenEl(l))); return before.size; },
    fresh() { return [...document.querySelectorAll(LAYER)].filter((l) => !before.has(l) && !hiddenEl(l) && !l.hasAttribute('data-closing') && onScreen(R(l)) && !(l.getAttribute('role') === 'dialog' && l.querySelector('[role=menu]'))).map((l) => ({ id: keep(l), role: l.getAttribute('role') ?? l.dataset.kit, kit: l.dataset.kit ?? null, size: l.dataset.size ?? null, label: l.getAttribute('aria-label') ?? '', box: box(l) })); },
    layerCount() { return [...document.querySelectorAll(LAYER)].filter((l) => !hiddenEl(l) && !l.hasAttribute('data-closing') && !l.matches('[role=tooltip]')).length; },
    /** One layer: its surface and every row in it. */
    layer(id) {
      const l = byId.get(id); if (!l || !l.isConnected) return null;
      const rows = [];
      for (const row of l.querySelectorAll('[role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], [role=option]')) {
        if (hiddenEl(row)) continue; const rr = R(row); if (rr.height < 4) continue;
        const labelEl = row.querySelector('[data-menu-label]') ?? row; const t = firstText(labelEl) ?? firstText(row); if (!t) continue;
        // the leading slot: whatever sits left of the label text
        const lead = [...row.querySelectorAll('svg, img, [data-cli-mark], [data-glyph]')].filter((g) => !g.closest('[data-kit=kbd], kbd, button') && R(g).right <= t.r.left + 0.5 && R(g).width > 0);
        const g = lead[0] ?? null; const gr = g ? R(g) : null;
        const slot = !g && [...row.children].some((c) => c !== labelEl && !c.contains(t.p) && R(c).right <= t.r.left + 0.5 && R(c).width >= 8 && !c.textContent.trim());
        const kbd = row.querySelector('[data-kit=kbd], kbd'); const kr = kbd ? R(kbd) : null;
        const trail = [...row.querySelectorAll('svg')].filter((x) => R(x).left > t.r.right && !x.closest('[data-kit=kbd], kbd, button')).at(-1); const tr = trail ? R(trail) : null;
        const s = cs(row); const ts = cs(t.p); const twoLine = rr.height > PX4(ts.lineHeight || '20') * 1.6 + PX4(s.paddingTop) + PX4(s.paddingBottom) + 2 || !!row.querySelector('[id$=-desc]:not(.sr-only)');
        rows.push({
          role: row.getAttribute('role'), label: t.t.textContent.trim().slice(0, 50), h: Math.round(rr.height), twoLine, fs: PX4(ts.fontSize), fw: +ts.fontWeight,
          pl: Math.round((g ? gr.left : t.r.left) - rr.left), textLeft: Math.round(t.r.left - rr.left), icon: !!g, slot, iconSize: gr ? Math.round(gr.width) + 'x' + Math.round(gr.height) : null,
          stroke: g && g.tagName === 'svg' ? (g.getAttribute('stroke-width') ?? '') : null, gap: gr ? Math.round(t.r.left - gr.right) : null,
          iconDy: gr ? Math.round(((gr.top + gr.bottom) / 2 - (t.r.top + t.r.bottom) / 2) * 10) / 10 : null,
          kbdInset: kr ? Math.round(rr.right - kr.right) : null, kbdFs: kbd ? PX4(cs(kbd).fontSize) : null, kbdDy: kr ? Math.round(((kr.top + kr.bottom) / 2 - (t.r.top + t.r.bottom) / 2) * 10) / 10 : null,
          trailInset: tr ? Math.round(rr.right - tr.right) : null, trailDy: tr ? Math.round(((tr.top + tr.bottom) / 2 - (t.r.top + t.r.bottom) / 2) * 10) / 10 : null,
          rad: PX4(s.borderTopLeftRadius), active: row.matches('[data-active], [aria-selected=true]'), activeBg: row.matches('[data-active], [aria-selected=true]') ? hex(s.backgroundColor) : null,
          disabled: row.matches('[aria-disabled=true]'), checked: row.getAttribute('aria-checked') === 'true', box: box(row),
        });
      }
      return { role: l.getAttribute('role') ?? l.dataset.kit, kit: l.dataset.kit ?? null, label: l.getAttribute('aria-label') ?? '', surface: rec(l), rows, box: box(l) };
    },
    /** Popup triggers on screen (menus, lists, popovers, dialogs), nearest first in reading order. */
    triggers() {
      const out = [];
      for (const e of document.querySelectorAll('[aria-haspopup]:not([aria-haspopup=false])')) {
        if (e.closest(SKIP) || hiddenEl(e) || e.matches('[disabled], [aria-disabled=true]')) continue; const r = R(e); if (!onScreen(r)) continue;
        const pt = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); if (!pt || !(e.contains(pt) || pt.contains(e))) continue;
        out.push({ id: keep(e), name: (e.getAttribute('aria-label') || e.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 50), where: name(e.parentElement ?? e), popup: e.getAttribute('aria-haspopup'), x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) });
      }
      return out;
    },
    /** Hover targets: a few of each role, to read the hover treatment. */
    hoverables() {
      const per = new Map(); const out = [];
      for (const e of document.querySelectorAll('[data-kit=button], [data-kit=icon-button], [data-kit=row] [data-row-body], [role=tab], [data-kit=chip]')) {
        const host = e.closest('[data-kit=row]') ?? e; if (host.closest(SKIP) || hiddenEl(e) || e.matches('[disabled], [aria-disabled=true], [aria-pressed=true], [aria-selected=true], [data-active]')) continue;
        const ctl = host.dataset.kit === 'row' ? e.parentElement : e; const r = R(ctl); if (!onScreen(r)) continue;
        const pt = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); if (!pt || !ctl.contains(pt)) continue;
        const role = roleOf(host); const n = per.get(role) ?? 0; if (n >= 2) continue; per.set(role, n + 1);
        out.push({ id: keep(ctl), role, where: name(host), x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), rest: hex(cs(ctl).backgroundColor) });
      }
      return out;
    },
    bgOf(id) { const e = byId.get(id); return e ? hex(cs(e).backgroundColor) : null; },
    tooltip() { const t = [...document.querySelectorAll('[role=tooltip]')].filter((x) => !x.hasAttribute('data-closing') && !hiddenEl(x)).at(-1); if (!t) return null; const ft = firstText(t); return { variant: t.dataset.variant ?? '-', m: rec(t), tfs: ft ? PX4(cs(ft.p).fontSize) : null, tfw: ft ? +cs(ft.p).fontWeight : null, label: (t.innerText || '').trim().slice(0, 50), box: box(t) }; },
    iconButtons() { return [...document.querySelectorAll('[data-kit=icon-button]')].filter((e) => !e.closest(SKIP) && !hiddenEl(e) && onScreen(R(e))).slice(0, 40).map((e) => { const r = R(e); return { id: keep(e), name: e.getAttribute('aria-label') ?? '', x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; }); },
    center(id) { const e = byId.get(id); if (!e) return null; const r = R(e); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; },
  };
  return true;
})()`;

/* ---------- harness ---------- */
const FINDINGS = [];
const RECORDS = []; // role records: { role, where, screen, size, m, state }
const LAYERS = []; // opened layers: { trigger, screen, size, layer }
const TEXTS = [];
let SIZE = '';
let SCREEN = '';
let ctx; let M;
const add = (kind, where, what, nums = {}, box = null) => {
  const key = `${kind}|${where}|${what}`.slice(0, 260);
  const dupe = FINDINGS.find((f) => f.key === key);
  if (dupe) { if (!dupe.sizes.includes(SIZE)) dupe.sizes.push(SIZE); if (!dupe.screens.includes(SCREEN)) dupe.screens.push(SCREEN); return dupe; }
  const f = { key, kind, where, what, nums, sizes: [SIZE], screens: [SCREEN], box, shot: null };
  FINDINGS.push(f);
  log(`FIND ${kind} ${SIZE} ${SCREEN}: ${where} :: ${what}`);
  return f;
};
const fx = (expr) => M.eval(`(() => { ${PROBE}; return ${expr}; })()`);
const settle = async (ms = 260) => { await sleep(ms); await until('animations', () => M.eval(`document.getAnimations().filter((a) => a.playState === 'running' && Number.isFinite(a.effect?.getComputedTiming?.().endTime)).length === 0`), 1500, 80).catch(() => null); };
const VK = { Escape: 27, Enter: 13 };
const key = async (k, mods = 0) => { await M.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code: k, windowsVirtualKeyCode: VK[k] ?? 0, modifiers: mods }); await M.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: k, windowsVirtualKeyCode: VK[k] ?? 0, modifiers: mods }); await sleep(80); };
const move = (x, y) => M.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, buttons: 0 });
const click = async (x, y, button = 'left') => { await move(x, y); await M.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, buttons: button === 'left' ? 1 : 2, clickCount: 1 }); await M.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, buttons: 0, clickCount: 1 }); };
const escAll = async () => { for (let i = 0; i < 5 && (await fx('__cs.layerCount()')) > 0; i += 1) { await key('Escape'); await settle(160); } };
const A = 'window.__idxTest.actions';
const go = async (expr, ready, ms = 8000) => { await M.eval(`(() => { ${expr}; return true; })()`); if (ready) await until(`screen ${expr}`, () => M.eval(ready), ms).catch(() => log('note: not ready', expr)); await settle(500); };
const slug = (s) => s.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').slice(0, 70);
const SHOT_DONE = new Set();
const crop = async (file, b, pad = 28) => {
  if (!SHOTS || !SIZE.startsWith('2560') || !b) return null;
  mkdirSync(join(OUT, 'shots'), { recursive: true });
  // boxes are in the page's CSS px, under the app's display zoom (Display size: a 2560 window lays out 2226 px at 1.15x)
  const [vw, vh] = await M.eval('[innerWidth, innerHeight]'); const zoom = Number(SIZE.split('x')[0]) / vw;
  const x = Math.max(0, b[0] - pad); const y = Math.max(0, b[1] - pad); const w = Math.min(vw, b[2] + pad) - x; const h = Math.min(vh, b[3] + pad) - y;
  if (w < 4 || h < 4) return null;
  // a full capture cropped here: Page.captureScreenshot's clip is unreliable under the device-metrics override (the crop landed off the layer)
  const r = await M.send('Page.captureScreenshot', { format: 'png' });
  const p = join(OUT, 'shots', `${PHASE}-${file}.png`); writeFileSync(p, Buffer.from(r.data, 'base64'));
  const k = 2 * zoom; // SHOTS runs at device scale 2, times the display zoom
  execFileSync('sips', ['-c', String(Math.round(h * k)), String(Math.round(w * k)), '--cropOffset', String(Math.round(y * k)), String(Math.round(x * k)), p, '--out', p], { stdio: 'ignore' });
  return p;
};
const frame = async (label) => { if (!SHOTS || !SIZE.startsWith('2560') || SHOT_DONE.has(label)) return; SHOT_DONE.add(label); mkdirSync(join(OUT, 'frames'), { recursive: true }); await move(2, 2); await settle(250); const r = await M.send('Page.captureScreenshot', { format: 'jpeg', quality: 82 }); writeFileSync(join(OUT, 'frames', `${PHASE}-${slug(label)}.jpg`), Buffer.from(r.data, 'base64')); };
const findShot = async (f, b) => { if (f && !f.shot && b) f.shot = await crop(`${f.kind}-${slug(f.where + '-' + f.what).slice(0, 60)}`, b); };

/* ---------- per-layer checks (done while the layer is open, so the crop shows it) ---------- */
async function measureLayer(trigger, l) {
  const L = await fx(`__cs.layer(${l.id})`); if (!L) return;
  LAYERS.push({ trigger, screen: SCREEN, size: SIZE, layer: L });
  const tag = `${L.role} "${L.label || trigger}"`;
  if (L.role === 'menu') {
    const items = L.rows.filter((r) => r.role.startsWith('menuitem'));
    const withIcon = items.filter((r) => r.icon); const without = items.filter((r) => !r.icon);
    if (withIcon.length && without.length) {
      const f = add('icon-mix', tag, `${without.length} of ${items.length} rows have no icon: ${without.map((r) => `"${r.label}"`).join(', ')}`, { with: withIcon.map((r) => r.label), without: without.map((r) => r.label) }, L.box);
      await findShot(f, L.box);
    }
    const one = items.filter((r) => !r.twoLine);
    for (const r of one) if (r.h !== PX(KIT.DropdownMenu.sizes.desktop.md) && r.h !== KIT.DropdownMenu.sizes.desktop.md) { const f = add('kit-size', tag, `row "${r.label}" is ${r.h} px high (menu row token ${KIT.DropdownMenu.sizes.desktop.md})`, { h: r.h }, r.box); await findShot(f, L.box); }
    const sizes = new Set(withIcon.map((r) => r.iconSize)); if (sizes.size > 1) { const f = add('icon', tag, `icon sizes differ in one menu: ${[...sizes].join(', ')}`, {}, L.box); await findShot(f, L.box); }
    const strokes = new Set(withIcon.filter((r) => r.stroke !== null).map((r) => r.stroke)); if (strokes.size > 1) add('icon', tag, `stroke weights differ in one menu: ${[...strokes].join(', ')}`, {}, L.box);
    for (const r of withIcon) if (r.iconDy !== null && Math.abs(r.iconDy) > 1) { const f = add('icon', tag, `icon of "${r.label}" sits ${r.iconDy} px off its label's line`, { dy: r.iconDy }, r.box); await findShot(f, L.box); }
    const gaps = new Set(withIcon.map((r) => r.gap)); if (gaps.size > 1) add('gap', tag, `icon-to-label gaps differ in one menu: ${[...gaps].join(', ')}`, {}, L.box);
    const lefts = new Set(items.map((r) => r.textLeft)); if (lefts.size > 1) { const f = add('gap', tag, `labels start at different x in one menu: ${[...lefts].join(', ')} px`, {}, L.box); await findShot(f, L.box); }
    const kins = new Set(items.filter((r) => r.kbdInset !== null).map((r) => r.kbdInset)); if (kins.size > 1) add('gap', tag, `shortcut hints at different insets: ${[...kins].join(', ')} px`, {}, L.box);
    for (const r of items) if (r.trailDy !== null && Math.abs(r.trailDy) > 1) add('icon', tag, `trailing mark of "${r.label}" sits ${r.trailDy} px off its label's line`, {}, r.box);
  }
  for (const r of L.rows) {
    if (/\.\.\./.test(r.label)) add('case', tag, `"${r.label}" uses ... (three dots) for …`, {}, r.box);
    if (titleCase(r.label)) add('case', tag, `"${r.label}" is in Title Case`, {}, r.box);
    if (!TYPE_SIZES.has(r.fs)) add('type-scale', tag, `row "${r.label}" text ${r.fs} px is off the type scale`, {}, r.box);
  }
  if (SHOTS && SIZE.startsWith('2560') && !SHOT_DONE.has(`layer|${trigger}|${L.label}`)) { SHOT_DONE.add(`layer|${trigger}|${L.label}`); await crop(`layer-${slug(SCREEN)}-${slug(trigger)}`, L.box, 20); }
}

/** Words that keep their capital in sentence case (names and acronyms). */
const PROPER = /^(I|Claude|Codex|Gemini|Grok|Kimi|Cursor|OpenCode|Antigravity|Mac|macOS|GitHub|Git|Jira|Yantra|MCP|CLI|CLIs|API|PR|PRs|URL|ID|JSON|README|Markdown|Terminal|Finder|VS|Code|Xcode|Linux|Windows|iPhone|Opus|Sonnet|Haiku|Fable|Tab|Esc|Enter|Shift|Option|Command|Control|AM|PM|UTC|AI|OK|Bypass|Slack|Notion|Google|Chrome|Safari|Electron|Node|npm|pnpm|Anthropic|OpenAI)$/;
function titleCase(label) {
  const words = label.replace(/[…:.,!?()"“”]/g, ' ').split(/\s+/).filter((w) => /^[A-Za-z]/.test(w));
  if (words.length < 3) return false;
  const caps = words.slice(1).filter((w) => /^[A-Z][a-z]/.test(w) && !PROPER.test(w));
  return caps.length >= 2 && caps.length >= (words.length - 1) / 2;
}

async function layersOn(maxTriggers = 18) {
  const trigs = await fx('__cs.triggers()');
  let n = 0;
  for (const t of trigs) {
    if (n >= maxTriggers) break;
    const tkey = `${SIZE}|${t.name}|${t.popup}|${t.where.split(' > ').slice(-2).join('>')}`;
    if (SEEN.has(tkey)) continue; SEEN.add(tkey);
    if (/^(Close|Quit|Delete|Remove|Update ready|Stop)\b/i.test(t.name)) continue;
    n += 1;
    try {
      await fx('__cs.mark()');
      const c = await fx(`__cs.center(${t.id})`); if (!c) continue;
      await click(c.x, c.y); await settle(380);
      const fresh = await fx('__cs.fresh()');
      for (const l of fresh) await measureLayer(t.name || t.where, l);
      await escAll();
    } catch (e) { add('harness', t.where, `${t.name}: ${String(e).slice(0, 160)}`); await escAll().catch(() => null); }
  }
}
const SEEN = new Set();

async function tooltips(max = 8) {
  const btns = await fx('__cs.iconButtons()');
  let n = 0;
  for (const b of btns) {
    if (n >= max) break; const k = `${SIZE}|tip|${b.name}`; if (SEEN.has(k) || !b.name) continue; SEEN.add(k); n += 1;
    await move(b.x, b.y); await sleep(900);
    const t = await fx('__cs.tooltip()');
    if (t) { RECORDS.push({ role: `kit:tooltip|${t.variant}|-`, where: `tooltip of "${b.name}"`, screen: SCREEN, size: SIZE, m: { ...t.m, tfs: t.tfs, tfw: t.tfw, label: t.label }, box: t.box }); if (titleCase(t.label)) add('case', `tooltip of "${b.name}"`, `"${t.label}" is in Title Case`, {}, t.box); }
    await move(2, 2); await sleep(250);
  }
}

async function hovers() {
  for (const h of await fx('__cs.hoverables()')) {
    const k = `${SIZE}|hover|${h.role}|${h.where}`; if (SEEN.has(k)) continue; SEEN.add(k);
    await move(h.x, h.y); await sleep(260);
    const bg = await fx(`__cs.bgOf(${h.id})`);
    RECORDS.push({ role: h.role, where: h.where, screen: SCREEN, size: SIZE, m: { hoverBg: bg, restBg: h.rest }, state: { hover: true } });
  }
  await move(2, 2); await sleep(150);
}

async function screen(label, setup, opts = {}) {
  if (SCREENS_RE && !SCREENS_RE.test(label)) return;
  SCREEN = label;
  try {
    await escAll();
    await setup();
    await settle(450);
    await fx('true');
    for (const r of await fx('__cs.scan()')) RECORDS.push({ ...r, screen: SCREEN, size: SIZE });
    for (const t of await fx('__cs.text()')) TEXTS.push({ ...t, screen: SCREEN, size: SIZE });
    for (const l of await fx('__cs.literal()')) { const f = add('literal', l.where, l.what, {}, l.box); await findShot(f, l.box); }
    for (const m of await fx('__cs.motion()')) add('motion', m.where, m.what, {}, m.box);
    for (const n of await fx('__cs.nested()')) { const f = add('radius', `${n.outer} > ${n.where}`, `inner corner ${n.r} px inside a ${n.R} px corner at inset ${n.inset} (concentric: ${n.want})`, n, n.box); await findShot(f, n.box); }
    const heads = await fx('__cs.heads()');
    HEADS.push({ screen: SCREEN, size: SIZE, heads });
    await frame(label);
    if (opts.layers !== false) await layersOn(opts.triggers ?? 18);
    if (opts.tips !== false) await tooltips(opts.tips ?? 6);
    if (opts.hover !== false) await hovers();
    await escAll();
  } catch (e) { check(`${SIZE} ${label}: probe ran`, false, String(e).slice(0, 300)); }
}
const HEADS = [];

const PAGES = [
  ['Home (Inbox)', `${A}.openHome()`],
  ['Projects', `${A}.openProjects('projects')`],
  ['All chats', `${A}.openAllChats(null)`],
  ['Activity', `${A}.openActivity()`],
  ['Scheduled', `${A}.openScheduled()`],
  ['Memory', `${A}.openMemory()`],
  ['Outputs', `${A}.openOutputs(null)`],
];
const SETTINGS = ['capabilities', 'general', 'notifications', 'appearance', 'shortcuts', 'profiles', 'connections', 'rules', 'permissions', 'data', 'labs', 'diagnostics', 'about'];
const PANEL = [['Details', 'info'], ['Changes', 'diff'], ['Files', 'files'], ['Opened', 'details'], ['Agents', 'agents']];

/* ---------- static: literal colours in component files ---------- */
function staticLiterals() {
  const root = join(W, 'apps/renderer/src'); const out = [];
  const walk = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) { if (n !== '__kit__' && n !== 'test') walk(p); } else if (/\.tsx$/.test(n) && !/\.test\./.test(n)) out.push(p); } };
  walk(root);
  const RE = /#[0-9a-fA-F]{3,8}\b(?![\w-])|\b(?:rgba?|hsla?|oklch|oklab)\(/;
  const hits = [];
  for (const p of out) {
    readFileSync(p, 'utf8').split('\n').forEach((line, i) => {
      const code = line.replace(/\/\/.*$/, '').replace(/^\s*\*.*$/, '').replace(/\/\*.*?\*\//g, '');
      // #123 in prose (an issue number) is not a colour: a colour sits in a string or a style value
      const m = RE.exec(code); if (m && !/#\d+\b/.test(m[0]) && /['"`:]/.test(code)) hits.push({ file: relative(W, p), line: i + 1, what: m[0] });
    });
  }
  return hits;
}

/* ---------- run ---------- */
const stop = stallWatch(420000, async () => { await ctx?.close(); });
try {
  step('static scan');
  SIZE = 'source'; SCREEN = 'source';
  for (const h of staticLiterals()) add('literal', `${h.file}:${h.line}`, `literal colour ${h.what} in a component file`);
  step('boot');
  ctx = await boot({ size: [SIZES[0][0], SIZES[0][1], SHOTS ? 2 : 1] });
  M = ctx.M;
  await ctx.theme('dark');
  const openChat = async (id) => { await ctx.openRow(id).catch(() => null); await settle(600); };
  for (const [w, h] of SIZES) {
    SIZE = `${w}x${h}`; step(`size ${SIZE}`);
    await ctx.setSize(w, h, SHOTS ? 2 : 1);
    await M.eval(`[...document.querySelectorAll('[data-kit=toast] button[aria-label^=Close], [data-kit=toast] button[aria-label^=Dismiss]')].forEach((b) => b.click()); 0`);
    await screen('Chat', async () => { await openChat(ctx.ids.long); await go(`${A}.closePanel?.()`); }, { triggers: 30, tips: 12 });
    // the composer's / menu and a sidebar chat row's right-click menu
    SCREEN = 'Chat';
    try {
      await M.eval(`(() => { const t = document.querySelector('textarea[aria-label=Message]'); t?.focus(); return !!t; })()`);
      await fx('__cs.mark()'); await M.send('Input.insertText', { text: '/' }); await settle(500);
      for (const l of await fx('__cs.fresh()')) await measureLayer('/ menu', l);
      await key('Escape'); await M.eval(`(() => { const t = document.querySelector('textarea[aria-label=Message]'); const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; set.call(t, ''); t.dispatchEvent(new Event('input', { bubbles: true })); return 0; })()`); await settle(200);
      const row = await M.eval(`(() => { const r = [...document.querySelectorAll('nav [data-kit=row] [data-row-body]')].map((e) => e.getBoundingClientRect()).find((r) => r.width > 0 && r.top > 180); return r ? { x: Math.round(r.left + 40), y: Math.round(r.top + r.height / 2) } : null; })()`);
      if (row) { await fx('__cs.mark()'); await click(row.x, row.y, 'right'); await settle(400); for (const l of await fx('__cs.fresh()')) await measureLayer('chat row right-click', l); await escAll(); }
    } catch (e) { add('harness', 'composer / menu', String(e).slice(0, 160)); await escAll().catch(() => null); }
    // the add menu's dialogs: Hand to workers… and Chat options
    for (const pick of [/^Hand to workers/, /^Chat options/]) {
      SCREEN = `Chat: ${pick.source.replace(/[\\^]/g, '')} dialog`;
      try {
        await openChat(ctx.ids.long);
        await M.eval(`[...document.querySelectorAll('button')].find((b) => /Add to this message/.test(b.getAttribute('aria-label') || ''))?.click(); 0`); await settle(350);
        await fx('__cs.mark()');
        await M.eval(`[...document.querySelectorAll('[role=menu] [role^=menuitem]')].find((r) => ${pick}.test(r.innerText.trim()))?.click(); 0`); await settle(600);
        for (const l of await fx('__cs.fresh()')) { await measureLayer(SCREEN, l); for (const r of await fx('__cs.scan()')) if (r.box[0] >= l.box[0] && r.box[2] <= l.box[2]) RECORDS.push({ ...r, screen: SCREEN, size: SIZE }); }
        await escAll();
      } catch (e) { add('harness', SCREEN, String(e).slice(0, 160)); await escAll().catch(() => null); }
    }
    await screen('Chat: waiting for approval', async () => { await openChat(ctx.live.ask ?? ctx.ids.wait); }, { triggers: 8, tips: 0 });
    await screen('Chat: failed', async () => { await openChat(ctx.ids.err); }, { triggers: 4, tips: 0 });
    for (const [label, tab] of PANEL) await screen(`Chat + side panel: ${label}`, async () => { await openChat(ctx.ids.long); await go(`${A}.openPanel(${JSON.stringify(tab)})`); }, { triggers: 12, tips: 6 });
    await go(`${A}.closePanel?.()`);
    for (const [label, expr] of PAGES) await screen(label, async () => { await go(expr); }, { triggers: 12, tips: 4 });
    for (const s of SETTINGS) await screen(`Settings: ${s}`, async () => { await go(`${A}.openSettings(${JSON.stringify(s)})`, `!!document.querySelector('[role=dialog]')`); }, { triggers: 10, tips: 2 });
    await go(`${A}.closeSettings?.()`); await escAll();
    await screen('Command palette', async () => { await openChat(ctx.ids.long); await go(`${A}.setPaletteOpen(true)`, `!!document.querySelector('[role=dialog]')`); }, { layers: false, tips: false, hover: false });
    await escAll();
  }
  // reduced motion: menus, a dialog and the panel must not move
  step('reduced motion');
  SCREEN = 'reduced motion';
  await M.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
  await openChat(ctx.ids.long);
  const probeMoves = async (label, act) => { await act(); await sleep(60); for (const m of await fx('__cs.moving()')) add('motion', `${label}: ${m.where}`, `moves under reduced motion: ${m.name} ${m.props.join(',')} ${m.ms} ms`); await settle(400); await escAll(); };
  await probeMoves('add menu', async () => { await M.eval(`[...document.querySelectorAll('button')].find((b) => /Add to this message/.test(b.getAttribute('aria-label') || ''))?.click(); 0`); });
  await probeMoves('Settings', async () => { await M.eval(`${A}.openSettings('general'); 0`); });
  await go(`${A}.closeSettings?.()`);
  await probeMoves('side panel', async () => { await M.eval(`${A}.openPanel('info'); 0`); });
  await M.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 700));
} finally {
  try { await ctx?.close(); } catch {}
  stop();
}

/* ---------- aggregate: per role, the most common value and every place that differs ---------- */
const mode = (vals) => { const c = new Map(); for (const v of vals) c.set(v, (c.get(v) ?? 0) + 1); return [...c.entries()].sort((a, b) => b[1] - a[1]); };
const ROLE_METRICS = ['tfs', 'tfw', 'fs', 'fw', 'h', 'pl', 'pr', 'gap', 'rad', 'bw', 'bc', 'icon', 'stroke', 'td', 'tf'];
const SUMMARY = {};
const byRole = new Map();
for (const r of RECORDS) { if (r.state?.hover) continue; const k = r.role; if (!byRole.has(k)) byRole.set(k, []); byRole.get(k).push(r); }
for (const [role, rs] of byRole) {
  const sum = { places: new Set(rs.map((r) => r.where)).size, metrics: {} };
  for (const met of ROLE_METRICS) {
    const pts = new Map(); // value -> places
    for (const r of rs) { if (met === 'h' && r.m.twoLine) continue; const v = r.m[met]; if (v === null || v === undefined) continue; const vs = String(v); if (!pts.has(vs)) pts.set(vs, new Set()); pts.get(vs).add(`${r.screen} :: ${r.where}${(met === 'tfs' || met === 'tfw') && r.m.label ? ` "${r.m.label}"` : ''}`); }
    if (pts.size === 0) continue;
    const order = [...pts.entries()].sort((a, b) => b[1].size - a[1].size);
    sum.metrics[met] = { common: order[0][0], n: order[0][1].size, commonPlaces: [...order[0][1]].slice(0, 6), others: order.slice(1).map(([v, p]) => ({ v, places: [...p].slice(0, 8), n: p.size })) };
  }
  SUMMARY[role] = sum;
}
// token checks on kit roles
for (const [role, rs] of byRole) {
  if (!role.startsWith('kit:')) continue;
  const [kit, variant, size] = role.slice(4).split('|');
  const spec = KIT_DESKTOP[kit]; if (!spec) continue;
  const want = spec.sizes?.desktop?.[size];
  const baseR = DESKTOP_RADIUS[kit] ?? spec.radius;
  for (const r of rs) {
    SIZE = r.size; SCREEN = r.screen;
    if (want && FIXED_H.has(kit) && r.m.h !== want) add('kit-size', `${role} ${r.where}`, `${r.m.h} px high (token ${want})`, { h: r.m.h }, r.box);
    if (want && kit === 'row' && !r.m.twoLine && r.m.h !== want) add('kit-size', `${role} ${r.where}`, `row ${r.m.h} px high (token ${want})`, { h: r.m.h }, r.box);
    const rname = SHAPE_RADIUS[r.m.shape] ?? baseR; const wantR = rname ? PX(RADIUS[rname]) : null; const round = rname === 'full';
    // IDX-1518 (#1492): Settings is a window-size dialog that fills the window (ui/Dialog.tsx `whole`), square on purpose; the radius token applies to md/wide dialogs only.
    if (wantR !== null && !(kit === 'dialog' && size === 'window') && r.m.painted && !(round && r.m.rad >= r.m.h / 2 - 0.5) && (round || r.m.rad !== wantR)) add('kit-radius', `${role} ${r.where}`, `radius ${r.m.rad} px (token ${round ? 'full' : rname} = ${round ? 'half the height' : wantR})`, { rad: r.m.rad }, r.box);
    if (spec.motion && r.m.td && r.m.td !== '0s') { const ms = Math.round(PX(r.m.td.split(',')[0]) * 1000); const t = PX(MOTION[spec.motion]); if (ms !== t && ms !== 0) add('motion', `${role} ${r.where}`, `transition ${ms} ms (token ${spec.motion} = ${t})`); }
  }
  if (INHERITS_TYPE.has(kit)) continue;
  for (const met of ['tfs', 'tfw']) {
    const s = SUMMARY[role]?.metrics[met]; if (!s || !s.others.length) continue;
    for (const o of s.others) { SIZE = '*'; SCREEN = o.places[0]?.split(' :: ')[0] ?? '*'; add('kit-type', role, `${met === 'tfs' ? 'font size' : 'weight'} ${o.v} at ${o.n} place(s) where the role is ${s.common} (${s.n}): ${o.places.slice(0, 3).join(' | ')}`, { common: s.common, v: o.v }); }
  }
}
// role-type outliers outside the kit (titles, headings, tabs, tooltips' text)
for (const [role, s] of Object.entries(SUMMARY)) {
  if (role.startsWith('kit:') && !role.startsWith('kit:tooltip')) continue;
  for (const met of ['tfs', 'tfw', 'h', 'pl', 'rad']) { const x = s.metrics[met]; if (!x || (met === 'h' && role.startsWith('tab|underline'))) continue; for (const o of x.others) { SIZE = '*'; SCREEN = o.places[0]?.split(' :: ')[0] ?? '*'; add('role-type', role, `${met} ${o.v} at ${o.n} place(s) where the role is ${x.common} (${x.n}): ${o.places.slice(0, 3).join(' | ')}`); } }
}
// borders and padding per surface role
for (const [role, s] of Object.entries(SUMMARY)) {
  if (!/kit:(card|dialog|dropdown-menu|listbox|popover|notice|toast|tooltip|input|search-field|select)/.test(role)) continue;
  for (const met of ['bw', 'bc']) { const x = s.metrics[met]; if (!x) continue; for (const o of x.others) { SIZE = '*'; SCREEN = o.places[0]?.split(' :: ')[0] ?? '*'; add('border', role, `border ${met === 'bw' ? 'widths' : 'colour'} ${o.v} at ${o.n} place(s) where the role has ${x.common}: ${o.places.slice(0, 3).join(' | ')}`); } }
}
for (const r of RECORDS) {
  if (r.state?.hover) continue; SIZE = r.size; SCREEN = r.screen;
  const bw = String(r.m.bw ?? '').split(' ').map(Number); const sides = bw.filter((x) => x > 0).length;
  if (sides === 1 && r.m.rad > 0 && r.role.startsWith('kit:')) add('border', `${r.role} ${r.where}`, `border on one side only (${r.m.bw}) on a rounded (${r.m.rad} px) box`, {}, r.box);
  if (/kit:(card|dialog|notice)/.test(r.role) && !r.m.stripe && Math.abs((r.m.pl ?? 0) - (r.m.pr ?? 0)) > 1) add('spacing', `${r.role} ${r.where}`, `uneven inner padding: left ${r.m.pl} right ${r.m.pr}`, {}, r.box);
  for (const met of ['pl', 'pr', 'pt', 'pb', 'gap']) { const v = r.m[met]; if (v === null || v === undefined || !r.role.startsWith('kit:') || v > 64) continue; if (!SPACING.has(Math.round(v)) || Math.abs(v - Math.round(v)) > 0.05) add('spacing', `${r.role} ${r.where}`, `${met} ${v} px is off the spacing scale`, {}, r.box); }
}
// states: the selected and hover treatments per role
const STATES = {};
for (const r of RECORDS) {
  const k = r.role; STATES[k] ??= { selected: new Map(), hover: new Map(), disabled: new Map() };
  const put = (st, v, w) => { if (!STATES[k][st].has(v)) STATES[k][st].set(v, new Set()); STATES[k][st].get(v).add(w); };
  if (r.state?.hover && r.m.hoverBg) put('hover', r.m.hoverBg === r.m.restBg ? 'no change' : r.m.hoverBg, `${r.screen} :: ${r.where}`);
  else if (r.state?.selected) put('selected', `${r.m.bg} / ${r.m.fg}`, `${r.screen} :: ${r.where}`);
  else if (r.state?.disabled) put('disabled', `op ${r.m.op} / ${r.m.fg}`, `${r.screen} :: ${r.where}`);
}
for (const [role, st] of Object.entries(STATES)) for (const [kind, m] of Object.entries(st)) {
  if (m.size < 2) continue; const order = [...m.entries()].sort((a, b) => b[1].size - a[1].size);
  for (const [v, places] of order.slice(1)) { SIZE = '*'; SCREEN = [...places][0].split(' :: ')[0]; add('state', role, `${kind} drawn as ${v} at ${places.size} place(s) where the role uses ${order[0][0]} (${order[0][1].size}): ${[...places].slice(0, 3).join(' | ')}`); }
}
// menus of the same kind: icon gap, padding, label start, shortcut inset across menus
const menuRows = LAYERS.filter((x) => x.layer.role === 'menu').flatMap((x) => x.layer.rows.map((r) => ({ ...r, menu: `${x.layer.label || x.trigger}`, screen: x.screen, size: x.size })));
for (const met of ['gap', 'kbdInset', 'iconSize', 'stroke', 'rad', 'fs', 'fw', 'kbdFs']) {
  const pts = new Map(); for (const r of menuRows) { if (met !== 'textLeft' && met !== 'pl' && met !== 'rad' && met !== 'fs' && met !== 'fw' && r[met] === null) continue; if ((met === 'gap' || met === 'iconSize' || met === 'stroke') && !r.icon) continue; const v = String(r[met]); if (!pts.has(v)) pts.set(v, new Set()); pts.get(v).add(r.menu); }
  const order = [...pts.entries()].sort((a, b) => b[1].size - a[1].size); SUMMARY[`menu-row (all menus)`] ??= { places: new Set(menuRows.map((r) => r.menu)).size, metrics: {} };
  if (!order.length) continue;
  SUMMARY['menu-row (all menus)'].metrics[met] = { common: order[0][0], n: order[0][1].size, others: order.slice(1).map(([v, p]) => ({ v, n: p.size, places: [...p].slice(0, 8) })) };
  for (const [v, menus] of order.slice(1)) { SIZE = '*'; SCREEN = 'menus'; add(met === 'fs' ? 'type-scale' : met === 'iconSize' || met === 'stroke' ? 'icon' : met === 'rad' ? 'radius' : 'gap', 'menu rows across menus', `${met} ${v} in ${menus.size} menu(s) where most menus use ${order[0][0]} (${order[0][1].size}): ${[...menus].slice(0, 4).join(' | ')}`); }
}
// pane headers side by side
for (const { screen: sc, size, heads } of HEADS) {
  SIZE = size; SCREEN = sc;
  const tops = heads.filter((h) => h.top < 60);
  for (let i = 0; i < tops.length; i += 1) for (let j = i + 1; j < tops.length; j += 1) {
    const a = tops[i]; const b = tops[j]; if (a.right > b.left && b.right > a.left) continue; // not side by side
    const bx = [Math.min(a.left, b.left), 0, Math.max(a.right, b.right), Math.max(a.bottom, b.bottom)];
    if (a.centre !== null && b.centre !== null && Math.abs(a.centre - b.centre) > 1.5) add('pane-head', `${a.where} | ${b.where}`, `side-by-side headers: content centred at y ${a.centre} and ${b.centre}`, {}, bx);
    else if (Math.abs(a.bottom - b.bottom) > 1) add('pane-head', `${a.where} | ${b.where}`, `side-by-side headers end at ${a.bottom} and ${b.bottom} px (heights ${a.h} and ${b.h})`, {}, bx);
  }
}
// text: type scale and contrast
for (const t of TEXTS) {
  SIZE = t.size; SCREEN = t.screen;
  // a mono figure is set at 0.92em of its role (styles.css "Figures in mono"): an optical match for the sans beside it, on scale
  const monoOk = t.mono && [...TYPE_SIZES].some((z) => Math.abs(z * 0.92 - t.fs) < 0.05);
  if (!TYPE_SIZES.has(t.fs) && !monoOk) add('type-scale', t.where, `text ${t.fs} px off the type scale ("${t.text}")`, { fs: t.fs }, t.box);
  if (!TYPE_WEIGHTS.has(t.fw) && t.fw !== 700) add('type-scale', t.where, `weight ${t.fw} off the type roles ("${t.text}")`, { fw: t.fw }, t.box);
  if (!t.disabled && t.cr < (t.large ? 3 : 4.5)) add('contrast', t.where, `${t.cr}:1 ${t.fg} on ${t.bg} ("${t.text}", ${t.fs} px)`, { cr: t.cr }, t.box);
  if (/\.\.\./.test(t.text)) add('case', t.where, `"${t.text}" uses ... (three dots) for …`, {}, t.box);
}

const allowed = (f) => ALLOW.find(([kind, where, what]) => f.kind === kind && f.where.includes(where) && f.what.includes(what));
const bad = FINDINGS.filter((f) => FAIL_KINDS.has(f.kind) && !allowed(f));
check('the probe visited the screens', RECORDS.length >= 200 && TEXTS.length >= 200, { records: RECORDS.length, texts: TEXTS.length });
check('the probe opened menus and lists', LAYERS.filter((l) => l.layer.role === 'menu').length >= 8, LAYERS.length);
check('the harness itself ran clean', !FINDINGS.some((f) => f.kind === 'harness'), FINDINGS.filter((f) => f.kind === 'harness').slice(0, 6).map((f) => f.what));
for (const kind of [...FAIL_KINDS]) {
  const n = bad.filter((f) => f.kind === kind);
  check(`no "${kind}" finding`, n.length === 0, n.slice(0, 8).map((f) => `${f.sizes.join('/')} ${f.screens[0]}: ${f.where} :: ${f.what.slice(0, 140)}`));
}
const counts = {}; for (const f of FINDINGS) counts[f.kind] = (counts[f.kind] ?? 0) + 1;
writeFileSync(join(OUT, `consistency-${PHASE}.json`), JSON.stringify({ counts, findings: FINDINGS, summary: SUMMARY, layers: LAYERS, heads: HEADS, allowed: FINDINGS.filter(allowed).map((f) => ({ key: f.key, why: allowed(f)[3] })), checks: list, records: RECORDS.length, texts: TEXTS.length }, null, 1));
const failed = list.filter((r) => !r.ok);
log(`${FINDINGS.length} findings (${bad.length} failing) ${JSON.stringify(counts)}. ${list.length - failed.length}/${list.length} checks passed. Results in ${OUT}`);
process.exit(failed.length === 0 && list.length > 0 ? 0 : 1);

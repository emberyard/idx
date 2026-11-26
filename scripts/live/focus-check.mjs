#!/usr/bin/env node
// IDX-1353: keyboard and focus. Run after `pnpm build`:
//   pnpm live:focus [outDir]      SIZES=2560x1440,1440x900 (default both)   SHOTS=1 saves a frame per finding kind   ONLY=layers,tab,land,keys
//
// Hidden scratch IDX Dev (scratch data dir and HOME, CDP only; never the installed apps or the owner's profile), invented demo data only:
// two projects, chats with messages, two chats waiting on a permission (the real Claude driver on scripts/live/fake-claude-perm.mjs). Dark.
// Everything is driven with real key and mouse events through CDP and read from the DOM (document.activeElement, roles, names, computed outline):
//   return     after a menu, listbox, popover or dialog closes (Esc, a click away, or choosing), focus is on the control that opened it
//              (a composer chip hands it to the message box, ticket 793), never on the page body
//   esc        Esc closes the top layer only, one per press; Esc after a layer closed never clears typed text in the message box
//   land       opening a chat, a new chat, switching chats by key, answering an approval, closing the side panel, Settings or the palette:
//              focus is in the message box without a click
//   order      Tab order follows the visual order inside one region (a stop that jumps back up the same column)
//   hidden     a Tab stop that is invisible, off screen, or under an overlay
//   trap       Tab cannot leave a non-modal region; a modal dialog lets Tab out
//   ring       a Tab stop with no visible focus ring, or a ring under 3:1 against what is behind it
//   clickring  a ring drawn on a mouse click where the design hides it (buttons)
//   name       an interactive element with no accessible name
//   role       a menu item outside a menu, a tab outside a tablist, an option outside a listbox, a switch or toggle without its state
//   listnav    arrows, Home, End and type-to-find in a menu or listbox do not move as expected, or land on a disabled row
//   kbdopen    a popup trigger that opens with a click but not with Enter
//   hint       a button whose action has a shortcut does not show the key (tooltip, menu row, aria-keyshortcuts)
//   typing     a bare-key shortcut fires while typing in a text field
//   clash      two actions share one key in the same place (the shortcut table, or keys shown on screen)
// Exit 0 only when no failing finding is left (ALLOW lists the measured exceptions with their reason).
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ROOT, hostRpc, launch, log, rendererFor, results, sleep, stallWatch, step, until, openAllProjects, openProject, livePorts } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-focus-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-focus-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const SIZES = (process.env.SIZES ?? '2560x1440,1440x900').split(',').map((s) => s.split('x').map(Number));
const SHOTS = process.env.SHOTS === '1';
const PHASE = process.env.PHASE ?? 'run';
const SCREENS_RE = process.env.SCREENS ? new RegExp(process.env.SCREENS) : null;
const ONLY = process.env.ONLY ? new Set(process.env.ONLY.split(',')) : null;
const KINDS = ['return', 'esc', 'land', 'order', 'hidden', 'trap', 'ring', 'clickring', 'name', 'role', 'listnav', 'kbdopen', 'hint', 'typing', 'clash'];
const FAILING = new Set((process.env.FAIL_KINDS ?? KINDS.join(',')).split(','));
/** Measured exceptions: [kind, a part of `where`, a part of `what`, reason]. It may only shrink. */
const ALLOW = [
  ['ring', 'Composer', 'on "Message" (textarea)', 'the message box has focus most of the time; by design (ticket 1259) it shows its caret and keeps its hairline edge instead of a ring around the whole box'],
];
const { list, check } = results();
let run; let M;
const stop = stallWatch(300000, async () => { await run?.close(); });

/* ---------- page-side probe ---------- */
const PROBE = String.raw`(() => {
  if (window.__fx) return true;
  const cs = (e) => getComputedStyle(e);
  const R = (e) => e.getBoundingClientRect();
  const hiddenEl = (e) => { for (let p = e; p && p.nodeType === 1; p = p.parentElement) { const s = cs(p); if (+s.opacity < 0.05 || s.visibility === 'hidden' || s.display === 'none') return true; } return false; };
  const onScreen = (r) => r.width >= 1 && r.height >= 1 && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight;
  const INTERACTIVE = 'button, a[href], input:not([type=hidden]), select, textarea, [role=button], [role=link], [role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], [role=option], [role=tab], [role=switch], [role=checkbox], [role=radio], [role=combobox], [role=slider], [role=treeitem], [contenteditable=true], [tabindex]:not([tabindex="-1"])';
  const textOf = (e) => { let t = ''; const w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, { acceptNode: (n) => n.nodeType === 1 ? (n.getAttribute('aria-hidden') === 'true' || n.tagName === 'STYLE' ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP) : NodeFilter.FILTER_ACCEPT }); for (let n = w.nextNode(); n; n = w.nextNode()) t += n.textContent; return t.replace(/\s+/g, ' ').trim(); };
  const byIds = (ids) => ids.split(/\s+/).map((id) => document.getElementById(id)).filter(Boolean).map((x) => x.getAttribute('aria-label') || textOf(x)).join(' ').trim();
  const nameOf = (e) => {
    if (e.getAttribute('aria-labelledby')) { const n = byIds(e.getAttribute('aria-labelledby')); if (n) return n; }
    if (e.getAttribute('aria-label')?.trim()) return e.getAttribute('aria-label').trim();
    if (e.matches('input, textarea, select')) { if (e.id) { const l = document.querySelector('label[for="' + CSS.escape(e.id) + '"]'); if (l && textOf(l)) return textOf(l); } const l = e.closest('label'); if (l && textOf(l)) return textOf(l); if (e.placeholder) return e.placeholder; if (e.type === 'submit' || e.type === 'button') return e.value; }
    if (!e.matches('input, textarea, select, [role=textbox], [role=combobox], [role=listbox], [role=grid], [role=tree], [role=log], [role=region], [role=dialog], [role=menu], [role=tablist], main, nav, aside, section')) { const t = textOf(e); if (t) return t; }
    const img = e.querySelector('img[alt]'); if (img?.alt) return img.alt;
    if (e.getAttribute('title')?.trim()) return e.getAttribute('title').trim();
    return '';
  };
  const where = (e) => { const parts = []; for (let p = e, i = 0; p && p !== document.body && i < 4; p = p.parentElement) { const id = p.getAttribute('data-testid') || (p.getAttribute('data-kit') && p !== e ? 'kit:' + p.getAttribute('data-kit') : null) || (p !== e && p.getAttribute('aria-label')) || (p !== e && ['nav', 'main', 'aside', 'header'].includes(p.tagName.toLowerCase()) ? p.tagName.toLowerCase() : null) || (p.getAttribute('role') && !['presentation', 'none', 'group'].includes(p.getAttribute('role')) && p !== e ? p.getAttribute('role') : null); if (id) { parts.unshift(String(id).slice(0, 30)); i += 1; } } return parts.join(' > ') || 'page'; };
  const desc = (e) => { if (!e || e === document.body || e === document.documentElement) return { body: true, tag: e ? e.tagName.toLowerCase() : 'none' }; const r = R(e); return { tag: e.tagName.toLowerCase(), role: e.getAttribute('role'), name: nameOf(e).slice(0, 60), testid: e.getAttribute('data-testid'), where: where(e), box: [r.left, r.top, r.right, r.bottom].map(Math.round), composer: e.matches('textarea[aria-label="Message"]') }; };
  // any CSS colour (the tokens are oklch) to [r, g, b, a] through a 1x1 canvas
  const cvs = document.createElement('canvas'); cvs.width = cvs.height = 1; const g2 = cvs.getContext('2d', { willReadFrequently: true });
  const rgbaCache = new Map();
  const rgba = (c) => { c = String(c ?? ''); if (!c || c === 'transparent') return [0, 0, 0, 0]; if (rgbaCache.has(c)) return rgbaCache.get(c); g2.clearRect(0, 0, 1, 1); g2.fillStyle = '#000'; g2.fillStyle = c; g2.fillRect(0, 0, 1, 1); const d = g2.getImageData(0, 0, 1, 1).data; const v = [d[0], d[1], d[2], d[3] / 255]; rgbaCache.set(c, v); return v; };
  const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const ratio = (a, b) => { const x = lum(a); const y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const bgBehind = (e) => { let acc = null; for (let p = e; p && p.nodeType === 1; p = p.parentElement) { const c = rgba(cs(p).backgroundColor); if (c && c[3] > 0.95) return c; if (c && c[3] > 0.05 && !acc) acc = c; } return rgba(cs(document.body).backgroundColor) ?? [0, 0, 0, 1]; };
  /** What draws the focus indicator: the element or one of three ancestors (a row that rings :has(:focus-visible)). */
  // a native checkbox or switch drawn by a sibling (opacity 0 input, the visible thumb next to it): the sibling and the wrapper carry the ring
  const proxyOf = (e) => (e.matches('input') && hiddenEl(e) ? (e.closest('label, [data-kit=switch], [data-kit=check], [data-kit=radio]') ?? e.parentElement ?? e) : e);
  const chainOf = (e) => { const out = [e]; if (e.matches('input') && hiddenEl(e)) { if (e.nextElementSibling) out.push(e.nextElementSibling); if (e.previousElementSibling) out.push(e.previousElementSibling); } for (let p = e.parentElement, i = 0; p && i < (e.matches('textarea, input') ? 6 : 3) && p !== document.body; p = p.parentElement, i += 1) out.push(p); return out; };
  const styleSet = (e) => chainOf(e).map((p) => { const s = cs(p); return { ow: parseFloat(s.outlineWidth) || 0, os: s.outlineStyle, oc: s.outlineColor, bs: s.boxShadow, bc: s.borderColor, bg: s.backgroundColor }; });
  const shadowColor = (bs) => { if (!bs || bs === 'none') return null; const m = bs.match(/(?:rgba?|oklch|oklab|color|lab|lch|hsla?)\([^)]*\)/g); return m ? m.map(rgba).filter((c) => c && c[3] > 0.3) : null; };
  const ringFrom = (focused, rest, e) => {
    // A ring is a visible outline, a box-shadow, a border colour or a fill that appears only while focused, on the element or a near ancestor.
    for (let i = 0; i < focused.length; i += 1) {
      const f = focused[i]; const r = rest?.[i];
      const node = chainOf(e)[i] ?? e;
      const behind = bgBehind(node.parentElement ?? node);
      if (f.os !== 'none' && f.ow >= 1) { const c = rgba(f.oc); if (c && c[3] > 0.3 && (!r || r.os === 'none' || r.ow < 1 || r.oc !== f.oc)) return { by: i === 0 ? 'outline' : 'outline:ancestor' + i, contrast: +ratio(c, behind).toFixed(2), width: f.ow }; }
      if (f.bs !== 'none' && (!r || r.bs !== f.bs)) { const cols = shadowColor(f.bs); if (cols?.length) return { by: i === 0 ? 'shadow' : 'shadow:ancestor' + i, contrast: +Math.max(...cols.map((c) => ratio(c, behind))).toFixed(2) }; }
      if (r && f.bc !== r.bc) { const c = rgba(f.bc); if (c && c[3] > 0.3) return { by: i === 0 ? 'border' : 'border:ancestor' + i, contrast: +ratio(c, behind).toFixed(2) }; }
      if (r && f.bg !== r.bg && i === 0) { const c = rgba(f.bg); if (c && c[3] > 0.05) return { by: 'fill', contrast: +ratio(c, behind).toFixed(2), fill: true }; }
    }
    return null;
  };
  const covered = (e) => { const r = R(e); const x = Math.min(innerWidth - 1, Math.max(0, (r.left + r.right) / 2)); const y = Math.min(innerHeight - 1, Math.max(0, (r.top + r.bottom) / 2)); const at = document.elementFromPoint(x, y); if (!at) return null; if (e.contains(at) || at.contains(e)) return null; const lab = e.id && at.closest('label[for="' + CSS.escape(e.id) + '"]'); if (lab) return null; if (at.closest('[role=tooltip], [data-kit=tooltip]')) return null; return desc(at); };
  const clippedBy = (e) => { const r = R(e); for (let a = e.parentElement; a && a !== document.documentElement; a = a.parentElement) { const s = cs(a); if (/(hidden|clip|auto|scroll)/.test(s.overflowX + s.overflowY)) { const q = R(a); if (r.right <= q.left + 1 || r.left >= q.right - 1 || r.bottom <= q.top + 1 || r.top >= q.bottom - 1) return a.tagName.toLowerCase() + (a.getAttribute('data-testid') ? '[' + a.getAttribute('data-testid') + ']' : ''); } } return null; };
  const region = (e) => e.closest('[role=dialog], [role=menu], [role=listbox], [data-kit=popover], nav, aside, main, header, footer, [role=region], [role=toolbar], [role=tablist], form') ?? document.body;
  const layerSel = '[role=menu], [role=listbox], [role=dialog], [data-kit=popover], [role=alertdialog]';
  const layers = () => [...document.querySelectorAll(layerSel)].filter((l) => !l.hasAttribute('data-closing') && !hiddenEl(l) && onScreen(R(l)) && !l.closest('[data-closing]') && l.getAttribute('aria-hidden') !== 'true' && !(l.matches('[role=listbox]') && !l.closest('[data-kit=popover], [role=dialog]') && !l.matches('[data-kit=dropdown-menu]') && l.closest('main, nav, aside') && !l.closest('body > *:not(#root)')));
  // floating layers live in portals (direct children of body other than the app root); a listbox inside a page is a list, not a layer
  const floatingLayers = () => layers().filter((l) => { let top = l; while (top.parentElement && top.parentElement !== document.body) top = top.parentElement; return top.id !== 'root' || l.matches('[role=dialog]'); });
  const T = new Map(); let n = 0; const SC = new WeakMap(); let scn = 0;
  const keep = (e) => { const id = ++n; T.set(id, e); return id; };
  window.__fx = {
    desc, nameOf, keep, get: (id) => T.get(id),
    active() { return desc(document.activeElement); },
    activeIs(id) { return document.activeElement === T.get(id); },
    activeInside(id) { const l = T.get(id); return !!l && l.contains(document.activeElement); },
    layers() { return floatingLayers().map((l) => ({ id: keep(l), role: l.getAttribute('role'), kit: l.getAttribute('data-kit'), label: l.getAttribute('aria-label') || nameOf(l).slice(0, 40), modal: l.getAttribute('aria-modal') === 'true' })); },
    layerCount() { return floatingLayers().length; },
    /** Popup triggers on screen now: aria-haspopup controls and kit Select buttons. */
    triggers() {
      return [...document.querySelectorAll('[aria-haspopup]:not([aria-haspopup=false])')].filter((b) => !b.disabled && b.getAttribute('aria-disabled') !== 'true' && !hiddenEl(b) && onScreen(R(b)) && !covered(b) && !b.closest('[role=menu], [data-closing]') && !b.matches('input, textarea, [contenteditable]'))
        .map((b) => ({ id: keep(b), ...desc(b), popup: b.getAttribute('aria-haspopup'), composerChip: !!b.closest('[data-pickers]') }));
    },
    focusKbd(id) { document.documentElement.setAttribute('data-focus-kbd', ''); const e = T.get(id); e.scrollIntoView?.({ block: 'nearest' }); e.focus({ focusVisible: true }); return document.activeElement === e; },
    blur() { document.activeElement?.blur?.(); return true; },
    center(id) { const r = R(T.get(id)); return { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 }; },
    /** A point a person would click to dismiss: inert (not a control, not text in a field), outside every layer and the trigger. */
    awayPoint(triggerId) {
      const t = T.get(triggerId); const ls = floatingLayers(); const tr = t ? R(t) : null;
      const cands = [];
      const main = document.querySelector('main') ?? document.body; const m = R(main);
      for (let fy = 0.15; fy < 0.95; fy += 0.1) for (let fx = 0.1; fx < 0.95; fx += 0.1) cands.push([m.left + m.width * fx, m.top + m.height * fy]);
      for (const [x, y] of cands) {
        const at = document.elementFromPoint(x, y); if (!at) continue;
        if (ls.some((l) => l.contains(at))) continue;
        if (tr && x >= tr.left - 8 && x <= tr.right + 8 && y >= tr.top - 8 && y <= tr.bottom + 8) continue;
        if (at.closest(INTERACTIVE + ', label, [data-chat-row], [data-reveal-group], [data-kit=row], [role=separator], [data-resize-handle], [draggable=true], iframe, webview, .xterm, a')) continue;
        if (at.closest('[data-dialog-scrim], .dialog-backdrop')) continue;
        return { x, y, at: desc(at), focusable: at.closest('[tabindex]') ? desc(at.closest('[tabindex]')) : null };
      }
      return null;
    },
    /** The menu or listbox keyboard model: which row is active (aria-activedescendant, roving focus or aria-selected). */
    activeRow(layerId) {
      const l = T.get(layerId); if (!l) return null;
      const owner = document.activeElement;
      const ad = owner?.getAttribute?.('aria-activedescendant') || l.getAttribute('aria-activedescendant');
      let row = ad ? document.getElementById(ad) : null;
      if (!row && owner && l.contains(owner) && owner.matches('[role^=menuitem], [role=option]')) row = owner;
      if (!row) row = l.querySelector('[role^=menuitem][data-active], [role=option][aria-selected=true], [role=option][data-active]');
      return row ? { label: nameOf(row).slice(0, 50), disabled: row.getAttribute('aria-disabled') === 'true' || row.hasAttribute('disabled'), checked: row.getAttribute('aria-checked') === 'true' || (row.getAttribute('role') === 'option' && row.getAttribute('aria-selected') === 'true' && row.hasAttribute('data-picked')) } : null;
    },
    rows(layerId) { const l = T.get(layerId); return l ? [...l.querySelectorAll('[role^=menuitem], [role=option]')].filter((r) => !hiddenEl(r)).map((r) => ({ label: nameOf(r).slice(0, 50), disabled: r.getAttribute('aria-disabled') === 'true' || r.hasAttribute('disabled'), checked: r.getAttribute('aria-checked') === 'true' })) : []; },
    /** Tab walk state at the focused element. */
    stop() {
      const e = document.activeElement;
      if (!e || e === document.body || e === document.documentElement) return { body: true };
      if (e.tagName === 'IFRAME' || e.tagName === 'WEBVIEW') return { frame: true, ...desc(e) };
      const id = keep(e); const v = proxyOf(e); const r = R(v);
      const hid = hiddenEl(v) ? 'invisible' : !(r.width > 0 && r.height > 0 && r.width + r.height >= 2 && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight) ? 'off screen' : clippedBy(v) ? 'clipped by ' + clippedBy(v) : null;
      const cov = hid ? null : covered(v);
      const modalLayer = [...document.querySelectorAll('[role=dialog][aria-modal=true]')].filter((d) => !hiddenEl(d) && !d.closest('[inert]')).at(-1) ?? null;
      const reg = region(e);
      // where it sits in its scrolled content (a Tab that scrolls the page must not read as a jump back up)
      // order is only compared inside one scroller, in that scroller's content coordinates
      let sc = e.parentElement; while (sc && sc !== document.documentElement && !(/(auto|scroll)/.test(cs(sc).overflowY + cs(sc).overflowX) && (sc.scrollHeight > sc.clientHeight + 1 || sc.scrollWidth > sc.clientWidth + 1))) sc = sc.parentElement;
      if (!sc || sc === document.documentElement) sc = null;
      if (sc && !SC.has(sc)) SC.set(sc, ++scn);
      const sy = sc ? sc.scrollTop : 0; const sx = sc ? sc.scrollLeft : 0;
      const flow = [r.left + sx, r.top + sy, r.right + sx, r.bottom + sy].map(Math.round); const scroller = sc ? SC.get(sc) : 0;
      return { id, ...desc(e), flow, scroller, hidden: hid, covered: cov, styles: styleSet(e), region: reg === document.body ? 'body' : where(reg) + '|' + (reg.getAttribute('aria-label') ?? reg.tagName), regionId: keep(reg), inModal: modalLayer ? modalLayer.contains(e) : null, modalOpen: !!modalLayer, inLayer: !!e.closest(layerSel), textField: e.matches('input:not([type=checkbox]):not([type=radio]):not([type=range]), textarea, [contenteditable=true], [role=textbox], [role=combobox]'), keyshortcuts: e.getAttribute('aria-keyshortcuts') };
    },
    restStyles(id) { const e = T.get(id); return e && e.isConnected ? styleSet(e) : null; },
    stylesNow(id) { const e = T.get(id); return e && e.isConnected ? styleSet(e) : null; },
    ring(id, focused, rest) { const e = T.get(id); return e ? ringFrom(focused, rest, e) : null; },
    /** Names and roles of every interactive element on screen. */
    audit() {
      const out = []; const seen = new Set();
      for (const e of document.querySelectorAll(INTERACTIVE)) {
        if (hiddenEl(e) || !onScreen(R(e)) || e.closest('[aria-hidden=true], [inert], .xterm, [data-terminal], .cm-editor, iframe, webview, [data-closing]')) continue;
        if (e.matches('[tabindex]') && !e.matches('button, a, input, select, textarea, [role]') && !e.matches('[contenteditable=true]')) {
          // a focusable box (a scroller, a card): it needs a name only when it is not just a scroll container
          if (e.scrollHeight > e.clientHeight + 4 || e.scrollWidth > e.clientWidth + 4) continue;
        }
        const d = desc(e); const role = e.getAttribute('role') ?? e.tagName.toLowerCase();
        if (!nameOf(e)) { const k = 'name|' + d.where + '|' + role; if (!seen.has(k)) { seen.add(k); out.push({ kind: 'name', ...d, what: 'no accessible name (' + role + ')' }); } }
        const parentOf = { menuitem: '[role=menu], [role=menubar], [role=group]', menuitemcheckbox: '[role=menu], [role=menubar], [role=group]', menuitemradio: '[role=menu], [role=menubar], [role=group]', tab: '[role=tablist]', option: '[role=listbox], [role=group]' }[role];
        if (parentOf && !e.parentElement?.closest(parentOf)) { const k = 'role|' + d.where + '|' + role; if (!seen.has(k)) { seen.add(k); out.push({ kind: 'role', ...d, what: role + ' outside its container' }); } }
        if (role === 'option' && !e.closest('[role=listbox]')) { const k = 'role|' + d.where + '|optlist'; if (!seen.has(k)) { seen.add(k); out.push({ kind: 'role', ...d, what: 'option outside a listbox' }); } }
        if ((role === 'switch' || role === 'checkbox') && !e.matches('input') && !['true', 'false', 'mixed'].includes(e.getAttribute('aria-checked'))) out.push({ kind: 'role', ...d, what: role + ' without aria-checked' });
        if (role === 'tab' && !['true', 'false'].includes(e.getAttribute('aria-selected'))) out.push({ kind: 'role', ...d, what: 'tab without aria-selected' });
        // a button drawn as a toggle (data-state on/off, data-on, a pressed look by class) must say so
        if (e.matches('button') && !e.hasAttribute('aria-pressed') && !e.hasAttribute('aria-checked') && !e.hasAttribute('aria-expanded') && !e.hasAttribute('aria-selected') && (/^(on|off)$/.test(e.getAttribute('data-state') ?? '') || e.hasAttribute('data-on') || e.hasAttribute('data-toggle'))) out.push({ kind: 'role', ...d, what: 'toggle without aria-pressed' });
        if (e.matches('[role=tablist]') && !e.querySelector('[role=tab]')) out.push({ kind: 'role', ...d, what: 'tablist with no tab' });
      }
      for (const m of document.querySelectorAll('[role=menu]')) if (!hiddenEl(m) && onScreen(R(m)) && !m.querySelector('[role^=menuitem]') && !m.hasAttribute('data-closing')) out.push({ kind: 'role', ...desc(m), what: 'menu with no menu item' });
      return out;
    },
    /** Keys shown on screen with what they do: kit Kbd in menu rows and tooltips, aria-keyshortcuts. */
    shownKeys() {
      const out = [];
      for (const k of document.querySelectorAll('[data-kit=kbd], kbd')) {
        if (hiddenEl(k) || !onScreen(R(k))) continue;
        const row = k.closest('[role^=menuitem], [role=option], [role=tooltip], button, [data-shortcut-row], li, tr'); if (!row) continue;
        const keys = (k.getAttribute('aria-label') || k.textContent || '').replace(/\s+/g, '').trim(); if (!keys) continue;
        const label = (row.matches('[role=tooltip]') ? textOf(row).replace(k.textContent, '') : nameOf(row)).replace(keys, '').trim().slice(0, 60);
        out.push({ keys, label, surface: where(row.closest('[role=menu], [role=listbox], [role=dialog], [role=tooltip], nav, main, aside') ?? row) });
      }
      for (const e of document.querySelectorAll('[aria-keyshortcuts]')) if (!hiddenEl(e) && onScreen(R(e))) out.push({ keys: e.getAttribute('aria-keyshortcuts'), label: nameOf(e).slice(0, 60), surface: where(e) });
      return out;
    },
    /** Buttons on screen whose name is an action in the shortcut table (the caller passes the labels). */
    actionButtons(labels) {
      const want = new Map(labels.map((l) => [l.label.toLowerCase(), l]));
      const out = [];
      for (const b of document.querySelectorAll('button, [role=button]')) {
        if (hiddenEl(b) || !onScreen(R(b)) || b.hasAttribute('aria-expanded') || b.closest('[role=menu], [role=dialog] [role=listbox], [aria-hidden=true]')) continue;
        const nm = nameOf(b).toLowerCase().replace(/…$/, '').trim(); const hit = want.get(nm); if (!hit) continue;
        out.push({ id: keep(b), ...desc(b), sid: hit.id, keys: hit.keys });
      }
      return out;
    },
    tooltipText() { const t = [...document.querySelectorAll('[role=tooltip]')].filter((x) => !x.hasAttribute('data-closing')).at(-1); return t ? { text: textOf(t), kbd: !!t.querySelector('[data-kit=kbd], kbd') } : null; },
    composer() { const t = [...document.querySelectorAll('textarea[aria-label="Message"]')].find((x) => R(x).width > 0); return t ? { id: keep(t), value: t.value } : null; },
    matchesFocusVisible(id) { const e = T.get(id); return !!e && e.matches(':focus-visible'); },
  };
  return true;
})()`;

/* ---------- harness helpers ---------- */
const FINDINGS = [];
let SIZE = '';
let SCREEN = '';
const add = (kind, where, what, nums = {}) => {
  const key = `${kind}|${where}|${what}`.slice(0, 220);
  const dupe = FINDINGS.find((f) => f.key === key);
  if (dupe) { if (!dupe.sizes.includes(SIZE)) dupe.sizes.push(SIZE); if (!dupe.screens.includes(SCREEN)) dupe.screens.push(SCREEN); return; }
  FINDINGS.push({ key, kind, where, what, nums, sizes: [SIZE], screens: [SCREEN] });
  log(`FIND ${kind} ${SIZE} ${SCREEN}: ${where} :: ${what} ${JSON.stringify(nums).slice(0, 200)}`);
};
const fx = (expr) => M.eval(`(() => { ${PROBE}; return ${expr}; })()`);
const MOD = { alt: 1, ctrl: 2, meta: 4, shift: 8 };
const VK = { Escape: 27, Enter: 13, Tab: 9, ArrowDown: 40, ArrowUp: 38, ArrowLeft: 37, ArrowRight: 39, Home: 36, End: 35, ' ': 32, Backspace: 8 };
/** A real key press. `mods` is a list of alt/ctrl/meta/shift. Printable keys also send their text. */
const key = async (k, mods = [], { code, text } = {}) => {
  const m = mods.reduce((a, x) => a | MOD[x], 0);
  const vk = VK[k] ?? (/^[a-z0-9]$/i.test(k) ? k.toUpperCase().charCodeAt(0) : { ',': 188, '.': 190, '/': 191, '?': 191, '[': 219, ']': 221 }[k] ?? 0); // '.' is not 46 (that is Delete)
  const c = code ?? (k.length === 1 && /[a-z]/i.test(k) ? `Key${k.toUpperCase()}` : k.length === 1 && /\d/.test(k) ? `Digit${k}` : k === ' ' ? 'Space' : k);
  const printable = (k.length === 1 || k === 'Enter') && !(m & (MOD.meta | MOD.ctrl | MOD.alt));
  if (k === 'Enter') text = text ?? '\r';
  await M.send('Input.dispatchKeyEvent', { type: printable ? 'keyDown' : 'rawKeyDown', key: k, code: c, windowsVirtualKeyCode: vk, modifiers: m, ...(printable ? { text: text ?? k, unmodifiedText: text ?? k } : {}) });
  await M.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: c, windowsVirtualKeyCode: vk, modifiers: m });
  await sleep(90);
};
const move = (x, y) => M.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, buttons: 0 });
const press = async (x, y) => {
  await move(x, y);
  await M.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
  await M.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
};
const settle = async (ms = 260) => { await sleep(ms); await until('animations', () => M.eval(`document.getAnimations().filter((a) => a.playState === 'running' && Number.isFinite(a.effect?.getComputedTiming?.().endTime)).length === 0`), 2000, 80).catch(() => null); };
const A = '__idxTest.actions';
const go = async (expr, ready, ms = 8000) => { await M.eval(`(() => { ${expr}; return true; })()`); if (ready) await until(`screen ${expr}`, () => M.eval(ready), ms).catch(() => log('note: not ready', expr)); await settle(500); };
const escAll = async () => { for (let i = 0; i < 4 && (await fx('__fx.layerCount()')) > 0; i += 1) { await key('Escape'); await settle(200); } };
const activeOk = (a, want) => !a.body;
const shot = async (name) => { if (!SHOTS) return; mkdirSync(join(OUT, 'shots'), { recursive: true }); await M.shot(join(OUT, 'shots', `${PHASE}-${SIZE}-${name.replace(/[^a-z0-9]+/gi, '-').slice(0, 80)}.png`)); };
const SHOT_DONE = new Set();
/** A picture with where focus is marked: a box round document.activeElement and a caption ("focus: page body" when nothing has it). */
const focusShot = async (name, { anySize = false } = {}) => {
  if (!SHOTS || (!anySize && !SIZE.startsWith('2560')) || SHOT_DONE.has(name)) return; SHOT_DONE.add(name);
  await M.eval(`(() => { const a = document.activeElement; const lost = !a || a === document.body || a === document.documentElement; const m = document.createElement('div'); m.id = '__fxmark'; m.setAttribute('aria-hidden', 'true'); m.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;'; const cap = document.createElement('div'); cap.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;font:600 18px system-ui;padding:4px 10px;border-radius:6px;background:#ff2bd6;color:#000;'; if (lost) { cap.textContent = 'focus: page body (the next key goes nowhere)'; cap.style.left = '50%'; cap.style.top = '12px'; } else { const r = a.getBoundingClientRect(); m.style.cssText += 'left:' + (r.left - 5) + 'px;top:' + (r.top - 5) + 'px;width:' + (r.width + 10) + 'px;height:' + (r.height + 10) + 'px;border:3px dashed #ff2bd6;border-radius:8px;'; cap.textContent = 'focus here'; cap.style.left = Math.max(4, r.left) + 'px'; cap.style.top = (r.top > 44 ? r.top - 40 : r.bottom + 10) + 'px'; } cap.id = '__fxcap'; document.body.append(m, cap); return true; })()`);
  await shot(name);
  await M.eval(`document.getElementById('__fxmark')?.remove(); document.getElementById('__fxcap')?.remove(); 0`);
};
const SHOT_TRIGGERS = /^(More chat actions|Mode: |Add to this message|Project actions|More answer actions)/;
const shotOnce = async (kind, name) => { if (!SHOTS || SHOT_DONE.has(`${SIZE}|${kind}|${name}`)) return; SHOT_DONE.add(`${SIZE}|${kind}|${name}`); await shot(`${kind}-${name}`); };

/* ---------- A. layers: focus goes back to the opener ---------- */
const SEEN_TRIGGERS = new Set();
async function layers(scope) {
  const trigs = await fx('__fx.triggers()');
  for (const t of trigs.slice(0, 40)) {
    const tkey = `${SIZE}|${t.where}|${t.name}|${t.popup}`;
    if (SEEN_TRIGGERS.has(tkey)) continue; SEEN_TRIGGERS.add(tkey);
    if (/^(Close|Quit|Delete|Archive|Remove)\b/i.test(t.name)) continue;
    const label = `${t.name || '(no name)'} [${t.where}]`;
    try {
      // keyboard open
      const before = await fx('__fx.layerCount()');
      if (!(await fx(`__fx.focusKbd(${t.id})`))) continue;
      await key('Enter'); await settle(320);
      let ls = await fx('__fx.layers()');
      if (ls.length <= before) {
        // maybe it opens on a click only
        const c = await fx(`__fx.center(${t.id})`); await press(c.x, c.y); await settle(320);
        ls = await fx('__fx.layers()');
        if (ls.length > before) { add('kbdopen', t.where, `${t.name}: opens on a click, not on Enter`); await escAll(); }
        continue;
      }
      const layer = ls.at(-1);
      const inside = await fx(`__fx.activeInside(${layer.id}) || __fx.activeIs(${t.id})`);
      const act0 = await fx('__fx.active()');
      if (process.env.DEBUG) log('DEBUG open', t.name, JSON.stringify(act0), JSON.stringify(layer), await M.eval(`document.activeElement?.getAttribute('aria-activedescendant')`));
      if (!inside && act0.body) add('return', t.where, `${t.name}: focus on the page body while its ${layer.role} is open`);
      if (scope.listnav && (layer.role === 'menu' || layer.role === 'listbox')) await listnav(t, layer);
      // shown keys inside the layer (menu rows) for the clash check
      for (const k of await fx('__fx.shownKeys()')) SHOWN.push({ ...k, size: SIZE, screen: SCREEN });
      // Esc closes this layer only
      await key('Escape'); await settle(260);
      const after = await fx('__fx.layerCount()');
      if (after !== before) add('esc', t.where, `${t.name}: Esc left ${after} layers open (was ${before} before it opened)`);
      const a1 = await fx('__fx.active()');
      const back1 = await fx(`__fx.activeIs(${t.id})`) || (t.composerChip && a1.composer);
      if (!back1) { add('return', t.where, `${t.name}: after Esc focus is on ${a1.body ? 'the page body' : `${a1.tag} "${a1.name}" (${a1.where})`}`, { closedBy: 'esc', body: !!a1.body }); await shotOnce('return-esc', t.name); }
      if (after !== before) await escAll();
      // mouse open, click away
      const c = await fx(`__fx.center(${t.id})`);
      await press(c.x, c.y); await settle(320);
      const ls2 = await fx('__fx.layers()');
      if (ls2.length > before && ls2.at(-1).role !== 'dialog') {
        const away = await fx(`__fx.awayPoint(${t.id})`);
        if (away) {
          await press(away.x, away.y); await settle(320);
          const gone = (await fx('__fx.layerCount()')) === before;
          const a2 = await fx('__fx.active()');
          if (SHOT_TRIGGERS.test(t.name)) await focusShot(`menu-click-away-${t.name}`);
          const back2 = await fx(`__fx.activeIs(${t.id})`) || (t.composerChip && a2.composer) || (away.focusable && !a2.body);
          if (gone && !back2 && a2.body) { add('return', t.where, `${t.name}: after a click away focus is on the page body`, { closedBy: 'click away', body: true }); await shotOnce('return-away', t.name); }
          if (!gone) await escAll();
        } else await escAll();
      } else await escAll();
      // choose the current (checked) row: a no-op pick; focus must come back
      if (scope.choose) {
        await fx(`__fx.focusKbd(${t.id})`); await key('Enter'); await settle(320);
        const ls3 = await fx('__fx.layers()');
        const l3 = ls3.at(-1);
        if (ls3.length > before && l3 && (l3.role === 'menu' || l3.role === 'listbox')) {
          const r = await fx(`__fx.activeRow(${l3.id})`);
          if (r?.checked && !r.disabled) {
            await key('Enter'); await settle(320);
            const a3 = await fx('__fx.active()');
            const back3 = await fx(`__fx.activeIs(${t.id})`) || (t.composerChip && a3.composer);
            if ((await fx('__fx.layerCount()')) === before && !back3) add('return', t.where, `${t.name}: after choosing "${r.label}" focus is on ${a3.body ? 'the page body' : `${a3.tag} "${a3.name}"`}`, { closedBy: 'choose', body: !!a3.body });
          }
        }
        await escAll();
      }
    } catch (e) { add('harness', t.where, `${label}: ${String(e).slice(0, 160)}`); await escAll().catch(() => null); }
  }
}

/** Arrow keys, Home, End, type-to-find; a disabled row is never active. */
async function listnav(t, layer) {
  const rows = await fx(`__fx.rows(${layer.id})`);
  const live = rows.filter((r) => !r.disabled);
  if (live.length < 2) return;
  const a0 = await fx(`__fx.activeRow(${layer.id})`);
  await key('End'); await settle(80);
  const end = await fx(`__fx.activeRow(${layer.id})`);
  if (process.env.DEBUG) log('DEBUG end', JSON.stringify(end), JSON.stringify(await fx('__fx.active()')), await M.eval(`document.activeElement?.getAttribute('aria-activedescendant')`), JSON.stringify(rows.slice(0,4)));
  if (!end || end.label !== live.at(-1).label) add('listnav', t.where, `${t.name}: End goes to "${end?.label ?? 'nothing'}", not the last row "${live.at(-1).label}"`);
  await key('Home'); await settle(80);
  const home = await fx(`__fx.activeRow(${layer.id})`);
  if (!home || home.label !== live[0].label) add('listnav', t.where, `${t.name}: Home goes to "${home?.label ?? 'nothing'}", not the first row "${live[0].label}"`);
  await key('ArrowDown'); await settle(80);
  const down = await fx(`__fx.activeRow(${layer.id})`);
  if (SHOT_TRIGGERS.test(t.name)) await focusShot(`menu-arrowdown-${t.name}`);
  if (!down || down.label !== live[1].label) add('listnav', t.where, `${t.name}: ArrowDown from the first row goes to "${down?.label ?? 'nothing'}", not "${live[1].label}"`);
  await key('ArrowUp'); await settle(80);
  const up = await fx(`__fx.activeRow(${layer.id})`);
  if (!up || up.label !== live[0].label) add('listnav', t.where, `${t.name}: ArrowUp goes to "${up?.label ?? 'nothing'}", not "${live[0].label}"`);
  // a full lap of ArrowDown never stops on a disabled row
  if (rows.some((r) => r.disabled)) {
    for (let i = 0; i < rows.length + 1; i += 1) { await key('ArrowDown'); const r = await fx(`__fx.activeRow(${layer.id})`); if (r?.disabled) { add('listnav', t.where, `${t.name}: ArrowDown stops on the disabled row "${r.label}"`); break; } }
    await key('Home');
  }
  // type-to-find: the first letter of a later row whose letter is unique
  const letters = live.map((r) => r.label.trim().charAt(0).toLowerCase());
  const pick = live.findIndex((r, i) => i > 0 && /[a-z]/.test(letters[i]) && letters.filter((x) => x === letters[i]).length === 1);
  const searchable = await M.eval(`!!document.activeElement?.matches?.('input[type=search], input[data-model-search], [role=combobox], input')`);
  if (pick > 0 && !searchable) {
    // a menu's type-ahead starts empty when it opens and nothing was typed in it yet: no wait needed
    await key(letters[pick]); await settle(100);
    const tf = await fx(`__fx.activeRow(${layer.id})`);
    if (!tf || tf.label !== live[pick].label) add('listnav', t.where, `${t.name}: typing "${letters[pick]}" goes to "${tf?.label ?? 'nothing'}", not "${live[pick].label}"`);
  }
  void a0;
}

/* ---------- B. Tab walk ---------- */
async function tabWalk(maxSteps = 140) {
  // with a modal open the walk starts inside it (a person cannot put focus on the page behind it); else from nothing
  const inModal = await M.eval(`(() => { const d = [...document.querySelectorAll('[role=dialog][aria-modal=true]')].filter((x) => !x.closest('[inert]') && x.getBoundingClientRect().width > 0).at(-1); if (!d) return false; const f = d.querySelector('input, textarea, button, [tabindex]:not([tabindex="-1"])'); (f ?? d).focus(); return true; })()`);
  if (!inModal) await fx('__fx.blur()');
  await M.eval(`document.documentElement.setAttribute('data-focus-kbd', ''); 0`);
  const seen = []; let prev = null; let loops = 0; let escaped = false;
  for (let i = 0; i < maxSteps; i += 1) {
    await key('Tab'); await sleep(40);
    const s = await fx('__fx.stop()');
    if (s.body) { if (i > 2) break; continue; }
    if (s.frame) continue;
    const sig = `${s.tag}|${s.where}|${s.name}|${s.box.join(',')}`;
    const at = seen.findIndex((x) => x.sig === sig);
    if (at >= 0) {
      // back to an earlier stop: the cycle. Outside a modal the whole page should be in it; a short cycle that skips the start is a trap.
      if (at > 2 && !s.modalOpen && seen.length - at < 6) add('trap', s.where, `Tab cycles through ${seen.length - at} stops here and cannot leave (${s.name})`);
      loops += 1; break;
    }
    seen.push({ sig, ...s });
    if (s.modalOpen && s.inModal === false && !escaped) { escaped = true; add('trap', SCREEN, `a modal dialog is open but Tab left it and reached "${s.name}" (${s.where}) behind it`); }
    if (s.hidden) add('hidden', s.where, `Tab stop "${s.name}" (${s.role ?? s.tag}) is ${s.hidden}`, { box: s.box });
    else if (s.covered) { add('hidden', s.where, `Tab stop "${s.name}" (${s.role ?? s.tag}) is under ${s.covered.tag} "${s.covered.name}" (${s.covered.where})`, { box: s.box }); await focusShot(`hidden-${SIZE}-${s.name}`, { anySize: true }); }
    if (!s.name && !s.textField) add('name', s.where, `Tab stop with no accessible name (${s.role ?? s.tag})`);
    if (prev && !s.hidden && !prev.hidden && prev.region === s.region && prev.scroller === s.scroller) {
      const [l, t, r, b] = s.flow; const [pl, pt, pr, pb] = prev.flow;
      const sameColumn = l < pr - 4 && r > pl + 4;
      if (sameColumn && b < pt - 6) add('order', s.where, `Tab goes up from "${prev.name}" to "${s.name}" in the same column`, { from: prev.box, to: s.box, flowFrom: prev.flow, flowTo: s.flow });
    }
    // the ring: compare with how the element looks once focus has moved on
    if (prev && !prev.hidden) await ringOf(prev, s.id);
    prev = s;
  }
  if (prev && !prev.hidden) { await fx('__fx.blur()'); await ringOf(prev); }
  return { stops: seen.length, loops };
}
async function ringOf(s, currentId = null) {
  const rest = await fx(`__fx.restStyles(${s.id})`);
  if (!rest) return;
  let ring = await fx(`__fx.ring(${s.id}, ${JSON.stringify(s.styles)}, ${JSON.stringify(rest)})`);
  if (!ring) {
    // read once more before calling it: focus it again by keyboard, let it settle, then compare with it blurred
    const again = await fx(`__fx.focusKbd(${s.id})`);
    await sleep(150);
    const f2 = again ? await fx(`__fx.stylesNow(${s.id})`) : null;
    await fx('__fx.blur()'); await sleep(150);
    const r2 = await fx(`__fx.stylesNow(${s.id})`);
    if (f2 && r2) ring = await fx(`__fx.ring(${s.id}, ${JSON.stringify(f2)}, ${JSON.stringify(r2)})`);
    if (currentId !== null) { await fx(`__fx.focusKbd(${currentId})`); await sleep(40); } // the walk goes on from where it was
  }
  TABSTOPS.push({ size: SIZE, screen: SCREEN, where: s.where, name: s.name, role: s.role ?? s.tag, ring });
  if (process.env.RINGDEBUG && s.name.includes(process.env.RINGDEBUG)) log('RINGDEBUG', JSON.stringify({ focused: s.styles, rest }).slice(0, 1500));
  if (!ring) { add('ring', s.where, `no visible focus ring on "${s.name}" (${s.role ?? s.tag})`, { box: s.box }); if (SHOTS) RING_SHOTS.push(s); }
  else if (ring.fill ? ring.contrast < 1.15 : ring.contrast < 3) add('ring', s.where, `focus ring on "${s.name}" is ${ring.contrast}:1 against what is behind it (${ring.by})`, ring);
}
const TABSTOPS = []; const RING_SHOTS = []; const SHOWN = [];

/* ---------- C. names, roles, keys shown ---------- */
async function audit() {
  for (const f of await fx('__fx.audit()')) add(f.kind, f.where, `${f.name ? `"${f.name}": ` : ''}${f.what}`);
  for (const k of await fx('__fx.shownKeys()')) SHOWN.push({ ...k, size: SIZE, screen: SCREEN });
}

/* ---------- D. shortcut hints on buttons ---------- */
let TABLE = [];
async function hints() {
  const labels = TABLE.filter((s) => s.scope === 'app' && s.keys.some((k) => /(mod|ctrl|alt)\+/.test(k))).map((s) => ({ id: s.id, label: s.label, keys: s.keys })); // the table's own label (a menu's short label, "Details", also names a fold)
  // IDX-1518 (owner pick, 26 Nov): the Projects and Activity rows keep their keys (mod+0, mod+shift+y) but do not draw or tip them on purpose; only New chat and Search carry one.
  const btns = (await fx(`__fx.actionButtons(${JSON.stringify(labels)})`)).filter((b) => !/nav-(projects|activity)\b/.test(b.where));
  for (const b of btns.slice(0, 20)) {
    const k = `${SIZE}|hint|${b.where}|${b.name}`; if (SEEN_TRIGGERS.has(k)) continue; SEEN_TRIGGERS.add(k);
    await fx(`__fx.focusKbd(${b.id})`); await sleep(700);
    const tip = await fx('__fx.tooltipText()');
    const own = await M.eval(`document.activeElement?.getAttribute('aria-keyshortcuts') ?? null`);
    if (!tip?.kbd && !own) add('hint', b.where, `"${b.name}" has the shortcut ${b.keys.join(' / ')} (${b.sid}) but its tooltip does not show it`, { tooltip: tip?.text ?? null });
    await fx('__fx.blur()'); await sleep(150);
  }
}

/* ---------- E. focus lands in the message box ---------- */
async function landCheck(name, act, { from = 'composer' } = {}) {
  SCREEN = `land: ${name}`;
  try {
    if (from === 'composer') { const c = await fx('__fx.composer()'); if (c) await fx(`__fx.focusKbd(${c.id})`); }
    else if (from === 'body') await fx('__fx.blur()');
    await act();
    await settle(700);
    const a = await until(`${name}: focus lands`, async () => { const x = await fx('__fx.active()'); return x.composer ? x : null; }, 2500, 100).catch(async () => fx('__fx.active()'));
    LANDS.push({ size: SIZE, name, active: a });
    await focusShot(`land-${name}`);
    if (!a.composer) add('land', name, `focus is on ${a.body ? 'the page body' : `${a.tag} "${a.name}" (${a.where})`}, not the message box`, { body: !!a.body });
  } catch (e) { add('harness', name, String(e).slice(0, 200)); }
}
const LANDS = [];

/* ---------- F. Esc and the message box text ---------- */
async function escText() {
  SCREEN = 'esc: message box';
  const c = await fx('__fx.composer()'); if (!c) return;
  await fx(`__fx.focusKbd(${c.id})`);
  await M.eval(`(() => { const t = document.activeElement; const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; set.call(t, ''); t.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await M.send('Input.insertText', { text: 'keep this draft' }); await sleep(300);
  // a composer chip menu (the first picker), then Esc, then Esc again at once: the second press must not clear the text
  const chip = await M.eval(`(() => { const b = [...document.querySelectorAll('[data-pickers] [aria-haspopup]')].find((x) => x.getBoundingClientRect().width > 0); if (!b) return false; b.click(); return true; })()`);
  if (chip) {
    await settle(300);
    await key('Escape'); await sleep(120); await key('Escape'); await settle(200);
    const v = await M.eval(`document.querySelector('textarea[aria-label="Message"]')?.value ?? null`);
    if (v !== 'keep this draft') add('esc', 'message box', `Esc closed the account and model menu and the next Esc cleared the draft ("${v}")`);
  }
  // the / menu (a / at the start of the box): Esc closes it; one more Esc at once keeps the text (it only starts an Esc Esc)
  const c2 = await fx('__fx.composer()'); await fx(`__fx.focusKbd(${c2.id})`);
  await M.eval(`(() => { const t = document.activeElement; const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; set.call(t, ''); t.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await sleep(700); // past the Esc Esc window of the presses above
  await M.send('Input.insertText', { text: '/' }); await settle(400);
  const menu = await M.eval(`!!document.querySelector('[data-composer-menu]')`);
  if (!menu) add('harness', 'message box', 'the / menu did not open');
  else {
    await key('Escape'); await settle(150);
    const closed = !(await M.eval(`!!document.querySelector('[data-composer-menu]:not([data-closing])')`));
    if (!closed) add('esc', 'message box', 'Esc did not close the / menu');
    await key('Escape'); await settle(150);
    const v2 = await M.eval(`document.querySelector('textarea[aria-label="Message"]')?.value ?? null`);
    if (v2 !== '/') add('esc', 'message box', `Esc closed the / menu and the next Esc cleared the text ("/" became "${v2}")`);
  }
  // a dialog over Settings: Esc closes the top one only
  await go(`${A}.openSettings('general')`, `!!document.querySelector('[role=dialog]')`);
  const sel = await fx('__fx.triggers()');
  const inSettings = sel.find((t) => /dialog/.test(t.where) || true);
  if (inSettings) {
    await fx(`__fx.focusKbd(${inSettings.id})`); await key('Enter'); await settle(300);
    const n = await fx('__fx.layerCount()');
    await key('Escape'); await settle(260);
    const n2 = await fx('__fx.layerCount()');
    const settingsOpen = await M.eval(`!!document.querySelector('[role=dialog][data-size=settings]:not([data-closing])') || !!document.querySelector('[data-kit=dialog][data-size=settings]') || !!document.querySelector('[data-settings-page]')`);
    if (n > 1 && (n2 !== n - 1 || !settingsOpen)) add('esc', 'Settings', `one Esc on "${inSettings.name}" inside Settings closed ${n - n2} layers`);
  }
  await escAll();
  // clear the draft for the next checks
  const c3 = await fx('__fx.composer()'); if (c3) { await fx(`__fx.focusKbd(${c3.id})`); await M.eval(`(() => { const t = document.activeElement; const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; set.call(t, ''); t.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`); }
}

/* ---------- G. shortcuts while typing, and clashes ---------- */
async function typingCheck() {
  SCREEN = 'typing';
  const bare = TABLE.filter((s) => s.scope === 'app' && s.keys.some((k) => !/\+/.test(k) && !/^f\d+$/.test(k) && !['esc', 'enter', 'tab', 'up', 'down', 'left', 'right', 'space'].includes(k)));
  for (const s of bare) for (const k of s.keys.filter((x) => !/\+/.test(x) && !/^f\d+$/.test(x))) add('typing', 'shortcut table', `${s.id} uses the bare key "${k}" app-wide: it would fire while typing`);
  // live: printable keys typed into the message box and a search field land as text and change nothing else
  const state = `JSON.stringify((() => { const s = __idxTest.getState(); return { view: s.view, panel: s.rightPanel?.open ?? null, tab: s.rightPanel?.tab ?? null, sidebar: s.sidebarOpen ?? null, dialogs: document.querySelectorAll('[role=dialog]').length, chat: s.activeSessionId ?? null }; })())`;
  const c = await fx('__fx.composer()'); if (!c) return;
  await fx(`__fx.focusKbd(${c.id})`);
  const s0 = await M.eval(state);
  const probeKeys = ['?', '/', '1', '2', '3', 'j', 'k', '[', ']', '.', ','];
  for (const ch of probeKeys) { await key(ch, [], { code: ch === '?' ? 'Slash' : undefined, text: ch }); if (ch === '/') { await key('Escape'); } }
  await settle(300);
  const s1 = await M.eval(state);
  const v = await M.eval(`document.querySelector('textarea[aria-label="Message"]')?.value ?? ''`);
  if (s1 !== s0) add('typing', 'message box', `typing ${probeKeys.join(' ')} changed the window: ${s0} -> ${s1}`);
  const missing = probeKeys.filter((ch) => ch !== '/' && !v.includes(ch));
  if (missing.length) add('typing', 'message box', `typed keys did not reach the text: ${missing.join(' ')} (value "${v.slice(0, 40)}")`);
  await M.eval(`(() => { const t = document.querySelector('textarea[aria-label="Message"]'); const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; set.call(t, ''); t.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
}
function tableClashes() {
  // Same scope, same key, two different actions. Navigation sets (one entry listing a surface's arrow and Enter keys) and the Esc/Enter
  // owned by a surface's own state machine are listed as one action each; app chords re-used inside a focused surface (the Browser's ⌘F) are by design.
  const NAV = new Set(['composer.menu', 'palette.move']);
  const by = new Map();
  for (const s of TABLE) for (const k of s.keys) { if (NAV.has(s.id)) continue; const key = `${s.scope}|${k}`; (by.get(key) ?? by.set(key, []).get(key)).push(s); }
  for (const [k, ss] of by) {
    if (ss.length < 2) continue;
    const [scope, keys] = k.split('|');
    const guarded = ss.filter((s) => s.boxEmptyKeys || s.when || /twice|again|with text|empty|idle|while|In the|only when/i.test(s.label));
    if (ss.length - guarded.length <= 1 && guarded.length > 0 && keys === 'esc') continue; // Esc's meaning by state (layer open, draft, idle chat), one press each
    add('clash', `shortcut table (${scope})`, `${keys} is used by ${ss.map((s) => s.id).join(' and ')}`);
  }
  // keys shown on screen: one key, two different labels, in the same surface
  const byKey = new Map();
  for (const s of SHOWN) { const k = `${s.size}|${s.surface}|${s.keys}`; (byKey.get(k) ?? byKey.set(k, new Set()).get(k)).add(s.label); }
  for (const [k, labels] of byKey) { const ls = [...labels].filter(Boolean); if (ls.length > 1) { const [size, surface, keys] = k.split('|'); SIZE = size; add('clash', surface, `${keys} is shown for ${ls.map((l) => `"${l}"`).join(' and ')}`); } }
}

/* ---------- H. a mouse click draws no ring on buttons ---------- */
async function clickRing() {
  const ids = await fx(`(() => [...document.querySelectorAll('nav button, main button, aside button')].filter((b) => { const r = b.getBoundingClientRect(); return r.width > 8 && r.height > 8 && r.top > 0 && r.bottom < innerHeight && !b.disabled && !b.closest('[data-reveal]') && document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2)?.closest('button') === b && !b.hasAttribute('aria-haspopup'); }).slice(0, 6).map((b) => __fx.keep(b)))()`);
  for (const id of ids) {
    const c = await fx(`__fx.center(${id})`);
    await M.eval(`document.documentElement.removeAttribute('data-focus-kbd'); 0`);
    // a click on a button that changes the view is fine: only whether the ring shows is read, then everything is put back
    await M.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: c.x, y: c.y, button: 'left', buttons: 1, clickCount: 1 });
    await sleep(60);
    const fv = await fx(`__fx.matchesFocusVisible(${id})`);
    const d = await fx(`__fx.desc(__fx.get(${id}))`);
    await M.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: c.x + 400, y: c.y + 400, button: 'left', buttons: 0, clickCount: 1 }); // release elsewhere: no click runs
    if (fv) add('clickring', d.where, `"${d.name}" shows the keyboard ring after a mouse press`);
    await sleep(80);
  }
  await escAll();
}

/* ---------- screens ---------- */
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

let PROJ; let PROJ2;
const openChat = async (id) => { await M.eval(`void ${A}.openChat(${JSON.stringify(PROJ.id)}, ${JSON.stringify(id)})`); await until('chat open', () => M.eval(`window.__idxTest.getState().view === 'chat' && !!document.querySelector('textarea[aria-label="Message"]')`), 10000).catch(() => null); await settle(700); };
async function screen(name, setup, opts = {}) {
  if (SCREENS_RE && !SCREENS_RE.test(name)) return;
  SCREEN = name;
  try {
    await escAll();
    await setup();
    await settle(400);
    await fx('true');
    if (!ONLY || ONLY.has('tab')) { const w = await tabWalk(opts.steps ?? 140); log(`${SIZE} ${name}: ${w.stops} tab stops`); }
    await escAll();
    if (!ONLY || ONLY.has('names')) await audit();
    if (!ONLY || ONLY.has('layers')) await layers({ listnav: true, choose: true });
    if (!ONLY || ONLY.has('hints')) await hints();
    await escAll();
  } catch (e) { check(`${SIZE} ${name}: probe ran`, false, String(e).slice(0, 300)); }
}

try {
  step('first launch');
  run = await launch(DIR, PORTS);
  let host = await hostRpc(DIR);
  PROJ = await host.call('project.createSandbox', { asProject: true, name: 'Northwind onboarding' });
  PROJ2 = await host.call('project.createSandbox', { asProject: true, name: 'Harbor docs' });
  host.close();
  await run.close(); run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);

  step('seed');
  writeFileSync(join(PROJ.path, 'README.md'), '# Northwind onboarding\n\nInvented demo project.\n');
  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const now = Date.now();
  const sess = (id, title, at) => db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at)
    VALUES (?, ?, 'personal', 'claude', ?, 'idle', NULL, ?, ?, ?)`).run(id, PROJ.id, title, at, at, at);
  sess('chat-a', 'Draft the welcome email', now - 1000);
  sess('chat-b', 'Check the onboarding checklist', now - 5000);
  sess('chat-c', 'Summarise the support tickets', now - 9000);
  const msg = (sid, id, role, parts, ts) => db.prepare('INSERT INTO messages (id, session_id, role, parts, ts, parent_tool_use_id) VALUES (?, ?, ?, ?, ?, ?)').run(id, sid, role, JSON.stringify(parts), ts, null);
  let ts = now - 600000;
  for (const sid of ['chat-a', 'chat-b', 'chat-c']) {
    for (let i = 0; i < 4; i += 1) {
      msg(sid, `${sid}-u${i}`, 'user', [{ type: 'text', text: `Question ${i + 1} about the onboarding plan` }], ts += 1000);
      msg(sid, `${sid}-a${i}`, 'assistant', [{ type: 'text', text: `Answer ${i + 1}. See https://example.com/onboarding and \`README.md\`.\n\n\`\`\`ts\nexport const step = ${i};\n\`\`\`` }], ts += 1000);
    }
  }
  db.close();

  step('relaunch');
  const BIN = join(DIR, 'bin'); mkdirSync(BIN, { recursive: true });
  writeFileSync(join(BIN, 'claude'), `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live/fake-claude-perm.mjs'), 'utf8').replace(/^#!.*\n/, '')}`); chmodSync(join(BIN, 'claude'), 0o755);
  run = await launch(DIR, PORTS, { IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), FAKE_CLAUDE_LOG: join(DIR, 'claude.jsonl'), PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin`, IDX_EMPTY_CHAT_IDLE_MS: '600000' });
  const waiting = [];
  {
    const h = await hostRpc(DIR);
    await until('host ready', () => h.call('host.ping', {}).then(() => true), 20000);
    for (const cmd of ['ls -la', 'cat README.md', 'pwd']) {
      const s = await h.call('session.create', { projectId: PROJ.id, kind: 'claude', profileId: 'personal', permissionMode: 'ask' });
      await h.call('session.send', { id: s.id, input: { text: `!cmd ${cmd}` } });
      waiting.push(s.id);
    }
    h.close();
  }
  const { SHORTCUTS } = await import(join(ROOT, 'packages/protocol/dist/config.js'));
  TABLE = SHORTCUTS.map((s) => ({ ...s, keys: [...s.keys] }));
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0], 30000);
  M = await rendererFor(PORTS, first.id, 20000);
  await until('test hook', () => M.eval('!!window.__idxTest'), 30000);
  await openAllProjects(M);
  await M.eval(`localStorage.setItem('idx.prefs', JSON.stringify({ linkMode: 'panel', linkModeChosen: true })); localStorage.setItem('idx-theme', 'dark'); location.reload()`);
  M = await rendererFor(PORTS, first.id, 20000);
  await until('test hook again', () => M.eval('!!window.__idxTest'), 30000);
  await M.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await M.eval(`document.documentElement.dataset.theme = 'dark'; 0`);
  await openProject(M, PROJ2.id);
  await openProject(M, PROJ.id);

  for (const [w, h] of SIZES) {
    SIZE = `${w}x${h}`;
    step(`size ${SIZE}`);
    await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}}); __idxWindows.focus(${JSON.stringify(first.id)})`);
    await M.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
    await until('window laid out', () => M.eval(`document.documentElement.clientWidth >= ${w - 40}`), 8000).catch(() => null);
    await M.eval(`[...document.querySelectorAll('[data-project-row] button[aria-label^=Expand]')].forEach((b) => b.click())`);
    await sleep(500);

    // screens: Tab walk, names and roles, every popup trigger, shortcut hints
    await screen('Chat', async () => { await openChat('chat-a'); await go(`${A}.closePanel?.()`); });
    if (SHOTS && SIZE.startsWith('2560')) { await openChat('chat-a'); await shot('chat-start'); }
    for (const [label, tab] of PANEL) await screen(`Chat + side panel: ${label}`, async () => { await openChat('chat-a'); await go(`${A}.openPanel(${JSON.stringify(tab)})`); }, { steps: 160 });
    await go(`${A}.closePanel?.()`);
    for (const [label, expr] of PAGES) await screen(label, async () => { await go(expr); });
    for (const s of SETTINGS) await screen(`Settings: ${s}`, async () => { await go(`${A}.openSettings(${JSON.stringify(s)})`, `!!document.querySelector('[role=dialog]')`); }, { steps: 120 });
    await go(`${A}.closeSettings?.()`); await escAll();
    await screen('Command palette', async () => { await openChat('chat-a'); await go(`${A}.setPaletteOpen(true)`, `!!document.querySelector('[role=dialog]')`); }, { steps: 40 });
    await escAll();
    if (!ONLY || ONLY.has('keys')) {
      await openChat('chat-a');
      await escText();
      await typingCheck();
      await openChat('chat-a');
      SCREEN = 'Chat'; await clickRing();
    }

    // focus lands in the message box
    if (!ONLY || ONLY.has('land')) {
      await openChat('chat-b');
      await landCheck('open a chat from the sidebar with the keyboard', async () => {
        await M.eval(`(() => { const b = document.querySelector('[data-chat-row="chat-a"] button'); document.documentElement.setAttribute('data-focus-kbd', ''); b?.focus(); return !!b; })()`);
        await key('Enter');
      }, { from: 'none' });
      await landCheck('new chat (⌘N)', async () => { await key('n', ['meta']); });
      await escAll(); await openChat('chat-a');
      await landCheck('next chat (⌥⌘↓)', async () => { await key('ArrowDown', ['meta', 'alt']); });
      await openChat('chat-a');
      await landCheck('previous chat (⌥⌘↑)', async () => { await key('ArrowUp', ['meta', 'alt']); });
      await openChat('chat-a');
      await landCheck('Settings closed with Esc', async () => { await key(',', ['meta'], { code: 'Comma' }); await settle(600); await key('Escape'); });
      await openChat('chat-a');
      await landCheck('command palette closed with Esc', async () => { await key('k', ['meta']); await settle(500); await key('Escape'); });
      await openChat('chat-a');
      await landCheck('shortcuts guide closed with Esc', async () => { await key('/', ['meta'], { code: 'Slash' }); await settle(600); await key('Escape'); });
      await openChat('chat-a');
      await landCheck('side panel closed (⌘J) from inside it', async () => {
        await go(`${A}.openPanel('info')`);
        await M.eval(`(() => { const p = document.querySelector('aside[aria-label=Panel] button, [data-testid=right-panel] button'); document.documentElement.setAttribute('data-focus-kbd', ''); p?.focus(); return !!p; })()`);
        await key('j', ['meta']);
      }, { from: 'none' });
      await openChat('chat-a');
      await landCheck('palette: choose a chat', async () => { await key('k', ['meta']); await settle(500); await M.send('Input.insertText', { text: 'onboarding checklist' }); await settle(700); await key('Enter'); });
      // an approval answered with the keyboard: the card goes away, focus goes to the message box
      const wid = waiting.shift();
      if (wid) {
        await M.eval(`void ${A}.openChat(${JSON.stringify(PROJ.id)}, ${JSON.stringify(wid)})`);
        const up = await until('approval card', () => M.eval(`!!document.querySelector('[data-permission-card] button, [data-testid=approval-allow]')`), 15000).then(() => true, () => false);
        if (up) {
          await sleep(900);
          await landCheck('approval answered with the keyboard (Allow)', async () => {
            await M.eval(`(() => { const b = document.querySelector('[data-testid=approval-allow]') ?? [...document.querySelectorAll('[data-permission-card] button')].find((x) => /^Allow/.test(x.innerText.trim())); document.documentElement.setAttribute('data-focus-kbd', ''); b?.focus(); return !!b; })()`);
            await sleep(800); await key('Enter');
          }, { from: 'none' });
        } else add('harness', 'approval', 'no approval card appeared');
      }
    }
    await escAll();
  }
  tableClashes();
  const guard = await run.screenGuard();
  check('screen guard: nothing reached the real screen', guard.dialogs.length === 0 && guard.visible.length === 0, guard);
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 700));
  if (run) log('app output tail:', run.output().slice(-1500));
} finally {
  if (run) await run.close();
  stop();
}
const allowed = (f) => ALLOW.find(([kind, where, what]) => f.kind === kind && f.where.includes(where) && f.what.includes(what));
const bad = FINDINGS.filter((f) => FAILING.has(f.kind) && !allowed(f));
check('the probe visited the screens and reached Tab stops', TABSTOPS.length >= 100, TABSTOPS.length);
check('the harness itself ran clean', !FINDINGS.some((f) => f.kind === 'harness'), FINDINGS.filter((f) => f.kind === 'harness').slice(0, 6));
for (const kind of KINDS.filter((k) => FAILING.has(k))) {
  const n = bad.filter((f) => f.kind === kind);
  check(`no "${kind}" finding`, n.length === 0, n.slice(0, 8).map((f) => `${f.sizes.join('/')} ${f.screens[0]}: ${f.where} :: ${f.what.slice(0, 120)}`));
}
writeFileSync(join(OUT, `focus-${PHASE}.json`), JSON.stringify({ findings: FINDINGS, lands: LANDS, tabstops: TABSTOPS, shown: SHOWN, allowed: FINDINGS.filter(allowed).map((f) => ({ key: f.key, why: allowed(f)[3] })), checks: list }, null, 2));
const failed = list.filter((r) => !r.ok);
log(`${FINDINGS.length} findings (${bad.length} failing) over ${TABSTOPS.length} Tab stops. ${list.length - failed.length}/${list.length} checks passed. Results in ${OUT}`);
process.exit(failed.length === 0 && list.length > 0 ? 0 : 1);

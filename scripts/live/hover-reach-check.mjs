#!/usr/bin/env node
// IDX-1339: hover-revealed controls can be reached, and floating layers stay inside the window. Run after `pnpm build`:
//   pnpm live:hover-reach [outDir]          SIZES=2560x1440,1440x900 (default both)   SHOTS=0 to skip pictures
//
// Hidden scratch IDX Dev (fake driver, scratch data dir and HOME, CDP only; never the installed apps). Seeds two projects and a chat with
// links, a file mention, a code block, older and latest answers and a long tail, then, with real pointer events:
//   A. for every hover-revealed control in the list below: hover the element that reveals it, walk the pointer in small steps along the
//      straight line to the control's centre and assert at EVERY step that the pointer is still inside the reveal group and the control is
//      shown; then press it (the press is captured, nothing runs) and assert it lands on the control. Also: hit area >= 24x24, no layout shift
//      when it appears, it covers no text (its own row's or a neighbour's), it stays inside its row and the window, it shows on keyboard focus,
//      and it hides after a short leave delay (still shown ~50 ms after the pointer leaves, gone by ~500 ms).
//   B. floating layers: kit tooltips and menus opened from the real triggers nearest each window edge, the path tip under a link at the bottom
//      of the transcript, and a menu whose trigger scrolls away: each must be inside the window, not clipped by an ancestor, not over its
//      trigger, a plain tip must not take pointer events, and a menu must close when its trigger leaves the screen.
// Exit 0 only when every check passes. Results: <outDir>/hover-reach.json (+ PNGs).
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ROOT, hostRpc, launch, log, quiet, rendererFor, results, sleep, stallWatch, step, until, openAllProjects, openProject, livePorts } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-hover-reach-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-hover-reach-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const SIZES = (process.env.SIZES ?? '2560x1440,1440x900').split(',').map((s) => s.split('x').map(Number));
const SHOTS = process.env.SHOTS !== '0';
const { list, check } = results();
let run; let M;
const stop = stallWatch(240000, async () => { await run?.close(); });

/* ---------- page-side helpers, installed once per page ---------- */
const HELPERS = String.raw`(() => {
  if (window.__hv) return true;
  const vis = (el) => { let o = 1; for (let e = el; e && e.nodeType === 1; e = e.parentElement) { const s = getComputedStyle(e); if (s.display === 'none') return 0; o *= Number(s.opacity); if (e === document.body) break; } const s = getComputedStyle(el); return s.visibility === 'hidden' ? 0 : o; };
  const rect = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }; };
  const inter = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  const common = (a, b) => { for (let e = a; e; e = e.parentElement) if (e.contains(b)) return e; return document.body; };
  const T = new Map(); let n = 0;
  const btnOf = (ctrl, sel) => ctrl.matches('button,a,[role=button]') ? ctrl : ((sel ? ctrl.querySelector(sel) : null) ?? ctrl.querySelector('button[aria-haspopup=menu]') ?? ctrl.querySelector('button, a') ?? ctrl);
  const pressed = [];
  const swallow = (e) => { if (!window.__hv.capture) return; if (e.type === 'pointerdown' || e.type === 'mousedown') pressed.push(e.target); e.preventDefault(); e.stopImmediatePropagation(); };
  for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'auxclick', 'contextmenu']) window.addEventListener(t, swallow, true);
  const textRects = (root) => { const out = []; const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); for (let t = w.nextNode(); t; t = w.nextNode()) { if (!t.textContent.trim()) continue; const r = document.createRange(); r.selectNodeContents(t); for (const q of r.getClientRects()) if (q.width > 0 && q.height > 0) out.push({ el: t.parentElement, r: { left: q.left, top: q.top, right: q.right, bottom: q.bottom } }); } return out; };
  window.__hv = {
    capture: false,
    vis, rect,
    /** Resolve a target: the control, the element that reveals it, the group (their common ancestor) and a start point on the revealer's words. */
    resolve(ctrlSel, revealOf, idx, btnSel) {
      const ctrls = [...document.querySelectorAll(ctrlSel)];
      const ctrl = ctrls[idx ?? 0]; if (!ctrl) return null;
      let reveal = typeof revealOf === 'string' ? ctrl.closest(revealOf) : null; if (!reveal) return { missing: 'reveal' };
      const link = reveal.querySelector(':scope > a[data-web-link], :scope > a[data-file-link], :scope > span > a[data-web-link], :scope > span > a[data-file-link]');
      const hoverEl = link ?? reveal;
      reveal.scrollIntoView({ block: 'center', inline: 'nearest' });
      const id = ++n; T.set(id, { ctrl, reveal, hoverEl, group: common(reveal, ctrl), btn: btnOf(ctrl, btnSel) });
      return { id };
    },
    start(id) {
      const { hoverEl: reveal, ctrl } = T.get(id);
      const texts = textRects(reveal).filter((t) => !ctrl.contains(t.el) && vis(t.el) > 0.2);
      // The owner's move: from the words of the thing he hovers (the end of a link, the middle of a row's title).
      const last = texts.at(-1)?.r; const first = texts[0]?.r;
      const pick = reveal.matches('a') ? last : first;
      const r = pick ?? rect(reveal);
      return reveal.matches('a') ? { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 } : { x: Math.min(r.left + 12, (r.left + r.right) / 2), y: (r.top + r.bottom) / 2 };
    },
    state(id, x, y) {
      const { btn, group } = T.get(id);
      const at = x === undefined ? null : document.elementFromPoint(x, y);
      const s = getComputedStyle(btn);
      return { shown: vis(btn), pe: s.pointerEvents, inGroup: at ? group.contains(at) : null, groupHover: group.matches(':hover'), at: at ? (at.getAttribute('data-testid') || at.tagName.toLowerCase() + (at.className && typeof at.className === 'string' ? '.' + at.className.split(' ').slice(0, 2).join('.') : '')) : null };
    },
    ctrlBox(id) { const { btn } = T.get(id); const r = rect(btn); return { ...r, cx: (r.left + r.right) / 2, cy: (r.top + r.bottom) / 2 }; },
    /** Every element of the revealer (not the control) that is visible: index -> box. Compared rest vs hover on the ones visible in both. */
    layout(id) { const { reveal, ctrl } = T.get(id); const out = {}; [reveal, ...reveal.querySelectorAll('*')].forEach((e, i) => { if (ctrl.contains(e) || e.contains(ctrl) && e !== reveal || vis(e) <= 0.2 || e.getClientRects().length === 0) return; const ink = e.matches('svg, img') || [...e.childNodes].some((t) => t.nodeType === 3 && t.textContent.trim()); if (!ink || e.closest('svg') !== null && !e.matches('svg')) return; const r = e.getBoundingClientRect(); out[i] = { tag: e.getAttribute('data-testid') || e.tagName.toLowerCase() + (e.dataset && Object.keys(e.dataset)[0] ? '[' + Object.keys(e.dataset)[0] + ']' : ''), l: Math.round(r.left), t: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }; }); return out; },
    /** Text that the shown control covers: any visible words under its box that are not its own (its row's or a neighbour's). */
    covered(id) {
      const { ctrl, btn } = T.get(id); const box = rect(btn);
      const seen = new Set(); const hits = [];
      for (let x = box.left + 1; x < box.right; x += 4) for (let y = box.top + 1; y < box.bottom; y += 4) for (const e of document.elementsFromPoint(x, y)) {
        if (seen.has(e) || ctrl.contains(e) || e.contains(ctrl)) continue; seen.add(e);
        for (const t of e.childNodes) { if (t.nodeType !== 3 || !t.textContent.trim()) continue; const r = document.createRange(); r.selectNodeContents(t); for (const q of r.getClientRects()) if (inter(box, q) > 2 && vis(e) > 0.2) hits.push(t.textContent.trim().slice(0, 30)); }
      }
      return hits;
    },
    inside(id, rowSel, margins) {
      const { ctrl, reveal, btn } = T.get(id); const b = rect(btn);
      const rowEl = (rowSel && rowSel !== 'GAP' ? ctrl.closest(rowSel) : null) ?? reveal; const r = rect(rowEl);
      // An inline icon in a paragraph: its row is the paragraph's margin box (a 28 px control on a ~24 px last line reaches into the paragraph's own margin, never into text).
      if (margins) { const cs = getComputedStyle(rowEl); r.top -= parseFloat(cs.marginTop) || 0; r.bottom += parseFloat(cs.marginBottom) || 0; }
      // 'GAP': the control sits in the gap under its row (an earlier answer's bar, owner-measured spacing of 21 Nov): it must end above the next row's words.
      const next = rowSel === 'GAP' ? [...document.querySelectorAll('[role=log] [data-user-row], [role=log] [data-answer]')].filter((e) => e.getBoundingClientRect().top > r.bottom - 1).map((e) => Math.min(...textRects(e).map((t) => t.r.top), Infinity)).find((t) => Number.isFinite(t)) : undefined;
      const limit = rowSel === 'GAP' ? (next ?? innerHeight) : r.bottom;
      const inRow = b.left >= r.left - 1 && b.right <= r.right + 1 && b.top >= r.top - 1 && b.bottom <= limit + 1;
      const inWin = b.left >= 0 && b.top >= 0 && b.right <= innerWidth && b.bottom <= innerHeight;
      return { inRow, inWin, box: [b.left, b.top, b.right, b.bottom].map(Math.round), row: [r.left, r.top, r.right, r.bottom].map(Math.round) };
    },
    pressedOn(id) { const { ctrl } = T.get(id); const p = pressed.splice(0); return { n: p.length, onCtrl: p.length > 0 && p.every((e) => ctrl.contains(e)), on: p.map((e) => e.tagName) }; },
    /** Keyboard: focus the first focusable thing in the revealer that is not the control (else the control) with keyboard modality. */
    focusParent(id) {
      const { reveal, ctrl } = T.get(id); document.activeElement?.blur?.();
      const f = [...reveal.querySelectorAll('a[href],button,[tabindex]:not([tabindex="-1"]),input,textarea')].find((e) => !ctrl.contains(e)) ?? (reveal.matches('a[href],button,[tabindex]') ? reveal : null);
      const target = f ?? T.get(id).btn;
      target.focus({ focusVisible: true });
      return { focused: document.activeElement === target, via: f ? 'parent' : 'control' };
    },
    blur() { document.activeElement?.blur?.(); },
    focusBtn(id) { T.get(id).btn.focus({ focusVisible: true }); return !!document.querySelector('[role=tooltip]'); },
    away(id) {
      const { group } = T.get(id); const g = rect(group);
      const cands = [[g.left - 30, g.top - 30], [g.right + 30, g.bottom + 30], [g.left + 10, g.bottom + 40], [g.left + 10, g.top - 40], [8, innerHeight - 8], [innerWidth / 2, innerHeight - 8]];
      for (const [x, y] of cands) { if (x < 1 || y < 1 || x > innerWidth - 1 || y > innerHeight - 1) continue; const e = document.elementFromPoint(x, y); if (e && !group.contains(e)) return { x, y }; }
      return { x: 4, y: 4 };
    },
    /** Floating layers on screen now: tooltips and menus, with clipping by any ancestor and overlap with a trigger box. */
    layers(trigger) {
      const out = [];
      for (const el of document.querySelectorAll('[role=tooltip], [role=menu], [data-kit=popover], [data-kit=tooltip]')) {
        if (vis(el) < 0.05) continue; const r = rect(el); if (r.width < 2) continue;
        let clipped = null; for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) { const s = getComputedStyle(a); if (/(hidden|clip|auto|scroll)/.test(s.overflowX + s.overflowY)) { const q = rect(a); if (r.left < q.left - 0.5 || r.right > q.right + 0.5 || r.top < q.top - 0.5 || r.bottom > q.bottom + 0.5) { clipped = a.tagName + '.' + String(a.className).split(' ')[0]; break; } } }
        out.push({ role: el.getAttribute('role'), kit: el.dataset.kit ?? null, box: [r.left, r.top, r.right, r.bottom].map(Math.round), inWin: r.left >= 0 && r.top >= 0 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5, clipped, overTrigger: trigger ? Math.round(inter(r, trigger)) : 0, pe: getComputedStyle(el).pointerEvents, text: el.innerText.slice(0, 40) });
      }
      return out;
    },
    /** Real triggers nearest an edge: visible buttons (menus: aria-haspopup=menu) sorted by distance to that edge. */
    nearEdge(edge, kind) {
      const all = [...document.querySelectorAll(kind === 'menu' ? 'button[aria-haspopup=menu]' : 'span.inline-flex > button, span.inline-flex > a')].filter((b) => vis(b) > 0.5 && b.getBoundingClientRect().width > 0 && !b.disabled && !b.closest('[aria-hidden=true]'));
      const d = (b) => { const r = b.getBoundingClientRect(); return edge === 'right' ? innerWidth - r.right : edge === 'bottom' ? innerHeight - r.bottom : edge === 'left' ? r.left : r.top; };
      const inWin = all.filter((b) => { const r = b.getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; });
      inWin.sort((a, b) => d(a) - d(b));
      return inWin.slice(0, 3).map((b) => { const id = ++n; T.set(id, { ctrl: b, reveal: b, group: b, btn: b }); const r = rect(b); return { id, label: b.getAttribute('aria-label') || b.innerText.slice(0, 30), cx: (r.left + r.right) / 2, cy: (r.top + r.bottom) / 2, box: r, dist: Math.round(d(b)) }; });
    },
  };
  return true;
})()`;

const move = (x, y) => M.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, buttons: 0 });
const press = async (x, y) => {
  await M.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
  await M.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
};
const key = async (k, code = k) => { await M.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: k === 'Escape' ? 27 : 0 }); await M.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: k === 'Escape' ? 27 : 0 }); };
const hv = (expr) => M.eval(`(() => { ${HELPERS}; return ${expr}; })()`);

/**
 * The inventory as checks (ticket IDX-1339 INVENTORY.md). `ctrl`: the hover-revealed control; `reveal`: what the owner hovers to see it
 * (`ctrl.closest(reveal)`); `row`: the box it must stay inside (default: the revealer). Selectors exist in the old and the new code.
 */
const TARGETS = [
  { name: 'code block: copy and wrap (header strip)', ctrl: '[role=log] [data-testid=code-block] [data-code-header] [data-reveal]', reveal: '[data-testid=code-block]' },
  { name: 'earlier answer: action bar (Copy, Retry, More)', ctrl: '[role=log] [data-answer-actions] [role=group]:not([data-latest])', reveal: '[data-reveal-group], .group\\/answer', row: 'GAP', idx: 1, shot: 'answer-actions' }, // idx 1: a plain-prose answer (crossing a link's words for 150 ms rightly opens the link bar)
  { name: 'your message: actions menu', ctrl: '[role=log] [data-testid=prompt-menu]', reveal: '[data-reveal-group], .group\\/user', menu: true },
  { name: 'sidebar chat row: actions', ctrl: '[data-chat-row="chat-h2"] [data-row-trailing]', reveal: '[data-chat-row]', menu: true, shot: 'sidebar-row' },
  { name: 'sidebar project row: new chat and actions', ctrl: '[data-project-row] > div [data-row-trailing]', reveal: '[data-kit=row]', menu: true },
  // IDX-1341: PaneTab's × is the kit reveal (mounted, opacity only), so the check now walks to it instead of skipping it.
  { name: 'browser tab (not in front): close', ctrl: '[data-pane-tab][data-reveal-group] [data-reveal]:has([data-tab-close])', reveal: '[data-pane-tab]', pre: 'browserTabs', shot: 'tab-close' },
];

async function probe(t, tag) {
  const N = `${tag} ${t.name}`;
  const got = await hv(`__hv.resolve(${JSON.stringify(t.ctrl)}, ${JSON.stringify(t.reveal)}, ${t.idx ?? 0}, ${JSON.stringify(t.btn ?? null)})`);
  if (!got || got.missing) { MISSING.push({ name: N, why: got ?? 'no control' }); log('MISSING', N, JSON.stringify(got)); return; }
  const { id } = got;
  await move(2, 2); await hv('__hv.blur()'); await sleep(450);
  const atRest = await hv(`__hv.state(${id})`);
  const restLayout = await hv(`__hv.layout(${id})`);
  const s0 = await hv(`__hv.start(${id})`);
  await move(s0.x, s0.y); await sleep(320);
  const shown0 = await hv(`__hv.state(${id}, ${s0.x}, ${s0.y})`);
  const box = await hv(`__hv.ctrlBox(${id})`);
  const hoverLayout = await hv(`__hv.layout(${id})`);
  // (i) the walk: small steps on the straight line to the control's centre; inside the group and shown at every step.
  const STEPS = Math.max(14, Math.ceil(Math.hypot(box.cx - s0.x, box.cy - s0.y) / 1.5)); const bad = [];
  for (let k = 1; k <= STEPS; k += 1) {
    const x = s0.x + ((box.cx - s0.x) * k) / STEPS; const y = s0.y + ((box.cy - s0.y) * k) / STEPS;
    await move(x, y); await sleep(4);
    const st = await hv(`__hv.state(${id}, ${x}, ${y})`);
    if (!st.inGroup || st.shown < 0.5 || st.pe === 'none') bad.push({ k, x: Math.round(x), y: Math.round(y), ...st });
  }
  check(`${N}: revealed by hovering what it belongs to`, shown0.shown > 0.9, shown0);
  check(`${N}: (i) the pointer never leaves the hover group on its way to the control`, bad.length === 0, bad.slice(0, 3));
  await hv('(__hv.capture = true)');
  await press(box.cx, box.cy); await sleep(60);
  const p = await hv(`__hv.pressedOn(${id})`);
  await hv('(__hv.capture = false)');
  check(`${N}: the press lands on the control`, p.onCtrl, p);
  check(`${N}: (iv) hit area >= 24x24`, box.width >= 23.5 && box.height >= 23.5, { w: box.width, h: box.height });
  // (v) no element that is visible both at rest and on hover moves or grows; a title may only get narrower (rule vi: it truncates to make room).
  const shift = Object.keys(restLayout).filter((k) => hoverLayout[k]).map((k) => [restLayout[k], hoverLayout[k]]).filter(([a, b]) => a.l !== b.l || a.t !== b.t || a.h !== b.h || b.w > a.w)
    .map(([a, b]) => `${a.tag} ${a.l},${a.t} ${a.w}x${a.h} -> ${b.l},${b.t} ${b.w}x${b.h}`);
  check(`${N}: (v) nothing around it moves when it appears`, shift.length === 0, shift.slice(0, 4));
  const cov = await hv(`__hv.covered(${id})`);
  check(`${N}: (vi) it covers no text`, cov.length === 0, cov.slice(0, 4));
  const ins = await hv(`__hv.inside(${id}, ${JSON.stringify(t.row ?? null)}, ${t.rowMargins === true})`);
  check(`${N}: (vi) inside its row and the window`, ins.inRow && ins.inWin, ins);
  if (SHOTS && t.shot && tag.startsWith('[2560')) await M.shot(join(OUT, `${PHASE}-${t.shot}.png`));
  // (vii) leave delay
  const a = await hv(`__hv.away(${id})`);
  await move(a.x, a.y); await sleep(45);
  const soon = await hv(`__hv.state(${id})`);
  // While it fades out it still must not sit on any words (a row that widened back at once drew its fading actions over the age).
  const covLeave = soon.shown > 0.05 ? await hv(`__hv.covered(${id})`) : [];
  check(`${N}: (vi) covers no text while it hides either`, covLeave.length === 0, covLeave.slice(0, 4));
  await sleep(500);
  const late = await hv(`__hv.state(${id})`);
  if (atRest.shown > 0.9) log(`note: ${N}: shown at rest here (always-on state), leave delay not applicable`);
  else check(`${N}: (vii) hides after a short leave delay, not at once`, soon.shown > 0.95 && soon.pe !== 'none' && late.shown < 0.1, { at45ms: soon.shown, pe45: soon.pe, at545ms: late.shown });
  // (iii) keyboard focus of the parent shows it; (ii) focus on it keeps it shown
  const f = await hv(`__hv.focusParent(${id})`); await sleep(300);
  const kb = await hv(`__hv.state(${id})`);
  check(`${N}: (iii) shown on keyboard focus`, f.focused && kb.shown > 0.9, { ...f, shown: kb.shown });
  await hv('__hv.blur()');
  // (ii) an open menu keeps it shown after the pointer leaves
  if (t.menu) {
    await move(s0.x, s0.y); await sleep(250);
    const b2 = await hv(`__hv.ctrlBox(${id})`);
    await move(b2.cx, b2.cy); await sleep(80); await press(b2.cx, b2.cy);
    await until('menu open', () => M.eval(`!!document.querySelector('[role=menu]')`), 3000).catch(() => null);
    await move(a.x, a.y); await sleep(500);
    const withMenu = await hv(`__hv.state(${id})`);
    const menuUp = await M.eval(`!!document.querySelector('[role=menu]')`);
    check(`${N}: (ii) stays shown while its menu is open`, menuUp && withMenu.shown > 0.9, { menuUp, shown: withMenu.shown });
    await key('Escape'); await sleep(250);
    if (await M.eval(`!!document.querySelector('[role=menu]')`)) { await key('Escape'); await sleep(200); }
  }
}

/** A floating box (by selector) against a trigger box: inside the window, not clipped, not over the trigger, drawn in the shared layer (a child of body). */
const boxOf = (sel, trigger) => M.eval(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => __hv.vis(e) > 0.05); if (!el) return null; const r = el.getBoundingClientRect(); const t = ${JSON.stringify(trigger ?? null)};
  let clipped = null; for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) { const s = getComputedStyle(a); if (/(hidden|clip|auto|scroll)/.test(s.overflowX + s.overflowY)) { const q = a.getBoundingClientRect(); if (r.left < q.left - 0.5 || r.right > q.right + 0.5 || r.top < q.top - 0.5 || r.bottom > q.bottom + 0.5) { clipped = a.tagName; break; } } }
  let layer = el; while (layer.parentElement && layer.parentElement !== document.body) layer = layer.parentElement;
  const over = t ? Math.max(0, Math.min(r.right, t.right) - Math.max(r.left, t.left)) * Math.max(0, Math.min(r.bottom, t.bottom) - Math.max(r.top, t.top)) : 0;
  return { box: [r.left, r.top, r.right, r.bottom].map(Math.round), inWin: r.left >= 0 && r.top >= 0 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5, clipped, inLayer: layer.parentElement === document.body, z: getComputedStyle(layer).zIndex, over: Math.round(over) };
})()`);
const checkBox = (name, b, { trigger = true } = {}) => {
  check(`${name}: shown`, !!b, b);
  if (!b) return;
  check(`${name}: fully inside the window`, b.inWin, b);
  check(`${name}: in the shared floating layer, not clipped by an ancestor`, b.inLayer && b.clipped === null, b);
  if (trigger) check(`${name}: does not cover what opened it`, b.over === 0, b);
};
const tab = async () => { await M.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 }); await M.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 }); };
const shift = async () => { await M.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Shift', code: 'ShiftLeft' }); await M.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Shift', code: 'ShiftLeft' }); };

/**
 * Lead review of #1296 (1): a link in running text shows a floating bar under its end (address, Open outside, Copy) after ~150 ms or on
 * keyboard focus; a transparent bridge joins them. Walk from the link's words to "Open outside": at every step the pointer is on the link
 * or the bar (bridge included) and the bar stays; the paragraph never moves; leave delay; keyboard; inside the window low in the transcript.
 */
async function probeLinkBar(kind, tag) {
  const N = `${tag} chat link bar (${kind} link)`;
  const linkSel = kind === 'web' ? '[role=log] p a[data-web-link]:not([data-code-link])' : '[role=log] p a[data-file-link]:not([data-code-link])';
  const L = await M.eval(`(() => { const a = document.querySelector(${JSON.stringify(linkSel)}); if (!a) return null; a.scrollIntoView({ block: 'center' }); const r = [...a.getClientRects()].at(-1); const p = a.closest('p');
    window.__hvWords = () => { const out = []; const w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT); for (let t = w.nextNode(); t; t = w.nextNode()) { const g = document.createRange(); g.selectNodeContents(t); for (const q of g.getClientRects()) out.push([q.left, q.top, q.right].map(Math.round).join(',')); } return out.join(' '); };
    window.__hvLink = a; return { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2, box: { left: r.left, top: r.top, right: r.right, bottom: r.bottom } }; })()`);
  if (!L) { MISSING.push({ name: N, why: 'no link' }); return; }
  await move(2, 2); await sleep(500);
  const rest = await M.eval('__hvWords()');
  await move(L.x, L.y); await sleep(70);
  const early = await M.eval(`!!document.querySelector('[data-link-bar]')`);
  await sleep(330);
  const bar = await M.eval(`(() => { const b = document.querySelector('[data-link-bar]'); if (!b) return null; const o = b.querySelector('button[data-other-way]') ?? b.querySelector('button'); const r = o.getBoundingClientRect(); return { cx: (r.left + r.right) / 2, cy: (r.top + r.bottom) / 2, w: r.width, h: r.height, side: b.dataset.side, tip: b.querySelector('[data-link-tip]')?.innerText ?? '', buttons: [...b.querySelectorAll('button')].map((x) => x.innerText.trim()) }; })()`);
  check(`${N}: waits a moment (not shown 70 ms in), then shows the bar under the link`, !early && !!bar, { early, bar });
  if (!bar) return;
  check(`${N}: the bar reads the address or path, then the other way and Copy`, bar.tip.length > 0 && bar.buttons.length === 2 && /^Copy/.test(bar.buttons[1] ?? ''), bar);
  const shown = await M.eval('__hvWords()');
  check(`${N}: (v) the paragraph does not move when the bar appears`, shown === rest, shown === rest ? undefined : { rest: rest.slice(0, 120), shown: shown.slice(0, 120) });
  checkBox(`${N}: the bar`, await boxOf('[data-link-bar]', L.box));
  const steps = Math.max(14, Math.ceil(Math.hypot(bar.cx - L.x, bar.cy - L.y) / 1.5)); const bad = [];
  for (let k = 1; k <= steps; k += 1) {
    const x = L.x + ((bar.cx - L.x) * k) / steps; const y = L.y + ((bar.cy - L.y) * k) / steps;
    await move(x, y); await sleep(4);
    const st = await M.eval(`(() => { const e = document.elementFromPoint(${x}, ${y}); const b = document.querySelector('[data-link-bar]'); return { on: !!e && (window.__hvLink.contains(e) || (!!b && b.contains(e))), bar: !!b && !b.hasAttribute('data-closing'), at: e ? e.tagName : null }; })()`);
    if (!st.on || !st.bar) bad.push({ k, x: Math.round(x), y: Math.round(y), ...st });
  }
  check(`${N}: (i) the pointer stays on the link or the bar (bridge included) all the way to Open outside`, bad.length === 0, bad.slice(0, 3));
  check(`${N}: (iv) hit area >= 24x24`, bar.w >= 23.5 && bar.h >= 23.5, { w: bar.w, h: bar.h });
  await move(2, 2); await sleep(45);
  const soon = await M.eval(`(() => { const b = document.querySelector('[data-link-bar]'); return !!b && !b.hasAttribute('data-closing'); })()`);
  await sleep(600);
  const gone = await M.eval(`!document.querySelector('[data-link-bar]')`);
  check(`${N}: (vii) hides after a short leave delay, not at once`, soon && gone, { at45ms: soon, goneAt645ms: gone });
  // The picture comes after the timing checks: capturing a hidden window drops hover, which would start the leave delay early.
  if (SHOTS && tag.startsWith('[2560') && kind === 'web') { await move(L.x, L.y); await sleep(450); await M.shot(join(OUT, `${PHASE}-chat-link-bar.png`)); await move(2, 2); await sleep(700); }
  await shift();
  await M.eval('window.__hvLink.focus()'); await sleep(250);
  const kb = await M.eval(`!!document.querySelector('[data-link-bar]')`);
  await tab(); await sleep(120);
  const inBar = await M.eval(`!!document.activeElement?.closest('[data-link-bar]')`);
  check(`${N}: (iii) keyboard focus on the link shows the bar and Tab enters it`, kb && inBar, { kb, inBar });
  await key('Escape'); await M.eval('document.activeElement?.blur?.()'); await sleep(400);
  // Low in the transcript, just above the message box: the bar flips above the link and stays inside the window.
  const low = await M.eval(`(() => { const a = window.__hvLink; const sc = [...document.querySelectorAll('*')].find((e) => e.contains(a) && e.scrollHeight > e.clientHeight + 50 && /(auto|scroll)/.test(getComputedStyle(e).overflowY)); const comp = document.querySelector('.composer-surface')?.getBoundingClientRect(); const limit = comp ? comp.top - 4 : innerHeight - 4; if (sc) sc.scrollTop -= (limit - 18) - [...a.getClientRects()].at(-1).bottom; const r = [...a.getClientRects()].at(-1); return { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2, bottom: r.bottom, limit, box: { left: r.left, top: r.top, right: r.right, bottom: r.bottom } }; })()`);
  await move(low.x, low.y); await sleep(450);
  const lowBar = await boxOf('[data-link-bar]', low.box);
  const side = await M.eval(`document.querySelector('[data-link-bar]')?.dataset.side ?? null`);
  check(`${N}: low in the transcript the bar is inside the window and off the link (side ${side})`, !!lowBar && lowBar.inWin && lowBar.over === 0, { lowBar, side, linkBottom: Math.round(low.bottom), roomEnds: Math.round(low.limit) });
  if (SHOTS && tag.startsWith('[2560') && kind === 'web') await M.shot(join(OUT, `${PHASE}-chat-link-bar-low.png`));
  await move(2, 2); await sleep(700);
}

/** Lead review (3): the composer's / and @ menus are in the shared layer, inside the window, above the message box (the window's bottom edge). */
async function probeComposerMenus(tag) {
  for (const ch of ['/', '@']) {
    await M.eval(`(() => { const t = document.querySelector('.composer-surface textarea'); t.focus(); t.select?.(); return !!t; })()`);
    await M.send('Input.insertText', { text: ch }); await sleep(700);
    const comp = await M.eval(`(() => { const r = document.querySelector('.composer-surface').getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; })()`);
    checkBox(`${tag} composer ${ch} menu (window's bottom edge)`, await boxOf('[data-composer-menu]', comp));
    if (SHOTS && tag.startsWith('[2560') && ch === '/') await M.shot(join(OUT, `${PHASE}-composer-menu.png`));
    await M.eval(`(() => { const t = document.querySelector('.composer-surface textarea'); t.focus(); t.select(); return true; })()`);
    await M.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 }); await M.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
    await key('Escape'); await sleep(300);
  }
}

/** Lead review (4): a message's Edit (in its hover ⋯ menu; the old pencil button is not drawn anywhere) opens the editor. */
async function probeEdit(tag) {
  const p = await M.eval(`(() => { const b = [...document.querySelectorAll('[role=log] [data-testid=prompt-menu]')].at(-1); if (!b) return null; b.closest('[data-user-row]').scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); const u = b.closest('[data-user-row]').querySelector('[data-bubble]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, ux: u.left + 20, uy: u.top + u.height / 2 }; })()`);
  if (!p) { MISSING.push({ name: `${tag} edit`, why: 'no prompt menu' }); return; }
  await move(p.ux, p.uy); await sleep(250); await move(p.x, p.y); await sleep(80); await press(p.x, p.y);
  const item = await until('edit item', () => M.eval(`[...document.querySelectorAll('[role=menu] [role^=menuitem]')].find((i) => /^Edit/.test(i.innerText.trim()))?.innerText.trim() ?? null`), 3000).catch(() => null);
  if (item) await M.eval(`[...document.querySelectorAll('[role=menu] [role^=menuitem]')].find((i) => /^Edit/.test(i.innerText.trim())).click()`);
  const editing = await until('editor', () => M.eval(`!!document.querySelector('[role=log] [data-user-row] textarea')`), 3000).then(() => true, () => false);
  check(`${tag} your message: Edit is reached from its hover ⋯ menu and opens the editor`, !!item && editing, { item, editing });
  await key('Escape'); await sleep(300);
}

/** Lead review (4): a toast (closing a project shows the Undo notice) is inside the window and on the toast step of the z-order, above menus. */
async function probeToast(tag, otherProject) {
  await M.eval(`__idxTest.actions.closeProject(${JSON.stringify(otherProject)})`);
  await until('toast', () => M.eval(`!!document.querySelector('[data-kit=toast]')`), 4000).catch(() => null);
  await sleep(300);
  const t = await boxOf('[data-kit=toast]', null);
  checkBox(`${tag} toast (a project closed: the Undo notice)`, t, { trigger: false });
  const tz = await M.eval(`getComputedStyle(document.querySelector('[data-kit=toast]').closest('[data-toast-region]')).zIndex`);
  check(`${tag} toast: its region is on the toast step of the z-order (70, above menus at 60)`, Number(tz) === 70, { tz, t });
  if (SHOTS && tag.startsWith('[2560')) await M.shot(join(OUT, `${PHASE}-toast.png`));
  await openProject(M, otherProject);
  await M.eval(`[...document.querySelectorAll('[data-kit=toast] button')].forEach((b) => /close|dismiss/i.test(b.getAttribute('aria-label') ?? '') && b.click())`);
  await sleep(400);
}

/** Lead review (4): the Inbox's cards, live: two chats wait on a permission (the real driver on the fake claude CLI). */
async function probeInbox(tag) {
  await M.eval('__idxTest.actions.openHome()');
  const up = await until('needs cards', () => M.eval(`document.querySelectorAll('[data-row-menu]').length >= 2`), 20000).then(() => true, () => false);
  if (!up) { MISSING.push({ name: `${tag} inbox`, why: 'no cards' }); log('inbox text:', (await M.eval('document.body.innerText')).slice(0, 400)); return; }
  await quiet('inbox painted', () => M.eval(`[...document.querySelectorAll('[data-row-menu]')].map((n) => { const r = n.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; })`), { quietMs: 400 });
  for (const t of [
    { name: 'inbox card: ⋯ menu', ctrl: '[data-row-menu]', reveal: '[data-reveal-group]', menu: true, shot: 'inbox-card' },
    { name: 'approval card: Always allow and Deny with a note', ctrl: '[data-testid=approval-secondary]', reveal: '[data-reveal-group]' },
  ]) { try { await probe(t, tag); } catch (e) { check(`${tag} ${t.name}: probe ran`, false, String(e).slice(0, 300)); } await move(2, 2); await key('Escape'); await sleep(150); }
  const b = await M.eval(`(() => { const e = document.querySelector('[data-testid=allow-all-safe]'); if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, box: { left: r.left, top: r.top, right: r.right, bottom: r.bottom } }; })()`);
  if (!b) { MISSING.push({ name: `${tag} allow all safe`, why: 'no button (no safe request waiting)' }); }
  else {
    await move(b.x, b.y); await sleep(80); await press(b.x, b.y); await sleep(500);
    checkBox(`${tag} allow-all-safe confirmation (under its button, top right of the Inbox)`, await boxOf('[data-testid=allow-all-safe-confirm]', b.box));
    if (SHOTS && tag.startsWith('[2560')) await M.shot(join(OUT, `${PHASE}-allow-all.png`));
    await key('Escape'); await sleep(300);
  }
}

/** Lead review (2): re-measure the turn rhythm owner-measured on 21 Nov (an earlier answer's last words to the next message) and the code block's header. */
async function measureRhythm(tag) {
  const m = await M.eval(`(() => { const ans = [...document.querySelectorAll('[role=log] [data-answer]')]; const out = []; for (const a of ans.slice(1, 4)) { const words = [...a.querySelectorAll('p')].at(-1); const next = [...document.querySelectorAll('[role=log] [data-user-row]')].find((u) => u.getBoundingClientRect().top > a.getBoundingClientRect().bottom - 1); if (!words || !next) continue; out.push(Math.round(next.querySelector('[data-bubble]').getBoundingClientRect().top - words.getBoundingClientRect().bottom)); } const cb = document.querySelector('[role=log] [data-testid=code-block]'); const h = cb?.querySelector('[data-code-header]')?.getBoundingClientRect(); const first = cb?.querySelector('.line, code')?.getBoundingClientRect(); return { answerToNext: out, codeHeader: h ? Math.round(h.height) : null, codeBlock: cb ? Math.round(cb.getBoundingClientRect().height) : null, headerAboveCode: h && first ? first.top >= h.bottom - 0.5 : null }; })()`);
  log(`${tag} rhythm:`, JSON.stringify(m));
  RHYTHM[tag] = m;
  check(`${tag} code block: the header strip sits above the code (never on its first line)`, m.headerAboveCode === true, m);
}

/** Two web links clicked for real (links open in the built-in browser): the panel then has a tab in front and one behind. */
async function openBrowserTabs() {
  if (await M.eval(`document.querySelectorAll('button[role=tab][data-tab-id]').length >= 2`)) return;
  for (const i of [0, 1]) {
    const p = await M.eval(`(() => { const a = [...document.querySelectorAll('[role=log] a[data-web-link]:not([data-code-link])')][${i}]; if (!a) return null; a.scrollIntoView({ block: 'center' }); const r = a.getClientRects()[0]; return { x: r.left + Math.min(r.width / 2, 30), y: r.top + r.height / 2 }; })()`);
    if (!p) continue;
    await move(p.x, p.y); await sleep(80); await press(p.x, p.y); await sleep(900);
  }
  await until('two browser tabs', () => M.eval(`document.querySelectorAll('button[role=tab][data-tab-id]').length >= 2`), 8000).catch(() => null);
  log('browser tabs:', await M.eval(`document.querySelectorAll('button[role=tab][data-tab-id]').length`));
}

async function floating(tag) {
  // Tooltips and menus from the real triggers nearest each edge.
  for (const edge of ['right', 'bottom', 'left', 'top']) {
    for (const kind of ['tooltip', 'menu']) {
      const cands = await hv(`__hv.nearEdge(${JSON.stringify(edge)}, ${JSON.stringify(kind)})`);
      let done = false;
      for (const c of cands) {
        await move(2, 2); await key('Escape'); await sleep(150);
        await move(c.cx, c.cy); await sleep(kind === 'tooltip' ? 900 : 80);
        if (kind === 'menu') { await press(c.cx, c.cy); await until('menu', () => M.eval(`!!document.querySelector('[role=menu]')`), 2500).catch(() => null); await sleep(250); }
        const ls = (await hv(`__hv.layers(${JSON.stringify(c.box)})`)).filter((l) => (kind === 'menu' ? l.role === 'menu' : l.role === 'tooltip'));
        if (ls.length === 0) continue;
        const l = ls[0];
        const name = `${tag} ${kind} at the ${edge} edge (${c.label}, ${c.dist}px from it)`;
        check(`${name}: fully inside the window`, l.inWin, l);
        check(`${name}: not clipped by a scrolling or overflow-hidden ancestor`, l.clipped === null, l);
        check(`${name}: does not cover its trigger`, l.overTrigger === 0, l);
        if (kind === 'tooltip') check(`${name}: a plain tip never blocks a click (pointer-events none)`, l.pe === 'none', l);
        if (SHOTS && tag.startsWith('[2560') && (edge === 'right' || edge === 'bottom')) {
          if (kind === 'tooltip') {
            // A hidden test window drops hover while it is captured: hold the tip open by keyboard focus (the kit shows it on focus).
            await move(2, 2); await sleep(200);
            await M.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Shift', code: 'ShiftLeft' }); await M.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Shift', code: 'ShiftLeft' });
            await hv(`__hv.focusBtn(${c.id})`); await sleep(400);
          }
          await M.shot(join(OUT, `${PHASE}-${kind}-${edge}-edge.png`));
          if (kind === 'tooltip') await hv('__hv.blur()');
        }
        done = true;
        break;
      }
      if (kind === 'menu') { await key('Escape'); await sleep(200); }
      if (!done) log(`note: no ${kind} trigger near the ${edge} edge`);
    }
  }
  await move(2, 2); await key('Escape'); await sleep(200);
  // A menu closes when its trigger scrolls away.
  await move(2, 2); await sleep(200);
  const pm = await M.eval(`(() => { const b = document.querySelector('[role=log] [data-testid=prompt-menu]'); if (!b) return null; b.closest('[role=log] > *, [data-row]')?.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); const u = b.parentElement.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, ux: u.right - 20, uy: u.top + u.height / 2 }; })()`);
  if (pm) {
    await move(pm.ux, pm.uy); await sleep(250); await move(pm.x, pm.y); await sleep(80); await press(pm.x, pm.y);
    const opened = await until('message menu', () => M.eval(`!!document.querySelector('[role=menu]')`), 3000).then(() => true, () => false);
    await M.eval(`(() => { const s = [...document.querySelectorAll('*')].find((e) => e.contains(document.querySelector('[role=log]')) && e.scrollHeight > e.clientHeight + 50 && /(auto|scroll)/.test(getComputedStyle(e).overflowY)); if (s) s.scrollTop = s.scrollTop > 2000 ? 0 : s.scrollHeight; })()`);
    await sleep(500);
    const still = await M.eval(`(() => { const m = document.querySelector('[role=menu]'); return !!m && __hv.vis(m) > 0.1; })()`);
    check(`${tag} a menu closes when its trigger scrolls away`, opened && !still, { opened, stillOpen: still });
    await key('Escape'); await sleep(200);
  }
}

let PHASE = process.env.PHASE ?? 'run';
const MISSING = [];
const RHYTHM = {};
try {
  step('first launch');
  run = await launch(DIR, PORTS);
  let host = await hostRpc(DIR);
  const proj = await host.call('project.createSandbox', { asProject: true, name: 'hover reach check' });
  const proj2 = await host.call('project.createSandbox', { asProject: true, name: 'second project' });
  host.close();
  await run.close(); run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);

  step('seed');
  const P = proj.path;
  mkdirSync(join(P, 'notes'), { recursive: true });
  writeFileSync(join(P, 'notes/README.md'), '# Notes\n');
  const answer = [
    'The page is at https://example.com/docs/getting-started and the notes are in `notes/README.md`.',
    '',
    '```ts',
    'export const answer = 42;',
    'console.log(answer);',
    '```',
    '',
    'See https://example.org/a/long/path/to/a/report for the rest.',
    '',
    `Logs are in ${join(DIR, 'home')} for now.`,
  ].join('\n');
  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const now = Date.now();
  const sess = (id, title, at) => db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at)
    VALUES (?, ?, 'personal', 'claude', ?, 'idle', NULL, ?, ?, ?)`).run(id, proj.id, title, at, at, at);
  sess('chat-h', 'Hover reach check', now - 1000);
  sess('chat-h2', 'A second chat with a fairly long title that runs on', now - 5000);
  const msg = (id, role, parts, ts) => db.prepare('INSERT INTO messages (id, session_id, role, parts, ts, parent_tool_use_id) VALUES (?, ?, ?, ?, ?, ?)').run(id, 'chat-h', role, JSON.stringify(parts), ts, null);
  let ts = now - 800000;
  msg('u1', 'user', [{ type: 'text', text: 'give me the links please' }], ts += 1000);
  msg('a1', 'assistant', [{ type: 'text', text: answer }], ts += 1000);
  for (let i = 0; i < 14; i += 1) {
    msg(`u-f${i}`, 'user', [{ type: 'text', text: `follow-up question number ${i + 1}` }], ts += 1000);
    msg(`a-f${i}`, 'assistant', [{ type: 'text', text: `Answer ${i + 1}. ${'A line of plain prose that fills the column so the transcript scrolls. '.repeat(3)}` }], ts += 1000);
  }
  msg('u2', 'user', [{ type: 'text', text: 'and the last link?' }], ts += 1000);
  msg('a2', 'assistant', [{ type: 'text', text: 'Here: https://example.net/last and that is all.' }], ts += 1000);
  db.close();

  step('relaunch');
  // The real Claude driver on the fake CLI that asks permission (`!cmd`): two chats wait on a request, so the Inbox has cards.
  const BIN = join(DIR, 'bin'); mkdirSync(BIN, { recursive: true });
  writeFileSync(join(BIN, 'claude'), `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live/fake-claude-perm.mjs'), 'utf8').replace(/^#!.*\n/, '')}`); chmodSync(join(BIN, 'claude'), 0o755);
  run = await launch(DIR, PORTS, { IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), FAKE_CLAUDE_LOG: join(DIR, 'claude.jsonl'), PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin`, IDX_EMPTY_CHAT_IDLE_MS: '120000' });
  {
    const h = await hostRpc(DIR);
    await until('host ready', () => h.call('host.ping', {}).then(() => true), 20000);
    for (const cmd of ['ls -la', 'cat notes/README.md']) {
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

  for (const [w, h] of SIZES) {
    const tag = `[${w}x${h}]`;
    step(`size ${tag}`);
    await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}}); __idxWindows.focus(${JSON.stringify(first.id)})`);
    await M.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
    await until('window laid out', () => M.eval(`document.documentElement.clientWidth >= ${w - 40}`), 8000).catch(() => null);
    await M.eval(`[...document.querySelectorAll('[data-project-row] button[aria-label^=Expand]')].forEach((b) => b.click())`);
    await until('chat rows', () => M.eval(`!!document.querySelector('[data-chat-row="chat-h"] button') && !!document.querySelector('[data-chat-row="chat-h2"]')`), 10000);
    await M.eval(`document.querySelector('[data-chat-row="chat-h"] button').click()`);
    await until('chat open', () => M.eval(`document.querySelector('[role=log]')?.innerText.includes('give me the links')`), 15000);
    await until('links resolved', () => M.eval(`document.querySelectorAll('[role=log] a[data-file-link]').length >= 1 && document.querySelectorAll('[role=log] a[data-web-link]').length >= 2`), 15000).catch(() => null);
    await sleep(600);
    await hv('true');
    for (const t of TARGETS) {
      if (process.env.ONLY && !t.name.includes(process.env.ONLY)) continue;
      if (t.owner) { MISSING.push({ name: `${tag} ${t.name}`, why: `owned by ${t.owner}` }); log('SKIP (owned elsewhere)', t.name, t.owner); continue; }
      if (t.pre === 'browserTabs') await openBrowserTabs();
      try { await probe(t, tag); } catch (e) { check(`${tag} ${t.name}: probe ran`, false, String(e).slice(0, 300)); }
      await move(2, 2); await key('Escape'); await sleep(100);
    }
    for (const [n, f] of [['link bar web', () => probeLinkBar('web', tag)], ['link bar file', () => probeLinkBar('file', tag)], ['rhythm', () => measureRhythm(tag)], ['edit', () => probeEdit(tag)], ['toast', () => probeToast(tag, proj2.id)], ['composer menus', () => probeComposerMenus(tag)]]) {
      try { await f(); } catch (e) { check(`${tag} ${n}: probe ran`, false, String(e).slice(0, 300)); }
      await move(2, 2); await key('Escape'); await sleep(150);
    }
    try { await floating(tag); } catch (e) { check(`${tag} floating layers: probe ran`, false, String(e).slice(0, 300)); }
    try { await probeInbox(tag); } catch (e) { check(`${tag} inbox: probe ran`, false, String(e).slice(0, 300)); }
    await M.eval(`document.querySelector('[data-chat-row="chat-h"] button')?.click()`); await sleep(800);
  }
  const guard = await run.screenGuard();
  check('screen guard: nothing reached the real screen', guard.dialogs.length === 0 && guard.visible.length === 0, guard);
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 700));
  if (run) log('app output tail:', run.output().slice(-1500));
} finally {
  if (run) await run.close();
  stop();
}
writeFileSync(join(OUT, `hover-reach-${PHASE}.json`), JSON.stringify({ checks: list, notOnScreen: MISSING, rhythm: RHYTHM }, null, 2));
const failed = list.filter((r) => !r.ok);
writeFileSync(join(OUT, `hover-reach-${PHASE}-failing.txt`), failed.map((r) => `FAIL ${r.name}  ${JSON.stringify(r.detail ?? '').slice(0, 240)}`).join('\n') + '\n');
log(`${list.length - failed.length}/${list.length} passed. Results in ${OUT}`);
process.exit(failed.length === 0 && list.length > 0 ? 0 : 1);

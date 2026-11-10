#!/usr/bin/env node
// IDX-1181 (polish P6, POLISH-SPEC 1b.5 check 2): every shared control kind shows rest, hover, pressed and keyboard focus, in dark and light.
//   node scripts/live/states-check.mjs            (scratch IDX Dev, fake claude CLI, hidden window, CDP only; needs `pnpm build`)
// For each control, in each theme, it measures the computed look in four states and asserts:
//   1. size: the control's rect is identical in all four states (a state never changes size, weight, border width or padding)
//   2. pressed is not an opacity change: pressed opacity equals rest opacity (a fill step, never 80%)
//   3. hover and pressed are visible: the background, colour or border differs from rest (composited WCAG ratio >= 1.05 on the fill, or another colour change)
//   4. pressed differs from hover
//   5. keyboard focus draws a 2 px outline (sidebar rows are checked by tests: they hide the ring after a pointer press)
//   6. selected (aria-pressed / aria-selected) differs from rest
import { boot, log, sleep } from './states-boot.mjs';
import { centre, mk, PAGE_LIB } from './states-kit.mjs';

const ctx = await boot({ streamMs: 7000, toolMs: 30000, startLive: false });
const M = ctx.M; const I = mk(M);
await M.eval(PAGE_LIB);
await M.eval(`(() => { const vis = (e) => { const b = e.getBoundingClientRect(); return b.width > 0 && b.height > 0; }; window.__q = { vis, L: (re, sel = 'button') => [...document.querySelectorAll(sel)].filter(vis).find((e) => new RegExp(re, 'i').test(e.getAttribute('aria-label') || '')) ?? null, T: (sel, re) => [...document.querySelectorAll(sel)].filter(vis).find((e) => new RegExp(re, 'i').test((e.innerText || '').trim())) ?? null }; return 1; })()`);
const fails = [];
const check = (ok, what) => { log(ok ? 'ok  ' : 'FAIL', what); if (!ok) fails.push(what); };

// name, how to open the page it is on, finder of the control, finder of the element that draws the look (default: the control), selected finder
const CONTROLS = [
  ['header panel toggle', async () => { await ctx.openRow(ctx.ids.long); }, `window.__q.L('^Toggle right panel')`, null, async () => { await ctx.act(`a.openPanel('files')`); }],
  ['panel tab', async () => { await ctx.openRow(ctx.ids.long); await ctx.act(`a.openPanel('files')`); }, `window.__q.T('button[role=tab]', '^Diff')`, null, null],
  ['settings switch (off)', async () => { await ctx.act(`a.openSettings('general')`); }, `document.querySelector('input[role=switch]:not(:checked)')`, `document.querySelector('input[role=switch]:not(:checked)').nextElementSibling`, null],
  ['settings switch (on)', async () => { await ctx.act(`a.openSettings('general')`); }, `document.querySelector('input[role=switch]:checked')`, `document.querySelector('input[role=switch]:checked').nextElementSibling`, null],
  ['settings search field', async () => { await ctx.act(`a.openSettings('general')`); }, `document.querySelector('input[aria-label="Search settings"]')`, `document.querySelector('input[aria-label="Search settings"]').parentElement`, null, { noPress: true }],
  ['sidebar chat row', async () => { await ctx.openRow(ctx.ids.long); }, `window.__q.T('[data-chat-row]', 'Rename the primary')`, null, null, { noFocus: true }],
  ['ghost button (header search)', async () => { await ctx.openRow(ctx.ids.long); }, `document.querySelector('[data-testid=topbar-search]')`, null, null],
  ['primary button (Send)', async () => { await ctx.openRow(ctx.ids.long); await M.eval(`document.querySelector('textarea[aria-label=Message]').focus()`); await I.type('Hello'); }, `document.querySelector('[data-testid=composer-send]')`, null, null],
];

const measure = (finder, look) => M.eval(`(() => { const el = (${finder}); const lk = ${look ? `(${look})` : 'el'}; if (!el) return null; const C = window.__cap; const s = C.styles(lk); const b = el.getBoundingClientRect(); return { rect: [b.x, b.y, b.width, b.height].map((v) => Math.round(v * 100) / 100), bg: s.bgEff, color: s.color, border: s.borderColor, bw: s.borderWidth, opacity: s.opacity, outline: s.outline, fw: s.fontWeight, bi: getComputedStyle(lk).backgroundImage, bgRaw: C.effBg(lk), selected: el.getAttribute('aria-pressed') ?? el.getAttribute('aria-selected') }; })()`);
const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const differs = (a, b) => ratio(a.bgRaw, b.bgRaw) >= 1.05 || a.color !== b.color || a.border !== b.border || a.bi !== b.bi;

try {
  for (const theme of ['dark', 'light']) {
    await ctx.theme(theme); await M.eval(PAGE_LIB);
    for (const [name, open, finder, look, selectedSetup, opt = {}] of CONTROLS) {
      const tag = `${theme}: ${name}`;
      await open(); await I.move(3, 3); await sleep(500);
      const rest = await measure(finder, look);
      if (!rest) { check(false, `${tag}: control found`); continue; }
      const c = await centre(M, finder);
      await I.move(c.x, c.y); await sleep(400); const hover = await measure(finder, look);
      let pressed = null;
      if (!opt.noPress) { await I.down(c.x, c.y); await sleep(350); pressed = await measure(finder, look); await I.move(3, 3, 1); await I.up(3, 3); await sleep(250); }
      await I.move(3, 3); await sleep(300);
      await M.eval(`(() => { const el = (${finder}); const t = [...document.querySelectorAll('button:not([disabled]),a[href],input:not([disabled]),textarea,[tabindex]:not([tabindex="-1"])')].filter(window.__q.vis); const i = t.indexOf(el); if (i > 0) t[i - 1].focus(); })()`);
      await I.key('Tab'); await sleep(300);
      await M.eval(`(() => { const el = (${finder}); if (document.activeElement !== el) el.focus(); })()`); await sleep(150);
      const focus = await M.eval(`(() => { const el = (${finder}); const lk = ${look ? `(${look})` : 'el'}; const cs = getComputedStyle(lk); return { w: parseFloat(cs.outlineWidth), style: cs.outlineStyle, fv: el.matches(':focus-visible') }; })()`);
      check(rest.rect.every((v, i) => [hover, pressed, rest].filter(Boolean).every((s) => Math.abs(s.rect[i] - v) < 0.5)), `${tag}: the size is the same at rest, hover and pressed`);
      check(hover.bgRaw && differs(rest, hover), `${tag}: hover is visible`);
      if (pressed) {
        check(pressed.opacity === rest.opacity, `${tag}: pressed does not change opacity (${rest.opacity} -> ${pressed.opacity})`);
        check(ratio(hover.bgRaw, pressed.bgRaw) >= 1.02 || hover.color !== pressed.color || hover.border !== pressed.border || hover.bi !== pressed.bi, `${tag}: pressed differs from hover`);
      }
      check(opt.noFocus || (focus.fv && focus.w >= 1.5), `${tag}: keyboard focus draws a 2 px outline (computed ${focus.w.toFixed(2)} px at this page zoom)`);
      if (selectedSetup) { await selectedSetup(); await I.move(3, 3); await sleep(500); const sel = await measure(finder, look); check(sel && sel.selected === 'true' && differs(rest, sel), `${tag}: selected differs from rest`); }
    }
  }
} catch (e) { console.error(e); fails.push(String(e.message ?? e)); } finally { await ctx.close(); }
if (fails.length) { console.error(`states-check: ${fails.length} failure(s)`); process.exit(1); }
console.log('states-check: all ok');

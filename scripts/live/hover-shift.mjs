#!/usr/bin/env node
// Ticket 1175 (polish P0, R7 states + R12 focus): in a hidden scratch IDX (fake driver, scratch data, CDP only) mount the component gallery and, for every
// kind, force hover, pressed and keyboard focus and assert: (1) nothing moves: every rect in the cell is unchanged (0 px); (2) a fill-less control's hover /
// pressed / selected background is exactly the overlay token (--idx-overlay-hover / -pressed / -selected, read from the page); (3) the focus ring is
// `2px solid var(--idx-focus)` with an offset of 2 or -2 px.   IDX_WT=<worktree> node scripts/live/hover-shift.mjs
// Exit 1 on any FAIL. Against an older worktree (the base) it reports FAILs where the old components differ; it does not crash.
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cellSel, forceState, KINDS, mountGallery, statesFor, unmountGallery } from './lib-gallery.mjs';

const WT = process.env.IDX_WT ?? new URL('../..', import.meta.url).pathname;
const { launch, livePorts, log, rendererFor, results, sleep, stallWatch, until } = await import(`${WT}/scripts/live/lib.mjs`);

const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-hover-shift-')));
const PORTS = await livePorts(['cdp', 'inspector']);
const { list, check } = results();
let run = null;
const stop = stallWatch(180000, async () => { await run?.close(); });
log(`worktree ${WT}`);
run = await launch(DIR, PORTS, { IDX_FAKE_DRIVER: '1' });
try {
  const first = await until('window', async () => (await run.main.eval('__idxWindows.list()'))[0], 60000);
  const C = await rendererFor(PORTS, first.id);
  await until('app', () => C.eval('!!window.__idxTest'), 60000);
  await sleep(600);
  await C.eval(`[...document.querySelectorAll('[role=dialog] button')].find((b) => /Skip for now|Not now|Close/.test(b.innerText))?.click(); 0`);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:2560,height:1440})`);
  await C.send('Emulation.setDeviceMetricsOverride', { width: 2560, height: 1440, deviceScaleFactor: 1, mobile: false });
  await sleep(400);

  const themes = (process.env.THEMES ?? 'light,dark').split(',');
  for (const theme of themes) {
    await C.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
    await C.eval(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}; try { localStorage.setItem('idx-theme', ${JSON.stringify(theme)}); } catch {} 0`);
    await sleep(300);
    if (process.env.GALLERY_SHOT) { // GALLERY_SHOT=<dir>: one screenshot per theme at 2560x1440, device scale 2, every state held on its cell
      await C.send('Emulation.setDeviceMetricsOverride', { width: 2560, height: 1440, deviceScaleFactor: 2, mobile: false });
      await mountGallery(C);
      await sleep(300);
      const png = await C.send('Page.captureScreenshot', { format: 'png' });
      mkdirSync(process.env.GALLERY_SHOT, { recursive: true });
      writeFileSync(join(process.env.GALLERY_SHOT, `gallery-${theme}.png`), Buffer.from(png.data, 'base64'));
      await unmountGallery(C);
      await C.send('Emulation.setDeviceMetricsOverride', { width: 2560, height: 1440, deviceScaleFactor: 1, mobile: false });
    }
    const m = await mountGallery(C, { apply: false });
    log(`gallery ${theme}: ${m.cells} cells, ${m.rows} rows, bundle ${m.bundle.cached ? 'cached' : 'built'}`);
    const T = (s) => `[${theme}] ${s}`;

    // token values as the page computes them
    const tok = await C.eval(`(() => {
      const probe = (css, prop) => { const e = document.createElement('div'); e.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;' + css; document.body.appendChild(e); const v = getComputedStyle(e)[prop]; e.remove(); return v; };
      const root = getComputedStyle(document.documentElement);
      const out = {};
      for (const n of ['hover', 'pressed', 'selected']) {
        out[n] = { defined: root.getPropertyValue('--idx-overlay-' + n).trim() !== '', color: probe('background-color: var(--idx-overlay-' + n + ')', 'backgroundColor'), image: probe('background-image: linear-gradient(var(--idx-overlay-' + n + '), var(--idx-overlay-' + n + '))', 'backgroundImage') };
      }
      out.focus = { defined: root.getPropertyValue('--idx-focus').trim() !== '', color: probe('outline: 2px solid var(--idx-focus)', 'outlineColor'),
        raw: root.getPropertyValue('--idx-size-focus-ring').trim() + ' / ' + root.getPropertyValue('--idx-size-focus-offset').trim(),
        // the page may zoom (display size), so the expected widths are the tokens as the page resolves them, not a literal 2px
        width: probe('outline: var(--idx-size-focus-ring) solid red', 'outlineWidth'), offset: probe('outline: 1px solid red; outline-offset: var(--idx-size-focus-offset)', 'outlineOffset') };
      return out;
    })()`);
    for (const n of ['hover', 'pressed', 'selected']) check(T(`token --idx-overlay-${n} is defined`), tok[n].defined, tok[n].color);
    check(T('token --idx-focus is defined'), tok.focus.defined, tok.focus.color);
    check(T('focus ring tokens are 2px / 2px'), tok.focus.raw === '2px / 2px', { raw: tok.focus.raw, resolved: `${tok.focus.width} / ${tok.focus.offset}` });

    const snap = (cell) => C.eval(`(() => {
      const c = document.querySelector(${JSON.stringify(cell)});
      if (!c) return null;
      return [c, ...c.querySelectorAll('*')].map((e) => { const r = e.getBoundingClientRect(); return [e.tagName, +r.x.toFixed(3), +r.y.toFixed(3), +r.width.toFixed(3), +r.height.toFixed(3)]; });
    })()`);
    const style = (sel, props) => C.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const s = getComputedStyle(e); return ${JSON.stringify(props)}.reduce((o, p) => (o[p] = s[p], o), {}); })()`);
    const settle = () => C.eval('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))');
    const maxDelta = (a, b) => {
      if (!a || !b) return { max: Infinity, why: 'cell missing' };
      if (a.length !== b.length) return { max: Infinity, why: `child count ${a.length} -> ${b.length}` };
      let max = 0; let at = '';
      a.forEach((r, i) => { for (let k = 1; k <= 4; k++) { const d = Math.abs(r[k] - b[i][k]); if (d > max) { max = d; at = `${r[0].toLowerCase()}#${i} ${['x', 'y', 'w', 'h'][k - 1]}`; } } });
      return { max: +max.toFixed(3), why: at };
    };

    for (const [kind, k] of Object.entries(KINDS)) {
      if (!k.hover && !k.focus) continue;
      const rest = cellSel(kind, 'rest');
      const hov = cellSel(kind, 'rest', k.hover);
      const foc = cellSel(kind, 'rest', k.focus);
      const ring = cellSel(kind, 'rest', k.ring ?? k.focus);
      try {
        // 1. geometry
        const before = await snap(rest);
        const deltas = {};
        for (const [name, sel, states] of [['hover', hov, statesFor('hover')], ['pressed', hov, statesFor('pressed')], ['focus', foc, statesFor('focus')]]) {
          await forceState(C, sel, states); await settle();
          deltas[name] = maxDelta(before, await snap(rest));
          await forceState(C, sel, []);
        }
        const worst = Object.entries(deltas).filter(([, d]) => d.max > 0.01);
        check(T(`${kind}: nothing moves on hover / pressed / focus`), worst.length === 0, Object.fromEntries(Object.entries(deltas).map(([n, d]) => [n, d.max === 0 ? '0px' : `${d.max}px at ${d.why}`])));

        // 2. state fills: the overlay tokens
        if (k.fill && (k.fillless || k.layered)) {
          for (const [name, tk] of [['hover', 'hover'], ['pressed', 'pressed']]) {
            await forceState(C, hov, statesFor(name)); await settle();
            const s = await style(cellSel(kind, 'rest', k.fill), ['backgroundColor', 'backgroundImage']);
            await forceState(C, hov, []);
            const want = k.layered ? tok[tk].image : tok[tk].color;
            const got = k.layered ? s?.backgroundImage : s?.backgroundColor;
            check(T(`${kind}: ${name} fill is --idx-overlay-${tk}${k.layered ? ' (layered over the rest fill)' : ''}`), !!s && got === want, { got, want });
          }
        }
        const selSel = k.fillSelected ? cellSel(kind, 'selected', k.fillSelected) : k.states.includes('selected') && k.fillless && k.fill ? cellSel(kind, 'selected', k.fill) : null;
        if (selSel) {
          const s = await style(selSel, ['backgroundColor']);
          check(T(`${kind}: selected fill is --idx-overlay-selected`), s?.backgroundColor === tok.selected.color, { got: s?.backgroundColor, want: tok.selected.color });
        }

        // 3. the focus ring
        if (!k.noRing) {
          await forceState(C, foc, statesFor('focus')); await settle();
          const s = await style(ring, ['outlineStyle', 'outlineWidth', 'outlineColor', 'outlineOffset']);
          await forceState(C, foc, []);
          const near = (a, b) => Math.abs(parseFloat(a) - parseFloat(b)) < 0.01;
          const ok = !!s && s.outlineStyle === 'solid' && near(s.outlineWidth, tok.focus.width) && s.outlineColor === tok.focus.color && near(Math.abs(parseFloat(s.outlineOffset)), parseFloat(tok.focus.offset));
          check(T(`${kind}: focus ring is 2px solid --idx-focus, offset 2px (outside) or -2px (inside)`), ok, s ? { ...s, want: `${tok.focus.width} solid ${tok.focus.color}, offset +-${tok.focus.offset}` } : 'ring element not found');
        }
      } catch (e) {
        check(T(`${kind}: ran`), false, String(e.message ?? e).slice(0, 200));
      }
    }
    await unmountGallery(C);
  }
} catch (e) {
  check('hover-shift ran to the end', false, String(e.stack ?? e).slice(0, 400));
} finally {
  stop();
  await run?.close();
}
const failed = list.filter((r) => !r.ok);
console.log(`hover-shift: ${list.length - failed.length} PASS, ${failed.length} FAIL (worktree ${WT})`);
for (const f of failed) console.log(`  FAIL ${f.name} ${JSON.stringify(f.detail ?? '').slice(0, 260)}`);
process.exit(failed.length ? 1 : 0);

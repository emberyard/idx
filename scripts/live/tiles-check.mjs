#!/usr/bin/env node
// Project tiles live check (IDX-519, Labs "Several projects in one window"): run before a release that touches the window shell, the top bar or tiles, after `pnpm build`.
//
//   node scripts/live/tiles-check.mjs [outDir]      (pnpm live:tiles; run it as scripts/live/live-lock.sh tiles pnpm live:tiles)
//
// Hidden scratch IDX Dev (fake driver, scratch data dir and HOME, CDP only; never the user's data or screen). Three fake projects open as tabs.
//   switch Off: no tiles button; switch On over the host: the button shows at once, no restart;
//   at 1440 and 3840 wide (CDP viewport override): 3 tiles in ONE row of 3 columns, each tile at least 420 px wide, nothing outside the board,
//   exactly one focused tile; Glance / Compact / Full buttons change a tile's density; Full on the focused tile hosts the live chat (composer);
//   Option+Arrow on a header reorders; a relaunch restores order, density and focus; taking a tile off keeps its project open.
// It never signs in, starts a real CLI or touches the real screen.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hostRpc, launch, log, rendererFor, results, sleep, until, livePorts } from './lib.mjs';

const OUT = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? join(tmpdir(), 'idx-tiles-shots');
const DIR = mkdtempSync(join(tmpdir(), 'idx-tiles-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const LAB = 'windows.project-tiles';
const NAMES = ['tile-alpha', 'tile-beta', 'tile-gamma'];
const { list, check } = results();
let run;

async function seed() {
  run = await launch(DIR, PORTS);
  const host = await hostRpc(DIR);
  const ids = [];
  for (const n of NAMES) {
    const path = join(DIR, 'projects', n);
    mkdirSync(path, { recursive: true });
    ids.push((await host.call('project.create', { path })).id);
  }
  host.close();
  await run.close();
  run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);
  return ids;
}
const open = async (ids) => {
  run = await launch(DIR, PORTS);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const C = await rendererFor(PORTS, first.id);
  await until('shell', () => C.eval(`!!document.querySelector('[role=tablist]') || !!document.querySelector('nav[aria-label=Sidebar]')`), 30000);
  await sleep(1000);
  await C.eval(`[...document.querySelectorAll('[role=dialog] button')].find((b) => /^Skip for now/.test(b.innerText))?.click()`);
  await C.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => undefined);
  for (const id of ids) await C.eval(`window.__idxTest.actions.openProject(${JSON.stringify(id)})`);
  await until('tabs', () => C.eval(`document.querySelectorAll('[role=tablist][aria-label=Projects] [role=tab]').length >= ${ids.length}`), 15000);
  await sleep(500);
  return { first, C };
};
const size = (C, w, h) => C.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
const toggle = (C) => C.eval(`document.querySelector('[data-tiles-toggle]')?.click() ?? null`);
const board = (C) => C.eval(`(() => {
  const b = document.querySelector('[data-tiles-board]'); if (!b) return null;
  const br = b.getBoundingClientRect();
  const tiles = [...b.querySelectorAll('[data-tile]')].map((t) => { const r = t.getBoundingClientRect(); return { id: t.dataset.tile, name: t.getAttribute('aria-label'), x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), density: t.dataset.density, focused: t.dataset.focused === 'true' }; });
  return { cols: b.dataset.cols, count: b.dataset.count, box: { l: Math.round(br.left), t: Math.round(br.top), r: Math.round(br.right), b: Math.round(br.bottom) }, tiles, pageScroll: document.documentElement.scrollWidth > innerWidth + 1 };
})()`);
const waitBoard = (C) => until('tiles board', () => C.eval(`document.querySelectorAll('[data-tile]').length >= 3`), 8000);
const layoutAt = async (C, w, h) => {
  await size(C, w, h);
  await sleep(700);
  const b = await board(C);
  const row = new Set(b.tiles.map((t) => t.y)).size === 1;
  check(`${w}: three tiles, one row of ${b.cols} columns, each at least 420 px wide`, b.tiles.length === 3 && b.cols === '3' && row && b.tiles.every((t) => t.w >= 420), b);
  check(`${w}: every tile is inside the board and the page does not scroll sideways`, b.tiles.every((t) => t.x >= b.box.l - 1 && t.x + t.w <= b.box.r + 1 && t.y >= b.box.t - 1 && t.y + t.h <= b.box.b + 1) && !b.pageScroll, b);
  check(`${w}: exactly one tile is focused`, b.tiles.filter((t) => t.focused).length === 1, b.tiles);
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, `tiles-${w}.png`), Buffer.from((await C.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  return b;
};

try {
  const ids = await seed();
  let { first, C } = await open(ids);
  const host = await hostRpc(DIR);
  await host.call('labs.set', { id: LAB, state: 'off' });
  await sleep(600);
  check('switch Off: no tiles button in the top bar', (await C.eval(`!!document.querySelector('[data-tiles-toggle]')`)) === false);

  await host.call('labs.set', { id: LAB, state: 'on' });
  await until('tiles button', () => C.eval(`!!document.querySelector('[data-tiles-toggle]')`), 8000).then(() => check('switch On over the host: the button shows at once, no restart', true), () => check('switch On over the host: the button shows at once, no restart', false));

  await toggle(C);
  await waitBoard(C);
  let b = await layoutAt(C, 1440, 900);
  b = await layoutAt(C, 3840, 2160);

  // density
  const second = b.tiles[1].id;
  await C.eval(`document.querySelector('[data-tile="${second}"] [data-density-option=glance]').click()`);
  await sleep(300);
  check('Glance changes that tile only', (await board(C)).tiles.map((t) => t.density).join() === 'compact,glance,compact', (await board(C)).tiles);
  await C.eval(`document.querySelector('[data-tile="${b.tiles[0].id}"] [data-density-option=full]').click()`);
  await sleep(800);
  check('Full on the focused tile hosts the live chat (a message box)', await C.eval(`!!document.querySelector('[data-tile="${b.tiles[0].id}"] textarea, [data-tile="${b.tiles[0].id}"] [contenteditable=true]')`));

  // reorder with Option+Arrow, then a relaunch restores it
  await C.eval(`document.querySelector('[data-tile="${b.tiles[0].id}"] [data-tile-header]').focus()`);
  await C.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39, modifiers: 1 });
  await C.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39, modifiers: 1 });
  await sleep(400);
  const moved = await board(C);
  check('Option+Right on a header moves the tile one place', moved.tiles[1].id === b.tiles[0].id, moved.tiles.map((t) => t.id));
  const before = moved.tiles.map((t) => `${t.id}:${t.density}${t.focused ? '*' : ''}`).join();

  host.close();
  await run.close();
  run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);
  ({ first, C } = await open(ids));
  await toggle(C);
  await waitBoard(C);
  const after = (await board(C)).tiles.map((t) => `${t.id}:${t.density}${t.focused ? '*' : ''}`).join();
  check('a relaunch restores the order, the densities and the focus of this window', before === after, { before, after });

  // taking a tile off keeps the project open
  await C.eval(`document.querySelector('[data-tile] button[aria-label^="Take "]').click()`);
  await sleep(300);
  check('taking a tile off leaves two tiles and the project still open as a tab', (await board(C)).tiles.length === 2 && (await C.eval(`document.querySelectorAll('[role=tablist][aria-label=Projects] [role=tab]').length`)) >= 3);
  await size(C, 0, 0).catch(() => undefined);
  log(`pictures in ${OUT}`);
} catch (err) {
  check('script ran to the end', false, String(err.stack ?? err).slice(0, 600));
} finally {
  await run?.close().catch(() => undefined);
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? `ALL ${list.length} CHECKS PASSED` : `${failed.length} of ${list.length} FAILED`);
  process.exit(failed.length === 0 ? 0 : 1);
}

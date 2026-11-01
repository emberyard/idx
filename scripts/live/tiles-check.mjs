#!/usr/bin/env node
// Project tiles live check (IDX-519, several projects in one window, always on): run before a release that touches the window shell, the top bar or tiles, after `pnpm build`.
//
//   node scripts/live/tiles-check.mjs [outDir]      (pnpm live:tiles; run it as scripts/live/live-lock.sh tiles pnpm live:tiles)
//
// Hidden scratch IDX Dev (fake driver, scratch data dir and HOME, CDP only; never the user's data or screen). Three fake projects open as tabs.
//   the tiles button is there with no Labs switch; 
//   at 1440 and 3840 wide (CDP viewport override): 3 tiles in ONE row of 3 columns, each tile at least 420 px wide, nothing outside the board,
//   exactly one focused tile; Glance is a status dot and one line (no stream); Compact is the last lines, read only;
//   Full on the focused tile hosts the live chat; a Full tile that is not focused is paused;
//   two display slots of 3840x2160 keep their own order; density stays with the project;
//   a burst of deltas for a paused tile is dropped (cpu of that burst is measured with the same ps helper as the terminal perf check);
//   Option+Arrow on a header reorders; a relaunch restores order, density and focus; taking a tile off keeps its project open.
// It never signs in, starts a real CLI or touches the real screen.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hostRpc, launch, log, rendererFor, results, sleep, until, livePorts } from './lib.mjs';

const cpuSecs = (pid) => { try { const t = execFileSync('ps', ['-o', 'time=', '-p', String(pid)], { encoding: 'utf8' }).trim(); const [m, s] = t.split(':'); return Number(m) * 60 + Number(s); } catch { return 0; } };

const OUT = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? join(tmpdir(), 'idx-tiles-shots');
const DIR = mkdtempSync(join(tmpdir(), 'idx-tiles-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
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
  const labs = await host.call('labs.get', {});
  const row = (labs.features ?? []).find((f) => f.id === 'windows.project-tiles');
  check('the tiles switch is retired, so Settings cannot turn it off', row?.retired === true);
  check('the tiles button is in the top bar with no switch to flip', (await C.eval(`!!document.querySelector('[data-tiles-toggle]')`)) === true);

  await toggle(C);
  await waitBoard(C);
  let b = await layoutAt(C, 1440, 900);
  b = await layoutAt(C, 3840, 2160);

  // density
  const second = b.tiles[1].id;
  const focusedId = b.tiles.find((t) => t.focused).id;
  await C.eval(`window.__idxTest.setState((s) => ({ sessions: { ...s.sessions, 'tile-s': { id: 'tile-s', projectId: ${JSON.stringify(second)}, profileId: 'p', kind: 'claude', title: 'Notes', status: 'working', createdAt: 1, updatedAt: 2, lastEventAt: 2, pinned: false, archived: false, preview: 'alpha line\\nbeta line\\ngamma line' } }, activeSessionByProject: { ...s.activeSessionByProject, ${JSON.stringify(second)}: 'tile-s' } }))`);
  await sleep(200);
  await C.eval(`document.querySelector('[data-tile="${second}"] [data-density-option=glance]').click()`);
  await sleep(300);
  const glanced = await C.eval(`(() => { const t = document.querySelector('[data-tile="${second}"]'); return { density: t?.dataset.density, stream: t?.dataset.stream, dot: t?.querySelector('[data-status-dot]')?.getAttribute('data-status-dot'), line: t?.querySelector('[data-glance-line]')?.textContent, box: !!t?.querySelector('textarea, [contenteditable=true]') }; })()`);
  check('Glance is that tile only: a status dot, one line, and no stream', glanced.density === 'glance' && glanced.stream === 'off' && glanced.dot === 'working' && /alpha line/.test(glanced.line ?? '') && glanced.box === false, glanced);
  await C.eval(`document.querySelector('[data-tile="${second}"] [data-density-option=compact]').click()`);
  await sleep(200);
  const compact = await C.eval(`(() => { const t = document.querySelector('[data-tile="${second}"]'); const box = t?.querySelector('[data-compact-lines]'); return { stream: t?.dataset.stream, ro: box?.getAttribute('aria-readonly'), text: box?.textContent, live: !!t?.querySelector('textarea, [contenteditable=true]') }; })()`);
  check('Compact shows the last lines, read only, with no composer', compact.stream === 'readonly' && compact.ro === 'true' && /gamma line/.test(compact.text ?? '') && compact.live === false, compact);
  await C.eval(`document.querySelector('[data-tile="${second}"] [data-density-option=full]').click()`);
  await sleep(300);
  // Choosing Full focuses that tile, so the pause shows only after focus moves back.
  await C.eval(`document.querySelector('[data-tile="${focusedId}"] [data-density-option=full]').click()`);
  await sleep(800);
  check('Full on a tile that is not focused stays paused', await C.eval(`document.querySelector('[data-tile="${second}"]')?.dataset.stream === 'paused' && !document.querySelector('[data-tile="${second}"] textarea')`));
  check('Full on the focused tile hosts the live chat (a message box)', await C.eval(`document.querySelector('[data-tile="${focusedId}"]')?.dataset.stream === 'live' && !!document.querySelector('[data-tile="${focusedId}"] textarea, [data-tile="${focusedId}"] [contenteditable=true]')`));

  // Two 4K screens keep their own order. Density stays with the project.
  const orderA = (await board(C)).tiles.map((t) => t.id);
  await C.eval(`window.__idxTest.setTileDisplay({ id: 'screen-a', width: 3840, height: 2160 })`);
  await sleep(300);
  await C.eval(`document.querySelector('[data-tile-header]').focus()`);
  await C.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39, modifiers: 1 });
  await C.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39, modifiers: 1 });
  await sleep(300);
  const onA = (await board(C)).tiles.map((t) => t.id);
  await C.eval(`window.__idxTest.setTileDisplay({ id: 'screen-b', width: 3840, height: 2160 })`);
  await sleep(400);
  const onB = (await board(C)).tiles.map((t) => t.id);
  check('a second 4K screen keeps its own order', onB.join() === orderA.join() && onA.join() !== onB.join(), { onA, onB });
  const densityB = await C.eval(`document.querySelector('[data-tile="${focusedId}"]')?.dataset.density`);
  check('density is remembered on the project, on either screen', densityB === 'full', densityB);
  await C.eval(`window.__idxTest.setTileDisplay({ id: 'screen-a', width: 3840, height: 2160 })`);
  await sleep(400);
  check('the first 4K screen still has the order it had', (await board(C)).tiles.map((t) => t.id).join() === onA.join());

  // Paused tiles drop streaming deltas. CPU is the same ps reading the terminal perf check uses.
  await C.eval(`window.__idxTest.tileStream.reset()`);
  const pids = async () => (await run.main.eval('__idxWindows.metrics()')).filter((m) => m.type === 'Tab' || m.type === 'GPU').map((m) => m.pid);
  const cpu = async () => (await pids()).reduce((n, p) => n + cpuSecs(p), 0);
  const c0 = await cpu();
  const dropped = await C.eval(`(() => { let n = 0; for (let i = 0; i < 20000; i++) if (window.__idxTest.tileStream.offer('tile-s') === false) n++; return { n, stats: window.__idxTest.tileStream.stats() }; })()`);
  const cpuPaused = Math.round((await cpu() - c0) * 10) / 10;
  log('paused-delta-burst', JSON.stringify({ dropped: dropped.n, cpuSeconds: cpuPaused }));
  check('a paused tile drops a burst of live deltas', dropped.n === 20000 && dropped.stats.dropped >= 20000, { ...dropped, cpuPaused });
  check('dropping that burst stays under a second of renderer CPU', cpuPaused < 1, { cpuPaused });

  // reorder with Option+Arrow, then a relaunch restores it (same display slot)
  const movingFrom = (await board(C)).tiles[0].id;
  await C.eval(`document.querySelector('[data-tile="${movingFrom}"] [data-tile-header]').focus()`);
  await C.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39, modifiers: 1 });
  await C.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39, modifiers: 1 });
  await sleep(400);
  const moved = await board(C);
  check('Option+Right on a header moves the tile one place', moved.tiles[1].id === movingFrom, moved.tiles.map((t) => t.id));
  const before = moved.tiles.map((t) => `${t.id}:${t.density}${t.focused ? '*' : ''}`).join();

  host.close();
  await run.close();
  run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);
  ({ first, C } = await open(ids));
  await toggle(C);
  await waitBoard(C);
  await C.eval(`window.__idxTest.setTileDisplay({ id: 'screen-a', width: 3840, height: 2160 })`);
  await sleep(400);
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

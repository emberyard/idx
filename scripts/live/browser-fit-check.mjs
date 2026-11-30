#!/usr/bin/env node
// IDX-1331: the built-in browser's page fills its pane exactly: on first open, beside other panes, after the sidebar
// folds and after a window resize. Hidden scratch app, its own data folder, a page served on this machine (no outside site).
//
//   node scripts/live/browser-fit-check.mjs [outDir]
//
// Exit 0 only when the native page's rectangle equals the pane's content box in every case.
import { mkdirSync, mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hostRpc, launch, livePorts, log, openAllProjects, openProject, rendererFor, results, see, hold, sleep, stallWatch, step, until } from './lib.mjs';

const OUT = process.argv[2] ?? join(tmpdir(), 'idx-browserfit-shots');
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-browserfit-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']); // a fixed page origin keeps the open panes across the restart
const WAIT = 20000;
const { list, check } = results();

const PAGE = `<!doctype html><title>Local shop</title><body style="margin:0;font:16px sans-serif;background:#f4f1ea;color:#1c1917">
<div style="display:flex;justify-content:space-between;padding:24px 32px"><b id="left">Left edge</b><b id="right">Right edge</b></div>
<h1 style="text-align:center;margin-top:120px">Local shop</h1><p style="text-align:center">A page served on this machine.</p></body>`;
const site = createServer((_req, res) => { res.setHeader('content-type', 'text/html'); res.end(PAGE); });
await new Promise((r) => site.listen(0, '127.0.0.1', r));
const SITE = `http://127.0.0.1:${site.address().port}/`;
// The same page under another host name: going there swaps the page's process, as a link to another site does.
const SITE2 = `http://localhost:${site.address().port}/other`;

let run;
const stop = stallWatch(240000, async () => { if (run) await run.close(); });
try {
  step('seed');
  run = await launch(DIR, PORTS);
  const host = await hostRpc(DIR);
  const proj = await host.call('project.createSandbox', { asProject: true, name: 'harbor-notes' });
  host.close();
  await run.close();
  run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, WAIT);
  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const now = Date.now();
  db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at, transcript_mark)
    VALUES ('chat-fit', ?, 'personal', 'claude', 'Check the shop page', 'idle', NULL, ?, ?, ?, NULL)`).run(proj.id, now - 60_000, now - 60_000, now - 1000);
  db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run('u-1', 'chat-fit', 'user', JSON.stringify([{ type: 'text', text: 'Open the shop page.' }]), now - 50_000);
  db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run('a-1', 'chat-fit', 'assistant', JSON.stringify([{ type: 'text', text: `The [shop](${SITE}) is up.` }]), now - 49_000);
  db.close();

  step('launch');
  run = await launch(DIR, PORTS);
  await run.main.eval(`(() => { const { shell } = process.mainModule.require('electron'); shell.openExternal = async () => {}; return true; })()`);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0], WAIT);
  const size = (w, h) => run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}})`);
  await size(2560, 1440);
  const M0 = await rendererFor(PORTS, first.id);
  await M0.eval(`localStorage.setItem('idx.theme','dark'); document.documentElement.dataset.theme='dark'`);
  await M0.eval(`location.reload()`);
  await sleep(800);
  let M = await rendererFor(PORTS, first.id);
  await until('reloaded', () => M.eval(`!!window.__idxTest && document.documentElement.dataset.theme === 'dark'`), WAIT);
  // The app's own start page: a new tab in this run never asks an outside site for one.
  await M.eval(`window.__idxTest.prefs.getState().update({ browserStart: '' })`);
  await openAllProjects(M);
  await openProject(M, proj.id);
  await M.eval(`[...document.querySelectorAll('[data-project-row] button[aria-label^=Expand]')].forEach((b) => b.click())`);
  await until('chat row', () => M.eval(`!!document.querySelector('[data-chat-row="chat-fit"] button')`), WAIT);
  await M.eval(`document.querySelector('[data-chat-row="chat-fit"] button').click()`);
  await until('chat open', () => M.eval(`!!document.querySelector('[data-testid=panel-toggles]')`), WAIT);
  await M.eval(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.innerText.trim() === 'Dismiss'); if (b) b.click(); return !!b; })()`);
  const toggles = await M.eval(`[...document.querySelectorAll('button[data-panel-toggle]')].map((b) => b.dataset.panelToggle + ':' + b.getAttribute('aria-pressed'))`);
  log('panel toggles', JSON.stringify(toggles));
  const toggle = (name, want) => M.eval(`(() => { const b = document.querySelector('button[data-panel-toggle=${JSON.stringify(name)}]'); if (b && (b.getAttribute('aria-pressed') === 'true') !== ${want}) b.click(); return !!b; })()`);
  const PID = JSON.stringify(proj.id);
  const tabs = () => run.main.eval(`__idxWindows.browserState(${PID}).tabs`);
  /** The pane's content box and where main has the native page, both in CSS px. */
  const measure = async () => {
    const tab = (await tabs()).find((t) => t.active);
    if (!tab) return null;
    return M.eval(`(async () => {
      const el = document.querySelector('[data-testid=native-view-host]');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const box = { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) };
      const shot = await window.idx.browser.snapshot(${JSON.stringify(tab.id)}).catch(() => null);
      const v = shot?.page?.rect ?? null;
      return { box, view: v ? { x: Math.round(v.x), y: Math.round(v.y), width: Math.round(v.width), height: Math.round(v.height) } : null, native: el.dataset.native };
    })()`);
  };
  /** What the page itself thinks its size is, and where its right-hand marker is drawn (CSS px of the page). */
  const inner = () => run.main.eval(`(async () => { const { webContents, BrowserWindow } = process.mainModule.require('electron'); const w = webContents.getAllWebContents().find((x) => x.getURL().startsWith(${JSON.stringify(SITE)}) || x.getURL().startsWith(${JSON.stringify(SITE2.replace(/other$/, ''))})); if (!w) return null; const views = BrowserWindow.getAllWindows().flatMap((b) => b.contentView.children); const v = views.find((c) => c.webContents && c.webContents.id === w.id); const p = await w.executeJavaScript('({ w: innerWidth, h: innerHeight, right: Math.round(document.getElementById("right").getBoundingClientRect().right), dpr: devicePixelRatio })'); return { ...p, native: v ? v.getBounds() : null }; })()`);
  const same = (m) => !!m && !!m.view && ['x', 'y', 'width', 'height'].every((k) => Math.abs(m.box[k] - m.view[k]) <= 1);
  /** Polls while the layout settles, then holds: the page must END equal to the box, without any nudge from here. */
  const fits = async (name, file) => {
    const settled = await see(`${name}: layout settles`, async () => { const v = await measure(); return same(v) ? v : false; }, 5000, 200);
    // Then it must stay there: a box that matched for one frame and moved again is a miss.
    const stayed = settled.ok && await hold(`${name}: page stays on the pane`, async () => same(await measure()), 600, 150);
    const m = await measure();
    check(`${name}: the page fills the pane`, stayed && same(m), m);
    const p = await inner();
    // The app window may be zoomed (Display size); the page is not, so its size is the pane's size times that zoom.
    const z = await M.eval('window.devicePixelRatio') / (p?.dpr ?? 1);
    check(`${name}: the page is laid out at the pane's size`, !!p && !!m && Math.abs(p.w - m.box.width * z) <= 2 && Math.abs(p.h - m.box.height * z) <= 2 && p.right <= p.w, { ...p, zoom: Math.round(z * 100) / 100 });
    // The native view's own rectangle in the window (what the system really draws), against the pane box in the window's units.
    const n = p?.native ?? null;
    const want = m ? { x: Math.round(m.box.x * z), y: Math.round(m.box.y * z), width: Math.round(m.box.width * z), height: Math.round(m.box.height * z) } : null;
    check(`${name}: the native page sits exactly on the pane`, !!n && !!want && ['x', 'y', 'width', 'height'].every((k) => Math.abs(n[k] - want[k]) <= 2), { native: n, want });
    // The app's own picture leaves native pages out: a still of the page is laid where main has it, for the picture only.
    const tab = (await tabs()).find((t) => t.active);
    if (tab) await M.eval(`(async () => { const s = await window.idx.browser.snapshot(${JSON.stringify(tab.id)}).catch(() => null); if (!s) return false; const i = document.createElement('img'); i.id = 'fit-proof'; i.src = s.page.src; Object.assign(i.style, { position: 'fixed', left: s.page.rect.x + 'px', top: s.page.rect.y + 'px', width: s.page.rect.width + 'px', height: s.page.rect.height + 'px', zIndex: 99999, pointerEvents: 'none' }); document.body.append(i); await i.decode().catch(() => {}); return true; })()`);
    await M.shot(join(OUT, file));
    await M.eval(`document.getElementById('fit-proof')?.remove()`);
    return m;
  };

  step('first open');
  // Records every change of the pane box for 3 s from its first frame: the page must follow each one.
  await M.eval(`(() => { const log = (window.__fitLog = []); let last = ''; const t0 = performance.now(); const tick = () => {
    const el = document.querySelector('[data-testid=native-view-host]');
    if (el) { const r = el.getBoundingClientRect(); const k = [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)].join(','); if (k !== last) { last = k; log.push(Math.round(performance.now() - t0) + 'ms ' + k); } }
    if (performance.now() - t0 < 6000) requestAnimationFrame(tick); }; requestAnimationFrame(tick); return true; })()`);
  // The owner's layout: Details is already open beside the chat.
  await toggle('info', true);
  await sleep(600);
  // The owner's path: a link in the chat opens the pane for the first time.
  await M.eval(`window.__idxTest.prefs.getState().update({ linkMode: 'panel' })`);
  await M.eval(`document.querySelector('[data-web-link]').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))`);
  await until('tab', async () => (await tabs()).length === 1, WAIT);
  await until('host', () => M.eval(`!!document.querySelector('[data-testid=native-view-host]')`), WAIT);
  await fits('1 first open', '1-first-open.png');
  log('pane box changes on first open', JSON.stringify(await M.eval('window.__fitLog')));
  log('panes', JSON.stringify(await M.eval(`[...document.querySelectorAll('[data-pane]')].map((e) => e.getAttribute('data-pane') + '@' + Math.round(e.getBoundingClientRect().left) + '+' + Math.round(e.getBoundingClientRect().width))`)));

  step('another site');
  const tab0 = (await tabs()).find((t) => t.active);
  await M.eval(`window.idx.browser.navigate(${JSON.stringify(tab0.id)}, ${JSON.stringify(SITE2)})`);
  await until('other site loaded', async () => ((await tabs()).find((t) => t.active)?.url ?? '').startsWith('http://localhost'), WAIT);
  await fits('1b after going to another site', '1b-another-site.png');

  step('beside other panes');
  const others = toggles.map((t) => t.split(':')[0]).filter((n) => !/browser|sites|reports/i.test(n));
  for (const n of others) { await toggle(n, true); await sleep(400); }
  log('panes', JSON.stringify(await M.eval(`[...document.querySelectorAll('[data-pane]')].map((e) => e.getAttribute('data-pane'))`)));
  await fits('2 beside other panes', '2-beside-panes.png');
  // Closing them again moves the pane; in some layouts its size does not change.
  for (const n of others) { await toggle(n, false); await sleep(400); }
  await fits('2b other panes closed again', '2b-panes-closed.png');

  step('details only');
  // Details sits between the chat and the Browser pane: closing or opening it can move the pane without changing its size.
  await toggle('info', false);
  await fits('2c Details closed', '2c-details-closed.png');
  await toggle('info', true);
  await fits('2d Details open again', '2d-details-open.png');

  step('sidebar folds');
  await M.eval(`document.querySelector('button[aria-label*="sidebar" i]')?.click()`);
  await fits('3 sidebar folded', '3-sidebar-folded.png');
  await M.eval(`document.querySelector('button[aria-label*="sidebar" i]')?.click()`);
  await fits('3b sidebar back', '3b-sidebar-back.png');

  step('window resize');
  await size(1440, 900);
  const aliveNow = () => M.eval(`({ test: !!window.__idxTest, rows: document.getElementById('root')?.childElementCount ?? 0 })`).catch((e) => String(e));
  // The zoom follows the resize a moment later: the app must stay drawn through it, not only at one instant.
  const stayedDrawn = await hold('app stays drawn after the resize', async () => { const a = await aliveNow(); return a?.test === true && a.rows > 0; }, 1500);
  const alive = await aliveNow();
  check('4 the window made much smaller in one step (the zoom follows a moment later) does not blank the app', stayedDrawn && alive?.test === true && alive.rows > 0, alive);
  await fits('4 window at 1440', '4-window-1440.png');
  // Too narrow for the chat, Details and a pane side by side: the panel is put away, and its page goes with it (nothing left drawn over the chat).
  await size(1300, 900);
  const awayNow = () => M.eval(`({ test: !!window.__idxTest, host: !!document.querySelector('[data-testid=native-view-host]'), chat: !!document.querySelector('main') && !document.querySelector('main').hidden })`).catch((e) => String(e));
  const away = (await see('panel put away at 1300', async () => { const a = await awayNow(); return a?.test === true && a.host === false && a.chat === true ? a : false; }, 5000)).value || await awayNow();
  const tabNow = (await tabs()).find((t) => t.active);
  const left = tabNow ? await M.eval(`window.idx.browser.snapshot(${JSON.stringify(tabNow.id)}).catch(() => null)`).catch(() => 'gone') : null;
  check('4a at 1300 the panel is put away, the chat shows, and no page is left drawn over it', away.test === true && away.host === false && away.chat === true && left === null, { ...away, pageStillPlaced: left !== null });
  await M.shot(join(OUT, '4a-window-1300-panel-away.png'));
  await size(1800, 1000);
  await until('panel back', () => M.eval(`!!document.querySelector('[data-testid=native-view-host]')`), WAIT);
  await fits('4b window at 1800, panel back', '4b-window-1800.png');
  await size(2560, 1440);
  await fits('4c window at 2560', '4c-window-2560.png');

  step('display size');
  await M.eval(`window.__idxTest.prefs.getState().update({ displaySize: 'large' })`);
  await fits('5 display size made larger', '5-display-large.png');
  await M.eval(`window.__idxTest.prefs.getState().update({ displaySize: 'default' })`);
  await fits('5b display size back to default', '5b-display-default.png');
  await M.eval(`window.__idxTest.prefs.getState().update({ displaySize: 'auto' })`);
  await fits('5c display size on auto', '5c-display-auto.png');

  step('restart');
  // The owner's "first load": the app comes back with the pane already open and its page restored. Nothing here nudges it.
  // Give the open panes and tabs time to be saved, while checking the pane stays open (no bare fixed wait).
  await hold('pane stays open while it is saved', () => M.eval(`!!document.querySelector('[data-testid=native-view-host]')`), 1500);
  await run.close();
  run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, WAIT);
  run = await launch(DIR, PORTS);
  const again = await until('window back', async () => (await run.main.eval('__idxWindows.list()'))[0], WAIT);
  M = await rendererFor(PORTS, again.id);
  await until('pane back', () => M.eval(`!!document.querySelector('[data-testid=native-view-host]')`), WAIT);
  log('window after restart', JSON.stringify(await M.eval('({ w: innerWidth, outer: outerWidth, dpr: devicePixelRatio })')));
  await fits('6 after a restart, pane restored', '6-after-restart.png');
} catch (e) {
  check('harness ran to the end', false, String(e?.stack ?? e).slice(0, 600));
} finally {
  stop();
  if (run) await run.close();
  site.close();
}
const passed = list.filter((r) => r.ok).length;
log(`${passed}/${list.length} passed; pictures in ${OUT}`);
process.exit(passed === list.length && list.length > 0 ? 0 : 1);

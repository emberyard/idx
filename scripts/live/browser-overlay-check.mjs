#!/usr/bin/env node
// IDX-556: a menu, dialog or popover hides the Browser panel's page only where it really covers it; there a still of the page stands in
// at the same place and size, and the live page is back the moment it closes. Run before a release that touches the Browser panel
// or any overlay (menus, dialogs, palette, tooltips, toasts).
//
//   pnpm build && scripts/live/live-lock.sh browseroverlay pnpm live:browseroverlay [outDir]
//
// Hidden scratch IDX Dev (fake driver, scratch data dir and HOME, CDP only, no real CLI, no sign-in, no spend). A loopback fixture
// page (red top half, blue bottom half) is opened in the panel from a chat link. Checks:
//   1 a menu far from the page (a sidebar row menu): the native page stays attached the whole time, no still.
//   2 the panel's own More menu (over the page): the page detaches, ONE still is shown whose box equals the native page's bounds
//     (1 px), with the page's real pixels (red top, blue bottom); nothing else is drawn in the panel (no stray thumbnail);
//     Escape: the live page is attached again within 500 ms.
//   3 Cmd+K (a window-wide dialog): still while open, live after.
//   4 any portal on <body> (as a tooltip or popover is): over the page = still; beside it = live.
//   5 device mode (iPhone, centred and scaled): the still sits exactly where the scaled page is.
// Pictures at 1440x900 (Dark) go to outDir. Every wait is bounded; the run is capped by the stall watch. Exit 0 only when all pass.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer as createHttp } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import * as nav from './nav.mjs';
import { hostRpc, launch, livePorts, log, openAllProjects, rendererFor, results, sleep, stallWatch, step, until } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-browseroverlay-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-browseroverlay-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector']);
const WAIT = 15000;
const { list, check } = results();

const PAGE = `<!doctype html><title>Overlay fixture</title><style>html,body{margin:0;height:100%}div{height:50vh}</style>
<div style="background:red;color:white">Top half of the fixture page</div><div style="background:blue;color:white">Bottom half of the fixture page</div>`;
const fixture = createHttp((_req, res) => { res.setHeader('content-type', 'text/html'); res.end(PAGE); });
await new Promise((r) => fixture.listen(0, '127.0.0.1', r));
const FIX = `http://127.0.0.1:${fixture.address().port}`;

let run;
const stop = stallWatch(60000, async () => { if (run) await run.close(); });
try {
  step('seed');
  run = await launch(DIR, PORTS);
  let host = await hostRpc(DIR);
  const proj = await host.call('project.createSandbox', { asProject: true, name: 'browseroverlay' });
  host.close();
  await run.close();
  run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, WAIT);
  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const now = Date.now();
  db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at, transcript_mark)
    VALUES ('chat-ov', ?, 'personal', 'claude', 'overlay chat', 'idle', NULL, ?, ?, ?, NULL)`).run(proj.id, now - 60_000, now - 60_000, now - 1000);
  db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run('u-1', 'chat-ov', 'user', JSON.stringify([{ type: 'text', text: 'open it' }]), now - 50_000);
  db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run('a-1', 'chat-ov', 'assistant', JSON.stringify([{ type: 'text', text: `See [the page](${FIX}/page).` }]), now - 49_000);
  db.close();

  step('launch');
  run = await launch(DIR, PORTS);
  host = await hostRpc(DIR);
  await run.main.eval(`(() => { const { shell } = process.mainModule.require('electron'); shell.openExternal = async () => {}; return true; })()`);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0], WAIT);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:900})`);
  const M = await rendererFor(PORTS, first.id);
  await M.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => undefined); // IDX-1433: a hidden window has no page focus, and a menu only closes on Esc when the page has it
  await M.eval(`document.documentElement.dataset.theme = 'dark'`);
  await openAllProjects(M);
  await until('sidebar', () => M.eval(`document.querySelectorAll('[data-project-row]').length >= 1`), WAIT);
  // IDX-1433: open the chat through the window's store; the project row has no Expand button now and its chats are not drawn while it is folded.
  await nav.chat(M, 'chat-ov', { projectId: proj.id });
  await until('chat open', () => M.eval(`document.querySelectorAll('[data-web-link]').length >= 1`), WAIT);
  await M.eval(`window.__idxTest.prefs.getState().update({ linkMode: 'panel' })`);
  await M.eval(`document.querySelector('[data-web-link]').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))`);
  const attached = () => run.main.eval(`__idxWindows.browserAttached(${JSON.stringify(first.id)}).length`);
  const pageBounds = () => run.main.eval(`__idxWindows.browserPages().find((p) => p.url.startsWith(${JSON.stringify(FIX)}))?.bounds ?? null`);
  await until('page attached', async () => (await attached()) === 1, WAIT);
  await sleep(800);
  // IDX-1259 / CapabilitiesNotice: a fresh data folder shows the "Working features are on" toast top right, over the page; a toast is an overlay, so it would
  // hold the still up for the whole run. The check is about menus: dismiss that one notice (by its own Dismiss button) before the control step.
  await until('capabilities toast', () => M.eval(`!!document.querySelector('[data-kit=toast]')`), 4000).catch(() => {});
  await M.eval(`document.querySelectorAll('[data-kit=toast] button[aria-label=Dismiss]').forEach((b) => b.click())`);
  await until('toast gone', () => M.eval(`!document.querySelector('[data-kit=toast]')`), 4000).catch(() => {});
  await sleep(300);

  const hostBox = () => M.eval(`(() => { const h = document.querySelector('[data-testid=native-view-host]'); if (!h) return null; const r = h.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, state: h.dataset.native ?? null }; })()`);
  const menuBox = () => M.eval(`(() => { const m = document.querySelector('[role=menu]'); if (!m) return null; const r = m.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; })()`);
  const intersects = (a, b) => !!a && !!b && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  /** The panel's still(s): box in CSS px, decoded size, and the colour at 25% / 75% of its height (the fixture's red / blue halves). */
  const stills = () => M.eval(`(async () => {
    const out = [];
    for (const img of document.querySelectorAll('[data-testid=native-view-still]')) {
      await img.decode().catch(() => {});
      const r = img.getBoundingClientRect();
      const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
      const g = c.getContext('2d'); g.drawImage(img, 0, 0);
      const px = (fy) => [...g.getImageData(Math.floor(c.width / 2), Math.floor(c.height * fy), 1, 1).data].slice(0, 3);
      out.push({ part: img.dataset.part, x: r.left, y: r.top, w: r.width, h: r.height, nw: img.naturalWidth, top: img.naturalWidth ? px(0.25) : null, bottom: img.naturalWidth ? px(0.75) : null });
    }
    return out;
  })()`);
  const panelImages = () => M.eval(`document.querySelectorAll('[data-testid=browser-body] img, [data-testid=browser-body] canvas, [data-testid=browser-body] video').length`);
  const red = (p) => !!p && p[0] > 150 && p[1] < 80 && p[2] < 80;
  const blue = (p) => !!p && p[2] > 150 && p[0] < 80;
  const near = (a, b) => Math.abs(a - b) <= 1;
  const escape = () => M.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }).then(() => M.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }));
  const press = async (x, y) => {
    await M.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await M.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await M.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  };
  /** Attached-view count sampled every 50 ms for `ms` (a hide-then-show blink shows up as a 0). */
  const sampleAttached = async (ms) => { const seen = []; const end = Date.now() + ms; while (Date.now() < end) { seen.push(await attached()); await sleep(50); } return seen; };
  const lastMenuButton = () => M.eval(`(() => { const f = document.querySelector('[aria-label=Address]').closest('form'); const bs = [...f.querySelectorAll('button[aria-haspopup=menu]')]; const b = bs[bs.length - 1]; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, label: b.getAttribute('aria-label') }; })()`);

  step('control');
  const h0 = await hostBox();
  check('0 control: the page is attached and the panel is live', (await attached()) === 1 && (h0?.state ?? 'live') === 'live', h0);

  step('far menu');
  // A menu trigger well left of the page (the sidebar / chat header / Archive row menus are all there).
  const far = await M.eval(`(() => { const h = document.querySelector('[data-testid=native-view-host]').getBoundingClientRect();
    const b = [...document.querySelectorAll('button[aria-haspopup=menu]')].find((b) => { const r = b.getBoundingClientRect(); return r.width > 0 && r.right < h.left - 300 && r.top > 60; });
    if (!b) return null; b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, label: b.getAttribute('aria-label') }; })()`);
  if (!far) throw new Error('no menu trigger far from the page');
  await press(far.x, far.y);
  await until('far menu open', async () => !!(await menuBox()), WAIT);
  const fm = await menuBox();
  const seenFar = await sampleAttached(700);
  check('1 a menu far from the page does not touch it', !intersects(fm, await hostBox()), { menu: fm, host: await hostBox(), trigger: far.label });
  check('1 far menu open: the native page stays attached the whole time (sampled every 50 ms)', seenFar.every((n) => n === 1), seenFar);
  check('1 far menu open: no still, panel live', (await stills()).length === 0 && ((await hostBox())?.state ?? 'live') === 'live', await hostBox());
  await M.shot(join(OUT, '1-far-menu-page-stays.png'));
  await escape();
  await until('far menu closed', async () => !(await menuBox()), WAIT);

  step('overlapping menu');
  const live = await pageBounds();
  const more = await lastMenuButton();
  await press(more.x, more.y);
  await until('more menu open', async () => !!(await menuBox()), WAIT);
  check('2 the More menu covers part of the page', intersects(await menuBox(), await hostBox()), { menu: await menuBox(), host: await hostBox(), trigger: more.label });
  await until('page frozen', async () => (await attached()) === 0 && (await stills()).length === 1, 3000).catch(() => {});
  const s2 = await stills();
  check('2 menu over the page: the native page is detached (the menu is not under it)', (await attached()) === 0, await attached());
  check('2 one still stands in, exactly where the native page was (1 px)', s2.length === 1 && !!live && near(s2[0].x, live.x) && near(s2[0].y, live.y) && near(s2[0].w, live.width) && near(s2[0].h, live.height), { still: s2, native: live });
  check('2 the still is the real page (red top half, blue bottom half), at screen resolution', s2.length === 1 && red(s2[0].top) && blue(s2[0].bottom) && s2[0].nw >= Math.round(s2[0].w), s2);
  check('2 nothing else is drawn in the panel (no stray thumbnail)', (await panelImages()) === 1, await panelImages());
  await M.shot(join(OUT, '2-menu-over-page-still.png'));
  await escape();
  // IDX-1551: focus is NOT blurred here any more: Esc hands focus back to the More button as for a person, and that hand-back must not pop the button's tooltip
  // over the page (it kept the still up for as long as the button had focus; this step used to blur it, which hid the bug).
  // The pointer is moved off the button, as a person's is after a click: a pointer resting on it brings its hover tooltip (IDX-1191), an overlay that rightly covers the page.
  await M.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 300, y: 700 });
  const t0 = Date.now();
  await until('live again', async () => (await attached()) === 1, 2000, 20).catch(() => {});
  const back = Date.now() - t0;
  check('2 Escape: the live page is attached again within 500 ms', (await attached()) === 1 && back <= 500, { ms: back });
  await until('still gone', async () => (await stills()).length === 0 && ((await hostBox())?.state ?? 'live') === 'live', 4000);
  check('2 after close: the still is gone, the panel is live', (await stills()).length === 0 && ((await hostBox())?.state ?? 'live') === 'live', await hostBox());

  step('palette');
  await M.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'k', code: 'KeyK', windowsVirtualKeyCode: 75, modifiers: 4 });
  await M.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'k', code: 'KeyK', windowsVirtualKeyCode: 75, modifiers: 4 });
  await until('palette open', () => M.eval(`!!document.querySelector('[role=dialog]')`), WAIT);
  await until('page frozen under palette', async () => (await attached()) === 0 && (await stills()).length === 1, 3000).catch(() => {});
  const s3 = await stills();
  check('3 Cmd+K: the page is replaced by its still (no blank panel)', (await attached()) === 0 && s3.length === 1 && red(s3[0].top), s3);
  await M.shot(join(OUT, '3-palette-still.png'));
  await escape();
  await until('palette closed and live', async () => !(await M.eval(`!!document.querySelector('[role=dialog]')`)) && (await attached()) === 1, WAIT).catch(() => {});
  check('3 palette closed: live page back', (await attached()) === 1, await attached());

  step('portal');
  const addPortal = (x, y, w, h) => M.eval(`(() => { const d = document.createElement('div'); d.id = 'probe-portal'; Object.assign(d.style, { position: 'fixed', left: '${x}px', top: '${y}px', width: '${w}px', height: '${h}px', background: 'black', zIndex: 50 }); document.body.appendChild(d); return true; })()`);
  const dropPortal = () => M.eval(`document.getElementById('probe-portal')?.remove()`);
  const hb = await hostBox();
  await addPortal(Math.round(hb.left - 260), Math.round(hb.top + 40), 200, 60);
  const seenBeside = await sampleAttached(400);
  check('4 a popover beside the page leaves it live', seenBeside.every((n) => n === 1), seenBeside);
  await dropPortal();
  await addPortal(Math.round(hb.left + 40), Math.round(hb.top + 40), 200, 60);
  await until('frozen under portal', async () => (await attached()) === 0 && (await stills()).length === 1, 3000).catch(() => {});
  check('4 a tooltip/popover over the page: still in place', (await attached()) === 0 && (await stills()).length === 1, await stills());
  await dropPortal();
  await until('live after portal', async () => (await attached()) === 1, 2000).catch(() => {});
  check('4 popover gone: live page back', (await attached()) === 1, await attached());

  step('device mode');
  const tabId = (await run.main.eval(`__idxWindows.browserState(${JSON.stringify(proj.id)}).tabs`))[0].id;
  await M.eval(`window.idx.browser.command(${JSON.stringify(tabId)}, { type: 'device', device: { id: 'iphone', width: 390, height: 844, dpr: 3, mobile: true, touch: true, rotated: false } })`);
  await until('device frame', async () => {
    const frame = await pageBounds();
    const box = await hostBox();
    return frame && frame.width > 0 && frame.width < box.right - box.left ? true : null;
  }, 8000).catch(() => null);
  const dev = await pageBounds();
  const hb2 = await hostBox();
  const more2 = await lastMenuButton();
  await press(more2.x, more2.y);
  await until('more menu open 2', async () => !!(await menuBox()), WAIT);
  await until('device frozen', async () => (await attached()) === 0 && (await stills()).length === 1, 3000).catch(() => {});
  const s5 = await stills();
  check('5 device mode: the still sits exactly on the centred, scaled page (1 px)', s5.length === 1 && !!dev && near(s5[0].x, dev.x) && near(s5[0].y, dev.y) && near(s5[0].w, dev.width) && near(s5[0].h, dev.height) && dev.width < hb2.right - hb2.left, { still: s5, native: dev, host: hb2 });
  await M.shot(join(OUT, '5-device-still.png'));
  await escape();
  await until('live after device', async () => (await attached()) === 1, 2000).catch(() => {});
  check('5 device mode: live after close', (await attached()) === 1, await attached());
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 600));
  if (run) log('app output tail:', run.output().slice(-1500));
} finally {
  stop();
  if (run) await run.close();
  fixture.close();
}
writeFileSync(join(OUT, 'browser-overlay-check.json'), JSON.stringify(list, null, 2));
const passed = list.filter((r) => r.ok).length;
log(`${passed}/${list.length} passed — results in ${OUT}`);
process.exit(passed === list.length && list.length > 0 ? 0 : 1);

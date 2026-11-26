#!/usr/bin/env node
// Right panel live check (IDX-523 / IDX-526). NOT RUN by the author (no Mac in the cloud session): run it on the Mac before merging.
//   pnpm build && scripts/live/live-lock.sh rightpanel pnpm live:rightpanel [outDir]
//
// Hidden scratch IDX Dev (fake driver, scratch data dir and HOME, CDP only; the editor is stubbed by stealth.cjs). One seeded chat sends
// notes/README.md and an HTML page. Pins:
//   1. one viewer: the same file shown from the chat (Details) and from the Files tree (Files tab) is the SAME component
//      ([data-testid=file-view]) with the same title and facts line, and the Files tab has no second copy of the actions;
//   2. one rule: a file click opens in Details every time (also after the Files tab was in front); a web page in Browser; a pinned
//      "Files open in: Files" moves files (and only files) to the Files tab, and unpinning puts them back;
//   3. menus: the panel ⋯ menu opens next to its trigger and inside the window (not under the top bar, not off the right edge) at
//      900x520, 1440x900 and 1600x1000, with the panel docked and maximized. (Every other menu is covered by live:menus.)
// Exit 0 only when every check passes.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import * as nav from './nav.mjs';
import { FILE_OPEN } from '../../packages/protocol/src/config.ts';
import { hostRpc, launch, log, rendererFor, results, sleep, step, until, openAllProjects, livePorts, settleTarget } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-rightpanel-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-rightpanel-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();
let run; let M; let first;
const setBounds = async (w, h) => { await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}}); __idxWindows.focus(${JSON.stringify(first.id)})`); await sleep(900); };
const MODS = { none: 0, meta: 4 };
const pointOf = async (sel, i = 0) => { await settleTarget(M, sel, i); return M.eval(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(sel)})][${i}]; if (!e) return null; e.scrollIntoView({ block: 'center' }); const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`) };
async function click(sel, { i = 0, modifiers = 0, button = 'left', count = 1 } = {}) {
  const p = await pointOf(sel, i);
  if (!p) return false;
  await M.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y, modifiers });
  for (let n = 1; n <= count; n++) {
    await M.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button, buttons: button === 'left' ? 1 : 2, clickCount: n, modifiers });
    await M.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button, buttons: 0, clickCount: n, modifiers });
  }
  await sleep(450);
  return true;
}
const key = async (k, code, vk, text) => {
  await M.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk, ...(text ? { text } : {}) });
  await M.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk });
  await sleep(450);
};

const shot = async (name) => { await M.send('Emulation.setDeviceMetricsOverride', { width: 0, height: 0, deviceScaleFactor: 2, mobile: false }); await sleep(300); await M.shot(join(OUT, `${name}.png`)); };
// Update the live prefs store. A reload after the Browser tab is open comes back with no project rows
// (the page view stays over the window), so pins are applied in place.
const setPrefs = async (extra) => {
  await M.eval(`window.__idxTest.prefs.getState().update(${JSON.stringify(extra)})`);
};
const panelState = () => M.eval(`__idxTest.getState().rightPanel`);
const viewer = () => M.eval(`(() => { const v = document.querySelector('[data-testid=file-view]'); return v ? { title: v.querySelector('[data-testid=item-title]')?.innerText ?? null, facts: v.querySelectorAll('p')[1]?.innerText ?? null, copyButtons: [...document.querySelectorAll('[data-testid=file-view] button, [role=tabpanel] button')].filter((b) => (b.getAttribute('aria-label') || b.innerText).trim() === 'Copy path').length, kind: v.dataset.kind } : null; })()`);
const tabClick = (name) => M.eval(`[...document.querySelectorAll('[role=tab]')].find((t) => t.innerText.trim() === ${JSON.stringify(name)} || t.getAttribute('aria-label') === ${JSON.stringify(name)})?.click()`);

/** Opens the menu behind `triggerSel`, returns its box, the trigger's box and the window, then closes it. */
async function menuBox(triggerSel, label) {
  await M.eval(`(() => { const el = document.querySelector(${JSON.stringify(triggerSel)}); if (!el) return false; if (el.hasAttribute('data-group-header')) el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); else el.click(); return true; })()`);
  const ok = await until(`${label} open`, () => M.eval(`!!document.querySelector('[role=menu]')`), 4000).then(() => true, () => false);
  if (!ok) return { label, opened: false };
  await sleep(250);
  const r = await M.eval(`(() => { const m = document.querySelector('[role=menu]').getBoundingClientRect(); const t = document.querySelector(${JSON.stringify(triggerSel)}).getBoundingClientRect(); return { menu: { l: m.left, t: m.top, r: m.right, b: m.bottom }, trig: { l: t.left, t: t.top, r: t.right, b: t.bottom }, win: { w: innerWidth, h: innerHeight } }; })()`);
  await closeMenu();
  return { label, opened: true, ...r };
}
const inside = (r) => r.opened && r.menu.l >= 0 && r.menu.r <= r.win.w && r.menu.t >= 0 && r.menu.b <= r.win.h;
const nextTo = (r) => r.opened && r.menu.l < r.trig.r + 1 && r.menu.r > r.trig.l - 1 && (Math.abs(r.menu.t - r.trig.b) <= 24 || Math.abs(r.trig.t - r.menu.b) <= 24);
const closeMenu = async () => { await M.eval(`(document.querySelector('[role=menu]') ?? document.activeElement)?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`); await until('menu closed', () => M.eval(`!document.querySelector('[role=menu]')`), 4000).catch(() => null); };
const lines = (n, f) => Array.from({ length: n }, (_, i) => f(i)).join('\n');

try {
  step('first launch');
  run = await launch(DIR, PORTS);
  let host = await hostRpc(DIR);
  const proj = await host.call('project.createSandbox', { asProject: true, name: 'rightpanel check' });
  host.close();
  await run.close();
  run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);

  const P = proj.path;
  const w = (rel, body) => { mkdirSync(join(P, rel, '..'), { recursive: true }); writeFileSync(join(P, rel), body); };
  w('site/page.html', '<h1>Hello page</h1>');
  w('notes/README.md', '# Release notes\n\n- fast sync\n');
  w('src/a.ts', lines(40, (i) => `export const line${i + 1} = ${i + 1};`) + '\n');
  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const now = Date.now();
  db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at)
    VALUES ('chat-r', ?, 'personal', 'claude', 'Right panel check', 'idle', NULL, ?, ?, ?)`).run(proj.id, now - 900000, now - 900000, now - 1000);
  let ts = now - 800000;
  const msg = (id, role, parts) => db.prepare('INSERT INTO messages (id, session_id, role, parts, ts, parent_tool_use_id) VALUES (?, ?, ?, ?, ?, ?)').run(id, 'chat-r', role, JSON.stringify(parts), (ts += 4000), null);
  msg('u1', 'user', [{ type: 'text', text: 'Make the files.' }]);
  msg('a1', 'assistant', [{ type: 'tool_use', id: 'send', name: 'SendUserFile', input: { files: ['notes/README.md', 'site/page.html'], status: 'normal', display: 'render', caption: 'Two files' } }]);
  msg('a2', 'tool', [{ type: 'tool_result', id: 'send', output: '2 files delivered to user.', isError: false }]);
  msg('a3', 'assistant', [{ type: 'text', text: 'See `src/a.ts:12` and the notes.' }]);
  db.close();

  step('relaunch');
  run = await launch(DIR, PORTS, {});
  first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  M = await rendererFor(PORTS, first.id);
  await openAllProjects(M);
  await setPrefs({});
  await setBounds(1600, 1000);
  await M.eval(`document.documentElement.dataset.theme = 'light'`);
  const openChat = async () => {
    await nav.chat(M, 'chat-r', { projectId: proj.id }); // IDX-1433: through the store, not sidebar rows
    await until('chat open', () => M.eval(`document.querySelector('[role=log]')?.innerText.includes('Make the files')`));
    await until('files card', () => M.eval(`!!document.querySelector('[data-sent-files]')`), 15000);
    await sleep(400);
  };
  await openChat();

  // 1. one viewer
  step('one viewer');
  await click('[data-sent-file$="README.md"]');
  let panel = await panelState();
  const inDetails = await viewer();
  check('1 a click on a sent file opens it in the file viewer', panel.open && panel.tab === 'files' && inDetails?.title === 'README.md' && inDetails.kind === 'markdown', { panel, inDetails });
  await tabClick('Files');
  await until('files tree', () => M.eval(`!!document.querySelector('[role=treeitem][data-path="notes"]')`), 8000);
  await M.eval(`document.querySelector('[role=treeitem][data-path="notes"]')?.click()`);
  await sleep(500);
  await click('[role=treeitem][data-path="notes/README.md"]');
  await until('files viewer', () => M.eval(`!!document.querySelector('[data-testid=file-view]')`), 8000);
  const inFiles = await viewer();
  check('1 the Files tab shows the SAME viewer: same test id, title and facts line', inFiles?.title === 'README.md' && inFiles.facts === inDetails.facts && inFiles.kind === 'markdown', { inFiles, inDetails });
  // IDX-1142: Files has ONE "Open in…" menu and Copy path lives inside it: no loose Copy path button beside it, and exactly one entry in the menu.
  await M.eval(`document.querySelector('[data-testid=file-view] [data-testid=file-open-in]')?.click()`);
  await until('open in menu', () => M.eval(`!!document.querySelector('[role=menu]')`), 4000).catch(() => null);
  const copyItems = await M.eval(`[...document.querySelectorAll('[role=menu] [role=menuitem]')].filter((i) => i.innerText.trim() === ${JSON.stringify(FILE_OPEN.copy.copyPath)}).length`);
  await closeMenu();
  check('1 the Files tab has one Copy path (inside its one Open in… menu), not a header copy plus the viewer\'s', inFiles?.copyButtons === 0 && copyItems === 1, { inFiles, copyItems });
  await shot('files-one-viewer');

  // 2. one rule
  step('one rule');
  await click('[data-sent-file$="README.md"]');
  panel = await panelState();
  check('2 after the Files tab was in front, a file click still opens in the file viewer (same place every time)', panel.tab === 'files', panel);
  await click('[data-sent-file$="page.html"]');
  panel = await panelState();
  check('2 a web page opens in Browser', ['browser', 'reports'].includes(panel.tab), panel); // IDX-1433: a page.html report opens on the 'reports' tab of the same Browser panel (actions.ts isReportUrl)

  await setPrefs({ openPins: { file: 'files', page: 'files' } });
  await openChat();
  await click('[data-sent-file$="README.md"]');
  panel = await panelState();
  const pinned = await viewer();
  check('2 pinned to Files: the same click opens the file in the Files tab, with the one viewer', panel.tab === 'files' && pinned?.title === 'README.md', { panel, pinned });
  await click('[data-sent-file$="page.html"]');
  panel = await panelState();
  check('2 a pin moves files only: a web page still opens in Browser (and a pin the table does not allow is ignored)', ['browser', 'reports'].includes(panel.tab), panel); // IDX-1433: a page.html report opens on the 'reports' tab of the same Browser panel (actions.ts isReportUrl)
  await setPrefs({ openPins: {} });
  await openChat();
  await click('[data-sent-file$="README.md"]');
  panel = await panelState();
  check('2 unpinned: back in the file viewer', panel.tab === 'files', panel);

  // 3. menus
  step('menus');
  for (const [wd, ht] of [[1600, 1000], [1440, 900], [900, 520]]) {
    await setBounds(wd, ht);
    for (const maximized of [false, true]) {
      await M.eval(`__idxTest.getState().panelMaximized !== ${maximized} && document.querySelector('[aria-label="Maximize panel"], [aria-label="Restore panel"]')?.click()`);
      await sleep(400);
      // Under 1100px Details is a drawer with a scrim. A click on the chat hits that scrim and closes the panel, so the file stays as it is.
      const scrim = await M.eval(`!!document.querySelector('[data-testid=details-scrim]')`);
      if (!scrim) await click('[data-sent-file$="README.md"]');
      const tag = `${wd}x${ht}${maximized ? ' maximized' : ''}`;
      const boxes = [await menuBox('[data-group-header]', `panel menu ${tag}`)];
      for (const b of boxes) check(`3 ${b.label}: inside the window and next to its trigger`, inside(b) && nextTo(b), b);
    }
  }
  const guard = await run.screenGuard();
  check('screen guard: nothing reached the real screen', guard.dialogs.length === 0 && guard.visible.length === 0, guard);
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 700));
  if (run) log('app output tail:', run.output().slice(-1500));
} finally {
  if (run) await run.close();
}
writeFileSync(join(OUT, 'rightpanel.json'), JSON.stringify(list, null, 2));
const passed = list.filter((r) => r.ok).length;
log(`${passed}/${list.length} passed. Results in ${OUT}`);
process.exit(passed === list.length && list.length > 0 ? 0 : 1);

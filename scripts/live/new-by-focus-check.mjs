#!/usr/bin/env node
// ⌘T follows focus check (IDX-461): live, hidden scratch IDX Dev, fake driver, CDP only. Run after `pnpm build`:
//
//   scripts/live/live-lock.sh newbyfocus pnpm live:newbyfocus [outDir]
//
// ⌘T makes a new item of the kind that has focus:
//   1. Terminal in the right panel (xterm textarea focused): one more terminal tab; no chat, no Browser tab.
//   2. Terminal drawer focused: one more terminal tab in the panel.
//   3. Browser page focused (key as the OS sends it, main's before-input-event): one more Browser tab; no terminal, no chat.
//   4. Browser panel chrome focused (a panel tab button): one more Browser tab.
//   5. Composer focused: a New chat draft (no host session, no terminal, no Browser tab); Files panel focused: nothing (IDX-633).
// IDX-633 ⌘W / ⌘T act only in the focused area, walked for real:
//   6. Browser panel: ⌘T x2, then ⌘W until its last tab is gone (+1): each ⌘W closes one Browser tab, focus stays in the panel,
//      its group goes with the last tab (the other groups stay), the extra one says "Nothing to close"; the chat, the project tabs and the window are untouched.
//   7. Terminal panel: the same walk with terminal tabs.
//   8. Chat area (panel open): ⌘W closes the chat view, then "Nothing to close" twice; the panel, project tabs and window stay.
//   9. Projects (IDX-1259: no header tabs, no strip focus area): ⌘W closes no project and no window; with none left it says "Nothing to close".
// Exit 0 only when every check passes. Results (JSON) go to outDir.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { STATE, clickButton, hold, hostRpc, killLeftovers, launch, log, openProject, rendererFor, results, settled, sleep, until, livePorts } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-newbyfocus-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-newbyfocus-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector']);
const LAUNCH_MS = Number(process.env.IDX_LIVE_LAUNCH_MS ?? 60000);
const { list, check } = results();
const META = 4;

let run; let page;
try {
  run = await launch(DIR, PORTS, { IDX_LIVE_PROJECT_TABS: '1' }); // IDX-955: project tabs are off by default (#737); this check drives the top strip
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0], LAUNCH_MS);
  const M = await rendererFor(PORTS, first.id, LAUNCH_MS);
  await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-placement], [data-home-page], [data-projects-page], [data-new-chat-page]') && !document.querySelector('[aria-label^="Starting"]')`), LAUNCH_MS);
  const host = await hostRpc(DIR);
  const path = join(DIR, 'projects', 'alpha');
  mkdirSync(path, { recursive: true });
  const p1 = await host.call('project.create', { path });
  await openProject(M, p1.id);
  const s1 = await host.call('session.create', { projectId: p1.id, kind: 'claude', profileId: 'personal' });
  await host.call('session.send', { id: s1.id, input: { text: 'Alpha chat one', attachments: [] } });
  await until('alpha row', () => M.eval(`!!document.querySelector('[data-chat-row="${s1.id}"]')`), 8000).catch(() => null);

  const key = async (k, code, vk, modifiers = 0) => {
    await M.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers });
    await M.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers });
  };
  const cmdT = () => key('t', 'KeyT', 84, META);
  const panelOpen = () => M.eval(`!!document.querySelector('aside[aria-label=Panel]')`);
  const termTabs = () => M.eval(`document.querySelectorAll('aside[aria-label=Panel] [role=tablist][aria-label=Terminals] [role=tab]').length`);
  const browserTabs = () => run.main.eval(`__idxWindows.browserState(${JSON.stringify(p1.id)}).tabs.length`);
  const sessions = async () => (await host.call('session.list', { includeArchived: true })).length;
  // IDX-1433: ⌘J now opens the Details column, not a tabbed panel; each pane (terminal, browser, files, diff) is its own pane opened by its top-bar toggle, which only opens
  // (a second press would close it). Focus then goes INTO the pane (its address field, else its first control), because the toggles live in the top bar.
  const panelTab = (name) => M.eval(`(() => { const b = document.querySelector('button[data-panel-toggle="${name}"]'); if (!b) return false; if (b.getAttribute('aria-pressed') !== 'true') b.click(); return true; })()`).then(async (ok) => {
    await sleep(350);
    await M.eval(`(() => { const p = document.querySelector('[data-pane="${name}"]'); const t = p?.querySelector('input') ?? p?.querySelector('[role=tabpanel]:not([hidden]) textarea') ?? p?.querySelector('button, [tabindex]'); t?.focus(); })()`);
    return ok;
  });
  const focusTerm = () => M.eval(`(() => { const t = document.querySelector('aside[aria-label=Panel] [role=tabpanel]:not([hidden]) textarea'); t?.focus(); return !!t && document.activeElement === t; })()`);
  const focusComposer = () => M.eval(`(() => { const t = document.querySelector('[data-testid=composer-slot] textarea, [data-testid=composer-slot] [contenteditable]'); t?.focus(); return !!t; })()`);
  const snap = async () => ({ term: await termTabs().catch(() => -1), browser: await browserTabs(), sessions: await sessions() });

  // The chat in front, the panel open on Terminal with one terminal.
  if (!(await M.eval(`!!document.querySelector('[data-chat-row="${s1.id}"] button')`))) { await clickButton(M, '^Expand alpha$'); await sleep(300); }
  await M.eval(`document.querySelector('[data-chat-row="${s1.id}"] button')?.click()`);
  await until('alpha chat', async () => (await M.eval(STATE)).text.includes('Alpha chat one'), 8000);
  if (!(await panelOpen())) await panelTab('terminal');
  await until('panel open', panelOpen, 5000);
  await panelTab('terminal');
  await sleep(300);
  if ((await termTabs()) === 0) await until('first terminal', () => clickButton(M, '^New terminal$'), 5000);
  await until('terminal textarea', focusTerm, 15000);
  await sleep(500);

  // 1. focus in the panel's terminal
  let b = await snap();
  await focusTerm();
  await cmdT();
  await until('one more terminal tab', async () => (await termTabs()) === b.term + 1, 6000).catch(() => null);
  let a = await snap();
  check('⌘T in a panel terminal makes a terminal tab (not a chat, not a Browser tab)', a.term === b.term + 1 && a.browser === b.browser && a.sessions === b.sessions, { b, a });

  // 2. focus in the terminal drawer
  await key('`', 'Backquote', 192, 2); // ⌃`
  await until('drawer open', () => M.eval(`!!document.querySelector('[data-close-pane=drawer] textarea')`), 8000).catch(() => null);
  await M.eval(`document.querySelector('[data-close-pane=drawer] textarea')?.focus()`);
  b = await snap();
  await cmdT();
  await until('terminal tab from drawer', async () => (await termTabs()) === b.term + 1, 6000).catch(() => null);
  a = await snap();
  check('⌘T in the terminal drawer makes a terminal tab', a.term === b.term + 1 && a.browser === b.browser && a.sessions === b.sessions, { b, a });
  await key('`', 'Backquote', 192, 2);

  // 3. focus in a Browser page (as the OS sends it: main takes the key before the page and the menu)
  page = createServer((_q, r) => { r.writeHead(200, { 'content-type': 'text/html' }); r.end('<title>Page</title><p>page</p>'); });
  await new Promise((r) => page.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${page.address().port}/`;
  await panelTab('browser');
  await M.eval(`window.idx.browser.open(${JSON.stringify(p1.id)}, ${JSON.stringify(url)})`);
  await until('browser tab', async () => (await browserTabs()) === 1, 8000);
  await until('page loaded', async () => (await run.main.eval('__idxWindows.browserPages()')).some((x) => x.url === url), 10000);
  await sleep(800);
  b = await snap();
  await run.main.eval(`__idxWindows.pageKey(${JSON.stringify(url)}, 'T', ['meta'])`);
  await until('browser tab 2', async () => (await browserTabs()) === b.browser + 1, 6000).catch(() => null);
  a = await snap();
  check('⌘T in a Browser page makes a Browser tab (not a terminal, not a chat)', a.browser === b.browser + 1 && a.term === b.term && a.sessions === b.sessions, { b, a });

  // 4. focus in the Browser panel chrome
  await panelTab('browser');
  b = await snap();
  await cmdT();
  await until('browser tab 3', async () => (await browserTabs()) === b.browser + 1, 6000).catch(() => null);
  a = await snap();
  check('⌘T with the Browser panel focused makes a Browser tab', a.browser === b.browser + 1 && a.sessions === b.sessions, { b, a });

  // 5. composer and Files panel: a New chat draft, nothing else
  await panelTab('terminal');
  await sleep(300);
  await focusComposer();
  b = await snap();
  const tabsBefore = b.browser;
  await cmdT();
  await hold('composer stays a draft', async () => {
    const now = await snap();
    return now.term <= b.term && now.browser === tabsBefore && now.sessions === b.sessions;
  }, 1200);
  a = await snap();
  // IDX-1433: the draft is its own chat, and panes belong to a chat: the alpha terminals are not on screen over it (term 3 -> 0), so the terminal count may only stay or drop, never grow.
  check('⌘T in the composer is a New chat draft (no terminal, no Browser tab, no host session)', a.term <= b.term && a.browser === tabsBefore && a.sessions === b.sessions, { b, a });
  check('the composer has focus after ⌘T in the composer', await M.eval(`!!document.activeElement?.closest('[data-testid=composer-slot]')`));
  await panelTab('files');
  await sleep(300);
  b = await snap();
  await cmdT();
  await hold('files focus stays put', async () => {
    const now = await snap();
    return now.browser === b.browser && now.sessions === b.sessions && (await M.eval(`!!document.querySelector('aside[aria-label=Panel] [role=tablist][aria-label=Terminals]')`)) === false;
  }, 1200);
  a = await snap();
  check('⌘T with the Files panel focused makes nothing (no chat, no tab; IDX-633)', a.browser === b.browser && a.sessions === b.sessions && (await M.eval(`!!document.querySelector('aside[aria-label=Panel] [role=tablist][aria-label=Terminals]')`)) === false, { b, a });

  // ---------- IDX-633 walks ----------
  const cmdW = () => key('w', 'KeyW', 87, META);
  // IDX-1259: the header draws no project tabs; "the project tabs are untouched" is now "the open projects are unchanged" (the same count the sidebar lists).
  const stripCount = () => M.eval(`window.__idxTest.getState().windowProjectIds.length`);
  const headerStrip = () => M.eval(`!!document.querySelector('header [data-strip-tab]')`);
  const winOpen = async () => (await run.main.eval('__idxWindows.list()')).some((w) => w.id === first.id);
  const area = () => M.eval(`(() => { const a = document.activeElement; if (!a || a === document.body) return 'body'; return a.closest('[data-close-pane]')?.getAttribute('data-close-pane') ?? 'main'; })()`);
  const noteShown = () => M.eval(`[...document.querySelectorAll('[role=status], [role=alert], [data-toast], li')].some((n) => n.textContent?.includes('Nothing to close')) || document.body.innerText.includes('Nothing to close')`);
  // The chat in front, read from the store (the sidebar row keeps the chat's title after its view closes).
  const chatShown = () => M.eval(`window.__idxTest.getState().activeSessionByProject[${JSON.stringify(p1.id)}] === ${JSON.stringify(s1.id)}`);
  const openAlpha = async () => {
    await M.eval(`window.__idxTest.actions.openChat(${JSON.stringify(p1.id)}, ${JSON.stringify(s1.id)})`);
    await until('alpha chat back', chatShown, 8000);
    await sleep(400);
  };
  const waitNoteGone = () => until('note gone', async () => !(await noteShown()), 6000).catch(() => null);

  /** ⌘T x2 then ⌘W until the area is empty, plus one: every step stays in the area. */
  // Pane groups (IDX-1533): the panel holds a group per tool; the walked group goes with its last tab, the other groups (and the panel) stay.
  const groupShown = (kind) => M.eval(`!!document.querySelector('aside[aria-label=Panel] [data-pane="${kind}"]')`);
  const walk = async (name, count, focusArea) => {
    const kind = name.toLowerCase();
    await openAlpha();
    if (!(await panelOpen())) await panelTab('terminal');
    await until('panel open', panelOpen, 5000);
    await focusArea();
    await sleep(400);
    // IDX-1433: a real click puts the pane's own focus (and the "last pane" memory the ⌘T / ⌘W area rule reads) where the person would.
    const fc = await M.eval(`(() => { const e = document.activeElement; if (!e || e === document.body) return null; const r = e.getBoundingClientRect(); return { x: r.left + Math.min(r.width / 2, 40), y: r.top + r.height / 2 }; })()`);
    if (fc) { await M.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: fc.x, y: fc.y, button: 'left', clickCount: 1 }); await M.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: fc.x, y: fc.y, button: 'left', clickCount: 1 }); await sleep(300); }
    const strip0 = await stripCount();
    const k = await count();
    for (let i = 0; i < 2; i++) {
      const n = await count();
      await cmdT();
      await until(`${name} +1`, async () => (await count()) === n + 1, 8000).catch(() => null);
      await sleep(500);
    }
    const afterT = await count();
    check(`${name}: ⌘T x2 adds two ${name} tabs, nothing else`, afterT === k + 2 && (await stripCount()) === strip0, { k, afterT });
    const steps = [];
    await waitNoteGone();
    for (let i = 0; i < afterT; i++) {
      const n = await count();
      await cmdW();
      await until(`${name} -1`, async () => (await count()) === n - 1, 8000).catch(() => null);
      await sleep(450);
      steps.push({ left: await count(), area: await area(), panel: await panelOpen(), group: await groupShown(kind), chat: await chatShown(), note: await noteShown() });
    }
    const last = steps.at(-1);
    check(`${name}: each ⌘W closed one ${name} tab and focus stayed in the panel (never the chat)`,
      steps.every((x, i) => x.left === afterT - i - 1 && x.chat && !x.note && x.area !== 'main' && (x.left === 0 || x.area === 'panel')) && last?.left === 0 && last.group === false, steps);
    await cmdW();
    await sleep(700);
    const extra = { left: await count(), area: await area(), panel: await panelOpen(), group: await groupShown(kind), chat: await chatShown(), note: await noteShown(), strip: await stripCount(), win: await winOpen() };
    check(`${name}: ⌘W with no ${name} tab left says "Nothing to close"; chat, project tabs and window untouched (⌘W x${afterT + 1})`,
      extra.left === 0 && extra.chat && extra.note && extra.strip === strip0 && extra.win && !extra.group && extra.area !== 'main', extra);
    // ⌘T from the emptied area makes that area's item again (never a chat).
    const sess0 = await sessions();
    await cmdT();
    await until(`${name} back`, async () => (await count()) === 1, 8000).catch(() => null);
    check(`${name}: ⌘T in the emptied area opens a ${name} tab again (not a chat)`, (await count()) === 1 && (await sessions()) === sess0 && await chatShown(), { n: await count() });
  };

  // 6. Browser
  await walk('Browser', browserTabs, async () => { await panelTab('browser'); });
  // 7. Terminal
  await walk('terminal', () => termTabs().catch(() => 0), async () => { await panelTab('terminal'); await sleep(300); if ((await termTabs()) > 0) await until('term focus', focusTerm, 8000).catch(() => null); });

  // 8. Chat area with the panel open: the chat view closes, then nothing; never the panel or the project tab.
  {
    await openAlpha();
    if (!(await panelOpen())) await panelTab('terminal');
    await until('panel open', panelOpen, 5000);
    await panelTab('files');
    await waitNoteGone();
    const strip0 = await stripCount();
    await focusComposer();
    await cmdW();
    await sleep(700);
    const one = { chat: await chatShown(), area: await area(), panel: await panelOpen(), strip: await stripCount() };
    // IDX-1433: panes belong to a chat, so the closed chat's panes leave the screen with it (the empty draft has none) and come back with it.
    // ⌘W itself never closes them: reopening the chat below must show them again.
    check('chat area: ⌘W closes the chat view only (focus stays in the chat area; its panes go with it, not closed)', !one.chat && one.area === 'main' && one.strip === strip0, one);
    const more = [];
    for (let i = 0; i < 2; i++) {
      await cmdW();
      const snap = await until('nothing to close', async () => {
        const x = { panel: await panelOpen(), strip: await stripCount(), win: await winOpen(), note: await noteShown(), area: await area() };
        return x.note ? x : null;
      }, 4000).catch(async () => ({ panel: await panelOpen(), strip: await stripCount(), win: await winOpen(), note: await noteShown(), area: await area() }));
      more.push(snap);
    }
    check('chat area: two more ⌘W say "Nothing to close"; panel, project tabs and window untouched', more.every((x) => x.panel === one.panel && x.strip === strip0 && x.win && x.note && x.area === 'main'), more);
    await openAlpha();
    const back = await until('panes back with the chat', panelOpen, 5000).catch(() => false);
    check('chat area: the chat opened again brings its panes back (⌘W closed none of them)', back === true, { back });
  }

  // 9. Projects (IDX-1259: the header has no project tabs and so no strip focus area): ⌘W with focus in the page never closes a project or the window.
  {
    const betaPath = join(DIR, 'projects', 'beta');
    mkdirSync(betaPath, { recursive: true });
    const p2 = await host.call('project.create', { path: betaPath });
    await openProject(M, p2.id);
    await until('two open projects', async () => (await stripCount()) === 2, 8000);
    await waitNoteGone();
    await M.eval(`document.activeElement?.blur?.(); true`);
    await cmdW();
    await sleep(600);
    const projects = () => M.eval(`window.__idxTest.getState().windowProjectIds`);
    const a1 = { open: await stripCount(), header: await headerStrip(), win: await winOpen(), note: await noteShown(), projects: await projects() };
    check('projects: ⌘W closes no project and no window, the header draws no project tab, and it says "Nothing to close"', a1.open === 2 && !a1.header && a1.win && a1.note, a1);
    // Closing a project is the sidebar row menu: use the action it ends in (no confirm; the chats here are idle).
    await M.eval(`window.__idxTest.actions.closeProjectNow(${JSON.stringify(p2.id)})`);
    await until('beta left the window', async () => { const ids = await projects(); return ids.includes(p1.id) && !ids.includes(p2.id); }, 6000).catch(() => null);
    await M.eval(`window.__idxTest.actions.closeProjectNow(${JSON.stringify(p1.id)})`);
    await until('alpha left the window', async () => (await projects()).length === 0, 6000).catch(() => null);
    await sleep(400);
    const a2 = { open: await stripCount(), win: await winOpen(), projects: await projects() };
    check('projects: closing the last project through the action leaves the window open', a2.projects.length === 0 && a2.win, a2);
    await waitNoteGone();
    await cmdW();
    await sleep(600);
    const a3 = { open: await stripCount(), win: await winOpen(), note: await noteShown(), projects: await projects() };
    check('projects: with no project left, ⌘W says "Nothing to close" and the window stays', a3.projects.length === 0 && a3.win && a3.note, a3);
  }
  host.close();
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 600));
  if (run) log('app output tail:', run.output().slice(-1500));
} finally {
  try { page?.close(); } catch { /* closed */ }
  if (run) await run.close();
  await settled(run);
  const left = killLeftovers(DIR);
  check('teardown: no process of this run outlives it', left.length === 0, left.map((r) => r.command.slice(-200)));
}
writeFileSync(join(OUT, 'new-by-focus.json'), JSON.stringify(list, null, 2));
const passed = list.filter((r) => r.ok).length;
log(`${passed}/${list.length} passed — results in ${OUT}`);
process.exit(passed === list.length && list.length > 0 ? 0 : 1);

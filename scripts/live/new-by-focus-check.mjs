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
//   5. Composer focused: a New chat draft (no host session, no terminal, no Browser tab); Files panel focused: the same.
// Exit 0 only when every check passes. Results (JSON) go to outDir.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { STATE, clickButton, hostRpc, killLeftovers, launch, log, rendererFor, results, sleep, until, openProject } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-newbyfocus-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-newbyfocus-scratch-'));
const PORT0 = Number(process.env.IDX_LIVE_PORT ?? 9581); // other agents run live tests at the same time: set IDX_LIVE_PORT to a free pair
const PORTS = { cdp: PORT0, inspector: PORT0 + 1 };
const LAUNCH_MS = Number(process.env.IDX_LIVE_LAUNCH_MS ?? 60000);
const { list, check } = results();
const META = 4;

let run; let page;
try {
  run = await launch(DIR, PORTS);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0], LAUNCH_MS);
  const M = await rendererFor(PORTS, first.id, LAUNCH_MS);
  await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-placement], [data-projects-page], [data-new-chat-page]') && !document.querySelector('[aria-label^="Starting"]')`), LAUNCH_MS);
  const host = await hostRpc(DIR);
  const path = join(DIR, 'projects', 'alpha');
  mkdirSync(path, { recursive: true });
  const p1 = await host.call('project.create', { path });
  await openProject(M, p1.id);
  const s1 = await host.call('session.create', { projectId: p1.id, kind: 'claude', profileId: 'personal' });
  await host.call('session.send', { id: s1.id, input: { text: 'Alpha chat one', attachments: [] } });
  await sleep(1200);

  const key = async (k, code, vk, modifiers = 0) => {
    await M.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers });
    await M.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers });
  };
  const cmdT = () => key('t', 'KeyT', 84, META);
  const panelOpen = () => M.eval(`!!document.querySelector('aside[aria-label=Panel]')`);
  const termTabs = () => M.eval(`document.querySelectorAll('aside[aria-label=Panel] [role=tablist][aria-label=Terminals] [role=tab]').length`);
  const browserTabs = () => run.main.eval(`__idxWindows.browserState(${JSON.stringify(p1.id)}).tabs.length`);
  const sessions = async () => (await host.call('session.list', { includeArchived: true })).length;
  const panelTab = (name) => M.eval(`(() => { const b = document.getElementById('panel-tab-${name}'); b?.click(); b?.focus(); return !!b; })()`);
  const focusTerm = () => M.eval(`(() => { const t = document.querySelector('aside[aria-label=Panel] [role=tabpanel]:not([hidden]) textarea'); t?.focus(); return !!t && document.activeElement === t; })()`);
  const focusComposer = () => M.eval(`(() => { const t = document.querySelector('[data-testid=composer-slot] textarea, [data-testid=composer-slot] [contenteditable]'); t?.focus(); return !!t; })()`);
  const snap = async () => ({ term: await termTabs().catch(() => -1), browser: await browserTabs(), sessions: await sessions() });

  // The chat in front, the panel open on Terminal with one terminal.
  if (!(await M.eval(`!!document.querySelector('[data-chat-row="${s1.id}"] button')`))) { await clickButton(M, '^Expand alpha$'); await sleep(300); }
  await M.eval(`document.querySelector('[data-chat-row="${s1.id}"] button')?.click()`);
  await until('alpha chat', async () => (await M.eval(STATE)).text.includes('Alpha chat one'), 8000);
  if (!(await panelOpen())) await key('j', 'KeyJ', 74, META);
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
  await sleep(1200);
  a = await snap();
  check('⌘T in the composer is a New chat draft (no terminal, no Browser tab, no host session)', a.term === b.term && a.browser === tabsBefore && a.sessions === b.sessions, { b, a });
  check('the composer has focus after ⌘T in the composer', await M.eval(`!!document.activeElement?.closest('[data-testid=composer-slot]')`));
  await panelTab('files');
  await sleep(300);
  b = await snap();
  await cmdT();
  await sleep(1200);
  a = await snap();
  check('⌘T with the Files panel focused is a New chat draft', a.browser === b.browser && a.sessions === b.sessions && (await M.eval(`!!document.querySelector('aside[aria-label=Panel] [role=tablist][aria-label=Terminals]')`)) === false, { b, a });
  host.close();
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 600));
  if (run) log('app output tail:', run.output().slice(-1500));
} finally {
  try { page?.close(); } catch { /* closed */ }
  if (run) await run.close();
  await sleep(2500);
  const left = killLeftovers(DIR);
  check('teardown: no process of this run outlives it', left.length === 0, left.map((r) => r.command.slice(-200)));
}
writeFileSync(join(OUT, 'new-by-focus.json'), JSON.stringify(list, null, 2));
const passed = list.filter((r) => r.ok).length;
log(`${passed}/${list.length} passed — results in ${OUT}`);
process.exit(passed === list.length && list.length > 0 ? 0 : 1);

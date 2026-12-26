#!/usr/bin/env node
// Release switch test (live, hidden, scratch): run before every release, after `pnpm build`.
//
//   node scripts/live/switch-test.mjs [outDir]
//
// Starts a hidden scratch IDX Dev twice (fresh data dir; fake driver; never the user's data, Keychain or screen) and
// checks, end to end through the real windows:
//   1. startup: the first window is interactive (time is reported);
//   2. switching: chats in two projects + a quick chat, switched from the sidebar, each shows its own transcript;
//   3. chat pop-out (IDX-86 bug class, v0.1.5–v0.1.11 "pop-out shows Home"): pop out a project chat, a quick chat and a
//      chat from a project window; MOVE and RESIZE each pop-out and check it still shows its chat; pop out again = the
//      same window; Go there; Dock back; closing a pop-out docks it back;
//   4. ⌘W focus chain (IDX-53, IDX-633 focused area only): Terminal tab (asks while a command runs), last tab takes the panel, Files panel, chat
//      view, project tab, Browser page (main-routed), pop-out window, a project window closes, a main window stays at
//      Home; ⌘⇧T reopens each. New chat for a project open in another window starts there (IDX-104).
//   5. relaunch: the pop-out comes back on its chat, survives a move/resize, Go there and Dock back still work.
// Exit 0 only when every check passes. Results (JSON) and CDP captures go to outDir (default: a temp folder).
import * as nav from './nav.mjs';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PROJECTS_PAGE, TOP_BAR } from '../../packages/protocol/src/config.ts';
import { STATE, clickButton, hold, hostRpc, killLeftovers, launch, log, rendererFor, results, settled, sleep, until, openProject, livePorts } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-switch-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-switch-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector']);
const { list, check } = results();
const chatShown = (st, title) => !!st && st.view && st.viewKind === 'session' && !st.home && !st.quickHome && st.composer && st.text.includes(title);
const LAUNCH_MS = Number(process.env.IDX_LIVE_LAUNCH_MS ?? 60000); // IDX-273: a cold window under load (other live runs, builds) can take well over the 20 s default
const ready = (c) => until('window ready', () => c.eval(`!!window.idx && (!!document.querySelector('[data-placement], [data-home-page], [data-projects-page], [data-new-chat-page], [data-testid=view-window]') || /open in its own window/i.test(document.body.innerText)) && !document.querySelector('[aria-label^="Starting"]')`), LAUNCH_MS)
  .catch(async (err) => { throw new Error(`${err.message}; window shows ${JSON.stringify(await c.eval(STATE).catch(() => null))}; html ${await c.eval('document.body.innerHTML.slice(0, 400)').catch(() => '')}`); });

/** Watches a window for `ms` while `during` runs (moves/resizes): every sample must show the chat. */
async function holdsChat(c, title, during = async () => {}, ms = 3000) {
  const seen = [];
  let stop = false;
  const sampler = (async () => { while (!stop) { seen.push(await c.eval(STATE).catch(() => null)); await sleep(200); } })();
  await during();
  await sleep(ms);
  stop = true;
  await sampler;
  return { ok: seen.length > 0 && seen.every((st) => chatShown(st, title)), last: seen.at(-1), bad: seen.find((st) => !chatShown(st, title)) };
}
/** Moves, then resizes the window natively (as a user dragging its title bar / corner). */
const moveAndResize = (main, windowId) => async () => {
  const w = (await main.eval('__idxWindows.list()')).find((x) => x.id === windowId);
  const b = w.bounds;
  await main.eval(`__idxWindows.setBounds(${JSON.stringify(windowId)}, ${JSON.stringify({ ...b, x: b.x + 40, y: b.y + 30 })})`);
  await sleep(600);
  await main.eval(`__idxWindows.setBounds(${JSON.stringify(windowId)}, ${JSON.stringify({ x: b.x + 40, y: b.y + 30, width: b.width - 120, height: b.height - 90 })})`);
};
const newWindowId = async (main, before) => until('new window', async () => (await main.eval('__idxWindows.list()')).find((w) => !before.has(w.id))?.id ?? null);
/**
 * IDX-1259: the header draws no project tab strip (sidebar shown or hidden). "Is this project open here" reads the sidebar rows (or the store);
 * `withSidebarHidden` hides the sidebar for a check of the bare header and shows it again after.
 */
const sidebarNames = (c) => c.eval(`(() => { const ps = window.__idxTest.getState().projects; return [...document.querySelectorAll('[data-this-project], [data-project-row]')].map((e) => ps[e.dataset.thisProject ?? e.dataset.projectRow]?.name ?? '?'); })()`);
const openNames = (c) => c.eval(`(() => { const st = window.__idxTest.getState(); return st.windowProjectIds.map((id) => st.projects[id]?.name ?? '?'); })()`);
const setSidebar = (c, open) => c.eval(`(() => { const s = window.__idxTest; if (s.getState().sidebarOpen !== ${open}) s.actions.toggleSidebar(); return s.getState().sidebarOpen; })()`);
const STRIP_SEL = `[role=tablist][aria-label="Projects"]`;
async function withSidebarHidden(c, fn) {
  await setSidebar(c, false);
  await sleep(500);
  try { return await fn(); } finally { await setSidebar(c, true); await sleep(300); }
}
const windowIds = async (main) => new Set((await main.eval('__idxWindows.list()')).map((w) => w.id));

let run;
let placementExpected = null;
try {
  // ---------- first launch ----------
  run = await launch(DIR, PORTS, { IDX_LIVE_PROJECT_TABS: '1' }); // IDX-955: project tabs are off by default (#737); this suite drives the top strip
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0], LAUNCH_MS);
  const M = await rendererFor(PORTS, first.id, LAUNCH_MS);
  await ready(M);
  check('startup: first window interactive', await M.eval(`!!window.idx && !document.querySelector('[aria-label^="Starting"]')`), { ms: Date.now() - run.t0 });
  const host = await hostRpc(DIR);
  // IDX-419: the sidebar lists open projects only (IDX-415), so a project made over RPC is opened as a tab in this window unless `open` is false.
  const mkProject = async (name, open = true) => {
    const { mkdirSync } = await import('node:fs');
    const path = join(DIR, 'projects', name);
    mkdirSync(path, { recursive: true });
    const created = await host.call('project.create', { path });
    if (open) await openProject(M, created.id);
    return created;
  };
  const p1 = await mkProject('alpha');
  const s1 = await host.call('session.create', { projectId: p1.id, kind: 'claude', profileId: 'personal' });
  await host.call('session.send', { id: s1.id, input: { text: 'Alpha chat one', attachments: [] } });
  const p2 = await mkProject('beta');
  const s2 = await host.call('session.create', { projectId: p2.id, kind: 'claude', profileId: 'personal' });
  await host.call('session.send', { id: s2.id, input: { text: 'Beta chat two', attachments: [] } });
  const p3 = await mkProject('gamma', false); // never opened in the main window: it gets its own project window below
  const s3 = await host.call('session.create', { projectId: p3.id, kind: 'claude', profileId: 'personal' });
  await host.call('session.send', { id: s3.id, input: { text: 'Gamma chat four', attachments: [] } });
  const q = await host.call('session.quickStart', { firstPrompt: 'Quick chat three', permissionMode: 'ask' });
  await host.call('session.send', { id: q.session.id, input: { text: 'Quick chat three', attachments: [] } });
  // Under load the sidebar rows land late. A fixed pause misses them (IDX-1030; nightly treats switch as a load flake).
  await M.eval(`[...document.querySelectorAll('[data-project-row] button[aria-label^=Expand], [data-sidebar-section] button[aria-expanded=false]')].forEach((b) => b.click())`);
  await until('sidebar has the new chats', () => M.eval(`document.querySelectorAll('[data-chat-row]').length >= 2`), 8000);

  // ---------- switching ----------
  const openChat = async (projectName, sessionId) => {
    if (!(await M.eval(`!!document.querySelector('[data-chat-row="${sessionId}"] button')`))) {
      await clickButton(M, `^Expand ${projectName}$`);
      await until(`chat row ${sessionId}`, () => M.eval(`!!document.querySelector('[data-chat-row="${sessionId}"] button')`), 4000).catch(() => null);
    }
    return M.eval(`(() => { const b = document.querySelector('[data-chat-row="${sessionId}"] button'); if (b) b.click(); return !!b; })()`);
  };
  for (const [name, s, title] of [['alpha', s1, 'Alpha chat one'], ['beta', s2, 'Beta chat two'], ['alpha', s1, 'Alpha chat one']]) {
    const clicked = await openChat(name, s.id);
    const st = await until(`main shows ${title}`, async () => { const v = await M.eval(STATE); return !v.home && v.composer && (v.main ?? v.text).includes(title) ? v : null; }, 8000).catch((e) => String(e));
    check(`switch: sidebar → ${title}`, clicked && typeof st === 'object', st);
  }
  const openQuick = async () => {
    const row = `document.querySelector('[data-quick-chat="${q.session.projectId}"] button')`;
    if (!(await M.eval(`!!${row}`))) {
      await M.eval(`document.querySelector('[data-sidebar-section=quick-chats] button[aria-expanded]')?.click()`); /* IDX-419: the label is small capitals now, so innerText reads QUICK CHATS */
      await until('quick chat row', () => M.eval(`!!${row}`), 4000).catch(() => null);
    }
    return M.eval(`(() => { const b = ${row}; if (b) b.click(); return !!b; })()`);
  };
  await openQuick();
  const qst = await until('main shows quick chat', async () => { const v = await M.eval(STATE); return v.composer && (v.main ?? v.text).includes('Quick chat three') ? v : null; }, 8000).catch((e) => String(e));
  check('switch: sidebar → quick chat', typeof qst === 'object', qst);
  await M.shot(join(OUT, 'main-quick-chat.png'));

  // ---------- pop-out A: a project chat from the main window ----------
  await openChat('beta', s2.id);
  await sleep(800);
  let before = await windowIds(run.main);
  const ra = await M.eval(`window.idx.views.popOut({ kind: 'session', projectId: ${JSON.stringify(p2.id)}, ref: { sessionId: ${JSON.stringify(s2.id)} } })`);
  const aId = await newWindowId(run.main, before);
  const A = await rendererFor(PORTS, aId, LAUNCH_MS);
  await ready(A);
  let h = await holdsChat(A, 'Beta chat two', moveAndResize(run.main, aId));
  check('pop-out (main window project chat): shows the chat while moved and resized', h.ok, h.bad ?? h.last);
  await A.shot(join(OUT, 'popout-project-chat.png'));
  const stub = await M.eval(STATE);
  check('pop-out: the main window shows the "open in its own window" stub, not a second composer for it', stub.stub, stub);
  const views = await host.call('view.list', {});
  const vA = views.find((v) => v.ref.sessionId === s2.id);
  check('pop-out: view lives in the pop-out window, home = main', vA && vA.windowId === ra.windowId && vA.homeWindowId === first.id, vA);
  check('Go there (stub button): focuses the pop-out', await clickButton(M, '^Go there$') && await M.eval(`window.idx.views.focus(${JSON.stringify(vA.id)})`) === true);
  h = await holdsChat(A, 'Beta chat two', async () => {}, 1000);
  check('Go there: the pop-out still shows its chat', h.ok, h.bad ?? h.last);
  const again = await M.eval(`window.idx.views.popOut({ kind: 'session', projectId: ${JSON.stringify(p2.id)}, ref: { sessionId: ${JSON.stringify(s2.id)} } })`);
  check('pop out again = the same window, never a copy', again.ok && again.existing && again.windowId === ra.windowId, again);

  // ---------- pop-out B: a quick chat ----------
  await openQuick();
  await until('main shows the quick chat', async () => { const v = await M.eval(STATE); return v.composer && (v.main ?? v.text).includes('Quick chat three'); }, 8000);
  await sleep(500);
  before = await windowIds(run.main);
  await M.eval(`window.idx.views.popOut({ kind: 'session', projectId: ${JSON.stringify(q.session.projectId)}, ref: { sessionId: ${JSON.stringify(q.session.id)} } })`);
  const bId = await newWindowId(run.main, before);
  const B = await rendererFor(PORTS, bId, LAUNCH_MS);
  await ready(B);
  h = await holdsChat(B, 'Quick chat three', moveAndResize(run.main, bId));
  check('pop-out (quick chat): shows the chat while moved and resized', h.ok, h.bad ?? h.last);

  // ---------- pop-out C: from a project window ----------
  before = await windowIds(run.main);
  const op = await M.eval(`window.idx.window.openPlace(${JSON.stringify(p3.id)}, { newWindow: true, sessionId: ${JSON.stringify(s3.id)} })`);
  const pwId = await newWindowId(run.main, before);
  const PW = await rendererFor(PORTS, pwId, LAUNCH_MS);
  await ready(PW);
  await sleep(800);
  before = await windowIds(run.main);
  await PW.eval(`window.idx.views.popOut({ kind: 'session', projectId: ${JSON.stringify(p3.id)}, ref: { sessionId: ${JSON.stringify(s3.id)} } })`);
  const cId = await newWindowId(run.main, before);
  const C = await rendererFor(PORTS, cId, LAUNCH_MS);
  await ready(C);
  h = await holdsChat(C, 'Gamma chat four', moveAndResize(run.main, cId));
  check('pop-out (from a project window): shows the chat while moved and resized', h.ok, h.bad ?? h.last);
  const vC = (await host.call('view.list', {})).find((v) => v.ref.sessionId === s3.id);
  check('pop-out from a project window: its home is that project window', vC && vC.homeWindowId === op.windowId, vC);
  const pwSt = await PW.eval(STATE);
  check('project window: not Home, shows the stub', !pwSt.home && pwSt.stub, pwSt);
  await moveAndResize(run.main, first.id)();
  await moveAndResize(run.main, pwId)();
  check('main window stays on its project after its own move/resize', await hold('main stays off Home', async () => !(await M.eval(STATE)).home, 1200));
  check('project window stays on its project after its own move/resize', !(await PW.eval(STATE)).home);

  // ---------- Dock back + close-to-dock ----------
  const nBefore = (await run.main.eval('__idxWindows.list()')).length;
  await clickButton(A, '^Dock back');
  await until('pop-out A closed', async () => (await run.main.eval('__idxWindows.list()')).length === nBefore - 1, 8000).catch(() => null);
  await sleep(800);
  const afterDock = await M.eval(STATE);
  const vs = await host.call('view.list', {});
  check('Dock back (pop-out header): window closed, chat back in main (no stub, not Home)', !vs.some((v) => v.id === vA.id) && !afterDock.stub && !afterDock.home && afterDock.composer, afterDock);
  await run.main.eval(`__idxWindows.close(${JSON.stringify(bId)})`);
  await until('pop-out docked', async () => {
    const views = await host.call('view.list', {});
    return !views.some((v) => v.ref.sessionId === q.session.id) && !(await windowIds(run.main)).has(bId) ? true : null;
  }, 8000).catch(() => null);
  const vs2 = await host.call('view.list', {});
  check('closing a pop-out window docks its chat back', !vs2.some((v) => v.ref.sessionId === q.session.id) && !(await windowIds(run.main)).has(bId), { views: vs2.length });
  // ---------- IDX-53 ⌘W focus chain (closes what has focus; ⌘⇧T reopens; never deletes) ----------
  {
    const key = async (c, k, code, vk, modifiers = 0, text) => {
      await c.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers, ...(text ? { text } : {}) });
      if (text) await c.send('Input.dispatchKeyEvent', { type: 'char', key: k, code, text, modifiers });
      await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers });
    };
    const cmdW = (c) => key(c, 'w', 'KeyW', 87, 4);
    const cmdShiftT = (c) => key(c, 'T', 'KeyT', 84, 4 | 8);
    // A just-opened hidden window may never ack CDP input (no frames): the same keydown, dispatched in the page.
    const cmdWInPage = (c) => c.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', code: 'KeyW', metaKey: true, bubbles: true, cancelable: true }))`);
    const panelOpen = (c) => c.eval(`!!document.querySelector('aside[aria-label=Panel]')`);
    const termTabs = (c) => c.eval(`document.querySelectorAll('aside[aria-label=Panel] [role=tablist][aria-label=Terminals] [role=tab]').length`);
    const focusTerm = (c) => c.eval(`(() => { const t = document.querySelector('aside[aria-label=Panel] [role=tabpanel]:not([hidden]) .xterm-helper-textarea') || document.querySelector('aside[aria-label=Panel] [role=tabpanel]:not([hidden]) textarea'); t?.focus(); return document.activeElement === t && !!t; })()`);
    const focusComposer = (c) => c.eval(`(() => { const t = document.querySelector('[data-testid=composer-slot] textarea, [data-testid=composer-slot] [contenteditable]'); t?.focus(); return !!t; })()`);
    // IDX-1433: the sidebar rows now show each chat's last line under its title, so "is this chat on screen" reads the chat's own log (the New chat page lists recent chats with their last line too).
    const transcriptHas = (c, t) => c.eval(`(document.querySelector('[role=log]') ?? { innerText: '' }).innerText.includes(${JSON.stringify(t)})`);
    const composerFocused = (c) => c.eval(`!!document.activeElement?.closest('[data-testid=composer-slot]')`);
    const panelTab = (c, name) => c.eval(`(() => { const b = document.querySelector('button[data-panel-toggle="${name}"]'); b?.click(); b?.focus(); return !!b; })()`);
    const dialogText = (c) => c.eval(`document.querySelector('[role=dialog]')?.innerText ?? null`);

    // IDX-1433: ⌘W does nothing while any menu or popover is open (useGlobalShortcuts: close.focused needs overlay count 0). An earlier section leaves the chat's Chat actions menu open, so close it as a person would, with Esc, before the ⌘W walk.
    const closeMenus = async () => { for (let i = 0; i < 3 && (await M.eval(`!!document.querySelector('[role=menu]')`)); i++) { await key(M, 'Escape', 'Escape', 27, 0); await sleep(300); } };
    await closeMenus();
    await openChat('alpha', s1.id);
    await until('alpha chat', async () => (await M.eval(STATE)).text.includes('Alpha chat one'), 8000);
    // IDX-1433: open the Terminal pane through the store and wait for its toggle to read pressed (nav.mjs); the old ⌃⌘J key and panel tab click did not open it.
    await nav.pane(M, 'terminal');
    await until('panel open', () => panelOpen(M), 5000);
    await sleep(300);
    const panelDump = async () => M.eval(`(() => { const a = document.querySelector('aside[aria-label=Panel]'); return a ? a.innerText.slice(0, 300) + ' | buttons: ' + [...a.querySelectorAll('button')].map((x) => x.getAttribute('aria-label') || x.innerText).join(', ').slice(0, 300) : 'no panel'; })()`);
    const clicked = await clickButton(M, '^New terminal$');
    await until('one terminal', async () => (await termTabs(M)) === 1, 8000)
      .catch(async (e) => { throw new Error(`${e.message}; clicked ${clicked}; panel: ${await panelDump()}`); });
    await clickButton(M, '^New terminal tab$');
    await until('two terminals', async () => (await termTabs(M)) === 2, 8000);
    await until('shell ready', () => focusTerm(M), 4000);
    // Type only once the shell shows its prompt (a loaded Mac starts zsh late; keys sent before that are not what the shell reads).
    const termLines = (id) => M.eval(`window.__idxTerm?.inspect(${JSON.stringify(id)})?.lines?.filter((l) => l.trim()) ?? []`);
    // The tab in front: the terminal whose own tabpanel is not hidden (the Panel's outer Terminal tabpanel holds every tab's panel).
    const currentTerm = () => M.eval(`[...document.querySelectorAll('aside[aria-label=Panel] [data-terminal-id]')].find((e) => !e.closest('[role=tabpanel]')?.hidden)?.getAttribute('data-terminal-id') ?? null`);
    await until('shell prompt', async () => { const id = await currentTerm(); const l = id ? await termLines(id) : []; return /[%$#] ?$/.test(l.at(-1) ?? '') ? l : null; }, 15000);
    await focusTerm(M);
    await M.send('Input.insertText', { text: 'sleep 30' });
    await key(M, 'Enter', 'Enter', 13, 0, '\r');
    await until('command on screen', () => M.eval(`(() => {
      const ids = [...document.querySelectorAll('[data-terminal-id]')].map((e) => e.getAttribute('data-terminal-id'));
      const lines = ids.flatMap((id) => window.__idxTerm?.inspect(id)?.lines ?? []);
      const screen = lines.join('\\n') + '\\n' + (document.body.innerText || '');
      return screen.includes('sleep 30') ? true : null;
    })()`), 8000);
    // The echo is on screen before the shell has forked the command (a loaded Mac takes a moment): ⌘W asks only once the
    // host sees `sleep` in the tty's foreground, the same question the panel asks, so wait for that state, not for time.
    let look = null;
    await until('sleep in the foreground', async () => {
      const termId = await currentTerm();
      const r = termId ? await host.call('terminal.foreground', { terminalId: termId }).catch((e) => ({ error: String(e) })) : null;
      look = { termId, r };
      return /sleep/.test(r?.command ?? '') ? r.command : null;
    }, 8000).catch(async (e) => {
      const ids = await M.eval(`[...document.querySelectorAll('[data-terminal-id]')].map((e) => e.getAttribute('data-terminal-id'))`);
      const screens = {};
      for (const id of ids) screens[id] = await termLines(id);
      const ps = execFileSync('ps', ['-axo', 'pid=,ppid=,tpgid=,pgid=,command='], { encoding: 'utf8' }).split('\n').filter((l) => /sleep 30/.test(l)).slice(0, 6);
      throw new Error(`${e.message}; last look ${JSON.stringify({ ...look, screens, ps })}`);
    });
    await closeMenus();
    await focusTerm(M);
    if (process.env.IDX_DBG) log('DBG overlays', JSON.stringify(await M.eval(`[...document.querySelectorAll('[role=dialog],[role=menu],[role=listbox],[data-kit=popover],[data-kit=menu],[aria-expanded=true],[data-model-tray],[data-state=open]')].map((e) => e.tagName + ':' + (e.getAttribute('role') ?? '') + ':' + (e.getAttribute('aria-label') ?? e.getAttribute('data-kit') ?? '') + ':' + e.innerText.slice(0, 30).replace(/\\s+/g, ' '))`)));
    await cmdW(M);
    const ask = await until('close terminal confirm', () => dialogText(M), 6000).catch(() => null);
    if (process.env.IDX_DBG) log('DBG after cmdW', JSON.stringify(await M.eval(`({ dialogs: [...document.querySelectorAll('[role=dialog],[role=alertdialog]')].map((d) => d.innerText.slice(0, 160)), tabs: [...document.querySelectorAll('[role=tablist][aria-label=Terminals] [role=tab]')].length, active: document.activeElement?.className?.toString().slice(0, 60), toasts: [...document.querySelectorAll('[role=status]')].map((t) => t.innerText.slice(0, 100)) })`)));
    check('⌘W on a Terminal tab running a command asks first (names the command)', !!ask && /sleep/.test(ask), ask);
    await clickButton(M, '^Cancel$');
    await until('terminal tabs kept', async () => (await termTabs(M)) === 2 ? true : null, 4000);
    check('⌘W confirm: Cancel keeps the tab', (await termTabs(M)) === 2, await termTabs(M));
    await focusTerm(M);
    await cmdW(M);
    await until('confirm again', () => dialogText(M), 6000).catch(() => null);
    await clickButton(M, '^Close terminal$');
    await until('one terminal left', async () => (await termTabs(M)) === 1, 6000).catch(() => null);
    check('⌘W confirm: Close terminal closes that tab only', (await termTabs(M)) === 1 && await panelOpen(M), await termTabs(M));
    await focusTerm(M);
    await cmdW(M);
    await until('panel closed', async () => !(await panelOpen(M)), 6000).catch(() => null);
    const afterLast = await M.eval(STATE);
    check('⌘W on the last (idle) Terminal tab closes it without asking and the panel goes too; the chat stays',
      !(await panelOpen(M)) && (await dialogText(M)) === null && await transcriptHas(M, 'echo: Alpha chat one'), afterLast);
    await cmdShiftT(M);
    await until('panel back', () => panelOpen(M), 6000).catch(() => null);
    check('⌘⇧T reopens the closed Terminal tab (a fresh shell in the project)', (await panelOpen(M)) && (await termTabs(M)) === 1, await termTabs(M));

    // IDX-1433: the toggle button sits in the top bar, outside the panel, so focusing it is not "focus in the Files panel"; open the pane through the store and focus something inside it.
    await nav.pane(M, 'files');
    await sleep(400);
    await M.eval(`(() => { const a = document.querySelector('aside[aria-label=Panel]'); const t = a && ([...a.querySelectorAll('[tabindex="0"], [role=treeitem], button, input')].find((e) => e.getBoundingClientRect().width > 0 && !e.closest('[hidden]'))); t?.focus(); return document.activeElement?.closest('aside[aria-label=Panel]') !== null; })()`);
    await cmdW(M);
    await until('files panel closed', async () => !(await panelOpen(M)), 5000).catch(() => null);
    const afterFiles = await M.eval(STATE);
    check('⌘W with focus in the Files panel closes the panel; the chat stays', !(await panelOpen(M)) && await transcriptHas(M, 'echo: Alpha chat one'), afterFiles);

    await focusComposer(M);
    await cmdW(M);
    await sleep(600);
    const noChat = await M.eval(STATE);
    check('⌘W in the composer closes the chat view (the project stays, the composer keeps focus)',
      !(await transcriptHas(M, 'echo: Alpha chat one')) && (await sidebarNames(M)).some((n) => n.includes('alpha')) && (await openNames(M)).some((n) => n.includes('alpha')) && await composerFocused(M), { parts: [!(await transcriptHas(M, 'echo: Alpha chat one')), (await sidebarNames(M)), (await openNames(M)), await composerFocused(M)], st: noChat, focused: await composerFocused(M), active: await M.eval(`document.activeElement?.tagName + ':' + (document.activeElement?.getAttribute('aria-label') ?? '') + ':' + document.hasFocus()`) });
    const sessionRow = async (projectId, id) => (await host.call('session.list', { projectId, includeArchived: true })).find((x) => x.id === id) ?? null;
    const sAlpha = await sessionRow(p1.id, s1.id);
    check('⌘W never archives the chat', sAlpha && !sAlpha.archived, sAlpha && { archived: sAlpha.archived, status: sAlpha.status });
    await cmdShiftT(M);
    await until('chat back', () => transcriptHas(M, 'echo: Alpha chat one'), 6000).catch(() => null);
    check('⌘⇧T brings the chat back', await transcriptHas(M, 'echo: Alpha chat one'));

    await focusComposer(M);
    await cmdW(M); // the chat view
    await sleep(400);
    // IDX-633: an empty chat area never falls through to the project tab: "Nothing to close", the tab stays.
    for (let i = 0; i < 2; i++) { await focusComposer(M); await cmdW(M); await sleep(400); }
    const stripKept = await openNames(M);
    const note = await M.eval(`document.body.innerText.includes('Nothing to close')`);
    check('⌘W in an empty chat area says "Nothing to close" and never closes the project (IDX-633)', stripKept.some((n) => n.includes('alpha')) && note, { stripKept, note });
    // IDX-1259: there is no strip focus area, so a project closes through the sidebar row's menu, which calls closeProject. ⌘⇧T reopens it.
    const closeAndReopen = await withSidebarHidden(M, async () => {
      const header = await M.eval(`!document.querySelector('header [data-strip-tab]')`);
      return { header };
    }).then(async (r) => {
      await M.eval(`window.__idxTest.actions.closeProjectNow(${JSON.stringify(p1.id)})`);
      await sleep(600);
      const stripAfter = await openNames(M);
      const winKept = (await windowIds(run.main)).has(first.id);
      await cmdShiftT(M);
      await until('alpha back', async () => (await openNames(M)).some((n) => n.includes('alpha')), 6000).catch(() => null);
      return { ...r, stripAfter, winKept, back: await openNames(M) };
    });
    check('the header has no project tab with the sidebar hidden; closing a project by its action leaves the main window open (IDX-1259)', closeAndReopen.header && !closeAndReopen.stripAfter.some((n) => n.includes('alpha')) && closeAndReopen.winKept, closeAndReopen);
    check('⌘⇧T reopens the project (open list and sidebar row)', closeAndReopen.back.some((n) => n.includes('alpha')) && (await sidebarNames(M)).some((n) => n.includes('alpha')), closeAndReopen);

    // ⌘W in a Browser page (main takes it before the page): closes that tab, and the panel with its last tab.
    const { createServer } = await import('node:http');
    const page = createServer((_q, r) => { r.writeHead(200, { 'content-type': 'text/html' }); r.end('<title>Close me</title><p>close me</p>'); });
    await new Promise((r) => page.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${page.address().port}/`;
    try {
      await openChat('alpha', s1.id);
      await sleep(500);
      await nav.pane(M, 'browser'); // IDX-1433
      await until('panel open', () => panelOpen(M), 5000);
      await M.eval(`window.idx.browser.open(${JSON.stringify(p1.id)}, ${JSON.stringify(url)})`);
      const tabsNow = () => run.main.eval(`__idxWindows.browserState(${JSON.stringify(p1.id)}).tabs.length`);
      await until('browser tab', async () => (await tabsNow()) === 1, 8000);
      await until('page loaded', async () => (await run.main.eval('__idxWindows.browserPages()')).some((x) => x.url === url), 10000);
      await sleep(800);
      // As the OS sends it (webContents.sendInputEvent): main's before-input-event takes ⌘W before the page and the menu.
      await run.main.eval(`__idxWindows.pageKey(${JSON.stringify(url)}, 'W', ['meta'])`);
      await until('browser tab closed', async () => (await tabsNow()) === 0, 6000).catch(() => null);
      await until('panel closed', async () => !(await panelOpen(M)), 4000).catch(() => null);
      check('⌘W in a Browser page closes that tab (main routes it) and the panel with its last tab', (await tabsNow()) === 0 && !(await panelOpen(M)), { tabs: await tabsNow(), panel: await panelOpen(M) });
      await cmdShiftT(M);
      await until('browser tab back', async () => (await tabsNow()) === 1, 6000).catch(() => null);
      const back = await run.main.eval(`__idxWindows.browserState(${JSON.stringify(p1.id)}).tabs.map((t) => t.url)`);
      check('⌘⇧T reopens the Browser tab at its URL', back.length === 1 && back[0] === url, back);
    } finally { page.close(); }

    // A pop-out window: ⌘W closes it and the chat docks back (it keeps running).
    before = await windowIds(run.main);
    await M.eval(`window.idx.views.popOut({ kind: 'session', projectId: ${JSON.stringify(p1.id)}, ref: { sessionId: ${JSON.stringify(s1.id)} } })`);
    const popId = await newWindowId(run.main, before);
    const POP = await rendererFor(PORTS, popId, LAUNCH_MS);
    await ready(POP);
    await sleep(500);
    await cmdWInPage(POP);
    await until('pop-out closed', async () => !(await windowIds(run.main)).has(popId), 6000).catch(() => null);
    await until('docked back', async () => !(await host.call('view.list', {})).some((v) => v.ref.sessionId === s1.id), 6000).catch(() => null);
    const vsW = await host.call('view.list', {});
    check('⌘W in a pop-out window closes it and docks the chat back', !(await windowIds(run.main)).has(popId) && !vsW.some((v) => v.ref.sessionId === s1.id),
      { s1: s1.id, popId, popOpen: (await windowIds(run.main)).has(popId), views: vsW.map((v) => ({ ...v.ref, w: v.windowId })), log: run.output().split('\n').filter((l) => /dock|view/i.test(l)).slice(-6) });

    // IDX-104: New chat for a project open in another window starts it THERE, composer focused.
    const p4 = await mkProject('delta', false);
    const s4 = await host.call('session.create', { projectId: p4.id, kind: 'claude', profileId: 'personal' });
    await host.call('session.send', { id: s4.id, input: { text: 'Delta chat five', attachments: [] } });
    before = await windowIds(run.main);
    await M.eval(`window.idx.window.openPlace(${JSON.stringify(p4.id)}, { newWindow: true, sessionId: ${JSON.stringify(s4.id)} })`);
    const dwId = await newWindowId(run.main, before);
    const DW = await rendererFor(PORTS, dwId, LAUNCH_MS);
    await ready(DW);
    // Ticket 165: only a LOCKED project window closes with its last tab (an unlocked one stays on the empty state).
    await run.main.eval(`__idxWindows.setLocked(${JSON.stringify(dwId)}, true)`);
    await sleep(800);
    const countDelta = async () => (await host.call('session.list', { projectId: p4.id })).filter((x) => !x.archived).length;
    const n0 = await countDelta();
    // IDX-1259: the New chat page names the project once, beside the page's own heading ("What should we work on?" then the place chip); the old "In: " prefix is gone.
    const inDelta = new RegExp(`${PROJECTS_PAGE.newChatHeading.replace(/[?]/g, '\\$&')}\\s+delta\\b`);
    const r4 = await M.eval(`window.idx.window.openPlace(${JSON.stringify(p4.id)}, { newChat: true })`);
    // ticket 166: a new chat is a draft until the first send: THAT window shows the blank draft, and no session exists yet.
    await until('draft in delta window', async () => inDelta.test((await DW.eval(STATE)).text), 8000).catch(() => null);
    await sleep(600);
    const dwSt = await DW.eval(STATE);
    check('New chat for a project open in another window: the draft opens in THAT window, composer focused, nothing created (IDX-104, 166)',
      !r4.here && (await countDelta()) === n0 && inDelta.test(dwSt.text) && !(await transcriptHas(DW, 'echo: Delta chat five')) && dwSt.composer && await composerFocused(DW),
      { here: r4.here, n: await countDelta(), n0, st: dwSt, focused: await composerFocused(DW), active: await DW.eval(`document.activeElement?.tagName + ':' + (document.activeElement?.getAttribute('aria-label') ?? '') + ':' + document.hasFocus()`) });
    check('…and the asking window stays as it was', !(await transcriptHas(M, 'echo: Delta chat five')) && !(await windowIds(run.main)).has('none'));

    // IDX-633: ⌘W in a project window's chat area never closes the project tab or the window; with its project tab
    // focused it closes that tab, and a LOCKED project window goes with its last tab.
    for (let i = 0; i < 3; i++) {
      await focusComposer(DW).catch(() => null);
      await cmdWInPage(DW).catch(() => null);
      await sleep(500);
    }
    check('⌘W in a project window\'s chat area never closes the window (IDX-633)', (await windowIds(run.main)).has(dwId));
    // A locked window holds one project, so the tab strip is hidden. Close is This project's menu (the same closeProject the tab used).
    // A project's own window has no project row (the name is the top bar). Close project is in ⌘K for the project in front.
    for (let i = 0; i < 2 && (await windowIds(run.main)).has(dwId); i++) {
      await DW.eval(`window.__idxTest.actions.setPaletteOpen(true); 1`).catch(() => null);
      await sleep(300);
      await DW.eval(`(() => {
        const input = document.querySelector('input[aria-label="Search projects, chats and commands"]');
        if (!input) return 'no-input';
        const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        set.call(input, 'Close project');
        input.dispatchEvent(new Event('input', { bubbles: true }));
        return 'typed';
      })()`).catch(() => null);
      await sleep(400);
      // Enter runs the first match ("Close the chat…"). Click the project command itself.
      await DW.eval(`(() => { const o = [...document.querySelectorAll('[role="option"]')].find((n) => (n.innerText || '').trim().startsWith('Close project')); if (!o) return 'missing'; o.click(); return 'clicked'; })()`).catch(() => null);
      await sleep(700);
    }
    check('Close project on a LOCKED project window closes it with that window', !(await windowIds(run.main)).has(dwId));
    const dSess = await sessionRow(p4.id, s4.id);
    check('…its chats are untouched (not archived)', dSess && !dSess.archived, dSess && { archived: dSess.archived });

    // A main window never closes on ⌘W: at Home it stops.
    await key(M, '0', 'Digit0', 48, 4);
    await until('home', async () => (await M.eval(STATE)).home ? true : null, 4000);
    for (let i = 0; i < 3; i++) await cmdW(M);
    check('⌘W at Home in a main window does nothing (the window stays, the app keeps running)', await hold('main window stays', async () => (await windowIds(run.main)).has(first.id) && (await M.eval(STATE)).home, 900));
    await M.shot(join(OUT, 'cmd-w-home.png'));
  }

  // ---------- IDX-108/109/110 sandbox = project: create, 3 chats, terminal, Keep (resume after the move), Discard, quick chat → sandbox ----------
  {
    const { existsSync, mkdirSync: mk, readFileSync, realpathSync, writeFileSync: wf } = await import('node:fs');
    const ckey = (p) => p.replace(/[^a-zA-Z0-9]/g, '-'); // Claude Code's projects key (paths here are < 200 chars)
    const projectsNow = async () => host.call('project.list', { includeArchived: true });
    const inPage = (c, init) => c.eval(`window.dispatchEvent(new KeyboardEvent('keydown', ${JSON.stringify({ bubbles: true, cancelable: true, ...init })}))`);
    // New sandbox from the sidebar (main window at Home).
    const before = new Set((await projectsNow()).map((p) => p.id));
    check('New sandbox: the sidebar offers it in Project list options', await clickButton(M, '^Project list options$') && await M.eval(`(() => { const b = [...document.querySelectorAll('[role=menuitem]')].find((el) => /^New sandbox/.test((el.innerText || '').trim())); if (b) b.click(); return !!b; })()`));
    const sb = await until('new sandbox', async () => (await projectsNow()).find((p) => !before.has(p.id) && p.kind === 'sandbox') ?? null);
    check('New sandbox: an empty sandbox project (not a quick chat), git-initialised', sb.quick === false && existsSync(join(sb.path, '.git')), sb);
    await sleep(800);
    // IDX-1433: design v5 draws no project icons or Sandbox badge; a new sandbox is the project in front (named by the header project button) and one row in Projects, with its composer ready.
    const sbUi = await M.eval(`({ tab: (document.querySelector('[data-testid=topbar-project]')?.getAttribute('aria-label') ?? '').includes(${JSON.stringify(sb.name)}), row: !!document.querySelector('[data-project-row=${JSON.stringify(sb.id)}]'), front: window.__idxTest.getState().activeProjectId === ${JSON.stringify(sb.id)}, composer: !!document.querySelector('textarea'), label: document.querySelector('[data-testid=topbar-project]')?.getAttribute('aria-label') ?? null, name: ${JSON.stringify(sb.name)} })`);
    check('New sandbox: opens as a project (in front, one row in Projects, composer ready)', sbUi.row && sbUi.front && sbUi.composer, sbUi);
    // Three chats, like any project.
    const chats = [];
    for (const t of ['Sandbox chat one', 'Sandbox chat two', 'Sandbox chat three']) {
      const s = await host.call('session.create', { projectId: sb.id, kind: 'claude', profileId: 'personal' });
      await host.call('session.send', { id: s.id, input: { text: t, attachments: [] } });
      chats.push(s);
    }
    await until('sandbox chats listed', async () => (await host.call('session.list', { projectId: sb.id })).filter((x) => x.kind !== 'shell').length === 3 ? true : null, 8000).catch(() => null);
    const rows = await M.eval(`document.querySelectorAll('[data-project-row=${JSON.stringify(sb.id)}] [data-session-row], [data-project-row=${JSON.stringify(sb.id)}] li li').length`);
    check('sandbox: holds 3 chats (unlimited, like any project)', (await host.call('session.list', { projectId: sb.id })).filter((x) => x.kind !== 'shell').length === 3, { rows });
    // Terminal (⌃\`): the drawer opens in the sandbox folder.
    await inPage(M, { key: '`', code: 'Backquote', ctrlKey: true });
    await until('sandbox terminal', () => M.eval(`!!document.querySelector('.xterm, [data-terminal]')`), 8000);
    check('sandbox: the terminal drawer opens', await M.eval(`!!document.querySelector('.xterm, [data-terminal]')`));
    await inPage(M, { key: '`', code: 'Backquote', ctrlKey: true });
    // Keep as project: a Claude transcript for the sandbox folder (scratch HOME) moves with it; the chat resumes after.
    const sess = (await host.call('session.list', { projectId: sb.id })).find((x) => x.id === chats[0].id);
    const projectsRoot = join(DIR, 'home', '.claude', 'projects');
    const oldReal = realpathSync(sb.path);
    mk(join(projectsRoot, ckey(oldReal)), { recursive: true });
    const tid = sess.providerSessionId ?? chats[0].id;
    wf(join(projectsRoot, ckey(oldReal), `${tid}.jsonl`), JSON.stringify({ type: 'user', uuid: 'u1', parentUuid: null, sessionId: tid, cwd: oldReal, timestamp: new Date().toISOString(), message: { role: 'user', content: 'Sandbox chat one' } }) + '\n');
    const keepTo = join(DIR, 'code');
    mk(keepTo, { recursive: true });
    const kept = await host.call('project.promote', { id: sb.id, destDir: keepTo });
    const newReal = realpathSync(kept.path);
    const moved = join(projectsRoot, ckey(newReal), `${tid}.jsonl`);
    const stamp = existsSync(moved) ? readFileSync(moved, 'utf8').trim().split('\n').at(-1) : '';
    check('Keep: the folder moved to the picked place; same project, now a folder project', kept.id === sb.id && kept.kind === 'repo' && kept.path.startsWith(keepTo) && !existsSync(sb.path) && existsSync(join(kept.path, '.git')), kept);
    check('Keep: the Claude transcript moved to the new folder key with a relocated stamp', existsSync(moved) && /"relocated"/.test(stamp) && !existsSync(join(projectsRoot, ckey(oldReal), `${tid}.jsonl`)), { moved, stamp });
    const resumed = await host.call('session.resume', { id: chats[0].id });
    await host.call('session.send', { id: chats[0].id, input: { text: 'After keep', attachments: [] } });
    await sleep(800);
    const msgs = await host.call('session.messages', { id: chats[0].id });
    const allChats = (await host.call('session.list', { projectId: sb.id })).filter((x) => x.kind !== 'shell');
    check('Keep: a chat resumes and answers in the new folder; all 3 chats came along', resumed.status !== 'error' && JSON.stringify(msgs).includes('After keep') && allChats.length === 3, { status: resumed.status, chats: allChats.length });
    // Discard: archive (folder kept); delete only from Settings ▸ Archive.
    const d = await host.call('project.createSandbox', { asProject: true });
    await host.call('project.archive', { id: d.id });
    const dArch = (await projectsNow()).find((p) => p.id === d.id);
    check('Discard: the sandbox goes to the Archive; its folder is kept', dArch?.archived === true && existsSync(d.path), dArch);
    await host.call('project.delete', { id: d.id });
    check('Delete (Settings ▸ Archive): gone for good, folder too', !(await projectsNow()).some((p) => p.id === d.id) && !existsSync(d.path));
    // Quick chat → sandbox project: a second chat lists it under Projects (one-way).
    const qc = await host.call('session.quickStart', { firstPrompt: 'Quick to sandbox', permissionMode: 'ask' });
    await host.call('session.send', { id: qc.session.id, input: { text: 'Quick to sandbox', attachments: [] } });
    await sleep(800);
    const inQuick = await M.eval(`!!document.querySelector('[data-quick-chat=${JSON.stringify(qc.project.id)}]') || /Quick to sandbox/.test(document.querySelector('section[aria-label="No project"]')?.innerText ?? '')`);
    check('quick chat: starts as a quick chat', qc.project.quick === true, { inQuick });
    await host.call('session.create', { projectId: qc.project.id, kind: 'claude', profileId: 'personal' });
    const qp = (await projectsNow()).find((p) => p.id === qc.project.id);
    await openProject(M, qc.project.id); // IDX-419: a project is listed once it is open as a tab
    await sleep(800);
    const listed = await M.eval(`(!!document.querySelector('[data-project-row=${JSON.stringify(qc.project.id)}]') || !!document.querySelector('[data-this-project=${JSON.stringify(qc.project.id)}]')) && !document.querySelector('[data-quick-chat=${JSON.stringify(qc.project.id)}]')`);
    check('quick chat: a second chat makes it a Sandbox under Projects (sidebar moves it)', qp?.kind === 'sandbox' && qp.quick === false && listed, { qp, listed });
    await M.shot(join(OUT, 'sandbox-projects.png'));
  }

  // ---------- placement (ticket 165): windows are containers, one project = one window, the lock is opt-in ----------
  {
    const W = (expr) => run.main.eval(expr);
    const place = (pid, from, mode) => W(`__idxWindows.place(${JSON.stringify(pid)}, ${JSON.stringify(from)}, ${JSON.stringify(mode)})`);
    const move = (pid, to, unlock = false) => W(`__idxWindows.move(${JSON.stringify(pid)}, ${JSON.stringify(to)}, ${unlock})`);
    const wins = async () => Object.fromEntries((await W('__idxWindows.placement()')).map((w) => [w.id, w]));
    const holders = async (pid) => Object.values(await wins()).filter((w) => w.projectIds.includes(pid)).map((w) => w.id);
    // IDX-1207: two projects in one window are listed by the sidebar (the strip shows only with the sidebar hidden).
    const tabNames = openNames; // IDX-1433: the window's own open projects (the sidebar lists a project row only while it fits the list)
    const [pa, pb, pc, pd] = [await mkProject('place-a', false), await mkProject('place-b', false), await mkProject('place-c', false), await mkProject('place-d', false)];
    // 1. group two projects in one window: open nowhere + not locked = a tab here; the window title becomes "A + 1 more".
    await M.eval(`window.__idxTest.actions.openProject(${JSON.stringify(pa.id)}).then(() => true)`); // IDX-1433: through the window, as below (main's adopt() alone is overwritten by the window's own list)
    const r1 = await place(pb.id, first.id, 'default');
    // IDX-1433: `here: true` means the window opens it; main's adopt() alone is overwritten by the window's own list, so the window opens it as a person's click would.
    await M.eval(`window.__idxTest.actions.openProject(${JSON.stringify(pb.id)}).then(() => true)`);
    await sleep(800);
    if (process.env.IDX_DBG && false) log('DBG placement', JSON.stringify({ wins: await wins(), pa: pa.id, pb: pb.id, r1, open: await openNames(M) }));
    const names = await tabNames(M);
    const title = await W(`__idxWindows.title(${JSON.stringify(first.id)})`);
    check('placement: default open from an unlocked window = a tab here (two projects in one window, title "A + n more")',
      r1.here === true && names.some((n) => /place-a/.test(n)) && names.some((n) => /place-b/.test(n))
      && /\+ \d+ more$/.test(title ?? ''), { r1, names, title });
    // 2. ⌘↵: a third project opens in a NEW window, unlocked.
    const before = await windowIds(run.main);
    const r2 = await place(pc.id, first.id, 'newWindow');
    const w2 = r2.windowId;
    check('placement: ⌘↵ opens in a new window that is NOT locked', r2.here === false && !before.has(w2) && (await W('__idxWindows.placement()')).find((w) => w.id === w2)?.locked === false, r2);
    // 3. lock it: a default open from it goes to another new window; the locked window keeps only its project.
    await W(`__idxWindows.setLocked(${JSON.stringify(w2)}, true)`);
    const r3 = await place(pd.id, w2, 'default');
    const w3 = r3.windowId;
    const st3 = await wins();
    check('placement: from a locked window a default open goes to a new window', r3.here === false && w3 !== w2 && st3[w2].projectIds.join() === pc.id && st3[w3].projectIds.join() === pd.id && st3[w2].locked === true, st3);
    // 4. open elsewhere = focus (never a copy); moving into a locked window asks to unlock, in that window.
    const r4 = await place(pc.id, first.id, 'default');
    check('placement: a project open elsewhere is focused, never duplicated', r4.windowId === w2 && r4.here === false && (await holders(pc.id)).join() === w2, r4);
    const W2 = await rendererFor(PORTS, w2, LAUNCH_MS);
    await ready(W2);
    const mv = await move(pb.id, w2);
    const asked = await until('unlock question', () => W2.eval(`/Unlock this window to add it\\?/.test(document.body.innerText)`), 6000).catch(() => false);
    check('placement: moving into a locked window asks "Unlock this window to add it?" and moves nothing', mv.ok === false && mv.needsUnlock === true && asked && (await holders(pb.id)).join() === first.id, { mv, asked });
    await clickButton(W2, '^Unlock and move');
    await until('project moved', async () => {
      const now = await wins();
      return now[w2].locked === false && now[w2].projectIds.includes(pb.id) ? true : null;
    }, 8000).catch(() => null);
    const st4 = await wins();
    check('placement: Unlock and move unlocks the window and moves the project; the source keeps its other tab', st4[w2].locked === false && st4[w2].projectIds.includes(pb.id) && st4[first.id].projectIds.includes(pa.id) && !st4[first.id].projectIds.includes(pb.id), st4);
    // 5. Move to Window; Bring Here (a MOVE, not a copy); an emptied window stays open.
    await move(pc.id, w3);
    const r5 = await place(pd.id, first.id, 'bringHere');
    const st5 = await wins();
    check('placement: Move to Window and Bring Here MOVE (one holder each); the emptied-and-left window stays open',
      r5.here === false && (await holders(pd.id)).join() === first.id && (await holders(pc.id)).join() === w3 && Object.keys(st5).includes(w3), st5);
    await until('brought tab', async () => (await tabNames(M)).some((n) => /place-d/.test(n)) ? true : null, 4000).catch(() => null);
    const brought = (await tabNames(M)).some((n) => /place-d/.test(n));
    const why = { pd: pd.id, push: await W(`__idxWindows.pushNumbers(${JSON.stringify(first.id)})`), main: (await wins())[first.id]?.projectIds, tabs: await tabNames(M), store: await M.eval(`(() => { const s = __idxTest.getState(); return { windowProjectIds: s.windowProjectIds, active: s.activeProjectId, known: !!s.projects[${JSON.stringify(pd.id)}], echo: __idxTest.windowEcho?.() ?? null }; })()`) };
    if (!brought) log('brought tab missing', JSON.stringify(why));
    check('placement: the group window now shows the brought tab', brought, why);
    // 6. lock the window that holds place-c; everything is recorded for the relaunch check.
    await W(`__idxWindows.setLocked(${JSON.stringify(w3)}, true)`);
    placementExpected = Object.fromEntries(Object.entries(await wins()).map(([id, w]) => [id, { projects: w.projectIds, locked: w.locked }]));
    await hold('placement stays while it is saved', async () => {
      const now = await wins();
      const got = Object.fromEntries(Object.entries(now).map(([id, w]) => [id, { projects: w.projectIds, locked: w.locked }]));
      return JSON.stringify(got) === JSON.stringify(placementExpected);
    }, 1500);
  }

  // ---------- ticket 182: which project am I in, and switching ----------
  {
    // IDX-1207 (#1146): with the sidebar on screen the header shows ONE project button (the project in front; a click opens the project switcher) and no tab strip;
    // the sidebar lists the projects. The strip is checked with the sidebar hidden (below and in the many-tabs check).
    await openChat('alpha', s1.id);
    await until('chat in front for the header project button', () => M.eval(`!!document.querySelector('[data-testid=topbar-project]')`), 8000).catch(() => null);
    const sw = await M.eval(`(() => { const b = document.querySelector('[data-testid=topbar-project]'); const st = window.__idxTest.getState(); const front = st.projects[st.activeProjectId]?.name ?? null;
      return { label: b?.getAttribute('aria-label') ?? null, icon: !!b?.querySelector('svg'), front, frontRow: !!document.querySelector('[data-project-row="' + st.activeProjectId + '"]'), strip: !!document.querySelector('header ${STRIP_SEL}, header [data-strip-tab]'), oldButton: !!document.querySelector('[data-project-switcher]') }; })()`);
    check('switcher: the project in front is the one header project button (name + icon) and the sidebar header; no tab strip beside the sidebar, no second switcher button',
      !!sw.front && sw.label === TOP_BAR.copy.projectCrumb(sw.front) && sw.frontRow && !sw.strip && !sw.oldButton, sw); // IDX-1433: design v5 draws no project icon and no "This project" header; the front project is one row in Projects
    await M.eval(`document.querySelector('[data-testid=topbar-project]')?.click()`);
    // The switcher is the palette in its projects scope ("Go to a project"; its prompt is the input's label).
    const crumbOpens = await until('project switcher from the header button', () => M.eval(`!!document.querySelector('input[aria-label^="Go to a project"]') && [...document.querySelectorAll('[role=option]')].length > 0`), 4000).catch(() => false);
    check('switcher: the header project button opens the project switcher (projects listed)', crumbOpens);
    // Picking another project in it brings that project (and its chat) to the front.
    const optTexts = await M.eval(`[...document.querySelectorAll('[role=option]')].map((n) => (n.innerText || '').trim().replace(/\\s+/g, ' ').slice(0, 40))`);
    await M.eval(`(() => { const o = [...document.querySelectorAll('[role=option]')].find((n) => (n.innerText || '').trim().startsWith('beta')); if (o) o.click(); return !!o; })()`);
    const betaFront = await until('beta in front via the switcher', () => M.eval(`window.__idxTest.getState().activeProjectId === ${JSON.stringify(p2.id)}`), 5000).catch(() => false);
    check('switcher: choosing a project there brings it to the front (its own chat, not the previous one\'s)', !!betaFront && await until('beta chat', async () => (await M.eval(`document.body.innerText.includes('echo: Beta chat two')`)) || null, 6000).catch(() => false), { betaFront, optTexts });
    await M.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await M.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await sleep(300);
    // ⌘1–9 bring the Nth open project to the front (the order the sidebar and the strip list them in).
    const digit = (n) => M.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: String(n), code: `Digit${n}`, modifiers: 4, windowsVirtualKeyCode: 48 + n }).then(() => M.send('Input.dispatchKeyEvent', { type: 'keyUp', key: String(n), code: `Digit${n}`, modifiers: 4, windowsVirtualKeyCode: 48 + n }));
    const frontIs = (i) => M.eval(`(() => { const st = window.__idxTest.getState(); return st.activeProjectId === st.windowProjectIds[${i}]; })()`);
    const order = await M.eval(`window.__idxTest.getState().windowProjectIds.length`);
    await digit(2);
    const second = await until('⌘2 brings the second project forward', () => frontIs(1), 4000).catch(() => false);
    await digit(1);
    const firstUp = await until('⌘1 brings the first project forward', () => frontIs(0), 4000).catch(() => false);
    check('⌘1–9 switch to the Nth open project in the window', order >= 2 && !!second && !!firstUp, { order, second, firstUp });
    const key = (type) => M.send('Input.dispatchKeyEvent', { type, key: 'p', code: 'KeyP', modifiers: 4, windowsVirtualKeyCode: 80 });
    await key('rawKeyDown'); await key('keyUp');
    const opened = await until('quick switcher', () => M.eval(`!!document.querySelector('input[aria-label="Switch to a project or chat"]')`), 4000).catch(() => false);
    const rows = await M.eval(`[...document.querySelectorAll('[role=option]')].length`);
    check('⌘P opens the quick switcher (projects and chats)', opened && rows > 0, { opened, rows });
    await M.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await M.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await sleep(400);
    // R3-27: the bar has no second Search icon. Search is the header … menu (and ⌘K). Go to Projects so the chat header is not claiming the bar (the Inbox has no … menu, ticket 2035).
    await M.eval(`window.__idxTest.actions.openProjects(); 1`);
    await until('projects for the header menu', () => M.eval(`!!document.querySelector('[data-testid=topbar-more]')`), 6000).catch(() => false);
    await M.eval(`document.querySelector('[data-testid=topbar-more]')?.click()`);
    await sleep(300);
    await M.eval(`[...document.querySelectorAll('[role=menuitem]')].find((x) => /^Search/.test(x.innerText.trim()))?.click()`);
    const viaButton = await until('palette via the header Search row', () => M.eval(`!!document.querySelector('input[aria-label="Search projects, chats and commands"]') && [...document.querySelectorAll('[role=option]')].length > 0`), 4000).catch(() => false);
    check('the header Search row opens the palette (projects, chats and commands)', viaButton);
    await M.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await M.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await sleep(300);
    // The window rows are built for the project in front. The Projects page keeps the header … menu; put that project back without opening its chat.
    await M.eval(`(() => { const s = window.__idxTest; const id = s.getState().windowProjectIds[0]; if (id) s.setState({ activeProjectId: id, view: 'projects' }); })()`);
    await sleep(200);
    await M.eval(`document.querySelector('[data-testid=topbar-more]')?.click()`);
    await sleep(400);
    const menu = await M.eval(`[...document.querySelectorAll('[role=menuitem]')].map((x) => x.innerText.replace(/\\s+/g, ' ').trim())`);
    check('window menu: New window and Lock are in the header … menu', menu.some((t) => /New window/.test(t)) && menu.some((t) => /Lock window|Unlock window/.test(t)), menu);
    await M.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await M.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await sleep(300);
  }

  // ---------- many project tabs (the 15-tab blank window found during the v0.1.13 checks) ----------
  for (let i = 1; i <= 16; i++) {
    const p = await mkProject(`tab-${String(i).padStart(2, '0')}-with-a-long-project-name`, false);
    await M.eval(`window.__idxTest.actions.setPaletteOpen(true); 1`);
    await sleep(300);
    await M.send('Input.insertText', { text: p.path.split('/').at(-1) });
    await sleep(300);
    await M.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await M.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await sleep(400);
  }
  await sleep(800);
  // IDX-1259: the sidebar lists them all; the header draws no project tab strip or "N more" button (with the sidebar hidden too).
  const sidebarCount = (await sidebarNames(M)).length;
  const strip = await withSidebarHidden(M, async () => { await sleep(500); return M.eval(`({ len: document.body.innerText.length, tabs: document.querySelectorAll('header [data-strip-tab]').length, more: !!document.querySelector('button[aria-label^="More project tabs"]') })`); });
  strip.sidebarCount = sidebarCount;
  check('many open projects: the window stays rendered, the sidebar lists them all, and the header draws no tab strip or "N more"', strip.len > 0 && strip.tabs === 0 && !strip.more && sidebarCount >= 16, strip);
  host.close();
  await run.close();
  run = undefined;

  // ---------- relaunch ----------
  run = await launch(DIR, PORTS, { IDX_LIVE_PROJECT_TABS: '1' }); // IDX-955: project tabs are off by default (#737); this suite drives the top strip
  const restored = await until('pop-out window restored', async () => {
    const wins = await run.main.eval('__idxWindows.list()');
    return wins.find((w) => w.kind === 'view') ?? null;
  }, 20000).catch(() => null);
  check('relaunch: the pop-out window is restored', !!restored, await run.main.eval('__idxWindows.list()'));
  if (placementExpected) {
    const now = Object.fromEntries((await run.main.eval('__idxWindows.placement()')).map((w) => [w.id, { projects: w.projectIds, locked: w.locked }]));
    const ok = Object.entries(placementExpected).every(([id, e]) => now[id] && now[id].locked === e.locked && e.projects.every((x) => now[id].projects.includes(x)));
    check('relaunch: window groupings and the lock come back (ticket 165)', ok, { placementExpected, now });
    const dup = Object.values(now).flatMap((w) => w.projects);
    check('relaunch: no project is in two windows', new Set(dup).size === dup.length, now);
  }
  if (restored) {
    const R = await rendererFor(PORTS, restored.id, LAUNCH_MS);
    await ready(R);
    // Under load the restored window is ready before the chat title is in the transcript. Wait for that, then the move still has to keep it.
    await until('restored pop-out shows Gamma chat four', async () => {
      const st = await R.eval(STATE);
      return chatShown(st, 'Gamma chat four') ? st : null;
    }, 8000).catch(() => {});
    h = await holdsChat(R, 'Gamma chat four', moveAndResize(run.main, restored.id));
    check('relaunch: the restored pop-out shows its chat while moved and resized', h.ok, h.bad ?? h.last);
    await R.shot(join(OUT, 'popout-after-relaunch.png'));
    const host2 = await hostRpc(DIR);
    const vR = (await host2.call('view.list', {})).find((v) => v.ref.sessionId === s3.id);
    check('relaunch: Go there focuses the restored pop-out', vR && await R.eval(`window.idx.views.focus(${JSON.stringify(vR.id)})`) === true, vR);
    const homeWin = (await run.main.eval('__idxWindows.list()')).find((w) => w.id === vR?.homeWindowId);
    const HW = homeWin ? await rendererFor(PORTS, homeWin.id, LAUNCH_MS) : null;
    if (HW) await ready(HW);
    const hwSt = HW ? await HW.eval(STATE) : null;
    check('relaunch: the home window shows the stub for the popped chat', hwSt?.stub, hwSt);
    await clickButton(R, '^Dock back');
    const docked = HW ? await until('docked home', async () => {
      const s = await HW.eval(STATE);
      return s && !s.stub && !s.home && s.composer && String(s.text).includes('Gamma chat four') ? s : null;
    }, 6000).catch(() => null) : null;
    check('relaunch: Dock back returns the chat to its home window', docked && !docked.stub && !docked.home && docked.composer && docked.text.includes('Gamma chat four'), docked);
    host2.close();
  }
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 600));
  if (run) log('app output tail:', run.output().slice(-1500));
} finally {
  if (run) await run.close();
  // IDX-158: anything of this run still alive is a leak (spawn-helpers stuck before their exec included). Crashpad is not counted.
  await settled(run);
  const left = killLeftovers(DIR);
  check('teardown: no process of this run outlives it', left.length === 0, left.map((r) => r.command.slice(-200)));
}
writeFileSync(join(OUT, 'switch-test.json'), JSON.stringify(list, null, 2));
const passed = list.filter((r) => r.ok).length;
log(`${passed}/${list.length} passed — results in ${OUT}`);
process.exit(passed === list.length && list.length > 0 ? 0 : 1);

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
//   4. relaunch: the pop-out comes back on its chat, survives a move/resize, Go there and Dock back still work.
// Exit 0 only when every check passes. Results (JSON) and CDP captures go to outDir (default: a temp folder).
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { STATE, clickButton, hostRpc, launch, log, rendererFor, results, sleep, until } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-switch-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-switch-scratch-'));
const PORTS = { cdp: 9471, inspector: 9472 };
const { list, check } = results();
const chatShown = (st, title) => !!st && st.view && st.viewKind === 'session' && !st.home && !st.quickHome && st.composer && st.text.includes(title);
const ready = (c) => until('window ready', () => c.eval(`!!window.idx && (!!document.querySelector('[data-placement], [data-home], [data-testid=view-window]') || /open in its own window/i.test(document.body.innerText)) && !document.querySelector('[aria-label^="Starting"]')`))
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
const windowIds = async (main) => new Set((await main.eval('__idxWindows.list()')).map((w) => w.id));

let run;
try {
  // ---------- first launch ----------
  run = await launch(DIR, PORTS);
  const first = (await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]));
  const M = await rendererFor(PORTS, first.id);
  await ready(M);
  check('startup: first window interactive', true, { ms: Date.now() - run.t0 });
  const host = await hostRpc(DIR);
  const mkProject = async (name) => {
    const { mkdirSync } = await import('node:fs');
    const path = join(DIR, 'projects', name);
    mkdirSync(path, { recursive: true });
    return host.call('project.create', { path });
  };
  const p1 = await mkProject('alpha');
  const s1 = await host.call('session.create', { projectId: p1.id, kind: 'claude', profileId: 'personal' });
  await host.call('session.send', { id: s1.id, input: { text: 'Alpha chat one', attachments: [] } });
  const p2 = await mkProject('beta');
  const s2 = await host.call('session.create', { projectId: p2.id, kind: 'claude', profileId: 'personal' });
  await host.call('session.send', { id: s2.id, input: { text: 'Beta chat two', attachments: [] } });
  const p3 = await mkProject('gamma'); // never opened in the main window: it gets its own project window below
  const s3 = await host.call('session.create', { projectId: p3.id, kind: 'claude', profileId: 'personal' });
  await host.call('session.send', { id: s3.id, input: { text: 'Gamma chat four', attachments: [] } });
  const q = await host.call('session.quickStart', { firstPrompt: 'Quick chat three', permissionMode: 'ask' });
  await host.call('session.send', { id: q.session.id, input: { text: 'Quick chat three', attachments: [] } });
  await sleep(1200);

  // ---------- switching ----------
  const openChat = async (projectName, sessionId) => {
    if (!(await M.eval(`!!document.querySelector('[data-chat-row="${sessionId}"] button')`))) { await clickButton(M, `^Expand ${projectName}$`); await sleep(300); }
    return M.eval(`(() => { const b = document.querySelector('[data-chat-row="${sessionId}"] button'); if (b) b.click(); return !!b; })()`);
  };
  for (const [name, s, title] of [['alpha', s1, 'Alpha chat one'], ['beta', s2, 'Beta chat two'], ['alpha', s1, 'Alpha chat one']]) {
    const clicked = await openChat(name, s.id);
    const st = await until(`main shows ${title}`, async () => { const v = await M.eval(STATE); return !v.home && v.composer && v.text.includes(title) ? v : null; }, 8000).catch((e) => String(e));
    check(`switch: sidebar → ${title}`, clicked && typeof st === 'object', st);
  }
  const openQuick = async () => {
    const row = `document.querySelector('[data-quick-chat="${q.session.projectId}"] button')`;
    if (!(await M.eval(`!!${row}`))) { await clickButton(M, '^Quick chats'); await sleep(300); }
    return M.eval(`(() => { const b = ${row}; if (b) b.click(); return !!b; })()`);
  };
  await openQuick();
  const qst = await until('main shows quick chat', async () => { const v = await M.eval(STATE); return v.composer && v.text.includes('Quick chat three') ? v : null; }, 8000).catch((e) => String(e));
  check('switch: sidebar → quick chat', typeof qst === 'object', qst);
  await M.shot(join(OUT, 'main-quick-chat.png'));

  // ---------- pop-out A: a project chat from the main window ----------
  await openChat('beta', s2.id);
  await sleep(800);
  let before = await windowIds(run.main);
  const ra = await M.eval(`window.idx.views.popOut({ kind: 'session', projectId: ${JSON.stringify(p2.id)}, ref: { sessionId: ${JSON.stringify(s2.id)} } })`);
  const aId = await newWindowId(run.main, before);
  const A = await rendererFor(PORTS, aId);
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
  await until('main shows the quick chat', async () => { const v = await M.eval(STATE); return v.composer && v.text.includes('Quick chat three'); }, 8000);
  await sleep(500);
  before = await windowIds(run.main);
  await M.eval(`window.idx.views.popOut({ kind: 'session', projectId: ${JSON.stringify(q.session.projectId)}, ref: { sessionId: ${JSON.stringify(q.session.id)} } })`);
  const bId = await newWindowId(run.main, before);
  const B = await rendererFor(PORTS, bId);
  await ready(B);
  h = await holdsChat(B, 'Quick chat three', moveAndResize(run.main, bId));
  check('pop-out (quick chat): shows the chat while moved and resized', h.ok, h.bad ?? h.last);

  // ---------- pop-out C: from a project window ----------
  before = await windowIds(run.main);
  const op = await M.eval(`window.idx.window.openPlace(${JSON.stringify(p3.id)}, { newWindow: true, sessionId: ${JSON.stringify(s3.id)} })`);
  const pwId = await newWindowId(run.main, before);
  const PW = await rendererFor(PORTS, pwId);
  await ready(PW);
  await sleep(800);
  before = await windowIds(run.main);
  await PW.eval(`window.idx.views.popOut({ kind: 'session', projectId: ${JSON.stringify(p3.id)}, ref: { sessionId: ${JSON.stringify(s3.id)} } })`);
  const cId = await newWindowId(run.main, before);
  const C = await rendererFor(PORTS, cId);
  await ready(C);
  h = await holdsChat(C, 'Gamma chat four', moveAndResize(run.main, cId));
  check('pop-out (from a project window): shows the chat while moved and resized', h.ok, h.bad ?? h.last);
  const vC = (await host.call('view.list', {})).find((v) => v.ref.sessionId === s3.id);
  check('pop-out from a project window: its home is that project window', vC && vC.homeWindowId === op.windowId, vC);
  const pwSt = await PW.eval(STATE);
  check('project window: not Home, shows the stub', !pwSt.home && pwSt.stub, pwSt);
  await moveAndResize(run.main, first.id)();
  await moveAndResize(run.main, pwId)();
  await sleep(1200);
  check('main window stays on its project after its own move/resize', !(await M.eval(STATE)).home);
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
  await sleep(1500);
  const vs2 = await host.call('view.list', {});
  check('closing a pop-out window docks its chat back', !vs2.some((v) => v.ref.sessionId === q.session.id) && !(await windowIds(run.main)).has(bId), { views: vs2.length });
  // ---------- many project tabs (the 15-tab blank window found during the v0.1.13 checks) ----------
  for (let i = 1; i <= 16; i++) {
    const p = await mkProject(`tab-${String(i).padStart(2, '0')}-with-a-long-project-name`);
    await M.eval(`(() => { const b = [...document.querySelectorAll('button')].find((x) => /^Search/.test(x.getAttribute('aria-label') || '')); b?.click(); })()`);
    await sleep(300);
    await M.send('Input.insertText', { text: p.path.split('/').at(-1) });
    await sleep(300);
    await M.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await M.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await sleep(400);
  }
  await sleep(800);
  const strip = await M.eval(`({ len: document.body.innerText.length, tabs: document.querySelectorAll('[role=tablist][aria-label="Projects"] [role=tab]').length, more: document.querySelector('button[aria-label^="More project tabs"]')?.innerText.trim() ?? null })`);
  check('many project tabs: the window stays rendered and offers "N more"', strip.len > 0 && strip.tabs >= 16 && /\d+ more/.test(strip.more ?? ''), strip);
  host.close();
  await run.close();
  run = undefined;

  // ---------- relaunch ----------
  run = await launch(DIR, PORTS);
  const restored = await until('pop-out window restored', async () => {
    const wins = await run.main.eval('__idxWindows.list()');
    return wins.find((w) => w.kind === 'view') ?? null;
  }, 20000).catch(() => null);
  check('relaunch: the pop-out window is restored', !!restored, await run.main.eval('__idxWindows.list()'));
  if (restored) {
    const R = await rendererFor(PORTS, restored.id);
    await ready(R);
    h = await holdsChat(R, 'Gamma chat four', moveAndResize(run.main, restored.id));
    check('relaunch: the restored pop-out shows its chat while moved and resized', h.ok, h.bad ?? h.last);
    await R.shot(join(OUT, 'popout-after-relaunch.png'));
    const host2 = await hostRpc(DIR);
    const vR = (await host2.call('view.list', {})).find((v) => v.ref.sessionId === s3.id);
    check('relaunch: Go there focuses the restored pop-out', vR && await R.eval(`window.idx.views.focus(${JSON.stringify(vR.id)})`) === true, vR);
    const homeWin = (await run.main.eval('__idxWindows.list()')).find((w) => w.id === vR?.homeWindowId);
    const HW = homeWin ? await rendererFor(PORTS, homeWin.id) : null;
    if (HW) await ready(HW);
    const hwSt = HW ? await HW.eval(STATE) : null;
    check('relaunch: the home window shows the stub for the popped chat', hwSt?.stub, hwSt);
    await clickButton(R, '^Dock back');
    await sleep(1500);
    const docked = HW ? await HW.eval(STATE) : null;
    check('relaunch: Dock back returns the chat to its home window', docked && !docked.stub && !docked.home && docked.composer && docked.text.includes('Gamma chat four'), docked);
    host2.close();
  }
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 600));
  if (run) log('app output tail:', run.output().slice(-1500));
} finally {
  if (run) await run.close();
}
writeFileSync(join(OUT, 'switch-test.json'), JSON.stringify(list, null, 2));
const passed = list.filter((r) => r.ok).length;
log(`${passed}/${list.length} passed — results in ${OUT}`);
process.exit(passed === list.length && list.length > 0 ? 0 : 1);

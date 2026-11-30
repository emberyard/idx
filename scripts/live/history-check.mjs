#!/usr/bin/env node
// Back / Forward between chats (IDX-697): live, hidden scratch IDX Dev, fake driver, CDP only. Run after `pnpm build`:
//
//   scripts/live/live-lock.sh history pnpm live:history [outDir]
//
// Two projects (alpha with two chats, beta with one), real keys and real wheel events through CDP:
//   1. The header has Back and Forward; at the start of the trail both are dimmed (aria-disabled), the tooltip names ⌘[ / ⌘].
//   2. Open alpha one, alpha two, beta's chat: ⌘[ goes to alpha two, again to alpha one (Back dimmed), ⌘] comes forward.
//   3. The header buttons go the same way; the sidebar rows keep their order through every step.
//   4. A project switch is a step too: Back from beta returns to the alpha chat that was in front.
//   5. Typing in the message box: ⌘[ keeps the caret in the message box of the chat that comes up.
//   6. A two-finger sideways swipe on the chat goes Back (swipe right) and Forward (swipe left), once per gesture; a vertical scroll does
//      nothing, also when it curves sideways at its end (IDX-715).
//   7. Browser panel in focus: ⌘[ / ⌘] are the Browser's, the chat does not move.
//   8. The trail is saved with the window layout.
//   9. IDX-731: window-state pushes are numbered. Across repeated Back/Forward project switches the front project never flashes the one
//      just left (sampled every frame), and a push made before main saw the window's latest change (a late echo) is ignored, while a
//      current one is applied. Run it under load: LOAD=1 or another live suite alongside (`pnpm live:history` next to `pnpm live:sidebar`).
// Pictures (1440x900 window): dimmed / active header. Exit 0 only when every check passes. Results (JSON) go to outDir.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { STATE, clickButton, hold, hostRpc, killLeftovers, launch, log, rendererFor, results, settled, sleep, until, openProject, livePorts } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-history-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-history-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector']);
const LAUNCH_MS = Number(process.env.IDX_LIVE_LAUNCH_MS ?? 60000);
const { list, check } = results();
// CDP modifier bits: Meta is 4, Ctrl is 2. `mod` is Command on darwin and Control everywhere else (shortcuts.ts).
const META = process.platform === 'darwin' ? 4 : 2;
const BACK_CHORD = process.platform === 'darwin' ? '⌘[' : 'Ctrl+[';
const BACK_TIP = process.platform === 'darwin' ? /⌘\[/ : /Ctrl\+\[/;

let run;
try {
  run = await launch(DIR, PORTS);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0], LAUNCH_MS);
  const M = await rendererFor(PORTS, first.id, LAUNCH_MS);
  await M.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }).catch(() => null);
  await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-placement], [data-home-page], [data-projects-page], [data-new-chat-page]') && !document.querySelector('[aria-label^="Starting"]')`), LAUNCH_MS);
  const host = await hostRpc(DIR);

  const mk = async (name) => {
    const path = join(DIR, 'projects', name);
    mkdirSync(path, { recursive: true });
    return host.call('project.create', { path });
  };
  const chat = async (projectId, text) => {
    const s = await host.call('session.create', { projectId, kind: 'claude', profileId: 'personal' });
    await host.call('session.send', { id: s.id, input: { text, attachments: [] } });
    return s;
  };
  const alpha = await mk('alpha');
  const beta = await mk('beta');
  await openProject(M, alpha.id);
  await openProject(M, beta.id);
  const a1 = await chat(alpha.id, 'Alpha chat one');
  const a2 = await chat(alpha.id, 'Alpha chat two');
  const b1 = await chat(beta.id, 'Beta chat one');
  await until('three chats on the host', async () => {
    const ids = new Set((await host.call('session.list', {})).map((s) => s.id));
    return ids.has(a1.id) && ids.has(a2.id) && ids.has(b1.id) ? true : null;
  }, 8000);

  const key = async (k, code, vk, modifiers = 0) => {
    await M.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers });
    await M.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers });
  };
  const cmdBack = () => key('[', 'BracketLeft', 219, META);
  const cmdFwd = () => key(']', 'BracketRight', 221, META);
  const shown = async () => (await M.eval(STATE)).main;
  const front = (re) => until(`chat showing ${re}`, async () => new RegExp(re).test(await shown()), 8000);
  const rows = () => M.eval(`[...document.querySelectorAll('[data-chat-row]')].map((r) => r.getAttribute('data-chat-row'))`);
  const btn = (which) => M.eval(`(() => { const b = document.querySelector('[data-history=${which}]'); return b ? { disabled: b.getAttribute('aria-disabled'), label: b.getAttribute('aria-label') } : null; })()`);
  const clickBtn = (which) => M.eval(`document.querySelector('[data-history=${which}]')?.click()`);
  const openChat = async (s, projectName) => {
    await until(`chat row ${s.id}`, async () => {
      if (await M.eval(`!!document.querySelector('[data-chat-row="${s.id}"] button')`)) return true;
      await clickButton(M, `^Expand ${projectName}$`);
      await M.eval(`[...document.querySelectorAll('[data-show-all-chats]')].forEach((b) => b.click())`);
      return null;
    }, 8000);
    await M.eval(`document.querySelector('[data-chat-row="${s.id}"] button').click()`);
  };
  // IDX-1259: the header has no project tabs; a project switch goes through the same action the sidebar row and ⌘1–9 call.
  const strip = (p) => M.eval(`(() => { window.__idxTest.actions.openProject(${JSON.stringify(p.id)}); return true; })()`);

  // Expand both projects so every row is in the DOM, then walk: alpha one, alpha two, beta (project switch), beta's chat.
  await clickButton(M, '^Expand alpha$');
  await clickButton(M, '^Expand beta$');
  await openChat(a1, 'alpha');
  await front('Alpha chat one');
  await until('trail start dimmed', async () => {
    const b = await btn('back'); const f = await btn('forward');
    return b?.disabled === 'true' && f?.disabled === 'true' ? true : null;
  }, 8000);
  const start = { back: await btn('back'), fwd: await btn('forward') };
  check('1. at the start of the trail Back and Forward exist and both are dimmed', start.back?.disabled === 'true' && start.fwd?.disabled === 'true', start);
  await M.shot(join(OUT, 'header-dimmed.png'));
  await openChat(a2, 'alpha');
  await front('Alpha chat two');
  await strip(beta);
  await until('beta in front', async () => /Beta|beta/.test(await shown()) || (await M.eval(STATE)).composer, 8000);
  await openChat(b1, 'beta');
  await front('Beta chat one');
  // The sidebar lists the chats of the project in front first, so compare each project's own chats: their order must not move.
  // Other projects are one line until expanded, and a project you leave folds again. Expand before each snapshot so the order check sees every chat.
  const revealLists = async () => {
    await M.eval(`(() => {
      for (const name of ['alpha', 'beta']) {
        const b = [...document.querySelectorAll('button')].find((x) => new RegExp('^Expand ' + name + '$', 'i').test((x.getAttribute('aria-label') || x.innerText || '').trim()));
        if (b) b.click();
      }
      [...document.querySelectorAll('[data-show-all-chats]')].forEach((b) => b.click());
    })()`);
    await until('every chat row is listed', async () => {
      const have = await rows();
      return have.includes(a1.id) && have.includes(a2.id) && have.includes(b1.id) ? true : null;
    }, 8000);
  };
  const own = async (ids) => JSON.stringify((await rows()).filter((id) => ids.includes(id)));
  await revealLists();
  const order0 = { alpha: await own([a1.id, a2.id]), beta: await own([b1.id]) };
  const at3 = await until('three places', async () => {
    const b = await btn('back'); const f = await btn('forward');
    return b?.disabled === 'false' && f?.disabled === 'true' ? { back: b, fwd: f } : null;
  }, 8000);
  check('after three places Back is lit, Forward dimmed', at3.back?.disabled === 'false' && at3.fwd?.disabled === 'true', at3);
  await M.shot(join(OUT, 'header-active.png'));

  // 2/4. Keys, including the project switch.
  await cmdBack();
  await front('Alpha chat two');
  check('2. ⌘[ from beta goes back across the project switch to alpha two', /Alpha chat two/.test(await shown()), await shown());
  await cmdBack();
  await front('Alpha chat one');
  const atStart = { back: await btn('back'), fwd: await btn('forward') };
  check('⌘[ again reaches alpha one; Back is dimmed there and Forward lit', atStart.back?.disabled === 'true' && atStart.fwd?.disabled === 'false', atStart);
  await cmdBack();
  check('⌘[ at the start does nothing', await hold('history stays on the first chat', async () => /Alpha chat one/.test(await shown()), 500), await shown());
  await cmdFwd();
  await front('Alpha chat two');
  check('⌘] goes forward to alpha two', /Alpha chat two/.test(await shown()), await shown());

  // 3. The buttons.
  await clickBtn('forward');
  await front('Beta chat one');
  check('3. the Forward button goes on to beta\'s chat', /Beta chat one/.test(await shown()));
  await clickBtn('back');
  await front('Alpha chat two');
  check('the Back button goes back', /Alpha chat two/.test(await shown()));
  await M.eval(`(() => { const b = document.querySelector('[data-history=back]'); b?.dispatchEvent(new PointerEvent('pointerover', { bubbles: true })); b?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); b?.focus(); return true; })()`);
  const tipText = await until('back tooltip', async () => {
    const text = await M.eval(`[...document.querySelectorAll('[role=tooltip]')].map((t) => t.innerText).join(' | ')`);
    return BACK_TIP.test(text) ? text : null;
  }, 4000).catch(async () => M.eval(`[...document.querySelectorAll('[role=tooltip]')].map((t) => t.innerText).join(' | ')`));
  check(`the tooltip names the key (${BACK_CHORD})`, BACK_TIP.test(tipText), tipText);
  await revealLists();
  const order1 = { alpha: await own([a1.id, a2.id]), beta: await own([b1.id]) };
  check('the sidebar rows kept their order through every step (each project\'s chats)', JSON.stringify(order0) === JSON.stringify(order1), { before: order0, after: order1 });
  // IDX-715: the trail itself, as saved with the window: Back / Forward across a project switch added nothing (main's late echo of
  // an older window state used to be recorded as a new place, so the next Back returned to the chat you had just left).
  const names = { [a1.id]: 'a1', [a2.id]: 'a2', [b1.id]: 'b1' };
  const trailNow = async () => { const h = (await host.call('window.list', {}).catch(() => []))?.[0]?.layout?.chatHistory; return h ? h.places.map((p, i) => (i === h.index ? '*' : '') + (names[p.sessionId] ?? `${p.projectId.slice(0, 6)}/${p.sessionId}`)).join(',') : null; };
  const trail3 = await until('trail saved', async () => ((await trailNow()) === 'a1,*a2,b1' ? 'a1,*a2,b1' : null), 6000).catch(async () => trailNow());
  check('the trail after the buttons is still alpha one, *alpha two, beta (nothing recorded twice)', trail3 === 'a1,*a2,b1', trail3);

  // 5. Typing: the caret stays in the message box.
  const composerFocused = () => M.eval(`!!document.activeElement && !!document.activeElement.closest('[data-testid=composer-slot]')`);
  await M.eval(`(() => { const t = document.querySelector('[data-testid=composer-slot] textarea, [data-testid=composer-slot] [contenteditable]'); t?.focus(); return !!t; })()`);
  await M.send('Input.insertText', { text: 'typing now' });
  await cmdBack();
  const landed5 = await front('Alpha chat one').then(() => 'Alpha chat one').catch(async () => (await shown()).slice(0, 60));
  check('⌘[ from alpha two goes back to alpha one', landed5 === 'Alpha chat one', { landed: landed5, trail: await trailNow() });
  await until('message box focused after Back', composerFocused, 4000).catch(() => null);
  check('5. ⌘[ while typing: the caret is in the message box of the chat that came up', await composerFocused(), await M.eval(`document.activeElement?.tagName + ' ' + (document.activeElement?.getAttribute('aria-label') ?? '')`));
  await cmdFwd();
  await front('Alpha chat two').catch(() => null); // IDX-715: the step lands before the swipe baseline is taken
  await until('message box focused after Forward', composerFocused, 4000).catch(() => null);
  check('⌘] while typing: same', await composerFocused());

  // 6. Swipe: real wheel events over the chat area.
  const where = await M.eval(`(() => { const r = (document.querySelector('[data-transcript-scroller]') ?? document.querySelector('main')).getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
  // IDX-715: the renderer's own record of each gesture (largest gap between wheel events as the page saw them), so a gesture the
  // busy Mac split in two (gap over settleMs) is told apart from a wrong result.
  await M.eval(`(() => { window.__wheelLog = []; window.addEventListener('wheel', (e) => window.__wheelLog.push(e.timeStamp), { capture: true, passive: true }); return true; })()`);
  const wheel = async (dx, dy, n) => { for (let i = 0; i < n; i++) { await M.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: where.x, y: where.y, deltaX: dx, deltaY: dy }); await sleep(16); } };
  const settleMs = 450;
  const gesture = async (parts) => {
    await M.eval(`window.__wheelLog = []`);
    for (const [dx, dy, n] of parts) await wheel(dx, dy, n);
    const ts = await M.eval(`window.__wheelLog`);
    return { events: ts.length, maxGapMs: Math.round(ts.slice(1).reduce((m, t, i) => Math.max(m, t - ts[i]), 0)) };
  };
  const here = async () => (await shown()).match(/Alpha chat (one|two)|Beta chat one/)?.[0] ?? null;
  // IDX-715: the place in front must have settled (the ⌘] above can still be landing on a busy Mac) before it is the baseline.
  const settled = async () => {
    let last = await here(); let since = Date.now();
    await until('chat in front settled', async () => { const now = await here(); if (now !== last) { last = now; since = Date.now(); } return now !== null && Date.now() - since >= 800; }, 10000).catch(() => null);
    return last;
  };
  // Waits up to 8 s for the place in front to satisfy `ok`, else returns what is there.
  const landed = async (ok) => (await until('chat in front', async () => { const h = await here(); return ok(h) ? h : null; }, 8000).catch(() => null)) ?? await here();
  // A swipe that the Mac split into two gestures (gap over settleMs) is replayed once, and the gap is reported.
  const swipe = async (dx) => { let g = await gesture([[dx, 1, 8]]); if (g.maxGapMs > settleMs) g = { retried: g, ...(await gesture([[dx, 1, 8]])) }; return g; };
  await M.eval(`document.activeElement?.blur()`);
  const before = await settled();
  const vert = await gesture([[0, 60, 25]]);
  check('6. a vertical scroll does not navigate', (await settled()) === before, { before, after: await here(), vert });
  // IDX-715: a scroll that curves sideways at its end (one gesture: down, then 240 px sideways) is still a scroll.
  const curve = await gesture([[0, 60, 20], [-30, 2, 8]]);
  check('a vertical scroll that curves sideways at its end does not navigate', (await settled()) === before, { before, after: await here(), curve });
  check('the place in front stays put before the next gesture', await hold('back stays', async () => (await here()) === before, 650));
  const right = await swipe(-40);
  await landed((h) => h !== null && h !== before);
  const afterRight = await settled(); // settled, so a second Back from the same gesture would show
  check('a two-finger swipe right goes Back, once', afterRight !== before && afterRight !== null, { before, afterRight, right });
  check('Back stays the place in front before Forward', await hold('forward waits', async () => (await here()) === afterRight, 650));
  const left = await swipe(40);
  const afterLeft = await landed((h) => h === before);
  check('a swipe left goes Forward', afterLeft === before, { expected: before, got: afterLeft, left });

  // 7. Browser panel in focus keeps its own keys.
  // IDX-1499: the side panel is pane groups now (IDX-1259, `section[data-pane=<kind>]`); there is no `aside[aria-label=Panel]` to open first.
  // The Browser toggle opens its pane; it is pressed only when the pane is not already there (a second press would close it).
  // The toggle lives in the window's top bar now, so focus goes to the pane itself (its address field, else its first control).
  await M.eval(`(() => { const b = document.querySelector('button[data-panel-toggle="browser"]'); if (!document.querySelector('[data-pane=browser]')) b?.click(); return !!b; })()`);
  await until('browser pane open', () => M.eval(`!!document.querySelector('[data-pane=browser]')`), 5000);
  await M.eval(`(() => { const p = document.querySelector('[data-pane=browser]'); const t = p?.querySelector('input') ?? p?.querySelector('button, [tabindex]'); t?.focus(); return !!t; })()`);
  await until('browser pane focused', () => M.eval(`!!document.activeElement?.closest('[data-pane=browser]')`), 4000);
  const beforeBrowser = await here();
  await cmdBack();
  check('7. ⌘[ with the Browser panel in focus leaves the chat alone', await hold('browser keeps the chat', async () => (await here()) === beforeBrowser, 700), { beforeBrowser, now: await here() });

  // 9. IDX-731: numbered window-state pushes.
  if (await M.eval(`!!document.querySelector('[data-pane=browser]')`)) { await M.eval(`document.querySelector('button[data-panel-toggle="browser"]')?.click(); 0`); await until('browser pane closed', () => M.eval(`!document.querySelector('[data-pane=browser]')`), 4000); } // step 7 opened the Browser pane: close it
  await M.eval(`(() => { document.activeElement?.blur?.(); document.querySelector('[data-testid=composer-slot] textarea, [data-testid=composer-slot] [contenteditable]')?.focus(); return true; })()`); // step 7 left the Browser panel in focus: its keys are not Back / Forward
  await M.eval(`(() => { window.__fronts = []; const tick = () => { const p = window.__idxTest.getState().activeProjectId; if (window.__fronts.at(-1) !== p) window.__fronts.push(p); requestAnimationFrame(tick); }; tick(); return true; })()`);
  const fronts = () => M.eval(`window.__fronts.slice()`);
  const activeNow = () => M.eval(`window.__idxTest.getState().activeProjectId`);
  // Walk to a place in beta, then Back / Forward across the project switch several times.
  await openChat(b1, 'beta'); await front('Beta chat one');
  await until('beta is the saved place', async () => { const t = await trailNow(); return t && /\*b1$/.test(t) ? t : null; }, 6000);
  let flashes = [];
  for (let i = 0; i < 6; i++) {
    const wantAlpha = i % 2 === 0;
    await M.eval(`window.__fronts = [window.__idxTest.getState().activeProjectId]`);
    try {
      if (wantAlpha) { await cmdBack(); await front('Alpha chat two|Alpha chat one'); } else { await cmdFwd(); await front('Beta chat one'); }
    } catch (err) { flashes.push({ i, error: String(err?.message ?? err), shown: String(await shown()).slice(0, 80), trail: await trailNow() }); break; }
    await sleep(700); // a late push from main, if any, lands here
    const seq = await fronts();
    const target = wantAlpha ? alpha.id : beta.id;
    // exactly one change of front project (from -> target); a flash shows as from -> target -> from -> target
    if (seq.length !== 2 || seq.at(-1) !== target) flashes.push({ i, seq });
  }
  check('9. across six Back/Forward project switches the front project changed once each time (no flash of the one just left)', flashes.length === 0, flashes);
  // A late echo: main numbers its pushes and the window drops one made before main saw the window's latest change.
  const winId = first.id;
  const nums = await run.main.eval(`__idxWindows.pushNumbers(${JSON.stringify(winId)})`);
  const here0 = await activeNow();
  const other = here0 === alpha.id ? beta.id : alpha.id;
  const base = await host.call('window.list', {}).then((l) => l?.[0]).catch(() => null);
  const projectIds = base?.projectIds ?? [alpha.id, beta.id];
  const stale = { id: winId, projectIds, activeProjectId: other, layout: base?.layout ?? null, seq: (nums.seq ?? 0) + 100, rev: Math.max(0, (nums.rev ?? 0) - 1) };
  await M.eval(`window.__fronts = [window.__idxTest.getState().activeProjectId]`);
  await run.main.eval(`__idxWindows.sendState(${JSON.stringify(winId)}, ${JSON.stringify(stale)})`);
  check('a push made before main applied the window\'s latest change (older rev) is ignored', await hold('stale push ignored', async () => (await activeNow()) === here0 && (await fronts()).length === 1, 600), { here0, now: await activeNow(), fronts: await fronts() });
  const current = { ...stale, seq: (nums.seq ?? 0) + 101, rev: nums.rev ?? 0 };
  await run.main.eval(`__idxWindows.sendState(${JSON.stringify(winId)}, ${JSON.stringify(current)})`);
  await until('a current push is applied', async () => (await activeNow()) === other, 4000).catch(() => null);
  check('a current push (it includes the window\'s latest change) is applied', (await activeNow()) === other, { other, now: await activeNow() });
  const replay = { ...current, seq: (nums.seq ?? 0) + 50, activeProjectId: here0 };
  await run.main.eval(`__idxWindows.sendState(${JSON.stringify(winId)}, ${JSON.stringify(replay)})`);
  check('a push with an older number than one already received is ignored', await hold('old push ignored', async () => (await activeNow()) === other, 600), { other, now: await activeNow() });
  await run.main.eval(`__idxWindows.sendState(${JSON.stringify(winId)}, ${JSON.stringify({ ...current, seq: (nums.seq ?? 0) + 102, activeProjectId: here0 })})`);
  check('the window comes back to its project', await until('window back on its project', async () => (await activeNow()) === here0, 4000).catch(() => false));

  // 8. Saved with the window.
  const saved = await run.main.eval(`JSON.stringify(__idxWindows.list().map((w) => w.layout?.chatHistory ?? null))`).catch(() => null);
  const state = await host.call('window.list', {}).catch(() => null);
  const persisted = JSON.stringify(state ?? saved ?? '');
  check('8. the trail is saved with the window layout', /chatHistory/.test(persisted) && persisted.includes(a1.id), persisted.slice(0, 300));
} finally {
  if (run) await run.close();
  await settled(run);
  const left = killLeftovers(DIR);
  check('teardown: no process of this run outlives it', left.length === 0, left.map((r) => r.command.slice(-200)));
}
writeFileSync(join(OUT, 'history.json'), JSON.stringify(list, null, 2));
const passed = list.filter((r) => r.ok).length;
log(`${passed}/${list.length} passed — results in ${OUT}`);
process.exit(passed === list.length && list.length > 0 ? 0 : 1);

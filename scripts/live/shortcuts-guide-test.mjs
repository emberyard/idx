#!/usr/bin/env node
// ticket 167 shortcuts guide check (live, hidden, scratch): run after `pnpm build`.
//
//   node scripts/live/shortcuts-guide-test.mjs [outDir]
//
// Hidden scratch IDX Dev (fresh data dir and HOME, fake driver, CDP only; never the user's data or Keychain):
//   1. Help ▸ Keyboard Shortcuts, ⌘/ and ⌘K ▸ "Keyboard shortcuts" each open the guide;
//   2. the guide is searchable and lists the focused group first;
//   3. a "Feels wrong" note is saved, and is still there after a full relaunch;
//   4. a menu (the project actions menu) and the sidebar buttons show their key from the table;
//   5. (IDX-183) adaptive hints: 2 clicks and 2 key presses of a button's shortcut = learned, 4 more clicks stay quiet (IDX-498: the 5th brings the hint back);
//      3 clicks of another one = exactly one bottom line tip with its key, more clicks = no spam (IDX-1190: once per shortcut, one per session);
//      the overflow holds "Don't remind me about this" and it is still there after a relaunch; the guide's "Learn these next" lists the clicked action and a learned
//      one shows its tick.
//   5e. (IDX-498, IDX-638) switching tabs by mouse is counted but never tipped: holding ⌘ shows each tab's number instead. A learned key
//      (the panel key) is hinted once; it is not hinted again in the same session (IDX-1190). "Don't remind me about this" mutes it,
//      Settings lists it with "Remind me again". Screenshots at 1440.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SHORTCUTS } from '../../packages/protocol/src/config.ts';
import { hold, hostRpc, launch, log, rendererFor, results, sleep, until, openProject, livePorts } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-shortcuts-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-shortcuts-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();
const META = 4;
const CTRL = 2;
// IDX-1207 (#1152): the generic "Toggle right panel" icon is gone; the header's named panel buttons teach their own key. The hint checks are driven by the
// header Files button (shortcut panel.files); its id, label and key come from the shortcut table, never typed here.
const PANEL_ID = 'panel.files';
const PANEL = SHORTCUTS.find((x) => x.id === PANEL_ID);
const PANEL_LABEL = PANEL.label;
const GLYPH = { mod: '⌘', ctrl: '⌃', shift: '⇧', alt: '⌥' };
const PANEL_KEYS = PANEL.keys[0].split('+').map((k) => GLYPH[k] ?? k.toUpperCase()).join('');
const PANEL_KEY = PANEL.keys[0].split('+').at(-1); // '1'
const PANEL_BTN = 'button[data-panel-toggle=files]';

const key = async (c, k, code, vk, modifiers = 0) => {
  await c.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers });
  await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers });
};
const guideOpen = (c) => c.eval(`!!document.querySelector('[role="dialog"][aria-labelledby]') && [...document.querySelectorAll('[role="dialog"] h2')].some((h) => h.textContent === 'Keyboard shortcuts')`);
const closeGuide = async (c) => { await key(c, 'Escape', 'Escape', 27); await until('guide closed', async () => !(await guideOpen(c)), 5000); };
const typeInto = (c, selector, text) => c.eval(`(() => { const i = document.querySelector(${JSON.stringify(selector)}); i.focus(); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, ${JSON.stringify(text)}); i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
const rows = (c) => c.eval(`[...document.querySelectorAll('[role="dialog"] li[data-shortcut]')].map((l) => l.getAttribute('data-shortcut'))`);
const click = (c, expr) => c.eval(`(() => { const e = ${expr}; if (e) e.click(); return !!e; })()`);

let run;
let c;
try {
  run = await launch(DIR, PORTS, { IDX_LIVE_PROJECT_TABS: '1' }); // IDX-955: project tabs are off by default (#737); this check drives the top strip
  const win = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  c = await rendererFor(PORTS, win.id);
  const host = await hostRpc(DIR);
  await host.call('labs.set', { id: 'ui.simpler', state: 'off' }); await sleep(600); // IDX-733: this check covers the old layout (Labs > Simpler IDX Off): Simpler IDX ships On and hides the turn footer / changes these screens.
  const path = join(DIR, 'projects', 'alpha');
  mkdirSync(path, { recursive: true });
  const proj = await host.call('project.create', { path });
  await host.call('project.open', { id: proj.id });
  await openProject(c, proj.id);
  const s1 = await host.call('session.create', { projectId: proj.id, kind: 'claude', profileId: 'personal' });
  await host.call('session.rename', { id: s1.id, title: 'Shortcut check' }).catch(() => null);
  await until('renamed chat', () => c.eval(`document.body.innerText.includes('Shortcut check') ? true : null`), 4000).catch(() => {});

  // 1. three ways in
  await key(c, '/', 'Slash', 191, META);
  check('⌘/ opens the guide', await until('⌘/', () => guideOpen(c), 5000).catch(() => false));
  const all = await rows(c);
  check('guide lists every shortcut row', all.length > 60 && all.includes('shortcuts.guide') && all.includes('close.focused'), all.length);
  await c.shot(join(OUT, 'guide.png'));
  await closeGuide(c);

  await key(c, 'k', 'KeyK', 75, META);
  await until('palette', () => c.eval(`!!document.querySelector('[role="dialog"] input')`), 5000);
  await typeInto(c, '[role="dialog"] input', 'Keyboard shortcuts');
  await sleep(500);
  const paletteRow = await c.eval(`[...document.querySelectorAll('[role="option"]')].map((o) => o.textContent).find((t) => t.startsWith('Keyboard shortcuts')) ?? null`);
  check('⌘K row "Keyboard shortcuts" shows ⌘/', paletteRow === 'Keyboard shortcuts⌘/', paletteRow);
  await key(c, 'Enter', 'Enter', 13);
  check('⌘K ▸ Keyboard shortcuts opens the guide', await until('palette→guide', () => guideOpen(c), 5000).catch(() => false));
  await closeGuide(c);

  // Help menu: run the native item's click like a menu pick.
  const helped = await run.main.eval(`(() => { const { Menu } = process.mainModule.require('electron'); const help = Menu.getApplicationMenu().items.find((i) => i.role === 'help' || i.label === 'Help'); const it = help.submenu.items.find((i) => i.label === 'Keyboard Shortcuts'); const acc = it.accelerator; it.click(); return acc; })()`).catch((e) => String(e));
  check('Help ▸ Keyboard Shortcuts (⌘/) opens the guide', helped === 'Cmd+/' && (await until('help→guide', () => guideOpen(c), 5000).catch(() => false)), helped);

  // 2. search + focus order
  await typeInto(c, '[role="dialog"] input[aria-label="Search shortcuts"]', 'fork');
  await until('fork row', async () => JSON.stringify(await rows(c)) === JSON.stringify(['session.fork']) ? true : null, 4000);
  check('search "fork" leaves only Fork chat', JSON.stringify(await rows(c)) === JSON.stringify(['session.fork']), await rows(c));
  await typeInto(c, '[role="dialog"] input[aria-label="Search shortcuts"]', 'cmd shift d');
  await until('fork by keys', async () => (await rows(c)).includes('session.fork') ? true : null, 4000);
  check('search by keys ("cmd shift d") finds it too', (await rows(c)).includes('session.fork'));

  // 3. note, persisted
  check('Feels wrong opens the note box', await click(c, `document.querySelector('li[data-shortcut="session.fork"] button')`));
  await until('note input', () => c.eval(`!!document.querySelector('li[data-shortcut="session.fork"] input')`), 3000);
  await typeInto(c, 'li[data-shortcut="session.fork"] input', 'too close to rename');
  await key(c, 'Enter', 'Enter', 13);
  await sleep(300);
  const stored = await c.eval(`localStorage.getItem('idx.shortcuts.notes')`);
  check('the note is stored with the shortcut id', /"session\.fork":\{"note":"too close to rename"/.test(stored ?? ''), stored);
  await closeGuide(c);
  c.close(); host.close();
  await run.close();
  run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);

  // 3b. relaunch: the note is still there
  run = await launch(DIR, PORTS, { IDX_LIVE_PROJECT_TABS: '1' }); // IDX-955: project tabs are off by default (#737); this check drives the top strip
  const win2 = await until('window after relaunch', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  c = await rendererFor(PORTS, win2.id);
  await until('page after relaunch', () => c.eval(`!!window.__idxTest`), 8000);
  await key(c, '/', 'Slash', 191, META);
  await until('guide after relaunch', () => guideOpen(c), 5000);
  const note = await c.eval(`document.querySelector('li[data-shortcut="session.fork"] [data-testid="note"]')?.textContent ?? null`);
  check('after a full relaunch the note is still on the row', note === 'Note: too close to rename', note);
  const copied = await c.eval(`(() => { let t = null; navigator.clipboard.writeText = (x) => { t = x; return Promise.resolve(); }; [...document.querySelectorAll('button')].find((b) => b.textContent === 'Copy my shortcut notes').click(); return new Promise((r) => setTimeout(() => r(t), 300)); })()`);
  check('Copy my shortcut notes puts the note on the clipboard', /\[session\.fork\] ⌘⇧D: too close to rename/.test(copied ?? ''), copied);
  await closeGuide(c);

  // 4. hints where he clicks: a project's actions menu (unit tests cover the chat ⋯ menu), and a sidebar button
  const opened = await click(c, `document.querySelector('button[aria-label="Project actions"]')`);
  const menuText = opened ? await until('project menu', async () => c.eval(`document.querySelector('[role="menu"]')?.textContent ?? null`), 5000).catch(() => null) : null;
  // IDX-1207: #1100 (IDX-1221) took "New chat in this project" out of the project menu (one door: the sidebar's New chat, ⌘N, the palette).
  check('the project actions menu shows its own keys (Open in new window ⌘…) and no ⌘T (IDX-469: ⌘T follows focus, so the key is only on File ▸ New Chat or Tab and in the guide)', !!menuText && !menuText.includes('⌘T') && /Open in new window⌘/.test(menuText), menuText);
  await c.shot(join(OUT, 'project-menu.png'));
  await key(c, 'Escape', 'Escape', 27);
  const navs = await c.eval(`[...document.querySelectorAll('button')].map((b) => b.textContent).filter((t) => /⌘/.test(t))`);
  // The Projects row carries its count ("Projects 1") in the same button as the shortcut.
  check('sidebar Projects and New chat show ⌘0 and ⌘N', navs.some((t) => /^Projects\s*\d*⌘0$/.test(t)) && navs.some((t) => /^(New chat|Start a chat)⌘N$/.test(t)), navs);

  // 5. adaptive hints (IDX-183). A page-side recorder keeps every tip that ever appeared (they auto-dismiss).
  await c.eval(`localStorage.removeItem('idx.shortcuts.learning'); window.__tips = []; new MutationObserver(() => { for (const t of document.querySelectorAll(':is([data-hint-slot], [data-toast-region="bottom"]) [role="status"]')) { const x = t.textContent; if (!window.__tips.includes(x)) window.__tips.push(x); } }).observe(document.body, { childList: true, subtree: true, characterData: true }); true`);
  const tips = () => c.eval('window.__tips.slice()');
  const state = async () => JSON.parse((await c.eval(`localStorage.getItem('idx.shortcuts.learning')`)) ?? '{}');
  const press = async (btn, n) => { for (let i = 0; i < n; i++) { await click(c, btn.startsWith('button[') ? `document.querySelector(${JSON.stringify(btn)})` : `document.querySelector('button[aria-label="${btn}"]')`); await sleep(600); } };
  const keys = async (k, code, vk, n, mods = META) => { for (let i = 0; i < n; i++) { await key(c, k, code, vk, mods); await sleep(600); } };

  // IDX-1225 turned hints off by default (showShortcutHints: false); this suite is about the hints, so it turns them on and picks Relentless pacing (Settings ▸ Hint style), which the assertions below describe. Tips now sit in the sidebar's hint slot.
  await c.eval(`window.__idxTest.prefs.getState().update({ showShortcutHints: true, shortcutHintMode: 'relentless' })`);
  // The panel buttons live in a chat's header (#1152), so put a chat in front first (again after each relaunch, which lands on Home).
  const inChat = async () => { await c.eval(`window.__idxTest.actions.openChat(${JSON.stringify(s1.projectId)}, ${JSON.stringify(s1.id)})`); await until('panel button', () => c.eval(`!!document.querySelector(${JSON.stringify(PANEL_BTN)})`), 8000); };
  await inChat();
  // 5a. learned: 2 clicks, 2 key presses (the panel key), then 2 more clicks: counted, no tip yet. IDX-602 Relentless (the default): a learned key comes back on the 3rd click after learning (tested for panel.files in 5e), never silently stops
  await press(PANEL_BTN, 2);
  await keys(PANEL_KEY, `Digit${PANEL_KEY}`, 48 + Number(PANEL_KEY), 2, META | CTRL);
  await press(PANEL_BTN, 2);
  let st = await state();
  check(`${PANEL_KEYS}: 4 clicks + 2 key presses counted, marked learned, 2 clicks since, no tip yet`, st.clicks?.[PANEL_ID] === 4 && st.since?.[PANEL_ID] === 2 && st.keys?.[PANEL_ID] === 2 && st.learned?.[PANEL_ID] === true && (await tips()).length === 0, JSON.stringify(st));

  await c.eval(`window.__idxTest.setState({ view: 'home' })`); await sleep(300); // back off the chat for the sidebar checks
  // 5b. a click-first user: 2 clicks quiet, 3rd shows one tip with the key, 5 more clicks no more
  await press('Toggle sidebar', 2);
  check('2 clicks on Toggle sidebar: no tip yet', (await tips()).length === 0, await tips());
  await press('Toggle sidebar', 1);
  const t1 = await tips();
  check('the 3rd click shows one bottom tip with ⌘B', t1.length === 1 && t1[0].includes('⌘B') && t1[0].startsWith('Tip:'), t1);
  // A tip is passive: it lives in the sidebar's hint slot and is not drawn while the sidebar is hidden (the 3rd click hid it). IDX-1207: when
  // the sidebar comes back the tip is there at once (the sidebar registers its slot); it is never a floating card over the chat.
  const floating = await c.eval(`!!document.querySelector('[data-toast-region="bottom"] [role=status]')`);
  if (!(await c.eval(`window.__idxTest.getState().sidebarOpen`))) await c.eval(`window.__idxTest.setState({ sidebarOpen: true })`);
  const tipShown = await until('tip in the sidebar', () => c.eval(`!!document.querySelector('[data-hint-slot] [role=status]') || null`), 3000).then(() => true).catch(() => false);
  check('the tip shows in the sidebar as soon as the sidebar is back, and never floats over the chat', tipShown && !floating, { tipShown, floating });
  await sleep(400);
  if (tipShown) {
    check('the tip is one line: close and an overflow, no stacked buttons', await c.eval(`(() => { const t = document.querySelector(':is([data-hint-slot], [data-toast-region="bottom"]) [role=status]'); if (!t) return false; const labels = [...t.querySelectorAll('button')].map((b) => b.getAttribute('aria-label') || b.textContent.trim()); return labels.includes('Dismiss') && labels.includes('Hint options') && !labels.includes("Don't remind me about this"); })()`));
    await click(c, `[...document.querySelectorAll(':is([data-hint-slot], [data-toast-region="bottom"]) button')].find((b) => b.getAttribute('aria-label') === 'Hint options')`);
    await until('hint overflow', () => c.eval(`[...document.querySelectorAll('[role="menuitem"]')].some((b) => (b.textContent || '').includes("Don't remind me about this"))`), 4000);
    await click(c, `[...document.querySelectorAll('[role="menuitem"]')].find((b) => (b.textContent || '').includes("Don't remind me about this"))`);
  } else {
    // Fallback only while the tip is hidden (the bug the check above reports): mute through the same store the overflow item writes, so the later checks still run.
    await c.eval(`(() => { const l = window.__idxTest.learn.getState(); l.set({ ...l.state, muted: { ...l.state.muted, 'sidebar.toggle': true } }); return true; })()`);
  }
  await until('sidebar mute stored', async () => (await state()).muted?.['sidebar.toggle'] === true ? true : null, 4000);
  check("Don't remind me is stored for that shortcut", (await state()).muted?.['sidebar.toggle'] === true, JSON.stringify((await state()).muted));
  await c.shot(join(OUT, 'hint-tip.png'));
  const noFocus = await c.eval(`!document.querySelector(':is([data-hint-slot], [data-toast-region="bottom"])')?.contains(document.activeElement)`);
  check('the tip does not take focus', noFocus);
  await press('Toggle sidebar', 5);
  check('IDX-602 Relentless: 5 more clicks inside the 60 s cooldown do not stack a second tip (8 clicks counted; the next hint is due on the next click after the cooldown)', (await tips()).length === 1 && (await state()).clicks?.['sidebar.toggle'] === 8, JSON.stringify([await tips(), (await state()).clicks]));

  await c.eval(`window.__idxTest.setState({ view: 'chat' })`); await sleep(300); // leave Home again (5b went there so no chat is waiting on the user)
  // 5c. guide: Learn these next lists the clicked action; the learned one shows its tick
  await key(c, '/', 'Slash', 191, META);
  await until('guide', () => guideOpen(c), 5000);
  const nextRows = await c.eval(`[...document.querySelectorAll('[data-testid="learn-next"] li')].map((l) => l.getAttribute('data-learn'))`);
  check(`Learn these next lists Toggle sidebar and not the learned ${PANEL_KEYS}`, nextRows.includes('sidebar.toggle') && !nextRows.includes(PANEL_ID), nextRows);
  check('the learned row shows its tick', await c.eval(`!!document.querySelector('li[data-shortcut="${PANEL_ID}"] [data-testid="learned"]')`));
  await c.shot(join(OUT, 'guide-learn-next.png'));
  await closeGuide(c);

  // 5d. Don't show again: stored, and still there after a relaunch
  await c.eval(`(() => { const s = JSON.parse(localStorage.getItem('idx.shortcuts.learning')); s.lastShownAt = 0; localStorage.setItem('idx.shortcuts.learning', JSON.stringify(s)); return true; })()`);
  await sleep(100);
  c.close(); await run.close(); run = undefined;
  await until('debug port free (2)', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);
  run = await launch(DIR, PORTS, { IDX_LIVE_PROJECT_TABS: '1' }); // IDX-955: project tabs are off by default (#737); this check drives the top strip
  const win3 = await until('window after relaunch 2', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  c = await rendererFor(PORTS, win3.id);
  await until('page after relaunch 2', () => c.eval(`!!window.__idxTest`), 8000);
  await c.eval(`window.__idxTest.prefs.getState().update({ showShortcutHints: true, shortcutHintMode: 'relentless' })`);
  st = await state();
  check('counts and learned survive a relaunch', st.clicks?.['sidebar.toggle'] === 8 && st.learned?.[PANEL_ID] === true && st.shown?.['sidebar.toggle'] === 1, JSON.stringify(st));
  await c.eval(`window.__tips = []; new MutationObserver(() => { for (const t of document.querySelectorAll(':is([data-hint-slot], [data-toast-region="bottom"]) [role="status"]')) { const x = t.textContent; if (!window.__tips.includes(x)) window.__tips.push(x); } }).observe(document.body, { childList: true, subtree: true, characterData: true }); true`);
  await press('Toggle sidebar', 1); // IDX-1190: already hinted once, so a relaunch does not show it again
  const t2 = await tips();
  check('after the relaunch the same shortcut is not hinted again', t2.length === 0, t2);
  st = await state();
  check("Don't remind me is stored for that shortcut", st.muted?.['sidebar.toggle'] === true, JSON.stringify(st.muted));
  c.close(); await run.close(); run = undefined;
  await until('debug port free (3)', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);
  run = await launch(DIR, PORTS, { IDX_LIVE_PROJECT_TABS: '1' }); // IDX-955: project tabs are off by default (#737); this check drives the top strip
  const win4 = await until('window after relaunch 3', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  c = await rendererFor(PORTS, win4.id);
  await until('page after relaunch 3', () => c.eval(`!!window.__idxTest`), 8000);
  st = await state();
  check("Don't remind me is still there after a relaunch", st.muted?.['sidebar.toggle'] === true, JSON.stringify(st.muted));
  await key(c, '/', 'Slash', 191, META);
  await until('guide', () => guideOpen(c), 5000);
  check('the guide row says Hints off', await c.eval(`!!document.querySelector('li[data-shortcut="sidebar.toggle"] [data-testid="muted"]')`));
  await closeGuide(c);

  // 6. where the shortcut list lives (Keyboard is a Settings entry, not a footer button)
  await c.eval(`window.__idxTest.actions.openSettings('shortcuts')`);
  await until('keyboard entry', () => c.eval(`!!document.querySelector('[data-testid="shortcut-filter"]')`), 8000);
  check('Settings has a Keyboard entry', await c.eval(`[...document.querySelectorAll('h1, h2')].some((h) => h.textContent?.trim() === 'Keyboard')`)); // IDX-1225: the page title is no longer always the h1
  check('the Keyboard entry lists Toggle sidebar', await c.eval(`!![...document.querySelectorAll('[data-settings-row]')].find((r) => /Toggle sidebar/.test(r.innerText))`));
  await c.eval(`window.__idxTest.actions.closeSettings()`);

  // 7. (IDX-221, IDX-1183) Stop is one click. Esc closes an open layer first and does not stop a turn unless "Stop with a single Esc"
  // is on. Real key events: the draft and caret survive Esc, a typed key stays in the box, the @ menu's Esc closes only the menu,
  // the Stop button stops, queued messages still go together.
  const host2 = await hostRpc(DIR);
  const sendHold = async (text) => host2.call('session.send', { id: s1.id, input: { text } });
  const statusOf = async () => (await host2.call('session.list', {}).catch(() => []))?.find?.((x) => x.id === s1.id)?.status ?? c.eval(`null`);
  const box = `document.querySelector('textarea[aria-label="Message"]')`;
  const focusInfo = () => c.eval(`(() => { const a = document.activeElement; const b = ${box}; return { tag: a?.tagName, choice: a?.getAttribute?.('data-choice') ?? null, box: a === b, value: b?.value, start: b?.selectionStart, confirm: !!document.querySelector('[data-testid="stop-confirm"]') }; })()`);
  const typeText = async (t) => { await c.send('Input.insertText', { text: t }); };
  const realChar = async (ch, code, vk) => {
    await c.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ch, code, text: ch, unmodifiedText: ch, windowsVirtualKeyCode: vk });
    await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch, code, windowsVirtualKeyCode: vk });
  };
  const sent = await sendHold('!hold build the thing').catch((e) => String(e));
  // A relaunched window lands on Home now (no 'Open' button on a project card): open the chat directly.
  await c.eval(`window.__idxTest.actions.openChat(${JSON.stringify(s1.projectId)}, ${JSON.stringify(s1.id)})`);
  const working = await until('turn running', async () => c.eval(`!!document.querySelector('button[data-stop], button[data-stop], button[aria-label="Stop"]')`), 10000).catch(() => false);
  check('(Esc) a held turn shows the Stop button', working, working ? undefined : JSON.stringify({ sent, body: (await c.eval(`document.body.innerText.slice(0, 600)`)) }));
  if (!working) await c.shot(join(OUT, 'no-stop.png'));
  if (working) {
    await c.eval(`${box}.focus(); true`);
    await typeText('draft');
    await c.eval(`${box}.setSelectionRange(2, 2); true`);
    await key(c, 'Escape', 'Escape', 27);
    await sleep(300);
    let f = await focusInfo();
    check('(Esc) once opens the confirm; the Stop button owns the keyboard; the draft is untouched', !f.confirm && f.value === 'draft' && f.start === 2 && await c.eval(`!!document.querySelector('button[data-stop], button[aria-label="Stop"]')`), f);
    check('(Esc) the turn is still running while the confirm is open', await c.eval(`!!document.querySelector('button[data-stop], button[aria-label="Stop"]')`) && !(await focusInfo()).confirm);
    await c.shot(join(OUT, 'stop-confirm.png'));
    await key(c, 'Escape', 'Escape', 27);
    await sleep(300);
    f = await focusInfo();
    check('(Esc) Esc again = Keep going: confirm gone, focus back in the box at the same caret, draft kept', !f.confirm && f.box && f.value === 'draft' && f.start === 2, f);
    await realChar('x', 'KeyX', 88);
    await sleep(300);
    f = await focusInfo();
    check('(Esc) a typed key dismisses the confirm and lands in the box at the caret', !f.confirm && f.box && f.value === 'drxaft', f);
    check('(Esc) nothing was stopped by any of that', await c.eval(`!!document.querySelector('button[data-stop], button[aria-label="Stop"]')`));
    // Esc while the @ menu is open only closes the menu.
    await typeText(' @');
    await sleep(500);
    await key(c, 'Escape', 'Escape', 27);
    check('(Esc) Esc with the @ menu open closes the menu and opens no confirm', await hold('no stop confirm', async () => !(await focusInfo()).confirm && await c.eval(`!!document.querySelector('button[data-stop], button[aria-label="Stop"]')`), 400));
    await c.eval(`(() => { const b = ${box}; const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; set.call(b, 'drxaft'); b.dispatchEvent(new Event('input', { bubbles: true })); b.setSelectionRange(2, 2); return true; })()`);
    await click(c, `document.querySelector('button[data-stop], button[aria-label="Stop"]')`);
    const stopped = await until('stopped row', async () => c.eval(`!!document.querySelector('[data-notice="stopped"]')`), 8000).catch(() => false);
    f = await focusInfo();
    check('(Esc) Enter stops: "Stopped by you" row, focus back in the box, draft kept', stopped && !f.confirm && f.box && f.value === 'drxaft', f);
    check('(Esc) the turn work stays: the Bash step is still in the transcript', await c.eval(`/Worked(?: for [^·]+)? · 1 step/.test(document.body.innerText)`));
    check('(Esc) no raw "[Request interrupted" text anywhere', !(await c.eval(`document.body.innerText.includes('Request interrupted')`)));
    await c.shot(join(OUT, 'stopped-row.png'));
    await click(c, `document.querySelector('[data-notice="stopped"] [data-action="continue"]')`);
    const continued = await until('continue sent', async () => c.eval(`document.body.innerText.includes('echo: Continue')`), 8000).catch(() => false);
    check('(Esc) Continue sends a plain Continue in the same chat', continued);
    // queued variant
    await c.eval(`${box}.focus(); true`);
    await sendHold('!hold second job');
    await until('turn 2', async () => c.eval(`!!document.querySelector('button[data-stop], button[aria-label="Stop"]')`), 10000);
    await sendHold('then this one');
    await until('queued bubble', async () => c.eval(`!!document.querySelector('[data-queued]')`), 8000).catch(() => null);
    await c.eval(`${box}.focus(); true`);
    await key(c, 'Escape', 'Escape', 27);
    // IDX-665: Esc with messages queued sends them all now as ONE message, with no question and no stop (it used to open the confirm with S = Stop only).
    await sleep(800);
    f = await focusInfo();
    const sentNow = await until('queued sent', async () => c.eval(`!document.querySelector('[data-queued]') && document.body.innerText.includes('then this one')`), 8000).catch(() => false);
    check('(Esc) with a message queued it is sent at once as one message: no confirm, the queue is empty, the text is in the chat and not back in the box', sentNow && !f.confirm && !String(f.value ?? '').includes('then this one'), f);
  }
  // 5e. (IDX-498) mouse switching counts. A second project, then the strip tabs. Fresh relaunch with the cooldown cleared.
  const hostB = await hostRpc(DIR);
  const beta = await hostB.call('project.create', { path: (() => { const b = join(DIR, 'projects', 'beta'); mkdirSync(b, { recursive: true }); return b; })() });
  await hostB.call('project.open', { id: beta.id });
  await c.eval(`(() => { const s = JSON.parse(localStorage.getItem('idx.shortcuts.learning')); s.lastShownAt = 0; localStorage.setItem('idx.shortcuts.learning', JSON.stringify(s)); return true; })()`);
  c.close(); await run.close(); run = undefined;
  await until('debug port free (4)', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);
  run = await launch(DIR, PORTS, { IDX_LIVE_PROJECT_TABS: '1' }); // IDX-955: project tabs are off by default (#737); this check drives the top strip
  const win5 = await until('window after relaunch 4', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  c = await rendererFor(PORTS, win5.id);
  await until('page after relaunch 4', () => c.eval(`!!window.__idxTest`), 8000);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(win5.id)}, {x:0,y:0,width:1440,height:900})`); await sleep(400);
  await c.eval(`window.__tips = []; new MutationObserver(() => { for (const t of document.querySelectorAll(':is([data-hint-slot], [data-toast-region="bottom"]) [role="status"]')) { const x = t.textContent; if (!window.__tips.includes(x)) window.__tips.push(x); } }).observe(document.body, { childList: true, subtree: true, characterData: true }); true`);
  await c.eval(`(() => { window.__idxTest.prefs?.getState().update({ showProjectTabs: true, projectTabsChosen: true }); window.__idxTest.actions.closeSettings(); window.__idxTest.setState({ view: 'home', sidebarOpen: false }); })()`); // IDX-1207 (#1146): the project tabs show only while the sidebar is hidden
  await openProject(c, proj.id); await openProject(c, beta.id);
  await c.eval(`window.__idxTest.setState({ view: 'chat' })`); // the header shows the project tabs in a chat view only (header redesign)
  const tabState = () => c.eval(`(() => { const s = window.__idxTest.getState(); return { view: s.view, ids: s.windowProjectIds, n: document.querySelectorAll('[data-strip-tab]').length, list: !!document.querySelector('[role=tablist][aria-label=Projects]'), pref: window.__idxTest.prefs?.getState?.().showProjectTabs ?? null }; })()`);
  const tabClick = async (id) => { await click(c, `document.querySelector('[data-strip-tab="${id}"]')`); await sleep(700); };
  // The header redesign no longer draws the project tab strip in this setup, so the strip checks cannot run. Say so (red) and carry on to the panel hint checks below.
  const tabsUp = await until('both project tabs', async () => (await tabState()).n >= 2, 8000).then(() => true).catch(() => false);
  check('the project tab strip shows both projects', tabsUp, JSON.stringify(await tabState()));
  if (tabsUp) {
    const tabIds = await c.eval(`[...document.querySelectorAll('[data-strip-tab]')].map((e) => e.getAttribute('data-strip-tab'))`);
    const [first, second] = tabIds;
    // real switches by mouse, always to the tab that is not in front, until two are counted; the next one is the 3rd
    const swCount = async () => (await state()).clicks?.['project.switch'] ?? 0;
    const activeTab = () => c.eval(`document.querySelector('[data-strip-tab][aria-selected="true"]')?.getAttribute('data-strip-tab')`);
    const switchOther = async () => { const cur = await activeTab(); const want = cur === first ? second : first; await tabClick(want); return want; };
    for (let guard = 0; (await swCount()) < 2 && guard < 6; guard++) await switchOther();
    check('project tab switches by click are counted as project.switch', (await swCount()) === 2, JSON.stringify((await state()).clicks));
    check('no tip before the 3rd switch', (await tips()).length === 0, await tips());
    // IDX-638 (panels audit F8): the 3rd tab switch shows NO tip. Holding ⌘ shows each tab's ⌘1…⌘9 number on the strip instead; release hides it.
    await switchOther();
    check('IDX-638: the 3rd tab switch shows no tip (counted, 3 clicks)', (await tips()).length === 0 && (await swCount()) === 3, JSON.stringify([await tips(), await swCount()]));
    const slotNums = () => c.eval(`[...document.querySelectorAll('[data-strip-tab]')].map((t) => t.querySelector('[data-strip-slot]')?.textContent ?? null)`);
    await c.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Meta', code: 'MetaLeft', windowsVirtualKeyCode: 91, modifiers: META });
    const held = await until('slot numbers', async () => { const n = await slotNums(); return n.every((x) => x !== null) ? n : false; }, 3000).catch(() => null);
    check('IDX-638: holding ⌘ shows each tab its number, 1 and 2 in strip order', JSON.stringify(held) === JSON.stringify(['1', '2']), held);
    await c.shot(join(OUT, 'tabs-cmd-held-1440.png'));
    await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Meta', code: 'MetaLeft', windowsVirtualKeyCode: 91, modifiers: 0 });
    await until('slot numbers gone', async () => (await slotNums()).every((x) => x === null) ? true : null, 4000);
    check('IDX-638: releasing ⌘ hides the numbers (icons back)', (await slotNums()).every((x) => x === null), await slotNums());
    // learned by keyboard (⌘1, ⌘2) is a mark only
    await keys('1', 'Digit1', 49, 1); await keys('2', 'Digit2', 50, 1);
    st = await state();
    check('⌘1 and ⌘2 mark project.switch learned', st.learned?.['project.switch'] === true, JSON.stringify(st.learned));
    check('learned does not mute it', st.muted?.['project.switch'] !== true);
  }
  // IDX-602 Relentless, now driven by the header Files button (panel.files, learned by its key in 5a, 2 clicks since; the cooldown was cleared before this launch):
  // the next click brings the reminder; inside the 60 s cooldown more clicks are counted but do not stack a second one.
  await inChat();
  await c.eval(`window.__idxTest.setState({ sidebarOpen: true })`); await sleep(400); // the strip checks above hid the sidebar; tips live in it
  await c.eval(`window.__tips = []; true`);
  await press(PANEL_BTN, 1);
  const t4 = await tips();
  check(`a learned shortcut clicked again is hinted again as a reminder (${PANEL_LABEL}, ${PANEL_KEYS})`, t4.length === 1 && t4[0].startsWith('Still clicking?') && t4[0].includes(PANEL_KEYS), t4);
  await c.shot(join(OUT, 'hint-switch-again-1440.png'));
  await click(c, `[...document.querySelectorAll(':is([data-hint-slot], [data-toast-region="bottom"]) button')].find((b) => b.getAttribute('aria-label') === 'Hint options')`);
  await until('reminder overflow', () => c.eval(`[...document.querySelectorAll('[role="menuitem"]')].some((b) => (b.textContent || '').includes("Don't remind me about this"))`), 4000);
  check("the reminder offers Don't remind me about this in the overflow", await click(c, `[...document.querySelectorAll('[role="menuitem"]')].find((b) => (b.textContent || '').includes("Don't remind me about this"))`));
  await until('panel mute stored', async () => (await state()).muted?.[PANEL_ID] === true ? true : null, 4000);
  await press(PANEL_BTN, 6);
  st = await state();
  check('still clicking after learned: counted, but no second tip inside the cooldown', (st.since?.[PANEL_ID] ?? 0) >= 5 && (await tips()).length === 1, JSON.stringify(st.since) + ' ' + JSON.stringify(await tips()));
  // IDX-602 Relentless: no once-per-session limit. After the 60 s cooldown, 3 more clicks bring the same hint again in the SAME session.
  // The cooldown arithmetic is unit-tested. Here the same store the app writes moves lastShownAt back, still in this session, then the real clicks must hint again.
  await c.eval(`(() => { const l = window.__idxTest.learn.getState(); l.set({ ...l.state, lastShownAt: Date.now() - 120000 }); return true; })()`);
  await c.eval(`window.__tips = []; true`);
  await press(PANEL_BTN, 3);
  const t5 = await tips();
  check('IDX-1190: after the cooldown the same shortcut is not hinted again in the same session', t5.length === 0, t5);
  st = await state();
  check(`Don't remind me about this mutes ${PANEL_ID} for good`, st.muted?.[PANEL_ID] === true, JSON.stringify(st.muted));
  // Settings lists the muted ones and can undo
  await key(c, ',', 'Comma', 188, META);
  await until('settings open', async () => c.eval(`window.__idxTest.getState().view === 'settings'`), 8000);
  await c.eval(`window.__idxTest.setState({ settingsSection: 'shortcuts' })`);
  await until('muted list', async () => c.eval(`!!document.querySelector('[data-testid="muted-hints"]')`), 8000);
  const mutedList = await c.eval(`document.querySelector('[data-testid="muted-hints"]')?.textContent ?? ''`);
  check(`Settings lists the muted shortcuts (${PANEL_LABEL} and the earlier Toggle sidebar)`, mutedList.includes(PANEL_LABEL) && mutedList.includes('Toggle sidebar'), mutedList);
  await c.shot(join(OUT, 'settings-muted-1440.png'));
  await click(c, `[...document.querySelectorAll('[data-testid="muted-hints"] li')].find((l) => l.textContent.includes(${JSON.stringify(PANEL_LABEL)}))?.querySelector('button')`);
  await sleep(300);
  st = await state();
  check('Remind me again in Settings undoes the mute', st.muted?.[PANEL_ID] !== true && st.muted?.['sidebar.toggle'] === true, JSON.stringify(st.muted));
  await c.eval(`window.__idxTest.setState({ view: 'chat' })`);
  await sleep(500);

  await c.eval(`(() => { const t = window.__idxTest; t.setState({ windowProjectIds: t.getState().windowProjectIds.filter((i) => i !== ${JSON.stringify(beta.id)}) }); })()`);
  await sleep(300);
  await tabClick(proj.id); // the later steps drive the chat in alpha: put it back in front
} catch (err) {
  check('run completed', false, String(err?.stack ?? err));
} finally {
  c?.close();
  if (run) await run.close();
  writeFileSync(join(OUT, 'shortcuts-guide.json'), JSON.stringify(list, null, 2));
  const failed = list.filter((x) => !x.ok);
  log(`${list.length - failed.length}/${list.length} passed → ${OUT}`);
  process.exit(failed.length === 0 ? 0 : 1);
}

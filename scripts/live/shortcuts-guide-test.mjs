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
//   5. a click on a button that has a key shows the key once (toast), and not a second time the same day.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hostRpc, launch, log, rendererFor, results, sleep, until } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-shortcuts-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-shortcuts-scratch-'));
const PORTS = { cdp: 9471, inspector: 9472, renderer: 9475 };
const { list, check } = results();
const META = 4;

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
  run = await launch(DIR, PORTS);
  const win = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  c = await rendererFor(PORTS, win.id);
  const host = await hostRpc(DIR);
  const path = join(DIR, 'projects', 'alpha');
  mkdirSync(path, { recursive: true });
  const proj = await host.call('project.create', { path });
  await host.call('project.open', { id: proj.id });
  const s1 = await host.call('session.create', { projectId: proj.id, kind: 'claude', profileId: 'personal' });
  await host.call('session.rename', { id: s1.id, title: 'Shortcut check' }).catch(() => null);
  await sleep(1500);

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
  await sleep(300);
  check('search "fork" leaves only Fork the chat', JSON.stringify(await rows(c)) === JSON.stringify(['session.fork']), await rows(c));
  await typeInto(c, '[role="dialog"] input[aria-label="Search shortcuts"]', 'cmd shift d');
  await sleep(300);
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
  run = await launch(DIR, PORTS);
  const win2 = await until('window after relaunch', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  c = await rendererFor(PORTS, win2.id);
  await sleep(1500);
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
  check('the project actions menu shows "New chat in this project ⌘T"', !!menuText && menuText.includes('New chat in this project') && menuText.includes('⌘T'), menuText);
  await c.shot(join(OUT, 'project-menu.png'));
  await key(c, 'Escape', 'Escape', 27);
  const navs = await c.eval(`[...document.querySelectorAll('button')].map((b) => b.textContent).filter((t) => /⌘/.test(t))`);
  check('sidebar Home and New chat show ⌘0 and ⌘N', navs.includes('Home⌘0') && navs.includes('New chat⌘N'), navs);

  // 5. once-a-day hint toast
  const toasts = () => c.eval(`[...document.querySelectorAll('[role="status"]')].map((t) => t.textContent).filter((t) => t.startsWith('Shortcut:'))`);
  await c.eval(`localStorage.removeItem('idx.shortcuts.hintSeen')`);
  const toggled = async () => click(c, `document.querySelector('button[aria-label="Toggle sidebar"]')`);
  await toggled(); await sleep(500); await toggled(); await sleep(500);
  const t = await toasts();
  check('clicking a button with a key shows its key once, then not again the same day', t.length === 1 && t[0].includes('⌘B'), t);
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

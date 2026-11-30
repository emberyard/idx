#!/usr/bin/env node
// ticket 315+ terminal surface check (live, hidden scratch IDX Dev, CDP only, fake CLI scripts/live/fake-copy-output.mjs, no model):
//   node scripts/live/terminal-find-check.mjs [outDir]    (after `pnpm build`)
// FIND (IDX-315): 3,000 rows in a terminal; the Find button / Edit ▸ Find (⌘F) opens the bar with the box focused; typing counts matches
// in the WHOLE scrollback (rows long gone from the screen), Enter / ⇧Enter step and the screen scrolls to the match, Match case and
// Regular expression change the count, a bad pattern is named, Esc closes, clears the highlights and puts the cursor back in the terminal.
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, hold, hostRpc, launch, log, rendererFor, results, sleep, until, livePorts } from './lib.mjs';
import { FIND } from './fake-copy-output.mjs';
import { FILE_OPEN, SYSTEM_EDITOR_LABEL } from '../../packages/protocol/src/config.ts';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-termfind-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-termfind-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector']);
const CLI = join(ROOT, 'scripts/live/fake-copy-output.mjs');
const { list, check } = results();
const META = 4, SHIFT = 8;
const act = (c, expr) => c.eval(`(async () => { const a = window.__idxTest.actions; const s = window.__idxTest.getState(); return ${expr}; })()`);
const key = async (c, k, code, vk, modifiers = 0) => {
  await c.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers });
  await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers });
};
const ready = (c) => until('window ready', () => c.eval(`!!window.__idxTest && !!window.__idxTerm && !!document.querySelector('[data-placement], [data-home-page], [data-projects-page], [data-new-chat-page]') && !document.querySelector('[aria-label^=Starting]')`), 30000);

let run;
let W;
try {
  run = await launch(DIR, PORTS, {});
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  W = await rendererFor(PORTS, first.id);
  await ready(W);
  const host = await hostRpc(DIR);
  const path = join(DIR, 'projects', 'alpha'); mkdirSync(path, { recursive: true });
  const project = await host.call('project.create', { path });
  await act(W, `a.openProject(${JSON.stringify(project.id)})`);
  const d = (await run.main.eval('__idxWindows.displays()'))[0].workArea;
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, ${JSON.stringify({ x: d.x + 40, y: d.y + 40, width: 1300, height: 900 })})`);
  await sleep(500);
  const addTab = async (id, args, file = process.execPath, argv = null) => {
    const launch = { type: 'command', file, args: argv ?? [CLI, ...args.split(' ').filter(Boolean)] };
    await host.call('terminal.open', { terminalId: id, projectId: project.id, cwd: path, cols: 80, rows: 24, launch });
    await W.eval(`window.__idxTest.setState((s) => ({ terminals: { ...s.terminals, [${JSON.stringify(project.id)}]: [...(s.terminals[${JSON.stringify(project.id)}] ?? []), { id: ${JSON.stringify(id)}, launch: ${JSON.stringify(launch)} }] }, rightPanel: { open: true, tab: 'terminal' } }))`);
  };
  const screenHas = (id, text) => until(`screen has ${text}`, async () => (await W.eval(`window.__idxTerm.inspect(${JSON.stringify(id)})`))?.lines.some((l) => l.includes(text)), 20000);
  const screen = async (id) => (await W.eval(`window.__idxTerm.inspect(${JSON.stringify(id)})`)).lines;
  const type = (text) => W.send('Input.insertText', { text });
  const status = () => W.eval(`document.querySelector('[data-testid=terminal-find-status]')?.textContent ?? null`);
  const barOpen = () => W.eval(`!!document.querySelector('[data-testid=terminal-find]')`);
  const setQuery = async (q) => {
    await W.eval(`(() => { const i = document.querySelector('[data-testid=terminal-find-input]'); i.focus(); i.select(); return true; })()`);
    await key(W, 'Backspace', 'Backspace', 8);
    if (q) await type(q);
  };
  const menuFind = () => run.main.eval(`(() => { const { Menu } = process.mainModule.require('electron'); const walk = (items) => { for (const i of items) { if (i.label === 'Find in Transcript…') return i; if (i.submenu) { const r = walk(i.submenu.items); if (r) return r; } } }; const it = walk(Menu.getApplicationMenu().items); it.click(); return it.accelerator; })()`);

  await addTab('find-1', '--find');
  await screenHas('find-1', 'find end');
  await until('toolbar ready', () => W.eval(`[...document.querySelectorAll('[data-testid=terminal-find-button]')].some((b) => b.offsetParent !== null && !b.disabled)`), 10000);
  check('the first match row is no longer on the screen (it is in the scrollback)', !(await screen('find-1')).some((l) => l.includes('needle at 10')));

  // Open by the button; the box has the focus
  await W.eval(`[...document.querySelectorAll('[data-testid=terminal-find-button]')].find((b) => b.offsetParent !== null).click()`);
  await until('find bar', barOpen, 5000);
  check('the Find button opens the bar with the box focused', await W.eval(`document.activeElement === document.querySelector('[data-testid=terminal-find-input]')`));
  await W.shot(join(OUT, 'find-open.png'));
  await type('needle');
  await until('count', async () => /of 8$/.test((await status()) ?? ''), 8000).catch(() => null);
  let st = await status();
  const all = FIND.lower.length + FIND.upper.length;
  check(`typing "needle" finds ${all} matches in the whole scrollback, case-insensitive`, new RegExp(`of ${all}$`).test(st ?? ''), st);
  const firstShown = await until('scrolled to a match', async () => (await screen('find-1')).some((l) => /needle at \d+|NEEDLE \d+/i.test(l)), 8000).then(() => true, () => false);
  check('the screen scrolls to a match that was in the scrollback', firstShown, await screen('find-1'));
  await W.shot(join(OUT, 'find-match.png'));
  const idx0 = Number(/^(\d+) of/.exec(st ?? '')?.[1]);
  await key(W, 'Enter', 'Enter', 13);
  await sleep(300);
  const idx1 = Number(/^(\d+) of/.exec((await status()) ?? '')?.[1]);
  check('Enter goes to the next match', idx1 === (idx0 % all) + 1, { idx0, idx1 });
  await key(W, 'Enter', 'Enter', 13, SHIFT);
  await sleep(300);
  const idx2 = Number(/^(\d+) of/.exec((await status()) ?? '')?.[1]);
  check('Shift+Enter goes back', idx2 === idx0, { idx0, idx2 });

  // toggles
  await W.eval(`document.querySelector('[data-testid=terminal-find-case]').click()`);
  await until('case count', async () => new RegExp(`of ${FIND.lower.length}$`).test((await status()) ?? ''), 8000).catch(() => null);
  check(`Match case counts only the ${FIND.lower.length} lower-case rows`, new RegExp(`of ${FIND.lower.length}$`).test((await status()) ?? ''), await status());
  await W.eval(`document.querySelector('[data-testid=terminal-find-case]').click()`);
  await W.eval(`document.querySelector('[data-testid=terminal-find-regex]').click()`);
  await setQuery('needle at \\d+0$');
  await until('regex count', async () => new RegExp(`of ${FIND.lower.length}$`).test((await status()) ?? ''), 8000).catch(() => null);
  check('Regular expression: "needle at \\d+0$" matches the 6 rows', new RegExp(`of ${FIND.lower.length}$`).test((await status()) ?? ''), await status());
  await setQuery('(');
  await until('invalid', async () => (await status()) === 'Invalid pattern', 5000).catch(() => null);
  check('an invalid pattern is named, not searched', (await status()) === 'Invalid pattern', await status());
  await W.eval(`document.querySelector('[data-testid=terminal-find-regex]').click()`);
  await setQuery('zzz-not-there');
  await until('none', async () => (await status()) === 'No matches', 5000).catch(() => null);
  check('no match says No matches', (await status()) === 'No matches', await status());

  // close with Esc
  await key(W, 'Escape', 'Escape', 27);
  await until('find bar closed', async () => (await barOpen()) ? null : true, 4000);
  check('Esc closes the bar', !(await barOpen()));
  check('Esc returns the focus to the terminal', await W.eval(`document.activeElement?.classList.contains('xterm-helper-textarea') === true`), await W.eval(`document.activeElement?.className`));

  // Edit ▸ Find (⌘F) with the focus in the terminal opens the terminal's find, not the transcript's
  const accel = await menuFind();
  await until('find bar via menu', barOpen, 5000).catch(() => null);
  check('Edit ▸ Find (⌘F) with the focus in the terminal opens the terminal find bar', /^(Cmd|CmdOrCtrl)\+F$/.test(accel) && (await barOpen()), { accel });
  await W.eval(`window.getSelection()?.removeAllRanges()`);
  await key(W, 'Escape', 'Escape', 27);

  // IDX-1433: the "New things are on" notice (top right, over the terminal) catches the pointer; close it before the pointer checks.
  await W.eval(`(() => { for (const b of document.querySelectorAll('[role=status] button')) if (/^(close|dismiss)/i.test(b.getAttribute('aria-label') || '') && /New things are on/.test(b.closest('[role=status]')?.innerText ?? '')) b.click(); })()`);
  await sleep(400);
  // FILE PATHS (IDX-317): src/hello.ts:12:5 in output is a link that opens the Files panel on that line; a path that does not exist is not.
  mkdirSync(join(path, 'src'), { recursive: true });
  writeFileSync(join(path, 'src', 'hello.ts'), Array.from({ length: 40 }, (_, i) => `export const line${i + 1} = ${i + 1};`).join('\n') + '\n');
  await addTab('paths-1', '--paths');
  await screenHas('paths-1', 'plain words only');
  const cell = async (id, text, offset = 0) => {
    const lines = await screen(id);
    const row = lines.findIndex((l) => l.includes(text));
    const col = lines[row]?.indexOf(text) + offset;
    return W.eval(`(() => { const r = [...document.querySelectorAll('[data-testid=terminal-view] .xterm-screen')].find((e) => e.offsetParent !== null).getBoundingClientRect(); const t = window.__idxTerm.inspect(${JSON.stringify(id)}); return { x: r.x + (${col} + 0.5) * r.width / t.cols, y: r.y + (${row} + 0.5) * r.height / t.rows }; })()`);
  };
  const mouse = async (type, p, extra = {}) => W.send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, ...extra });
  const hello = await cell('paths-1', 'src/hello.ts:12:5', 4);
  await mouse('mouseMoved', hello);
  await sleep(500);
  await mouse('mouseMoved', { x: hello.x + 1, y: hello.y });
  await sleep(500);
  const cursor = await W.eval(`!!document.querySelector('.xterm-cursor-pointer')`);
  check('hovering an existing path:line shows the link cursor', cursor === true, cursor);
  await mouse('mousePressed', hello, { button: 'left', clickCount: 1 });
  await mouse('mouseReleased', hello, { button: 'left', clickCount: 1 });
  await until('files target', async () => (await W.eval(`window.__idxTest.getState().fileTarget?.path ?? null`)) === 'src/hello.ts', 5000).catch(() => null);
  const ft = await W.eval(`window.__idxTest.getState().fileTarget`);
  check('a click opens src/hello.ts in the Files panel at line 12', ft?.path === 'src/hello.ts' && ft?.line === 12, ft);
  await until('line marked', () => W.eval(`document.querySelector('.code-html .line[data-target]')?.textContent?.includes('line12') === true`), 8000).catch(() => null);
  check('the preview scrolls to and marks line 12', await W.eval(`document.querySelector('.code-html .line[data-target]')?.textContent?.includes('line12') === true`), await W.eval(`document.querySelector('.code-html .line[data-target]')?.textContent ?? null`));
  await W.shot(join(OUT, 'file-line.png'));
  await W.eval(`window.__idxTest.setState({ fileTarget: null, rightPanel: { open: true, tab: 'terminal' } })`);
  await sleep(600);
  const nope = await cell('paths-1', 'src/nope.ts:3', 4);
  await mouse('mouseMoved', nope); await sleep(300); await mouse('mouseMoved', { x: nope.x + 1, y: nope.y }); await sleep(500);
  await mouse('mousePressed', nope, { button: 'left', clickCount: 1 });
  await mouse('mouseReleased', nope, { button: 'left', clickCount: 1 });
  check('a path to a file that does not exist is not a link', await hold('missing path stays closed', async () => (await W.eval(`window.__idxTest.getState().fileTarget`)) === null, 600));
  const hello2 = await cell('paths-1', 'src/hello.ts:12:5', 4);
  await mouse('mouseMoved', hello2); await sleep(300); await mouse('mouseMoved', { x: hello2.x + 1, y: hello2.y }); await sleep(500);
  await mouse('mousePressed', hello2, { button: 'right', clickCount: 1 });
  await mouse('mouseReleased', hello2, { button: 'right', clickCount: 1 });
  await sleep(500);
  const items = await W.eval(`[...document.querySelectorAll('[role=menuitem]')].map((m) => m.textContent.trim())`);
  // IDX-365: the shared file menu (one opener everywhere): Open in IDX (click), Open in System default (⌘-click), Reveal in Finder, Copy path, Copy path:line.
  // IDX-1142: the words come from the shared list; with no editor chosen the second entry is "Open with default app".
  const FM = FILE_OPEN.copy;
  check('right-click on a path offers the shared file menu: Open in IDX, Open with default app, Reveal in Finder, Copy path', [FM.openIn, FM.openInEditor(SYSTEM_EDITOR_LABEL), FM.reveal, FM.copyPath].every((l) => items.some((i) => i.startsWith(l))), items);
  // The menu closes on a click outside it (Esc with focus in the terminal goes to the terminal, the same as in v0.1.30).
  await mouse('mousePressed', { x: 3, y: 3 }, { button: 'left', clickCount: 1 });
  await mouse('mouseReleased', { x: 3, y: 3 }, { button: 'left', clickCount: 1 });
  await until('file menu closed', async () => (await W.eval(`document.querySelectorAll('[role=menuitem]').length`)) === 0 ? true : null, 4000);
  check('a click outside closes the file menu', (await W.eval(`document.querySelectorAll('[role=menuitem]').length`)) === 0, await W.eval(`document.querySelectorAll('[role=menuitem]').length`));
  // SCROLL TO BOTTOM (IDX-319): a terminal that keeps printing; scrolled up the button shows "New output"; a click brings the newest line back.
  await addTab('scroll-1', '--find --tick');
  await screenHas('scroll-1', 'tick 2');
  await sleep(500);
  const btn = () => W.eval(`(() => { const b = document.querySelector('[data-testid=terminal-scroll-bottom]'); return b && b.offsetParent !== null ? b.textContent.trim() : null; })()`);
  check('at the bottom there is no Scroll to bottom button', (await btn()) === null);
  const box = await W.eval(`(() => { const r = [...document.querySelectorAll('[data-testid=terminal-view] .xterm-screen')].find((e) => e.offsetParent !== null).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  await W.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: box.x, y: box.y, deltaX: 0, deltaY: -1500 });
  await until('button shows when scrolled up', async () => (await btn()) !== null, 5000).catch(() => null);
  check('scrolled up: the Scroll to bottom button shows', (await btn()) !== null, await btn());
  await until('new output label', async () => (await btn()) === 'New output', 5000).catch(() => null);
  check('output that arrives while scrolled up changes it to "New output"', (await btn()) === 'New output', await btn());
  await W.shot(join(OUT, 'scroll-bottom.png'));
  await W.eval(`document.querySelector('[data-testid=terminal-scroll-bottom]').click()`);
  await until('scroll button gone', async () => (await btn()) === null ? true : null, 4000);
  check('clicking it returns to the newest output and hides the button', (await btn()) === null && (await screen('scroll-1')).some((l) => /^tick \d+$/.test(l)), await screen('scroll-1'));

  // COPY ON SELECT (IDX-322): off by default; Settings ▸ General ▸ Copy on select On: a drag-selection is copied when the button comes up.
  await addTab('copy-1', '--paths'); // a fresh tab is the one in front
  await screenHas('copy-1', 'plain words only');
  await W.eval(`window.__clip = []; navigator.clipboard.writeText = (t) => { window.__clip.push(t); return Promise.resolve(); }; true`);
  const drag = async (from, to) => { await mouse('mouseMoved', from); await mouse('mousePressed', from, { button: 'left', clickCount: 1 }); await mouse('mouseMoved', { x: (from.x + to.x) / 2, y: to.y }); await mouse('mouseMoved', to); await mouse('mouseReleased', to, { button: 'left', clickCount: 1 }); await sleep(300); };
  await W.eval(`window.__idxTest.setState({ rightPanel: { open: true, tab: 'terminal' } })`);
  await sleep(500);
  const wFrom = await cell('copy-1', 'plain words only', 0);
  const wTo = await cell('copy-1', 'plain words only', 5);
  await drag(wFrom, wTo);
  check('Copy on select is off by default: a drag-selection copies nothing', (await W.eval('window.__clip.length')) === 0, await W.eval('window.__clip'));
  await W.eval(`window.__idxTest.setState({ view: 'settings', settingsSection: 'general' })`);
  // IDX-638: Copy on select is one switch (role=switch), off by default.
  await until('settings', async () => { await W.eval(`document.querySelectorAll('[data-advanced-toggle][aria-expanded=false]').forEach((b) => b.click())`); return W.eval(`!!document.querySelector('[role=switch][aria-label="Copy on select"]')`); }, 8000); // Simpler IDX: the row sits under Advanced
  check('Copy on select: the switch reads off by default', await W.eval(`document.querySelector('[role=switch][aria-label="Copy on select"]').checked === false`));
  await W.eval(`document.querySelector('[role=switch][aria-label="Copy on select"]').click()`);
  await sleep(300);
  await W.eval(`window.__idxTest.setState({ view: 'chat', rightPanel: { open: true, tab: 'terminal' } })`);
  await sleep(800);
  const wFrom2 = await cell('copy-1', 'plain words only', 0);
  const wTo2 = await cell('copy-1', 'plain words only', 5);
  await drag(wFrom2, wTo2);
  const clip = await W.eval('window.__clip');
  check('Copy on select On: the drag-selection is on the clipboard as soon as the button comes up', clip.length >= 1 && clip.at(-1).startsWith('plain'), clip);
  // CLEAR (IDX-321): Edit ▸ Clear Terminal (⌥⌘K) empties the screen and the scrollback, here and in the host's replay; the program goes on.
  await addTab('clear-1', '--find');
  await screenHas('clear-1', 'find end');
  await W.eval(`[...document.querySelectorAll('[data-testid=terminal-view] .xterm-helper-textarea')].find((t) => t.closest('[data-testid=terminal-view]')?.offsetParent !== null)?.focus()`);
  const clearAccel = await run.main.eval(`(() => { const { Menu } = process.mainModule.require('electron'); const walk = (items) => { for (const i of items) { if (i.label === 'Clear Terminal') return i; if (i.submenu) { const r = walk(i.submenu.items); if (r) return r; } } }; const it = walk(Menu.getApplicationMenu().items); it.click(); return it.accelerator; })()`);
  await sleep(500);
  const after = await screen('clear-1');
  check('Edit ▸ Clear Terminal (⌥⌘K) empties the screen', /^Cmd\+Alt\+K$/.test(clearAccel) && after.every((l) => !l.includes('row ') && !l.includes('find end')), { clearAccel, after: after.filter(Boolean).slice(0, 3) });
  const replay = await host.call('terminal.open', { terminalId: 'clear-1', projectId: project.id, cwd: path, cols: 80, rows: 24 });
  check('the host replay is empty too (a window opened later does not bring the old output back)', !replay.replay.includes('row 1') && !replay.replay.includes('find end'), replay.replay.length);

  // RIGHT-CLICK MENU (IDX-323): Copy, Paste, Select all, Find…, Clear terminal, Copy output… over the text; Paste goes to the program, Find opens the bar.
  await addTab('menu-cat', '', '/bin/cat', []);
  await until('cat terminal painted', () => W.eval(`!![...document.querySelectorAll('[data-testid=terminal-view] .xterm-screen')].find((e) => e.offsetParent !== null)`), 8000);
  await W.eval(`navigator.clipboard.readText = () => Promise.resolve('pasted-text-42')`);
  const catBox = await W.eval(`(() => { const r = [...document.querySelectorAll('[data-testid=terminal-view] .xterm-screen')].find((e) => e.offsetParent !== null).getBoundingClientRect(); return { x: r.x + 80, y: r.y + 40 }; })()`);
  await mouse('mouseMoved', catBox);
  await mouse('mousePressed', catBox, { button: 'right', clickCount: 1 });
  await mouse('mouseReleased', catBox, { button: 'right', clickCount: 1 });
  await sleep(500);
  const labels = await W.eval(`[...document.querySelectorAll('[role=menuitem]')].map((m) => m.textContent.trim())`);
  check('right-click in a terminal: Copy, Paste, Select all, Find…, Clear terminal, Reset terminal, Copy output…', ['Copy', 'Paste', 'Select all', 'Find…', 'Clear terminal', 'Reset terminal', 'Copy output…'].every((l) => labels.some((x) => x.startsWith(l))), labels);
  check('Copy is off while nothing is selected', await W.eval(`[...document.querySelectorAll('[role=menuitem]')].find((m) => m.textContent.trim().startsWith('Copy') && !m.textContent.includes('output'))?.getAttribute('aria-disabled') === 'true'`));
  await W.shot(join(OUT, 'context-menu.png'));
  await W.eval(`[...document.querySelectorAll('[role=menuitem]')].find((m) => m.textContent.trim().startsWith('Paste')).click()`);
  await until('pasted text echoed by cat', async () => (await screen('menu-cat')).some((l) => l.includes('pasted-text-42')), 8000).catch(() => null);
  check('Paste sends the clipboard text to the program', (await screen('menu-cat')).some((l) => l.includes('pasted-text-42')), await screen('menu-cat'));
  await host.call('terminal.write', { terminalId: 'menu-cat', data: '\r' }); // the typed line is the cursor line, which Clear keeps
  await mouse('mouseMoved', catBox);
  await mouse('mousePressed', catBox, { button: 'right', clickCount: 1 });
  await mouse('mouseReleased', catBox, { button: 'right', clickCount: 1 });
  await sleep(400);
  await W.eval(`[...document.querySelectorAll('[role=menuitem]')].find((m) => m.textContent.trim().startsWith('Find')).click()`);
  await until('find bar from the menu', barOpen, 5000).catch(() => null);
  check('Find… in the menu opens the find bar', await barOpen());
  await key(W, 'Escape', 'Escape', 27);
  await mouse('mouseMoved', catBox);
  await mouse('mousePressed', catBox, { button: 'right', clickCount: 1 });
  await mouse('mouseReleased', catBox, { button: 'right', clickCount: 1 });
  await sleep(400);
  await W.eval(`[...document.querySelectorAll('[role=menuitem]')].find((m) => m.textContent.trim().startsWith('Clear terminal')).click()`);
  await until('screen cleared', async () => (await screen('menu-cat')).every((l) => !l.includes('pasted-text-42')) ? true : null, 4000);
  check('Clear terminal in the menu empties the screen', (await screen('menu-cat')).every((l) => !l.includes('pasted-text-42')), await screen('menu-cat'));

  // Ticket 804: Reset terminal sends mode sequences to the pty. It does not clear the screen.
  await host.call('terminal.write', { terminalId: 'menu-cat', data: 'still-here-804\r' });
  await until('marker before reset', async () => (await screen('menu-cat')).some((l) => l.includes('still-here-804')), 8000).catch(() => null);
  await mouse('mouseMoved', catBox);
  await mouse('mousePressed', catBox, { button: 'right', clickCount: 1 });
  await mouse('mouseReleased', catBox, { button: 'right', clickCount: 1 });
  await sleep(400);
  await W.eval(`[...document.querySelectorAll('[role=menuitem]')].find((m) => m.textContent.trim().startsWith('Reset terminal')).click()`);
  check('Reset terminal leaves the screen text in place', await hold('reset keeps the marker', async () => (await screen('menu-cat')).some((l) => l.includes('still-here-804')), 400), await screen('menu-cat'));

  // TEXT SIZE (IDX-320): Terminal Text Bigger / Normal (⌃⌘= / ⌃⌘0) change the terminal's own size; Display size (⌘+) still scales it with the window.
  const menuItem = (label) => run.main.eval(`(() => { const { Menu } = process.mainModule.require('electron'); const walk = (items) => { for (const i of items) { if (i.label === ${JSON.stringify(label)}) return i; if (i.submenu) { const r = walk(i.submenu.items); if (r) return r; } } }; const it = walk(Menu.getApplicationMenu().items); it.click(); return it.accelerator; })()`);
  const colsOf = async (id) => (await W.eval(`window.__idxTerm.inspect(${JSON.stringify(id)})`)).cols;
  await W.eval(`window.__idxTest.setState({ rightPanel: { open: true, tab: 'terminal' } })`);
  await sleep(500);
  const c0 = await colsOf('menu-cat');
  const bigAccel = await menuItem('Terminal Text Bigger');
  await menuItem('Terminal Text Bigger');
  await until('bigger terminal text', async () => (await colsOf('menu-cat')) < c0 ? true : null, 5000);
  const c1 = await colsOf('menu-cat');
  check('Terminal Text Bigger (⌃⌘=) shrinks the columns that fit: the text is bigger', /^Ctrl\+Cmd\+=$/.test(bigAccel) && c1 < c0, { bigAccel, c0, c1 });
  await menuItem('Terminal Text Normal Size');
  await until('terminal text back', async () => (await colsOf('menu-cat')) === c0 ? true : null, 5000);
  const c2 = await colsOf('menu-cat');
  check('Terminal Text Normal Size (⌃⌘0) puts it back', c2 === c0, { c0, c2 });
  // Display size is a page zoom (IDX-211): the terminal's cell grid is in CSS pixels, so the fit stays while the drawn text grows with the window. Terminal Text Bigger is the control that changes the column count.
  const pageZoom = () => W.eval(`Number(getComputedStyle(document.documentElement).getPropertyValue('--idx-zoom')) || 1`);
  const z0 = await pageZoom();
  const zoomAccel = await menuItem('Zoom In');
  await until('display zoom grows', async () => (await pageZoom()) > z0 ? true : null, 5000);
  const c3 = await colsOf('menu-cat');
  const z1 = await pageZoom();
  check('Display size bigger (⌘+) scales the terminal text with the window: the page zoom grows and the column fit stays', /^Cmd\+(?:\+|Plus)$/.test(zoomAccel) && z1 > z0 && c3 === c0, { zoomAccel, z0, z1, c0, c3 });
  await menuItem('Actual Size');
  await until('display size back', async () => (await pageZoom()) === z0 && (await colsOf('menu-cat')) === c0 ? true : null, 5000);
  host.close();
} catch (e) {
  log('ERROR', e.stack ?? e);
  check('harness ran to the end', false, String(e.message ?? e).slice(0, 300));
  try { await W?.shot(join(OUT, 'error.png')); } catch { /* gone */ }
} finally {
  W?.close();
  await run?.close().catch(() => {});
}
const failed = list.filter((r) => !r.ok);
log(`${list.length - failed.length}/${list.length} passed`);
process.exit(failed.length ? 1 : 0);

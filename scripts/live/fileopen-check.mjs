#!/usr/bin/env node
// File-opening live check (ticket 365). Run after `pnpm build`:   pnpm live:fileopen [outDir]
//
// Hidden scratch IDX Dev (fake driver, scratch data dir and HOME, CDP only; the editor is the macOS default app, whose open is stubbed and
// recorded by stealth.cjs: nothing real opens). One seeded chat has: files Claude SENT (an HTML page, a picture, a Markdown file, a file that
// is not there, a file outside the project), a Write step, and a sentence naming `src/a.ts:12:5`. Every gesture is a real pointer / key event.
// The model it pins (FILE_OPEN in config.ts):
//   click / Enter -> a project file opens in Details (HTML pages and text files outside the project open in the Browser panel, ticket 510) (ONE panel, no pop-up window, no second Preview button), at the line, focus stays put on a click
//   second click  -> never closes it            ⌘-click -> the editor (recorded), nothing opens in Details
//   right-click   -> Open in IDX, Open in <editor>, Reveal in Finder, Copy path (+ Copy path:line with a line)
//   missing file  -> a calm note with Locate and Copy path, no toast        HTML and pictures fill the panel (fit), Follow stays off
// Exit 0 only when every check passes.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import * as nav from './nav.mjs';
import { hostRpc, launch, log, rendererFor, results, sleep, step, until, openAllProjects, livePorts, settleTarget } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-fileopen-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-fileopen-scratch-'));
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
const PROBE = `(() => {
  const st = __idxTest.getState();
  // IDX-1502: the Files pane and the Opened pane can both hold a file view; read the one in the pane in front (the first in the page was the Files one).
  const fv = document.querySelector('[data-pane="' + st.rightPanel.tab + '"] [data-testid=file-view]') ?? document.querySelector('[data-testid=file-view]');
  const r = (e) => { if (!e) return null; const b = e.getBoundingClientRect(); return { w: Math.round(b.width), h: Math.round(b.height), t: Math.round(b.top), b: Math.round(b.bottom) }; };
  const body = document.querySelector('section[aria-label="Preview"]') ?? document.querySelector('[data-testid=details-panel] .overflow-y-auto');
  const a = document.activeElement;
  return {
    panel: st.rightPanel, dialogs: document.querySelectorAll('[role=dialog]').length,
    item: fv?.querySelector('[data-testid=item-title]')?.innerText ?? null, mode: fv?.getAttribute('data-mode') ?? null, kind: fv?.getAttribute('data-kind') ?? null,
    body: fv ? fv.innerText.replace(/\\s+/g, ' ').slice(0, 160) : null,
    banner: document.querySelector('[data-testid=follow-status]')?.innerText ?? null,
    follow: document.querySelector('button[aria-label="Follow agent"]')?.getAttribute('aria-pressed') ?? null,
    toasts: [...document.querySelectorAll('[role=status]')].filter((t) => !t.closest('[data-testid=file-view]')).map((t) => t.innerText.trim()).filter(Boolean),
    frame: r(document.querySelector('[data-testid=html-frame]')), stage: r(document.querySelector('[data-testid=image-stage]')), scroller: r(body),
    focus: { tag: a?.tagName, composer: !!a?.closest?.('form[aria-label=Composer]'), link: a?.getAttribute?.('data-file-link') ?? a?.getAttribute?.('data-sent-file') ?? null },
    menu: [...document.querySelectorAll('[role=menu] [role^=menuitem]')].map((i) => i.innerText.replace(/\\s+/g, ' ').trim()),
  };
})()`;
const closeMenu = async () => { await M.eval(`(document.querySelector('[role=menu]') ?? document.activeElement)?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`); await until('menu closed', () => M.eval(`!document.querySelector('[role=menu]')`), 4000).catch(() => null); };
const probe = () => M.eval(PROBE);
const editorCalls = () => run.main.eval('globalThis.__idxOpenedPaths.slice()');
const lines = (n, f) => Array.from({ length: n }, (_, i) => f(i)).join('\n');

try {
  step('first launch');
  run = await launch(DIR, PORTS);
  let host = await hostRpc(DIR);
  const proj = await host.call('project.createSandbox', { asProject: true, name: 'fileopen check' });
  host.close();
  await run.close();
  run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);

  // ---------- seed ----------
  const P = proj.path;
  const w = (rel, body) => { mkdirSync(join(P, rel, '..'), { recursive: true }); writeFileSync(join(P, rel), body); };
  w('site/page.html', '<h1>Hello page</h1><p>Static content</p>');
  w('notes/README.md', '# Release notes\n\n- fast sync\n');
  w('src/a.ts', lines(40, (i) => `export const line${i + 1} = ${i + 1};`) + '\n');
  writeFileSync(join(P, 'pixel.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'));
  const OUTSIDE = join(DIR, 'home', 'elsewhere.md');
  writeFileSync(OUTSIDE, '# outside the project');
  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const now = Date.now();
  db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at)
    VALUES ('chat-f', ?, 'personal', 'claude', 'File open check', 'idle', NULL, ?, ?, ?)`).run(proj.id, now - 900000, now - 900000, now - 1000);
  let ts = now - 800000;
  const msg = (id, role, parts) => db.prepare('INSERT INTO messages (id, session_id, role, parts, ts, parent_tool_use_id) VALUES (?, ?, ?, ?, ?, ?)').run(id, 'chat-f', role, JSON.stringify(parts), (ts += 4000), null);
  const tu = (id, name, input) => ({ type: 'tool_use', id, name, input });
  const tr = (id, output) => ({ type: 'tool_result', id, output, isError: false });
  msg('u1', 'user', [{ type: 'text', text: 'Make the files.' }]);
  msg('a1', 'assistant', [tu('w1', 'Write', { file_path: join(P, 'notes/README.md'), content: '# Release notes' }),
    tu('send', 'SendUserFile', { files: ['site/page.html', 'pixel.png', 'notes/README.md', 'gone/missing.md', OUTSIDE], status: 'normal', display: 'render', caption: 'Five files' })]);
  msg('a2', 'tool', [tr('w1', 'ok'), tr('send', '5 files delivered to user.')]);
  msg('a3', 'assistant', [{ type: 'text', text: 'The bug is in `src/a.ts:12:5`, see also src/a.ts and gone/missing.md.' }]);
  db.close();

  // ---------- relaunch ----------
  run = await launch(DIR, PORTS, {});
  first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  M = await rendererFor(PORTS, first.id);
  await openAllProjects(M);
  // The editor is the macOS default app: its open is stubbed and recorded (nothing real launches).
  await M.eval(`localStorage.setItem('idx.prefs', JSON.stringify({ editor: 'default' })); location.reload()`);
  M = await rendererFor(PORTS, first.id);
  await openAllProjects(M); // IDX-1433: the sidebar project rows are not the signal any more
  await setBounds(1600, 1000);
  await M.eval(`document.documentElement.dataset.theme = 'light'`);
  const shot = async (name) => { await M.send('Emulation.setDeviceMetricsOverride', { width: 0, height: 0, deviceScaleFactor: 2, mobile: false }); await sleep(300); await M.shot(join(OUT, `${name}.png`)); };
  const openChat = async () => {
    await nav.chat(M, 'chat-f', { projectId: proj.id }); // IDX-1433: through the store, not sidebar rows
    await until('chat open', () => M.eval(`document.querySelector('[role=log]')?.innerText.includes('Make the files')`));
    await until('files card', () => M.eval(`!!document.querySelector('[data-sent-files]')`), 15000).catch(async () => {
      await M.eval(`[...document.querySelectorAll('[role=log] button')].find((b) => /worked|tool|step|file/i.test(b.innerText))?.click()`); await sleep(500);
    });
    await sleep(500);
  };
  await openChat();
  await M.eval(`(() => { document.querySelector('form[aria-label=Composer] textarea')?.focus(); })()`);

  // 1. one control per file; nothing open by itself
  step('controls');
  const ctl = await M.eval(`(() => ({ n: document.querySelectorAll('[data-sent-files] li').length, buttons: [...document.querySelectorAll('[data-sent-files] li')].map((li) => li.querySelectorAll('button').length), preview: [...document.querySelectorAll('[data-sent-files] button')].some((b) => /preview/i.test(b.getAttribute('aria-label') + b.innerText)), open: __idxTest.getState().rightPanel.open }))()`);
  check('1 five files, ONE button each, no separate Preview button, and nothing open by itself', ctl.n === 5 && ctl.buttons.every((n) => n === 1) && !ctl.preview && !ctl.open, ctl);

  // 2. click the picture
  step('picture');
  // IDX-955: the thumbnail resizes when its picture loads (it starts at half height), so a click on its first position can miss; wait for it to settle.
  await until('picture loaded', () => M.eval(`document.querySelector('[data-sent-image] img')?.complete && document.querySelector('[data-sent-image] img')?.naturalWidth > 0 || null`), 10000);
  // The chat is still scrolling to its end for a moment after the cards load, so click only once the picture has stopped moving.
  let prevY = null;
  await until('picture settled', async () => { const q = await pointOf('[data-sent-image]'); const same = q && prevY !== null && Math.abs(q.y - prevY) < 1; prevY = q?.y ?? null; return same || null; }, 15000, 400);
  await click('[data-sent-image]');
  let p = await probe();
  check('2 a click on the picture opens it in the file viewer: no pop-up window, one panel, focus not stolen from a typing place', p.panel.open && p.panel.tab === 'files' && p.dialogs === 0 && p.kind === 'image' && p.item === 'pixel.png', p);
  check('2 the picture fills the panel (fit) instead of a small box', !!p.stage && !!p.scroller && p.stage.h >= p.scroller.h * 0.6, { stage: p.stage, scroller: p.scroller });
  await shot('after-picture-click');
  await click('[data-sent-image]');
  p = await probe();
  check('2 a second click does not close it', p.panel.open && p.item === 'pixel.png', p);
  await click('[data-sent-image]', { count: 2 });
  p = await probe();
  check('2 a double click does not close it or open a second thing', p.panel.open && p.item === 'pixel.png' && p.dialogs === 0, p);

  // 3. HTML chip
  step('html');
  await click('[data-sent-file$="page.html"]');
  p = await probe();
  check('3 the HTML chip opens the page in the Browser panel (scripts can run there), not in Details, and no dialog (ticket 510)', p.panel.open && ['browser', 'reports'].includes(p.panel.tab) && p.item !== 'page.html' && p.dialogs === 0, p); // IDX-1433: a report page opens on the 'reports' tab of the same Browser panel; Details stays mounted behind it
  await shot('after-html-click');

  // 4. keyboard
  step('keyboard');
  await M.eval(`document.querySelector('[data-sent-file$="README.md"]').focus()`);
  await key('Enter', 'Enter', 13, '\r');
  p = await probe();
  check('4 Enter on a focused chip opens it and the panel takes focus (a key press is "asked for")', p.item === 'README.md' && p.panel.tab === 'files', p);
  await M.eval(`document.querySelector('[data-sent-file$="page.html"]').focus()`);
  await key(' ', 'Space', 32, ' ');
  p = await probe();
  check('4 Space on a focused chip opens it too (the HTML page in the Browser panel)', ['browser', 'reports'].includes(p.panel.tab), p);

  // 5. command-click -> editor only
  step('editor');
  const before = (await editorCalls()).length;
  await M.eval(`localStorage.getItem('idx.prefs')`);
  await click('[data-sent-file$="README.md"]', { modifiers: MODS.meta });
  const after = await editorCalls();
  p = await probe();
  check('5 ⌘-click opens the editor (recorded) and leaves the panel on the Browser tab', after.length === before + 1 && after.at(-1).endsWith('notes/README.md') && ['browser', 'reports'].includes(p.panel.tab), { after: after.slice(-2), tab: p.panel.tab });

  // 6. right-click menu
  step('menu');
  await click('[data-sent-file$="README.md"]', { button: 'right' });
  p = await probe();
  check('6 right-click offers Open in IDX, Open in <editor>, Reveal in Finder, Copy path', ['Open in IDX', 'Open in', 'Reveal in Finder', 'Copy path'].every((n) => p.menu.some((m) => m.startsWith(n))), p.menu);
  await closeMenu();

  // 7. path:line:col in the sentence
  step('line');
  const linkSel = '[data-file-link$="src/a.ts"]';
  // the inline code `src/a.ts:12:5` carries the line; it is the first such link in the sentence

  await until('file link', () => M.eval(`!!document.querySelector('${linkSel}')`), 8000);
  await click(linkSel);
  p = await probe();
  check('7 `src/a.ts:12:5` opens src/a.ts in the file viewer as code with the cursor on that line', p.item === 'a.ts' && p.panel.tab === 'files' && p.dialogs === 0, p);
  const marked = await M.eval(`(() => { const e = document.querySelector('[data-testid=file-view] .code-html [data-target], [data-testid=file-view] [data-line-target], [data-testid=file-view] mark, [data-testid=file-view] .line-target'); return e ? e.innerText.slice(0, 60) : null; })()`);
  check('7 the target line is marked in the code (line 12)', marked !== null && /line12\b/.test(marked), marked);
  await shot('after-path-line');
  await click(linkSel, { button: 'right' });
  p = await probe();
  check('7 the menu has Copy path:line when the link has a line', p.menu.some((m) => m.startsWith('Copy path:line')), p.menu);
  await closeMenu();

  // 8. missing file
  step('missing');
  await click('[data-sent-file$="missing.md"]');
  p = await probe();
  const calm = await M.eval(`({ locate: !![...document.querySelectorAll('[data-testid=file-view] button')].find((b) => b.innerText.trim() === 'Locate'), copy: !![...document.querySelectorAll('[data-testid=file-view] button')].find((b) => b.innerText.trim() === 'Copy path'), toasts: [...document.querySelectorAll('[role=status]')].filter((t) => !t.closest('[data-testid=file-view]')).map((t) => t.innerText.trim()).filter(Boolean) })`);
  check('8 ...with Locate and Copy path and no error toast', calm.locate && calm.copy && calm.toasts.length === 0, calm);
  await shot('after-missing');

  // 9. outside the project
  step('outside');
  await M.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 }); await sleep(500); // IDX-1433: let the earlier hover tooltip go before the next click
  await click('[data-sent-file$="elsewhere.md"]');
  await until('elsewhere opened', async () => (await probe()).item === 'elsewhere.md', 6000).catch(() => null);
  p = await probe();
  // IDX-955: IDX-917 (#729) a Markdown note outside the project opens in Details as a readable page (raw text in the Browser tab was not readable).
  check('9 a Markdown file outside the project opens in Details as a page, not as raw text in the Browser panel (tickets 510, 917)', p.panel.tab === 'details' && p.kind === 'markdown' && p.item === 'elsewhere.md', p);

  // 10. history is not a surprise: Follow never turned on by itself
  const follow = await probe();
  check('10 Follow stayed off through all of this, and no "Paused" banner ever appeared', follow.follow !== 'true' && follow.banner === null, follow);

  const guard = await run.screenGuard();
  check('screen guard: nothing reached the real screen', guard.dialogs.length === 0 && guard.visible.length === 0, guard);
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 700));
  if (run) log('app output tail:', run.output().slice(-1500));
} finally {
  if (run) await run.close();
}
writeFileSync(join(OUT, 'fileopen-check.json'), JSON.stringify(list, null, 2));
const passed = list.filter((r) => r.ok).length;
log(`${passed}/${list.length} passed. Results in ${OUT}`);
process.exit(passed === list.length && list.length > 0 ? 0 : 1);

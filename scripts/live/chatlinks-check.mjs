#!/usr/bin/env node
// Files and links in chat (IDX-634). Run after `pnpm build`:   pnpm live:chatlinks [outDir]
//
// Hidden scratch IDX Dev (fake driver, scratch data dir and HOME, CDP only; the editor is the macOS default app, whose open is stubbed and
// recorded by stealth.cjs: nothing real opens). One seeded assistant message carries every form an agent used in Rahul's Grok chat
// (27 Oct) and could not open: a Markdown link to a file:// URL with %20, file:// URLs on lines of a fenced block, an inline-code path
// relative to the chat's folder (and a shortened one the same message names in full), absolute paths with spaces in prose and code,
// a ~ path, a folder, a URL in a code block, and a path that is not there. Every click is a real pointer event; each must open the right
// file in the right place:
//   HTML / outside files -> the Browser panel as file:// (ticket 510)     project text file -> Details      folder -> revealed in Finder (recorded)
//   ⌘-click -> the default app (recorded)                                 missing path -> plain text, never a link
// Exit 0 only when every check passes.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hostRpc, launch, log, rendererFor, results, step, until, openAllProjects, openProject, livePorts, settleTarget } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-chatlinks-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-chatlinks-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();
let run; let M; let first;
const MODS = { none: 0, meta: 4 };
const pointOf = async (sel, i = 0) => { await settleTarget(M, sel, i); return M.eval(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(sel)})][${i}]; if (!e) return null; e.scrollIntoView({ block: 'center' }); const r = e.getClientRects()[0] ?? e.getBoundingClientRect(); return { x: r.left + Math.min(r.width / 2, 40), y: r.top + r.height / 2 }; })()`) };
async function click(sel, { i = 0, modifiers = 0, button = 'left' } = {}) {
  const p = await pointOf(sel, i);
  if (!p) return false;
  await M.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y, modifiers });
  await M.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button, buttons: button === 'left' ? 1 : 2, clickCount: 1, modifiers });
  await M.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button, buttons: 0, clickCount: 1, modifiers });
  return true;
}
const closeMenu = async () => { await M.eval(`(document.querySelector('[role=menu]') ?? document.activeElement)?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`); await until('menu closed', () => M.eval(`!document.querySelector('[role=menu]')`), 4000).catch(() => null); };
const editorCalls = () => run.main.eval('globalThis.__idxOpenedPaths.slice()');
const revealCalls = () => run.main.eval('globalThis.__idxRevealedPaths.slice()');
const enc = (p) => `file://${p.split('/').map(encodeURIComponent).join('/')}`;
const sel = (abs, extra = '') => `[role=log] a[data-file-link=${JSON.stringify(abs)}]${extra}`;

try {
  step('first launch');
  run = await launch(DIR, PORTS);
  let host = await hostRpc(DIR);
  const proj = await host.call('project.createSandbox', { asProject: true, name: 'chat links check' });
  host.close();
  await run.close();
  run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);

  // ---------- seed: the files, then one assistant message with every form ----------
  const P = proj.path;
  const HOME = join(DIR, 'home');
  const w = (abs, body) => { mkdirSync(join(abs, '..'), { recursive: true }); writeFileSync(abs, body); };
  const GROK = join(P, 'design-bench/skill-test-2/grok.html');
  const GEMINI = join(P, 'design-bench/skill-test-2/gemini.html');
  const NOTES = join(P, 'notes/README.md');
  const SPACED = join(HOME, 'Library/Application Support/Bench Out/report.html');
  const TILDE = join(HOME, 'Desktop/summary.md');
  const FOLDER = join(P, 'design-bench/skill-test-2');
  w(GROK, '<h1>Grok page</h1>');
  w(GEMINI, '<h1>Gemini page</h1>');
  w(NOTES, '# Notes\n\nline two\n');
  w(SPACED, '<h1>Spaced page</h1>');
  w(TILDE, '# Summary');
  const text = [
    `Two pages are ready: [Grok](${enc(GROK)}) and the Gemini one.`,
    '',
    '```text',
    enc(GROK),
    enc(GEMINI),
    '```',
    '',
    'Grok (`skill-test-2/grok.html`) and notes in `notes/README.md:2`. The folder is `design-bench/skill-test-2`.',
    '',
    `Report saved to ${SPACED} for you, summary at ~/Desktop/summary.md.`,
    '',
    '```sh',
    `open "${SPACED}"`,
    'curl http://127.0.0.1:9/never.json',
    `cat ${join(P, 'nope/missing.txt')}`,
    '```',
    '',
    'Not there: `design-bench/missing.html`.',
  ].join('\n');
  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const now = Date.now();
  db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at)
    VALUES ('chat-l', ?, 'personal', 'claude', 'Links check', 'idle', NULL, ?, ?, ?)`).run(proj.id, now - 900000, now - 900000, now - 1000);
  const msg = (id, role, parts, ts) => db.prepare('INSERT INTO messages (id, session_id, role, parts, ts, parent_tool_use_id) VALUES (?, ?, ?, ?, ?, ?)').run(id, 'chat-l', role, JSON.stringify(parts), ts, null);
  msg('u1', 'user', [{ type: 'text', text: 'give me openable urls' }], now - 800000);
  msg('a1', 'assistant', [{ type: 'text', text }], now - 790000);
  db.close();

  // ---------- relaunch ----------
  run = await launch(DIR, PORTS, {});
  first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  M = await rendererFor(PORTS, first.id);
  await openAllProjects(M);
  await until('sidebar', () => M.eval(`document.querySelectorAll('[data-project-row]').length >= 1`));
  await M.eval(`localStorage.setItem('idx.prefs', JSON.stringify({ editor: 'default', linkMode: 'browser', linkModeChosen: true })); location.reload()`);
  // The old page's CDP session dies on reload. rendererFor polls for the new one (IDX-1030: a fixed 2.5 s missed it under load).
  M = await rendererFor(PORTS, first.id, 20000);
  await until('sidebar again', () => M.eval(`document.querySelectorAll('[data-project-row]').length >= 1`));
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1600,height:1000}); __idxWindows.focus(${JSON.stringify(first.id)})`);
  await until('window laid out', () => M.eval(`document.documentElement.clientWidth >= 1400`), 8000);
  await openProject(M, proj.id); // IDX-1331: the project is opened first (its chats are listed only then); the row is found by its id
  await M.eval(`[...document.querySelectorAll('[data-project-row] button[aria-label^=Expand]')].forEach((b) => b.click())`);
  await until('links chat row', () => M.eval(`!!document.querySelector('[data-chat-row="chat-l"] button')`), 8000);
  await M.eval(`document.querySelector('[data-chat-row="chat-l"] button').click()`);
  await until('chat open', () => M.eval(`document.querySelector('[role=log]')?.innerText.includes('openable urls')`), 15000);
  await until('links resolved', () => M.eval(`document.querySelectorAll('[role=log] a[data-file-link]').length >= 9`), 15000).catch(() => null);

  const found = await M.eval(`[...document.querySelectorAll('[role=log] a[data-file-link]')].map((a) => ({ abs: a.dataset.fileLink, code: a.hasAttribute('data-code-link'), kind: a.dataset.linkKind ?? null, text: a.innerText }))`);
  log('links:', JSON.stringify(found, null, 1));
  const has = (abs, code) => found.some((f) => f.abs === abs && (code === undefined || f.code === code));
  step('every form is a link');
  check('(a) the Markdown link to a file:// URL with %20 is a link', found.some((f) => f.abs === GROK && f.text === 'Grok'), found);
  check('(b) both file:// lines of the fenced block are links', has(GROK, true) && has(GEMINI, true), found.filter((f) => f.code));
  check('(c) inline code relative to the chat folder, and the shortened path, are links', found.some((f) => f.text === 'skill-test-2/grok.html' && f.abs === GROK) && found.some((f) => f.text === 'notes/README.md:2' && f.abs === NOTES), found);
  check('(d) the absolute path with spaces is a link in prose and inside a quoted code line', has(SPACED, false) && has(SPACED, true), found.filter((f) => f.abs === SPACED));
  check('the ~ path and the folder are links', has(TILDE) && found.some((f) => f.abs === FOLDER && f.kind === 'dir'), found);
  const webInCode = await M.eval(`document.querySelectorAll('[role=log] a[data-code-link][data-web-link]').length`);
  check('a URL inside a code block is a link', webInCode === 1, webInCode);
  const missing = await M.eval(`({ a: !!document.querySelector('[role=log] a[data-file-link$="missing.html"], [role=log] a[data-file-link$="missing.txt"]'), shown: document.querySelector('[role=log]').innerText.includes('design-bench/missing.html') })`);
  check('paths that are not on disk stay plain text', !missing.a && missing.shown, missing);
  const hover = await M.eval(`(() => { const a = document.querySelector(${JSON.stringify(sel(GROK, '[data-code-link]'))}); const s = getComputedStyle(a); return { cursor: s.cursor, line: s.textDecorationLine, title: a.getAttribute('aria-description') || a.dataset.fileLink || a.getAttribute('title') || '' }; })()`);
  check('a code-block link has the one link look: pointer cursor, no underline at rest (IDX-1331: only on hover), the full path as its title', hover.cursor === 'pointer' && hover.line === 'none' && hover.title === GROK, hover);

  step('each click opens the right file in the right place');
  const tabsMain = () => run.main.eval(`__idxWindows.browserState(${JSON.stringify(proj.id)}).tabs.map((t) => t.url)`);
  const panel = () => M.eval(`__idxTest.getState().rightPanel`);
  const opened = async (url) => until(`browser tab ${url}`, async () => (await tabsMain()).some((u) => u === url), 8000).then(() => true, () => false);
  await click(sel(GROK, ':not([data-code-link])'));
  check('(a) click: the Grok page opens in the built-in browser, in its Reports tab', (await opened(enc(GROK))) && (await panel()).tab === 'reports', { tabs: await tabsMain(), panel: await panel() });
  await M.shot(join(OUT, 'after-a.png'));
  await click(sel(GEMINI, '[data-code-link]'));
  check('(b) click on the code-block line: the Gemini page opens in the Browser panel', await opened(enc(GEMINI)), await tabsMain());
  await click(sel(SPACED, ':not([data-code-link])'));
  check('(d) click on the spaced path: it opens in the Browser panel', await opened(enc(SPACED)), await tabsMain());
  await click(sel(NOTES));
  const det = await M.eval(`({ panel: __idxTest.getState().rightPanel, item: document.querySelector('[data-testid=file-view] [data-testid=item-title]')?.innerText ?? null })`);
  check('(c) click on notes/README.md:2: the project text file opens in the file viewer', det.panel.tab === 'files' && det.item === 'README.md', det);
  const webUrl = 'http://127.0.0.1:9/never.json';
  const extBefore = await run.main.eval('globalThis.__idxOpenedExternal.slice()');
  await click('[role=log] a[data-code-link][data-web-link]');
  // This run chose Default browser in Settings (IDX-1331: the default is the built-in browser). The click must still open the address; the live stub records it and does not launch a real browser.
  const extOpened = await until('external web open', async () => {
    const ext = await run.main.eval('globalThis.__idxOpenedExternal.slice()');
    return ext.length === extBefore.length + 1 && ext.at(-1) === webUrl ? true : null;
  }, 8000).catch(() => false);
  check('click on the URL in the code block: it opens in the default browser (recorded), as chosen in Settings', extOpened, { ext: await run.main.eval('globalThis.__idxOpenedExternal.slice()'), tabs: await tabsMain() });

  step('the other ways');
  const before = (await editorCalls()).length;
  const revealsBefore = (await revealCalls()).length;
  // IDX-1331: a plain click on a folder of the project shows it in the Files tab; ⌘-click is the way out to Finder.
  // IDX-1333: the way out REVEALS the folder in Finder (showItemInFolder); it is never handed to openPath, which runs a bundle.
  await click(sel(FOLDER), { modifiers: MODS.meta });
  // The reveal is recorded after the click returns. Under load the record arrives a moment later; the next click used to collect it.
  const folderShown = await until('folder revealed in Finder', async () => {
    const shown = await revealCalls();
    return shown.length >= revealsBefore + 1 && shown[revealsBefore] === FOLDER ? shown : null;
  }, 8000).then((shown) => shown, () => null);
  check('⌘-click on a folder: it is revealed in Finder (recorded), never opened with openPath', !!folderShown && (await editorCalls()).length === before, { revealed: (folderShown ?? await revealCalls()).slice(-2), opened: (await editorCalls()).slice(before) });
  await click(sel(TILDE), { modifiers: MODS.meta });
  const calls = await until('tilde path opened in the default app', async () => {
    const next = await editorCalls();
    return next.length >= before + 1 && next.at(-1) === TILDE ? next : null;
  }, 8000).then((next) => next, async () => editorCalls());
  check('⌘-click on the ~ path: the default app (recorded), with ~ expanded', calls.length === before + 1 && calls.at(-1) === TILDE, calls.slice(-2));
  await click(sel(GROK, '[data-code-link]'), { button: 'right' });
  const menu = await M.eval(`[...document.querySelectorAll('[role=menu] [role^=menuitem]')].map((i) => i.innerText.replace(/\\s+/g, ' ').trim())`);
  check('right-click on a code-block path: Open in IDX, Open outside, Copy path, Reveal in Finder', ['Open in IDX', 'Open outside', 'Copy path', 'Reveal in Finder'].every((n) => menu.some((m) => m.startsWith(n))), menu);
  await closeMenu();
  await M.shot(join(OUT, 'final.png'));

  const guard = await run.screenGuard();
  check('screen guard: nothing reached the real screen', guard.dialogs.length === 0 && guard.visible.length === 0, guard);
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 700));
  if (run) log('app output tail:', run.output().slice(-1500));
} finally {
  if (run) await run.close();
}
writeFileSync(join(OUT, 'chatlinks-check.json'), JSON.stringify(list, null, 2));
const passed = list.filter((r) => r.ok).length;
log(`${passed}/${list.length} passed. Results in ${OUT}`);
process.exit(passed === list.length && list.length > 0 ? 0 : 1);

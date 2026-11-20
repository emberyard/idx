#!/usr/bin/env node
// Folds, lane B live check (IDX-250, 251, 252): run after `pnpm build`.
//
//   node scripts/live/folds-check.mjs [outDir]
//
// Hidden scratch IDX Dev (fake claude, scratch data dir and HOME, CDP only; never the user's data, Keychain or screen).
// A project with nested folders and files. Checks:
//   1. Files tree: folders are the one fold (chevron first, aria-expanded), one tab stop; arrow keys, Home / End;
//      Expand all / Collapse all toggle; open folders survive a page reload (remembered per project);
//   2. the Expand all / Collapse all keys (⌥⌘E, ⇧⌥⌘E) act on the focused Files list;
//   3. Settings: third-party licences are folds (chevron first, no native <details>), Expand all / Collapse all;
//   4. the Shortcuts guide lists the list keys ("In lists of folds");
//   6. a long code block in an answer folds to 12 lines (IDX-955: only past 200 lines since IDX-940, so the block here is 250 lines) with "Show all N lines", Show all opens it, and it stays open after a reload (ticket 253);
//   5. no overflow in the Files panel from 720 to 3840 wide; light and dark captures go to outDir.
// Exit 0 only when every check passes. Results (JSON) go to outDir.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, hostRpc, killLeftovers, launch, log, openProject, rendererFor, results, settled, skipIntro, sleep, until, livePorts } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-folds-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-folds-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']); // a fixed renderer port keeps localStorage across the reload
const { list, check } = results();

const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
mkdirSync(join(DIR, 'home'), { recursive: true });
for (const [name, src] of [['claude', 'fake-claude-sdk.mjs'], ['gemini', 'fake-gemini-acp.mjs']]) {
  writeFileSync(join(BIN, name), `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live', src), 'utf8').replace(/^#!.*\n/, '')}`);
  chmodSync(join(BIN, name), 0o755);
}
writeFileSync(join(DIR, 'fake-claude.jsonl'), '');
writeFileSync(join(DIR, 'fake-gemini.jsonl'), '');
const ENV = {
  IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), IDX_GEMINI_PATH: join(BIN, 'gemini'),
  GEMINI_API_KEY: 'fake-key-never-sent', FAKE_CLAUDE_LOG: join(DIR, 'fake-claude.jsonl'), FAKE_GEMINI_LOG: join(DIR, 'fake-gemini.jsonl'), FAKE_CLI_MB: '20',
};

const project = join(DIR, 'projects', 'folds');
for (const f of ['src/lib/a.ts', 'src/main.ts', 'docs/x.md', 'docs/guide/y.md', 'README.md']) {
  mkdirSync(join(project, f.split('/').slice(0, -1).join('/') || '.'), { recursive: true });
  writeFileSync(join(project, f), `// ${f}\n`);
}

let run;
let host;
let M;
try {
  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:960})`);
  M = await rendererFor(PORTS, first.id);
  await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`));
  await skipIntro(M);
  const proj = await host.call('project.create', { path: project });
  await openProject(M, proj.id);
  const theme = (t) => M.eval(`document.documentElement.dataset.theme = ${JSON.stringify(t)}`);
  const click = (re) => M.eval(`(() => { const b = [...document.querySelectorAll('button, [role=tab]')].find((x) => new RegExp(${JSON.stringify(re)}).test((x.getAttribute('aria-label') || x.innerText || '').trim().split('\\n')[0])); if (b) b.click(); return !!b; })()`);
  const key = (k, code, vk, mods = 0) => M.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers: mods }).then(() => M.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers: mods }));
  const rows = () => M.eval(`[...document.querySelectorAll('[role=tree] [role=treeitem]')].map((r) => r.dataset.path)`);
  const focused = () => M.eval(`document.activeElement?.dataset?.path ?? null`);
  const focusRow = (p) => M.eval(`document.querySelector('[role=treeitem][data-path=${JSON.stringify(p)}]')?.focus()`);
  const sameRows = async (want, what) => { const got = await until(what, async () => { const r = await rows(); return JSON.stringify(r) === JSON.stringify(want) ? r : null; }, 6000).catch(async () => rows()); return JSON.stringify(got) === JSON.stringify(want) ? got : { want, got }; };

  await M.eval(`window.__idxTest.setState({ view: 'chat', rightPanel: { open: true, tab: 'files' } })`);
  await until('panel', () => M.eval(`!!document.querySelector('[role=tablist][aria-label=Panel]')`), 15000);
  if ((await M.eval(`document.querySelector('[role=tab][aria-selected=true]')?.innerText ?? document.querySelector('[role=tab][aria-selected=true]')?.getAttribute('aria-label') ?? ''`)) !== 'Files') await click('^Files$');
  await until('tree', () => M.eval(`!!document.querySelector('[role=tree]')`), 30000);

  // 1. the tree
  const top = await rows();
  check('1 tree: the project listing shows its top level', JSON.stringify(top) === JSON.stringify(['docs', 'src', 'README.md']), top);
  const heads = await M.eval(`[...document.querySelectorAll('[role=treeitem][aria-expanded]')].map((b) => ({ chevronFirst: b.firstElementChild?.hasAttribute('data-fold-chevron') ?? false, open: b.getAttribute('aria-expanded'), h: Math.round(b.getBoundingClientRect().height) }))`);
  check('1 tree: every folder is the one fold (chevron first, aria-expanded, a real row)', heads.length === 2 && heads.every((h) => h.chevronFirst && h.open === 'false' && h.h >= 20), heads);
  check('1 tree: one tab stop for the whole tree', (await M.eval(`[...document.querySelectorAll('[role=treeitem]')].filter((r) => r.tabIndex === 0).length`)) === 1);
  await focusRow('src');
  await key('ArrowRight', 'ArrowRight', 39);
  check('1 tree: Right opens a closed folder', (await M.eval(`document.querySelector('[role=treeitem][data-path=src]').getAttribute('aria-expanded')`)) === 'true');
  await sleep(500);
  await key('ArrowRight', 'ArrowRight', 39);
  check('1 tree: Right again goes into it', (await focused()) === 'src/lib', await focused());
  await key('ArrowDown', 'ArrowDown', 40);
  check('1 tree: Down moves to the next row', (await focused()) === 'src/main.ts', await focused());
  await key('ArrowLeft', 'ArrowLeft', 37);
  check('1 tree: Left on a file goes to its parent folder', (await focused()) === 'src', await focused());
  await key('ArrowLeft', 'ArrowLeft', 37);
  check('1 tree: Left on an open folder closes it', (await M.eval(`document.querySelector('[role=treeitem][data-path=src]').getAttribute('aria-expanded')`)) === 'false');
  await key('End', 'End', 35);
  check('1 tree: End goes to the last row', (await focused()) === 'README.md', await focused());
  await key('Home', 'Home', 36);
  check('1 tree: Home goes to the first row', (await focused()) === 'docs', await focused());
  check('1 tree: the tab stop followed the focus (still exactly one)', (await M.eval(`[...document.querySelectorAll('[role=treeitem]')].filter((r) => r.tabIndex === 0).map((r) => r.dataset.path)`)).join() === 'docs');

  check('1 tree: Expand all folders is offered beside the filter', await M.eval(`!!document.querySelector('[aria-label="Expand all folders"]')`));
  await click('^Expand all folders$');
  const one = await sameRows(['docs', 'docs/guide', 'docs/x.md', 'src', 'src/lib', 'src/main.ts', 'README.md'], 'one level');
  check('1 tree: Expand all opens the folders shown (one level, the disk is not walked)', Array.isArray(one), one);
  await click('^Expand all folders$');
  const two = await sameRows(['docs', 'docs/guide', 'docs/guide/y.md', 'docs/x.md', 'src', 'src/lib', 'src/lib/a.ts', 'src/main.ts', 'README.md'], 'two levels');
  check('1 tree: a second press goes one level deeper', Array.isArray(two), two);
  check('1 tree: the toggle now says Collapse all folders', await M.eval(`!!document.querySelector('[aria-label="Collapse all folders"]')`));

  // 2. the keys act on the focused list
  await focusRow('docs');
  await M.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', code: 'KeyE', metaKey: true, altKey: true, shiftKey: true, bubbles: true }))`);
  const closed = await sameRows(['docs', 'src', 'README.md'], 'collapsed by key');
  check('2 keys: ⇧⌥⌘E with the Files list focused collapses its folders', Array.isArray(closed), closed);
  await M.eval(`document.querySelector('[role=treeitem][data-path=docs]').click()`);
  await sleep(500);

  // remembered per project: a page reload keeps what is open
  const before = await rows();
  await M.eval('location.reload()');
  await until('reloaded', () => M.eval(`!!document.querySelector('[data-placement], [data-home-page], [data-projects-page], [data-new-chat-page], [role=tablist][aria-label=Panel]')`), 30000);
  await until('tree after reload', async () => { if (!(await M.eval(`!!document.querySelector('[role=tree]')`))) { if (!(await M.eval(`!!document.querySelector('[role=tablist][aria-label=Panel]')`))) await M.eval(`document.querySelector('button[data-panel-toggle=files]')?.click()`); await M.eval(`[...document.querySelectorAll('[role=tablist][aria-label=Panel] [role=tab]')].find((x) => /^Files$/.test((x.getAttribute('aria-label') || x.innerText || '').trim()))?.click()`); } return M.eval(`!!document.querySelector('[role=tree]')`); }, 30000);
  await sleep(900);
  const after = await rows();
  check('1 tree: what was open is still open after a reload (remembered per project)', JSON.stringify(after) === JSON.stringify(before) && after.includes('docs/x.md'), { before, after });

  // 5. widths and captures
  const wid = {};
  for (const [w, h] of [[720, 520], [1280, 800], [1920, 1080], [2560, 1440], [3840, 2160]]) {
    await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}})`); await sleep(900);
    const o = await M.eval(`(() => { const t = document.querySelector('[role=tree]'); return !t ? 'no tree' : document.documentElement.scrollWidth > document.documentElement.clientWidth + 1; })()`);
    if (o !== false) wid[`${w}x${h}`] = o;
  }
  check('5 no page overflow from 720 to 3840 wide with the Files panel open', Object.keys(wid).length === 0, wid);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:960})`); await sleep(700);
  for (const t of ['light', 'dark']) { await theme(t); await sleep(250); await M.shot(join(OUT, `files-folds-${t}.png`)); }
  await theme('light');

  // 3. Settings: licences are folds
  await M.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: ',', metaKey: true, bubbles: true }))`);
  await sleep(800);
  await until('About', async () => {
    if (!(await M.eval(`!!document.querySelector('[data-testid=settings-nav-about]')`))) await M.eval(`document.querySelector('[data-testid=settings-nav-advanced]')?.click()`);
    await M.eval(`document.querySelector('[data-testid=settings-nav-about]')?.click()`);
    return M.eval(`/Third-party notices/.test(document.body.innerText)`);
  }, 10000);
  await click('^View third-party notices$');
  await until('notices list', () => M.eval(`!!document.querySelector('ul[aria-label="Third-party packages"] li')`), 15000);
  const lic = await M.eval(`(() => { const l = document.querySelector('ul[aria-label="Third-party packages"]'); const b = [...l.querySelectorAll(':scope > li > button[aria-expanded]')]; return { n: b.length, chevronFirst: b.every((x) => x.firstElementChild?.hasAttribute('data-fold-chevron')), details: l.querySelectorAll('details, summary').length, closed: b.every((x) => x.getAttribute('aria-expanded') === 'false') }; })()`);
  check('3 settings: licences are the one fold (chevron first), closed, no native details', lic.n > 3 && lic.chevronFirst && lic.details === 0 && lic.closed, lic);
  await click('^Expand all$');
  check('3 settings: Expand all opens every package', await until('all open', () => M.eval(`(() => { const b = [...document.querySelectorAll('ul[aria-label="Third-party packages"] > li > button[aria-expanded]')]; return b.length > 0 && b.every((x) => x.getAttribute('aria-expanded') === 'true'); })()`), 20000).catch(() => false));
  await click('^Collapse all$');
  check('3 settings: Collapse all closes them', await until('all closed', () => M.eval(`[...document.querySelectorAll('ul[aria-label="Third-party packages"] > li > button[aria-expanded]')].every((x) => x.getAttribute('aria-expanded') === 'false')`), 20000).catch(() => false));
  await M.shot(join(OUT, 'licences-folds-light.png'));

  // 4. the Shortcuts guide
  await M.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: '/', code: 'Slash', metaKey: true, bubbles: true }))`);
  const guide = await until('guide', () => M.eval(`document.querySelector('[data-testid=guide-list-keys]')?.innerText.replace(/\\s+/g, ' ') ?? null`), 8000).catch(() => null);
  check('4 guide: the list keys are listed ("In lists of folds")', /In lists of folds/.test(guide ?? '') && /Open or close the focused row/.test(guide ?? '') && /Move between rows/.test(guide ?? ''), guide);
  check('4 guide: Expand all / Collapse all say they act on the focused list', await M.eval(`/Expand all \\(the focused list/.test(document.body.innerText) && /Collapse all \\(the focused list/.test(document.body.innerText)`));

  // 6. long code blocks in an answer fold to a preview (ticket 253). IDX-955: since IDX-940 only past 200 lines, so the block is 250 lines
  await M.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }))`);
  await sleep(400);
  await click('^Back to '); // section 3 left Settings open (the label is Back to Inbox)
  await sleep(600);
  const chat = await host.call('session.create', { projectId: proj.id, kind: 'claude' });
  await host.call('session.send', { id: chat.id, input: { text: 'LONGCODE 250' } });
  await until('chat row', () => M.eval(`!!document.querySelector('[data-chat-row=${JSON.stringify(chat.id)}]')`), 10000);
  await M.eval(`document.querySelector('[data-chat-row=${JSON.stringify(chat.id)}] button').click()`);
  const codeLines = () => M.eval(`document.querySelectorAll('[data-testid=code-block] .line').length`);
  await until('long block', () => M.eval(`!!document.querySelector('[data-testid=code-block] [data-code-fold]')`), 15000).catch(() => null);
  check('6 code: a long block shows only its first lines (12) while folded', (await until('preview', async () => ((await codeLines()) === 12 ? 12 : null), 6000).catch(() => null)) === 12, await codeLines());
  const foot = () => M.eval(`(() => { const b = document.querySelector('[data-code-fold]'); return b ? { text: b.innerText.trim(), expanded: b.getAttribute('aria-expanded'), h: Math.round(b.getBoundingClientRect().height), chevronFirst: b.firstElementChild?.hasAttribute('data-fold-chevron') ?? false } : null; })()`);
  const f1 = await foot();
  check('6 code: the footer says "Show all 250 lines" (chevron first, aria-expanded false, a real row)', f1?.text === 'Show all 250 lines' && f1.expanded === 'false' && f1.chevronFirst && f1.h >= 20, f1);
  check('6 code: the header says how long the block is', await M.eval(`/ts · 250 lines/.test(document.querySelector('[data-testid=code-block] [data-code-header]').innerText)`));
  await M.eval(`document.querySelector('[data-code-fold]').click()`);
  check('6 code: Show all opens every line', (await until('all lines', async () => ((await codeLines()) === 250 ? 250 : null), 6000).catch(() => null)) === 250, await codeLines());
  check('6 code: the footer now says Show fewer lines', (await foot())?.text === 'Show fewer lines');
  await M.eval('location.reload()');
  await until('reloaded 6', () => M.eval(`!!document.querySelector('[data-placement], [data-home-page], [data-projects-page], [data-new-chat-page], [role=tablist][aria-label=Panel]')`), 30000);
  await until('chat after reload', async () => { await M.eval(`document.querySelector('[data-chat-row=${JSON.stringify(chat.id)}] button')?.click()`); return M.eval(`!!document.querySelector('[data-testid=code-block]')`); }, 20000).catch(() => null);
  check('6 code: what you opened stays open after a reload (remembered with the chat)', (await until('still open', async () => ((await codeLines()) === 250 ? 250 : null), 8000).catch(() => null)) === 250, await codeLines());
  await M.shot(join(OUT, 'code-fold.png'));
  host.close();
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 600));
  try { await M?.shot(join(OUT, 'failure.png')); log('body:', await M?.eval(`document.body.innerText.slice(0, 400).replace(/\\s+/g, ' ')`)); } catch { /* no page */ }
  if (run) log('app output tail:', run.output().slice(-1500));
} finally {
  if (run) await run.close().catch(() => {});
  await settled(run);
  const left = killLeftovers(DIR);
  check('quit: no process left behind', left.length === 0, left.map((r) => r.command.slice(0, 120)));
  writeFileSync(join(OUT, 'folds-check.json'), JSON.stringify(list, null, 2));
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? `ALL ${list.length} CHECKS PASSED` : `${failed.length} FAILED of ${list.length}`);
  process.exit(failed.length === 0 ? 0 : 1);
}

#!/usr/bin/env node
// Real-app proof of the browser, terminal, changes and files panes.
// Hidden scratch app, its own data folder, a demo git project. Nothing here uses the owner's data.
//
//   node scripts/live/panes-proof-check.mjs [outDir]
//
// Exit 0 only when every check passes. Pictures are dark, 2560x1440, plus one 1440x900 measure.
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer as createHttp } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { morePaneJs, hostRpc, launch, livePorts, log, openAllProjects, openProject, rendererFor, results, see, sleep, stallWatch, step, until } from './lib.mjs';

const OUT = process.argv[2] ?? join(tmpdir(), 'idx-panesproof-shots');
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-panesproof-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const WAIT = 20000;
const { list, check } = results();

const PAGE = `<!doctype html><title>Local shop</title><body style="margin:40px;font:16px sans-serif;background:#f4f1ea;color:#1c1917">
<h1 id="title">Local shop</h1>
<button id="go" style="padding:12px 20px">Buy now</button>
<p id="blurb">A page served on this machine.</p>
<a id="next" href="/next">Next page</a>
</body>`;
const NEXT = `<!doctype html><title>Next page</title><body style="margin:40px;font:16px sans-serif;background:#f4f1ea;color:#1c1917"><h1>Next page</h1><p>The second local page.</p></body>`;
const fixture = createHttp((req, res) => {
  res.setHeader('content-type', 'text/html');
  res.end((req.url ?? '').startsWith('/next') ? NEXT : PAGE);
});
await new Promise((r) => fixture.listen(0, '127.0.0.1', r));
const FIX = `http://127.0.0.1:${fixture.address().port}`;

const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
const OPEN_LOG = join(DIR, 'open.log');
writeFileSync(OPEN_LOG, '');
writeFileSync(join(BIN, 'open'), `#!/bin/sh\nprintf '%s\\n' "$*" >> ${JSON.stringify(OPEN_LOG)}\nexit 0\n`);
chmodSync(join(BIN, 'open'), 0o755);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

let run;
const stop = stallWatch(480000, async () => { if (run) await run.close(); });

const git = (cwd, args) => execFileSync('/usr/bin/git', ['-C', cwd, '-c', 'user.email=panes@example.invalid', '-c', 'user.name=Panes', ...args], { encoding: 'utf8' });

try {
  step('seed');
  mkdirSync(join(DIR, 'demo'), { recursive: true });
  run = await launch(DIR, PORTS, { PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin` });
  let host = await hostRpc(DIR);
  const proj = await host.call('project.create', { path: join(DIR, 'demo'), name: 'Demo shop' });
  host.close();
  await run.close();
  run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, WAIT);

  const P = proj.path;
  mkdirSync(join(P, 'src'), { recursive: true });
  mkdirSync(join(P, 'docs'), { recursive: true });
  writeFileSync(join(P, 'README.md'), '# Demo shop\n\nA small project for the panes.\n');
  writeFileSync(join(P, 'docs/guide.md'), '# Guide\n\n## Open a file\n\nThe tree is on the left.\n');
  writeFileSync(join(P, 'notes.md'), 'Ship the button.\n');
  writeFileSync(join(P, 'src/app.ts'), 'export const price = 1;\n');
  writeFileSync(join(P, 'pixel.png'), PNG);
  git(P, ['init', '-b', 'main']);
  git(P, ['add', '-A']);
  git(P, ['commit', '-m', 'start']);
  writeFileSync(join(P, 'notes.md'), 'Ship the button in amber.\n');
  const big = ['export const price = 2;', ...Array.from({ length: 180 }, (_, i) => `export const row${i} = ${i};`)].join('\n') + '\n';
  writeFileSync(join(P, 'src/app.ts'), big);
  writeFileSync(join(P, 'new.bin'), Buffer.from([0, 1, 2, 255, 254, 10, 13]));

  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const now = Date.now();
  const chat = (id, title, ago) => db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at)
    VALUES (?, ?, 'personal', 'claude', ?, 'idle', NULL, ?, ?, ?)`).run(id, proj.id, title, now - ago, now - ago, now - 1000);
  chat('chat-a', 'Shop chat', 120000);
  chat('chat-b', 'Other chat', 60000);
  db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run('u-a', 'chat-a', 'user', JSON.stringify([{ type: 'text', text: 'Look at the shop.' }]), now - 50000);
  db.close();

  step('launch');
  run = await launch(DIR, PORTS, { PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin` });
  await run.main.eval(`(() => { const { shell } = process.mainModule.require('electron'); const fs = process.mainModule.require('fs'); const log = ${JSON.stringify(OPEN_LOG)}; const note = (p) => { fs.appendFileSync(log, '-R ' + p + '\\n'); }; shell.openExternal = async () => {}; shell.showItemInFolder = note; shell.openPath = async (p) => { note(p); return ''; }; return true; })()`);
  host = await hostRpc(DIR);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0], WAIT);
  const bounds = (w, h) => run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}}); __idxWindows.focus(${JSON.stringify(first.id)})`);
  await bounds(2560, 1440);
  const M = await rendererFor(PORTS, first.id);
  await M.eval(`localStorage.setItem('idx.theme','dark'); document.documentElement.dataset.theme='dark'`);
  await M.eval(`location.reload()`);
  await sleep(800);
  const M2 = await rendererFor(PORTS, first.id);
  await until('reloaded', () => M2.eval(`!!window.__idxTest && document.documentElement.dataset.theme === 'dark'`), WAIT);
  await openAllProjects(M2);
  await openProject(M2, proj.id);
  await M2.eval(`[...document.querySelectorAll('[data-project-row] button[aria-label^=Expand]')].forEach((b) => b.click())`);
  await until('chat row', () => M2.eval(`!!document.querySelector('[data-chat-row="chat-a"] button')`), WAIT);
  await M2.eval(`document.querySelector('[data-chat-row="chat-a"] button').click()`);
  await until('chat open', () => M2.eval(`!!document.querySelector('[data-testid=panel-toggles]')`), WAIT);
  await M2.eval(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.innerText.trim() === 'Dismiss'); if (b) b.click(); return !!b; })()`);
  const click = (sel) => M2.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (e) e.click(); return !!e; })()`);
  const toggle = async (name) => {
    if (name === 'diff') { await M2.eval(morePaneJs('Changes', true)); return; } // IDX-1570: Changes is a row of More
    const on = await M2.eval(`document.querySelector('button[data-panel-toggle=${JSON.stringify(name)}]')?.getAttribute('aria-pressed') === 'true'`);
    if (!on) await click(`button[data-panel-toggle="${name}"]`);
  };
  const panes = () => M2.eval(`[...document.querySelectorAll('[data-pane]')].map((e) => e.getAttribute('data-pane'))`);
  const shot = (name) => M2.shot(join(OUT, `${name}.png`));
  const composer = () => M2.eval(`(() => { const ins = window.__idxTest.getState().composerInsert?.text ?? ''; const box = [...document.querySelectorAll('textarea')].map((t) => t.value).join('\\n'); return ins || box; })()`);

  step('tile');
  await toggle('browser');
  await toggle('terminal');
  await toggle('diff');
  await until('three panes', async () => (await panes()).length >= 3, WAIT);
  await sleep(600);
  const tiled = await panes();
  check('browser, terminal and changes tile together', ['browser', 'terminal', 'diff'].every((k) => tiled.includes(k)), tiled);
  const plan = await M2.eval(`document.querySelector('[data-pane-tiles]')?.getAttribute('data-plan') ?? ''`);
  check('three panes at this width put the browser on its own row', plan.startsWith('3') && !plan.endsWith('v'), plan);
  await shot('01-tiled-dark');

  step('browser');
  const tabs = () => run.main.eval(`__idxWindows.browserState(${JSON.stringify(proj.id)}).tabs`);
  const inBrowser = (sel) => `[data-pane=browser] ${sel}`;
  const go = async (url) => {
    await M2.eval(`(() => { const i = document.querySelector('[data-pane=browser] [aria-label=Address]'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, ${JSON.stringify(url)}); i.dispatchEvent(new Event('input', { bubbles: true })); i.form.requestSubmit(); return true; })()`);
  };
  await until('address field', () => M2.eval(`!!document.querySelector('[data-pane=browser] [aria-label=Address]')`), WAIT);
  await go(`${FIX}/shop`);
  const localLoaded = await until('local page committed', async () => {
    const t = (await tabs()).find((x) => x.url.startsWith(FIX) && x.isLoading === false);
    return t ? t.id : null;
  }, WAIT);
  await click(inBrowser('button[aria-label="New tab"]'));
  const second = await until('second tab', async () => {
    const all = await tabs();
    const active = all.find((t) => t.active);
    return all.length >= 2 && active && active.id !== localLoaded ? active.id : null;
  }, WAIT);
  await M2.eval(`window.idx.browser.activate(${JSON.stringify(second)})`);
  await go('https://example.com');
  let external = await see('example.com', async () => (await tabs()).some((t) => /example\.com/.test(t.url) && t.isLoading === false), 15000);
  if (!external.ok) {
    await M2.eval(`window.idx.browser.activate(${JSON.stringify(second)})`);
    await go('https://example.com');
    external = await see('example.com retry', async () => (await tabs()).some((t) => /example\.com/.test(t.url)), 15000);
  }
  check('an external page opens in its own tab', external.ok, await tabs());
  // History is on the local tab. A second address before the first commits replaces it, so Back stays disabled.
  await M2.eval(`window.idx.browser.activate(${JSON.stringify(localLoaded)})`);
  await until('local tab in front for history', async () => (await tabs()).find((t) => t.active)?.id === localLoaded, WAIT);
  await go(`${FIX}/next`);
  await until('next page can go back', async () => {
    const t = (await tabs()).find((x) => x.active);
    return !!t && /\/next/.test(t.url) && t.canGoBack === true;
  }, WAIT);
  const beforeBack = (await tabs()).find((t) => t.active)?.url ?? '';
  await click(inBrowser('button[aria-label=Back]'));
  await until('went back', async () => { const u = (await tabs()).find((t) => t.active)?.url ?? ''; return u && u !== beforeBack; }, WAIT);
  const afterBack = (await tabs()).find((t) => t.active)?.url ?? '';
  await until('can go forward', async () => (await tabs()).find((t) => t.active)?.canGoForward === true, WAIT);
  await click(inBrowser('button[aria-label=Forward]'));
  await until('went forward', async () => (await tabs()).find((t) => t.active)?.url !== afterBack, WAIT);
  await click(inBrowser('button[aria-label=Reload]'));
  const reloaded = await until('page open after reload', async () => {
    const list = await tabs();
    return list.some((t) => t.url.startsWith('http') && t.isLoading === false) ? list : null;
  }, WAIT);
  check('back, forward and reload keep a page open', reloaded.some((t) => t.url.startsWith('http')), reloaded.map((t) => t.url));
  await shot('02-browser');

  step('annotate');
  await M2.eval(`window.idx.browser.activate(${JSON.stringify(localLoaded)})`);
  await until('shop tab in front', async () => (await tabs()).find((t) => t.active)?.id === localLoaded, WAIT);
  await go(`${FIX}/shop`);
  await until('shop page showing', async () => {
    const t = (await tabs()).find((x) => x.active);
    return !!t && t.url.startsWith(`${FIX}/shop`) && t.isLoading === false;
  }, WAIT);
  await click(inBrowser('button[aria-label=Annotate]'));
  await until('annotate bar', () => M2.eval(`!!document.querySelector('[data-pane=browser] [data-testid=annotate-bar]')`), WAIT);
  const shopUrl = `${FIX}/shop`;
  const pageEval = (code) => run.main.eval(`(() => { const { webContents } = process.mainModule.require('electron'); const w = webContents.getAllWebContents().find((w) => (w.getURL() || '').startsWith(${JSON.stringify(shopUrl)})); return w ? w.executeJavaScript(${JSON.stringify(code)}) : null; })()`);
  await until('annotate overlay', () => pageEval(`!!document.querySelector('[data-idx-annotate]')`), WAIT);
  const mouse = async (type, x, y) => pageEval(`window.dispatchEvent(new MouseEvent(${JSON.stringify(type)}, ${JSON.stringify({ bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, buttons: type === 'mouseup' ? 0 : 1 })}))`);
  const spot = await until('buy button', () => pageEval(`(() => { const b = document.querySelector('#go'); if (!b) return null; const r = b.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`), WAIT);
  await mouse('mousemove', spot.x, spot.y);
  await sleep(200);
  await mouse('mousedown', spot.x, spot.y);
  await mouse('mouseup', spot.x, spot.y);
  const picked = await see('picked element', () => M2.eval(`!!document.querySelector('[data-testid=annotate-target]')`), 8000);
  check('picking an element names it', picked.ok, await M2.eval(`document.querySelector('[data-testid=annotate-target]')?.innerText ?? ''`));
  await M2.eval(`(() => { const root = document.querySelector('[data-pane=browser]'); const r = [...root.querySelectorAll('[role=radio]')].find((x) => x.innerText.trim() === 'Request change'); r?.click(); return !!r; })()`);
  await M2.eval(`(() => { const i = document.querySelector('[data-pane=browser] input[aria-label="Request change"]'); if (!i) return false; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'change this'); i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await M2.eval(`(() => { const b = [...document.querySelectorAll('[data-pane=browser] button')].find((x) => x.innerText.trim() === 'Send to chat'); b?.click(); return !!b; })()`);
  const noted = await see('note in the message box', async () => /change this/.test(await composer()), 8000);
  check('the note "change this" is in the message box and was not sent', noted.ok && !(await M2.eval(`!!document.querySelector('[data-outgoing]')`)), await composer());
  await shot('03-annotate');

  step('agent');
  await host.call('labs.set', { id: 'settings.cli-bridge', state: 'on' });
  await host.call('settings.set', { mcpReadTools: true, mcpControlChats: true });
  const drive = (args) => host.call('mcp.call', { tool: 'idx_browser', args: { projectId: proj.id, ...args }, caller: 'chat-a' });
  const opened = await drive({ op: 'open', url: `${FIX}/shop` });
  check('the agent opens the local page', opened.ok === true && String(opened.data?.url ?? '').startsWith(FIX), opened);
  const read = await drive({ op: 'read', tabId: opened.data?.tabId });
  check('the agent reads the page', read.ok === true && String(read.data?.text ?? '').includes('Local shop'), read.data ?? read);
  const clicked = await drive({ op: 'click', tabId: opened.data?.tabId, selector: '#go' });
  check('the agent clicks a button by selector', clicked.ok === true && String(clicked.data?.text ?? '').includes('Buy'), clicked.data ?? clicked);
  const missed = await drive({ op: 'click', tabId: opened.data?.tabId, selector: '#no-such' });
  check('a missing element is a sentence, not a crash', missed.ok === false && /No element/.test(missed.error ?? ''), missed);
  await until('browser pane stayed open', async () => (await panes()).includes('browser'), WAIT);
  await shot('04-agent');

  step('terminal');
  await toggle('terminal');
  await until('terminal pane', async () => (await panes()).includes('terminal'), WAIT);
  const openShell = async () => {
    const before = await M2.eval(`(window.__idxTest.getState().terminals[${JSON.stringify(proj.id)}] ?? []).length`);
    const empty = await M2.eval(`!![...document.querySelectorAll('button')].find((b) => b.innerText.trim() === 'New terminal')`);
    if (empty) await M2.eval(`[...document.querySelectorAll('button')].find((b) => b.innerText.trim() === 'New terminal').click()`);
    else await click('button[aria-label="New terminal tab"]');
    return until('shell tab', async () => {
      const tabsNow = await M2.eval(`window.__idxTest.getState().terminals[${JSON.stringify(proj.id)}] ?? []`);
      return tabsNow.length > before ? tabsNow.at(-1).id : null;
    }, WAIT);
  };
  const t1 = await openShell();
  const t2 = await openShell();
  check('two terminal tabs', !!(t1 && t2 && t1 !== t2), [t1, t2]);
  await click(`[data-pane=terminal] button[data-tab-id=${JSON.stringify(t1)}]`);
  const fitted = await until('terminal fitted', async () => {
    const view = await M2.eval(`window.__idxTerm.inspect(${JSON.stringify(t1)})`);
    return view && view.attached && view.cols >= 20 ? view : null;
  }, WAIT);
  await host.call('terminal.write', { terminalId: t1, data: 'awk \'BEGIN{for(i=1;i<=120;i++) print "line " i}\'\n' });
  await until('long output', async () => {
    const view = await M2.eval(`window.__idxTerm.inspect(${JSON.stringify(t1)})`);
    return view && view.lines.some((l) => /line 1\d\d/.test(l));
  }, WAIT);
  const wide = fitted.cols;
  await bounds(1800, 1000);
  await sleep(800);
  const narrow = await until('terminal refitted', async () => {
    const view = await M2.eval(`window.__idxTerm.inspect(${JSON.stringify(t1)})`);
    return view && view.cols >= 20 && view.cols !== wide ? view.cols : null;
  }, WAIT);
  check('resizing the window changes the terminal width', narrow !== wide, { wide, narrow });
  await bounds(2560, 1440);
  await sleep(400);
  const fg = async (id) => (await host.call('terminal.foreground', { terminalId: id })).command;
  await host.call('terminal.write', { terminalId: t1, data: 'sleep 40\n' });
  await until('sleep is running', async () => (await fg(t1)) === 'sleep', WAIT);
  await click('button[data-group-close=terminal]');
  await until('terminal pane hidden', async () => !(await panes()).includes('terminal'), WAIT);
  const hiddenFg = await fg(t1);
  check('a running process keeps running while the terminal pane is hidden', hiddenFg === 'sleep', hiddenFg);
  await toggle('terminal');
  await until('terminal pane back', async () => (await panes()).includes('terminal'), WAIT);
  const shownFg = await fg(t1);
  const shown = await M2.eval(`!!(window.__idxTest.getState().terminals[${JSON.stringify(proj.id)}] ?? []).find((t) => t.id === ${JSON.stringify(t1)})`);
  check('the same shell is back when the pane is shown', shownFg === 'sleep' && shown, { shownFg, shown });
  await click(`button[data-tab-close="${t1}"]`);
  const asked = await see('close question', () => M2.eval(`!!document.querySelector('[role=dialog]') && /still running/.test(document.body.innerText)`), 8000);
  check('closing a tab with a running process asks first', asked.ok, await M2.eval(`document.querySelector('[role=dialog]')?.innerText ?? ''`));
  await shot('05-terminal');
  await M2.eval(`[...document.querySelectorAll('[role=dialog] button')].find((b) => b.innerText.trim() === 'Cancel')?.click()`);

  step('changes');
  await toggle('diff');
  await host.call('session.dismissRestart', { id: 'chat-a' }).catch(() => {});
  await M2.eval(`document.querySelector('[data-action=dismiss-restart]')?.click()`);
  const scopeNow = () => M2.eval(`(() => { const v = document.querySelector('[data-testid=changes-view]'); return { scope: v?.getAttribute('data-scope') ?? '', state: v?.getAttribute('data-state') ?? '', text: (v?.innerText ?? '').slice(0, 240) }; })()`);
  await until('changes view', () => M2.eval(`!!document.querySelector('[data-testid=changes-view]')`), WAIT);
  await M2.eval(`(() => { const b = document.querySelector('[data-testid=empty-show-commit]') || [...document.querySelectorAll('[data-pane=diff] [role=radio]')].find((x) => x.innerText.trim() === 'Since last commit'); b?.click(); return !!b; })()`);
  const commitReady = await see('since last commit', async () => {
    const s = await scopeNow();
    return s.scope === 'commit' && s.state === 'ready' ? s : null;
  }, 40000);
  await M2.eval(`document.querySelector('[data-testid=file-list-toggle]')?.click()`);
  await sleep(300);
  const files = await M2.eval(`[...document.querySelectorAll('[data-path-id]')].map((h) => h.getAttribute('data-path-id'))`);
  check('each changed file is listed, including a binary file', commitReady.ok && files.includes('notes.md') && files.includes('src/app.ts') && files.includes('new.bin'), { files, view: await scopeNow() });
  const openFile = (path) => M2.eval(`(() => { const row = [...document.querySelectorAll('[data-path-id]')].find((x) => x.getAttribute('data-path-id') === ${JSON.stringify(path)}); row?.click(); return !!row; })()`);
  await openFile('src/app.ts');
  const bigHunks = await see('large diff', () => M2.eval(`document.body.innerText.includes('row0') || document.body.innerText.includes('row10')`), 8000);
  check('a large diff is shown', bigHunks.ok === true, files);
  await openFile('notes.md');
  await until('notes header', () => M2.eval(`!!document.querySelector('[data-testid=file-header][data-path-id="notes.md"] [data-testid=file-accept]')`), WAIT);
  await M2.eval(`document.querySelector('[data-testid=file-header][data-path-id="notes.md"] [data-testid=file-accept]')?.click()`);
  await until('file accepted', () => M2.eval(`document.querySelector('[data-testid=file-header][data-path-id="notes.md"]')?.getAttribute('data-accepted') === 'true'`), WAIT);
  check('accepting a file marks it', await M2.eval(`document.querySelector('[data-testid=file-header][data-path-id="notes.md"]')?.getAttribute('data-accepted') === 'true'`));
  await openFile('src/app.ts');
  await until('app hunk', () => M2.eval(`!!document.querySelector('[data-testid=hunk-revert]')`), WAIT);
  await M2.eval(`document.querySelector('[data-testid=hunk-revert]')?.click()`);
  const reverted = await see('hunk reverted', () => M2.eval(`!!document.querySelector('[data-testid=hunk-header][data-reverted]') || !!document.querySelector('[data-testid=hunk-undo-revert]')`), 8000);
  check('reverting a hunk marks it', reverted.ok, reverted.value);
  await openFile('new.bin');
  await until('binary header', () => M2.eval(`!!document.querySelector('[data-testid=file-header][data-path-id="new.bin"]')`), WAIT);
  const binaryAsk = await M2.eval(`(() => { const h = document.querySelector('[data-testid=file-header][data-path-id="new.bin"]'); const ask = h?.querySelector('[data-testid=ask-agent]'); const accept = h?.querySelector('[data-testid=file-accept]'); ask?.click(); return { ask: !!ask, accept: !!accept }; })()`);
  check('a binary file can be asked about and is not offered accept', binaryAsk.ask === true && binaryAsk.accept === false, binaryAsk);
  const askedChange = await see('ask about the change', async () => /Ask the agent about this change/.test(await composer()) && /new\.bin/.test(await composer()), 8000);
  check('Ask the agent about this change puts the file in the message box', askedChange.ok, await composer());
  await shot('06-changes');

  step('files');
  await toggle('files');
  await until('file tree', () => M2.eval(`document.querySelectorAll('[data-pane=files] [role=treeitem]').length >= 3`), WAIT);
  const tree = await M2.eval(`[...document.querySelectorAll('[data-pane=files] [role=treeitem]')].map((r) => r.getAttribute('data-path'))`);
  check('the file tree lists the project', tree.includes('README.md') && tree.includes('src'), tree);
  await M2.eval(`(() => { const i = document.querySelector('[aria-label="Filter files"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'guide'); i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  const guideButton = `[...document.querySelectorAll('[aria-label="Matching files"] button')].find((b) => (b.getAttribute('aria-label') || '').endsWith('guide.md'))`;
  const searchHit = await until('search hit', () => M2.eval(`!!(${guideButton})`), WAIT);
  check('search finds a nested file', searchHit === true);
  await click(`[aria-label="Matching files"] button`);
  const markdownShown = await until('markdown preview', () => M2.eval(`/Guide/.test(document.querySelector('[aria-label=Preview]')?.innerText ?? '')`), WAIT);
  await M2.eval(`(() => { const i = document.querySelector('[aria-label="Filter files"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ''); i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await until('tree back', () => M2.eval(`!!document.querySelector('[data-pane=files] [role=treeitem][data-path="README.md"]')`), WAIT);
  await click('[data-pane=files] [role=treeitem][data-path="README.md"]');
  const textShown = await until('text preview', () => M2.eval(`/Demo shop/.test(document.querySelector('[aria-label=Preview]')?.innerText ?? '')`), WAIT);
  await click('[data-pane=files] [role=treeitem][data-path="pixel.png"]');
  const imageShown = await until('image preview', () => M2.eval(`!!document.querySelector('[aria-label=Preview] img, [data-testid=image-stage] img, [aria-label=Preview] canvas')`), WAIT);
  check('text, markdown and an image each preview', !!(markdownShown && textShown && imageShown));
  await M2.eval(`(() => { const row = document.querySelector('[data-pane=files] [role=treeitem][data-path="README.md"]'); row?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); return !!row; })()`);
  await until('file menu', () => M2.eval(`!![...document.querySelectorAll('[role=menuitem]')].find((m) => /Reveal in Finder/.test(m.innerText))`), WAIT);
  await M2.eval(`[...document.querySelectorAll('[role=menuitem]')].find((m) => /Reveal in Finder/.test(m.innerText))?.click()`);
  await until('reveal recorded', async () => readFileSync(OPEN_LOG, 'utf8').includes('README.md'), WAIT);
  const revealed = readFileSync(OPEN_LOG, 'utf8');
  check('Reveal asks Finder to show the file and does not open a real Finder', revealed.includes('-R ') && revealed.includes('README.md'), revealed.trim());
  await shot('07-files');

  step('remember');
  const layoutA = await panes();
  await M2.eval(`document.querySelector('[data-chat-row="chat-b"] button')?.click()`);
  await until('other chat', () => M2.eval(`window.__idxTest.getState().activeSessionByProject[${JSON.stringify(proj.id)}] === 'chat-b'`), WAIT);
  await sleep(400);
  const layoutB = await panes();
  await toggle('files');
  await M2.eval(morePaneJs('Changes', false));
  for (const name of ['browser', 'terminal']) {
    const on = await M2.eval(`document.querySelector('button[data-panel-toggle=${JSON.stringify(name)}]')?.getAttribute('aria-pressed') === 'true'`);
    if (on) await click(`button[data-panel-toggle="${name}"]`);
  }
  await sleep(300);
  await M2.eval(`document.querySelector('[data-chat-row="chat-a"] button')?.click()`);
  await until('shop chat again', () => M2.eval(`window.__idxTest.getState().activeSessionByProject[${JSON.stringify(proj.id)}] === 'chat-a'`), WAIT);
  await sleep(500);
  const layoutBack = await panes();
  check('each chat keeps its own panes', layoutA.includes('browser') && layoutBack.includes('browser') && layoutBack.includes('terminal'), { layoutA, layoutB, layoutBack });
  await shot('08-remembered');

  step('1440');
  await bounds(1440, 900);
  await sleep(700);
  const mins = await M2.eval(`(() => ({
    window: { w: window.innerWidth, h: window.innerHeight },
    panes: [...document.querySelectorAll('[data-pane]')].map((e) => { const b = e.getBoundingClientRect(); return { k: e.getAttribute('data-pane'), w: Math.round(b.width), h: Math.round(b.height) }; }),
  }))()`);
  const held = mins.panes.length > 0 && mins.panes.every((p) => p.w >= 240 && p.h >= 160);
  check('pane minimums hold at 1440x900', held, mins);
  await shot('09-1440');
} catch (err) {
  check('the proof ran to the end', false, String(err?.stack ?? err).slice(0, 800));
  if (run) log('app output tail:', run.output().slice(-1500));
} finally {
  stop();
  if (run) await run.close().catch(() => {});
  fixture.close();
}
writeFileSync(join(OUT, 'panes-proof.json'), JSON.stringify(list, null, 2));
const passed = list.filter((r) => r.ok).length;
log(`${passed}/${list.length} passed — ${OUT}`);
process.exit(passed === list.length && list.length > 0 ? 0 : 1);

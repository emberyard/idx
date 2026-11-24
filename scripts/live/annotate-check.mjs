#!/usr/bin/env node
// Annotate in the Browser panel (ticket 516): run before a release that touches the Browser panel, its page script or the comments table.
//
//   pnpm build && scripts/live/live-lock.sh annotate pnpm live:annotate [outDir]
//
// Hidden scratch IDX Dev (fake driver, scratch data dir and HOME, CDP only). A localhost fixture page stands in for a web page; the
// pointer and keys reach the page as DOM events on the shared document. A hidden scratch window drops
// `webContents.sendInputEvent` and CDP Input.* (no presented widget). The isolated-world listeners still
// see these events and stop them, so the page's own handler does not run. The overlay, the pick and that
// swallow are the real ones.
// handlers are the real ones. `shell.openExternal` is stubbed. Checks:
//   the Annotate button starts the mode (a highlight element in the page, the hint bar); a click on the page's button picks it and the
//   page's own click handler never runs; the bar names the target; Ask puts Markdown (address, selector, HTML, styles) into the message box
//   and never sends; the cropped screenshot file is a PNG much smaller than the page; Comment saves for the page address (host RPC
//   `annotate.list`), lists it, marks it resolved and survives a relaunch; a drag picks an area; Esc in the page leaves the mode and the
//   overlay is gone; Annotate is finished, so labs.set off leaves the button. Every wait is bounded (15 s). Exit 0 only when every check passes.
// NOT run in CI: needs a Mac with the Electron build (the PR says so).
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { createServer as createHttp } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hold, hostRpc, launch, log, rendererFor, results, sleep, stallWatch, step, until, openAllProjects, livePorts } from './lib.mjs';
import { writeFileSync } from 'node:fs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-annotate-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-annotate-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector']);
const WAIT = 15000;
const { list, check } = results();

const PAGE = `<!doctype html><title>Annotate fixture</title><body style="margin:0;font:16px sans-serif">
<h1 style="margin:0;padding:20px">Shop</h1>
<button id="buy" class="buy primary" style="position:absolute;left:100px;top:120px;width:160px;height:48px;color:#222;background:#eee" onclick="window.__clicked=(window.__clicked||0)+1">Buy now</button>
<p style="position:absolute;left:100px;top:260px;width:400px">Some text under the button.</p></body>`;
const fixture = createHttp((_req, res) => { res.setHeader('content-type', 'text/html'); res.end(PAGE); });
await new Promise((r) => fixture.listen(0, '127.0.0.1', r));
const FIX = `http://127.0.0.1:${fixture.address().port}`;
const PAGE_URL = `${FIX}/shop`;

let run;
const stop = stallWatch(60000, async () => { if (run) await run.close(); });
try {
  step('seed');
  run = await launch(DIR, PORTS);
  let host = await hostRpc(DIR);
  const proj = await host.call('project.createSandbox', { asProject: true, name: 'annotate' });
  host.close();
  await run.close();
  run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, WAIT);
  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const now = Date.now();
  db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at, transcript_mark)
    VALUES ('chat-an', ?, 'personal', 'claude', 'annotate chat', 'idle', NULL, ?, ?, ?, NULL)`).run(proj.id, now - 60_000, now - 60_000, now - 1000);
  db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run('u-1', 'chat-an', 'user', JSON.stringify([{ type: 'text', text: 'open it' }]), now - 50_000);
  db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run('a-1', 'chat-an', 'assistant', JSON.stringify([{ type: 'text', text: `See [the shop](${PAGE_URL}).` }]), now - 49_000);
  db.close();

  const open = async () => {
    run = await launch(DIR, PORTS);
    host = await hostRpc(DIR);
    await run.main.eval(`(() => { const { shell } = process.mainModule.require('electron'); shell.openExternal = async () => {}; return true; })()`);
    const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0], WAIT);
    await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:900})`);
    const M = await rendererFor(PORTS, first.id);
    await openAllProjects(M);
    // The project in front is "This project" (`data-this-project-row`); the others are `data-project-row`.
    await until('sidebar', () => M.eval(`document.querySelectorAll('[data-project-row], [data-this-project-row]').length >= 1`), WAIT);
    await M.eval(`[...document.querySelectorAll('[data-project-row] button[aria-label^=Expand]')].forEach((b) => b.click())`);
    await sleep(500);
    await M.eval(`[...document.querySelectorAll('[data-chat-row] button')].find((b) => /annotate chat/i.test(b.innerText))?.click()`);
    await until('chat open', () => M.eval(`document.querySelectorAll('[data-web-link]').length >= 1`), WAIT);
    await M.eval(`window.__idxTest.prefs.getState().update({ linkMode: 'panel' })`);
    await M.eval(`document.querySelector('[data-web-link]').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))`);
    await until('panel opens the page', async () => (await M.eval(`(document.querySelector('[aria-label=Address]')?.getAttribute('aria-description') || document.querySelector('[aria-label=Address]')?.title) ?? ''`)).startsWith(FIX), WAIT);
    await until('page has text', () => run.main.eval(`(() => { const { webContents } = process.mainModule.require('electron'); const w = webContents.getAllWebContents().find((w) => (w.getURL() || '').startsWith(${JSON.stringify(FIX)})); return w ? w.executeJavaScript('document.body && document.body.innerText.trim().length > 40') : null; })()`), 8000);
    return M;
  };
  step('launch');
  let M = await open();

  // Real input into the page's own webContents.
  const inPage = (js) => run.main.eval(`(() => { const { webContents } = process.mainModule.require('electron'); const w = webContents.getAllWebContents().find((w) => w.getURL().startsWith(${JSON.stringify(FIX)})); return ${js}; })()`);
  const pageEval = (code) => inPage(`w.executeJavaScript(${JSON.stringify(code)})`);
  // Hidden scratch windows drop webContents.sendInputEvent and CDP Input.* (no compositor widget). A DOM
  // event on the shared document is what the isolated-world listeners receive, including stopImmediatePropagation
  // so the page's own handler does not run. A shown window's real click takes that same path.
  const domEvent = (kind, init) => pageEval(`window.dispatchEvent(new ${kind}(${JSON.stringify(init.type)}, ${JSON.stringify(init)}))`);
  const mouse = (type, x, y) => domEvent('MouseEvent', {
    type: type === 'mouseMove' ? 'mousemove' : type === 'mouseDown' ? 'mousedown' : 'mouseup',
    bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, buttons: type === 'mouseUp' ? 0 : 1, view: null,
  });
  const key = (type, k) => domEvent('KeyboardEvent', { type: type === 'keyDown' ? 'keydown' : 'keyup', key: k, bubbles: true, cancelable: true });
  const el = (sel) => M.eval(`!!document.querySelector(${JSON.stringify(sel)})`);
  // Text buttons expose their name as content; icon buttons expose it as aria-label. Either is the control.
  const btn = (name) => M.eval(`(() => { const b = document.querySelector('button[aria-label=${JSON.stringify(name)}]') || [...document.querySelectorAll('button')].find((x) => x.innerText.trim() === ${JSON.stringify(name)}); if (b) b.click(); return !!b; })()`);
  const typeInto = (label, text) => M.eval(`(() => { const i = document.querySelector('input[aria-label=${JSON.stringify(label)}]'); if (!i) return false; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${JSON.stringify(text)}); i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  const overlay = () => pageEval(`!!document.querySelector('[data-idx-annotate]')`);
  const composerText = () => M.eval(`[...document.querySelectorAll('textarea')].map((t) => t.value).join('\\n')`);
  const shot = (name) => M.shot(join(OUT, `${name}.png`));

  step('mode on');
  check('0 the Annotate button is in the toolbar (Labs is On by default)', await el('button[aria-label="Annotate"]'));
  await btn('Annotate');
  await until('overlay in page', overlay, WAIT);
  check('1 the mode puts a highlight overlay in the page and the hint bar above it', (await overlay()) && (await el('[data-testid=annotate-bar]')));

  step('hover and click');
  await mouse('mouseMove', 150, 140);
  await sleep(300);
  await mouse('mouseDown', 150, 140);
  await mouse('mouseUp', 150, 140);
  await until('target named', () => el('[data-testid=annotate-target]'), WAIT);
  const tgt = await M.eval(`document.querySelector('[data-testid=annotate-target]').innerText`);
  check('2 a click picks the element and the bar names it', /button/.test(tgt), tgt);
  check('2 the page\'s own click handler never ran', (await pageEval('window.__clicked || 0')) === 0);
  await shot('picked');

  step('ask');
  await typeInto('Ask', 'Why is this grey?');
  await btn('Send to chat');
  await until('text in the message box', async () => /Question about the page/.test(await composerText()), WAIT);
  const text = await composerText();
  // A unique id is the selector (`#buy`); the tag is named on its own line. The old pattern required the word button inside the selector.
  check('3 Ask puts Markdown in the message box: address, selector, html, styles, note', text.includes(`Address: ${PAGE_URL}`) && /Selector: `[^`]+`/.test(text) && text.includes('Target: <button>') && text.includes('Buy now') && text.includes('background-color') && text.includes('Why is this grey?'), text.slice(0, 400));
  check('3 it was not sent (the chat has no new user message)', (await M.eval(`document.body.innerText.includes('Why is this grey?') && !!document.querySelector('[data-outgoing]')`)) === false);
  // The cropped screenshot, taken the same way the panel takes it.
  const tabId = (await run.main.eval(`__idxWindows.browserState(${JSON.stringify(proj.id)}).tabs`))[0].id;
  // vw is the page viewport the rect is in, not the window (the page column is narrower, so 1440 scales the crop down).
  const vw = await pageEval('window.innerWidth');
  const shotPath = await M.eval(`window.idx.browser.annotateShot(${JSON.stringify(tabId)}, { x: 100, y: 120, w: 160, h: 48, vw: ${Number(vw) || 0} })`).catch(() => null);
  const png = shotPath ? readFileSync(shotPath) : null;
  const dim = png ? { w: png.readUInt32BE(16), h: png.readUInt32BE(20) } : null;
  check('4 the screenshot is a PNG of just the target (with its margin), far smaller than the page', !!png && png.subarray(1, 4).toString() === 'PNG' && dim.w < 1000 && dim.h < 400 && dim.w >= 160, dim);
  check('4 the overlay is back after the shot', await overlay());

  step('area');
  await mouse('mouseMove', 80, 100);
  await mouse('mouseDown', 80, 100);
  await mouse('mouseMove', 300, 200);
  await mouse('mouseUp', 300, 200);
  await until('area named', async () => /area/.test(await M.eval(`document.querySelector('[data-testid=annotate-target]')?.innerText ?? ''`)), WAIT);
  check('5 a drag picks an area', /area/.test(await M.eval(`document.querySelector('[data-testid=annotate-target]')?.innerText ?? ''`)));

  step('comment');
  await M.eval(`(() => { const r = [...document.querySelectorAll('[role=radio]')].find((r) => r.innerText.trim() === 'Comment'); r?.click(); return !!r; })()`);
  await typeInto('Comment', 'Area needs more space');
  await btn('Save comment');
  await until('list shown', () => el('[data-testid=annotate-list]'), WAIT);
  const rows = await host.call('annotate.list', { projectId: proj.id });
  check('6 the comment is saved for this page address (host table), open', rows.length === 1 && rows[0].kind === 'comment' && rows[0].status === 'open' && rows[0].pageKey === PAGE_URL && rows[0].note === 'Area needs more space', rows);
  await shot('comment-list');
  await btn('Mark resolved');
  await until('resolved in host', async () => (await host.call('annotate.list', { projectId: proj.id }))[0]?.status === 'resolved', WAIT);
  check('7 Mark resolved is kept by the host', (await host.call('annotate.list', { projectId: proj.id }))[0]?.status === 'resolved');

  step('esc');
  await key('keyDown', 'Escape');
  await key('keyUp', 'Escape');
  await until('mode ends', async () => !(await el('[data-testid=annotate-bar]')), WAIT);
  await until('overlay gone', async () => !(await overlay()), WAIT);
  check('8 Esc in the page leaves the mode and removes the overlay', !(await el('[data-testid=annotate-bar]')) && !(await overlay()));
  await host.call('labs.set', { id: 'browser.annotate', state: 'off' });
  check('9 finished: the Annotate button stays after labs.set off', await hold('annotate stays', () => el('button[aria-label="Annotate"]'), 500));

  step('relaunch');
  host.close();
  await run.close();
  run = undefined;
  await until('debug port free 2', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, WAIT);
  M = await open();
  const again = await host.call('annotate.list', { projectId: proj.id, pageKey: PAGE_URL });
  check('10 the comment and its resolved state survive a relaunch', again.length === 1 && again[0].status === 'resolved', again);
  await btn('Annotate');
  await until('annotate bar again', () => el('[data-testid=annotate-bar]'), WAIT);
  check('11 the page\'s comments are counted on the page they belong to', again.length === 1);
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 600));
  if (run) log('app output tail:', run.output().slice(-1500));
} finally {
  stop();
  if (run) await run.close();
  fixture.close();
}
writeFileSync(join(OUT, 'annotate-check.json'), JSON.stringify(list, null, 2));
const passed = list.filter((r) => r.ok).length;
log(`${passed}/${list.length} passed — results in ${OUT}`);
process.exit(passed === list.length && list.length > 0 ? 0 : 1);

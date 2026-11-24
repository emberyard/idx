#!/usr/bin/env node
// Browser panel failed / blank / refused loads and typed paths (ticket 524): run before a release that touches the Browser panel.
//
//   pnpm build && scripts/live/live-lock.sh browsererrors pnpm live:browsererrors [outDir]
//
// Hidden scratch IDX Dev (fake driver, scratch data dir and HOME, CDP only). A localhost fixture server stands in for a web page;
// `shell.openExternal`, `openPath` and `showItemInFolder` are stubbed in the main process and RECORDED, so nothing opens on the real
// screen. Drives the real panel:
//   a typed absolute path (spaces, #) loads the file, never https://users/...; a missing file, a fake bad host (.invalid), a closed
//   port, an empty page and a javascript: address each show the in-panel explanation (plain words, address kept, tag, no white native
//   page); Try again recovers once the server is up; Open in my browser only for web pages; Show the folder reveals the nearest
//   existing folder. Pictures of the error state in Light and Dark at 1440x900 go to outDir.
// Every wait is bounded (15 s); the whole run is capped by the stall watch. Exit 0 only when every check passes.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { createServer as createHttp } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hold, hostRpc, launch, log, rendererFor, results, sleep, stallWatch, step, until, openAllProjects, livePorts } from './lib.mjs';
import { DatabaseSync } from 'node:sqlite';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-browsererrors-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-browsererrors-scratch-'));
const FILES = mkdtempSync(join(tmpdir(), 'idx-browsererrors-files-'));
const PORTS = await livePorts(['cdp', 'inspector']);
const WAIT = 15000; // the hard cap on any one wait
const { list, check } = results();

const html = (body) => `<!doctype html><title>Fixture</title>${body}`;
const fixture = createHttp((req, res) => {
  res.setHeader('content-type', 'text/html');
  if (req.url?.startsWith('/slow')) { setTimeout(() => res.end(html('<h1>Slow page</h1>')), 6000); return; }
  res.end(req.url?.startsWith('/blank') ? html('') : html('<h1>Fixture page</h1><p>Hello from the fixture.</p>'));
});
await new Promise((r) => fixture.listen(0, '127.0.0.1', r));
const FIX = `http://127.0.0.1:${fixture.address().port}`;
// A port nothing listens on (bound, read, released), then brought up later for "Try again".
const closedPort = await new Promise((resolve) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
let late = null;

let run;
const stop = stallWatch(60000, async () => { if (run) await run.close(); });
try {
  step('seed');
  run = await launch(DIR, PORTS);
  let host = await hostRpc(DIR);
  const proj = await host.call('project.createSandbox', { asProject: true, name: 'browsererrors' });
  host.close();
  await run.close();
  run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, WAIT);

  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const now = Date.now();
  db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at, transcript_mark)
    VALUES ('chat-be', ?, 'personal', 'claude', 'errors chat', 'idle', NULL, ?, ?, ?, NULL)`).run(proj.id, now - 60_000, now - 60_000, now - 1000);
  db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run('u-1', 'chat-be', 'user', JSON.stringify([{ type: 'text', text: 'open it' }]), now - 50_000);
  db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run('a-1', 'chat-be', 'assistant', JSON.stringify([{ type: 'text', text: `See [the page](${FIX}/page).` }]), now - 49_000);
  db.close();

  step('launch');
  run = await launch(DIR, PORTS);
  host = await hostRpc(DIR);
  // Nothing in this run opens a browser or Finder on the real screen.
  await run.main.eval(`(() => { const { shell } = process.mainModule.require('electron'); globalThis.__ext = []; globalThis.__rev = [];
    shell.openExternal = async (u) => { globalThis.__ext.push(u); }; shell.openPath = async (p) => { globalThis.__rev.push(['openPath', p]); return ''; }; shell.showItemInFolder = (p) => { globalThis.__rev.push(['show', p]); }; return true; })()`);
  const ext = () => run.main.eval('globalThis.__ext');
  const rev = () => run.main.eval('globalThis.__rev');

  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0], WAIT);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:900})`);
  const M = await rendererFor(PORTS, first.id);
  await openAllProjects(M);
  await until('sidebar', () => M.eval(`document.querySelectorAll('[data-project-row]').length >= 1`), WAIT);
  await until('errors chat listed', async () => {
    const listed = await M.eval(`[...document.querySelectorAll('[data-chat-row] button')].some((b) => /errors chat/i.test(b.innerText))`);
    if (listed) return true;
    await M.eval(`[...document.querySelectorAll('[data-project-row] button[aria-label^=Expand]')].forEach((b) => b.click())`);
    return null;
  }, WAIT);
  await M.eval(`[...document.querySelectorAll('[data-chat-row] button')].find((b) => /errors chat/i.test(b.innerText))?.click()`);
  await until('chat open', () => M.eval(`document.querySelectorAll('[data-web-link]').length >= 1`), WAIT);
  await M.eval(`window.__idxTest.prefs.getState().update({ linkMode: 'panel' })`);
  await M.eval(`document.querySelector('[data-web-link]').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))`);
  // The field's title is always the full address (the visible value of a file:// page is its decoded path until focused, IDX-527).
  const address = () => M.eval(`(document.querySelector('[aria-label=Address]')?.getAttribute('aria-description') || document.querySelector('[aria-label=Address]')?.title) ?? null`);
  const shownAddress = () => M.eval(`document.querySelector('[aria-label=Address]')?.value ?? null`);
  await until('panel opens the page', async () => (await address())?.startsWith(FIX), WAIT);

  const tabs = () => run.main.eval(`__idxWindows.browserState(${JSON.stringify(proj.id)}).tabs`);
  const tabId = (await tabs())[0].id;
  const nav = (u) => M.eval(`window.idx.browser.navigate(${JSON.stringify(tabId)}, ${JSON.stringify(u)})`);
  const errOf = async () => (await tabs())[0].error;
  const attached = () => run.main.eval(`__idxWindows.browserAttached(${JSON.stringify(first.id)})`);
  const pageUrls = () => run.main.eval(`__idxWindows.browserPages().map((p) => p.url)`);
  const panel = () => M.eval(`(() => { const e = document.querySelector('[data-testid=browser-error]'); return e ? { kind: e.dataset.errorKind, text: e.innerText, buttons: [...e.querySelectorAll('button')].map((b) => b.innerText.trim()), url: document.querySelector('[data-testid=browser-error-url]')?.innerText ?? null } : null; })()`);
  const tag = () => M.eval(`document.querySelector('[data-address-tag]')?.innerText ?? null`);
  const button = (re) => M.eval(`(() => { const b = [...document.querySelectorAll('[data-testid=browser-error] button')].find((b) => ${re}.test(b.innerText)); if (b) b.click(); return !!b; })()`);
  const shot = async (name) => {
    for (const theme of ['light', 'dark']) {
      await M.eval(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`);
      await sleep(400);
      await M.shot(join(OUT, `${name}-${theme}.png`));
    }
  };

  step('control');
  // A hidden window never places the native view (visibilityState stays hidden). Focus it, still at opacity 0, so the host can attach.
  await until('good page settled', async () => {
    if (await M.eval(`document.visibilityState === 'hidden'`)) await run.main.eval(`__idxWindows.focus(${JSON.stringify(first.id)})`);
    const word = ((await tag()) ?? '').trim();
    return (await panel()) === null && word === 'localhost' && (await attached()).length === 1 ? true : null;
  }, WAIT);
  check('0 control: a good page shows no explanation, is tagged localhost, and its native view is attached', (await panel()) === null && ((await tag()) ?? '').trim() === 'localhost' && (await attached()).length === 1, { err: await errOf(), tag: await tag() });

  step('typed path');
  const GOOD_DIR = join(FILES, 'My Reports');
  mkdirSync(GOOD_DIR);
  const GOOD = join(GOOD_DIR, 'q#1 page.html');
  writeFileSync(GOOD, html('<h1>Local report</h1><p>Text on the page.</p>'));
  await nav(GOOD);
  const goodUrl = `file://${GOOD.split('/').map(encodeURIComponent).join('/')}`;
  await until('typed path loads', async () => (await pageUrls()).includes(goodUrl) && (await errOf()) === null && (await address()) === goodUrl ? true : null, WAIT);
  check('1 a typed absolute path (spaces, #) loads that file, never https://users/...', (await pageUrls()).includes(goodUrl) && (await errOf()) === null && (await address()) === goodUrl, { urls: await pageUrls(), addr: await address() });
  check('1 the bar tags it "Local file"', (await tag()) === 'Local file', await tag());

  step('missing file');
  const MISSING = join(GOOD_DIR, 'gone page.html');
  await nav(MISSING);
  await until('missing file explained', async () => (await panel())?.kind === 'notFound', WAIT);
  let p = await panel();
  check('2 a missing file: plain words naming the file', /isn't here/.test(p.text) && p.text.includes('“gone page.html”'), p.text.slice(0, 160));
  check('2 a missing file: Try again, Copy URL and Show the folder, no Open in my browser', JSON.stringify(p.buttons) === JSON.stringify(['Try again', 'Copy URL', 'Show the folder']), p.buttons);
  check('2 a missing file: the bar and the panel show the real file:// address, tagged Local file', (await address()).startsWith('file:///') && (await address()).endsWith('gone%20page.html') && p.url === (await address()) && (await tag()) === 'Local file', { addr: await address(), url: p.url });
  check('2 a missing file: no white native page is left over the explanation', (await attached()).length === 0, await attached());
  await shot('error-missing-file');
  const clicked = await button(/Show the folder/);
  await until('reveal recorded', async () => (await rev()).length === 1, WAIT).catch(async (e) => { throw new Error(`${e.message}; clicked=${clicked}; panel=${JSON.stringify(await panel())}; err=${JSON.stringify(await errOf())}; app output: ${run.output().slice(-800)}`); });
  check('2 Show the folder opens the nearest folder that exists', JSON.stringify((await rev())[0]) === JSON.stringify(['openPath', GOOD_DIR]), await rev());

  step('bad host');
  await nav('http://no-such-host-524.invalid/path');
  await until('dns explained', async () => !!(await panel()) && ['dns', 'offline'].includes((await panel()).kind), WAIT);
  p = await panel();
  check('3 a fake bad host: the reason in plain words (cannot find it, or cannot reach the network)', /find this site|reach the network/.test(p.text) && /ERR_(NAME_NOT_RESOLVED|INTERNET_DISCONNECTED|NAME_RESOLUTION_FAILED)/.test(p.text), p.text.slice(0, 200));
  check('3 a bad host: Try again, Open in my browser, Copy URL', JSON.stringify(p.buttons) === JSON.stringify(['Try again', 'Open in my browser', 'Copy URL']), p.buttons);
  check('3 a bad host: the bar shows the real URL, tagged not secure (http)', (await address()) === 'http://no-such-host-524.invalid/path' && (await tag()) === 'Not secure', { addr: await address(), tag: await tag() });
  await shot('error-bad-host');
  await button(/Open in my browser/);
  await until('open recorded', async () => (await ext()).length === 1, WAIT);
  check('3 Open in my browser hands the failed web address to the default browser', (await ext())[0] === 'http://no-such-host-524.invalid/path', await ext());

  step('refused then retry');
  await nav(`http://127.0.0.1:${closedPort}/app`);
  await until('refused explained', async () => (await panel())?.kind === 'refused', WAIT);
  p = await panel();
  check('4 a closed port: "refused", names the host, the tag says local', /refused the connection/.test(p.text) && p.text.includes(`127.0.0.1:${closedPort}`) && (await tag()) === 'localhost', { text: p.text.slice(0, 160), tag: await tag() });
  late = createHttp((req, res) => { res.setHeader('content-type', 'text/html'); res.end(html('<h1>Now up</h1><p>The server started.</p>')); });
  await new Promise((r, j) => { late.once('error', j); late.listen(closedPort, '127.0.0.1', r); });
  await button(/Try again/);
  await until('retry recovers', async () => (await panel()) === null && (await pageUrls()).includes(`http://127.0.0.1:${closedPort}/app`), WAIT);
  check('4 Try again loads the page once the server is up, the explanation goes and the native page is back', (await errOf()) === null && (await attached()).length === 1, { err: await errOf(), attached: await attached() });

  step('blank');
  await nav(`${FIX}/blank`);
  await until('blank explained', async () => (await panel())?.kind === 'blank', WAIT);
  p = await panel();
  check('5 an empty page after load: "loaded but shows nothing", with Try again, Open in my browser, Copy URL', /loaded but shows nothing/.test(p.text) && JSON.stringify(p.buttons) === JSON.stringify(['Try again', 'Open in my browser', 'Copy URL']), { text: p.text.slice(0, 120), buttons: p.buttons });
  check('5 an empty page: not a white native page', (await attached()).length === 0, await attached());
  await shot('error-blank');
  await nav(`${FIX}/page`);
  await until('good again', async () => (await panel()) === null, WAIT);

  step('blocked');
  await nav('javascript:alert(1)');
  await until('blocked explained', async () => (await panel())?.kind === 'blocked', WAIT);
  p = await panel();
  check('6 a javascript: address is explained as blocked, nothing to retry, Copy URL only', /blocked/.test(p.text) && JSON.stringify(p.buttons) === JSON.stringify(['Copy URL']), { text: p.text.slice(0, 120), buttons: p.buttons });
  check('6 nothing ran: no page is on screen', (await attached()).length === 0 && !(await pageUrls()).some((u) => u.startsWith('javascript:')), { attached: await attached(), urls: await pageUrls() });
  await nav('smb://server/share');
  await until('unsupported explained', async () => (await panel())?.kind === 'unsupported', WAIT);
  check('6 an unsupported scheme (smb://) is explained too', /not supported/.test((await panel()).text), (await panel()).text.slice(0, 120));
  await nav(`${FIX}/page`);
  await until('good after blocked', async () => (await panel()) === null && (await attached()).length === 1, WAIT);
  check('6 a good address after an error brings the page back', (await panel()) === null && (await attached()).length === 1);

  // ---- IDX-527: origin label, decoded file address, one-row toolbar, loading/Stop, console copy, tooltips ----
  step('states and toolbar');
  const click = (sel) => M.eval(`(() => { const b = document.querySelector(${JSON.stringify(sel)}); if (b) b.click(); return !!b; })()`);
  const menuItem = (re) => M.eval(`(() => { const b = [...document.querySelectorAll('[role^=menuitem]')].find((b) => ${re}.test(b.innerText)); if (b) b.click(); return !!b; })()`);
  const row = () => M.eval(`(() => { const f = document.querySelector('[aria-label=Address]').closest('form'); const bs = [...f.querySelectorAll('button')]; const tops = bs.map((b) => Math.round(b.getBoundingClientRect().top)); return { n: bs.length, oneRow: Math.max(...tops) - Math.min(...tops) <= 2, overflow: f.scrollWidth > f.clientWidth + 1, address: Math.round(f.querySelector('[aria-label=Address]').getBoundingClientRect().width), formWidth: Math.round(f.getBoundingClientRect().width) }; })()`);
  await nav(goodUrl);
  await until('local file labelled', async () => (await pageUrls()).includes(goodUrl) && (await panel()) === null && (await tag()) === 'Local file' && (await shownAddress()).endsWith('q#1 page.html') ? true : null, WAIT);
  check('7 a local file is labelled "Local file" and its address reads decoded (no %20), full URL kept as the title', (await tag()) === 'Local file' && !/%20/.test(await shownAddress()) && (await shownAddress()).endsWith('q#1 page.html') && (await address()) === goodUrl, { tag: await tag(), shown: await shownAddress(), full: await address() });
  await M.eval(`(() => { const i = document.querySelector('[aria-label=Address]'); i.focus(); i.dispatchEvent(new FocusEvent('focusin', { bubbles: true })); })()`); // a hidden window may not deliver a real focus event
  await until('address focused', async () => (await shownAddress()) === goodUrl ? true : null, 4000);
  check('7 focusing the address shows the full file:// URL', (await shownAddress()) === goodUrl, await shownAddress());
  await M.eval(`document.activeElement.blur()`);
  let r = await row();
  // Annotate ships On. Open and Attach live in More (ticket 760), so the row is back, forward, reload, annotate, developer, more.
  check('8 the toolbar is one row at the window size', r.oneRow && !r.overflow && r.n === 6, r);
  await M.eval(`(() => { const v = document.querySelector('[data-testid=browser-view]'); v.dataset.prevStyle = v.getAttribute('style') ?? ''; v.style.width = '420px'; v.style.flex = 'none'; })()`);
  r = await until('toolbar at 420', async () => {
    const rowNow = await row();
    return rowNow.oneRow && !rowNow.overflow && rowNow.formWidth <= 421 && rowNow.address >= 60 ? rowNow : null;
  }, 8000).catch(() => row());
  check('8 the toolbar is one row from a 420 px panel, nothing pushed past the edge, the address keeps room', r.oneRow && !r.overflow && r.formWidth <= 421 && r.address >= 60, r);
  await shot('toolbar-420-local-file');
  await M.eval(`(() => { const v = document.querySelector('[data-testid=browser-view]'); v.setAttribute('style', v.dataset.prevStyle); })()`);
  const resizeTo = async (w, h) => {
    const before = await M.eval('innerWidth');
    await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}})`);
    if (Math.abs(before - w) <= 80) return;
    await until(`content width ${w}`, async () => (Math.abs(await M.eval('innerWidth') - w) <= 80 ? true : null), 8000);
  };
  for (const [w, h] of [[1440, 900], [2560, 1440]]) {
    await resizeTo(w, h);
    r = await until(`toolbar at ${w}`, async () => {
      const rowNow = await row();
      return rowNow.oneRow && !rowNow.overflow ? rowNow : null;
    }, 8000).catch(() => row());
    check(`8 the toolbar is one row at ${w}x${h}`, r.oneRow && !r.overflow, r);
    await shot(`toolbar-local-file-${w}x${h}`);
  }
  await resizeTo(1440, 900);

  await nav(`${FIX}/slow`);
  await until('loading line', async () => M.eval(`!!document.querySelector('[role=progressbar]')`), WAIT);
  check('9 while a page loads there is a thin progress line and Reload has become Stop', await M.eval(`!!document.querySelector('[role=progressbar]') && !!document.querySelector('button[aria-label="Stop loading"]') && !document.querySelector('button[aria-label=Reload]')`));
  await shot('loading');
  await click('button[aria-label="Stop loading"]');
  await until('loading stopped', async () => M.eval(`!document.querySelector('[role=progressbar]')`), WAIT);
  check('9 Stop ends the load: the line goes and Reload is back', await M.eval(`!!document.querySelector('button[aria-label=Reload]')`));

  await nav(`${FIX}/page`);
  await until('page for console', async () => (await panel()) === null && (await pageUrls()).includes(`${FIX}/page`), WAIT);
  await hold('page stayed loaded', async () => (await panel()) === null && (await pageUrls()).includes(`${FIX}/page`), 1800);
  await click('button[aria-label^="Developer tools"]');
  // ticket 639: a row that cannot work now is left out, so Close DevTools is absent while DevTools is closed
  await until('developer menu', () => M.eval(`(() => { const t = [...document.querySelectorAll('[role^=menuitem]')].map((b) => b.innerText); return ['Console', 'Device toolbar', 'DevTools docked', 'DevTools in a separate'].every((w) => t.some((x) => x.includes(w))) && t.some((x) => /Slow 3G/.test(x)) && !t.some((x) => x.includes('Close DevTools')); })()`), 4000);
  check('10 the Developer menu holds Console, Device toolbar, DevTools and Network', await M.eval(`(() => { const t = [...document.querySelectorAll('[role^=menuitem]')].map((b) => b.innerText); return ['Console', 'Device toolbar', 'DevTools docked', 'DevTools in a separate'].every((w) => t.some((x) => x.includes(w))) && t.some((x) => /Slow 3G/.test(x)) && !t.some((x) => x.includes('Close DevTools')); })()`));
  await shot('developer-menu');
  await menuItem(/Console/);
  await until('console open', async () => M.eval(`!!document.querySelector('section[aria-label=Console]')`), WAIT);
  const consoleText = () => M.eval(`document.querySelector('section[aria-label=Console]')?.innerText ?? ''`);
  check('10 an empty console says since when the page loaded', /No messages since the page loaded at \d{1,2}:\d{2}/.test(await consoleText()), await consoleText());
  await shot('console-empty');
  await nav(`http://127.0.0.1:${closedPort + 1}/nothing`);
  await until('refused for console', async () => !!(await panel()) && await M.eval(`document.querySelector('[data-testid=console-load-error]')?.parentElement?.firstElementChild === document.querySelector('[data-testid=console-load-error]')`), WAIT);
  check('10 a failed load is listed first in the console', await M.eval(`document.querySelector('[data-testid=console-load-error]')?.parentElement?.firstElementChild === document.querySelector('[data-testid=console-load-error]')`), await consoleText());
  await click('button[aria-label="Close console"]');
  const unnamed = await M.eval(`[...document.querySelectorAll('[data-testid=browser-view] button')].filter((b) => !b.getAttribute('aria-label') && !b.innerText.trim()).length`);
  check('11 every icon button in the Browser panel has a name', unnamed === 0, unnamed);

  step('omnibox and start page');
  const activeUrl = async () => (await tabs()).find((t) => t.active)?.url ?? null;
  // Another user's engine and start page (Settings ▸ General ▸ Browser), pointed at the loopback fixture: nothing here reaches the real Google.
  await M.eval(`window.idx.browser.setPrefs(${JSON.stringify(`${FIX}/search?q={query}`)}, ${JSON.stringify(`${FIX}/page`)})`);
  await sleep(300);
  await nav(`${FIX}/page`);
  await until('page before typing', async () => (await panel()) === null && (await activeUrl()) === `${FIX}/page`, WAIT);
  const typeAddress = (text) => M.eval(`(() => { const i = document.querySelector('[aria-label=Address]'); i.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${JSON.stringify(text)}); i.dispatchEvent(new Event('input', { bubbles: true })); i.form.requestSubmit(); })()`);
  await typeAddress('how to center a div');
  await until('search navigates', async () => (await activeUrl())?.includes('/search?q='), WAIT);
  check('13 text that is not an address is searched with the configured engine (Chrome omnibox)', (await activeUrl()) === `${FIX}/search?q=how%20to%20center%20a%20div`, await activeUrl());
  await typeAddress(`localhost:${fixture.address().port}/page`);
  await until('url navigates', async () => (await activeUrl()) === `http://localhost:${fixture.address().port}/page`, WAIT);
  check('13 an address-like entry navigates instead of searching', (await activeUrl()) === `http://localhost:${fixture.address().port}/page`);
  await typeAddress('javascript:alert(1)');
  await until('js refused', async () => (await panel())?.kind === 'blocked', WAIT);
  check('13 javascript: is refused and never turned into a search', (await panel())?.kind === 'blocked' && !(await activeUrl())?.includes('/search?q='), await activeUrl());
  await nav(`${FIX}/page`);
  await until('good again 2', async () => (await panel()) === null, WAIT);
  await click('button[aria-label="New tab"]');
  await until('new tab opens the start page setting', async () => (await activeUrl()) === `${FIX}/page` && (await tabs()).length >= 2, WAIT);
  check('14 a new tab opens the start page setting', (await activeUrl()) === `${FIX}/page` && (await tabs()).length >= 2);
  await M.eval(`window.idx.browser.setPrefs(null, '')`);
  await sleep(300);
  await click('button[aria-label="New tab"]');
  await until('built-in start page', async () => M.eval(`!!document.querySelector('[data-testid=browser-start]')`), WAIT);
  check('14 with the start page emptied, a new tab shows the built-in start page, never empty', await M.eval(`document.querySelector('[data-testid=browser-start]').innerText.trim().length > 20`), await M.eval(`document.querySelector('[data-testid=browser-start]').innerText`));
  await shot('start-page');
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 600));
  if (run) log('app output tail:', run.output().slice(-1500));
} finally {
  stop();
  if (run) await run.close();
  fixture.close();
  late?.close();
}
writeFileSync(join(OUT, 'browser-errors-check.json'), JSON.stringify(list, null, 2));
const passed = list.filter((r) => r.ok).length;
log(`${passed}/${list.length} passed — results in ${OUT}`);
process.exit(passed === list.length && list.length > 0 ? 0 : 1);

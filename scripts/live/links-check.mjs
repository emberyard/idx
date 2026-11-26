#!/usr/bin/env node
// Open-links-either-way live check (ticket 294): run before a release that touches links, the Browser panel or terminals' link handling.
//
//   node scripts/live/links-check.mjs [outDir]      (pnpm live:links)
//
// Hidden scratch IDX Dev (fake driver, scratch data dir and HOME, CDP only; never the user's data, Keychain or screen). A localhost
// fixture server stands in for "a web page"; Electron's `shell.openExternal` is replaced in the main process by a stub that RECORDS
// the calls, so no real browser ever opens and no sign-in page is ever loaded. Drives the real UI:
//   a chat with an ordinary link, a sign-in link and a local login link:
//     click -> the Browser panel (the fixture is really fetched); ⌘-click -> the stub; the hover "open the other way" button -> the stub;
//     a sign-in link -> the stub by itself, with the one-line toast (no query string in it) and nothing in the Browser panel;
//     right-click menu: both choices, "Always open <site> in my browser" remembered and obeyed, listed and removable in Settings;
//     Settings > General > Open links in: Default browser flips the click; Ask each time shows the chooser and Remember works;
//     ⌘K "Open link in the other browser"; the Browser panel's "Open in my browser" button;
//     file:/ and custom schemes never leave through openExternal; no query string / token in any log file.
//   IDX-631: Recent keeps no query string or token (main and browser-state.json); 10 tabs keep >= 96 px each with the rest in
//     "N more", only the tab in front shows its ×; a shortcut tip with a Browser page open covers no composer control, stays left of
//     the page and has no clipped button.
// Exit 0 only when every check passes.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hold, hostRpc, launch, log, rendererFor, results, sleep, until, openAllProjects, openProject, livePorts } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-links-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-links-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector']);
const { list, check } = results();

let hits = [];
const fixture = createServer((req, res) => {
  hits.push(req.url);
  res.setHeader('content-type', 'text/html');
  res.end('<!doctype html><title>Links fixture</title><h1>Fixture page</h1>');
});
await new Promise((r) => fixture.listen(0, '127.0.0.1', r));
const FIX = `http://127.0.0.1:${fixture.address().port}`;
const PLAIN = `${FIX}/page?token=SECRETTOKEN`;
const SIGN_IN = 'https://accounts.google.com/o/oauth2/v2/auth?client_id=abc&response_type=code&state=SECRETSTATE';
const LOCAL_LOGIN = `${FIX}/login`;

let run;
try {
  run = await launch(DIR, PORTS);
  let host = await hostRpc(DIR);
  const proj = await host.call('project.createSandbox', { asProject: true, name: 'links' });
  host.close();
  await run.close();
  run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);

  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const now = Date.now();
  db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at, transcript_mark)
    VALUES ('chat-links', ?, 'personal', 'claude', 'links chat', 'idle', NULL, ?, ?, ?, NULL)`).run(proj.id, now - 60_000, now - 60_000, now - 1000);
  const text = `Read [the page](${PLAIN}) first.\n\nTo sign in use [Google sign-in](${SIGN_IN}).\n\nThe dev app: [local login](${LOCAL_LOGIN}).`;
  db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run('u-1', 'chat-links', 'user', JSON.stringify([{ type: 'text', text: 'links please' }]), now - 50_000);
  db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run('a-1', 'chat-links', 'assistant', JSON.stringify([{ type: 'text', text }]), now - 49_000);
  db.close();

  run = await launch(DIR, PORTS);
  host = await hostRpc(DIR);
  // The recorder: nothing in this run opens a real browser.
  const stubbed = await run.main.eval(`(() => { const { shell } = process.mainModule.require('electron'); globalThis.__ext = []; shell.openExternal = async (u) => { globalThis.__ext.push(u); }; return shell.openExternal.toString().includes('__ext'); })()`);
  check('the openExternal recorder is installed in the main process', stubbed === true);
  const ext = () => run.main.eval('globalThis.__ext');

  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:960})`);
  const M = await rendererFor(PORTS, first.id);
  await openAllProjects(M);
  await openProject(M, proj.id); // IDX-1331: the project is opened first (its chats are listed only then); the row is found by its id
  await until('sidebar', () => M.eval(`document.querySelectorAll('[data-project-row]').length >= 1`));
  await M.eval(`[...document.querySelectorAll('[data-project-row] button[aria-label^=Expand]')].forEach((b) => b.click())`);
  await until('chat row', () => M.eval(`!!document.querySelector('[data-chat-row="chat-links"] button')`));
  await M.eval(`document.querySelector('[data-chat-row="chat-links"] button').click()`);
  await until('chat open', () => M.eval(`document.querySelectorAll('[data-web-link]').length >= 3`));
  const link = (re) => `[...document.querySelectorAll('[data-web-link]')].find((a) => ${re}.test(a.innerText))`;
  const PAGE = link('/the page/'); const GOOGLE = link('/Google sign-in/'); const LOCAL = link('/local login/');
  const click = (sel, meta = false) => M.eval(`${sel}.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, metaKey: ${meta} }))`);
  const body = () => M.eval('document.body.innerText');
  const address = () => M.eval(`document.querySelector('[aria-label=Address]')?.value ?? null`);

  // 1. a click follows the setting. IDX-1331: the default is now the built-in browser, so this run picks Default browser first (the choice this step is about).
  await M.eval(`window.__idxTest.prefs.getState().update({ linkMode: 'browser' })`);
  await click(PAGE);
  await until('default browser got the page', async () => (await ext()).some((u) => u.startsWith(`${FIX}/page`)), 8000).catch(() => null);
  check('1 Default browser chosen: a click opens the default browser with that page', (await ext()).some((u) => u.startsWith(`${FIX}/page`)), await ext());
  check('1 Default browser chosen: the built-in panel did not load it', !(await address())?.startsWith(FIX), await address());
  // The rest of this suite is about the panel. Switch the setting, then the same click must open it and really fetch the page.
  await M.eval(`window.__idxTest.prefs.getState().update({ linkMode: 'panel' })`);
  await click(PAGE);
  await until('panel opens the page', async () => (await address())?.startsWith(FIX) || (await address())?.startsWith(FIX.replace('http://', '')), 10000).catch(() => null);
  const panelAddr = await address();
  const panelTitle = await M.eval(`(document.querySelector('[aria-label=Address]')?.getAttribute('aria-description') || document.querySelector('[aria-label=Address]')?.title) ?? ''`);
  check('1 the built-in setting opens the Browser panel with that page', panelAddr?.includes('/page') || panelTitle.startsWith(FIX), { panelAddr, panelTitle });
  check('1 the fixture page was really fetched by the panel', await until('fixture hit', () => hits.some((h) => h.startsWith('/page')), 8000).catch(() => false));
  await M.shot(join(OUT, 'links-panel.png'));

  // 1b. reorder the Browser panel's tabs (ticket 341): only on request, kept by main per project
  const tabsMain = () => run.main.eval(`__idxWindows.browserState(${JSON.stringify(proj.id)}).tabs.map((t) => t.id)`);
  const tabsDom = () => M.eval(`[...document.querySelectorAll('[data-browser-tab]')].map((e) => e.dataset.browserTab)`);
  // IDX-659 added a side-tabs button to the tab row (24 px): at the default 503 px panel three tabs no longer fit and the strip shows "N more" by design. Widen the window for this block so the three tabs sit in the strip.
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1800,height:960})`);
  await sleep(600);
  await M.eval(`window.idx.browser.open(${JSON.stringify(proj.id)}, ${JSON.stringify(`${FIX}/page?b=2`)})`);
  await M.eval(`window.idx.browser.open(${JSON.stringify(proj.id)}, ${JSON.stringify(`${FIX}/page?c=3`)})`);
  await until('three tabs', async () => (await tabsMain()).length === 3 && (await tabsDom()).length === 3, 10000);
  const [ta, tb, tc] = await tabsMain();
  check('1b tabs: they start in the order they were opened', JSON.stringify(await tabsDom()) === JSON.stringify([ta, tb, tc]), await tabsDom());
  await M.eval(`window.idx.browser.move(${JSON.stringify(tc)}, { before: ${JSON.stringify(ta)} })`);
  await until('moved', async () => JSON.stringify(await tabsDom()) === JSON.stringify([tc, ta, tb]), 6000).catch(() => null);
  check('1b tabs: moving one next to another changes main and the strip, and only that tab moves', JSON.stringify(await tabsMain()) === JSON.stringify([tc, ta, tb]) && JSON.stringify(await tabsDom()) === JSON.stringify([tc, ta, tb]), { main: await tabsMain(), dom: await tabsDom() });
  // the key: with the Browser tab in front in the panel, the Move Tab Left key moves the tab you are on (the active one, tc was opened last, tb is active? read it)
  const activeId = await M.eval(`document.querySelector('[role=tab][aria-selected=true][data-tab-id]')?.dataset.tabId ?? null`);
  await M.eval(`document.querySelector('[role=tab][aria-selected=true][data-tab-id]')?.focus()`);
  const before1b = await tabsMain();
  await M.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', code: 'ArrowLeft', metaKey: true, altKey: true, shiftKey: true, bubbles: true }))`);
  await sleep(600);
  const after1b = await tabsMain();
  const expect1b = (() => { const i = before1b.indexOf(activeId); if (i <= 0) return before1b; const o = [...before1b]; [o[i - 1], o[i]] = [o[i], o[i - 1]]; return o; })();
  check('1b tabs: the Move Tab Left key moves the tab you are on one place left', activeId !== null && JSON.stringify(after1b) === JSON.stringify(expect1b) && JSON.stringify(await tabsDom()) === JSON.stringify(expect1b), { activeId, before: before1b, after: after1b, dom: await tabsDom() });
  await M.eval(`window.idx.browser.move(${JSON.stringify(after1b[0])}, { by: -1 })`);
  check('1b tabs: the first tab cannot move left (nothing changes)', await hold('first tab stays', async () => JSON.stringify(await tabsMain()) === JSON.stringify(after1b), 400), await tabsMain());
  for (const id of after1b.filter((x) => x !== ta)) await M.eval(`window.idx.browser.close(${JSON.stringify(id)})`);
  await until('one tab again', async () => (await tabsMain()).length === 1, 6000);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:960})`);
  await sleep(600);

  // 1c. IDX-631: Recent keeps no query string or token (in main and on disk); many tabs keep a readable width and only the
  // tab in front shows its ×; a shortcut tip with the Browser page open never covers the composer or runs under the page.
  const recentMain = await run.main.eval(`__idxWindows.browserState(${JSON.stringify(proj.id)}).recent`);
  check('1c Recent (main): the visited page is kept without its query string, no token', recentMain.length > 0 && recentMain.every((u) => !u.includes('?') && !u.includes('SECRETTOKEN')), recentMain);
  const findFile = (dir, name, depth = 0) => { if (depth > 5) return null; for (const e of readdirSync(dir, { withFileTypes: true })) { const p = join(dir, e.name); if (e.isFile() && e.name === name) return p; if (e.isDirectory()) { const f = findFile(p, name, depth + 1); if (f) return f; } } return null; };
  const stateFile = await until('browser state saved', () => findFile(DIR, 'browser-state.json'), 8000).catch(() => null);
  const onDisk = stateFile ? JSON.parse(readFileSync(stateFile, 'utf8'))[proj.id]?.recent ?? null : null;
  check('1c Recent (disk): browser-state.json holds no query string or token in Recent', Array.isArray(onDisk) && onDisk.length > 0 && onDisk.every((u) => !u.includes('?') && !u.includes('SECRETTOKEN')), { stateFile, onDisk });
  for (let i = 0; i < 9; i++) await M.eval(`window.idx.browser.open(${JSON.stringify(proj.id)}, ${JSON.stringify(`${FIX}/page?n=${i}`)})`);
  await until('ten tabs', async () => (await tabsMain()).length === 10, 10000).catch(() => null);
  await sleep(800);
  const strip = await M.eval(`(() => {
    const tabs = [...document.querySelectorAll('[data-browser-tab]')].map((e) => { const r = e.getBoundingClientRect(); const x = e.querySelector('[data-tab-close]'); const xr = x?.getBoundingClientRect(); return { w: r.width, left: r.left, right: r.right, xRight: xr?.right ?? null, xVisible: x ? getComputedStyle(x).visibility === 'visible' : null, active: !!e.querySelector('[aria-selected=true]') }; });
    const more = (document.querySelector('[data-testid=all-tabs]')?.innerText || document.querySelector('[data-all-tabs]')?.innerText || [...document.querySelectorAll('button')].find((b) => /^All tabs/.test((b.innerText || '').trim()))?.innerText || '').trim() || null;
    return { tabs, more };
  })()`);
  check('1c tabs: with 10 tabs each tab in the strip keeps at least 96 px (the rest are in "All tabs N")', strip.tabs.length >= 1 && strip.tabs.length < 10 && strip.tabs.every((t) => t.w >= 95.5) && !!strip.more, strip);
  check('1c tabs: only the tab in front shows its ×', strip.tabs.filter((t) => t.xVisible).length === 1 && strip.tabs.find((t) => t.xVisible)?.active === true, strip.tabs.map((t) => [t.active, t.xVisible]));
  check('1c tabs: a gap of at least 4 px between a tab\'s × and the next tab', strip.tabs.every((t, i) => i === 0 || t.left - (strip.tabs[i - 1].xRight ?? strip.tabs[i - 1].right) >= 4), strip.tabs.map((t) => [t.left, t.xRight]));
  await M.shot(join(OUT, 'links-many-tabs.png'));
  for (const id of (await tabsMain()).filter((x) => x !== ta)) await M.eval(`window.idx.browser.close(${JSON.stringify(id)})`);
  await until('one tab again (1c)', async () => (await tabsMain()).length === 1, 6000);
  await M.eval(`window.__idxTest.prefs.getState().update({ showShortcutHints: true })`);
  await until('page in the panel', () => M.eval(`!!document.querySelector('[data-testid=native-view-host]')`), 8000).catch(() => null);
  // IDX-1207: a shortcut tip is passive: it is drawn in the sidebar's footer slot (data-hint-slot), and not at all while the sidebar is hidden.
  const TIP_SEL = '[data-hint-slot] [role=status], [data-hint-slot] [data-toast]';
  const toggle = `(() => { const b = [...document.querySelectorAll('button[aria-label="Toggle sidebar"], button[aria-label="Open sidebar"]')].find((e) => { const r = e.getBoundingClientRect(); return r.width > 4 && r.height > 4; }); b?.click(); })()`;
  for (let i = 0; i < 8; i++) {
    await M.eval(toggle);
    if (await until('tip drawn', () => M.eval(`!!document.querySelector(${JSON.stringify(TIP_SEL)})`), 500).then(() => true, () => false)) break;
  }
  // The clicks have all counted; if the sidebar is hidden now the tip is waiting, so bring the sidebar back once to read it.
  if (!(await M.eval(`!!document.querySelector(${JSON.stringify(TIP_SEL)})`))) {
    await M.eval(toggle);
    await until('tip in the sidebar', () => M.eval(`!!document.querySelector(${JSON.stringify(TIP_SEL)})`), 3000).catch(() => null);
  }
  const tip = await M.eval(`(() => {
    const t = document.querySelector(${JSON.stringify(TIP_SEL)}); if (!t) return { shown: false };
    const b = t.getBoundingClientRect(); const hit = [];
    for (const e of document.querySelectorAll('[data-testid=composer-slot] :is(button, textarea, input, [role=tab], [contenteditable=true])')) {
      const r = e.getBoundingClientRect(); const s = getComputedStyle(e);
      if (r.width < 4 || r.height < 4 || s.visibility === 'hidden' || s.display === 'none') continue;
      const ow = Math.min(b.right, r.right) - Math.max(b.left, r.left); const oh = Math.min(b.bottom, r.bottom) - Math.max(b.top, r.top);
      if (ow > 1 && oh > 1) hit.push((e.getAttribute('aria-label') || e.innerText || e.tagName).trim().slice(0, 24));
    }
    const nv = document.querySelector('[data-testid=native-view-host]')?.getBoundingClientRect() ?? null;
    const clipped = [...t.querySelectorAll('button')].filter((x) => { const r = x.getBoundingClientRect(); return r.right > b.right + 0.5 || r.left < b.left - 0.5 || x.scrollWidth > x.clientWidth + 1; }).map((x) => x.innerText.trim());
    return { shown: true, text: t.textContent.slice(0, 80), covers: hit, tipRight: b.right, nativeLeft: nv && nv.width > 0 ? nv.left : null, clipped };
  })()`);
  await M.shot(join(OUT, 'links-tip-with-page.png'));
  check('1c tip: a shortcut tip shows while a Browser page is open', tip.shown === true, tip);
  check('1c tip: it covers no composer control (Send, Attach, pickers, the text field)', tip.shown && tip.covers.length === 0, tip);
  check('1c tip: it stays left of the native page (never under it)', tip.shown && tip.nativeLeft !== null && tip.tipRight <= tip.nativeLeft, tip);
  check('1c tip: every action button fits inside the card (Dismiss and Hint options not clipped)', tip.shown && tip.clipped.length === 0, tip);
  await M.eval(`[...document.querySelectorAll('[data-toast-region="bottom"] button[aria-label=Dismiss]')].forEach((b) => b.click())`);
  if (await M.eval(`!document.querySelector('[data-project-row]')`)) await M.eval(`document.querySelector('button[aria-label="Toggle sidebar"]')?.click()`);
  await sleep(300);

  // 2. the Browser panel's own button
  const nBeforePanelButton = (await ext()).length;
  await M.eval(`document.querySelector('button[aria-label="More browser actions"]')?.click()`);
  await sleep(200);
  await M.eval(`[...document.querySelectorAll('[role=menuitem]')].find((b) => (b.innerText || '').trim().startsWith('Open in my browser'))?.click()`);
  await until('panel button', async () => (await ext()).length === nBeforePanelButton + 1, 5000).catch(() => null);
  check('2 More in the Browser panel offers Open in my browser, and it hands the page to the default browser', (await ext()).at(-1)?.startsWith(`${FIX}/page`) && (await ext()).length === nBeforePanelButton + 1, await ext());

  // 3. ⌘-click = the other way; hover button = the other way
  const n3 = (await ext()).length;
  await click(PAGE, true);
  await until('cmd-click opened', async () => (await ext()).length === n3 + 1, 5000);
  check('3 ⌘-click opens the other way (the default browser)', (await ext()).length === n3 + 1 && (await ext()).at(-1) === PLAIN, await ext());
  // IDX-1433: the "open the other way" button lives in a hover bar (`[data-link-bar]`, a portal shown after the pointer rests on the link), not inside the link's own group.
  const pc = await M.eval(`(() => { const r = ${PAGE}.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  await M.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pc.x - 20, y: pc.y - 30 });
  await M.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pc.x, y: pc.y });
  await until('hover bar', () => M.eval(`!!document.querySelector('[data-link-bar] button[data-other-way]')`), 8000);
  await M.eval(`document.querySelector('[data-link-bar] button[data-other-way]').click()`);
  await until('hover button opened', async () => (await ext()).length === n3 + 2, 5000);
  check('3 the hover "open the other way" button does the same', (await ext()).length === n3 + 2 && (await ext()).at(-1) === PLAIN, await ext());
  await M.eval(`(() => { const a = ${PAGE}; a.focus(); a.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true, cancelable: true })); })()`);
  await until('cmd-enter opened', async () => (await ext()).length === n3 + 3, 5000);
  check('3 ⌘↵ on a focused link opens it the other way', (await ext()).length === n3 + 3 && (await ext()).at(-1) === PLAIN, await ext());

  // 4. a sign-in link goes to the browser by itself, with the one-line toast and without its query string
  const before = (await ext()).length;
  await click(GOOGLE);
  await until('sign-in went out', async () => (await ext()).length === before + 1, 5000).catch(() => null);
  const t = await body();
  check('4 a sign-in link opens in the default browser although the setting is Built-in', (await ext()).at(-1) === SIGN_IN, (await ext()).at(-1)?.slice(0, 60));
  check('4 the toast says why, offers the way back, and shows no query string', t.includes('Opened in your browser because this is a sign-in page') && t.includes('Open in built-in browser instead') && !t.includes('SECRETSTATE') && !t.includes('client_id'), t.slice(0, 200));
  check('4 the built-in browser did not load the sign-in page', !(await address())?.includes('google'), await address());
  await M.shot(join(OUT, 'links-signin-toast.png'));

  // 5. a sign-in page of the app being built (localhost) stays in the panel
  const n5 = (await ext()).length;
  await click(LOCAL);
  await until('local login in panel', async () => (await address())?.endsWith('/login'), 8000).catch(() => null);
  check('5 a local login page is not moved out', (await address())?.endsWith('/login') && (await ext()).length === n5, { addr: await address(), ext: (await ext()).length });
  check('5 and the Browser panel does not warn about a local login page', !(await body()).includes('may not work in an embedded browser'));

  // 6. right-click: both choices; "Always open <site> in my browser" is remembered and obeyed
  await M.eval(`${PAGE}.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))`);
  await until('menu', () => M.eval(`!!document.querySelector('[role=menu]')`), 4000);
  const menu = await M.eval(`document.querySelector('[role=menu]').innerText`);
  check('6 the right-click menu offers both ways, Always for the site, and Copy link', ['Open in IDX', 'Open outside', 'Always open 127.0.0.1 in my browser', 'Always open 127.0.0.1 in the built-in browser', 'Copy link'].every((s) => menu.includes(s)), menu);
  await M.eval(`[...document.querySelectorAll('[role^=menuitem]')].find((e) => e.innerText.trim() === 'Always open 127.0.0.1 in my browser').click()`);
  const n6 = (await ext()).length;
  await click(PAGE);
  await until('always-open sent it out', async () => (await ext()).length === n6 + 1, 5000);
  check('6 after "Always open 127.0.0.1 in my browser" a plain click goes to the browser', (await ext()).length === n6 + 1 && (await ext()).at(-1) === PLAIN, await ext());

  // 7. Settings: Open links in, and the remembered site listed and removable
  await M.eval(`window.__idxTest.actions.openSettings('general')`);
  await until('settings', () => M.eval(`!!document.querySelector('[data-setting-key=linkMode]')`), 8000);
  await sleep(800); // IDX-1433: let Settings finish opening (a menu pressed during its focus move closes at once)
  // IDX-1433: a real pointer press (CDP), not a synthetic .click(): the menu opens on pointerdown and the Settings dialog moves focus while it opens.
  const openLinkMenu = async () => { const c = await M.eval(`(() => { const b = document.querySelector('[data-setting-key=linkMode] button[aria-label^="Open links in"]'); b?.scrollIntoView({ block: 'center' }); const r = b?.getBoundingClientRect(); return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; })()`); if (!c) return false; await M.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: c.x, y: c.y, button: 'left', clickCount: 1 }); await M.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: c.x, y: c.y, button: 'left', clickCount: 1 }); return true; };
  await until('link choices', async () => { const open = () => M.eval(`!!document.querySelector('[role=menu] [role^=menuitem]')`); if (!(await open())) await openLinkMenu(); await sleep(700); return open(); }, 12000);
  const st = await M.eval(`(document.querySelector('[data-setting-key=linkMode]')?.innerText ?? '') + '\\n' + (document.querySelector('[role=menu]')?.innerText ?? '')`);
  check('7 Settings > General shows "Open links in" with its three choices', ['Built-in browser', 'Default browser', 'Ask each time'].every((s) => st.includes(s)), st);
  await M.eval(`document.querySelector('[role=menu]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  const sites = await until('remembered site', () => M.eval(`(() => { document.querySelector('[data-setting-key=linkSites], [data-testid=link-sites]')?.scrollIntoView({ block: 'center' }); const t = document.querySelector('[data-testid=link-sites]')?.innerText ?? ''; return t.includes('127.0.0.1: your browser') ? t : null; })()`), 4000).catch(() => null);
  const siteBtn = sites !== null && await M.eval(`!!document.querySelector('button[aria-label="Remove 127.0.0.1"]')`);
  check('7 the remembered site is listed with a Remove button', sites !== null && siteBtn, { sites, prefs: await M.eval(`JSON.stringify(window.__idxTest.prefs.getState().linkSites)`) });
  await M.shot(join(OUT, 'links-settings.png'));
  await M.eval(`document.querySelector('button[aria-label="Remove 127.0.0.1"]')?.click()`);
  await until('site removed', async () => !(await M.eval(`document.querySelector('[data-testid=link-sites]')?.innerText ?? ''`)).includes('127.0.0.1: your browser') ? true : null, 4000);
  check('7 Remove forgets it (nothing silently permanent)', !(await M.eval(`(document.querySelector('[data-testid=link-sites]')?.innerText ?? '') + JSON.stringify(window.__idxTest.prefs.getState().linkSites)`)).includes('127.0.0.1'));

  // 8. Ask each time: the chooser, Remember
  await M.eval(`document.querySelector('[data-setting-key=linkMode] button[aria-label^="Open links in"]')?.click()`);
  await until('link choices again', () => M.eval(`!![...document.querySelectorAll('[role^=menuitem]')].find((e) => e.innerText.trim() === 'Ask each time')`), 4000);
  await M.eval(`[...document.querySelectorAll('[role^=menuitem]')].find((e) => e.innerText.trim() === 'Ask each time')?.click()`);
  await until('ask chosen', () => M.eval(`/Ask each time/.test(document.querySelector('[data-setting-key=linkMode] button[aria-label^="Open links in"]')?.getAttribute('aria-label') ?? '')`), 4000);
  await sleep(300);
  await M.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', metaKey: true, bubbles: true }))`).catch(() => null); // leave Settings
  await M.eval(`[...document.querySelectorAll('[data-chat-row] button')].find((b) => /links chat/i.test(b.innerText))?.click()`);
  await until('chat visible again', () => M.eval(`document.querySelectorAll('[data-web-link]').length >= 3`), 8000);
  const n8 = (await ext()).length;
  await click(PAGE);
  await until('chooser', () => M.eval(`!!document.querySelector('[data-testid=link-chooser]')`), 5000);
  const ch = await M.eval(`document.querySelector('[role=dialog]').innerText`);
  check('8 Ask each time shows a small chooser with the address (no query string) and Remember', ch.includes('Built-in browser') && ch.includes('My browser') && ch.includes('Remember for 127.0.0.1') && !ch.includes('SECRETTOKEN'), ch);
  await M.shot(join(OUT, 'links-chooser.png'));
  await M.eval(`document.querySelector('[data-testid=link-chooser] input[type=checkbox]').click()`);
  await M.eval(`[...document.querySelectorAll('[data-testid=link-chooser] button')].find((b) => b.innerText.trim() === 'My browser').click()`);
  await until('chooser opened the browser', async () => (await ext()).length === n8 + 1, 5000);
  check('8 choosing "My browser" opens it there', (await ext()).length === n8 + 1 && (await ext()).at(-1) === PLAIN);
  await click(PAGE);
  await until('remembered open', async () => (await ext()).length === n8 + 2, 5000);
  check('8 Remember skips the question next time', (await ext()).length === n8 + 2 && !(await M.eval(`!!document.querySelector('[data-testid=link-chooser]')`)));

  // 9. ⌘K "Open link in the other browser" re-opens the last link the other way (it went to the browser, so now the panel)
  await M.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }))`);
  await until('palette', () => M.eval(`!!document.querySelector('[role=dialog][aria-modal=true] input')`), 5000);
  await M.eval(`(() => { const i = document.querySelector('[role=dialog][aria-modal=true] input'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, 'other browser'); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await until('palette lists the other browser', () => M.eval(`document.querySelector('[role=dialog][aria-modal=true]')?.innerText.includes('Open link in the other browser')`), 4000);
  check('9 ⌘K lists "Open link in the other browser"', (await M.eval(`document.querySelector('[role=dialog][aria-modal=true]').innerText`)).includes('Open link in the other browser'));
  const n9 = (await ext()).length;
  await M.eval(`document.querySelector('[role=dialog][aria-modal=true] input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))`);
  await until('last link opened in the panel', async () => (await address())?.startsWith(`${FIX}/page`) ? true : null, 5000);
  check('9 running it opens the last link the other way (the Browser panel, not the browser)', (await ext()).length === n9 && (await address())?.startsWith(`${FIX}/page`), { ext: (await ext()).length - n9, addr: await address() });

  // 10. safety: only http(s) leaves
  const n10 = (await ext()).length;
  const r = await M.eval(`Promise.all(['file:///etc/hosts', 'javascript:alert(1)', 'vscode://open', 'ftp://example.com/x'].map((u) => window.idx.shell.openExternal(u).then((v) => v, (e) => String(e))))`);
  check('10 file:, javascript:, custom and ftp: addresses never reach openExternal', await hold('no external open', async () => (await ext()).length === n10, 400), { results: r });

  // 11. no query string or token in any log
  host.close();
  const logs = [];
  const walk = (d) => { for (const n of readdirSync(d, { withFileTypes: true })) { const p = join(d, n.name); if (n.isDirectory()) walk(p); else if (/\.(log|txt|jsonl)$/.test(n.name) && !p.includes('/home/.claude')) logs.push(p); } };
  if (existsSync(join(DIR, 'data'))) walk(join(DIR, 'data'));
  const leaks = logs.filter((p) => /SECRETSTATE|SECRETTOKEN/.test(readFileSync(p, 'utf8')));
  check('11 no query string or token reached a log file', leaks.length === 0, { logs: logs.length, leaks });
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 600));
  if (run) log('app output tail:', run.output().slice(-1500));
} finally {
  if (run) await run.close();
  fixture.close();
}
writeFileSync(join(OUT, 'links-check.json'), JSON.stringify(list, null, 2));
const passed = list.filter((r) => r.ok).length;
log(`${passed}/${list.length} passed — results in ${OUT}`);
process.exit(passed === list.length && list.length > 0 ? 0 : 1);

#!/usr/bin/env node
// IDX-1331: web addresses and file paths in a chat are links that open INSIDE the app on a plain click; ⌘-click opens them outside.
// Hidden scratch app, its own data folder and HOME, a page served on this machine (no outside site), made-up project files.
//
//   node scripts/live/links-inside-check.mjs [outDir]
//
// Exit 0 only when every check passes. Pictures are dark, 2560x1440.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hostRpc, launch, livePorts, log, openAllProjects, openProject, rendererFor, results, see, sleep, stallWatch, step, until } from './lib.mjs';

const OUT = process.argv[2] ?? join(tmpdir(), 'idx-linksinside-shots');
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-linksinside-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector']);
const WAIT = 20000;
const { list, check } = results();

const site = createServer((_req, res) => { res.setHeader('content-type', 'text/html'); res.end('<!doctype html><title>Sync notes</title><body style="margin:40px;font:16px sans-serif;background:#f4f1ea;color:#1c1917"><h1>Sync notes</h1><p>A page served on this machine.</p></body>'); });
await new Promise((r) => site.listen(0, '127.0.0.1', r));
const SITE = `http://127.0.0.1:${site.address().port}/notes`;

let run;
const stop = stallWatch(240000, async () => { if (run) await run.close(); });
try {
  step('seed');
  run = await launch(DIR, PORTS);
  const host = await hostRpc(DIR);
  const proj = await host.call('project.createSandbox', { asProject: true, name: 'harbor-notes' });
  host.close();
  await run.close();
  run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, WAIT);

  const P = proj.path;
  mkdirSync(join(P, 'src/queue'), { recursive: true });
  mkdirSync(join(P, 'reports'), { recursive: true });
  writeFileSync(join(P, 'src/queue/retry.ts'), 'export const retries = 3;\n');
  writeFileSync(join(P, 'src/sync.ts'), 'export const sync = () => true;\n');
  writeFileSync(join(P, 'reports/sync-review.html'), '<!doctype html><title>Sync review</title><body style="margin:40px;font:16px sans-serif;background:#f4f1ea;color:#1c1917"><h1>Sync review</h1><p>Three findings, one to fix first.</p></body>');
  // A report outside the project, under the scratch HOME (what `~` means to the app here).
  const HOME = join(DIR, 'home');
  mkdirSync(join(HOME, 'Reports/archive'), { recursive: true });
  writeFileSync(join(HOME, 'Reports/weekly.html'), '<!doctype html><title>Weekly report</title><body style="margin:40px;font:16px sans-serif;background:#f4f1ea;color:#1c1917"><h1>Weekly report</h1><p>Outside the project folder.</p></body>');

  const answer = [
    'I wrote the review and opened nothing by myself.',
    '',
    '`reports/sync-review.html`',
    '',
    '- The weekly report is at `~/Reports/weekly.html`.',
    '- The retry rules live in `src/queue` and the entry point is src/sync.ts.',
    '- Older reports are kept in `~/Reports/archive`.',
    `- The notes page is up at ${SITE}.`,
    '- `reports/not-written-yet.html` is next (it does not exist yet, so it is not a link).',
  ].join('\n');
  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const now = Date.now();
  db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at, transcript_mark)
    VALUES ('chat-links', ?, 'personal', 'claude', 'Review the sync queue', 'idle', NULL, ?, ?, ?, NULL)`).run(proj.id, now - 60_000, now - 60_000, now - 1000);
  db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run('u-1', 'chat-links', 'user', JSON.stringify([{ type: 'text', text: `Review src/sync.ts against ${SITE} and write it to reports/sync-review.html` }]), now - 50_000);
  db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run('a-1', 'chat-links', 'assistant', JSON.stringify([{ type: 'text', text: answer }]), now - 49_000);
  db.close();

  step('launch');
  run = await launch(DIR, PORTS);
  // Anything sent outside the app is recorded, never opened.
  await run.main.eval(`(() => { const { shell } = process.mainModule.require('electron'); globalThis.__outside = []; shell.openExternal = async (u) => { globalThis.__outside.push('url ' + u); }; shell.openPath = async (p) => { globalThis.__outside.push('path ' + p); return ''; }; shell.showItemInFolder = (p) => { globalThis.__outside.push('reveal ' + p); }; return true; })()`);
  const outside = () => run.main.eval('globalThis.__outside');
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0], WAIT);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:2560,height:1440})`);
  const M0 = await rendererFor(PORTS, first.id);
  await M0.eval(`localStorage.setItem('idx.theme','dark'); document.documentElement.dataset.theme='dark'`);
  await M0.eval(`location.reload()`);
  await sleep(800);
  const M = await rendererFor(PORTS, first.id);
  await until('reloaded', () => M.eval(`!!window.__idxTest && document.documentElement.dataset.theme === 'dark'`), WAIT);
  // The app's own start page: a new tab in this run never asks an outside site for one.
  await M.eval(`window.__idxTest.prefs.getState().update({ browserStart: '' })`);
  await openAllProjects(M);
  await openProject(M, proj.id);
  await M.eval(`[...document.querySelectorAll('[data-project-row] button[aria-label^=Expand]')].forEach((b) => b.click())`);
  await until('chat row', () => M.eval(`!!document.querySelector('[data-chat-row="chat-links"] button')`), WAIT);
  await M.eval(`document.querySelector('[data-chat-row="chat-links"] button').click()`);
  await until('chat open', () => M.eval(`!!document.querySelector('[data-testid=panel-toggles]')`), WAIT);
  await M.eval(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.innerText.trim() === 'Dismiss'); if (b) b.click(); return !!b; })()`);

  const PID = JSON.stringify(proj.id);
  const tabs = () => run.main.eval(`__idxWindows.browserState(${PID}).tabs`);
  const links = () => M.eval(`[...document.querySelectorAll('[data-transcript-scroller] a[data-file-link], [data-transcript-scroller] a[data-web-link]')].map((a) => ({ text: a.innerText, file: a.dataset.fileLink ?? null, kind: a.dataset.linkKind ?? 'web', inUser: !!a.closest('[data-testid=user-message]'), code: !!a.querySelector('code'), colour: getComputedStyle(a.querySelector('code') ?? a).color, title: a.title, line: getComputedStyle(a).textDecorationLine, mono: a.querySelector('code') ? getComputedStyle(a.querySelector('code')).fontFamily : null, bg: a.querySelector('code') ? getComputedStyle(a.querySelector('code')).backgroundColor : null }))`);
  const click = (text, meta = false) => M.eval(`(() => { const a = [...document.querySelectorAll('[data-transcript-scroller] a')].find((x) => x.innerText === ${JSON.stringify(text)} && !x.closest('[data-testid=user-message]')); if (!a) return false; a.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, metaKey: ${meta} })); return true; })()`);

  step('shown as links');
  await until('links resolved', async () => (await links()).filter((l) => l.kind !== 'web').length >= 7, WAIT);
  const L = await links();
  const has = (text, inUser) => L.some((l) => l.text === text && l.inUser === inUser);
  check('1 the default is the built-in browser on a new profile', await M.eval(`window.__idxTest.prefs.getState().linkMode`) === 'panel', await M.eval(`window.__idxTest.prefs.getState().linkMode`));
  check('1 answer: the path in backticks, the ~ path, the folder, the prose path and the address are links', ['reports/sync-review.html', '~/Reports/weekly.html', 'src/queue', 'src/sync.ts'].every((t) => has(t, false)) && L.some((l) => l.kind === 'web' && !l.inUser), L.filter((l) => !l.inUser).map((l) => l.text));
  check('1 your own message: the path, the report path and the address are links', has('src/sync.ts', true) && has('reports/sync-review.html', true) && L.some((l) => l.kind === 'web' && l.inUser), L.filter((l) => l.inUser).map((l) => l.text));
  check('6 a path that is not there is not a link', !L.some((l) => /not-written-yet/.test(l.text)), null);
  const plain = await M.eval(`getComputedStyle([...document.querySelectorAll('[data-transcript-scroller] code')].find((c) => /not-written-yet/.test(c.innerText))).color`);
  const linked = L.find((l) => l.text === 'reports/sync-review.html' && !l.inUser);
  check('1 a path in backticks that is a link takes the link colour (plain code does not)', !!linked && linked.code && linked.colour !== plain, { link: linked?.colour, plainCode: plain });
  const web = L.find((l) => l.kind === 'web' && !l.inUser);
  check('3 a web address is shown in full, as written (no short chip)', !!web && web.text === SITE && (await M.eval(`document.querySelectorAll('[data-smart-link], [data-smart-mark]').length`)) === 0, web);
  check('4 one look: every link has the same colour and no underline at rest; a path in backticks keeps the mono face and the code fill', new Set(L.map((l) => l.colour)).size === 1 && L.every((l) => l.line === 'none') && !!linked && /mono/i.test(linked.mono ?? '') && linked.bg !== 'rgba(0, 0, 0, 0)', { colours: [...new Set(L.map((l) => l.colour))], lines: [...new Set(L.map((l) => l.line))], mono: linked?.mono, fill: linked?.bg });
  check('1 the full text is shown, nothing shortened', await M.eval(`document.querySelector('[data-transcript-scroller]').innerText.includes('~/Reports/weekly.html') && document.querySelector('[data-transcript-scroller]').innerText.includes(${JSON.stringify(SITE)})`), null);
  check('6 nothing opened by itself', (await tabs()).length === 0 && (await outside()).length === 0, { tabs: (await tabs()).length, outside: await outside() });
  await M.shot(join(OUT, '1-links-in-chat-v2.png'));

  step('hover');
  const at = await M.eval(`(() => { const a = [...document.querySelectorAll('[data-transcript-scroller] a')].find((x) => x.innerText === '~/Reports/weekly.html'); const r = a.getBoundingClientRect(); return { x: r.left + 20, y: r.top + r.height / 2 }; })()`);
  await M.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y });
  await sleep(700);
  const hov = await M.eval(`(() => { const a = [...document.querySelectorAll('[data-transcript-scroller] a')].find((x) => x.innerText === '~/Reports/weekly.html'); const g = a.closest('.group\\\\/link'); const bs = [...g.querySelectorAll('button')]; const b = bs[0]; const lr = [...a.getClientRects()].at(-1); const br = b?.getBoundingClientRect(); const next = g.nextSibling; return { buttons: bs.map((x) => x.getAttribute('aria-label')), shown: b ? getComputedStyle(g.querySelector('[data-link-out] > span')).opacity === '1' : false, afterLink: br ? br.left >= lr.right - 1 && br.left - lr.right <= 6 : false, inLine: br ? br.top < lr.bottom && br.bottom > lr.top : false, popups: document.querySelectorAll('[data-link-actions]').length, underline: getComputedStyle(a).textDecorationLine, lineLeft: a.getBoundingClientRect().left }; })()`);
  const tip = await M.eval(`(() => { const t = document.querySelector('[role=tooltip]'); const a = [...document.querySelectorAll('[data-transcript-scroller] a')].find((x) => x.innerText === '~/Reports/weekly.html'); return t ? { text: t.innerText, below: t.getBoundingClientRect().top >= a.getBoundingClientRect().bottom - 1 } : null; })()`);
  check('2 hover: the full resolved path shows under the link, never over the line above', !!tip && tip.text === join(HOME, 'Reports/weekly.html') && tip.below === true, tip);
  check('4 hover: the link is underlined (and only then)', hov.underline === 'underline', hov.underline);
  check('2 hover: one icon, Open outside, right after the link in its own line; no bar or box above it', !!hov && hov.shown && hov.buttons.length === 1 && /^Open outside: /.test(hov.buttons[0]) && hov.afterLink && hov.inLine && hov.popups === 0, hov);
  await M.shot(join(OUT, '2-hover-open-outside-v2.png'));
  await M.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 700 });
  await sleep(400);
  const rest = await M.eval(`(() => { const a = [...document.querySelectorAll('[data-transcript-scroller] a')].find((x) => x.innerText === '~/Reports/weekly.html'); return { left: a.getBoundingClientRect().left, shown: getComputedStyle(a.closest('.group\\\\/link').querySelector('[data-link-out] > span')).opacity }; })()`);
  check('2 nothing moved: the link is where it was before the hover, and the icon is gone at rest', rest.left === hov.lineLeft && rest.shown === '0', rest);

  step('click opens inside');
  await click('reports/sync-review.html');
  await until('report tab', async () => (await tabs()).some((t) => /sync-review\.html$/.test(t.url)), WAIT);
  check('1 a local .html in the project opens in the built-in browser', (await tabs()).some((t) => t.active && t.url.startsWith('file://') && /sync-review\.html$/.test(t.url)) && (await outside()).length === 0, (await tabs()).map((t) => t.url));
  await until('page placed', () => M.eval(`!!document.querySelector('[data-testid=native-view-host][data-native=live]')`), WAIT);
  // Wait for the page to be loaded and placed on its pane (no fixed wait): the heading is there and the native view sits on the box.
  const readPage = async () => {
    const tab = (await tabs()).find((t) => t.active);
    const inPage = await run.main.eval(`(async () => { const { webContents } = process.mainModule.require('electron'); const w = webContents.getAllWebContents().find((x) => /sync-review\\.html$/.test(x.getURL())); return w ? w.executeJavaScript('document.querySelector("h1")?.innerText ?? ""') : null; })()`);
    const ui = await M.eval(`(async () => { const host = document.querySelector('[data-testid=native-view-host]'); const pane = host?.closest('[data-pane]'); const r = host?.getBoundingClientRect(); const shot = await window.idx.browser.snapshot(${JSON.stringify(tab?.id ?? '')}).catch(() => null); const v = shot?.page?.rect; return { panel: window.__idxTest.getState().rightPanel, pane: pane?.getAttribute('data-pane') ?? null, panes: [...document.querySelectorAll('[data-pane]')].map((p) => p.getAttribute('data-pane')), address: [...(pane ?? document).querySelectorAll('[data-address-display], input[aria-label=Address]')].map((e) => e.value ?? e.innerText).join(' | '), emptyStart: !!document.querySelector('[data-testid=browser-start]'), box: r ? [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)] : null, view: v ? [Math.round(v.x), Math.round(v.y), Math.round(v.width), Math.round(v.height)] : null }; })()`);
    return { ...ui, heading: inPage };
  };
  const placed = (p) => p.heading === 'Sync review' && !!p.box && !!p.view && p.box.every((n, i) => Math.abs(n - p.view[i]) <= 1);
  const pageNow = (await see('page drawn on its pane', async () => { const p = await readPage(); return placed(p) ? p : false; }, 8000)).value || await readPage();
  check('1 the page itself is loaded and drawn on its pane: the Reports tab is in front, no empty New tab, the address shows the file', pageNow.heading === 'Sync review' && pageNow.panel.tab === 'reports' && pageNow.emptyStart === false && /sync-review\.html/.test(pageNow.address) && !!pageNow.box && !!pageNow.view && pageNow.box.every((n, i) => Math.abs(n - pageNow.view[i]) <= 1) && pageNow.box[2] > 300, pageNow);
  // The app's own picture leaves native pages out: a still of the page is laid where main has it, for the picture only.
  const shotWithPage = async (file) => {
    const tab = (await tabs()).find((t) => t.active);
    if (tab) await M.eval(`(async () => { const s = await window.idx.browser.snapshot(${JSON.stringify(tab.id)}).catch(() => null); if (!s) return false; const i = document.createElement('img'); i.id = 'page-proof'; i.src = s.page.src; Object.assign(i.style, { position: 'fixed', left: s.page.rect.x + 'px', top: s.page.rect.y + 'px', width: s.page.rect.width + 'px', height: s.page.rect.height + 'px', zIndex: 99999, pointerEvents: 'none' }); document.body.append(i); await i.decode().catch(() => {}); return true; })()`);
    await M.shot(join(OUT, file));
    await M.eval(`document.getElementById('page-proof')?.remove()`);
  };
  await shotWithPage('3-html-opens-in-built-in-browser-v2.png');
  await click('~/Reports/weekly.html');
  await until('weekly tab', async () => (await tabs()).some((t) => /weekly\.html$/.test(t.url)), WAIT);
  check('2 a local .html outside the project opens in the built-in browser too', (await tabs()).some((t) => t.active && /Reports\/weekly\.html$/.test(t.url)) && (await outside()).length === 0, (await tabs()).map((t) => t.url));
  await M.eval(`(() => { const a = [...document.querySelectorAll('[data-transcript-scroller] a[data-web-link]')].find((x) => !x.closest('[data-testid=user-message]')); a.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); return true; })()`);
  await until('site tab', async () => (await tabs()).some((t) => t.url.startsWith('http://127.0.0.1')), WAIT);
  check('2 a web address opens in the built-in browser', (await tabs()).some((t) => t.active && t.url === SITE) && (await outside()).length === 0, (await tabs()).map((t) => t.url));
  const siteShown = await until('site drawn in the Browser pane', () => M.eval(`(() => { const h = document.querySelector('[data-testid=native-view-host][data-native=live]'); const pane = h?.closest('[data-pane]'); return !!h && pane?.getAttribute('data-pane') === 'browser' && [...pane.querySelectorAll('input[aria-label=Address]')].some((i) => i.value === ${JSON.stringify(SITE)}); })()`), WAIT).then(() => true, () => false);
  check('1 the address is drawn in the Browser pane, with the full address in its bar', siteShown && (await tabs()).some((t) => t.active && t.url === SITE), { siteShown, panes: await M.eval(`[...document.querySelectorAll('[data-pane]')].map((p) => p.getAttribute('data-pane') + ':' + !!p.querySelector('[data-testid=native-view-host]'))`), address: await M.eval(`[...document.querySelectorAll('input[aria-label=Address]')].map((i) => i.value)`) });
  await sleep(600);
  await shotWithPage('3b-address-opens-in-built-in-browser-v2.png');
  await click('src/sync.ts');
  await sleep(900);
  const afterFile = await M.eval(`({ panel: window.__idxTest.getState().rightPanel, opened: !!document.querySelector('[data-pane=details], [data-details-view], [data-testid=details-file]'), text: document.body.innerText.includes('export const sync') })`);
  check('2 another file opens beside the chat, inside the app (its text is on screen)', afterFile.text === true && (await outside()).length === 0, afterFile);
  await M.shot(join(OUT, '4-file-opens-inside-v2.png'));
  await click('src/queue');
  await sleep(900);
  const afterDir = await M.eval(`({ panel: window.__idxTest.getState().rightPanel, row: (() => { const r = document.querySelector('[role=treeitem][data-path="src/queue"][aria-expanded=true]'); if (!r) return false; const b = r.getBoundingClientRect(); return b.width > 0 && b.height > 0 && b.top >= 0 && b.bottom <= innerHeight && (typeof r.checkVisibility !== 'function' || r.checkVisibility()); })(), child: !!document.querySelector('[role=treeitem][data-path="src/queue/retry.ts"], [data-path="src/queue/retry.ts"]') })`);
  check('2 a folder of the project shows in the Files pane: its row is on screen, opened', afterDir.panel.tab === 'files' && afterDir.row === true && (await outside()).length === 0, afterDir);
  await M.shot(join(OUT, '5-folder-shows-in-files-v2.png'));

  step('folder outside the project');
  const nOut = (await outside()).length;
  await click('~/Reports/archive');
  await sleep(900);
  const said = await M.eval(`document.body.innerText.includes('Opened in Finder') && document.body.innerText.includes("The Files pane lists this project's folder only.")`);
  check('5 a folder outside the project: the Files pane cannot list it, so it opens in Finder and a line says why', (await outside()).length === nOut + 1 && /home\/Reports\/archive$/.test((await outside()).at(-1)) && said === true, { outside: (await outside()).slice(nOut), said });
  await M.shot(join(OUT, '5b-folder-outside-project-v2.png'));

  step('cmd-click opens outside');
  const tabsBefore = (await tabs()).length;
  await M.eval(`(() => { const a = [...document.querySelectorAll('[data-transcript-scroller] a[data-web-link]')].find((x) => !x.closest('[data-testid=user-message]')); a.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, metaKey: true })); return true; })()`);
  await click('reports/sync-review.html', true);
  await click('src/queue', true);
  await sleep(900);
  const out = await outside();
  check('3 ⌘-click sends the address to the default browser, the file to the default app and the folder to Finder; no new tab', out.some((o) => o === `url ${SITE}`) && out.some((o) => /sync-review\.html/.test(o)) && out.some((o) => /src\/queue$/.test(o)) && (await tabs()).length === tabsBefore, out);

  step('menu');
  await M.eval(`(() => { const a = [...document.querySelectorAll('[data-transcript-scroller] a')].find((x) => x.innerText === 'src/sync.ts' && !x.closest('[data-testid=user-message]')); a.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); return true; })()`);
  await until('menu', () => M.eval(`!!document.querySelector('[role=menu]')`), 5000);
  const rows = await M.eval(`[...document.querySelectorAll('[role=menu] [role=menuitem]')].map((r) => r.innerText.split('\\n')[0])`);
  check('6 right-click on a file: Open in IDX, Open outside, Copy path, Reveal in Finder', JSON.stringify(rows) === JSON.stringify(['Open in IDX', 'Open outside', 'Copy path', 'Reveal in Finder']), rows);
  await sleep(400);
  await M.shot(join(OUT, '6-file-menu-v2.png'));
  await M.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await M.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await sleep(300);
  await M.eval(`(() => { const a = [...document.querySelectorAll('[data-transcript-scroller] a[data-web-link]')].find((x) => !x.closest('[data-testid=user-message]')); a.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); return true; })()`);
  await until('web menu', () => M.eval(`!!document.querySelector('[role=menu]')`), 5000);
  const wrows = await M.eval(`[...document.querySelectorAll('[role=menu] [role^=menuitem]')].map((r) => r.innerText.split('\\n')[0])`);
  check('6 right-click on a web address: Open in IDX, Open outside, Copy link', wrows[0] === 'Open in IDX' && wrows[1] === 'Open outside' && wrows.includes('Copy link'), wrows);
  await sleep(400);
  await M.shot(join(OUT, '6b-web-menu-v2.png'));
} catch (e) {
  check('harness ran to the end', false, String(e?.stack ?? e).slice(0, 600));
  if (run) log('app output tail:', run.output().slice(-1200));
} finally {
  stop();
  if (run) await run.close();
  site.close();
}
const passed = list.filter((r) => r.ok).length;
log(`${passed}/${list.length} passed; pictures in ${OUT}`);
process.exit(passed === list.length && list.length > 0 ? 0 : 1);

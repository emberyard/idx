#!/usr/bin/env node
// IDX-657: the Browser panel with many local reports. Run before a release that touches Browser tabs.
//
//   pnpm build && scripts/live/live-lock.sh browsertabs pnpm live:browsertabs [outDir]
//
// Hidden scratch IDX Dev (fake driver, scratch data dir and HOME, CDP only; no real CLI, no sign-in, no spend). Ten report files are
// written inside the sandbox project and one loopback site is served. Checks:
//   1 opening a report that is already open goes to its tab (no duplicate) and reads the file again (a rewritten title shows);
//     a chat link to the same site twice = one tab.
//   2 (with IDX-658) the reports are listed beside the page by title, not in the tab row; Sites mode: the tab row shows the sites,
//     named by title with a site icon.
//   3 Cmd+Shift+A (from the panel and from inside the page) opens the searchable list; typing filters; Enter goes to the tab.
//   4 right-click a site tab, Close other tabs: the other sites close (reports stay), a toast offers Undo; Undo brings them back
//     and keeps you on yours.
//   5 Close all tabs (list footer) leaves the start page; Reopen closed tab (Cmd+Shift+T) brings the newest back.
//   6 the address of a file shows its folder relative to the project and its full file name at a 503 px panel; no "Local file" chip.
//   7 IDX-659: site tabs down the side (toggle), remembered per project; Cmd+Shift+J from the page switches the panel to full width
//     and back; a second project keeps its own layout; Undo after Close other tabs restores the exact order.
// Pictures (Dark, 1440x900) go to outDir. Every wait is bounded; the run is capped by the stall watch. Exit 0 only when all pass.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer as createHttp } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import * as nav from './nav.mjs';
import { BROWSER_LOAD, TAB_CLOSE } from '../../packages/protocol/src/config.ts';
import { hostRpc, launch, livePorts, log, openAllProjects, rendererFor, results, sleep, stallWatch, step, until } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-browsertabs-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-browsertabs-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector']);
const WAIT = 15000;
const { list, check } = results();

const site = createHttp((q, r) => { r.setHeader('content-type', 'text/html'); const n = (q.url ?? '/').replace(/\W/g, '') || 'Dev app'; r.end(`<!doctype html><title>${n === 'Dev app' ? n : `Site ${n}`}</title><h1>${n}</h1><p>Served on loopback.</p>`); });
await new Promise((r) => site.listen(0, '127.0.0.1', r));
const SITE = `http://127.0.0.1:${site.address().port}/`;
const NAMES = ['swap-test', 'l40s-bench', 'five-cuts', 'identity-lock', 'gpu-cost-ledger', 'model-shortlist', 'clip-review', 'sam3-mask', 'wan-notes', 'daytona-spend'];
const TITLES = ['Swap test', 'L40S bench', 'Five cuts', 'Identity lock', 'GPU cost ledger', 'Model shortlist', 'Clip review', 'SAM3 mask', 'Wan notes', 'Daytona spend'];
const page = (title) => `<!doctype html><title>${title}</title><h1>${title}</h1><p>A report written by an agent into the project folder.</p>`;

let run;
const stop = stallWatch(60000, async () => { if (run) await run.close(); });
try {
  step('seed');
  run = await launch(DIR, PORTS);
  let host = await hostRpc(DIR);
  const proj = await host.call('project.createSandbox', { asProject: true, name: 'browsertabs' });
  const proj2 = await host.call('project.createSandbox', { asProject: true, name: 'browsertabs-two' });
  host.close();
  await run.close();
  run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, WAIT);
  const files = NAMES.map((n, i) => { const d = join(proj.path, 'research', n); mkdirSync(d, { recursive: true }); const f = join(d, 'report.html'); writeFileSync(f, page(TITLES[i])); return f; });
  const fileUrl = (f) => `file://${f.split('/').map(encodeURIComponent).join('/')}`;
  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const now = Date.now();
  db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at, transcript_mark)
    VALUES ('chat-bt', ?, 'personal', 'claude', 'tabs chat', 'idle', NULL, ?, ?, ?, NULL)`).run(proj.id, now - 60_000, now - 60_000, now - 1000);
  db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run('u-1', 'chat-bt', 'user', JSON.stringify([{ type: 'text', text: 'open the app' }]), now - 50_000);
  db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run('a-1', 'chat-bt', 'assistant', JSON.stringify([{ type: 'text', text: `The [app](${SITE}) is up.` }]), now - 49_000);
  db.close();

  step('launch');
  run = await launch(DIR, PORTS);
  await run.main.eval(`(() => { const { shell } = process.mainModule.require('electron'); shell.openExternal = async () => {}; return true; })()`);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0], WAIT);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:900})`);
  const M = await rendererFor(PORTS, first.id);
  await M.eval(`document.documentElement.dataset.theme = 'dark'`);
  await openAllProjects(M);
  // IDX-1433: open the chat through the store (nav.mjs); the sidebar project rows are not the way in any more.
  await nav.chat(M, 'chat-bt', { projectId: proj.id });
  await until('chat open', () => M.eval(`document.querySelectorAll('[data-web-link]').length >= 1`), WAIT);
  await M.eval(`window.__idxTest.prefs.getState().update({ linkMode: 'panel' })`);
  const clickLink = () => M.eval(`document.querySelector('[data-web-link]').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))`);
  const PID = JSON.stringify(proj.id);
  const tabs = () => run.main.eval(`__idxWindows.browserState(${PID}).tabs`);
  const activeTab = async () => (await tabs()).find((t) => t.active) ?? null;
  const open = (u) => M.eval(`window.idx.browser.open(${PID}, ${JSON.stringify(u)})`);
  const openProjectById = (id) => M.eval(`(async () => { await window.__idxTest.actions.openProject(${JSON.stringify(id)}); return true; })()`);
  const key = async (k, code, vk, modifiers) => { await M.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers }); await M.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers }); };
  const META = 4; const SHIFT = 8;

  step('reuse');
  await clickLink();
  await until('site tab', async () => (await tabs()).length === 1, WAIT);
  await clickLink();
  await until('one tab', async () => (await tabs()).length === 1, 4000);
  check('1 the same chat link twice: one tab', (await tabs()).length === 1, (await tabs()).map((t) => t.url));
  for (const f of files) { await open(fileUrl(f)); await sleep(150); }
  await until('11 tabs', async () => (await tabs()).length === 11, WAIT);
  await until('titles', async () => (await tabs()).every((t) => t.title), WAIT);
  writeFileSync(files[2], page('Five cuts (updated)'));
  await open(fileUrl(files[2]));
  await until('reused + re-read', async () => (await activeTab())?.title === 'Five cuts (updated)', WAIT);
  check('1 opening a report already open goes to its tab: still 11 tabs', (await tabs()).length === 11, (await tabs()).length);
  check('1 ... and reads the file again (its new title shows)', (await activeTab())?.title === 'Five cuts (updated)' && (await activeTab())?.url === fileUrl(files[2]), await activeTab());

  step('strip');
  await sleep(500);
  // IDX-658: the report in front puts the panel in Reports mode: the reports are a list beside the page, named by their titles.
  await M.eval(`document.querySelector('[data-testid=browser-reports] button[aria-label="Show reports list"]')?.click()`); // narrow panel: the list starts as a rail
  await until('list open', () => M.eval(`!!document.querySelector('[role=list][aria-label=Reports]')`), WAIT);
  const listed = await M.eval(`(() => ({ rows: [...document.querySelectorAll('[role=list][aria-label=Reports] [role=listitem] [data-row-title]')].map((r) => r.innerText), stripFiles: [...document.querySelectorAll('[data-browser-tab] [data-tab-kind=file]')].length }))()`);
  check('2 the reports are listed beside the page by their titles, not in the tab row', listed.rows.length === 10 && TITLES.slice(3).every((t) => listed.rows.includes(t)) && listed.stripFiles === 0, listed);
  await M.shot(join(OUT, '2-reports.png'));
  const siteTab = (await tabs()).find((t) => t.url.startsWith(SITE));
  await M.eval(`window.idx.browser.activate(${JSON.stringify(siteTab.id)})`);
  await until('sites row', () => M.eval(`document.querySelectorAll('[data-browser-tab]').length >= 1`), 5000);
  const strip = await M.eval(`(() => ({ tabs: [...new Map([...document.querySelectorAll('[data-browser-tab]')].map((t) => [t.dataset.browserTab, t])).values()].map((t) => ({ name: t.querySelector('[role=tab]').innerText, kind: t.querySelector('[data-tab-kind]')?.dataset.tabKind, title: t.title })) }))()`);
  check('2 Sites mode: the tab row shows the site, named by its title, with a site icon', strip.tabs.length === 1 && strip.tabs[0].name === 'Dev app' && strip.tabs[0].kind === 'site', strip);
  await M.shot(join(OUT, '2-strip.png'));

  step('picker');
  const picker = () => M.eval(`(() => { const p = document.querySelector('[data-testid=browser-tab-picker]'); if (!p || p.closest('[data-closing], [hidden], [aria-hidden=true]')) return null; return { groups: [...p.querySelectorAll('[role=group]')].map((g) => g.getAttribute('aria-label')), rows: [...p.querySelectorAll('[role=option]')].map((o) => o.innerText.split('\\n')[0]) }; })()`);
  await M.eval(`document.querySelector('[aria-label=Address]').focus()`);
  await key('a', 'KeyA', 65, META | SHIFT);
  await until('picker open (panel key)', async () => !!(await picker()), 5000).catch(() => {});
  const p1 = await picker();
  check('3 Cmd+Shift+A opens All tabs: every tab, reports then sites', p1?.rows.length === 11 && JSON.stringify(p1.groups) === JSON.stringify(['Reports', 'Sites']), p1);
  await M.eval(`(() => { const i = document.querySelector('[data-testid=browser-tab-picker] input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'gpu'); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await sleep(200);
  const p2 = await picker();
  check('3 typing filters the list', p2?.rows.length === 1 && p2.rows[0] === 'GPU cost ledger', p2);
  await M.shot(join(OUT, '3-all-tabs-search.png'));
  // Enter is handled by the search field (the combobox), so the key has to land there.
  await M.eval(`document.querySelector('[data-testid=browser-tab-picker] input')?.focus()`);
  await key('Enter', 'Enter', 13, 0);
  await until('gpu active', async () => (await activeTab())?.title === 'GPU cost ledger', 5000).catch(() => {});
  check('3 Enter goes to that tab and closes the list', (await activeTab())?.title === 'GPU cost ledger' && !(await picker()), await activeTab());
  // The panel must know the new front tab first (main only forwards keys of the tab in front).
  await until('panel shows gpu tab', () => M.eval(`!!document.querySelector('[data-report][data-active]')?.innerText.includes('GPU cost ledger')`), 5000).catch(() => {});
  // The same key with the page itself focused: main takes it before the page (its before-input-event, as Chromium sends it) and tells the panel.
  await run.main.eval(`(() => { const { webContents } = process.mainModule.require('electron'); const w = webContents.getAllWebContents().find((w) => w.getURL().includes('gpu-cost-ledger')); w.emit('before-input-event', { preventDefault() {} }, { type: 'keyDown', key: 'A', code: 'KeyA', meta: true, shift: true, alt: false, control: false }); return true; })()`);
  await until('picker open (page key)', async () => !!(await picker()), 5000).catch(() => {});
  check('3 Cmd+Shift+A with the page focused opens it too', !!(await picker()), await picker());
  await key('Escape', 'Escape', 27, 0);
  await until('picker closed', async () => !(await picker()), 5000).catch(() => {});

  step('close others');
  // IDX-658: the tab row holds the sites, so open three more and act on them; the ten reports stay open (they are the Reports list).
  for (let n = 1; n <= 3; n += 1) { await open(`${SITE}?n=${n}`); await sleep(150); }
  await until('14 tabs', async () => (await tabs()).length === 14, WAIT);
  await M.eval(`window.idx.browser.activate(${JSON.stringify(siteTab.id)})`); // the first site: it has tabs to its right
  await until('first site in front', async () => (await activeTab())?.id === siteTab.id, 5000);
  // The strip shows the tabs that fit (the active one always). The rest stay reachable from All tabs.
  await until('active site tab in the strip', () => M.eval(`!!document.querySelector('[data-browser-tab=${JSON.stringify(siteTab.id)}]')`), 5000);
  const before = (await activeTab()).id;
  const orderBefore = (await tabs()).map((t) => t.url);
  await M.eval(`document.querySelector('[data-browser-tab="${before}"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 1000, clientY: 150 }))`);
  await until('tab menu', () => M.eval(`!!document.querySelector('[role=menu]')`), 5000);
  const menuRows = await M.eval(`[...document.querySelectorAll('[role=menu] [role^=menuitem]')].map((m) => m.innerText.split('\\n')[0])`);
  const lastTab = (await tabs()).at(-1)?.id === before; // the menu leaves out a row that cannot work (nothing to the right of the last tab)
  check('4 the tab menu: Close tab, Close other tabs, Close tabs to the right (unless last), Close all tabs', [TAB_CLOSE.copy.close, TAB_CLOSE.copy.closeOthers, TAB_CLOSE.copy.closeAll, ...(lastTab ? [] : [TAB_CLOSE.copy.closeRight])].every((w) => menuRows.includes(w)) && menuRows.includes(TAB_CLOSE.copy.closeRight) !== lastTab, { menuRows, lastTab });
  await M.shot(join(OUT, '4-tab-menu.png'));
  await M.eval(`[...document.querySelectorAll('[role=menu] [role^=menuitem]')].find((m) => m.innerText.startsWith(${JSON.stringify(TAB_CLOSE.copy.closeOthers)})).click()`);
  await until('sites closed', async () => (await tabs()).length === 11, 5000).catch(() => {});
  const toastText = await M.eval(`[...document.querySelectorAll('[data-toast-region] [role=status]')].map((t) => t.innerText).join(' | ')`);
  const left = await tabs();
  check('4 Close other tabs closes the other sites only (reports stay) and says so with Undo', left.length === 11 && left.filter((t) => t.url.startsWith(SITE)).length === 1 && /Closed 3 tabs/.test(toastText) && /Undo/.test(toastText), { n: left.length, toastText });
  await M.eval(`[...document.querySelectorAll('[data-toast-region] button')].find((b) => b.innerText === 'Undo').click()`);
  await until('all back', async () => (await tabs()).length === 14, WAIT).catch(() => {});
  await until('back in place', async () => JSON.stringify((await tabs()).map((t) => t.url)) === JSON.stringify(orderBefore), 5000).catch(() => {});
  check('4 Undo brings every tab back and keeps you on yours', (await tabs()).length === 14 && (await activeTab())?.id === before, { n: (await tabs()).length, active: await activeTab() });
  check('4 ... each in its old place (IDX-659)', JSON.stringify((await tabs()).map((t) => t.url)) === JSON.stringify(orderBefore), { now: (await tabs()).map((t) => t.url.slice(-24)), was: orderBefore.map((u) => u.slice(-24)) });

  step('close all');
  await key('a', 'KeyA', 65, META | SHIFT);
  await until('picker', async () => !!(await picker()), 5000);
  await M.eval(`[...document.querySelectorAll('[data-testid=browser-tab-picker] button')].find((b) => b.innerText === 'Close all tabs').click()`);
  await until('none', async () => (await tabs()).length === 0, 5000).catch(() => {});
  // IDX-1433: Reports and Browser are separate panel tabs; with every tab closed the panel stays on Reports, so bring the Browser tab to the front to see its start page.
  await M.eval(`document.querySelector('button[data-panel-toggle="browser"]')?.click()`);
  await until('start page', () => M.eval(`!!document.querySelector('[data-testid=browser-start]')`), 5000).catch(() => null);
  check('5 Close all tabs: no tabs, the start page shows', (await tabs()).length === 0 && await M.eval(`!!document.querySelector('[data-testid=browser-start]')`), (await tabs()).length);
  await M.eval(`document.querySelector('[data-testid=browser-view]').click()`);
  await key('t', 'KeyT', 84, META | SHIFT);
  await until('reopened', async () => (await tabs()).length === 1, 5000).catch(() => {});
  check('5 Cmd+Shift+T reopens the newest closed tab', (await tabs()).length === 1, (await tabs()).map((t) => t.url));

  step('address');
  await open(fileUrl(files[4]));
  await M.eval(`document.activeElement?.blur()`); // the start page had put the caret in the address; the field shows the full address while focused
  await until('file shown', () => M.eval(`!!document.querySelector('[data-address-display]')`), WAIT);
  await sleep(600);
  const addr = await M.eval(`(() => { const d = document.querySelector('[data-address-display]'); const name = d.lastElementChild.lastElementChild; const r = d.getBoundingClientRect(), n = name.getBoundingClientRect(); return { text: d.innerText.replace(/\\s+/g, ' '), nameFits: n.right <= r.right + 1 && n.left >= r.left, panel: Math.round(document.querySelector('[data-testid=browser-view]').getBoundingClientRect().width), chips: [...new Set([...document.querySelectorAll('[data-address-tag]')].map((t) => t.dataset.addressTag))] }; })()`);
  check('6 a file address reads folder (relative to the project) + full file name at the side-by-side width', addr.text.includes('research/gpu-cost-ledger/') && addr.text.includes('report.html') && addr.nameFits && !addr.text.includes(proj.path), addr);
  check('6 no "Local file" word chip, only the page icon in the field', JSON.stringify(addr.chips) === JSON.stringify(['file']), addr.chips);
  await M.eval(`document.querySelector('button[aria-label="More browser actions"]')?.click()`);
  const attach = await M.eval(`([...document.querySelectorAll('[role=menuitem]')].find((el) => (el.innerText || '').includes('Attach page to chat'))?.innerText ?? '').replace(/\\s+/g, ' ').trim()`);
  check('6 Attach is in More, named in full', attach.startsWith('Attach page to chat'), attach);
  await M.shot(join(OUT, '6-address.png'));
  await M.eval(`(document.querySelector('[role=menu]') ?? document.activeElement)?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`); // close the More menu so it does not cover the strip
  await until('more menu closed', () => M.eval(`!document.querySelector('[role=menu]')`), 3000).catch(() => null);

  step('layout');
  // IDX-1247: Reports and the Browser are separate panel tabs (no Reports | Sites switch inside the browser any more).
  const showBrowser = () => M.eval(`(() => { const b = document.querySelector('button[data-panel-toggle="browser"]'); if (b && b.getAttribute('aria-pressed') !== 'true') b.click(); return !!b; })()`);
  await open(`${SITE}e`); await open(`${SITE}f`);
  await until('two sites', async () => (await tabs()).filter((t) => t.url.startsWith(SITE)).length >= 2, WAIT);
  await showBrowser();
  await until('sites for layout', async () => !/^file:/.test((await activeTab())?.url ?? 'file:'), 5000);
  // IDX-1516: the layout switch is a ticked row in the More menu (it used to be a button in front of the first tab).
  const sideRow = `[...document.querySelectorAll('[role=menu] [role=menuitemcheckbox]')].find((m) => m.innerText.startsWith(${JSON.stringify(BROWSER_LOAD.tabs.sideTabs)}))`;
  await M.eval(`[...document.querySelectorAll('button[aria-label="More browser actions"]')].find((b) => !b.closest('[hidden]'))?.click()`);
  await until('side tabs row', () => M.eval(`!!${sideRow}`), 5000).catch(async () => { await M.shot(join(OUT, '7-no-toggle.png')); console.log('no-toggle', await M.eval(`JSON.stringify({ panel: __idxTest.getState().rightPanel, rows: [...document.querySelectorAll('[role=menu] [role^=menuitem]')].map((m) => m.innerText.split('\\n')[0]) })`)); });
  await M.eval(`${sideRow}?.click()`);
  await until('side tabs', () => M.eval(`!!document.querySelector('[data-testid=browser-side-tabs]')`), 5000);
  // IDX-1502: the Reports pane keeps its own strip mounted and hidden; only a strip on screen counts.
  const side = await M.eval(`(() => ({ rows: [...document.querySelectorAll('[data-side-tab]')].length, strip: new Set([...document.querySelectorAll('[data-browser-tab]')].filter((t) => !t.closest('[hidden]')).map((t) => t.dataset.browserTab)).size }))()`);
  const siteCount = (await tabs()).filter((t) => !/^file:/.test(t.url)).length;
  check('7 site tabs down the side: every site listed, the strip holds none', side.rows === siteCount && siteCount >= 2 && side.strip === 0, { ...side, siteCount });
  await M.shot(join(OUT, '7-side-tabs.png'));
  const full = () => M.eval(`document.querySelector('[data-maximized]')?.getAttribute('data-maximized') ?? null`);
  let frontUrl = '';
  const pageKey = (key, code) => run.main.eval(`(() => { const { webContents } = process.mainModule.require('electron'); const w = webContents.getAllWebContents().find((w) => w.getURL() === ${JSON.stringify(frontUrl)}); w.emit('before-input-event', { preventDefault() {} }, { type: 'keyDown', key: ${JSON.stringify(key)}, code: ${JSON.stringify(code)}, meta: true, shift: true, alt: false, control: false }); return true; })()`);
  const front = (await activeTab()).id;
  frontUrl = (await activeTab()).url;
  await until('panel knows front', () => M.eval(`[...document.querySelectorAll('[role=tab][aria-selected=true]')].some((t) => t.dataset.tabId === ${JSON.stringify(front)})`), 5000).catch(() => {});
  await pageKey('J', 'KeyJ');
  await until('full width', async () => (await full()) === 'true', 5000).catch(() => {});
  check('7 Cmd+Shift+J with the page focused: the panel goes full width', (await full()) === 'true', await full());
  await M.shot(join(OUT, '7-full-width.png'));
  // Another project: its own layout (beside the chat, tabs on top).
  await M.eval(`window.idx.browser.open(${JSON.stringify(proj2.id)}, ${JSON.stringify(`${SITE}other`)})`);
  await openProjectById(proj2.id);
  await until('other project layout', async () => (await full()) !== 'true' && !(await M.eval(`!!document.querySelector('[data-testid=browser-side-tabs]')`)) ? true : null, 8000).catch(() => null);
  const two = { full: await full(), side: await M.eval(`!!document.querySelector('[data-testid=browser-side-tabs]')`) };
  await openProjectById(proj.id);
  await until('this project layout back', async () => (await full()) === 'true' && (await M.eval(`!!document.querySelector('[data-testid=browser-side-tabs]')`)) ? true : null, 8000).catch(() => null);
  const one = { full: await full(), side: await M.eval(`!!document.querySelector('[data-testid=browser-side-tabs]')`) };
  check('7 each project keeps its own layout: the other is beside the chat with tabs on top; back here, full width and side tabs', two.full !== 'true' && !two.side && one.full === 'true' && one.side, { two, one });
  await pageKey('J', 'KeyJ');
  await until('side by side', async () => (await full()) === 'false', 5000).catch(() => {});
  check('7 Cmd+Shift+J again: back beside the chat', (await full()) === 'false', await full());
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 600));
  if (run) log('app output tail:', run.output().slice(-1500));
} finally {
  stop();
  if (run) await run.close();
  site.close();
}
writeFileSync(join(OUT, 'browser-tabs-check.json'), JSON.stringify(list, null, 2));
const passed = list.filter((r) => r.ok).length;
log(`${passed}/${list.length} passed — results in ${OUT}`);
process.exit(passed === list.length && list.length > 0 ? 0 : 1);

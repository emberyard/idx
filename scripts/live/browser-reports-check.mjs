#!/usr/bin/env node
// IDX-658: the Browser panel's Reports list (local HTML reports) and Sites (the short tab row). Run before a release that touches the
// Browser panel, its tabs or the reports store.
//
//   pnpm build && scripts/live/live-lock.sh reports pnpm live:reports [outDir]
//
// Hidden scratch IDX Dev (fake driver, scratch data dir and HOME, CDP only, no real CLI, no sign-in, no spend). Three HTML reports are
// written into the scratch project (titles differ from file names, change times set apart), a loopback site is opened from a chat link,
// then the reports are opened in the panel the way a chat link opens them. Checks:
//   1 Sites: the tab row lists the site only; Reports N | Sites N.
//   2 Reports: the tab row is gone, the list names each file by its <title>, grouped by folder, newest change first.
//   3 a report already open: its row switches to its tab (no new tab); search filters.
//   4 the open report is rewritten on disk: a calm (info, never amber) dot shows within the poll; one click reloads it, the dot goes.
//   5 Sites from Reports goes back to the site tab; Remove from list keeps the file and closes its tab.
//   6 relaunch: the list is still there (browser-reports.json), per project.
// Pictures at 1440x900 and 2560x1440 (Dark and Light) go to outDir. Every wait is bounded; the run is capped by the stall watch.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer as createHttp } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import * as nav from './nav.mjs';
import { hold, hostRpc, launch, livePorts, log, openAllProjects, rendererFor, results, sleep, stallWatch, step, until } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-reports-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-reports-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector']);
const WAIT = 15000;
const { list, check } = results();

const PAGE = '<!doctype html><title>Dev server</title><body style="margin:0;background:#fff;font:16px system-ui">A site on localhost</body>';
const fixture = createHttp((_req, res) => { res.setHeader('content-type', 'text/html'); res.end(PAGE); });
await new Promise((r) => fixture.listen(0, '127.0.0.1', r));
const FIX = `http://127.0.0.1:${fixture.address().port}`;
const report = (title, body) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body style="font:15px system-ui;padding:24px"><h1>${title}</h1><p>${body}</p></body></html>`;

let run;
const stop = stallWatch(90000, async () => { if (run) await run.close(); });
try {
  step('seed');
  run = await launch(DIR, PORTS);
  let host = await hostRpc(DIR);
  const proj = await host.call('project.createSandbox', { asProject: true, name: 'reports' });
  host.close();
  await run.close();
  run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, WAIT);
  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const now = Date.now();
  db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at, transcript_mark)
    VALUES ('chat-rep', ?, 'personal', 'claude', 'reports chat', 'idle', NULL, ?, ?, ?, NULL)`).run(proj.id, now - 60_000, now - 60_000, now - 1000);
  db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run('u-1', 'chat-rep', 'user', JSON.stringify([{ type: 'text', text: 'open it' }]), now - 50_000);
  db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run('a-1', 'chat-rep', 'assistant', JSON.stringify([{ type: 'text', text: `See [the site](${FIX}/).` }]), now - 49_000);
  db.close();

  step('launch');
  run = await launch(DIR, PORTS);
  host = await hostRpc(DIR);
  await run.main.eval(`(() => { const { shell } = process.mainModule.require('electron'); shell.openExternal = async () => {}; return true; })()`);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0], WAIT);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:900})`);
  let M = await rendererFor(PORTS, first.id);
  await M.eval(`document.documentElement.dataset.theme = 'dark'`);
  await openAllProjects(M);
  const root = await until('project path', () => M.eval(`window.__idxTest.getState().projects[${JSON.stringify(proj.id)}]?.path ?? null`), WAIT);
  // Three reports: titles differ from file names; change times 3 h, 1 h and 2 min ago (newest first = swap, bench, cuts).
  const files = {
    swap: join(root, 'research', 'swap-test', 'report.html'),
    bench: join(root, 'research', 'l40s.html'),
    cuts: join(root, 'research', 'five-cuts.html'),
  };
  mkdirSync(join(root, 'research', 'swap-test'), { recursive: true });
  writeFileSync(files.swap, report('Swap test', 'First version.'));
  writeFileSync(files.bench, report('L40S bench', 'Throughput numbers.'));
  writeFileSync(files.cuts, report('Five cuts', 'Cut list.'));
  const ago = (ms) => new Date(Date.now() - ms);
  utimesSync(files.cuts, ago(3 * 3_600_000), ago(3 * 3_600_000));
  utimesSync(files.bench, ago(3_600_000), ago(3_600_000));
  utimesSync(files.swap, ago(120_000), ago(120_000));
  const url = (p) => pathToFileURL(p).href;

  // IDX-1433: no "This project" sidebar section any more; open the chat through the store (nav.mjs).
  await nav.chat(M, 'chat-rep', { projectId: proj.id });
  await until('chat open', () => M.eval(`document.querySelectorAll('[data-web-link]').length >= 1`), WAIT);
  await M.eval(`window.__idxTest.prefs.getState().update({ linkMode: 'panel' })`);
  await M.eval(`document.querySelector('[data-web-link]').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))`);
  const tabs = () => run.main.eval(`__idxWindows.browserState(${JSON.stringify(proj.id)}).tabs`);
  const reports = () => run.main.eval(`__idxWindows.browserReports(${JSON.stringify(proj.id)})`);
  await until('site tab', async () => (await tabs()).some((t) => t.url.startsWith(FIX) && !t.isLoading), WAIT);
  // IDX-1433 (ticket 1247): Sites and Reports are two panel tabs of their own (`[data-pane=browser]`, `[data-pane=reports]`), not a Sites | Reports radio.
  const paneOn = (kind) => M.eval(`!!document.querySelector('[data-pane=${kind}]')`);
  const stripTabs = () => M.eval(`[...document.querySelectorAll('[data-pane=browser] [role=tablist][aria-label="Browser tabs"] [role=tab]')].map((t) => t.textContent)`);

  step('sites');
  // IDX-1168: the browser view is its own chunk. The main-process tab can exist while the row is still empty.
  await until('Dev server in the tab row', async () => (await stripTabs()).includes('Dev server') ? true : null, WAIT);
  check('1 Sites: the tab row lists the site only', JSON.stringify(await stripTabs()) === JSON.stringify(['Dev server']), await stripTabs());
  check('1 Sites is the Browser tab; there is no Reports tab until a report exists', (await paneOn('browser')) === true && (await paneOn('reports')) === false, { browser: await paneOn('browser'), reports: await paneOn('reports') });
  await M.shot(join(OUT, '1-sites-1440-dark.png'));

  step('open reports');
  for (const k of ['cuts', 'bench', 'swap']) {
    await M.eval(`window.idx.browser.open(${JSON.stringify(proj.id)}, ${JSON.stringify(url(files[k]))})`);
    await sleep(300);
  }
  await until('three reports listed', async () => (await reports()).length === 3, WAIT);
  await until('reports pane', () => paneOn('reports'), WAIT);
  await until('report in front', async () => (await tabs()).find((t) => t.active)?.url === url(files.swap), WAIT);
  check('2 three reports and one site: the Reports tab opens with the report in front, the Browser tab keeps the site only', (await reports()).length === 3 && JSON.stringify(await stripTabs()) === JSON.stringify(['Dev server']), { reports: (await reports()).length, sites: await stripTabs() });
  check('2 the tab row is gone in Reports', (await M.eval(`(() => { const t = document.querySelector('[data-pane=reports] [role=tablist][aria-label="Browser tabs"]'); return !t || t.hidden || !!t.closest('[hidden]') || t.getClientRects().length === 0; })()`)) === true); // IDX-659: kept mounted, hidden on an ancestor
  // The default panel is narrow: the list starts folded to a rail. Open it.
  const folded = await M.eval(`document.querySelector('[data-testid=browser-reports]')?.hasAttribute('data-folded') ?? null`);
  check('2 at the default panel width the list starts as a thin rail', folded === true, folded);
  await M.eval(`document.querySelector('[data-testid=browser-reports] button[aria-label="Show reports list"]')?.click()`);
  await until('list open', () => M.eval(`!!document.querySelector('[role=list][aria-label=Reports]')`), WAIT);
  const listShape = () => M.eval(`[...document.querySelectorAll('[role=list][aria-label=Reports] [role=group]')].map((g) => ({ folder: g.getAttribute('aria-label'), rows: [...g.querySelectorAll('[role=listitem] [data-row-title]')].map((s) => s.textContent) }))`);
  const shape = await listShape();
  check('2 named by <title>, grouped by folder, newest change first', JSON.stringify(shape) === JSON.stringify([{ folder: 'research/swap-test', rows: ['Swap test'] }, { folder: 'research', rows: ['L40S bench', 'Five cuts'] }]), shape);
  check('2 the report in front is the highlighted row', (await M.eval(`document.querySelector('[role=list][aria-label=Reports] [data-active]')?.dataset.report`)) === files.swap);
  // Native page beside the list, not under it.
  const lay = await M.eval(`(() => { const l = document.querySelector('[data-testid=browser-reports]').getBoundingClientRect(); const h = document.querySelector('[data-testid=native-view-host]')?.getBoundingClientRect(); return h ? { listRight: l.right, hostLeft: h.left, hostWidth: h.width } : null; })()`);
  check('2 the page sits beside the list (no overlap)', !!lay && lay.hostLeft >= lay.listRight - 1 && lay.hostWidth > 150, lay);
  await sleep(600);
  await M.shot(join(OUT, '2-reports-1440-dark.png'));

  step('reuse');
  const before = (await tabs()).length;
  await M.eval(`[...document.querySelectorAll('[role=list][aria-label=Reports] [role=listitem]')].find((li) => li.querySelector('[data-row-title]')?.textContent.startsWith('Five cuts'))?.querySelector('button')?.click()`);
  await until('cuts in front', async () => (await tabs()).find((t) => t.active)?.url === url(files.cuts), WAIT);
  check('3 a report already open: its row switches to its tab (no new tab)', (await tabs()).length === before, { before, after: (await tabs()).length });
  await M.eval(`(() => { const i = document.querySelector('input[aria-label="Search reports"]'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, 'bench'); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await sleep(200);
  const searched = await listShape();
  check('3 search filters by name', JSON.stringify(searched) === JSON.stringify([{ folder: 'research', rows: ['L40S bench'] }]), searched);
  await M.eval(`(() => { const i = document.querySelector('input[aria-label="Search reports"]'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, ''); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);

  step('changed on disk');
  await M.eval(`[...document.querySelectorAll('[role=list][aria-label=Reports] [role=listitem]')].find((li) => li.querySelector('[data-row-title]')?.textContent.startsWith('Swap test'))?.querySelector('button')?.click()`);
  await until('swap in front', async () => (await tabs()).find((t) => t.active)?.url === url(files.swap), WAIT);
  await until('swap loaded', async () => { const t = (await tabs()).find((x) => x.active); return !!t?.loadedAt && !t.isLoading; }, WAIT);
  check('4 no dot before the file changes', (await M.eval(`document.querySelectorAll('[data-testid=report-changed]').length`)) === 0);
  await hold('the row stays clean while the watcher is armed', () => M.eval(`document.querySelectorAll('[data-testid=report-changed]').length === 0`), 1100);
  writeFileSync(files.swap, report('Swap test v2', 'Second version.'));
  const t0 = Date.now();
  await until('dot', () => M.eval(`!!document.querySelector('[data-testid=report-changed]')`), 8000).catch(() => {});
  const dotMs = Date.now() - t0;
  const dot = await M.eval(`(() => { const b = document.querySelector('[data-testid=report-changed]'); if (!b) return null; const s = b.querySelector('span'); const probe = document.createElement('span'); probe.style.backgroundColor = 'var(--idx-warning)'; document.body.append(probe); const amber = getComputedStyle(probe).backgroundColor; probe.remove(); return { cls: s.className, bg: getComputedStyle(s).backgroundColor, amber, row: b.closest('[role=listitem]').dataset.report }; })()`);
  check(`4 the changed report shows a dot within the poll (${dotMs} ms)`, !!dot && dot.row === files.swap, dot);
  check('4 the dot is calm: the foreground colour, never amber', !!dot && /bg-foreground/.test(dot.cls) && !!dot.amber && dot.amber !== 'rgba(0, 0, 0, 0)' && dot.bg !== dot.amber, dot);
  const title2 = await until('title updated', async () => { const s = await listShape(); return s.flatMap((g) => g.rows).includes('Swap test v2') ? s : null; }, 6000).catch(() => null);
  check('4 the list takes the new <title> from disk', !!title2, title2 ?? await listShape());
  await M.shot(join(OUT, '4-changed-dot-1440-dark.png'));
  const loadedBefore = (await tabs()).find((t) => t.active)?.loadedAt ?? 0;
  await M.eval(`document.querySelector('[data-testid=report-changed]').click()`);
  await until('reloaded', async () => ((await tabs()).find((t) => t.active)?.loadedAt ?? 0) > loadedBefore, WAIT).catch(() => {});
  check('4 one click reloads it (the tab loaded again)', ((await tabs()).find((t) => t.active)?.loadedAt ?? 0) > loadedBefore);
  await until('dot gone', () => M.eval(`!document.querySelector('[data-testid=report-changed]')`), 4000).catch(() => {});
  check('4 after the reload the dot is gone', (await M.eval(`document.querySelectorAll('[data-testid=report-changed]').length`)) === 0);
  check('4 the page shows the new version', ((await tabs()).find((t) => t.active)?.title ?? '') === 'Swap test v2', (await tabs()).find((t) => t.active)?.title);

  step('pictures');
  await M.eval(`document.documentElement.dataset.theme = 'light'`);
  await sleep(300);
  await M.shot(join(OUT, '5-reports-1440-light.png'));
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:2560,height:1440})`);
  await sleep(900);
  await M.shot(join(OUT, '5-reports-2560-light.png'));
  await M.eval(`document.documentElement.dataset.theme = 'dark'`);
  await sleep(300);
  await M.shot(join(OUT, '5-reports-2560-dark.png'));
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:900})`);
  await sleep(600);

  step('sites again, remove');
  await M.eval(`[...document.querySelectorAll('[data-pane=browser] [role=tablist][aria-label="Browser tabs"] [role=tab]')].find((x) => x.textContent.startsWith('Dev server'))?.click()`);
  await until('site in front', async () => (await tabs()).find((t) => t.active)?.url.startsWith(FIX), WAIT);
  check('5 Sites from Reports goes back to the site tab', JSON.stringify(await stripTabs()) === JSON.stringify(['Dev server']), await stripTabs());
  await M.eval(`[...document.querySelectorAll('[role=list][aria-label=Reports] [role=listitem]')].find((li) => li.querySelector('[data-row-title]')?.textContent.startsWith('L40S bench'))?.querySelector('button')?.click()`);
  await until('reports again', async () => /^file:/.test((await tabs()).find((t) => t.active)?.url ?? ''), WAIT);
  const nTabs = (await tabs()).length;
  await M.eval(`[...document.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === 'Remove from list: Five cuts')?.click()`);
  await until('removed', async () => (await reports()).length === 2, WAIT).catch(() => {});
  check('5 Remove from list: off the list, its tab closed, the file kept', (await reports()).length === 2 && (await tabs()).length === nTabs - 1 && existsSync(files.cuts), { reports: (await reports()).length, tabs: (await tabs()).length, nTabs });

  step('relaunch');
  host.close();
  await sleep(800); // the save is debounced
  await run.close();
  run = undefined;
  const saved = JSON.parse(readFileSync(join(DIR, 'data', 'browser-reports.json'), 'utf8'));
  check('6 saved per project in browser-reports.json', Array.isArray(saved[proj.id]) && saved[proj.id].length === 2, saved);
  await until('debug port free 2', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, WAIT);
  run = await launch(DIR, PORTS);
  const after = await until('restored', async () => { const r = await run.main.eval(`__idxWindows.browserReports(${JSON.stringify(proj.id)})`); return r.length ? r : null; }, WAIT).catch(() => []);
  check('6 after a relaunch the list is back (titles kept)', after.length === 2 && after.some((r) => r.title === 'Swap test v2'), after);
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 600));
  if (run) log('app output tail:', run.output().slice(-1500));
} finally {
  stop();
  if (run) await run.close();
  fixture.close();
}
writeFileSync(join(OUT, 'browser-reports-check.json'), JSON.stringify(list, null, 2));
const passed = list.filter((r) => r.ok).length;
log(`${passed}/${list.length} passed — results in ${OUT}`);
process.exit(passed === list.length && list.length > 0 ? 0 : 1);

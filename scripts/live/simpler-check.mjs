#!/usr/bin/env node
// Simpler IDX check (IDX-737 S0): live, hidden scratch IDX Dev, fake driver, CDP/RPC only. No real CLI, no sign-in, nothing on the
// screen, never the real data folder.
//
//   pnpm build && scripts/live/live-lock.sh simpler pnpm live:simpler [outDir] [--shots]
//
// Simpler IDX is finished (not a Labs row; there is no Off and no "Use the old layout"). The new look is always data-look=v2.
// In the real UI: the sidebar has no Watch list, no Your turn filter, no clock and no usage strip (the usage bar is always on); the chat row menu has
// Put away (no Snooze, Done with this, Come back to this, Mark as handled, Watch rows) and at most SIMPLER.maxMenuRows top rows; Put away >
// Until it replies asks the host with no time and folds the chat into ONE "N put away" row; Bring back returns it; a chat parked by the
// old layout is copied into Put away once; Settings shows SIMPLER.sections (10 groups). Shortcuts is its own section.
// Archive is a row on Data (Open the Archive), not a tab and not a top-level nav button. General + Chats show at most SIMPLER.maxVisibleRows rows before Advanced.
// labs.set off does not bring the old controls back.
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SIMPLER, PUT_AWAY } from '../../packages/protocol/src/config.ts';
import { hold, hostRpc, launch, log, rendererFor, results, sleep, until, openProject, livePorts } from './lib.mjs';
import { protocolModule } from './protocol-import.mjs';

const args = process.argv.slice(2);
const SHOTS = args.includes('--shots');
const OUT = args.find((a) => !a.startsWith('--')) ?? mkdtempSync(join(tmpdir(), 'idx-simpler-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-simpler-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();
const facts = {};

let run; let host; let M;
try {
  run = await launch(DIR, PORTS, { IDX_LIVE_PROJECT_TABS: '1' }); // IDX-955: project tabs are off by default (#737); this check drives the top strip
  host = await hostRpc(DIR);
  await until('host ready', () => host.call('host.ping', {}).then(() => true), 20000);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  M = await rendererFor(PORTS, first.id);
  await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement], [data-chat-row]')`), 30000);
  await M.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await M.eval(`[...document.querySelectorAll('[role=dialog] button')].find((b) => /^Skip for now/.test(b.innerText))?.click()`);
  const labIds = (await host.call('labs.get', {})).features.map((f) => f.id);
  check('finished: Simpler IDX is not a Labs row', !labIds.includes(SIMPLER.labId));
  check('new look is always data-look=v2', await M.eval(`document.documentElement.dataset.look === 'v2'`));

  const path = join(DIR, 'projects', 'simple');
  mkdirSync(path, { recursive: true });
  const project = await host.call('project.create', { path });
  await openProject(M, project.id);
  const chats = {};
  for (const name of ['a', 'b', 'c']) { chats[name] = await host.call('session.create', { projectId: project.id, kind: 'claude', profileId: 'personal', permissionMode: 'ask' }); await sleep(30); }
  // Ticket 1160: one open project has no tab strip. The sidebar checks below read This project.
  // IDX-1433: v5 (IDX-1259, b075d04261) lists a main window's chats under each project row of the projects tree; "This project" is drawn only in a
  // project's own window. The rows below are read under this project's row, unfolded once.
  const P = `[data-project-row="${project.id}"]`;
  await until('project in front', () => M.eval(`!!document.querySelector('${P}')`), 15000);
  await M.eval(`(() => { const r = document.querySelector('${P}'); if (r && !r.hasAttribute('data-expanded')) r.querySelector('[data-fold-chevron]')?.closest('button, a')?.click(); })()`);
  await until('chat rows', () => M.eval(`document.querySelectorAll('${P} [data-chat-row]').length === 3`), 20000);
  const shot = async (tag) => {
    if (!SHOTS) return;
    for (const [w, h] of [[1440, 900], [3840, 2160]]) {
      await M.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
      await sleep(400);
      await M.shot(join(OUT, `simpler-${tag}-${w}.png`));
    }
    await M.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  };

  // 1. The sidebar: no Watch list, no Your turn filter, no clock (even with their old switches on).
  await M.eval(`window.__idxTest.prefs.getState().update({ sidebarItems: { watch: true, turnFilter: true } })`);
  await sleep(400);
  facts.sidebar = await M.eval(`({ watch: !!document.querySelector('[data-watch-list]'), filter: !!document.querySelector('[data-turn-filter]'), clock: !!document.querySelector('[data-testid="time-button"]'), strip: !!document.querySelector('[aria-label=Sidebar] [data-testid=usage-strip]') })`); // IDX-1259: the topbar placement of the usage strip may exist; the sidebar has none
  await shot('1-sidebar');
  check('1 no Watch list, no Your turn filter, no sidebar clock, no usage strip', !facts.sidebar.watch && !facts.sidebar.filter && !facts.sidebar.clock && !facts.sidebar.strip, facts.sidebar);

  // 2. The chat row menu.
  const rowMenu = async (id) => {
    await M.eval(`(() => { const r = document.querySelector('[data-chat-row="${id}"] button'); const b = r.getBoundingClientRect(); r.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: b.left + 20, clientY: b.top + 8 })); })()`);
    await until('row menu', () => M.eval(`!!document.querySelector('[role=menu]')`), 5000);
  };
  const menuItems = () => M.eval(`[...document.querySelectorAll('[role=menu]')].at(-1) ? [...[...document.querySelectorAll('[role=menu]')].at(-1).querySelectorAll(':scope [role=menuitem]')].map((e) => e.innerText.replace(/\\s+/g, ' ').trim()) : []`);
  const clickItem = (re) => M.eval(`(() => { const e = [...document.querySelectorAll('[role=menu] [role=menuitem]')].find((x) => new RegExp(${JSON.stringify(re)}).test(x.innerText.trim())); e?.click(); return !!e; })()`);
  await rowMenu(chats.b.id);
  facts.menuTop = await menuItems();
  check(`2 at most ${SIMPLER.maxMenuRows} rows at the top of the chat menu`, facts.menuTop.length > 0 && facts.menuTop.length <= SIMPLER.maxMenuRows, facts.menuTop);
  // The plain Archive action is a top row; the put-away entry (same word) sits under More and opens choices (a chevron).
  const putAwayItem = `[...document.querySelectorAll('[role=menu] [role=menuitem]')].find((x) => !!x.querySelector('.lucide-chevron-right') && x.innerText.trim().startsWith(${JSON.stringify(PUT_AWAY.copy.menu)}))`;
  await clickItem('^More$');
  await until('Put away under More', () => M.eval(`!!(${putAwayItem})`), 5000);
  facts.menu = await menuItems();
  check('2 the row menu has Put away and none of Snooze, Done with this, Come back to this, Mark as handled, Snooze Watch alerts, Expect',
    facts.menu.some((t) => t.startsWith(PUT_AWAY.copy.menu)) && !facts.menu.some((t) => /^(Snooze|Done with this|Come back to this|Mark as handled|Expect this)/.test(t)), facts.menu);
  await shot('2-menu');
  await M.eval(`(${putAwayItem}).click()`);
  await until('put away choices', async () => (await M.eval(`[...document.querySelectorAll('[role=menu] [role=menuitem]')].map((e) => e.innerText.trim())`)).includes(PUT_AWAY.copy.untilReply), 5000);
  await clickItem(`^${PUT_AWAY.copy.untilReply}`);
  await until('snoozed on host', async () => (await host.call('snooze.list', {})).some((z) => z.sessionId === chats.b.id && z.wakeAt === null), 10000);
  await sleep(500);
  facts.fold = await M.eval(`document.querySelector('${P} [data-snoozed-chats]')?.innerText.replace(/\\s+/g, ' ').trim() ?? null`);
  facts.oldFolds = await M.eval(`document.querySelectorAll('${P} [data-snoozed-chats], ${P} [data-parked-chats]').length`);
  check('3 Put away > Until it replies: the host keeps it with no time; ONE "1 put away" row, no snoozed or parked rows', facts.fold === PUT_AWAY.copy.row(1) && facts.oldFolds === 0, facts);
  await M.eval(`document.querySelector('${P} [data-snoozed-chats]').click()`);
  await sleep(300);
  await shot('3-fold-open');
  await M.eval(`document.querySelector('[data-snooze-wake="${chats.b.id}"]').click()`);
  await until('brought back', async () => (await host.call('snooze.list', {})).length === 0, 10000);
  await sleep(400);
  facts.back = await M.eval(`({ rows: document.querySelectorAll('${P} [data-chat-row]').length, fold: !!document.querySelector('${P} [data-snoozed-chats]') })`);
  check('3 Bring back: listed again, no fold', facts.back.rows === 3 && !facts.back.fold, facts.back);

  // 4. A chat parked by the old layout is copied into Put away once (the old flag kept).
  await M.eval(`window.__idxTest.prefs.getState().update({ parked: { ${JSON.stringify(chats.c.id)}: Date.now() }, putAwayMigrated: null })`);
  const moved = await until('migrated', async () => (await host.call('snooze.list', {})).some((z) => z.sessionId === chats.c.id), 15000).catch(() => false);
  await until('migration flag written', () => M.eval(`window.__idxTest.prefs.getState().putAwayMigrated !== null`), 5000).catch(() => undefined); // the flag is set just after the last snooze.set returns
  facts.migrated = await M.eval(`({ done: window.__idxTest.prefs.getState().putAwayMigrated !== null, kept: Object.keys(window.__idxTest.prefs.getState().parked) })`);
  check('4 a parked chat becomes Put away once; the old flag is kept', !!moved && facts.migrated.done && facts.migrated.kept.includes(chats.c.id), facts.migrated);

  // 5. Settings sections (Labs is its own section, ticket 763), General + Chats within the row budget before Advanced.
  await M.eval(`window.__idxTest.actions.openSettings('general')`);
  await until('settings', () => M.eval(`!!document.querySelector('nav[aria-label=Settings]')`), 10000);
  facts.nav = await M.eval(`[...document.querySelectorAll('nav[aria-label=Settings] button')].map((b) => b.innerText.trim()).filter((t) => t && !/^Back to /.test(t) && t !== 'Advanced')`);
  const { SETTINGS_LOOK } = await protocolModule('config-settings-look'); // IDX-1433: plain import() cannot resolve its ./x.js neighbours
  facts.settingsChrome = await M.eval(`(() => { const b = document.querySelector('[data-testid=settings-back]'); const name = (b?.getAttribute('aria-label') || '').trim(); return { search: !!document.querySelector('[role=combobox][aria-label="Search settings"], [data-settings-search]'), back: name }; })()`);
  check('5 Settings lists the one list (SETTINGS_LOOK), with search and Back to Inbox', JSON.stringify(facts.nav) === JSON.stringify(SETTINGS_LOOK.items.filter((g) => !g.devOnly).map((g) => g.label)) && facts.settingsChrome.search && facts.settingsChrome.back === 'Back to Inbox', { nav: facts.nav, ...facts.settingsChrome });
  const visible = () => M.eval(`[...document.querySelectorAll('[data-settings-row]')].filter((r) => !r.closest('[data-advanced-rows]')).length`);
  facts.rowsGeneral = await visible();
  await shot('5-settings-general');
  await M.eval(`window.__idxTest.actions.openSettings('chats')`);
  await sleep(500);
  facts.rowsChats = await visible();
  await shot('5-settings-chats');
  check(`5 General + Chats show at most ${SIMPLER.maxVisibleRows} rows before Advanced`, facts.rowsGeneral + facts.rowsChats <= SIMPLER.maxVisibleRows && facts.rowsChats > 0, { general: facts.rowsGeneral, chats: facts.rowsChats });
  const tabLabels = async (section) => {
    await M.eval(`window.__idxTest.actions.openSettings(${JSON.stringify(section)})`);
    await sleep(400);
    return M.eval(`[...document.querySelectorAll('[data-settings-layout] [role=tablist][aria-label] [role=tab]')].map((t) => t.innerText.trim())`);
  };
  facts.dataTabs = await tabLabels('data');
  check('5 Keyboard is one of the ten Settings entries', facts.nav.includes('Keyboard') && !facts.nav.includes('Shortcuts'), facts.nav);
  facts.archiveCopy = await M.eval(`(document.querySelector('[data-settings-layout]')?.innerText ?? '').replace(/\\s+/g, ' ')`);
  check('5 Archive is not a Settings tab or a top-level entry; Data points at Projects > Archived', !facts.dataTabs.includes('Archive') && !facts.nav.includes('Archive') && /Projects > Archived/.test(facts.archiveCopy), { tabs: facts.dataTabs, copy: facts.archiveCopy.slice(0, 400) });

  // 6. No way back. labs.set off does not restore the old controls.
  await M.eval(`window.__idxTest.actions.openSettings('general')`);
  await until('general settings', () => M.eval(`!!document.querySelector('[data-settings-layout], [role=tab]')`), 4000);
  check('6 "Use the old layout" is gone', await M.eval(`!document.querySelector('[data-simpler-way-back]')`));
  await host.call('labs.set', { id: SIMPLER.labId, state: 'off' });
  await M.eval(`window.__idxTest.actions.closeSettings()`);
  check('6 labs.set off keeps the simpler layout (no clock, data-look stays v2)', await hold('simpler layout stays', () => M.eval(`!document.querySelector('[data-testid="time-button"]') && document.documentElement.dataset.look === 'v2'`), 600));
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 600));
  if (run) log('app output tail:', run.output().slice(-1500));
} finally {
  host?.close();
  if (run) await run.close();
}
writeFileSync(join(OUT, 'simpler-check.json'), JSON.stringify({ list, facts }, null, 2));
const passed = list.filter((r) => r.ok).length;
log(`${passed}/${list.length} passed — results in ${OUT}`);
process.exit(passed === list.length && list.length > 0 ? 0 : 1);

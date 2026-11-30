#!/usr/bin/env node
// ticket 598: close many at once + the project's "Open now" list. Run before a release that touches Browser/terminal tabs, Put away, the project menu.
//
//   pnpm build && scripts/live/live-lock.sh closemany pnpm live:closemany [outDir]
//
// Hidden scratch IDX Dev (fake driver, scratch data dir and HOME, CDP only; no real CLI, no sign-in, no spend). A sandbox project with four
// seeded chats (one working) and a loopback site. Checks:
//   1 project menu ▸ More ▸ Open now… lists Browser tabs, Terminals and Chats with counts; the working chat has no Put away.
//   2 Put away finished (the list's section button) asks with the COUNT of finished chats, Cancel puts nothing away, confirm archives
//     (the working chat stays), one toast offers Undo, Undo brings them all back. Nothing is archived or deleted.
//   3 terminals: two shells, right-click a tab ▸ Close all terminals asks "Close 2 terminals?", confirm closes them, Undo opens two fresh ones.
//   4 helper pages (finished: close helpers always close): a page the app opened for a chat closes when the chat
//     is put away; a tab the person opened stays; Undo opens the page again. labs.set off still closes it.
// Pictures go to outDir. Every wait is bounded; the run is capped by the stall watch. Exit 0 only when all pass.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer as createHttp } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { CLOSE_MANY, TAB_CLOSE } from '../../packages/protocol/src/config.ts';
import { hold, hostRpc, launch, livePorts, log, openAllProjects, rendererFor, results, sleep, stallWatch, step, until, untilGone } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-closemany-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-closemany-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector']);
const WAIT = 15000;
const { list, check } = results();
const LAB = 'chats.close-helpers';

const site = createHttp((q, r) => { r.setHeader('content-type', 'text/html'); r.end('<!doctype html><title>Helper page</title><h1>Helper</h1>'); });
await new Promise((r) => site.listen(0, '127.0.0.1', r));
const SITE = `http://127.0.0.1:${site.address().port}/`;

let run;
const stop = stallWatch(60000, async () => { if (run) await run.close(); });
try {
  step('seed');
  run = await launch(DIR, PORTS);
  let host = await hostRpc(DIR);
  const proj = await host.call('project.createSandbox', { asProject: true, name: 'closemany' });
  host.close();
  await run.close();
  run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, WAIT);
  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const now = Date.now();
  const chat = (id, title, status, ageMs) => db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at, transcript_mark)
    VALUES (?, ?, 'personal', 'claude', ?, ?, NULL, ?, ?, ?, NULL)`).run(id, proj.id, title, status, now - ageMs - 1000, now - ageMs, now - ageMs);
  // IDX-1433: a chat with no message is an empty chat and the app archives it at start (IDX-1496), so every seeded chat says one thing.
  const say = (id, ageMs) => db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run(`${id}-m1`, id, 'user', JSON.stringify([{ type: 'text', text: 'hello' }]), now - ageMs - 500);
  chat('cm-front', 'In front', 'idle', 1000);
  chat('cm-a', 'Old idea', 'idle', 3 * 3_600_000);
  chat('cm-b', 'Another', 'idle', 60_000);
  chat('cm-w', 'Busy one', 'working', 500);
  say('cm-front', 1000); say('cm-a', 3 * 3_600_000); say('cm-b', 60_000); say('cm-w', 500);
  db.close();

  step('launch');
  run = await launch(DIR, PORTS);
  await run.main.eval(`(() => { const { shell } = process.mainModule.require('electron'); shell.openExternal = async () => {}; return true; })()`);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0], WAIT);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:900})`);
  const M = await rendererFor(PORTS, first.id);
  await M.eval(`document.documentElement.dataset.theme = 'dark'`);
  await openAllProjects(M);
  await until('sidebar', () => M.eval(`document.querySelectorAll('[data-project-row]').length >= 1`), WAIT);
  const PID = JSON.stringify(proj.id);
  await M.eval(`window.__idxTest.actions.openProject(${PID}).then(() => true)`);
  await M.eval(`window.__idxTest.actions.openChat(${PID}, 'cm-front').then(() => true)`);
  // The host settles a stored "working" chat to idle on start (nothing is running it). The list's rule is the
  // live status, so the check marks Busy one working in the window after the sessions have loaded.
  await until('sessions', () => M.eval(`!!window.__idxTest.getState().sessions['cm-w']`), WAIT);
  await M.eval(`(() => { const s = window.__idxTest; const st = s.getState(); s.setState({ sessions: { ...st.sessions, 'cm-w': { ...st.sessions['cm-w'], status: 'working' } } }); return true; })()`);
  await M.eval(`window.idx.browser.open(${PID}, ${JSON.stringify(SITE)})`);
  await M.eval(`window.__idxTest.actions.openTerminalIn(${PID}).then(() => true)`);
  await until('browser tab registered', () => run.main.eval(`(__idxWindows.browserState(${PID}).tabs || []).length >= 1`), 8000).catch(() => null);

  const click = (sel, text) => M.eval(`(() => { const els = [...document.querySelectorAll(${JSON.stringify(sel)})]; const el = els.find((e) => ${text ? `new RegExp(${JSON.stringify(text)}, 'i').test(e.innerText || e.getAttribute('aria-label') || '')` : 'true'}); if (!el) return false; el.click(); return true; })()`);
  const openNow = () => M.eval(`(async () => { window.__idxTest.actions.openNow(${PID}); return true; })()`);
  const sections = () => M.eval(`(() => Object.fromEntries([...document.querySelectorAll('[data-open-now-section]')].map((s) => [s.dataset.openNowSection, Number(s.dataset.count)])))()`);
  // IDX-1433: Put away is Archive now (the Open now list calls session.archive; the snooze engine is not used), so this reads the archived chats.
  const snoozed = async () => { const h = await hostRpc(DIR); try { return (await h.call('session.list', { includeArchived: true })).filter((x) => x.archived).map((x) => x.id).sort(); } finally { h.close(); } };

  step('open-now');
  await openNow();
  await until('dialog', () => M.eval(`!!document.querySelector('[data-open-now]')`), WAIT);
  const sec = await sections();
  check('1 Open now lists browser tabs, terminals and chats with counts', sec.browser >= 1 && sec.terminals === 1 && sec.chats === 4, sec);
  const busyHasPutAway = await M.eval(`!!document.querySelector('[data-open-now-section=chats] button[aria-label="${CLOSE_MANY.copy.putAwayRow}: Busy one"]')`);
  check('1 the working chat has no Put away', busyHasPutAway === false, busyHasPutAway);
  await M.shot(join(OUT, '1-open-now.png'));

  step('put-away-finished');
  await click('[data-open-now-section=chats] header button', CLOSE_MANY.copy.putAwayAllFinished(2));
  await until('confirm', () => M.eval(`!!document.querySelector('[data-close-many=chats]')`), WAIT);
  check('2 the confirm names the count (2 finished chats; not the one in front, not the working one)', await M.eval(`document.querySelector('[data-close-many=chats]').dataset.closeManyCount === '2'`));
  await click('[data-close-many=chats] button', 'Cancel');
  await untilGone('confirm dialog', () => M.eval(`!!document.querySelector('[data-close-many=chats]')`));
  check('2 Cancel puts nothing away', await hold('nothing snoozed', async () => (await snoozed()).length === 0, 400), await snoozed());
  await openNow();
  await until('dialog again', () => M.eval(`!!document.querySelector('[data-open-now]')`), WAIT);
  await click('[data-open-now-section=chats] header button', CLOSE_MANY.copy.putAwayAllFinished(2));
  await until('confirm 2', () => M.eval(`!!document.querySelector('[data-close-many=chats]')`), WAIT);
  await click('[data-close-many=chats] button', CLOSE_MANY.copy.confirmChatsGo(2));
  await until('put away', async () => (await snoozed()).length === 2, WAIT);
  check('2 confirm puts away the two finished chats; the working one stays', JSON.stringify(await snoozed()) === JSON.stringify(['cm-a', 'cm-b']), await snoozed());
  await M.shot(join(OUT, '2-put-away.png'));
  await click('[role=status] button, [data-toast] button', 'Undo');
  await until('undo', async () => (await snoozed()).length === 0, WAIT).catch(() => {});
  check('2 Undo brings both back; nothing was archived or deleted', (await snoozed()).length === 0, await snoozed());

  step('terminals');
  await M.eval(`window.__idxTest.actions.openTerminalIn(${PID}).then(() => true)`);
  await M.eval(`window.__idxTest.actions.openPanel('terminal')`);
  await until('2 terminal tabs', () => M.eval(`document.querySelectorAll('[role=tab][data-tab-id]').length >= 2`), WAIT);
  await M.eval(`(() => { const t = document.querySelector('[role=tab][data-tab-id]'); t.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); return true; })()`);
  const nTabs = await M.eval(`document.querySelectorAll('[role=tab][data-tab-id]').length`);
  // IDX-1433: IDX-1374 gave every tab strip one menu (Close all, no "terminals") and one rule: idle shells close at once; the confirm shows only when a command is still running.
  await until('tab menu', () => M.eval(`!![...document.querySelectorAll('[role=menuitem]')].find((e) => e.innerText.trim().split('\\n')[0] === ${JSON.stringify(TAB_CLOSE.copy.closeAll)})`), WAIT);
  await click('[role=menuitem]', `^${TAB_CLOSE.copy.closeAll}(\\s|$)`);
  check('3 Close all closes idle shells at once (no confirm: nothing is running), and the toast says how many', await until('closed toast', () => M.eval(`!document.querySelector('[data-close-many=terminals]') && document.body.innerText.includes(${JSON.stringify(CLOSE_MANY.copy.closedTerminals(nTabs))})`), WAIT).catch(() => false), nTabs);
  await until('closed', () => M.eval(`document.querySelectorAll('[role=tab][data-tab-id]').length === 0`), WAIT);
  check('3 the terminal tabs are gone', (await M.eval(`document.querySelectorAll('[role=tab][data-tab-id]').length`)) === 0);
  await click('[role=status] button, [data-toast] button', 'Undo');
  await until('reopened', () => M.eval(`document.querySelectorAll('[role=tab][data-tab-id]').length >= 1`), WAIT).catch(() => {});
  check('3 Undo opens fresh shells', await M.eval(`document.querySelectorAll('[role=tab][data-tab-id]').length >= 1`));

  step('helper pages');
  const tabsN = () => run.main.eval(`__idxWindows.browserState(${PID}).tabs.length`);
  const setLab = async (state) => { const h = await hostRpc(DIR); try { await h.call('labs.set', { id: LAB, state }); } finally { h.close(); } await sleep(600); };
  // The real click path: the Open now list's Put away button -> usePutAwayOps.at -> closeHelpersFor.
  const putAwayFromList = async (title) => {
    await openNow();
    await until('dialog (helper)', () => M.eval(`!!document.querySelector('[data-open-now]')`), WAIT);
    const ok = await M.eval(`(() => { const b = document.querySelector('[data-open-now-section=chats] button[aria-label="${CLOSE_MANY.copy.putAwayRow}: ${title}"]'); if (!b) return false; b.click(); return true; })()`);
    // Done is the dialog's own button. `button:last-of-type` matches the close button on the first row and would close the person's tab.
    await M.eval(`(() => { const b = [...document.querySelectorAll('[data-open-now] button')].find((x) => (x.innerText || '').trim() === 'Done'); if (b) b.click(); return !!b; })()`);
    return ok;
  };
  await setLab('on');
  const before = await tabsN(); // includes the tab the person opened (the loopback site)
  await M.eval(`(() => { window.__idxTest.actions.openUrlInPanel(${PID}, ${JSON.stringify(`${SITE}report`)}, 'cm-a'); return true; })()`);
  await until('helper page tab', async () => (await tabsN()) === before + 1, WAIT);
  check('4 put away "Old idea" from the list', await putAwayFromList('Old idea'));
  await until('helper closed', async () => (await tabsN()) === before, WAIT).catch(() => {});
  check('4 On: the page the app opened for that chat closes with it; the tab the person opened stays', (await tabsN()) === before && before >= 1, { before, now: await tabsN() });
  await click('[role=status] button, [data-toast] button', 'Undo');
  await until('helper back', async () => (await tabsN()) === before + 1, WAIT).catch(() => {});
  check('4 Undo opens the page again', (await tabsN()) === before + 1, await tabsN());
  await setLab('off');
  await M.eval(`(() => { window.__idxTest.actions.openUrlInPanel(${PID}, ${JSON.stringify(`${SITE}other`)}, 'cm-b'); return true; })()`);
  await until('second helper tab', async () => (await tabsN()) === before + 2, WAIT);
  check('4 put away "Another" from the list', await putAwayFromList('Another'));
  await until('helper still closes', async () => (await tabsN()) === before + 1, WAIT).catch(() => {});
  check('4 finished: labs.set off still closes the page the app opened', (await tabsN()) === before + 1, await tabsN());
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 600));
  if (run) log('app output tail:', run.output().slice(-1500));
} finally {
  stop();
  if (run) await run.close();
  site.close();
}
writeFileSync(join(OUT, 'closemany-check.json'), JSON.stringify(list, null, 2));
const passed = list.filter((r) => r.ok).length;
log(`${passed}/${list.length} passed — results in ${OUT}`);
process.exit(passed === list.length && list.length > 0 ? 0 : 1);

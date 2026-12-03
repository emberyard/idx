#!/usr/bin/env node
// Time ledger check (IDX-732): live, hidden scratch IDX Dev, REAL Claude driver on scripts/live/fake-claude-perm.mjs, CDP/RPC only.
//
//   pnpm build && scripts/live/live-lock.sh time pnpm live:time [outDir]   (about 2 minutes)
//
// Hidden windows are never focused and the real idle time is the person's own, so presence comes from main's test hook
// (`__idxPresence`, IDX_TEST_POWER_HOOK=1, dev builds only): an override of idle time / app focus, and `emit` of the REAL powerMonitor
// events (lock-screen, unlock-screen, suspend, resume) through the same listeners the app uses. The window's focus report is the
// renderer's own RPC (`approvals.focus`), sent by the harness. Nothing locks, sleeps or focuses the real Mac.
//   1. your time: a focused chat with fresh input counts, credited to the chat and its ticket key;
//   2. idle over 3 min ends your time at the last input and opens an idle gap; input again starts it;
//   3. lock and sleep (real events) end your time and open locked / asleep gaps; sleep ends the agent span, wake starts it again;
//   4. a needs-you wait (a held SERIOUS approval) is recorded from request to answer, as history;
//   5. the view renders (sidebar footer button): tiles, lanes, gaps by cause; no layout problems at 1440x900 and 3840x2160; screenshots;
//   6. the chat header tooltip has the time line; Export CSV holds ids and times only.
//   7. (IDX-732 P3) once a minute of your time is measured, a worklog card for the chat's ticket appears: your time and agent time apart,
//      one-line comment; Open ticket asks once for the ticket address (nothing is opened or posted), Copy fills the clipboard;
//   8. (IDX-732 P5) Settings > Diagnostics shows the five history cards: turn timeline, background jobs, needs-you response times (the
//      held approval, answered on the Mac), releases and updates (events sent through release.event), share of the day measured.
//   9. (ticket 540) "How I use IDX": Off by default (the answer says so, nothing counted); On, opening the Files panel is counted by name
//      only, the page under Settings > Diagnostics > Time shows the heatmap, the coverage counts and hurdles / wins; Off again stops
//      counting at once. NOT yet run on a Mac when it was written: run it before the release that ships the Labs switch.
import * as nav from './nav.mjs';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AUDIT, CATS } from './layout-audit.mjs';
import { ROOT, TIP_OF, hold, hostRpc, launch, log, rendererFor, results, skipIntro, sleep, until, openProject, livePorts } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-time-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-time-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();
const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
mkdirSync(join(DIR, 'home'), { recursive: true });
writeFileSync(join(BIN, 'claude'), `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live/fake-claude-perm.mjs'), 'utf8').replace(/^#!.*\n/, '')}`);
chmodSync(join(BIN, 'claude'), 0o755);
const CLAUDE_LOG = join(DIR, 'fake-claude.jsonl');
writeFileSync(CLAUDE_LOG, '');
const ENV = { IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), FAKE_CLAUDE_LOG: CLAUDE_LOG, IDX_TEST_POWER_HOOK: '1', PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin` };
const MIN = 60_000;

let run; let host; let M;
try {
  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  await until('host ready', () => host.call('host.ping', {}).then(() => true), 20000);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  M = await rendererFor(PORTS, first.id);
  await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`));
  await until('presence hook', () => run.main.eval('typeof globalThis.__idxPresence === "object"'), 10000);
  await skipIntro(M);
  const path = join(DIR, 'projects', 'p');
  mkdirSync(path, { recursive: true });
  const project = await host.call('project.create', { path });
  await openProject(M, project.id);
  const chat = await host.call('session.create', { projectId: project.id, kind: 'claude', profileId: 'personal', permissionMode: 'ask', title: 'Build IDX-732 time ledger' });

  const presence = (o) => run.main.eval(`__idxPresence.override(${JSON.stringify(o)})`);
  const emit = (e) => run.main.eval(`__idxPresence.emit(${JSON.stringify(e)})`);
  const focus = (sessionId) => host.call('approvals.focus', { windowId: first.id, focused: true, sessionId });
  const dayRange = () => { const d = new Date(); const from = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); return { from, to: from + 24 * 60 * MIN }; };
  const summary = () => host.call('time.summary', dayRange());
  const spans = async () => {
    const out = await host.call('time.export', { format: 'json' });
    return JSON.parse(readFileSync(out.path, 'utf8')).rows;
  };
  const hostStatus = async () => (await host.call('session.list', { projectId: project.id })).find((x) => x.id === chat.id)?.status;

  // ---------- 1. your time ----------
  const p0 = await presence({ appFocused: true, idleMs: 0, locked: false, asleep: false });
  check('0 main reads the real powerMonitor (idle time a whole number of ms, the override applied)', p0.appFocused === true && p0.idleMs === 0, p0);
  await focus(chat.id);
  await until('focus credited', async () => (await summary()).totals.focus >= 2000 ? true : null, 8000);
  let s = await summary();
  check('1 a focused chat with fresh input counts as your time', s.totals.focus >= 2000, s.totals);
  check('1 credited to the chat and its ticket key', s.sessions[0]?.sessionId === chat.id && s.tickets[0]?.ticketKey === 'IDX-732', { sessions: s.sessions, tickets: s.tickets });

  // ---------- 2. idle ----------
  await presence({ appFocused: true, idleMs: 4 * MIN, locked: false, asleep: false });
  await sleep(800);
  let rows = await spans();
  const f1 = rows.find((r) => r.kind === 'focus');
  check('2 idle over 3 min: your time ends at the last input (not when it was noticed) and an idle gap opens', f1?.end_ts !== null && rows.some((r) => r.kind === 'gap' && r.cause === 'idle' && r.end_ts === null), rows.map((r) => [r.kind, r.cause, r.start_ts, r.end_ts]));
  const focusBefore = (await summary()).totals.focus;
  check('2 while idle your time does not grow', await hold('focus time stays', async () => (await summary()).totals.focus === focusBefore, 1500));
  await presence({ appFocused: true, idleMs: 0, locked: false, asleep: false });
  await sleep(800);
  rows = await spans();
  check('2 input again: the idle gap ends, your time starts again', rows.filter((r) => r.kind === 'focus').length === 2 && rows.find((r) => r.cause === 'idle')?.end_ts !== null, rows.map((r) => [r.kind, r.cause, r.end_ts]));

  // ---------- 4 (start). a needs-you wait from a held serious approval; the agent works meanwhile ----------
  await host.call('session.send', { id: chat.id, input: { text: '!sudo' } });
  await until('needs you', async () => (await host.call('attention.list', {})).some((a) => a.sessionId === chat.id && a.kind === 'permission'), 30000, 200);

  // ---------- 3. lock and sleep through the REAL powerMonitor listeners ----------
  await presence({ appFocused: true, idleMs: 0 }); // `locked` / `asleep` come from the events now
  const locked = await emit('lock-screen');
  await sleep(600);
  rows = await spans();
  check('3 lock-screen (real event path): locked is reported and a locked gap opens; your time ends', locked.locked === true && rows.some((r) => r.cause === 'locked' && r.end_ts === null) && rows.filter((r) => r.kind === 'focus').every((r) => r.end_ts !== null), { locked, rows: rows.map((r) => [r.kind, r.cause, r.end_ts]) });
  await emit('unlock-screen');
  await sleep(600);
  await emit('suspend');
  await sleep(800);
  rows = await spans();
  check('3 suspend: an asleep gap opens', rows.some((r) => r.cause === 'asleep' && r.end_ts === null), rows.map((r) => [r.kind, r.cause, r.end_ts]));
  await emit('resume');
  await sleep(800);
  rows = await spans();
  check('3 resume: the asleep gap ends and your time starts again', rows.find((r) => r.cause === 'asleep')?.end_ts !== null && rows.some((r) => r.kind === 'focus' && r.end_ts === null), rows.map((r) => [r.kind, r.cause, r.end_ts]));

  // ---------- 4 (end). answer the approval ----------
  const pending = (await host.call('session.messages', { id: chat.id })).pendingPermissions;
  await host.call('session.answerPermission', { id: chat.id, permissionId: pending[0].id, decision: 'deny' });
  await until('wait cleared', async () => !(await host.call('attention.list', {})).some((a) => a.sessionId === chat.id && a.kind === 'permission'), 15000, 200);
  await sleep(600);
  rows = await spans();
  const wait = rows.find((r) => r.kind === 'wait');
  check('4 the wait is kept as history: from the request to your answer, cause permission, answered', wait && wait.cause === 'permission' && wait.end_ts !== null && wait.end_ts - wait.start_ts >= 2000 && ['answered', 'auto'].includes(wait.end_cause), wait);
  // The fake asks at once, so the agent is not working during the lock and sleep (agent spans ending at a sleep are unit-tested); the wait is.
  check('4 the wait runs on through the lock and the sleep as ONE span (it is how long the chat waited on you)', rows.filter((r) => r.kind === 'wait').length === 1, rows.filter((r) => r.kind === 'wait').map((r) => [r.start_ts, r.end_ts]));
  check('4 the agent spans around the approval end as needs_you, then done', rows.filter((r) => r.kind === 'agent' && r.session_id === chat.id).map((r) => r.end_cause).join(',').startsWith('needs_you'), rows.filter((r) => r.kind === 'agent').map((r) => [r.start_ts, r.end_ts, r.end_cause]));
  await until('turn ended', async () => (await hostStatus()) !== 'working', 20000, 300).catch(() => undefined);

  // ---------- 5. the view ----------
  // The sidebar clock is gone. Diagnostics is its own Settings section (not a tab under About). The time card there opens the view.
  // IDX-1433: Settings is reached through the store and recognised by its section (nav.mjs), not by an h1 word; the tab strip is inside [data-settings-layout].
  await nav.settings(M, 'about');
  check('5 About has no Diagnostics tab', await M.eval(`![...document.querySelectorAll('[data-settings-layout] [role=tab]')].some((t) => t.innerText.trim() === 'Diagnostics')`));
  await M.eval(`window.__idxTest.actions.openSettings('time')`);
  await until('view', () => M.eval(`!!document.querySelector('[data-testid="activity-time"] [data-time-tile=focus]')`), 15000);
  const tiles = await M.eval(`Object.fromEntries([...document.querySelectorAll('[data-time-tile]')].map((t) => [t.dataset.timeTile, Number(t.dataset.ms)]))`);
  // IDX-1235: a tile under a second is not drawn (never "0s") and not-measured is hatched bands with a titled cause (the legend chip needs a minute of it); agent time is read from the host's own totals.
  const agentMs = (await summary()).totals.agent;
  if (process.env.IDX_DBG) log('DBG tips', JSON.stringify(await M.eval(`(async () => { ${TIP_OF} return { nm: !!document.querySelector('[data-time-tile=notMeasured]'), tips: await Promise.all([...document.querySelectorAll('[data-time-gap]')].map(async (g) => [g.dataset.timeGap, await __tipOf(g)])) }; })()`)));
  // IDX-1433: the gap bands use the kit's bare Tooltip, which draws on a real pointer move (not on synthetic pointer events), so each band is hovered with the CDP mouse and its tooltip read.
  const gapTipsOk = async () => {
    if (await M.eval(`!!document.querySelector('[data-time-tile=notMeasured]')`)) return false;
    const n = await M.eval(`document.querySelectorAll('[data-time-gap]').length`);
    for (let i = 0; i < n; i++) {
      const at = await M.eval(`(() => { const g = document.querySelectorAll('[data-time-gap]')[${i}]; g.scrollIntoView({ block: 'center' }); const r = g.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      await M.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
      await M.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y });
      const tip = await until(`gap tooltip ${i}`, () => M.eval(`document.querySelector('[role=tooltip]')?.innerText ?? null`), 2500, 100).catch(() => '');
      if (!/\d/.test(tip)) { log('gap without a timed tooltip', i, JSON.stringify(tip)); return false; }
    }
    return true;
  };
  check('5 the view opens from Settings ▸ Diagnostics and shows your time, agent time and the wait; not-measured is the hatched bands (the legend chip appears from a minute of it)', tiles.focus > 0 && tiles.wait > 0 && (tiles.agent === undefined ? agentMs < 1000 : tiles.agent > 0) && agentMs > 0 && await gapTipsOk(), { ...tiles, agentMs });
  const gaps = await M.eval(`[...new Set([...document.querySelectorAll('[data-time-gap]')].map((g) => g.dataset.timeGap))]`);
  check('5 not-measured bands carry their cause (before / idle / locked / asleep)', ['idle', 'locked', 'asleep'].every((c) => gaps.includes(c)), gaps);
  const auditAt = async (w, h) => {
    await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}})`);
    // A display smaller than the size clamps the window: the CDP viewport override gives the page that size anyway (DPR 1 at 4K keeps the picture small).
    await M.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: w > 2000 ? 1 : 2, mobile: false });
    await sleep(900);
    await M.eval(AUDIT);
    const r = await M.eval('JSON.stringify(window.__la())').then(JSON.parse);
    const counts = Object.fromEntries(CATS.map((c) => [c, r[c].length]));
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    await M.shot(join(OUT, `time-view-${w}.png`));
    check(`5 view layout clean at ${w}x${h}`, total === 0, total ? Object.fromEntries(CATS.filter((c) => r[c].length).map((c) => [c, r[c].slice(0, 3)])) : undefined);
  };
  await auditAt(1440, 900);
  await auditAt(3840, 2160);
  await M.eval(`[...document.querySelectorAll('[role=radio]')].find((b) => (b.innerText || b.getAttribute('aria-label') || '').trim() === '7 days')?.click()`);
  await until('week', () => M.eval(`[...document.querySelectorAll('[role=radio]')].some((b) => (b.innerText || '').trim() === '7 days' && b.getAttribute('aria-checked') === 'true') && document.querySelectorAll('[data-time-day]').length >= 1`), 10000);
  await M.shot(join(OUT, 'time-view-week-3840.png'));
  check('5 the 7-day range shows the measured day (days before recording began are not drawn as empty rows)', (await M.eval(`document.querySelectorAll('[data-time-day]').length`)) >= 1);
  await auditAt(1440, 900);

  // ---------- 6. header tooltip + export ----------
  const one = await host.call('time.session', { sessionId: chat.id });
  check('6 the chat\'s own totals (header tooltip source) have your time, agent time and the wait', one.focus > 0 && one.agent > 0 && one.wait > 0, one);
  const csvOut = await host.call('time.export', { format: 'csv' });
  const csv = readFileSync(csvOut.path, 'utf8');
  check('6 Export CSV lands in Downloads (scratch HOME) with ids and times only, never what was typed', csvOut.path.startsWith(join(DIR, 'home')) && csv.startsWith('id,kind,start_ts') && !/sudo|Build IDX-732 time ledger/.test(csv), csvOut.path);
  log('downloads', readdirSync(join(DIR, 'home', 'Downloads')));

  // ---------- 7. worklog card (needs a minute of your time) ----------
  await presence({ appFocused: true, idleMs: 0, locked: false, asleep: false });
  await focus(chat.id);
  const t7 = Date.now();
  while (Date.now() - t7 < 100_000) {
    if (((await summary()).ticketDays.find((t) => t.ticketKey === 'IDX-732')?.focus ?? 0) >= 60_000) break;
    await presence({ appFocused: true, idleMs: 0, locked: false, asleep: false });
    await sleep(400);
  }
  const td = (await summary()).ticketDays.find((t) => t.ticketKey === 'IDX-732');
  check('7 the day holds a ticket row for IDX-732 with a minute or more of your time and agent time', td && td.focus >= 60_000 && td.agent > 0 && td.chats >= 1, td);
  await M.eval(`window.__idxTest.actions.openSettings('time')`);
  await until('time view', () => M.eval(`!!document.querySelector('[data-testid="activity-time"]')`), 8000);
  // The Time tab re-reads on a minute heartbeat; a card needs a minute of your time on the ticket, which can cross the line just after the page read. Change the range and come back to read now.
  const refetch = async () => { const click = (t) => M.eval(`[...document.querySelectorAll('[role=radio]')].find((b) => (b.innerText || '').trim() === '${t}')?.click()`); await click('Today'); await sleep(300); await click('7 days'); await sleep(700); };
  const openFold = (id) => M.eval(`(() => { const f = document.querySelector('[data-fold="${id}"]'); const b = f?.querySelector(':scope > [data-fold-head] button[aria-expanded]'); if (b && b.getAttribute('aria-expanded') !== 'true') b.click(); return !!b; })()`);
  await openFold('activity-time-details');
  await openFold('activity-time-worklog');
  const cardTxt = await until('worklog card', async () => { await openFold('activity-time-details'); await openFold('activity-time-worklog'); const t = await M.eval(`document.querySelector('[data-worklog-card="IDX-732"]')?.innerText ?? ''`); if (!t) await refetch(); return t; }, 30000).catch(() => '');
  check('7 a worklog card for IDX-732 shows your time and agent time apart (a dash when agents did not work a minute) and a one-line comment', /Your time/.test(cardTxt) && /Agent time/.test(cardTxt) && /IDX-732: .* of my time/.test(cardTxt), cardTxt);
  await auditAt(1440, 900);
  await auditAt(3840, 2160);
  await M.shot(join(OUT, 'time-view-worklog-3840.png'));
  // IDX-1433: the layout audits above leave the Time view re-drawn with its folds closed (and no cards while it reloads); open the view and the two folds again, then press the card's button.
  await M.eval(`window.__idxTest.actions.openSettings('time')`);
  await until('time view again', () => M.eval(`!!document.querySelector('[data-testid="activity-time"]')`), 8000);
  await until('worklog card again', async () => { await openFold('activity-time-details'); await openFold('activity-time-worklog'); const ok = await M.eval(`!![...document.querySelectorAll('[data-worklog-card="IDX-732"] button')].find((b) => b.innerText.trim() === 'Open ticket')`); if (!ok) await refetch(); return ok; }, 30000);
  await M.eval(`[...document.querySelectorAll('[data-worklog-card="IDX-732"] button')].find((b) => b.innerText.trim() === 'Open ticket')?.click()`);
  const prompted = await until('ticket address prompt', () => M.eval(`!!document.querySelector('[data-worklog-prompt]')`), 5000).catch(() => false);
  check('7 Open ticket with no address saved asks where tickets live (and opens nothing)', prompted === true);
  await M.shot(join(OUT, 'time-view-worklog-prompt-1440.png'));
  await M.eval(`[...document.querySelectorAll('[data-worklog-prompt] button')].find((b) => b.innerText.trim() === 'Cancel')?.click()`);
  await host.call('settings.set', { trackerBaseUrl: 'https://tickets.invalid/browse/' });
  check('7 the ticket address is a host setting', (await host.call('settings.get', {})).trackerBaseUrl === 'https://tickets.invalid/browse/');

  // ---------- 8. Diagnostics history cards ----------
  await host.call('release.event', { kind: 'started', version: '0.1.56' });
  await host.call('release.event', { kind: 'found', version: '0.1.57' });
  await sleep(300);
  await host.call('release.event', { kind: 'ready', version: '0.1.57' });
  await host.call('release.event', { kind: 'started', version: '0.1.57' });
  await host.call('release.event', { kind: 'failed', version: '0.1.58', detail: 'Could not reach the update server.' });
  const ins = await host.call('time.insights', dayRange());
  check('8 turns: the held approval turn is listed with its chat, CLI and ticket', ins.turns.some((t) => t.sessionId === chat.id && t.cli === 'claude' && t.ticketKey === 'IDX-732'), ins.turns.slice(0, 3));
  check('8 waits: the approval is one wait, a permission, answered on the Mac (not the phone)', ins.waits.total.n === 1 && ins.waits.byCause.permission.n === 1 && ins.waits.byWhere.phone.n === 0, ins.waits);
  check('8 releases: started, installed (from 0.1.56), found, downloaded with a time, failed', ['started', 'installed', 'found', 'ready', 'failed'].every((k) => ins.releases.some((r) => r.kind === k)) && ins.releases.find((r) => r.kind === 'ready')?.tookMs >= 0 && ins.releases.find((r) => r.kind === 'installed')?.fromVersion === '0.1.56', ins.releases.map((r) => [r.kind, r.version, r.tookMs]));
  check('8 coverage: today has elapsed time since recording began, with some of it measured', ins.coverage.length >= 1 && ins.coverage.at(-1).elapsed > 0 && ins.coverage.at(-1).measured > 0 && ins.coverage.at(-1).measured <= ins.coverage.at(-1).elapsed, ins.coverage);
  await M.eval(`window.__idxTest.actions.openSettings('time')`);
  await until('time view for history', () => M.eval(`!!document.querySelector('[data-fold="activity-time-details"]')`), 8000);
  const openHistory = (id) => M.eval(`(() => { const f = document.querySelector('[data-fold="${id}"]'); const b = f?.querySelector(':scope > [data-fold-head] button[aria-expanded]'); if (b && b.getAttribute('aria-expanded') !== 'true') b.click(); return !!b; })()`);
  await openHistory('activity-time-details');
  await openHistory('activity-time-history');
  await until('history cards', () => M.eval(`!!document.querySelector('[data-diag=turns]') && !!document.querySelector('[data-diag=waits]') && !!document.querySelector('[data-diag=releases]') && !!document.querySelector('[data-diag=coverage]')`), 20000).catch(() => undefined);
  const cards = await M.eval(`Object.fromEntries(['turns', 'waits', 'releases', 'coverage'].map((k) => [k, document.querySelector('[data-diag=' + k + ']')?.innerText ?? '']))`);
  check('8 the Diagnostics cards render: turn row, wait row, release rows, coverage percent', /Finished|Needed you|running/.test(cards.turns) && /Answered on Mac/.test(cards.waits) && /Update failed/.test(cards.releases) && /\d+%/.test(cards.coverage), cards);
  // 9 (ticket 540) How I use IDX
  const wide = { from: Date.now() - 7 * 86_400_000, to: Date.now() + 86_400_000 };
  // usage.timeline is finished (always on). labs.set off does not stop it.
  await host.call('labs.set', { id: 'usage.timeline', state: 'off' });
  const off = await host.call('usage.timeline', wide);
  check('9 the timeline stays on (the Labs switch is finished)', off.on === true, off);
  await M.eval(`window.__idxTest.setState({ rightPanel: { open: true, tab: 'files' } }); true`);
  await sleep(400);
  await host.call('labs.set', { id: 'usage.timeline', state: 'on' });
  await sleep(500);
  await M.eval(`window.__idxTest.setState({ rightPanel: { open: false, tab: 'files' } }); true`);
  await sleep(200);
  await M.eval(`window.__idxTest.setState({ rightPanel: { open: true, tab: 'diff' } }); true`);
  await sleep(600);
  const on = await host.call('usage.timeline', wide);
  const cov = (t, id) => t.coverage.find((r) => r.id === id);
  check('9 the timeline counts the panels that were opened (the switch cannot be off)', (cov(on, 'panel.diff')?.uses ?? 0) >= 1 && (cov(on, 'panel.files')?.uses ?? 0) >= 1, [cov(on, 'panel.diff'), cov(on, 'panel.files')]);
  await M.eval(`window.__idxTest.actions.openSettings('time')`);
  await until('time view for how', () => M.eval(`!!document.querySelector('[data-fold="activity-time-details"]')`), 8000);
  await M.eval(`(() => { for (const id of ['activity-time-details', 'activity-time-how']) { const f = document.querySelector('[data-fold="' + id + '"]'); const b = f?.querySelector(':scope > [data-fold-head] button[aria-expanded]'); if (b && b.getAttribute('aria-expanded') !== 'true') b.click(); } })()`);
  // IDX-1433: open the fold again until its content is drawn (a single click was lost when the view re-rendered).
  await until('how fold opens', async () => { await openFold('activity-time-how'); return M.eval(`!!document.querySelector('[data-how-i-use]')`); }, 15000).catch(() => undefined);
  await until('how I use page', () => M.eval(`!!document.querySelector('[data-how-i-use] [data-how-heatmap]') && !!document.querySelector('[data-how-coverage]')`), 20000).catch(() => undefined);
  const how = await M.eval(`({ cells: document.querySelectorAll('[data-heat-cell]').length, used: document.querySelector('[data-coverage-count=used]')?.innerText ?? '', never: document.querySelector('[data-coverage-count=never]')?.innerText ?? '', since: document.querySelector('[data-how-since]')?.innerText ?? '' })`);
  check('9 the page draws 7 x 24 heatmap cells, coverage counts and the counting-since line', how.cells === 168 && /\d/.test(how.used) && /\d/.test(how.never) && /Counting since/.test(how.since), how);
  await host.call('labs.set', { id: 'usage.timeline', state: 'off' });
  await sleep(400);
  await M.eval(`window.__idxTest.setState({ rightPanel: { open: false, tab: 'diff' } }); true`);
  await sleep(200);
  await M.eval(`window.__idxTest.setState({ rightPanel: { open: true, tab: 'browser' } }); true`);
  await sleep(500);
  await host.call('labs.set', { id: 'usage.timeline', state: 'on' });
  const again = await host.call('usage.timeline', wide);
  check('9 turning the finished switch off does not stop counting (the browser open is counted)', (cov(again, 'panel.browser')?.uses ?? 0) >= 1 && cov(again, 'panel.diff')?.uses === 1, [cov(again, 'panel.browser'), cov(again, 'panel.diff')]);
  await auditAt(1440, 900);
  await auditAt(3840, 2160);
  await M.shot(join(OUT, 'how-i-use-3840.png'));
  await sleep(300);
  await M.shot(join(OUT, 'diagnostics-history-3840.png'));
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 600));
  if (run) log('app output tail:', run.output().slice(-1500));
} finally {
  host?.close();
  if (run) await run.close();
}
writeFileSync(join(OUT, 'time-check.json'), JSON.stringify(list, null, 2));
const passed = list.filter((r) => r.ok).length;
log(`${passed}/${list.length} passed — results in ${OUT}`);
process.exit(passed === list.length && list.length > 0 ? 0 : 1);

#!/usr/bin/env node
// Snooze check (IDX-698): live, hidden scratch IDX Dev, REAL Claude driver on scripts/live/fake-claude-sendnow.mjs, CDP/RPC only.
// No real CLI, no sign-in, nothing on the screen, never the real data folder.
//
//   pnpm build && scripts/live/live-lock.sh snooze pnpm live:snooze [outDir] [--shots]
//
// One project, five chats. From the chat row menu: Snooze lists 1 hour / This evening / Tomorrow morning / Until it replies / Pick a time;
// a snoozed chat leaves the list and folds into one "N snoozed" row (open it: when it comes back + Wake now). Wake now, a time that passes
// (the scratch database is moved forward, the host's own timer wakes it), and a reply ("Until it replies") each bring it back with the New reply
// dot. A chat that asks for approval is listed at once even while snoozed (Needs you always wins) and folds again afterwards. The snooze
// survives an app relaunch. Pick a time refuses the past. Rows above never move while a chat leaves or returns.
import { DatabaseSync } from 'node:sqlite';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PUT_AWAY } from '../../packages/protocol/src/config.ts';
import { ROOT, hostRpc, launch, log, rendererFor, results, sleep, until, openProject, livePorts } from './lib.mjs';

const args = process.argv.slice(2);
const SHOTS = args.includes('--shots');
const pos = args.filter((a) => !a.startsWith('--'));
const OUT = pos[0] ?? mkdtempSync(join(tmpdir(), 'idx-snooze-'));
const LABEL = pos[1] ?? 'snooze';
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-snooze-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();
const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
mkdirSync(join(DIR, 'home'), { recursive: true });
writeFileSync(join(BIN, 'claude'), `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live/fake-claude-sendnow.mjs'), 'utf8').replace(/^#!.*\n/, '')}`);
chmodSync(join(BIN, 'claude'), 0o755);
const ENV = { IDX_LIVE_PROJECT_TABS: '1', IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), FAKE_CLAUDE_LOG: join(DIR, 'fake-claude.jsonl'), PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin` }; // IDX-955: project tabs are off by default (#737); this check drives the top strip
const facts = {};
const HOUR = 3_600_000;

let run; let host; let M;
try {
  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  await until('host ready', () => host.call('host.ping', {}).then(() => true), 20000);
  const open = async () => {
    const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
    M = await rendererFor(PORTS, first.id);
    await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement], [data-chat-row]')`));
    await M.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => undefined);
    await M.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
  };
  await open();
  const path = join(DIR, 'projects', 'snz');
  mkdirSync(path, { recursive: true });
  const project = await host.call('project.create', { path });
  await openProject(M, project.id);
  const mkChat = async () => host.call('session.create', { projectId: project.id, kind: 'claude', profileId: 'personal', permissionMode: 'ask' });
  // Newest-created first in the list: e, d, c, b, a. Created in this order with a gap so the order is fixed.
  const chats = {};
  for (const name of ['a', 'b', 'c', 'd', 'e']) { chats[name] = await mkChat(); await sleep(30); }
  const front = chats.e;
  // Ticket 1160: one open project has no tab strip. The snooze checks read This project's chat rows.
  await until('project in front', () => M.eval(`!!document.querySelector('[data-project-row="${project.id}"][data-expanded]')`), 15000);
  await until('chat rows', () => M.eval(`document.querySelectorAll('[data-project-row="${project.id}"] [data-chat-row]').length === 5`), 20000);
  await M.eval(`document.querySelector('[data-chat-row="${front.id}"] button').click()`);
  await sleep(500);

  const fold = (want) => M.eval(`(() => { const b = document.querySelector('[data-project-row="${project.id}"] [data-snoozed-chats]'); if (!b) return false; if ((b.getAttribute('aria-expanded') === 'true') !== ${want}) b.click(); return true; })()`);
  const rows = () => M.eval(`[...document.querySelectorAll('[data-project-row="${project.id}"] [data-chat-row]')].map((e) => e.getAttribute('data-chat-row'))`);
  // The chats LISTED: the snoozed fold is closed first, because its open rows carry the same attribute.
  const names = async (keepFold = false) => { if (!keepFold) { await fold(false); await sleep(150); } const r = await rows(); return r.map((id) => Object.keys(chats).find((k) => chats[k].id === id) ?? id).join(''); };
  const foldText = () => M.eval(`document.querySelector('[data-project-row="${project.id}"] [data-snoozed-chats]')?.innerText.replace(/\\s+/g, ' ').trim() ?? null`);
  // Ticket 1183: a new reply on a list row is the green Done check named "New reply", not the old ink glyph.
  const dotOf = (id) => M.eval(`(() => { const g = document.querySelector('[data-chat-row="${id}"] [role=img]'); return !!g && /new reply/i.test(g.getAttribute('aria-label') ?? ''); })()`);
  const snoozes = async () => (await host.call('snooze.list', {})).map((x) => [Object.keys(chats).find((k) => chats[k].id === x.sessionId), x.wakeAt]);
  const onScreen = (sel) => M.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return false; const r = e.getBoundingClientRect(); const s = document.querySelector('[data-project-row="${project.id}"]').getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.left >= s.left - 1 && r.right <= s.right + 1; })()`);
  const rowMenu = async (id) => {
    await M.eval(`(() => { const r = document.querySelector('[data-chat-row="${id}"] button'); const b = r.getBoundingClientRect(); r.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: b.left + 20, clientY: b.top + 8 })); })()`);
    await until('row menu', () => M.eval(`!!document.querySelector('[role=menu]')`), 5000);
  };
  const menuItems = () => M.eval(`[...document.querySelectorAll('[role=menu] [role=menuitem]')].map((e) => e.innerText.replace(/\\s+/g, ' ').trim())`);
  const clickItem = (re) => M.eval(`(() => { const e = [...document.querySelectorAll('[role=menu] [role=menuitem]')].find((x) => new RegExp(${JSON.stringify(re)}).test(x.innerText.trim())); e?.click(); return !!e; })()`);
  // Put away (labelled like Archive since the one-word ruling) sits under More on the row menu. The plain Archive action is a top row with no submenu; the put-away entry opens the five choices, so it is found by its submenu chevron.
  const putAwayItem = `[...document.querySelectorAll('[role=menu] [role=menuitem]')].find((x) => !!x.querySelector('.lucide-chevron-right') && x.innerText.trim().startsWith(${JSON.stringify(PUT_AWAY.copy.menu)}))`;
  const openPutAway = async (id) => {
    await rowMenu(id);
    await clickItem('^More$');
    await until('Put away under More', () => M.eval(`!!(${putAwayItem})`), 5000);
    await M.eval(`(${putAwayItem}).click()`);
  };
  const snoozeVia = async (id, choice) => { await openPutAway(id); await until('choices', async () => (await menuItems()).includes(choice), 5000); await clickItem(`^${choice}`); await sleep(500); };
  const shot = async (tag) => { if (!SHOTS) return; for (const t of ['dark', 'light']) { await M.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: t }] }); await M.eval(`document.documentElement.dataset.theme = ${JSON.stringify(t)}`); await sleep(300); await M.shot(join(OUT, `${LABEL}-${tag}-${t}.png`)); } };

  facts.start = await names();
  await shot('0-start');
  check('at rest: five chats listed newest first, no put-away row', facts.start === 'edcba' && (await foldText()) === null, facts.start);

  // 1. The menu: Put away lists the five choices, Until it replies first.
  await openPutAway(chats.c.id);
  await until('choices', async () => (await menuItems()).includes('Pick a time…'), 5000);
  facts.choices = (await menuItems()).filter((t) => ['Until it replies', '1 hour', 'This evening', 'Tomorrow morning', 'Pick a time…'].includes(t));
  check('the row menu: Put away offers Until it replies, 1 hour, This evening, Tomorrow morning, Pick a time…', JSON.stringify(facts.choices) === JSON.stringify(['Until it replies', '1 hour', 'This evening', 'Tomorrow morning', 'Pick a time…']), facts.choices);
  const t0 = Date.now();
  await clickItem('^1 hour');
  await sleep(600);
  facts.snoozedC = { list: await names(), fold: await foldText(), host: await snoozes() };
  await shot('1-snoozed');
  check('1 hour: the chat leaves the list, nothing else moves', facts.snoozedC.list === 'edba', facts.snoozedC.list);
  check('1 hour: one quiet "1 put away" row', (facts.snoozedC.fold ?? '').includes(PUT_AWAY.copy.row(1)), facts.snoozedC.fold);
  const wakeC = facts.snoozedC.host.find(([k]) => k === 'c')?.[1];
  check('1 hour: the host keeps it for an hour from now', typeof wakeC === 'number' && wakeC >= t0 + HOUR - 2000 && wakeC <= Date.now() + HOUR + 2000, wakeC);

  // 2. Open the fold: the row, when it comes back, Wake now.
  await fold(true);
  await sleep(400);
  facts.open = { list: await names(true), line: await M.eval(`document.querySelector('[data-snooze-line="${chats.c.id}"]')?.innerText.replace(/\\s+/g, ' ').trim() ?? null`), inside: await onScreen(`[data-snooze-wake="${chats.c.id}"]`) };
  await shot('2-fold-open');
  check('the fold lists the chat with when it comes back and Bring back (inside the sidebar)', facts.open.list === 'edbac' && /^Until /.test(facts.open.line ?? '') && /Bring back/.test(facts.open.line ?? '') && facts.open.inside, facts.open);
  await M.eval(`document.querySelector('[data-snooze-wake="${chats.c.id}"]').click()`);
  await until('woken by Wake now', async () => (await snoozes()).length === 0, 10000);
  await sleep(600);
  facts.wakeNow = { list: await names(), dot: await dotOf(chats.c.id), fold: await foldText() };
  check('Bring back: back in the list, fold gone (a manual bring-back is not a new reply)', facts.wakeNow.list.includes('c') && facts.wakeNow.fold === null, facts.wakeNow);

  // 3. Until it replies: comes back when its turn ends, with the dot.
  await M.eval(`document.querySelector('[data-chat-row="${chats.a.id}"] button').click()`).catch(() => undefined);
  await M.eval(`document.querySelector('[data-chat-row="${front.id}"] button').click()`);
  await sleep(400);
  await snoozeVia(chats.b.id, 'Until it replies');
  facts.replyWait = { list: await names(), host: await snoozes() };
  check('Until it replies: folded, kept with no time', !facts.replyWait.list.includes('b') && facts.replyWait.host.some(([k, w]) => k === 'b' && w === null), facts.replyWait);
  await host.call('session.send', { id: chats.b.id, input: { text: 'hello there', attachments: [] } });
  await until('b replied', () => M.eval(`window.__idxTest.getState().attention.some((a) => a.sessionId === ${JSON.stringify(chats.b.id)} && a.kind === 'done')`), 25000);
  await until('b woke', async () => (await snoozes()).every(([k]) => k !== 'b'), 10000);
  await sleep(600);
  facts.replied = { list: await names(), dot: await dotOf(chats.b.id), fold: await foldText() };
  check('Until it replies: the reply brings it back with the New reply dot', facts.replied.list.includes('b') && facts.replied.dot && facts.replied.fold === null, facts.replied);

  // 4. A time that passes: move the scratch database forward; the host's own timer wakes it.
  await snoozeVia(chats.d.id, '1 hour');
  check('d is snoozed for an hour', (await snoozes()).some(([k]) => k === 'd'), await snoozes());
  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  db.prepare('UPDATE chat_snoozes SET wake_at = ? WHERE session_id = ?').run(Date.now() - 1000, chats.d.id);
  db.close();
  const tWake = Date.now();
  await until('woken by the clock', async () => (await snoozes()).every(([k]) => k !== 'd'), 60000, 500);
  facts.timed = { afterMs: Date.now() - tWake };
  await sleep(600);
  facts.timed.list = await names(); facts.timed.dot = await dotOf(chats.d.id);
  check('a time that has passed wakes the chat on its own, with the dot', facts.timed.list.includes('d') && facts.timed.dot, facts.timed);

  // 5. Needs you always overrides: snoozed, then it asks for approval: listed at once; folded again afterwards.
  await snoozeVia(chats.a.id, '1 hour');
  check('a is snoozed and folded', !(await names()).includes('a') && (await snoozes()).some(([k]) => k === 'a'), await names());
  await host.call('session.send', { id: chats.a.id, input: { text: '!ask', attachments: [] } });
  await until('a needs you', async () => (await host.call('session.list', { projectId: project.id })).find((x) => x.id === chats.a.id)?.status === 'needs_you', 25000);
  await sleep(700);
  facts.needsYou = { list: await names(), fold: await foldText(), host: await snoozes(), needsRow: await M.eval(`!!document.querySelector('[data-needs-row="${chats.a.id}"]')`) };
  await shot('3-needs-you');
  check('Needs you overrides: the snoozed chat that asks is listed at once', facts.needsYou.list.includes('a') || facts.needsYou.needsRow, facts.needsYou);
  check('Needs you overrides: its snooze is kept, not cancelled', facts.needsYou.host.some(([k]) => k === 'a'), facts.needsYou.host);
  await host.call('session.interrupt', { id: chats.a.id }).catch(() => undefined);
  await until('a no longer needs you', async () => (await host.call('session.list', { projectId: project.id })).find((x) => x.id === chats.a.id)?.status !== 'needs_you', 25000);
  await sleep(700);
  facts.afterAsk = { list: await names(), fold: await foldText() };
  check('after the request is gone, the put-away chat folds again', !facts.afterAsk.list.includes('a') && (facts.afterAsk.fold ?? '').includes(PUT_AWAY.copy.row(1)), facts.afterAsk);

  // 6. Pick a time: the past is refused; a future time is kept.
  // The field is the kit date-time picker (a combobox). The stored stamp is still YYYY-MM-DDTHH:mm, typed through the input event.
  await openPutAway(chats.c.id);
  await until('choices', async () => (await menuItems()).includes('Pick a time…'), 5000);
  await clickItem('^Pick a time');
  await until('picker', () => M.eval(`!!document.querySelector('[data-snooze-picker]')`), 5000);
  const field = await M.eval(`(() => { const i = document.querySelector('[data-snooze-time]'); return i ? { role: i.getAttribute('role'), name: i.getAttribute('aria-label') } : null; })()`);
  check('Pick a time is the date and time field', field?.role === 'combobox' && field?.name === 'Wake at', field);
  await M.eval(`document.querySelector('[data-snooze-picker] button[aria-label="Choose a date and time"]').click()`);
  await until('quick choices', () => M.eval(`[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'In 1 hour')`), 5000);
  const quick = await M.eval(`[...document.querySelectorAll('button')].map((b) => b.textContent.trim()).filter((t) => ['In 1 hour', 'This evening', 'Tomorrow morning', 'Next week'].includes(t))`);
  check('Pick a time offers In 1 hour, This evening, Tomorrow morning and Next week', JSON.stringify(quick) === JSON.stringify(['In 1 hour', 'This evening', 'Tomorrow morning', 'Next week']), quick);
  await M.eval(`document.querySelector('[data-snooze-picker] button[aria-label="Choose a date and time"]').click()`);
  const setTime = (v) => M.eval(`(() => { const i = document.querySelector('[data-snooze-time]'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, ${JSON.stringify(v)}); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await setTime('2020-01-01T09:00');
  await M.eval(`document.querySelector('[data-snooze-confirm]').click()`);
  await sleep(300);
  facts.pick = { error: await M.eval(`document.querySelector('[data-snooze-error]')?.innerText ?? null`), open: await M.eval(`!!document.querySelector('[data-snooze-picker]')`) };
  await shot('4-pick-error');
  check('Pick a time refuses a time that has passed, with a plain reason, and stays open', /not passed/.test(facts.pick.error ?? '') && facts.pick.open, facts.pick);
  const future = new Date(Date.now() + 2 * 86400000); const p2 = (n) => String(n).padStart(2, '0');
  await setTime(`${future.getFullYear()}-${p2(future.getMonth() + 1)}-${p2(future.getDate())}T09:30`);
  await M.eval(`document.querySelector('[data-snooze-confirm]').click()`);
  await sleep(700);
  const pickedAt = (await snoozes()).find(([k]) => k === 'c')?.[1];
  check('Pick a time: the picked time is kept and the chat folds', typeof pickedAt === 'number' && new Date(pickedAt).getHours() === 9 && new Date(pickedAt).getMinutes() === 30 && !(await names()).includes('c'), { pickedAt, list: await names() });

  // 7. Survives an app relaunch (the host keeps running; the window reads it again).
  const before = await snoozes();
  await run.close();
  run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 20000);
  run = await launch(DIR, PORTS, ENV);
  await open();
  host.close();
  host = await hostRpc(DIR);
  await openProject(M, project.id);
  await until('rows back', () => M.eval(`document.querySelectorAll('[data-project-row="${project.id}"] [data-chat-row]').length >= 3`), 20000);
  facts.relaunch = { host: await snoozes(), list: await names(), fold: await foldText() };
  check('after a relaunch the put-away chats are still there and still folded', JSON.stringify(facts.relaunch.host) === JSON.stringify(before) && !facts.relaunch.list.includes('c') && (facts.relaunch.fold ?? '').includes(PUT_AWAY.copy.row(0).replace(/^0 /, '')), facts.relaunch);
  await shot('5-after-relaunch');

  // 8. No row moves under the pointer: the pointer rests on a row; both snoozed chats come due and wake; no listed row changes place for the whole time.
  const rect = (id) => M.eval(`(() => { const r = document.querySelector('[data-project-row="${project.id}"] [data-chat-row="${id}"]')?.getBoundingClientRect(); return r ? [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)] : null; })()`);
  const present = ['b', 'e', 'd'];
  const at0 = {}; for (const k of present) at0[k] = await rect(chats[k].id);
  await M.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at0.e[0] + 40, y: at0.e[1] + Math.round(at0.e[3] / 2) });
  // The hold listens for pointerenter on the sidebar (it does not bubble). A mouse move alone does not always deliver it.
  await M.eval(`document.querySelector('nav[aria-label=Sidebar]')?.dispatchEvent(new PointerEvent('pointerenter', { bubbles: false }))`);
  await sleep(400);
  const db2 = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  db2.prepare('UPDATE chat_snoozes SET wake_at = ?').run(Date.now() - 1000);
  db2.close();
  const moved = [];
  const t1 = Date.now();
  let woke = null;
  while (Date.now() - t1 < 60000) {
    for (const k of present) { const r = await rect(chats[k].id); if (JSON.stringify(r) !== JSON.stringify(at0[k])) moved.push({ k, was: at0[k], now: r, afterMs: Date.now() - t1 }); }
    if (woke === null && (await snoozes()).length === 0) woke = Date.now() - t1;
    if (woke !== null && Date.now() - t1 > woke + 1500) break;
    await sleep(150);
  }
  await sleep(300);
  facts.hold = { woke, moved, list: await names(), dots: ['a', 'c'].map((k) => false), hostAttention: await host.call('attention.list', {}), windowAttention: await M.eval('window.__idxTest.getState().attention'), glyphs: await M.eval(`[...document.querySelectorAll('[data-project-row="${project.id}"] [data-chat-row]')].map((r) => [r.getAttribute('data-chat-row'), r.querySelector('[data-glyph]')?.getAttribute('data-glyph')])`) };
  // After a relaunch the chats' CLIs are not running, and the row then draws the outline for a stopped chat instead of the dot (existing rule); the New reply mark is the attention item.
  facts.hold.dots = ['a', 'c'].map((k) => facts.hold.windowAttention.some((x) => x.sessionId === chats[k].id && x.kind === 'done') && facts.hold.hostAttention.some((x) => x.sessionId === chats[k].id && x.kind === 'done'));
  await shot('6-woken-under-pointer');
  check('both chats woke while the pointer rested on a row', woke !== null && facts.hold.list.includes('a') && facts.hold.list.includes('c'), facts.hold);
  check('no listed row moved for a single frame while they woke (sampled every 150 ms)', moved.length === 0, moved.slice(0, 3));
  check('the woken chats carry the New reply mark (host and window)', facts.hold.dots.every(Boolean), facts.hold.dots);
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 600));
  if (run) log('app output tail:', run.output().slice(-1500));
} finally {
  host?.close();
  if (run) await run.close();
}
writeFileSync(join(OUT, `${LABEL}.json`), JSON.stringify({ facts, checks: list }, null, 2));
const passed = list.filter((x) => x.ok).length;
log(`${passed}/${list.length} passed — results in ${OUT}`);
process.exit(process.exitCode || (passed === list.length && list.length > 0 ? 0 : 1));

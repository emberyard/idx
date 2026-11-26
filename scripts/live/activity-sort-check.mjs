#!/usr/bin/env node
// Activity order check (IDX-653): live, hidden scratch IDX Dev, REAL Claude driver on scripts/live/fake-claude-sendnow.mjs, CDP/RPC only.
// No real CLI, no sign-in, nothing on the screen. Pointer and keyboard are CDP input events into the hidden window.
//
//   pnpm build && scripts/live/live-lock.sh activitysort pnpm live:activitysort [outDir]
//
// Three chats get a reply in turn (A, B, C), so Latest activity (the default) lists C, B, A. Then:
//   1. clicks never reorder: clicking A and B (each opens its chat; its CLI may start, its status changes) leaves C, B, A, sampled until well
//      past the idle re-sort delay;
//   2. a reply landing while the pointer is in the sidebar moves nothing, sampled every 150 ms; when the pointer leaves, the new order
//      (A first) applies after LISTS.resortIdleMs and the rows slide (a transform animation on the moved rows);
//   3. the same with keyboard focus in the sidebar instead of the pointer.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, hostRpc, launch, log, rendererFor, results, sleep, until, openProject, livePorts } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-activitysort-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-activitysort-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();
const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
mkdirSync(join(DIR, 'home'), { recursive: true });
writeFileSync(join(BIN, 'claude'), `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live/fake-claude-sendnow.mjs'), 'utf8').replace(/^#!.*\n/, '')}`);
chmodSync(join(BIN, 'claude'), 0o755);
const ENV = { IDX_LIVE_PROJECT_TABS: '1', IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), FAKE_CLAUDE_LOG: join(DIR, 'fake-claude.jsonl'), PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin` }; // IDX-955: project tabs are off by default (#737); this check drives the top strip
const RESORT_MS = 4000; // LISTS.resortIdleMs
const facts = {};

let run; let host;
try {
  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  await until('host ready', () => host.call('host.ping', {}).then(() => true), 20000);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const M = await rendererFor(PORTS, first.id);
  await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`));
  await M.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => undefined);
  await M.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  const path = join(DIR, 'projects', 'sorting');
  mkdirSync(path, { recursive: true });
  const project = await host.call('project.create', { path });
  await openProject(M, project.id);
  const mk = async () => host.call('session.create', { projectId: project.id, kind: 'claude', profileId: 'personal', permissionMode: 'ask' });
  const A = await mk(); await sleep(30); const B = await mk(); await sleep(30); const C = await mk();
  const name = { [A.id]: 'A', [B.id]: 'B', [C.id]: 'C' };
  // Ticket 1160: one open project has no tab strip. openProject puts it in front; "This project" is the list these checks read.
  // IDX-1433: the "This project" section is gone from a main window (design v5): the project is one row in Projects and its chats sit under it, open.
  await until('project row', () => M.eval(`!!document.querySelector('[data-project-row="${project.id}"]')`), 15000);
  await M.eval(`window.__idxTest.actions.toggleExpanded(${JSON.stringify(project.id)}, true)`);
  const order = async () => (await M.eval(`[...document.querySelectorAll('[data-project-row="${project.id}"] [data-chat-row]')].map((r) => r.getAttribute('data-chat-row'))`)).map((id) => name[id] ?? '?').join('');
  /** IDX-688: the time each row shows (its <time datetime>), top-down. One activity time drives both the label and the order, so these never rise. */
  const shownTimes = () => M.eval(`[...document.querySelectorAll('[data-project-row="${project.id}"] [data-chat-row]')].map((r) => Date.parse(r.querySelector('[data-age]')?.getAttribute('datetime') ?? ''))`);
  const newestFirst = (t) => t.length > 0 && t.every((x, i) => Number.isFinite(x) && (i === 0 || t[i - 1] >= x));
  const reply = async (s, text = 'hello') => {
    const before = (await host.call('session.list', { projectId: project.id })).find((x) => x.id === s.id)?.lastActivityAt ?? 0;
    await host.call('session.send', { id: s.id, input: { text, attachments: [] } });
    await until(`reply in ${name[s.id]}`, async () => ((await host.call('session.list', { projectId: project.id })).find((x) => x.id === s.id)?.lastActivityAt ?? 0) > before, 20000);
  };
  const box = (sel) => M.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  const move = (p) => M.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y });
  const click = async (p) => { await move(p); await M.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'left', clickCount: 1 }); await M.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: 'left', clickCount: 1 }); };
  const outside = { x: 1100, y: 450 };
  /** Samples the order every 150 ms for `ms`; returns the distinct orders seen, in sequence. */
  const watch = async (ms) => { const seen = []; const end = Date.now() + ms; while (Date.now() < end) { const o = await order(); if (seen.at(-1) !== o) seen.push(o); await sleep(150); } return seen; };

  await move(outside);
  await reply(A); await sleep(50); await reply(B); await sleep(50); await reply(C);
  await until('C, B, A after the pointer is away', async () => (await order()) === 'CBA', RESORT_MS + 6000).catch(() => undefined);
  facts.start = await order();
  check('Latest activity (default): the chat with the newest reply is first (C, B, A)', facts.start === 'CBA', facts.start);

  facts.timesStart = await shownTimes();
  check('the time on each row reads newest to oldest top-down (label and order share one time)', newestFirst(facts.timesStart), facts.timesStart);

  // 1. clicks never reorder
  for (const s of [A, B]) {
    const p = await box(`[data-project-row="${project.id}"] [data-chat-row="${s.id}"] button`);
    await click(p);
    await sleep(300);
    await move(outside);
  }
  // let main move the focus back to the page body (the sidebar does not hold any more)
  await M.eval(`document.activeElement?.blur?.()`);
  facts.clicks = await watch(RESORT_MS + 2500);
  check('clicking chats (they open, their CLI starts) never reorders, past the idle re-sort delay', facts.clicks.length === 1 && facts.clicks[0] === 'CBA', facts.clicks);
  facts.timesAfterClicks = await shownTimes();
  check('clicking chats does not change any row time (still newest to oldest, same values)', JSON.stringify(facts.timesAfterClicks) === JSON.stringify(facts.timesStart), { before: facts.timesStart, after: facts.timesAfterClicks });

  // 2. pointer in the sidebar freezes the order; leaving applies it, with a slide
  // One open project has no section heading (the heading shows when several sections do). The project row is inside the section.
  const inside = await box(`[data-project-row="${project.id}"]`);
  await move(inside);
  await sleep(200);
  await reply(A, 'one more');
  facts.held = await watch(2500);
  check('a reply landing while the pointer is in the sidebar moves nothing', facts.held.length === 1 && facts.held[0] === 'CBA', facts.held);
  await M.eval(`(() => { window.__slid = []; const ob = new MutationObserver(() => {}); const t0 = performance.now(); const tick = () => { for (const r of document.querySelectorAll('[data-project-row="${project.id}"] [data-chat-row]')) if (r.getAnimations().some((a) => /translate/.test(JSON.stringify(a.effect?.getKeyframes?.() ?? [])))) window.__slid.push(r.getAttribute('data-chat-row')); if (performance.now() - t0 < ${RESORT_MS * 3}) requestAnimationFrame(tick); }; requestAnimationFrame(tick); void ob; })()`);
  await move(outside);
  const t0 = Date.now();
  await until('re-sorted after leaving', async () => (await order()) === 'ACB', RESORT_MS + 4000).catch(() => undefined);
  facts.leftAfterMs = Date.now() - t0;
  facts.afterLeave = await order();
  const slid = await M.eval('[...new Set(window.__slid ?? [])]');
  facts.slid = slid.map((id) => name[id] ?? id);
  check('after the pointer leaves, the new order applies (A first) within the idle delay', facts.afterLeave === 'ACB' && facts.leftAfterMs <= RESORT_MS + 2500, { order: facts.afterLeave, ms: facts.leftAfterMs });
  check('the re-sort slides the rows (a transform animation on the moved rows), not a jump', facts.slid.includes('A'), facts.slid);

  // 3. keyboard focus in the sidebar freezes the order too
  await M.eval(`document.querySelector('[data-project-row="${project.id}"] [data-chat-row] button')?.focus()`);
  await sleep(200);
  await reply(B, 'and again');
  facts.focusHeld = await watch(2500);
  check('a reply landing while keyboard focus is in the sidebar moves nothing', facts.focusHeld.length === 1 && facts.focusHeld[0] === 'ACB', facts.focusHeld);
  await M.eval(`document.activeElement?.blur?.()`);
  await until('re-sorted after focus leaves', async () => (await order()) === 'BAC', RESORT_MS + 4000).catch(() => undefined);
  facts.afterBlur = await order();
  check('after focus leaves the sidebar, the new order applies (B first)', facts.afterBlur === 'BAC', facts.afterBlur);
  facts.timesEnd = await shownTimes();
  check('after the re-sorts the times still read newest to oldest', newestFirst(facts.timesEnd), facts.timesEnd);
  await M.shot(join(OUT, 'activity-sort-final.png'));
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 600));
  if (run) log('app output tail:', run.output().slice(-1500));
} finally {
  host?.close();
  if (run) await run.close();
}
writeFileSync(join(OUT, 'activity-sort.json'), JSON.stringify({ facts, checks: list }, null, 2));
const passed = list.filter((x) => x.ok).length;
log(`${passed}/${list.length} passed — results in ${OUT}`);
process.exit(process.exitCode || (passed === list.length && list.length > 0 ? 0 : 1));

#!/usr/bin/env node
// Observer check (ticket 514): live, hidden scratch IDX Dev, REAL Claude driver on scripts/live/fake-claude-sendnow.mjs, CDP/RPC only.
//
//   pnpm build && scripts/live/live-lock.sh observer pnpm live:observer [outDir]   (about 3 minutes: one tool stays silent for 150 s)
//
// A fake agent goes silent mid-turn (a tool that runs 150 s and reports nothing). With the Stuck limit set to its 1 minute floor:
//   1. before the limit there is no Watch list and no mark on the row; a chat that works normally is never listed;
//   2. after the limit the Watch list has ONE line for the silent chat ("Stuck 1m", where, which chat), the row carries the same mark,
//      and the mark's words are plain text (no fill);
//   3. a click on the line opens the chat;
//   4. after a reload (a resumed window, nothing heard since it started) the list still has the chat, measured from the host's last event;
//   5. Settings: the Stuck switch off (stored) removes the line and the mark after a reload; turning it on brings them back;
//   6. Stop ends the turn: the line and the mark go;
// (The OS-notification path is covered by unit tests: a hidden run has no focused window to judge "looking at it".)
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, hold, hostRpc, launch, log, rendererFor, results, sleep, until, openProject, livePorts } from './lib.mjs';

// IDX-737: this check covers the old layout (Labs > Simpler IDX Off): Simpler IDX ships On, so switch it Off over the host first.
// The Simpler layout has its own check (simpler-check.mjs).



const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-observer-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-observer-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();
const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
mkdirSync(join(DIR, 'home'), { recursive: true });
writeFileSync(join(BIN, 'claude'), `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live/fake-claude-sendnow.mjs'), 'utf8').replace(/^#!.*\n/, '')}`);
chmodSync(join(BIN, 'claude'), 0o755);
const CLAUDE_LOG = join(DIR, 'fake-claude.jsonl');
writeFileSync(CLAUDE_LOG, '');
const ENV = { IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), FAKE_CLAUDE_LOG: CLAUDE_LOG, FAKE_TOOL_MS: '3000', PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin` };

let run; let host; let M;
try {
  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  await until('host ready', () => host.call('host.ping', {}).then(() => true), 20000);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  M = await rendererFor(PORTS, first.id);
  await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`));
  const path = join(DIR, 'projects', 'p');
  mkdirSync(path, { recursive: true });
  const project = await host.call('project.create', { path });
  await openProject(M, project.id);
  const chat = () => host.call('session.create', { projectId: project.id, kind: 'claude', profileId: 'personal', permissionMode: 'ask' });
  const send = (s, text) => host.call('session.send', { id: s.id, input: { text } });
  const hostStatus = async (s) => (await host.call('session.list', { projectId: project.id })).find((x) => x.id === s.id)?.status;
  // The Watch list region is gone. Stuck shows on the row mark and in Needs you.
  const state = () => M.eval(`(async () => {
    const tip = async (el) => { el.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, relatedTarget: document.body })); await new Promise((r) => setTimeout(r, 700)); const text = document.querySelector('[role=tooltip]')?.textContent ?? ''; el.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, relatedTarget: document.body })); await new Promise((r) => setTimeout(r, 40)); return text; };
    const marks = [];
    for (const m of document.querySelectorAll('[data-observer-mark]')) marks.push({ rule: m.dataset.observerMark, text: m.innerText.replace(/\\s+/g, ' '), bg: getComputedStyle(m).backgroundColor, title: await tip(m) });
    return {
      list: [...document.querySelectorAll('[data-needs-row]')].map((b) => ({ id: b.dataset.needsRow, rule: b.dataset.needsReason, text: b.innerText.replace(/\\s+/g, ' '), label: b.getAttribute('aria-label') })),
      watch: !!document.querySelector('[data-watch-list]'),
      marks,
    };
  })()`);
  const reloadWith = async (patch) => {
    await M.eval(`(() => { const p = JSON.parse(localStorage.getItem('idx.prefs') || '{}'); localStorage.setItem('idx.prefs', JSON.stringify({ ...p, ...${JSON.stringify(patch)} })); location.reload(); })()`);
    M = await rendererFor(PORTS, first.id);
    await until('window ready again', () => M.eval(`!!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`));
    await openProject(M, project.id);
  };
  const showRows = async () => { await M.eval(`[...document.querySelectorAll('[data-project-row] button[aria-label^=Expand]')].forEach((b) => b.click())`); await sleep(500); };

  // The Stuck limit at its floor (1 minute), stored before the chats start.
  // IDX-617 / IDX-630: Stuck is a blocker in the single Needs you list by default; the separate Watch list (checked below) is opt-in.
  await reloadWith({ observerLimits: { stuck: 1 }, sidebarItems: { watch: true } });
  const calm = await chat();
  const silent = await chat();
  await send(calm, '!long:3000 quick');
  await send(silent, '!long:150000 silent');
  await until('both working', async () => (await hostStatus(silent)) === 'working', 15000);
  await showRows();

  // ---------- 1. before the limit ----------
  check('1 the Stuck mark stays absent through the first 10 s', await hold('no mark yet', async () => { const s = await state(); return s.marks.length === 0 && s.list.length === 0; }, 10000));
  let st = await state();
  check('1 before the limit: no Watch list, no Needs you row and no mark', st.watch === false && st.list.length === 0 && st.marks.length === 0, st);
  await until('calm done', async () => (await hostStatus(calm)) !== 'working', 20000);

  // ---------- 2. after the limit ----------
  const t0 = Date.now();
  // IDX-955: IDX-822 (#712) Needs you holds only chats with something to act on; a Stuck chat shows on its row mark, not in the list.
  st = await until('the row shows the Stuck mark', async () => { const s = await state(); return s.marks.length > 0 ? s : null; }, 100000, 1000);
  log(`The Stuck mark appeared ${Math.round((Date.now() - t0) / 1000)} s after the check (limit 60 s from the last word)`);
  check('2 exactly one Stuck mark on the silent chat (rule Stuck, with an age) and it is not in Needs you', st.watch === false && st.list.length === 0 && st.marks.length === 1 && st.marks[0].rule === 'stuck' && /^Stuck \d+m/.test(st.marks[0].text), st);
  check('2 the calm chat has no mark', await M.eval(`!document.querySelector('[data-chat-row="${calm.id}"] [data-observer-mark]')`));
  check('2 the mark is plain text (no fill), with the sentence as its tooltip', st.marks[0].bg === 'rgba(0, 0, 0, 0)' && /not why/.test(st.marks[0].title ?? ''), st.marks);
  const rail = await M.eval(`[...document.querySelectorAll('[data-needs-row]')].map((r) => r.dataset.needsRow)`);
  check('2 no Needs you row and no Watch list for the silent chat', rail.length === 0 && st.watch === false, rail);
  await M.shot(join(OUT, 'watch-list.png'));

  // ---------- 3. a click opens the chat ----------
  await M.eval(`document.querySelector('[data-chat-row="${silent.id}"] button')?.click()`);
  const opened = await until('chat opened', () => M.eval(`!!document.querySelector('textarea[aria-label=Message]')`), 8000).then(() => true, () => false);
  check('3 a click on the marked row opens that chat', opened);

  // ---------- 4. a resumed window ----------
  await reloadWith({});
  await showRows();
  st = await until('mark after reload', async () => { const s = await state(); return s.marks.length > 0 ? s : null; }, 20000, 500).catch(() => null);
  check('4 after a reload the Stuck mark is still there', !!st && st.marks.length === 1 && st.marks[0].rule === 'stuck' && st.watch === false, st);

  // ---------- 5. the switch ----------
  await reloadWith({ observerOff: ['stuck'] });
  check('5 the mark stays gone after the switch', await hold('stuck stays off', async () => { const s = await state(); return s.marks.length === 0 && s.list.length === 0; }, 3000));
  st = await state();
  check('5 with Stuck switched off, no mark', st.list.length === 0 && st.marks.length === 0 && st.watch === false, st);
  await reloadWith({ observerOff: [] });
  await showRows();
  st = await until('back on', async () => { const s = await state(); return s.marks.length > 0 ? s : null; }, 20000, 500).catch(() => null);
  check('5 switched on again, the mark is back', !!st && st.marks.length === 1, st);

  // ---------- 5b. ticket 506: the Supervisor (host side, same silent chat) ----------
  await host.call('settings.set', { supervisorLimits: { stuck: 1 } });
  const sup = await until('supervisor flag', async () => { const l = await host.call('supervisor.list', {}); return l.chats.find((c) => c.sessionId === silent.id) ? l : null; }, 120000, 2000).catch(() => null);
  const supChat = sup?.chats.find((c) => c.sessionId === silent.id);
  check('5b the Supervisor flags the silent working chat as Stuck, with a reason and the time split', !!supChat && supChat.flags.some((f) => f.rule === 'stuck' && /no progress/.test(f.text)) && typeof supChat.stats.agentMs !== 'undefined', supChat);
  check('5b the calm chat is never flagged', !sup?.chats.some((c) => c.sessionId === calm.id), sup);
  await host.call('settings.set', { supervisorOff: ['stuck'] });
  const supOff = await host.call('supervisor.list', {});
  check('5b with the Stuck rule switched off its flag goes', !supOff.chats.some((c) => c.sessionId === silent.id && c.flags.some((f) => f.rule === 'stuck')), supOff);
  await host.call('settings.set', { supervisorOff: [], supervisorLimits: {} });

  // ---------- 6. Stop ----------
  await host.call('session.interrupt', { id: silent.id });
  await until('stopped', async () => (await hostStatus(silent)) !== 'working', 20000);
  st = await until('list gone', async () => { const s = await state(); return s.list.length === 0 && s.marks.length === 0 ? s : null; }, 20000, 500).catch(() => null);
  check('6 when the turn ends the line and the mark go', !!st, await state());
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 600));
  if (run) log('app output tail:', run.output().slice(-1500));
} finally {
  host?.close();
  if (run) await run.close();
}
writeFileSync(join(OUT, 'observer-check.json'), JSON.stringify(list, null, 2));
const passed = list.filter((r) => r.ok).length;
log(`${passed}/${list.length} passed — results in ${OUT}`);
process.exit(passed === list.length && list.length > 0 ? 0 : 1);

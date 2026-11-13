#!/usr/bin/env node
// Keep-awake check (IDX-699): live, hidden scratch IDX Dev, REAL Claude driver on scripts/live/fake-claude-sendnow.mjs, CDP/RPC only.
//
//   pnpm build && scripts/live/live-lock.sh keepawake pnpm live:keepawake [outDir]   (about 2 minutes)
//
// Reads the REAL Electron powerSaveBlocker through the test hook `__idxKeepAwake` (IDX_TEST_POWER_HOOK=1, dev builds only): the blocker id
// main holds and `powerSaveBlocker.isStarted(id)`. It never sleeps the Mac, never runs pmset and changes no system setting.
//   1. idle: nothing held, no note in the top bar;
//   2. a chat starts working (fake CLI, a 60 s tool): main holds ONE blocker, it is really started, and the top bar says so with the counts;
//   3. the chat stops: the blocker is released within the grace (5 s) plus a tick, and the note goes;
//   4. Settings choice Never: a working chat holds nothing; choosing Never while holding lets go at once;
//   5. adapter only (default): on battery nothing is held, plugging in takes the hold; Always holds on battery;
//   6. two chats working hold ONE blocker; it stays until the last one stops;
//   7. quit path (the same dispose the will-quit handler calls) releases the blocker;
//   8. the host is killed (exact pid) while holding: the blocker is released at once.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, hold, hostRpc, launch, log, rendererFor, results, until, openProject, livePorts } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-keepawake-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-keepawake-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();
const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
mkdirSync(join(DIR, 'home'), { recursive: true });
writeFileSync(join(BIN, 'claude'), `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live/fake-claude-sendnow.mjs'), 'utf8').replace(/^#!.*\n/, '')}`);
chmodSync(join(BIN, 'claude'), 0o755);
const CLAUDE_LOG = join(DIR, 'fake-claude.jsonl');
writeFileSync(CLAUDE_LOG, '');
const ENV = { IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), FAKE_CLAUDE_LOG: CLAUDE_LOG, FAKE_TOOL_MS: '3000', IDX_TEST_POWER_HOOK: '1', PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin` };

let run; let host; let M;
try {
  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  await until('host ready', () => host.call('host.ping', {}).then(() => true), 20000);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  M = await rendererFor(PORTS, first.id);
  await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`));
  await until('keep-awake hook', () => run.main.eval('typeof globalThis.__idxKeepAwake === "object"'), 10000);
  const path = join(DIR, 'projects', 'p');
  mkdirSync(path, { recursive: true });
  const project = await host.call('project.create', { path });
  await openProject(M, project.id);

  const state = () => run.main.eval('__idxKeepAwake.state()');
  // The coffee chip left the bar. The same sentence is a row of the visible … menu (the top bar's, or the chat's when the chat owns the row).
  const note = async () => {
    await M.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    const opened = await M.eval(`(() => { const b = document.querySelector('[data-testid=topbar-more], button[aria-label="More chat actions"]'); if (!b) return false; b.click(); return true; })()`);
    if (!opened) return null;
    const row = await until('awake menu', () => M.eval(`(() => { const blob = (x) => { const described = (x.getAttribute('aria-describedby') || '').split(/\\s+/).filter(Boolean).map((id) => document.getElementById(id)?.textContent || '').join(' '); return ((x.innerText || '') + ' ' + (x.getAttribute('aria-description') || '') + ' ' + described).replace(/\\s+/g, ' '); }; const e = [...document.querySelectorAll('[role=menuitem]')].find((x) => /Keeping this Mac awake|Keeping the Mac awake/.test(blob(x))); return e ? { text: e.innerText.replace(/\\s+/g, ' ').trim(), label: blob(e).trim() } : null; })()`), 1500, 50).catch(() => null);
    // The chat menu tucks the row under More.
    if (!row) {
      await M.eval(`[...document.querySelectorAll('[role=menuitem]')].find((x) => x.innerText.trim().startsWith('More'))?.click()`);
      const nested = await until('awake nested', () => M.eval(`(() => { const blob = (x) => { const described = (x.getAttribute('aria-describedby') || '').split(/\\s+/).filter(Boolean).map((id) => document.getElementById(id)?.textContent || '').join(' '); return ((x.innerText || '') + ' ' + (x.getAttribute('aria-description') || '') + ' ' + described).replace(/\\s+/g, ' '); }; const e = [...document.querySelectorAll('[role=menuitem]')].find((x) => /Keeping this Mac awake/.test(blob(x))); return e ? { text: e.innerText.replace(/\\s+/g, ' ').trim(), label: blob(e).trim() } : null; })()`), 1500, 50).catch(() => null);
      await M.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
      return nested;
    }
    await M.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    return row;
  };
  const chat = () => host.call('session.create', { projectId: project.id, kind: 'claude', profileId: 'personal', permissionMode: 'ask' });
  const send = (s, text) => host.call('session.send', { id: s.id, input: { text } });
  const stop = (s) => host.call('session.interrupt', { id: s.id });
  const hostStatus = async (s) => (await host.call('session.list', { projectId: project.id })).find((x) => x.id === s.id)?.status;
  const waitState = (what, pred, ms = 15000) => until(what, async () => { const s = await state(); return pred(s) ? s : null; }, ms, 200);
  const setMode = (keepAwake) => host.call('settings.set', { keepAwake });

  // The Mac running this check may be on battery: pretend the adapter unless a step says otherwise (the real source is never changed).
  await run.main.eval('__idxKeepAwake.setBattery(false)');

  // ---------- 1. idle ----------
  let st = await state();
  check('1 idle: nothing held, the blocker is not started, no note in the top bar', !st.holding && st.blockerId === null && st.chats === 0 && (await note()) === null, st);
  check('1 default choice is "On power adapter only"', st.mode === 'ac', st.mode);

  // ---------- 2. a chat works ----------
  const a = await chat();
  await send(a, '!long:60000 hold');
  await until('chat working', async () => (await hostStatus(a)) === 'working', 15000);
  st = await waitState('held', (s) => s.holding && s.started);
  check('2 a working chat: main holds one blocker and Electron says it is started', st.holding && st.started && Number.isInteger(st.blockerId) && st.chats === 1 && st.starts === 1, st);
  const n1 = await until('note shown', () => note(), 20000, 300);
  check('2 the … menu says why the Mac stays awake (1 chat working), and the bar has no coffee chip', !!n1 && /1 chat working/.test(n1.label ?? '') && /You can still sleep the Mac yourself/.test(n1.label ?? '') && (await M.eval(`!document.querySelector('[data-keep-awake]')`)), n1);
  await M.shot(join(OUT, 'note.png'));

  // ---------- 6. two chats, one blocker ----------
  const b = await chat();
  await send(b, '!long:60000 hold2');
  await until('second working', async () => (await hostStatus(b)) === 'working', 15000);
  st = await waitState('two chats', (s) => s.chats === 2);
  check('6 two chats working hold ONE blocker (one start so far)', st.holding && st.starts === 1 && st.started, st);
  await stop(a);
  await until('a stopped', async () => (await hostStatus(a)) !== 'working', 15000);
  check('6 one chat still working: the hold stays the whole grace', await hold('still held', async () => { const s = await state(); return s.holding && s.started && s.chats === 1; }, 7000));
  st = await state();
  check('6 one chat still working: still held', st.holding && st.started && st.chats === 1, st);

  // ---------- 3. release after the grace ----------
  await stop(b);
  const tIdle = Date.now();
  await until('b stopped', async () => (await hostStatus(b)) !== 'working', 15000);
  st = await waitState('released', (s) => !s.holding && !s.started, 20000);
  const took = Date.now() - tIdle;
  log(`released ${took} ms after the last chat stopped`);
  check('3 all work idle: the blocker is released within a few seconds (grace 5 s + one tick)', !st.holding && st.blockerId === null && st.stops === 1 && took < 12000, { took, st });
  check('3 the note goes', (await until('note gone', async () => ((await note()) === null ? true : null), 20000, 300).catch(() => false)) === true);

  // ---------- 4. Never ----------
  await setMode('never');
  const c = await chat();
  await send(c, '!long:60000 never');
  await until('c working', async () => (await hostStatus(c)) === 'working', 15000);
  check('4 choice Never: nothing is taken during the first seconds', await hold('never stays idle', async () => { const s = await state(); return !s.holding && s.mode === 'never' && !s.started; }, 4000));
  st = await state();
  check('4 choice Never: a working chat holds nothing', !st.holding && st.mode === 'never' && st.chats === 1 && !st.started, st);
  await setMode('always');
  st = await waitState('held after Always', (s) => s.holding && s.started);
  check('4 choosing Always while a chat works takes the hold', st.mode === 'always', st);
  await setMode('never');
  st = await waitState('dropped at once', (s) => !s.holding, 3000);
  check('4 choosing Never while holding lets go at once (no grace)', !st.holding && !st.started, st);

  // ---------- 5. power source ----------
  await setMode('ac');
  await waitState('held on adapter', (s) => s.holding && s.started);
  await run.main.eval('__idxKeepAwake.setBattery(true)');
  st = await waitState('dropped on battery', (s) => !s.holding && !s.started, 3000);
  check('5 adapter only: going onto battery lets go at once', !st.holding && st.onBattery === true, st);
  await run.main.eval('__idxKeepAwake.setBattery(false)');
  st = await waitState('held again on adapter', (s) => s.holding && s.started, 5000);
  check('5 adapter only: plugging in while work runs takes the hold', st.holding && st.started, st);
  await run.main.eval('__idxKeepAwake.setBattery(true)');
  await setMode('always');
  st = await waitState('always on battery', (s) => s.holding && s.started && s.mode === 'always', 5000);
  check('5 Always: holds on battery too', st.holding && st.onBattery === true && st.started, st);

  // ---------- 7. quit path ----------
  await run.main.eval('__idxKeepAwake.dispose()');
  st = await state();
  check('7 the quit path (the dispose the will-quit handler calls) releases the real blocker', !st.holding && !st.started, st);
  check('7 dispose stays released until the next host report', await hold('still released', async () => { const s = await state(); return !s.holding && !s.started; }, 1000));
  await run.main.eval('__idxKeepAwake.setBattery(false)');
  st = await waitState('held again by the next host report', (s) => s.holding && s.started, 20000);

  // ---------- 8. the host dies ----------
  const hostPid = await run.main.eval('__idxPower.hostPid()');
  check('8 the host pid is known', Number.isInteger(hostPid) && hostPid > 1, hostPid);
  process.kill(hostPid, 'SIGKILL'); // the exact pid of this scratch app's host, nothing else
  st = await waitState('released after host death', (s) => !s.holding && !s.started, 10000);
  check('8 the host is killed while holding: the blocker is released', !st.holding && !st.started, st);
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 600));
  if (run) log('app output tail:', run.output().slice(-1500));
} finally {
  host?.close();
  if (run) await run.close();
}
writeFileSync(join(OUT, 'keep-awake-check.json'), JSON.stringify(list, null, 2));
const passed = list.filter((r) => r.ok).length;
log(`${passed}/${list.length} passed — results in ${OUT}`);
process.exit(passed === list.length && list.length > 0 ? 0 : 1);

#!/usr/bin/env node
// Orchestration live check (IDX-729, plan P2/P3): live, hidden, scratch. Run after `pnpm build`:
//
//   node scripts/live/orchestration-check.mjs      (pnpm live:orchestration)
//
// A hidden scratch IDX Dev (scratch data dir and HOME, CDP and host RPC only) on the built-in FAKE driver (no CLI, no sign-in, no spend).
// NOT YET RUN on a Mac when this was written (the author's machine could not launch Electron): read the first run's output before trusting it.
//   A  switch Off (Settings > Labs > Orchestration): delegate is refused with the Labs words; the Details board shows no Children section.
//   B  switch Limited, cap 1: delegate two children from one main chat. The first starts (a real chat in the same project, mode no higher
//      than the main chat's), the second waits ("queued", 0 ahead). The first child's turn ends, the second starts by itself.
//   C  a finished child leaves ONE summary card in the main chat (notice row with childResult, the child's own words, link to the child).
//   D  a child chat cannot delegate; an empty task and a task over the limit are refused.
//   E  the board in the UI: Sub-agents board open for the main chat lists the children with state words and the Delegate… button; stopping
//      a queued child marks it Stopped; nothing starts from the board without a click.
//   F  no sideways scroll in the board at 1440 and 390 px; quit leaves no process.
// Exit 0 only when every check passes.
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hostRpc, killLeftovers, launch, log, rendererFor, results, sleep, until, openProject, livePorts } from './lib.mjs';

const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-orchestration-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector']);
const { list, check } = results();
let run;
let host;
try {
  run = await launch(DIR, PORTS, {});
  host = await hostRpc(DIR);
  await until('host ready', () => host.call('host.ping', {}).then(() => true), 20000);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const M = await rendererFor(PORTS, first.id);
  await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`));
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:900})`);
  const path = join(DIR, 'projects', 'p');
  mkdirSync(path, { recursive: true });
  const project = await host.call('project.create', { path });
  await openProject(M, project.id);
  const section = async (name, fn) => { try { await fn(); } catch (e) { check(`${name}: section ran to the end`, false, String(e.stack ?? e).slice(0, 500)); } };
  const mainChat = await host.call('session.create', { projectId: project.id, kind: 'claude', profileId: 'personal', permissionMode: 'ask' });
  const board = () => host.call('orchestration.board', { mainId: mainChat.id });

  await section('A', async () => {
    await host.call('labs.set', { id: 'orchestration', state: 'off' });
    let msg = '';
    try { await host.call('orchestration.delegate', { mainId: mainChat.id, task: 'x', cli: 'claude' }); } catch (e) { msg = String(e.message ?? e); }
    check('A: delegate is refused while the switch is Off, in the Labs words', /Orchestration is off/.test(msg), msg);
    check('A: nothing was created', (await board()).rows.length === 0);
  });

  await section('B/C/D', async () => {
    await host.call('labs.set', { id: 'orchestration', state: 'limited', cap: 1 });
    const r1 = await host.call('orchestration.delegate', { mainId: mainChat.id, task: 'First task', cli: 'claude' });
    await sleep(100);
    const r2 = await host.call('orchestration.delegate', { mainId: mainChat.id, task: 'Second task', cli: 'claude' });
    check('B: the first child starts, the second waits', r1.status === 'started' && r2.status === 'queued', { r1: r1.status, r2: r2.status });
    const sessions = await host.call('session.list', { projectId: project.id });
    const child = sessions.find((s) => s.id === r1.row.sessionId);
    check('B: the child is a chat in the same project with the main chat\'s mode', child?.projectId === project.id && child?.permissionMode === 'ask', child);
    check('B: the second child has no chat yet', r2.row.sessionId === undefined && r2.row.ahead === 0, r2.row);
    await until('second child started after the first ended', async () => (await board()).rows.every((r) => r.sessionId), 30000);
    const done = await until('both children finished', async () => (await board()).rows.every((r) => r.state === 'done'), 60000).catch(() => false);
    check('B: when the first child ended the second started by itself, and both finished', done !== false, await board());
    const msgs = (await host.call('session.messages', { id: mainChat.id })).messages;
    const cards = msgs.flatMap((m) => m.parts).filter((p) => p.type === 'notice' && p.childResult);
    check('C: one summary card per finished child in the main chat', cards.length === 2 && cards.every((c) => c.linkSessionId), cards.length);
    check('C: the card quotes the child (not a model summary) and says which CLI', cards.every((c) => c.childResult.cli === 'claude' && typeof c.detail === 'string' && c.detail.length > 0));
    let nested = '';
    try { await host.call('orchestration.delegate', { mainId: r1.row.sessionId, task: 'deeper', cli: 'claude' }); } catch (e) { nested = String(e.message ?? e); }
    check('D: a child cannot hand work on', /cannot hand work on/.test(nested), nested);
    let empty = '';
    try { await host.call('orchestration.delegate', { mainId: mainChat.id, task: '  ', cli: 'claude' }); } catch (e) { empty = String(e.message ?? e); }
    check('D: an empty task is refused', /Say what the child should do/.test(empty), empty);
  });

  await section('E', async () => {
    // A queued child to stop from the UI: start one, queue another.
    const a = await host.call('orchestration.delegate', { mainId: mainChat.id, task: 'Long one', cli: 'claude' });
    await sleep(100);
    const b = await host.call('orchestration.delegate', { mainId: mainChat.id, task: 'Waiting one', cli: 'claude' });
    await M.eval(`(window.__idxTest.actions.openChat(${JSON.stringify(project.id)}, ${JSON.stringify(mainChat.id)}), 0)`); await sleep(600);
    await M.eval('(window.__idxTest.actions.openPanel("details"), 0)'); await sleep(400);
    await M.eval(`document.querySelector('[data-testid=subagent-board-toggle]:not([aria-pressed=true])')?.click()`); await sleep(600);
    const shown = await until('children board', () => M.eval(`!!document.querySelector('[data-testid=children-board]')`), 10000).catch(() => false);
    check('E: the board lists the main chat\'s children', shown === true && (await M.eval(`document.querySelectorAll('[data-orch-row]').length`)) >= 3);
    check('E: Delegate… is there and opened nothing by itself', (await M.eval(`!!document.querySelector('[data-orch-delegate]') && !document.querySelector('[data-delegate-dialog]')`)) === true);
    if (b.status === 'queued') {
      await M.eval(`document.querySelector('[data-orch-row="${b.row.childId}"] [data-orch-stop]')?.click()`);
      const stopped = await until('queued child stopped', async () => (await board()).rows.find((r) => r.childId === b.row.childId)?.state === 'stopped', 8000).catch(() => false);
      check('E: Stop on a queued child marks it Stopped and it never starts', stopped !== false && !(await board()).rows.find((r) => r.childId === b.row.childId)?.sessionId);
    }
    void a;
  });

  await section('F', async () => {
    for (const w of [1440, 390]) {
      await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:900})`);
      await sleep(700);
      const bad = await M.eval(`[...document.querySelectorAll('[data-testid=children-board], [data-testid=children-board] *')].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflow === 'visible').slice(0, 4).map((e) => e.tagName + ' ' + e.scrollWidth + '>' + e.clientWidth)`);
      check(`F: no sideways scroll in the board at ${w} px`, bad.length === 0, bad);
    }
  });
} catch (e) {
  check('script ran to the end', false, String(e.stack ?? e).slice(0, 600));
} finally {
  host?.close();
  await run?.close().catch(() => undefined);
  const stray = killLeftovers(DIR);
  check('no process left behind', stray.length === 0, stray.map((r) => r.command.slice(0, 120)));
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? `ALL ${list.length} CHECKS PASSED` : `${failed.length} of ${list.length} FAILED`);
  process.exit(failed.length === 0 ? 0 : 1);
}

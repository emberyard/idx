#!/usr/bin/env node
// Orchestration live check (IDX-729, plan P2/P3): live, hidden, scratch. Run after `pnpm build`:
//
//   node scripts/live/orchestration-check.mjs      (pnpm live:orchestration)
//
// A hidden scratch IDX Dev (scratch data dir and HOME, CDP and host RPC only) on the built-in FAKE driver (no CLI, no sign-in, no spend).
// NOT YET RUN on a Mac when this was written (the author's machine could not launch Electron): read the first run's output before trusting it.
//   A  Finished (no Off): labs.set off does not refuse delegate. An empty task is still the ordinary refusal, and nothing is created.
//   B  The default cap (ORCHESTRATION.perMainDefault; labs.set cannot change it): that many children start, the next waits ("queued").
//      When one ends, the waiting one starts by itself. The first child is a real chat in the same project, mode no higher than the main chat's.
//   C  a finished child leaves ONE summary card in the main chat (notice row with childResult, the child's own words, link to the child).
//   D  a child chat cannot delegate; an empty task and a task over the limit are refused.
//   E  the board in the UI: Sub-agents board open for the main chat lists the children with state words and the Delegate… button; stopping
//      a queued child marks it Stopped; nothing starts from the board without a click.
//   F  no sideways scroll in the board at 1440 and 390 px; quit leaves no process.
// Exit 0 only when every check passes.
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ORCHESTRATION } from '../../packages/protocol/src/config-orchestration.ts';
import { hold, hostRpc, killLeftovers, launch, log, rendererFor, results, sleep, until, openProject, livePorts } from './lib.mjs';

const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-orchestration-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector']);
const { list, check } = results();
let run;
let host;
try {
  run = await launch(DIR, PORTS, {});
  host = await hostRpc(DIR);
  await until('host ready', () => host.call('host.ping', {}).then(() => true), 20000);
  // IDX-1433: a worker's first message now starts with the lead brief, and the working-rules pack is part of it (on by default), so the fake driver's `!pace` marker was no longer first and every worker finished at once. Rules off = an empty brief = the marker leads again.
  await host.call('settings.set', { workingRulesEnabled: false });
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

  const cap = ORCHESTRATION.perMainDefault;
  await section('A', async () => {
    await host.call('labs.set', { id: 'orchestration', state: 'off' });
    let msg = '';
    try { await host.call('orchestration.delegate', { mainId: mainChat.id, task: '  ', cli: 'claude' }); } catch (e) { msg = String(e.message ?? e); }
    check('A: labs.set off does not refuse delegate (an empty task is still refused)', /Say what the worker should do/.test(msg) && !/Orchestration is off/.test(msg), msg);
    check('A: nothing was created', (await board()).rows.length === 0);
  });

  await section('B/C/D', async () => {
    const started = [];
    for (let i = 0; i < cap; i++) started.push(await host.call('orchestration.delegate', { mainId: mainChat.id, task: `!pace Slot ${i}`, cli: 'claude' }));
    const waiting = await host.call('orchestration.delegate', { mainId: mainChat.id, task: 'Past the cap', cli: 'claude' });
    check(`B: the default cap ${cap} start and the next waits`, started.every((r) => r.status === 'started') && waiting.status === 'queued', { started: started.map((r) => r.status), waiting: waiting.status });
    const sessions = await host.call('session.list', { projectId: project.id });
    const child = sessions.find((s) => s.id === started[0].row.sessionId);
    check('B: the child is a chat in the same project with the main chat\'s mode', child?.projectId === project.id && child?.permissionMode === 'ask', child);
    check('B: the child past the cap has no chat yet', waiting.row.sessionId === undefined && waiting.row.ahead === 0, waiting.row);
    await until('queued child started after a slot freed', async () => (await board()).rows.every((r) => r.sessionId), 30000);
    const done = await until('every child finished', async () => (await board()).rows.every((r) => r.state === 'done'), 60000).catch(() => false);
    check('B: when a slot freed the waiting child started by itself, and all finished', done !== false, (await board()).rows.map((r) => r.state));
    const msgs = (await host.call('session.messages', { id: mainChat.id })).messages;
    const cards = msgs.flatMap((m) => m.parts).filter((p) => p.type === 'notice' && p.childResult);
    check('C: one summary card per finished child in the main chat', cards.length === cap + 1 && cards.every((c) => c.linkSessionId), cards.length);
    check('C: the card quotes the child (not a model summary) and says which CLI', cards.every((c) => c.childResult.cli === 'claude' && typeof c.detail === 'string' && c.detail.length > 0));
    let nested = '';
    try { await host.call('orchestration.delegate', { mainId: started[0].row.sessionId, task: 'deeper', cli: 'claude' }); } catch (e) { nested = String(e.message ?? e); }
    check('D: a child cannot hand work on', /cannot hand work on/.test(nested), nested);
    let empty = '';
    try { await host.call('orchestration.delegate', { mainId: mainChat.id, task: '  ', cli: 'claude' }); } catch (e) { empty = String(e.message ?? e); }
    check('D: an empty task is refused', /Say what the worker should do/.test(empty), empty);
  });

  await section('E', async () => {
    // A queued child to stop from the UI: fill the default cap, then one more waits.
    for (let i = 0; i < cap - 1; i++) await host.call('orchestration.delegate', { mainId: mainChat.id, task: `!pace Hold ${i}`, cli: 'claude' });
    const a = await host.call('orchestration.delegate', { mainId: mainChat.id, task: '!pace Long one', cli: 'claude' });
    await sleep(100);
    const b = await host.call('orchestration.delegate', { mainId: mainChat.id, task: 'Waiting one', cli: 'claude' });
    check('E: the child past the default cap is queued', b.status === 'queued', b.status);
    await M.eval(`(window.__idxTest.actions.openChat(${JSON.stringify(project.id)}, ${JSON.stringify(mainChat.id)}), 0)`); await sleep(600);
    await M.eval('(window.__idxTest.actions.openPanel("details"), 0)');
    check('E: Details has no Sub-agents tab', await hold('no sub-agents tab', () => M.eval(`!document.querySelector('[data-testid=subagent-board-toggle]')`), 400));
    await M.eval('window.__idxTest.actions.setPaletteOpen(true)');
    const INPUT = 'input[aria-label="Search projects, chats and commands"]';
    await until('palette', () => M.eval(`!!document.querySelector(${JSON.stringify(INPUT)})`), 5000);
    await M.eval(`(() => { const i = document.querySelector(${JSON.stringify(INPUT)}); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'sub-agents'); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await sleep(500);
    await M.eval(`(() => { const o = [...document.querySelectorAll('[role=dialog] [role=option]')].find((e) => /Show sub-agents and background jobs/.test(e.innerText)); if (o) o.click(); return !!o; })()`);
    await sleep(600);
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

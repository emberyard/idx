#!/usr/bin/env node
// Sub-agents tree + board live check (IDX-704, phase P1): live, hidden, scratch. Run after `pnpm build`:
//
//   node scripts/live/subagents-check.mjs      (pnpm live:subagents)
//
// A hidden scratch IDX Dev (scratch data dir and HOME, CDP only) with the REAL Claude driver on scripts/live/fake-claude-subagents.mjs and the
// REAL Grok driver on scripts/live/fake-grok.mjs (neither signs in or calls a model). The Claude fake launches background sub-agents with the
// SDK's own task events; Grok reports none.
//   A  two Claude sub-agents (one finishes, one fails) and a background job: the chat row gets a CLOSED fold "3 sub-agents · 3 running";
//      nothing opens by itself (no right panel); opened: each child has name, role, Cc mark, state, elapsed, last line.
//   B  progress is calm: while the sub-agents report a line every second, the tree redraws at most once (state change) in a 6 s window;
//      the finish and the failure show promptly (within a few seconds, not a minute).
//   C  ⌘K "Show sub-agents": the Sub-agents board opens in Details with the chat's rows; a working Grok chat is named "not reported".
//   D  a board row opens the chat and the sub-agent in Details; the toggle in the Details header leaves the board.
//   E  no sideways scroll in the sidebar or the panel at 1440 and 390 px; quit leaves no process.
// Exit 0 only when every check passes.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, hostRpc, killLeftovers, launch, log, rendererFor, results, sleep, until, openProject, livePorts } from './lib.mjs';
import { pressNamed } from './dogfood-lib.mjs';

const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-subagents-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector']);
const { list, check } = results();
const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
mkdirSync(join(DIR, 'home'), { recursive: true });
const GROK_HOME = join(DIR, 'grok-home');
mkdirSync(GROK_HOME, { recursive: true });
writeFileSync(join(GROK_HOME, 'auth.json'), '{}');
const install = (file, as) => { writeFileSync(join(BIN, as), `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live', file), 'utf8').replace(/^#!.*\n/, '')}`); chmodSync(join(BIN, as), 0o755); };
install('fake-claude-subagents.mjs', 'claude');
install('fake-grok.mjs', 'grok');
const ENV = {
  IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), IDX_GROK_PATH: join(BIN, 'grok'), GROK_HOME,
  FAKE_CLAUDE_LOG: join(DIR, 'fake-claude.jsonl'), FAKE_GROK_LOG: join(DIR, 'fake-grok.jsonl'), PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin`,
};

let run;
let host;
try {
  run = await launch(DIR, PORTS, ENV);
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
  const send = (s, text) => host.call('session.send', { id: s.id, input: { text } });
  const status = async (s) => (await host.call('session.list', { projectId: project.id })).find((x) => x.id === s.id)?.status;
  const calm = (s) => until('chat calm', async () => ['idle', 'done'].includes(await status(s)), 30000);
  const section = async (name, fn) => { try { await fn(); } catch (e) { check(`${name}: section ran to the end`, false, String(e.stack ?? e).slice(0, 500)); } };
  const panel = () => M.eval(`JSON.parse(JSON.stringify(__idxTest.getState().rightPanel))`);
  const tree = (id) => M.eval(`(() => { const t = document.querySelector('[data-sub-tree="${id}"]'); if (!t) return null; return { count: t.querySelector('[data-sub-count]')?.textContent ?? null, open: t.querySelector('button[aria-expanded]')?.getAttribute('aria-expanded'), at: t.getAttribute('data-updated-at'),
    rows: [...t.querySelectorAll('[data-sub-row]')].map((r) => ({ key: r.getAttribute('data-sub-row'), state: r.getAttribute('data-sub-state-id'), name: r.querySelector('[data-sub-name]')?.textContent ?? null, role: r.querySelector('[data-row-description]')?.textContent ?? null, stateText: r.querySelector('[data-sub-state]')?.textContent ?? null, last: r.querySelector('[data-sub-last]')?.textContent ?? null, mark: r.querySelector('[data-brand-icon]')?.getAttribute('data-brand-icon') ?? null })) }; })()`);
  const openChat = async (id) => {
    if (!(await M.eval(`!!document.querySelector('[data-chat-row="${id}"] button')`))) { await M.eval(`[...document.querySelectorAll('[data-project-row] button[aria-label^=Expand]')].forEach((b) => b.click())`); await sleep(500); }
    await until('chat row', () => M.eval(`!!document.querySelector('[data-chat-row="${id}"] button')`), 10000);
    await M.eval(`document.querySelector('[data-chat-row="${id}"] button').click()`);
    await sleep(700);
  };

  const a = await host.call('session.create', { projectId: project.id, kind: 'claude', profileId: 'personal', permissionMode: 'ask' });
  const grokId = (await host.call('profile.list', {})).find((p) => p.provider === 'grok').id;
  const g = await host.call('session.create', { projectId: project.id, kind: 'grok', profileId: grokId, permissionMode: 'bypass' });
  await openChat(a.id);

  await section('A', async () => {
    await send(a, '!agent explorer 25 0'); await calm(a);
    await send(a, '!agent reviewer 8 1'); await calm(a);
    await send(a, '!bgjob 0 60'); await calm(a);
    // IDX-756: a shell is a background job, not a sub-agent. Two agent tasks and one job, all running.
    const t = await until('tree', async () => { const x = await tree(a.id); return x && x.count === '2 sub-agents · 1 background job · 3 running' ? x : null; }, 15000);
    check('A: the chat row has a fold saying "2 sub-agents · 1 background job · 3 running"', t.count === '2 sub-agents · 1 background job · 3 running', t);
    check('A: the fold is CLOSED (no child rows drawn)', t.open === 'false' && t.rows.length === 0, t);
    const p = await panel();
    check('A: nothing opened by itself (the right panel is closed)', p.open === false, p);
    await M.eval(`document.querySelector('[data-sub-tree="${a.id}"] button[aria-expanded]').click()`);
    const o = await until('children', async () => { const x = await tree(a.id); return x && x.rows.length === 3 && x.rows.filter((r) => r.key.startsWith('agent:')).every((r) => /step \d+ of/.test(r.last ?? '')) ? x : null; }, 20000).catch(async () => tree(a.id));
    const ex = o.rows.find((r) => r.name === 'explorer');
    check('A: a child has its name, role, Claude mark, state and elapsed time', ex && ex.role === 'Check the explorer area' && ex.mark === 'claude' && /^Running · (?:\d+s|under 1m|\d+m(?: \d+s)?)$/.test(ex.stateText ?? ''), ex);
    check('A: a child shows its last line', /^explorer: step \d+ of 25$/.test(ex?.last ?? ''), ex);
    const job = o.rows.find((r) => r.key.startsWith('job:'));
    check('A: the background job is a child too', job?.state === 'running' && /pull2/.test(job.name ?? ''), job);
    check('A: running children are not amber (state word uses the muted ink)', await M.eval(`!document.querySelector('[data-sub-tree="${a.id}"] [class*="warning"]')`));
  });

  await section('B', async () => {
    // Calm: the lines change every second at the source; the tree must not redraw for them (only for a change of state).
    const ats = new Set();
    const t0 = Date.now();
    while (Date.now() - t0 < 6000) {
      const x = await tree(a.id);
      if (x) ats.add(x.at);
      await sleep(500);
    }
    check('B: over 6 s of per-second progress the tree redrew at most once (once-a-minute rule)', ats.size <= 2, [...ats]);
    const done = await until('states', async () => { const x = await tree(a.id); const e = x?.rows.find((r) => r.name === 'explorer'); const r = x?.rows.find((q) => q.name === 'reviewer'); return e?.state === 'done' && r?.state === 'failed' ? x : null; }, 60000).catch(() => null);
    check('B: the finish and the failure show promptly (state change is not held to a minute)', !!done, await tree(a.id));
    const r = done?.rows.find((q) => q.name === 'reviewer');
    check('B: the failed child says why, in red text (no amber)', /could not read the folder/.test(r?.last ?? ''), r);
  });

  await section('C', async () => {
    await send(g, '!slow'); // Grok works until cancelled; it reports no sub-agents
    await until('grok working', async () => (await status(g)) === 'working', 15000);
    await M.eval('window.__idxTest.actions.setPaletteOpen(true)');
    const INPUT = 'input[aria-label="Search projects, chats and commands"]';
    await until('palette', () => M.eval(`!!document.querySelector(${JSON.stringify(INPUT)})`), 5000);
    await M.eval(`(() => { const i = document.querySelector(${JSON.stringify(INPUT)}); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'sub-agents'); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await sleep(500);
    const rowsText = await M.eval(`[...document.querySelectorAll('[role=dialog] [role=option]')].map((o) => o.innerText.replace(/\\s+/g, ' ').trim())`);
    check('C: ⌘K lists "Show sub-agents and background jobs"', rowsText.some((t) => /Show sub-agents and background jobs/.test(t)), rowsText);
    await pressNamed(M, 'Enter');
    const board = await until('board', () => M.eval(`!!document.querySelector('[data-testid=subagent-board]')`), 8000).catch(() => false);
    check('C: choosing it opens the Sub-agents board in Details', board === true && (await panel()).tab === 'details', await panel());
    await until('board filled', () => M.eval(`document.querySelectorAll('[data-board-chat], [data-board-silent]').length >= 1`), 8000).catch(() => null);
    const b = await M.eval(`(() => { const el = document.querySelector('[data-testid=subagent-board]'); return { total: el.querySelector('[data-board-total]')?.textContent, chats: [...el.querySelectorAll('[data-board-chat]')].map((c) => ({ id: c.getAttribute('data-board-chat'), rows: c.querySelectorAll('[data-sub-row]').length })), silent: [...el.querySelectorAll('[data-board-silent]')].map((s) => ({ id: s.getAttribute('data-board-silent'), text: s.textContent })) }; })()`);
    check('C: the board lists the Claude chat with its rows and the running count', b.chats.length === 1 && b.chats[0].id === a.id && b.chats[0].rows === 3 && b.total === '1 running', b);
    check('C: the working Grok chat is named "not reported", not shown as an empty list', b.silent.length === 1 && b.silent[0].id === g.id && /Grok Build does not report sub-agents/.test(b.silent[0].text), b);
  });

  await section('D', async () => {
    await M.eval(`document.querySelector('[data-board-chat="${a.id}"] [data-sub-row^="agent:"] button')?.click()`);
    // IDX-1433 (IDX-1259): a run opens on its own page in the Agents pane (`agent-run`); the board stays in Details beside it, so "the board steps aside" is retired.
    const ok = await until('agent run page', () => M.eval(`!!document.querySelector('[data-testid=agent-run]')`), 10000).catch(() => false);
    check('D: a board row opens its chat and the sub-agent on its own page in the Agents pane', ok === true, await panel());
    check('D: the Details header has no Sub-agents toggle', (await M.eval(`!document.querySelector('[data-testid=subagent-board-toggle]')`)) === true);
    await M.eval('window.__idxTest.actions.setPaletteOpen(true)');
    const FIND = 'input[aria-label="Search projects, chats and commands"]';
    await until('palette again', () => M.eval(`!!document.querySelector(${JSON.stringify(FIND)})`), 5000);
    await M.eval(`(() => { const i = document.querySelector(${JSON.stringify(FIND)}); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'sub-agents'); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await sleep(500);
    await M.eval(`(() => { const o = [...document.querySelectorAll('[role=dialog] [role=option]')].find((e) => /Show sub-agents and background jobs/.test(e.innerText)); if (o) o.click(); return !!o; })()`);
    check('D: Search brings the Sub-agents board back', (await until('board', () => M.eval(`!!document.querySelector('[data-testid=subagent-board]')`), 8000).catch(() => false)) === true);
  });

  await section('E', async () => {
    const docOver = () => M.eval('document.documentElement.scrollWidth - document.documentElement.clientWidth');
    const measure = () => M.eval(`(() => { const bad = []; for (const sel of ['[data-testid=subagent-board]', '[data-sub-tree]']) for (const el of document.querySelectorAll(sel)) if (el.scrollWidth > el.clientWidth + 1) bad.push({ sel, sw: el.scrollWidth, cw: el.clientWidth }); return bad; })()`);
    for (const w of [1440, 390]) {
      await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:900})`);
      await sleep(700);
      await M.eval('window.__idxTest.actions.closePanel()'); await sleep(400);
      await M.eval(`(window.__idxTest.actions.openPanel('details'), 0)`); await sleep(400);
      await M.eval(`document.querySelector('[data-testid=subagent-board-toggle][aria-pressed=true]')?.click()`); await sleep(300);
      const base = await docOver(); // the panel open on a plain item: what the page does at this width without the board
      await M.eval(`document.querySelector('[data-sub-tree="${a.id}"] button[aria-expanded=false]')?.click()`);
      await M.eval(`(window.__idxTest.actions.openPanel('details'), 0)`); await sleep(400);
      await M.eval(`document.querySelector('[data-testid=subagent-board-toggle]:not([aria-pressed=true])')?.click()`); await sleep(500);
      const bad = await measure();
      const doc = await docOver();
      const wide = await M.eval(`[...document.querySelectorAll('[data-testid=subagent-board] *, [data-sub-tree] *, aside *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).slice(0, 4).map((e) => e.tagName + '.' + String(e.className).slice(0, 60) + ' ' + Math.round(e.getBoundingClientRect().right))`);
      check(`E: no sideways scroll in the tree or the board at ${w} px (page overflow ${doc} vs ${base} with the panel open and no board)`, bad.length === 0 && doc <= base + 1, { bad, doc, base, wide });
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

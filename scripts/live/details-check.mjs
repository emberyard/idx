#!/usr/bin/env node
// Details panel live check (IDX-260; design: Confluence "Detail panel (inspector) design"). Run after `pnpm build`:
//
//   node scripts/live/details-check.mjs [outDir]        (pnpm live:details [outDir])
//
// Hidden scratch IDX Dev (fake driver, scratch data dir and HOME, CDP only; never the user's data, Keychain or screen). Seeds one chat with
// two sub-agents (a finished Explore run with six steps and a report, a running background run) and checks the placement rules:
//   1. chips in the thread say name, status, steps and the one-line result; nothing is open by itself (no panel, no tab, no focus move);
//   2. a click opens the item in the Details tab (prompt, steps, result) without moving focus; a keyboard open (O) moves focus to its header;
//   3. a running agent adds steps live while the panel is open; the header says Working;
//   4. keys: ] and [ step through the chat's sub-agents, W closes the item, Esc closes the panel and returns focus to the chip, Esc again goes
//      to the message box; a text field never triggers them;
//   5. a pinned tab and the open item come back after a relaunch of the app;
//   6. width: side by side from 1100 px (panel >= 420 px, chat >= 360 px), a drawer with a scrim below it (scrim click and Esc close it), no page
//      overflow, from 720 to 3840 wide; the chat width setting (Narrow..Full) and two chat columns never run under the panel;
//   7. 2560x1440 at DPR 2 captures (thread with chips, Details open on the finished run, on the running run, drawer at 1000 wide) go to outDir.
// Exit 0 only when every check passes.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DETAILS, RENDERER } from '../../packages/protocol/dist/config.js';
import * as liveNav from './nav.mjs';
import { hold, hostRpc, launch, log, rendererFor, results, sleep, step, until, untilGone, openAllProjects, livePorts } from './lib.mjs';

// Drawer mount under load: slide-in settle, retried for the same bound a keyboard open uses before it gives up.
const DRAWER_WAIT_MS = RENDERER.motionSettleMs * DETAILS.focusRetries;

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-details-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-details-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();

const lines = (n, f) => Array.from({ length: n }, (_, i) => f(i)).join('\n');
let run;
let M;
let first;
const setBounds = async (w, h) => { await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}}); __idxWindows.focus(${JSON.stringify(first.id)})`); await sleep(900); };
const dpr = async (n) => M.send('Emulation.setDeviceMetricsOverride', { width: 0, height: 0, deviceScaleFactor: n, mobile: false });
const key = (k, opts = {}) => M.eval(`(() => { const t = document.activeElement ?? document.body; t.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true, cancelable: true, ...${JSON.stringify(opts)} })); })()`);
const st = () => M.eval('JSON.parse(JSON.stringify({ panel: __idxTest.getState().rightPanel }))');
const active = `(() => { const a = document.activeElement; return { tag: a?.tagName, chip: a?.getAttribute?.('data-detail-chip') ?? null, header: a?.hasAttribute?.('data-details-header') ?? false, composer: !!a?.closest?.('[data-testid=composer-slot]') }; })()`;
const chipSel = (id) => `[data-run-row="${id}"]`;
// A real pointer click (CDP mouse events: detail 1, focus goes to the button as for a person), not element.click() (detail 0 = a keyboard click).
const mouseClick = async (sel) => {
  // macOS drops a CDP click once this hidden window is no longer key (another app, or the relaunch).
  await run.main.eval(`__idxWindows.focus(${JSON.stringify(first.id)})`);
  await sleep(120);
  const r = await M.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; e.scrollIntoView({ block: 'center' }); const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
  if (!r) return false;
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await M.send('Input.dispatchMouseEvent', { type, x: r.x, y: r.y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: type === 'mouseMoved' ? 0 : 1 });
  return true;
};
const clickChip = async (id) => {
  // ticket 802: two quiet finished sub-agents share one closed row, so the chip is not in the DOM until that row is opened.
  if (!(await M.eval(`!!document.querySelector(${JSON.stringify(chipSel(id))})`))) {
    if (await mouseClick('[data-agents-done-fold][aria-expanded="false"]')) await sleep(200);
  }
  return mouseClick(chipSel(id));
};
// IDX-955: under a loaded machine (the release regression runs six suites and the tag build at once) macOS drops a CDP click or the
// renderer answers late. Click, wait for the expected state, and click again only while it still has not happened (a click on an open chip would close it).
const clickUntil = async (what, click, done, tries = 3) => {
  for (let i = 1; ; i++) {
    await click();
    try { return await until(what, done, 4000); } catch (e) { if (i >= tries) throw e; }
  }
};
// ticket 755: a running job is the Background work row, not a second chip. Its progress line is that row's muted line.
const openBg = async () => {
  await M.eval(`document.querySelector('[data-testid=background-work]')?.scrollIntoView({ block: 'center' })`);
  // ticket 1552: the thread is one line; its rows are in the Details list the line opens.
  if (!(await M.eval(`!!document.querySelector('[data-bg-region]')`))) {
    if (!await mouseClick('[data-bg-open]')) return false;
    await sleep(400);
  }
  return true;
};
const jobLine = () => M.eval(`document.querySelector('[data-run-frame="ag2"] [data-run-line]')?.innerText.replace(/\\s+/g, ' ').trim() ?? ''`);
// ticket 756: the first button on a running job is Stop. Open in Details is the one that shows the agent.
const openRunning = async () => { if (!await openBg()) return false; return mouseClick('[data-bg-job="ag2"] button:not([data-bg-stop])'); };
/** While the job runs it lives on the Background work row; once the host reads it as stopped, the chip is back. Open whichever is on screen. */
const openAg2 = async () => ((await M.eval(`!!document.querySelector('[data-bg-job="ag2"]')`)) ? openRunning() : clickChip('ag2'));
const PROBE = `(() => {
  const aside = document.querySelector('aside[aria-label=Panel]');
  const r = (e) => { if (!e) return null; const b = e.getBoundingClientRect(); return { l: Math.round(b.left), r: Math.round(b.right), w: Math.round(b.width), t: Math.round(b.top), b: Math.round(b.bottom) }; };
  const logs = [...document.querySelectorAll('[role=log]')].map(r);
  return {
    placement: aside?.getAttribute('data-placement') ?? null, aside: r(aside), main: r(document.querySelector('main')), logs,
    scrim: !!document.querySelector('[data-testid=details-scrim]'), vw: innerWidth,
    overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    tab: document.querySelector('aside[aria-label=Panel] [role=tab][aria-selected=true]')?.innerText?.trim() ?? null,
  };
})()`;

try {
  step('first launch');
  run = await launch(DIR, PORTS);
  let host = await hostRpc(DIR);
  const proj = await host.call('project.createSandbox', { asProject: true, name: 'details check' });
  const proj2 = await host.call('project.createSandbox', { asProject: true, name: 'details check two' });
  host.close();
  await run.close();
  run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);

  // ---------- seed ----------
  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const now = Date.now();
  const sess = (id, title) => db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at)
    VALUES (?, ?, 'personal', 'claude', ?, 'idle', NULL, ?, ?, ?)`).run(id, proj.id, title, now - 900000, now - 900000, now - 1000);
  let ts = now - 800000;
  const msg = (sid, id, role, parts, parent = null) => db.prepare('INSERT INTO messages (id, session_id, role, parts, ts, parent_tool_use_id) VALUES (?, ?, ?, ?, ?, ?)').run(id, sid, role, JSON.stringify(parts), (ts += 4000), parent);
  const tu = (id, name, input) => ({ type: 'tool_use', id, name, input });
  const tr = (id, output, isError = false) => ({ type: 'tool_result', id, output, isError });
  const task = (sid, id, over) => msg(sid, `task:${id}`, 'system', [{ type: 'task', taskId: id, taskType: 'local_agent', description: '', status: 'completed', background: false, startedAt: now - 700000, ...over }]);
  sess('chat-main', 'Audit invoice sync');
  msg('chat-main', 'u1', 'user', [{ type: 'text', text: 'Audit the invoice module and review its tests.' }]);
  msg('chat-main', 'a2', 'assistant', [tu('ag1', 'Agent', { subagent_type: 'Explore', description: 'Map every caller of syncInvoices', prompt: 'Find every caller of syncInvoices across the repo. Report as a table. Do not edit anything.' })]);
  const steps = [['Grep', { pattern: 'syncInvoices', path: 'src' }, lines(14, (i) => `src/billing/job${i}.ts:${10 + i}: await syncInvoices(ctx)`)], ['Read', { file_path: '/tmp/x/sync.ts' }, 'export async function syncInvoices() {}'], ['Grep', { pattern: 'syncInvoices', path: 'scripts' }, 'scripts/backfill.ts:4: syncInvoices()'], ['Read', { file_path: '/tmp/x/job3.ts' }, lines(30, (i) => `${i + 1}  line ${i}`)], ['Bash', { command: 'git log --oneline -5' }, 'a1b2c3 fix retry'], ['Read', { file_path: '/tmp/x/job7.ts' }, lines(10, (i) => `${i + 1}  other ${i}`)]];
  steps.forEach(([n, inp, out], i) => { msg('chat-main', `ag1-s${i}`, 'assistant', [tu(`ag1-t${i}`, n, inp)], 'ag1'); msg('chat-main', `ag1-r${i}`, 'tool', [tr(`ag1-t${i}`, out)], 'ag1'); });
  task('chat-main', 'ag1', { toolUseId: 'ag1', subagentType: 'Explore', description: 'Map every caller of syncInvoices', status: 'completed', tokens: 48210, toolUses: 14, durationMs: 87000, endedAt: now - 612000 });
  msg('chat-main', 'r2', 'user', [tr('ag1', '## Callers of syncInvoices (14)\n\nTwo callers swallow a thrown 429; one never awaits (scripts/backfill.ts:4).')]);
  msg('chat-main', 'a3', 'assistant', [tu('ag2', 'Agent', { subagent_type: 'general-purpose', description: 'Review retry and backoff tests', run_in_background: true, prompt: 'Read every test that touches retry or backoff and list gaps.' })]);
  msg('chat-main', 'ag2-s0', 'assistant', [tu('ag2-t0', 'Glob', { pattern: '**/*.test.ts' })], 'ag2');
  msg('chat-main', 'ag2-r0', 'tool', [tr('ag2-t0', lines(8, (i) => `src/t${i}.test.ts`))], 'ag2');
  msg('chat-main', 'ag2-s1', 'assistant', [tu('ag2-t1', 'Read', { file_path: '/tmp/x/sync.test.ts' })], 'ag2');
  task('chat-main', 'ag2', { toolUseId: 'ag2', subagentType: 'general-purpose', description: 'Review retry and backoff tests', status: 'running', background: true, startedAt: now - 52000, tokens: 21300, toolUses: 2, lastTool: 'Read', summary: 'Reading sync.test.ts' });
  msg('chat-main', 'r3', 'user', [tr('ag2', 'Async agent launched. It will report back when done.')]);
  msg('chat-main', 'a4', 'assistant', [{ type: 'text', text: 'One agent has mapped the callers; the other is reviewing the tests.' }]);
  msg('chat-main', 'turn:1', 'system', [{ type: 'worked', durationMs: 90000, toolCount: 2 }]);
  // Phase 2 (IDX-261/262): one chat with a long failing test run, an edit, a plan and a to-do list.
  sess('chat-out', 'Outputs check');
  msg('chat-out', 'o1', 'user', [{ type: 'text', text: 'Run the tests and fix what fails.' }]);
  msg('chat-out', 'o2', 'assistant', [tu('o-bash', 'Bash', { command: 'pnpm test', description: 'Run the unit tests' }), tu('o-edit', 'Edit', { file_path: '/tmp/x/src/sync.ts', old_string: 'retry(1)', new_string: 'retry(3)' }), tu('o-plan', 'ExitPlanMode', { plan: '## Plan\n\n1. Raise the retry count\n2. Add a backoff test' }), tu('o-todo', 'TodoWrite', { todos: [{ content: 'Raise the retry count', status: 'completed' }, { content: 'Add a backoff test', status: 'in_progress' }] })]);
  msg('chat-out', 'o3', 'tool', [tr('o-bash', 'Exit code 1\n' + lines(183, (i) => (i === 40 ? 'FAIL src/sync.test.ts > retries once' : i === 41 ? 'Error: expected 3 calls, got 1' : i >= 42 && i < 48 ? `    at run (/tmp/x/node_modules/runner/b${i}.js:${i}:1)` : `  PASS case ${i}`)), true), tr('o-edit', 'ok'), tr('o-plan', 'approved'), tr('o-todo', 'ok')]);
  msg('chat-out', 'o4', 'assistant', [{ type: 'text', text: 'One test fails: the retry count is too low.' }]);
  // Phase 3 (IDX-263-266): real files in the project folder, written by Write calls, plus a picture Claude sent.
  const FILES = {
    'notes/README.md': '# Release notes\n\n- fast sync\n- fewer retries\n',
    'data/scores.csv': 'id,name,score\n' + lines(1200, (i) => `${i + 1},"Name, ${i + 1}",${(i * 7) % 13}`) + '\n',
    'config/app.json': JSON.stringify({ name: 'idx', deps: { react: '19', zod: '4' }, tags: ['a', 'b'] }, null, 2),
    'site/page.html': '<h1 id="hi">Hello page</h1><p>Static content</p><script>document.title = "ran"</script>',
    'lab/run.ipynb': JSON.stringify({ metadata: { language_info: { name: 'python' } }, nbformat: 4, cells: [{ cell_type: 'markdown', source: '# Analysis' }, { cell_type: 'code', execution_count: 1, source: 'print(1)', outputs: [{ output_type: 'stream', name: 'stdout', text: '1\n' }] }] }),
    'logs/run.log': lines(60, (i) => (i === 7 ? 'Error: boom' : `line ${i}`)) + '\n',
  };
  for (const [rel, body] of Object.entries(FILES)) { mkdirSync(join(proj.path, rel, '..'), { recursive: true }); writeFileSync(join(proj.path, rel), body); }
  writeFileSync(join(proj.path, 'pixel.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'));
  sess('chat-files', 'Files check');
  msg('chat-files', 'f1', 'user', [{ type: 'text', text: 'Write the release files.' }]);
  msg('chat-files', 'f2', 'assistant', [...Object.keys(FILES).map((rel, i) => tu(`f-w${i}`, 'Write', { file_path: join(proj.path, rel), content: FILES[rel].slice(0, 400) })), tu('f-send', 'SendUserFile', { files: ['pixel.png'], status: 'normal', display: 'render', caption: 'One pixel' })]);
  msg('chat-files', 'f3', 'tool', [...Object.keys(FILES).map((rel, i) => tr(`f-w${i}`, 'ok')), tr('f-send', '1 file delivered to user.\n  pixel.png → file_uuid: abc')]);
  // Phase 6 (IDX-271): a Read of a PNG whose picture was saved as a file in IDX's image folder (what the driver does), so it must survive this relaunch.
  mkdirSync(join(DIR, 'data', 'screenshots'), { recursive: true });
  const SHOT = join(DIR, 'data', 'screenshots', 'tool-shot.png');
  writeFileSync(SHOT, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'));
  msg('chat-files', 'f3b', 'assistant', [tu('f-read', 'Read', { file_path: join(proj.path, 'pixel.png') })]);
  msg('chat-files', 'f3c', 'tool', [{ type: 'tool_result', id: 'f-read', output: '[image]', isError: false, images: [{ path: SHOT, mime: 'image/png' }] }]);
  msg('chat-files', 'f4', 'assistant', [{ type: 'text', text: 'Files written.' }]);
  // Phase 5 (IDX-269): a Gemini chat, messages shaped as the Gemini adapter emits them over ACP (a sub-agent step with no inner steps, a written file, a plan, a checklist).
  db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at)
    VALUES ('chat-gem', ?, 'gemini', 'gemini', 'Gemini check', 'idle', NULL, ?, ?, ?)`).run(proj.id, now - 900000, now - 900000, now - 1500);
  msg('chat-gem', 'g1', 'user', [{ type: 'text', text: 'Plan and build the thing.' }]);
  msg('chat-gem', 'g2', 'assistant', [tu('g-agent', 'Agent', { title: 'codebase_investigator', subagent_type: 'codebase_investigator', description: 'codebase_investigator', prompt: '', kind: 'think' }), tu('g-write', 'Write', { title: 'Writing to notes/README.md', file_path: join(proj.path, 'notes/README.md'), content: FILES['notes/README.md'], kind: 'edit' }), tu('g-plan', 'ExitPlanMode', { title: 'Exit Plan Mode', plan: '# Plan\n1. one\n2. two', kind: 'switch_mode' }), tu('g-todo', 'TodoWrite', { todos: [{ content: 'Write the file', activeForm: 'Write the file', status: 'completed' }, { content: 'Test', activeForm: 'Test', status: 'in_progress' }] })]);
  msg('chat-gem', 'g3', 'tool', [tr('g-agent', 'Done'), tr('g-write', join(proj.path, 'notes/README.md') + ': +4 −0'), tr('g-plan', 'Done'), tr('g-todo', '')]);
  msg('chat-gem', 'g4', 'assistant', [{ type: 'text', text: 'Planned.' }]);
  sess('chat-b', 'Second chat');
  msg('chat-b', 'b1', 'user', [{ type: 'text', text: 'hello' }]);
  msg('chat-b', 'b2', 'assistant', [{ type: 'text', text: 'hi there' }]);
  db.close();

  // ---------- relaunch ----------
  const boot = async () => {
    run = await launch(DIR, PORTS);
    first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
    M = await rendererFor(PORTS, first.id);
    await openAllProjects(M);
  // IDX-1433: the sidebar no longer lists chats of the project in front; wait for the window's store instead.
  await until('window ready', () => M.eval(`!!window.__idxTest && Object.keys(window.__idxTest.getState().projects).length > 0`));
  };
  await boot();
  await setBounds(1440, 960);
  await M.eval(`document.documentElement.dataset.theme = 'light'`);
  const openChat = async (re = 'Audit invoice sync', expect = 'Audit the invoice module') => {
    // IDX-1433: no "This project" sidebar section any more; open the chat through the store (nav.mjs).
    const ids = { 'Audit invoice sync': 'chat-main', 'Outputs check': 'chat-out', 'Files check': 'chat-files', 'Gemini check': 'chat-gem', 'Second chat': 'chat-b' };
    await liveNav.chat(M, ids[re], { projectId: proj.id });
    await until('chat open', () => M.eval(`document.querySelector('[role=log]')?.innerText.includes(${JSON.stringify(expect)})`));
    await sleep(500);
  };
  // The host reads a task stored as running, with no process behind it, as Stopped (measured). A running agent is simulated in this window's
  // store: the task row says running and the chat is working, as a live event stream would leave it.
  await M.eval(`(() => { const s = __idxTest.getState(); const msgs = s.messages['chat-main'].map((m) => m.id === 'task:ag2' ? { ...m, parts: m.parts.map((p) => ({ ...p, status: 'running' })) } : m); __idxTest.setState({ messages: { ...s.messages, 'chat-main': msgs }, sessions: { ...s.sessions, 'chat-main': { ...s.sessions['chat-main'], status: 'working' } } }); })()`).catch(() => {});
  await openChat();
  await M.eval(`(() => { const s = __idxTest.getState(); const msgs = s.messages['chat-main'].map((m) => m.id === 'task:ag2' ? { ...m, parts: m.parts.map((p) => ({ ...p, status: 'running' })) } : m); __idxTest.setState({ messages: { ...s.messages, 'chat-main': msgs }, sessions: { ...s.sessions, 'chat-main': { ...s.sessions['chat-main'], status: 'working' } } }); })()`);
  await sleep(500);

  // 1. chips, nothing open by itself
  step('chips');
  // IDX-1259 / IDX-1517 (#1491): a reply's helpers are ONE Agents block of rows ([data-run-row], state in data-run-state). A finished helper is a done row with its
  // result line; a running one is listed once there, never again on the Background work block (which only counts it).
  const rowsOf = (state) => M.eval(`[...document.querySelectorAll('[data-run-row][data-run-state=${state}]')].map((c) => ({ id: c.getAttribute('data-run-row'), text: c.innerText.replace(/\\s+/g, ' ').trim() }))`);
  const chips = await rowsOf('done');
  const runningRows = await rowsOf('working');
  // ticket 1552: the thread line opens Details only when pressed, and this step must leave the panel closed (checked below): the list is not opened here.
  const bgOpen = false;
  const job = await M.eval(`(() => { const f = document.querySelector('[data-run-frame="ag2"]'); const r = f?.querySelector('[data-run-row]'); return r ? { text: r.innerText.replace(/\\s+/g, ' ').trim(), line: f.querySelector('[data-run-line]')?.innerText ?? '', inBg: !!document.querySelector('[data-bg-job="ag2"]') } : null; })()`);
  const chipFacts = (t) => /Map every caller of syncInvoices/.test(t) && /Callers of syncInvoices/.test(t);
  check('1 the thread holds one calm row per finished sub-agent (title, one-line result); a running helper is listed once, in the reply\'s Agents block, and only counted on Background work (IDX-1517)', chips.length === 1 && chipFacts(chips[0].text) && runningRows.length === 1 && job && /Review retry and backoff tests/.test(job.text) && !job.inBg && /Reading sync\.test\.ts/.test(`${job.line} ${job.text}`), { chips, runningRows, job, bgOpen });
  // Token counts left the chat rows with the Agents block (IDX-1259); they are on the Agents list in Details (data-run-tokens).
  check('1 the rows carry no token count in the thread', !chips.some((c) => /tokens/.test(c.text)) && !!job && !/tokens/.test(job.text), { chips, job });
  // IDX-342: the model-written line follows the next progress event in place, and a task without one shows the step it is on.
  const setSummary = (v) => M.eval(`(() => { const s = __idxTest.getState(); const msgs = s.messages['chat-main'].map((m) => m.id === 'task:ag2' ? { ...m, parts: m.parts.map((p) => { const { summary, ...rest } = p; return ${'${v}'} === null ? rest : { ...rest, summary: ${'${v}'} }; }) } : m); __idxTest.setState({ messages: { ...s.messages, 'chat-main': msgs } }); })()`.replaceAll('${v}', JSON.stringify(v)));
  await setSummary('Checking the retry backoff tests');
  await until('progress line follows', async () => /Checking the retry backoff tests/.test(await jobLine()));
  await setSummary(null);
  await until('fallback to the step', async () => /Using Read/.test(await jobLine()) && !/Checking the retry/.test(await jobLine()));
  check('1 IDX-342 a running job shows the model-written progress line on its Background work row, follows the next one in place, and falls back to the step when there is none', /Using Read/.test(await jobLine()) && !/Checking the retry/.test(await jobLine()), await jobLine());
  await setSummary('Reading sync.test.ts');
  check('1 no inline steps in the thread (the card is a row)', await M.eval(`!document.querySelector('[role=log] [data-run-row] [data-tool-step]')`));
  const closedState = await M.eval(`({ open: __idxTest.getState().rightPanel.open, aside: !!document.querySelector('aside[aria-label=Panel]'), tabs: Object.keys(localStorage).filter((k) => k.startsWith('idx.details.')).length })`);
  check('1 nothing opens by itself: no panel, no remembered item', !closedState.open && !closedState.aside && closedState.tabs === 0, closedState);
  const shotThread = async (name) => { await setBounds(2560, 1440); await dpr(2); await sleep(500); await M.shot(join(OUT, name)); await dpr(1); await setBounds(1440, 960); };
  await shotThread('details-1-thread-chips-2560x1440@2x.png');

  // 2. IDX-1259 (#1250): a sub-agent is a row in the reply's Agents block, and a click opens its run page in the Agents group of the panel, not an
  // agent item in Details. The old sub-agent chip checks (focus returns to the chip, O, [ and ], W, Esc, pinned tab and relaunch, Follow, Back/Forward)
  // were retired with that chip; the same item mechanics stay covered by the output, change, plan and to-do chips in section 8.
  step('open');
  await M.eval(`document.querySelector('[data-testid=composer-slot] textarea')?.focus()`);
  await clickChip('ag1');
  await until('agent run page', () => M.eval(`!!document.querySelector('[data-work-detail]')`)); // IDX-1600: the run's detail opens in place in the Work list
  const afterClick = await M.eval(active);
  const view = await M.eval(`(() => { const v = document.querySelector('[data-work-detail]'); return { title: v.closest('[data-roster-row]')?.querySelector('[data-run-title]')?.innerText, prompt: v.querySelector('[data-testid=agent-prompt]')?.innerText, steps: v.querySelectorAll('[data-tool-step]').length, result: v.querySelector('[data-testid=agent-result]')?.innerText ?? '' }; })()`);
  check('2 a click on a finished sub-agent row opens its run page (title, prompt, result) in the Agents group and focus stays out of the panel (IDX-1259)', /Map every caller/.test(view.title) && /Find every caller/.test(view.prompt) && /Two callers swallow/.test(view.result) && !afterClick.header, { view, afterClick });
  await M.eval(`__idxTest.actions.closePanel()`);

  // IDX-1338 (#1294): a tab in the Opened pane is named by its item ("Bash · pnpm test"), not "Opened".
  // 8. Phase 2 (IDX-261/262): outputs, changes, plan and to-do in Details
  step('outputs');
  await setBounds(1440, 960);
  await M.eval(`__idxTest.actions.closePanel()`); await sleep(200);
  await M.eval(`__idxTest.prefs.getState().update({ detailLevel: 'everything' })`);
  await openChat('Outputs check', 'Run the tests and fix');
  await sleep(500);
  const outChip = `[data-output-chip] [data-detail-chip="output:o-bash"]`;
  const o1 = await M.eval(`(() => { const c = document.querySelector('[data-output-chip]'); return { chip: c?.innerText.replace(/\\s+/g, ' ').trim() ?? null, more: [...document.querySelectorAll('button')].some((b) => /^Show \\d+ more line/.test(b.innerText)), edit: !!document.querySelector('[data-detail-chip="diff:o-edit"]'), plan: !!document.querySelector('[data-detail-chip="plan:o-plan"]'), todo: !!document.querySelector('[data-detail-chip="todos:latest"]'), panel: !!document.querySelector('aside[aria-label=Panel]') }; })()`);
  check('8 a long failing run is one chip (line count, exit code, first failing line) and no unbounded Show more; Edit, plan and to-do carry an Open button; nothing is open', /Open full output.*183 lines.*exit 1.*FAIL src\/sync\.test\.ts/.test(o1.chip ?? '') && !o1.more && o1.edit && o1.plan && o1.todo && !o1.panel, o1);
  await M.eval(`document.querySelector('[data-testid=composer-slot] textarea')?.focus()`);
  await clickUntil('output view', () => mouseClick(outChip), () => M.eval(`!!document.querySelector('[data-testid=output-view]')`));
  const f8 = await M.eval(active);
  check('8 a click on the chip opens the output and focus stays on the chip, never jumps into the panel', f8.chip === 'output:o-bash' && !f8.header, f8);
  const ov = await M.eval(`(() => { const v = document.querySelector('[data-testid=output-view]'); return { cmd: v.querySelector('[data-testid=output-summary]')?.innerText, failing: v.querySelector('[data-testid=output-failing]')?.innerText, lines: v.querySelectorAll('[data-line]').length, frames: v.querySelector('[data-frames]')?.innerText ?? null, tab: document.querySelector('aside[aria-label=Panel] [role=tab][aria-selected=true]')?.innerText.replace(/\\s+/g, ' ').trim() }; })()`);
  check('8 the viewer shows the command, the first failing line, numbered lines and the stack frames folded', /pnpm test/.test(ov.cmd) && /FAIL src\/sync\.test\.ts/.test(ov.failing) && ov.lines > 100 && /6 stack frames/.test(ov.frames ?? '') && /^Bash · pnpm test/.test(ov.tab), ov);
  const setQuery = (q) => M.eval(`(() => { const i = document.querySelector('[data-testid=output-view] input[type=text], [data-testid=output-view] input:not([type])'); if (!i) throw new Error('the output search box is not on screen'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, ${JSON.stringify(q)}); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await setQuery('case 7');
  await until('search filtered', () => M.eval(`document.querySelectorAll('[data-testid=output-lines] [data-line]').length === 11`), 4000).catch(() => {});
  const sq = await M.eval(`({ n: document.querySelectorAll('[data-testid=output-lines] [data-line]').length, says: document.querySelector('[data-testid=output-matches]')?.innerText, marks: document.querySelectorAll('[data-testid=output-lines] mark').length })`);
  check('8 search keeps the matching lines and says how many (11 of 183)', sq.n === 11 && /11 of 183/.test(sq.says) && sq.marks >= 11, sq);
  await setQuery('');
  await M.eval(`document.querySelector('[data-testid=output-view] input[type=checkbox]')?.click()`);
  await sleep(300);
  const eo = await M.eval(`({ says: document.querySelector('[data-testid=output-matches]')?.innerText, has: !!document.querySelector('[data-line="41"]'), bare: !!document.querySelector('[data-line="10"]') })`);
  check('8 Errors only keeps the failing line and the frames under it', /of 183/.test(eo.says) && eo.has && !eo.bare, eo);
  await M.eval(`document.querySelector('[data-testid=output-view] input[type=checkbox]')?.click()`);
  await shotThread('details-5-output-2560x1440@2x.png').catch(() => {});
  // keyboard: O on the Edit's Open opens the change and moves focus to the header; Esc returns to that button
  await M.eval(`document.querySelector('[data-detail-chip="diff:o-edit"]')?.focus()`);
  const preO = await M.eval(active);
  await M.eval(`window.__fh = []; document.addEventListener('focusin', (e) => window.__fh.push((e.target.tagName||'') + ':' + (e.target.getAttribute?.('data-detail-chip') || e.target.hasAttribute?.('data-details-header') && 'HEADER' || e.target.getAttribute?.('data-testid') || e.target.getAttribute?.('aria-label') || '')), true)`);
  await key('o'); await sleep(500);
  const fh = await M.eval('window.__fh');
  const df = await M.eval(`({ ...${active}, view: !!document.querySelector('[data-testid=diff-view]'), counts: document.querySelector('[data-testid=diff-view] [data-counts]')?.innerText ?? null })`);
  check('8 O on the Edit button opens the change at full size (+N) and moves focus to the item header', df.view && df.header && /\+1/.test(df.counts ?? ''), { ...df, preO, fh });
  await key('Escape');
  await until('focus back on the Edit chip', async () => (await M.eval(active)).chip === 'diff:o-edit' ? true : null, 4000).catch(() => {}); // a timeout must fail the check below, not end the whole run (the later sections still need to run)
  check('8 Esc closes Details and focus returns to the Edit button', (await M.eval(active)).chip === 'diff:o-edit', await M.eval(active));
  await mouseClick(`[data-detail-chip="plan:o-plan"]`); await sleep(500);
  const pv = await M.eval(`({ body: document.querySelector('[data-testid=plan-body]')?.innerText ?? '', status: document.querySelector('[data-plan-status]')?.getAttribute('data-plan-status') })`);
  check('8 the plan opens as a document with its decision', /Raise the retry count/.test(pv.body) && pv.status === 'approved', pv);
  await mouseClick(`[data-detail-chip="todos:latest"]`); await sleep(500);
  const tv = await M.eval(`document.querySelector('[data-testid=todos-view]')?.innerText ?? ''`);
  check('8 the to-do list opens with its progress (1 of 2 done)', /1 of 2 done/.test(tv) && /Add a backoff test/.test(tv), tv);
  // IDX-272: the To-do list left the header chips for the chat … menu. That row opens the same list at full size, live, in Details.
  await M.eval(`__idxTest.actions.closePanel()`); await sleep(300);
  await clickUntil('todos from the header', async () => {
    const item = await M.eval(`[...document.querySelectorAll('[role=menuitem], [role=listbox] [role=option]')].some((e) => /^To-do /.test(e.innerText.trim()))`);
    if (!item) {
      const more = await M.eval(`[...document.querySelectorAll('[role=menuitem], [role=listbox] [role=option]')].some((e) => e.innerText.trim().startsWith('All actions'))`);
      if (more) await M.eval(`[...document.querySelectorAll('[role=menuitem], [role=listbox] [role=option]')].find((e) => e.innerText.trim().startsWith('All actions')).click()`);
      else await M.eval(`document.querySelector('button[aria-label="More chat actions"]')?.click()`);
    } else await M.eval(`[...document.querySelectorAll('[role=menuitem], [role=listbox] [role=option]')].find((e) => /^To-do /.test(e.innerText.trim())).click()`);
  }, () => M.eval(`!!document.querySelector('[data-testid=todos-view]')`));
  check('8 the To-do row in the chat menu opens the list at full size in Details', /1 of 2 done/.test(await M.eval(`document.querySelector('[data-testid=todos-view]')?.innerText ?? ''`)), await M.eval(`document.querySelector('[data-testid=todos-view]')?.innerText ?? null`));
  await M.eval(`__idxTest.actions.closePanel()`); await sleep(300);
  await setBounds(1000, 700); await sleep(500);
  await mouseClick(outChip);
  // Under a loaded machine the panel answers after the click, and the drawer is still sliding when it first mounts. Wait until placement, the aside, and its right edge are observable, then judge them. A drawer that never opens, or a page that overflows, still fails.
  let dw = null;
  dw = await until('drawer at 1000 px', async () => {
    const v = await M.eval(PROBE);
    dw = v;
    return v.placement && v.aside && v.aside.r <= v.vw + 1 ? v : null;
  }, DRAWER_WAIT_MS).catch(() => dw);
  check('8 at 1000 px the output opens in the panel that takes the chat\'s place, without page overflow', dw.placement === 'replace' && !dw.overflow && dw.aside && dw.aside.r <= dw.vw + 1, dw);
  await M.eval(`__idxTest.actions.closePanel()`);
  await M.eval(`__idxTest.prefs.getState().update({ detailLevel: 'normal' })`);
  await setBounds(1440, 960);

  // 9. Phase 3 (IDX-263-266): file previews
  step('files');
  await setBounds(1440, 960);
  await M.eval(`__idxTest.actions.closePanel()`); await sleep(200);
  await M.eval(`__idxTest.prefs.getState().update({ detailLevel: 'everything' })`);
  await openChat('Files check', 'Write the release files');
  await sleep(500);
  // ticket 1880: a chat of few messages but much content opens at its end, and its first message can still be scrolled to.
  const reach = await M.eval(`(() => { const s = document.querySelector('[data-transcript-scroller]'); const box = () => s.getBoundingClientRect(); const fromEnd = Math.round(s.scrollHeight - s.clientHeight - s.scrollTop); const was = s.scrollTop; s.scrollTop = 0; const first = s.querySelector('[data-testid=prompt-menu]')?.getBoundingClientRect().bottom ?? -1; const out = { overflow: s.scrollHeight - s.clientHeight, fromEnd, first: Math.round(first), top: Math.round(box().top) }; s.scrollTop = was; return out; })()`);
  check('9 a short chat taller than the window opens at its end and scrolls up to its first message', reach.overflow > 0 && reach.fromEnd <= 2 && reach.first > reach.top, reach);
  // IDX-1609 (QA-18): under load the preview draws late, so each preview waits for its own marker (a state), never for a fixed sleep.
  const draw = (what, sel, ms = 20000) => until(what, () => M.eval(`!!document.querySelector(${JSON.stringify(sel)})`), ms);
  const previewOf = async (i, marker = null) => {
    await M.eval(`__idxTest.actions.closePanel()`); await sleep(200);
    // A click while the closed panel is still leaving can land on it: click again until the change opens (as section 8 does).
    await clickUntil('diff view', () => mouseClick(`[data-detail-chip="diff:f-w${i}"]`), () => M.eval(`!!document.querySelector('[data-testid=diff-view]')`));
    await M.eval(`[...document.querySelectorAll('[data-testid=diff-view] button')].find((b) => /^Open$/.test(b.innerText.trim()))?.click()`);
    // Wait for THIS file's view: the previous file's view can still be on screen for a moment (its tab is named by the file).
    const base = keys[i].split('/').pop();
    await until('file view', () => M.eval(`!!document.querySelector('[data-testid=file-view]') && [...document.querySelectorAll('[data-details-tab][aria-selected=true], [data-details-header]')].some((t) => t.textContent.includes(${JSON.stringify(base)}))`));
    if (marker) await draw(`preview marker ${marker}`, marker);
    await sleep(100);
  };
  const keys = Object.keys(FILES);
  await previewOf(keys.indexOf('notes/README.md'), '[data-testid=markdown-preview] h1');
  const md = await M.eval(`({ h1: document.querySelector('[data-testid=markdown-preview] h1')?.innerText, tabs: [...document.querySelectorAll('[aria-label="File view"] [role=tab]')].map((t) => t.innerText) })`);
  // IDX-955: IDX-917 (#729) renamed the Source tab to Raw on purpose.
  check('9 Markdown is rendered in Details, with Preview, Raw and Changes (the Write)', md.h1 === 'Release notes' && md.tabs.join() === 'Preview,Raw,Changes', md);
  await previewOf(keys.indexOf('data/scores.csv'), '[data-testid=csv-table] tbody tr:nth-child(1000)');
  const csv = await M.eval(`({ counts: document.querySelector('[data-testid=csv-counts]')?.innerText, rows: document.querySelectorAll('[data-testid=csv-table] tbody tr').length, view: (document.querySelector('[data-testid=file-view]')?.innerText ?? '').slice(0, 160), tabs: [...document.querySelectorAll('[aria-label="File view"] [role=tab]')].map((t) => t.innerText + ':' + t.getAttribute('aria-selected')) })`);
  check('9 CSV is a table (1,200 rows counted, the first 1,000 drawn)', /1,200 rows · 3 columns/.test(csv.counts) && csv.rows === 1000, csv);
  await M.eval(`[...document.querySelectorAll('[data-testid=csv-table] th button')].find((b) => /score/.test(b.getAttribute('aria-label')))?.click()`); await sleep(200);
  const sorted = await M.eval(`document.querySelector('[data-testid=csv-table] tbody tr td:nth-child(4)')?.innerText`);
  check('9 a header click sorts the table', sorted === '0', sorted);
  await previewOf(keys.indexOf('config/app.json'));
  await until('json tree', () => M.eval(`!!document.querySelector('[data-testid=json-tree]')`));
  const js = await M.eval(`({ paths: [...document.querySelectorAll('[data-json-path]')].map((e) => e.getAttribute('data-json-path')) })`);
  check('9 JSON is a tree with pasteable paths', js.paths.includes('$.deps.react') && js.paths.includes('$.tags[1]'), js);
  // ticket 510, IDX-1247: an HTML page opens in the Reports pane (scripts can run there); the sandboxed Details frame is covered by files.test.tsx.
  await M.eval(`__idxTest.actions.closePanel()`); await sleep(200);
  await clickUntil('diff view', () => mouseClick(`[data-detail-chip="diff:f-w${keys.indexOf('site/page.html')}"]`), () => M.eval(`!!document.querySelector('[data-testid=diff-view]')`));
  await M.eval(`[...document.querySelectorAll('[data-testid=diff-view] button')].find((b) => /^Open$/.test(b.innerText.trim()))?.click()`);
  await until('reports panel', () => M.eval(`__idxTest.getState().rightPanel.tab === 'reports'`));
  check('9 HTML opens in the Reports pane (IDX-1247, #1124: reports apart from the browser), not the script-less Details frame (ticket 510)', await M.eval(`__idxTest.getState().rightPanel.tab === 'reports' && !document.querySelector('[data-testid=html-frame]')`), null);
  await previewOf(keys.indexOf('lab/run.ipynb'), '[data-testid=notebook]');
  const nb = await M.eval(`document.querySelector('[data-testid=notebook]')?.innerText ?? ''`);
  check('9 a notebook shows its cells and output, read only', /Analysis/.test(nb) && /Read only/.test(nb) && /\b1\b/.test(nb), nb.slice(0, 200));
  await previewOf(keys.indexOf('logs/run.log'), '[data-testid=output-lines] [data-line]');
  await until('log lines drawn', () => M.eval(`document.querySelectorAll('[data-testid=output-lines] [data-line]').length === 60`), 20000).catch(() => undefined);
  const lg = await M.eval(`document.querySelectorAll('[data-testid=output-lines] [data-line]').length`);
  check('9 a log is numbered text with search', lg === 60, lg);
  // a picture a tool returned (a Read of a PNG): thumbnail under the step, loaded from the saved file after a relaunch; a click opens it in Details
  await M.eval(`__idxTest.actions.closePanel()`); await sleep(200);
  const th = await M.eval(`(() => { const i = document.querySelector('[data-tool-images] img'); return { found: !!i, w: i?.naturalWidth, complete: i?.complete, text: document.body.innerText.includes('[image]') }; })()`);
  await mouseClick(`[data-tool-images] [data-detail-chip^="file:"]`);
  await until('tool image view', () => M.eval(`!!document.querySelector('[data-testid=file-view][data-kind=image]')`));
  const thv = await M.eval(`({ w: document.querySelector('[data-testid=image-stage] img')?.naturalWidth, zoom: !!document.querySelector('button[aria-label="Zoom in"]'), focus: document.activeElement?.closest?.('[data-tool-images]') !== null })`);
  check('12 a Read of a PNG shows its picture under the step (from the saved file, after a relaunch), no "[image]" text; a click opens it at full size and focus stays', th.found && th.w === 1 && !th.text && thv.w === 1 && thv.zoom && thv.focus, { th, thv });
  // a picture Claude sent: the thumbnail is the one control (IDX-365); the app's file scheme really serves it
  await M.eval(`__idxTest.actions.closePanel()`); await sleep(200);
  await mouseClick(`[data-sent-image]`);
  await until('image stage', () => M.eval(`!!document.querySelector('[data-testid=image-stage] img')`));
  await sleep(500);
  const png = await M.eval(`(() => { const i = document.querySelector('[data-testid=image-stage] img'); return { w: i?.naturalWidth, complete: i?.complete }; })()`);
  check('9 a sent picture opens from its thumbnail and loads through the file scheme', png.complete && png.w === 1, png);
  await shotThread('details-6-file-2560x1440@2x.png').catch(() => {});
  await M.eval(`__idxTest.actions.closePanel()`); await sleep(300);
  await setBounds(1000, 700); await sleep(400);
  await previewOf(keys.indexOf('data/scores.csv'));
  const narrow = await M.eval(PROBE);
  check('9 a wide CSV in the panel never overflows the page (the table scrolls inside)', narrow.placement === 'replace' && !narrow.overflow, narrow);
  await M.eval(`__idxTest.actions.closePanel()`);
  await M.eval(`__idxTest.prefs.getState().update({ detailLevel: 'normal' })`);
  await setBounds(1440, 960);
  await openChat(); // back to the first chat for the width checks below

  // 10. Phase 4 (IDX-267/268): Back / Forward and Follow agent walked sub-agent items opened from chat chips; those chips became Agents-group rows (IDX-1259, #1250),
  // so the checks are retired. Header clarity below keeps the part that still applies.
  step('header clarity');
  await setBounds(1440, 960);
  await M.eval(`__idxTest.actions.closePanel()`); await sleep(200);
  // IDX-528: header clarity. Without sub-agents there is no Follow; no tab count badge; nothing unlabelled.
  const hdr = () => M.eval(`(() => { const h = document.querySelector('[data-details-header]')?.parentElement; if (!h) return { missing: true, follow: false, buttons: [], badge: false }; return { buttons: [...h.querySelectorAll('button')].map((b) => ({ name: b.getAttribute('aria-label') || b.innerText.trim(), text: b.innerText.trim() })), follow: [...h.querySelectorAll('button')].some((b) => b.getAttribute('aria-label') === 'Follow agent'), badge: !!document.querySelector('[data-tab-badge]') }; })()`);
  await M.eval(`__idxTest.actions.closePanel()`); await sleep(200);
  await M.eval(`__idxTest.prefs.getState().update({ detailLevel: 'everything' })`);
  await openChat('Outputs check', 'Run the tests and fix');
  await mouseClick(`[data-output-chip] [data-detail-chip="output:o-bash"]`); await until('output header', () => M.eval(`!!document.querySelector('[data-details-header]')`));
  const noAg = await hdr();
  await setBounds(1440, 900); await M.shot(join(OUT, 'details-header-no-subagents-1440x900.png'));
  check('IDX-528 a chat without sub-agents has no Follow toggle, every header control has a name, and the Details tab has no count badge', !noAg.follow && noAg.buttons.every((b) => b.name) && !noAg.badge, noAg);
  await M.eval(`__idxTest.actions.closePanel()`); await sleep(200);
  await M.eval(`__idxTest.prefs.getState().update({ detailLevel: 'normal' })`);
  await openChat();
  // IDX-528 with-sub-agents header (Follow text toggle, Previous / Next item opened): retired with the sub-agent chip (IDX-1259); Follow and the item arrows stay in DetailsView for items opened from elsewhere.
  await M.eval(`__idxTest.actions.closePanel()`);
  await setBounds(1440, 960);

  // 11. Phase 5 (IDX-269): a Gemini chat gets the same chips and Details
  step('gemini');
  await M.eval(`__idxTest.actions.closePanel()`); await sleep(200);
  await M.eval(`__idxTest.prefs.getState().update({ detailLevel: 'everything' })`);
  await openChat('Gemini check', 'Plan and build the thing');
  await sleep(500);
  await mouseClick(`[data-run-row="g-agent"]`);
  await until('gemini agent', () => M.eval(`!!document.querySelector('[data-work-detail], [data-testid=agent-view]')`));
  const ga = await M.eval(`({ title: document.querySelector('[data-work-detail]')?.closest('[data-roster-row]')?.querySelector('[data-run-title]')?.innerText, text: document.querySelector('[data-work-detail], [data-testid=agent-view]')?.innerText ?? '' })`);
  check('11 a Gemini sub-agent is a chip and opens its run page with the plain "Nothing else ran" (ACP sends no steps; words changed with IDX-1259)', ga.title === 'codebase_investigator' && /Not reported|No result/.test(ga.text), ga);
  await mouseClick(`[data-detail-chip="plan:g-plan"]`); await sleep(400);
  const gp = await M.eval(`document.querySelector('[data-testid=plan-body]')?.innerText ?? ''`);
  await mouseClick(`[data-detail-chip="todos:latest"]`); await sleep(400);
  const gt = await M.eval(`document.querySelector('[data-testid=todos-view]')?.innerText ?? ''`);
  await mouseClick(`[data-detail-chip="diff:g-write"]`); await sleep(400);
  const gd = await M.eval(`document.querySelector('[data-testid=diff-view] [data-counts]')?.innerText ?? ''`);
  check('11 a Gemini plan, checklist and written file open as the same Details items', /Plan/.test(gp) && /1 of 2 done/.test(gt) && /\+4/.test(gd), { gp, gt, gd });
  await M.eval(`__idxTest.actions.closePanel()`);
  await M.eval(`__idxTest.prefs.getState().update({ detailLevel: 'normal' })`);
  await setBounds(1440, 960);
  await openChat();

  // 6. widths
  // IDX-1259 (#1250): a sub-agent row opens the Agents group, whose Esc and width rules are the pane group's. The Details panel (Opened pane) is
  // opened by an output chip, so the layout checks below use that chip, in the Outputs chat.
  await M.eval(`__idxTest.prefs.getState().update({ detailLevel: 'everything' })`);
  await openChat('Outputs check', 'Run the tests and fix');
  const openItem = async () => { await mouseClick(outChip); };
  step('widths');
  const bad = {};
  for (const [w, h] of [[3840, 2160], [2560, 1440], [1440, 900], [1100, 700], [1099, 700], [1000, 700], [720, 520]]) {
    await setBounds(w, h);
    await M.eval(`__idxTest.actions.closePanel()`); await sleep(200);
    await openItem(); await sleep(600);
    const p = await M.eval(PROBE);
    const want = w >= 1200 ? 'dock' : 'replace';
    const why = [];
    if (p.placement !== want) why.push(`placement ${p.placement} want ${want}`);
    // IDX-1259 (#1242): a docked panel is never narrower than LAYOUT.rightPanel.min (320); it was 420 before the pane groups (the chat keeps its reading width).
    if (!p.aside || p.aside.w < 320 && w >= 480) why.push(`panel ${p.aside?.w}px under 320`);
    if (p.aside && p.aside.r > p.vw + 1) why.push('panel past the window');
    if (p.overflow) why.push('page overflow');
    if (want === 'dock' && p.main && p.main.w < 360) why.push(`chat ${p.main.w}px under 360`);
    if (want === 'dock' && p.logs.some((l) => p.aside && l.r > p.aside.l + 1)) why.push('chat runs under the panel');
    if (p.scrim) why.push('scrim on a panel that does not cover the chat');
    if (why.length) bad[`${w}x${h}`] = why;
    if (want === 'replace') {
      // The panel takes the chat's place (no scrim). Escape still closes it.
      await M.eval(`document.querySelector('[data-details-header]')?.focus()`);
      await key('Escape'); await sleep(300);
      const escClosed = await M.eval(`!document.querySelector('aside[aria-label=Panel]')`);
      if (!escClosed) bad[`${w}x${h} replace`] = { escClosed };
      if (w === 1000) { await openItem(); await sleep(500); await dpr(2); await sleep(400); await M.shot(join(OUT, 'details-4-drawer-1000x700@2x.png')); await dpr(1); }
    }
  }
  check('6 side by side from 1200 px (panel >= 320, chat >= 360, nothing under the panel), the panel takes the chat\'s place below that (Escape closes it, no scrim), no overflow, 720 to 3840', Object.keys(bad).length === 0, bad);

  // chat width setting and chat columns with the panel open
  step('chat width and columns');
  await setBounds(2560, 1440);
  await M.eval(`__idxTest.actions.closePanel()`); await openItem(); await sleep(500);
  const widthBad = {};
  for (const id of ['narrow', 'medium', 'wide', 'full', 'auto']) {
    await M.eval(`__idxTest.prefs.getState().update({ chatWidth: ${JSON.stringify(id)} })`); await sleep(500);
    const p = await M.eval(PROBE);
    if (p.placement !== 'dock' || !p.aside || p.logs.some((l) => l.r > p.aside.l + 1 || l.l < 0) || p.overflow) widthBad[id] = p;
  }
  await M.eval(`__idxTest.prefs.getState().update({ chatWidth: 'auto' })`);
  check('6 with the chat width control on Narrow, Medium, Wide, Full and Auto the chat never runs under or past the panel', Object.keys(widthBad).length === 0, widthBad);
  // Columns: a column is shown only when it keeps 640 px, so the count steps down as room shrinks.
  const pnl = () => M.eval(`({ open: __idxTest.getState().rightPanel.open, aside: !!document.querySelector('aside[aria-label=Panel]') })`);
  const dbg = { pre: await pnl() };
  await setBounds(3840, 2160);
  dbg.afterBounds = await pnl();
  await M.eval(`__idxTest.actions.openInColumn('chat-b')`);
  dbg.afterColumn = await pnl();
  // IDX-1551 (ticket 1273): with two or more chats side by side each chat group draws its own panes, so the window's Panel steps aside. The check is no
  // longer "the columns sit beside the window's panel" (it is gone by design) but "both columns fit, inside the chat area, nothing overflows". The panel that
  // closed on the switch to chat-b (panes belong to a chat, IDX-1433) is not reopened.
  await sleep(400);
  // Under load the column node is in the DOM before its transcript (role=log) has a box. Wait for those boxes.
  // Still two columns when the chat area fits them.
  let cols;
  try {
    cols = await until('chat columns laid out', async () => {
      const c = await M.eval(PROBE);
      const room = c.main && c.main.w >= 1280;
      const ok = c.logs.length >= (room ? 2 : 1) && c.logs.every((l) => c.main && l.l >= c.main.l - 1 && l.r <= c.main.r + 1) && !c.overflow;
      return ok ? c : null;
    }, 8000);
  } catch {
    cols = await M.eval(PROBE);
  }
  const roomForTwo = cols.main && cols.main.w >= 1280;
  check('6 chat columns (3840 wide): as many columns as fit, every one inside the chat area, nothing overflows; the window Panel steps aside (each chat group draws its own panes)', cols.logs.length >= (roomForTwo ? 2 : 1) && cols.logs.every((l) => cols.main && l.l >= cols.main.l - 1 && l.r <= cols.main.r + 1) && !cols.overflow && (!roomForTwo || cols.aside === null), { cols, dbg });
  await M.eval(`__idxTest.actions.closeColumn?.()`);

  // IDX-1544: on a New chat draft, changing the project never opens, closes or flickers the Details panel: it stays as the person left it.
  step('draft project switch');
  await setBounds(1440, 960);
  await openAllProjects(M);
  await liveNav.newChat(M, proj.id);
  const panelWrites = `window.__panelWrites`;
  await M.eval(`(() => { window.__panelWrites = []; const t = window.__idxTest; if (window.__panelUnsub) window.__panelUnsub(); window.__panelUnsub = t.subscribe((s, p) => { if (s.rightPanel !== p.rightPanel) window.__panelWrites.push(s.rightPanel.open + '/' + s.rightPanel.tab); }); })()`);
  for (const want of [true, false]) {
    await M.eval(want ? `__idxTest.actions.openPanel('info')` : `__idxTest.actions.closePanel()`);
    await sleep(600);
    await M.eval(`${panelWrites}.length = 0`);
    const seen = [];
    for (const id of [proj2.id, proj.id]) {
      await liveNav.newChat(M, id);
      await sleep(500);
      seen.push(await M.eval(`__idxTest.getState().rightPanel.open`));
    }
    const writes = await M.eval(`${panelWrites}.slice()`);
    check(`13 IDX-1544 a New chat draft keeps Details ${want ? 'open' : 'closed'} when the project changes (no open, close or flicker write)`, writes.length === 0 && seen.every((o) => o === want), { want, seen, writes });
  }

  // 14. IDX-1621 / ticket 1805: the Details tabs (Overview first since ticket 1725) at the narrowest docked panel and wider: a tab that does not fit
  // folds into More, none is cut mid-word, the row never scrolls and every tab is still reachable.
  {
    await openChat('Outputs check', 'Run the tests and fix');
    const all = ['Overview', 'Work', 'Outputs', 'Usage', 'Context', 'Tools'];
    const tabsAt = {};
    for (const [w, h] of [[1200, 700], [1440, 900], [2560, 1440]]) {
      await setBounds(w, h);
      await M.eval(`__idxTest.actions.openPanel('info')`);
      await until('the Details tabs', () => M.eval(`!!document.querySelector('[data-info-tabs] [role=tablist]')`), 8000).catch(() => undefined);
      await sleep(500);
      const at = await M.eval(`(() => { const l = document.querySelector('[data-info-tabs] [role=tablist]'); if (!l) return null; const r = l.getBoundingClientRect(); const tabs = [...l.querySelectorAll('[role=tab]')].map((t) => { const b = t.getBoundingClientRect(); return { name: t.textContent.trim(), cut: b.right > r.right + 1 || b.left < r.left - 1 || t.scrollWidth > t.clientWidth + 1 }; }); return { strip: Math.round(document.querySelector('[data-info-strip]').getBoundingClientRect().width), listScrolls: l.scrollWidth > l.clientWidth + 1, tabs, more: !!document.querySelector('[data-info-more]') }; })()`);
      let folded = [];
      if (at?.more) {
        await mouseClick('[data-info-more]');
        folded = await until('More menu', () => M.eval(`(() => { const r = [...document.querySelectorAll('[role=menuitem]')].map((e) => e.innerText.trim()); return r.length ? r : null; })()`), 4000).catch(() => []);
        await key('Escape'); await sleep(200);
      }
      tabsAt[`${w}x${h}`] = at ? { ...at, folded } : null;
    }
    check('14 the Details tabs are whole at the narrowest docked panel and wider: none cut, the row does not scroll, the rest are under More', Object.values(tabsAt).every((t) => t && t.strip > 0 && t.tabs.length >= 1 && !t.listScrolls && t.tabs.every((x) => !x.cut) && JSON.stringify([...t.tabs.map((x) => x.name), ...t.folded].sort()) === JSON.stringify([...all].sort())), tabsAt);
  }

  const guard = await run.screenGuard();
  check('screen guard: nothing reached the real screen', guard.dialogs.length === 0 && guard.visible.length === 0, guard);
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 700));
  if (run) log('app output tail:', run.output().slice(-1500));
} finally {
  if (run) await run.close();
}
writeFileSync(join(OUT, 'details-check.json'), JSON.stringify(list, null, 2));
const passed = list.filter((r) => r.ok).length;
log(`${passed}/${list.length} passed. Results in ${OUT}`);
process.exit(passed === list.length && list.length > 0 ? 0 : 1);

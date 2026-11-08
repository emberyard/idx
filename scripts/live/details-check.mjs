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
const chipSel = (id) => `[data-detail-chip="agent:${id}"]`;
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
    if (await mouseClick('[data-finished-agents] button[aria-expanded="false"]')) await sleep(200);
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
  if ((await M.eval(`document.querySelector('[data-bg-toggle]')?.getAttribute('aria-expanded')`)) !== 'true') {
    if (!await mouseClick('[data-bg-toggle]')) return false;
    await sleep(200);
  }
  return true;
};
const jobLine = () => M.eval(`document.querySelector('[data-bg-job="ag2"] [data-bg-line]')?.innerText.replace(/\\s+/g, ' ').trim() ?? ''`);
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
    tab: document.querySelector('[role=tablist][aria-label=Panel] [role=tab][aria-selected=true]')?.innerText?.trim() ?? null,
  };
})()`;

try {
  step('first launch');
  run = await launch(DIR, PORTS);
  let host = await hostRpc(DIR);
  const proj = await host.call('project.createSandbox', { asProject: true, name: 'details check' });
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
  await until('sidebar', () => M.eval(`document.querySelectorAll('[data-chat-row]').length >= 1 || document.querySelectorAll('[data-project-row]').length >= 1`)).catch(async (e) => { throw new Error(`${e.message}; page: ${(await M.eval('document.body.innerText.slice(0, 300)')).replace(/\\s+/g, ' ')}`); });
  };
  await boot();
  await setBounds(1440, 960);
  await M.eval(`document.documentElement.dataset.theme = 'light'`);
  const openChat = async (re = 'Audit invoice sync', expect = 'Audit the invoice module') => {
    await M.eval(`[...document.querySelectorAll('[data-project-row] button[aria-label^=Expand]')].forEach((b) => b.click())`);
    await sleep(500);
    await M.eval(`[...document.querySelectorAll('[data-chat-row] button')].find((b) => /${re}/i.test(b.innerText))?.click()`);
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
  const chips = await M.eval(`[...document.querySelectorAll('[data-detail-chip]')].map((c) => ({ id: c.getAttribute('data-detail-chip'), text: c.innerText.replace(/\\s+/g, ' ').trim() }))`);
  // ticket 755: the finished run stays a chip. The running job is listed once, on the Background work row, and its progress line stays there.
  const bgOpen = await openBg();
  const job = await M.eval(`(() => { const r = document.querySelector('[data-bg-job="ag2"]'); return r ? { text: r.innerText.replace(/\\s+/g, ' ').trim(), title: r.querySelector('[data-bg-name]')?.title ?? '', line: r.querySelector('[data-bg-line]')?.innerText ?? '' } : null; })()`);
  check('1 the thread holds one calm chip per finished sub-agent (name, status, steps, one-line result); a running job is the Background work row, not a second chip (ticket 755)', chips.length === 1 && /Explore.*Done.*14 steps.*Callers of syncInvoices/.test(chips[0].text) && bgOpen && job && /Review retry and backoff tests/.test(job.text) && /Running/.test(job.text) && /Reading sync\.test\.ts/.test(job.line), { chips, job });
  check('1 the row carries no token count; it is in the tooltip', !chips.some((c) => /tokens/.test(c.text)) && !!job && !/tokens/.test(job.text) && /21\.3k tokens/.test(job.title), { chips, job });
  // IDX-342: the model-written line follows the next progress event in place, and a task without one shows the step it is on.
  const setSummary = (v) => M.eval(`(() => { const s = __idxTest.getState(); const msgs = s.messages['chat-main'].map((m) => m.id === 'task:ag2' ? { ...m, parts: m.parts.map((p) => { const { summary, ...rest } = p; return ${'${v}'} === null ? rest : { ...rest, summary: ${'${v}'} }; }) } : m); __idxTest.setState({ messages: { ...s.messages, 'chat-main': msgs } }); })()`.replaceAll('${v}', JSON.stringify(v)));
  await setSummary('Checking the retry backoff tests');
  await until('progress line follows', async () => /Checking the retry backoff tests/.test(await jobLine()));
  await setSummary(null);
  await until('fallback to the step', async () => /Using Read/.test(await jobLine()) && !/Checking the retry/.test(await jobLine()));
  check('1 IDX-342 a running job shows the model-written progress line on its Background work row, follows the next one in place, and falls back to the step when there is none', /Using Read/.test(await jobLine()) && !/Checking the retry/.test(await jobLine()), await jobLine());
  await setSummary('Reading sync.test.ts');
  check('1 no inline steps in the thread (the card is a chip)', await M.eval(`!document.querySelector('[role=log] [data-subagent] [data-tool-step]')`));
  const closedState = await M.eval(`({ open: __idxTest.getState().rightPanel.open, aside: !!document.querySelector('aside[aria-label=Panel]'), tabs: Object.keys(localStorage).filter((k) => k.startsWith('idx.details.')).length })`);
  check('1 nothing opens by itself: no panel, no remembered item', !closedState.open && !closedState.aside && closedState.tabs === 0, closedState);
  const shotThread = async (name) => { await setBounds(2560, 1440); await dpr(2); await sleep(500); await M.shot(join(OUT, name)); await dpr(1); await setBounds(1440, 960); };
  await shotThread('details-1-thread-chips-2560x1440@2x.png');

  // 2. open by click: focus stays; keyboard open moves focus to the header
  step('open');
  await M.eval(`document.querySelector('[data-testid=composer-slot] textarea')?.focus()`);
  await clickChip('ag1');
  await until('details tab', () => M.eval(`!!document.querySelector('[data-testid=agent-view]')`));
  const afterClick = await M.eval(active);
  check('2 a click opens the item and focus stays on what was clicked (the chip), never jumps into the panel', afterClick.chip === 'agent:ag1' && !afterClick.header, afterClick);
  const view = await M.eval(`(() => { const v = document.querySelector('[data-testid=agent-view]'); return { tab: document.querySelector('[role=tablist][aria-label=Panel] [role=tab][aria-selected=true]')?.innerText.replace(/\\s+/g, ' ').trim(), prompt: v.querySelector('[data-testid=agent-prompt]')?.innerText, steps: v.querySelectorAll('[data-tool-step]').length, result: v.querySelector('[data-testid=agent-result]')?.innerText, head: document.querySelector('[data-testid=agent-title]')?.innerText }; })()`);
  check('2 Details tab (selected, no count badge) shows the prompt, six steps and the result of the run', /^Details$/.test(view.tab) && /Find every caller/.test(view.prompt) && view.steps === 6 && /Two callers swallow/.test(view.result) && view.head === 'Explore', view);
  await clickChip('ag1');
  await untilGone('details panel', () => M.eval(`document.querySelector('aside[aria-label=Panel]')`));
  check('2 a second click on the same chip closes the item and the empty panel', await M.eval(`!document.querySelector('aside[aria-label=Panel]')`));
  await M.eval(`document.querySelector('${chipSel('ag1')}')?.focus()`);
  await key('o');
  await until('keyboard open', () => M.eval(`!!document.querySelector('[data-testid=agent-view]')`));
  await until('focus on the item header', async () => (await M.eval(active)).header ? true : null, 4000);
  check('2 O on a focused chip opens it and focus moves to the item header', (await M.eval(active)).header, await M.eval(active));
  await shotThread('details-2-open-finished-2560x1440@2x.png').catch(() => {});

  // 3. live updates on the running agent
  step('live');
  await openRunning();
  await until('ag2 view', () => M.eval(`document.querySelector('[data-testid=agent-title]')?.innerText === 'Agent'`));
  const stepsBefore = await M.eval(`document.querySelectorAll('[data-testid=agent-steps] [data-tool-step]').length`);
  const working = await M.eval(`document.querySelector('[data-testid=agent-view]').innerText.includes('Working')`);
  await M.eval(`(() => { const s = __idxTest.getState(); const m = { id: 'ag2-s2', sessionId: 'chat-main', role: 'assistant', ts: Date.now(), parentToolUseId: 'ag2', parts: [{ type: 'tool_use', id: 'ag2-t2', name: 'Grep', input: { pattern: 'backoff' } }] }; __idxTest.setState({ messages: { ...s.messages, 'chat-main': [...s.messages['chat-main'], m] } }); })()`);
  await until('live step', () => M.eval(`document.querySelectorAll('[data-testid=agent-steps] [data-tool-step]').length === ${stepsBefore + 1}`));
  check('3 a running agent shows Working and adds steps as they land (panel open, nothing else moves)', working && stepsBefore === 2, { working, stepsBefore });
  await shotThread('details-3-open-running-2560x1440@2x.png').catch(() => {});

  // 4. keys
  step('keys');
  await M.eval(`document.querySelector('[data-details-header]')?.focus()`);
  await key('[');
  const prev = await M.eval(`document.querySelector('[data-testid=agent-title]')?.innerText`);
  await key(']');
  const next = await M.eval(`document.querySelector('[data-testid=agent-title]')?.innerText`);
  check('4 [ and ] step to the previous and next sub-agent of the chat', prev === 'Explore' && next === 'Agent', { prev, next });
  await M.eval(`(() => { const i = document.createElement('input'); i.id = 'probe-input'; i.setAttribute('aria-label', 'probe'); document.querySelector('[data-testid=details-panel]').appendChild(i); i.focus(); })()`);
  await key('w'); await key(']');
  const typed = await M.eval(`document.querySelector('[data-testid=agent-title]')?.innerText`);
  await M.eval(`document.getElementById('probe-input')?.remove()`);
  check('4 typing in a text field inside the panel does not trigger the item keys', typed === 'Agent', typed);
  await M.eval(`document.querySelector('[data-details-header]')?.focus()`);
  await key('w'); await sleep(300);
  const afterW = await M.eval(`({ panel: !!document.querySelector('aside[aria-label=Panel]'), tabs: document.querySelectorAll('[data-details-tab]').length })`);
  check('4 W closes the item, and the panel with it when nothing else is open', !afterW.panel && afterW.tabs === 0, afterW);
  // Esc: back to the chip, then to the message box
  await M.eval(`document.querySelector('${chipSel('ag1')}')?.focus()`);
  await key('o'); await sleep(400);
  await key('Escape'); await sleep(300);
  const esc1 = await M.eval(`({ ...${active}, panel: !!document.querySelector('aside[aria-label=Panel]') })`);
  check('4 Esc closes Details and focus returns to the chip that opened it', !esc1.panel && esc1.chip === 'agent:ag1', esc1);
  await key('Escape');
  await until('focus in the message box', async () => (await M.eval(active)).composer ? true : null, 4000);
  check('4 Esc again goes to the message box', (await M.eval(active)).composer, await M.eval(active));

  // 5. pin + relaunch
  step('pin');
  await clickUntil('ag1 open', () => clickChip('ag1'), () => M.eval(`!!document.querySelector('[data-details-tab]')`));
  // pin is idempotent: send the double click again until the tab says it is kept (a late first render ignores an early event)
  const pinned = await until('tab pinned', async () => {
    await M.eval(`document.querySelector('[data-details-tab] [role=tab]')?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
    await sleep(300);
    return M.eval(`!!document.querySelector('[data-details-tab][data-pinned]')`);
  }, 6000, 100).catch(() => false);
  check('5 a double click keeps the tab (pinned)', pinned);
  await hold('the pin stays while the layout is saved', () => M.eval(`!!document.querySelector('[data-details-tab][data-pinned]')`), 1200);
  await run.close();
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);
  run = undefined;
  await boot();
  await setBounds(1440, 960);
  await openChat();
  await M.eval(`__idxTest.actions.openPanel('details')`);
  await until('restored tab', () => M.eval(`!!document.querySelector('[data-details-tab]')`), 6000).catch(() => {});
  const restored = await until('pinned tab back', () => M.eval(`(() => { const v = { pinned: !!document.querySelector('[data-details-tab][data-pinned]'), head: document.querySelector('[data-testid=agent-title]')?.innerText ?? null }; return v.pinned && v.head === 'Explore' ? v : null; })()`), 4000).catch(() => null);
  check('5 after a relaunch the pinned tab and the open item are back', !!restored?.pinned && restored?.head === 'Explore', restored);
  await M.eval(`__idxTest.actions.closePanel()`);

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
  const ov = await M.eval(`(() => { const v = document.querySelector('[data-testid=output-view]'); return { cmd: v.querySelector('[data-testid=output-summary]')?.innerText, failing: v.querySelector('[data-testid=output-failing]')?.innerText, lines: v.querySelectorAll('[data-line]').length, frames: v.querySelector('[data-frames]')?.innerText ?? null, tab: document.querySelector('[role=tablist][aria-label=Panel] [role=tab][aria-selected=true]')?.innerText.replace(/\\s+/g, ' ').trim() }; })()`);
  check('8 the viewer shows the command, the first failing line, numbered lines and the stack frames folded', /pnpm test/.test(ov.cmd) && /FAIL src\/sync\.test\.ts/.test(ov.failing) && ov.lines > 100 && /6 stack frames/.test(ov.frames ?? '') && /^Details/.test(ov.tab), ov);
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
  await key('o'); await sleep(500);
  const df = await M.eval(`({ ...${active}, view: !!document.querySelector('[data-testid=diff-view]'), counts: document.querySelector('[data-testid=diff-view] [data-counts]')?.innerText ?? null })`);
  check('8 O on the Edit button opens the change at full size (+N) and moves focus to the item header', df.view && df.header && /\+1/.test(df.counts ?? ''), df);
  await key('Escape');
  await until('focus back on the Edit chip', async () => (await M.eval(active)).chip === 'diff:o-edit' ? true : null, 4000);
  check('8 Esc closes Details and focus returns to the Edit button', (await M.eval(active)).chip === 'diff:o-edit', await M.eval(active));
  await mouseClick(`[data-detail-chip="plan:o-plan"]`); await sleep(500);
  const pv = await M.eval(`({ body: document.querySelector('[data-testid=plan-body]')?.innerText ?? '', status: document.querySelector('[data-plan-status]')?.getAttribute('data-plan-status') })`);
  check('8 the plan opens as a document with its decision', /Raise the retry count/.test(pv.body) && pv.status === 'approved', pv);
  await mouseClick(`[data-detail-chip="todos:latest"]`); await sleep(500);
  const tv = await M.eval(`document.querySelector('[data-testid=todos-view]')?.innerText ?? ''`);
  check('8 the to-do list opens with its progress (1 of 2 done)', /1 of 2 done/.test(tv) && /Add a backoff test/.test(tv), tv);
  // IDX-272: the header's To-do list opens at full size, live, in Details.
  // A CDP click on the chip is dropped under load (same as IDX-955). Retry until the list is open; a second click on an open chip would close it.
  await M.eval(`__idxTest.actions.closePanel()`); await sleep(300);
  await clickUntil('todos from the header', async () => {
    const open = await M.eval(`!!document.querySelector('[role=dialog][aria-label="Checklist of this chat"]')`);
    if (!open) await mouseClick(`[data-testid=checklist-chip]`);
    else await M.eval(`[...document.querySelectorAll('[role=dialog][aria-label="Checklist of this chat"] button')].find((b) => /Open in Details/.test(b.getAttribute('aria-label') ?? ''))?.click()`);
  }, () => M.eval(`!!document.querySelector('[data-testid=todos-view]')`));
  check('8 the To-do chip in the chat header opens the list at full size in Details and its small list closes', await M.eval(`!document.querySelector('[role=dialog][aria-label="Checklist of this chat"]')`), await M.eval(`document.querySelector('[data-testid=todos-view]')?.innerText ?? null`));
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
  check('8 at 1000 px the output opens in the drawer without page overflow', dw.placement === 'drawer' && !dw.overflow && dw.aside && dw.aside.r <= dw.vw + 1, dw);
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
  const previewOf = async (i) => {
    await M.eval(`__idxTest.actions.closePanel()`); await sleep(200);
    await mouseClick(`[data-detail-chip="diff:f-w${i}"]`);
    await until('diff view', () => M.eval(`!!document.querySelector('[data-testid=diff-view]')`));
    await M.eval(`[...document.querySelectorAll('[data-testid=diff-view] button')].find((b) => /^Open$/.test(b.innerText.trim()))?.click()`);
    await until('file view', () => M.eval(`!!document.querySelector('[data-testid=file-view]')`));
    await sleep(500);
  };
  const keys = Object.keys(FILES);
  await previewOf(keys.indexOf('notes/README.md'));
  const md = await M.eval(`({ h1: document.querySelector('[data-testid=markdown-preview] h1')?.innerText, tabs: [...document.querySelectorAll('[aria-label="File view"] [role=tab]')].map((t) => t.innerText) })`);
  // IDX-955: IDX-917 (#729) renamed the Source tab to Raw on purpose.
  check('9 Markdown is rendered in Details, with Preview, Raw and Changes (the Write)', md.h1 === 'Release notes' && md.tabs.join() === 'Preview,Raw,Changes', md);
  await previewOf(keys.indexOf('data/scores.csv'));
  const csv = await M.eval(`({ counts: document.querySelector('[data-testid=csv-counts]')?.innerText, rows: document.querySelectorAll('[data-testid=csv-table] tbody tr').length })`);
  check('9 CSV is a table (1,200 rows counted, the first 1,000 drawn)', /1,200 rows · 3 columns/.test(csv.counts) && csv.rows === 1000, csv);
  await M.eval(`[...document.querySelectorAll('[data-testid=csv-table] th button')].find((b) => /score/.test(b.getAttribute('aria-label')))?.click()`); await sleep(200);
  const sorted = await M.eval(`document.querySelector('[data-testid=csv-table] tbody tr td:nth-child(4)')?.innerText`);
  check('9 a header click sorts the table', sorted === '0', sorted);
  await previewOf(keys.indexOf('config/app.json'));
  await until('json tree', () => M.eval(`!!document.querySelector('[data-testid=json-tree]')`));
  const js = await M.eval(`({ paths: [...document.querySelectorAll('[data-json-path]')].map((e) => e.getAttribute('data-json-path')) })`);
  check('9 JSON is a tree with pasteable paths', js.paths.includes('$.deps.react') && js.paths.includes('$.tags[1]'), js);
  // ticket 510: an HTML page opens in the Browser panel (scripts can run there); the sandboxed Details frame is covered by files.test.tsx.
  await M.eval(`__idxTest.actions.closePanel()`); await sleep(200);
  await mouseClick(`[data-detail-chip="diff:f-w${keys.indexOf('site/page.html')}"]`);
  await until('diff view', () => M.eval(`!!document.querySelector('[data-testid=diff-view]')`));
  await M.eval(`[...document.querySelectorAll('[data-testid=diff-view] button')].find((b) => /^Open$/.test(b.innerText.trim()))?.click()`);
  await until('browser panel', () => M.eval(`__idxTest.getState().rightPanel.tab === 'browser'`));
  check('9 HTML opens in the Browser panel, not the script-less Details frame (ticket 510)', await M.eval(`__idxTest.getState().rightPanel.tab === 'browser' && !document.querySelector('[data-testid=html-frame]')`), null);
  await previewOf(keys.indexOf('lab/run.ipynb'));
  const nb = await M.eval(`document.querySelector('[data-testid=notebook]')?.innerText ?? ''`);
  check('9 a notebook shows its cells and output, read only', /Analysis/.test(nb) && /Read only/.test(nb) && /\b1\b/.test(nb), nb.slice(0, 200));
  await previewOf(keys.indexOf('logs/run.log'));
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
  check('9 a wide CSV in the drawer never overflows the page (the table scrolls inside)', narrow.placement === 'drawer' && !narrow.overflow, narrow);
  await M.eval(`__idxTest.actions.closePanel()`);
  await M.eval(`__idxTest.prefs.getState().update({ detailLevel: 'normal' })`);
  await setBounds(1440, 960);
  await openChat(); // back to the first chat for the width checks below

  // 10. Phase 4 (IDX-267/268): back and forward, Follow agent
  step('history and follow');
  await setBounds(1440, 960);
  await M.eval(`__idxTest.actions.closePanel()`); await sleep(200);
  await clickChip('ag1'); await until('ag1 shown', () => M.eval(`document.querySelector('[data-testid=agent-title]')?.innerText === 'Explore'`));
  await openAg2(); await until('ag2 shown', () => M.eval(`document.querySelector('[data-testid=agent-title]')?.innerText === 'Agent'`));
  const nav = () => M.eval(`({ title: document.querySelector('[data-testid=agent-title]')?.innerText, back: !document.querySelector('button[aria-label="Previous item opened"]')?.disabled, fwd: !document.querySelector('button[aria-label="Next item opened"]')?.disabled })`);
  const h1 = await nav();
  await M.eval(`document.querySelector('button[aria-label="Previous item opened"]')?.click()`); await sleep(300);
  const h2 = await nav();
  await M.eval(`document.querySelector('[data-details-header]')?.focus()`);
  await key('ArrowRight', { altKey: true }); await sleep(300);
  const h3 = await nav();
  await key('ArrowLeft', { altKey: true }); await sleep(300);
  const h4 = await nav();
  check('10 Back and Forward walk the items shown (buttons and Alt+arrows)', h1.title === 'Agent' && h1.back && !h1.fwd && h2.title === 'Explore' && h2.fwd && h3.title === 'Agent' && h4.title === 'Explore', { h1, h2, h3, h4 });
  // The other sections reloaded this chat from the host (which reads a run with no process as Stopped): simulate the running agent again.
  await M.eval(`(() => { const s = __idxTest.getState(); const msgs = s.messages['chat-main'].map((m) => m.id === 'task:ag2' ? { ...m, parts: m.parts.map((p) => ({ ...p, status: 'running' })) } : m); __idxTest.setState({ messages: { ...s.messages, 'chat-main': msgs }, sessions: { ...s.sessions, 'chat-main': { ...s.sessions['chat-main'], status: 'working' } } }); })()`);
  await sleep(300);
  // Follow: off by default; on, the running agent shows without moving focus; opening another one pauses it; Resume brings it back
  const off = await M.eval(`document.querySelector('button[aria-label="Follow agent"]')?.getAttribute('aria-pressed')`);
  await M.eval(`document.querySelector('[data-testid=composer-slot] textarea')?.focus()`);
  await M.eval(`document.querySelector('button[aria-label="Follow agent"]')?.click()`); await sleep(500);
  const on = await M.eval(`({ title: document.querySelector('[data-testid=agent-title]')?.innerText, status: document.querySelector('[data-testid=follow-status]')?.innerText, composer: !!document.activeElement?.closest?.('[data-testid=composer-slot]') })`);
  check('10 Follow agent is off by default; on, it shows the running sub-agent and focus stays in the message box', off === 'false' && on.title === 'Agent' && /Following the running sub-agent/.test(on.status) && on.composer, { off, on });
  await clickChip('ag1'); await sleep(500);
  const paused = await M.eval(`({ title: document.querySelector('[data-testid=agent-title]')?.innerText, paused: document.querySelector('[data-testid=follow-status]')?.hasAttribute('data-paused') })`);
  await M.eval(`[...document.querySelectorAll('[data-testid=follow-status] button')].find((b) => /Resume following/.test(b.innerText))?.click()`); await sleep(500);
  const resumed = await M.eval(`document.querySelector('[data-testid=agent-title]')?.innerText`);
  check('10 opening another item yourself pauses Follow; Resume following brings the running agent back', paused.title === 'Explore' && paused.paused && resumed === 'Agent', { paused, resumed });
  await M.eval(`document.querySelector('button[aria-label="Follow agent"]')?.click()`);
  await M.eval(`__idxTest.actions.closePanel()`);
  // IDX-528: header clarity. Without sub-agents there is no Follow; with them it is a text toggle; no tab count badge; nothing unlabelled.
  step('header clarity');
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
  await clickChip('ag1'); await openAg2(); await until('agent header', () => M.eval(`!!document.querySelector('[data-details-header]')`));
  const withAg = await hdr();
  await setBounds(1440, 900); await M.shot(join(OUT, 'details-header-with-subagents-1440x900.png'));
  check('IDX-528 with sub-agents Follow is a text toggle and the previous / next item opened controls are named', withAg.follow && withAg.buttons.some((b) => b.text === 'Follow') && withAg.buttons.some((b) => b.name === 'Previous item opened') && !withAg.badge, withAg);
  await M.eval(`__idxTest.actions.closePanel()`);
  await setBounds(1440, 960);

  // 11. Phase 5 (IDX-269): a Gemini chat gets the same chips and Details
  step('gemini');
  await M.eval(`__idxTest.actions.closePanel()`); await sleep(200);
  await M.eval(`__idxTest.prefs.getState().update({ detailLevel: 'everything' })`);
  await openChat('Gemini check', 'Plan and build the thing');
  await sleep(500);
  await mouseClick(`[data-detail-chip="agent:g-agent"]`);
  await until('gemini agent', () => M.eval(`!!document.querySelector('[data-testid=agent-view]')`));
  const ga = await M.eval(`({ title: document.querySelector('[data-testid=agent-title]')?.innerText, text: document.querySelector('[data-testid=agent-view]')?.innerText ?? '' })`);
  check('11 a Gemini sub-agent is a chip and opens in Details with the plain "No steps recorded" (ACP sends none)', ga.title === 'codebase_investigator' && /No steps recorded/.test(ga.text), ga);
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
  step('widths');
  const bad = {};
  for (const [w, h] of [[3840, 2160], [2560, 1440], [1440, 900], [1100, 700], [1099, 700], [1000, 700], [720, 520]]) {
    await setBounds(w, h);
    await M.eval(`__idxTest.actions.closePanel()`); await sleep(200);
    await clickChip('ag1'); await sleep(600);
    const p = await M.eval(PROBE);
    const want = w >= 1100 ? 'dock' : 'drawer';
    const why = [];
    if (p.placement !== want) why.push(`placement ${p.placement} want ${want}`);
    if (!p.aside || p.aside.w < 420 && w >= 480) why.push(`panel ${p.aside?.w}px under 420`);
    if (p.aside && p.aside.r > p.vw + 1) why.push('panel past the window');
    if (p.overflow) why.push('page overflow');
    if (want === 'dock' && p.main && p.main.w < 360) why.push(`chat ${p.main.w}px under 360`);
    if (want === 'dock' && p.logs.some((l) => p.aside && l.r > p.aside.l + 1)) why.push('chat runs under the panel');
    if (want === 'drawer' && !p.scrim) why.push('no scrim');
    if (want === 'dock' && p.scrim) why.push('scrim on a docked panel');
    if (why.length) bad[`${w}x${h}`] = why;
    if (want === 'drawer') {
      // Esc closes it, then the scrim click does too
      await M.eval(`document.querySelector('[data-details-header]')?.focus()`);
      await key('Escape'); await sleep(300);
      const escClosed = await M.eval(`!document.querySelector('aside[aria-label=Panel]')`);
      await clickChip('ag1');
      await until('drawer scrim', () => M.eval(`!!document.querySelector('[data-testid=details-scrim]')`), 4000).catch(() => false);
      await M.eval(`document.querySelector('[data-testid=details-scrim]')?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`); await sleep(300);
      const scrimClosed = await M.eval(`!document.querySelector('aside[aria-label=Panel]')`);
      if (!escClosed || !scrimClosed) bad[`${w}x${h} drawer`] = { escClosed, scrimClosed };
      if (w === 1000) { await clickChip('ag1'); await sleep(500); await dpr(2); await sleep(400); await M.shot(join(OUT, 'details-4-drawer-1000x700@2x.png')); await dpr(1); }
    }
  }
  check('6 side by side from 1100 px (panel >= 420, chat >= 360, nothing under the panel), a drawer with a scrim below (Esc and a scrim click close it), no overflow, 720 to 3840', Object.keys(bad).length === 0, bad);

  // chat width setting and chat columns with the panel open
  step('chat width and columns');
  await setBounds(2560, 1440);
  await M.eval(`__idxTest.actions.closePanel()`); await clickChip('ag1'); await sleep(500);
  const widthBad = {};
  for (const id of ['narrow', 'medium', 'wide', 'full', 'auto']) {
    await M.eval(`__idxTest.prefs.getState().update({ chatWidth: ${JSON.stringify(id)} })`); await sleep(500);
    const p = await M.eval(PROBE);
    if (p.placement !== 'dock' || !p.aside || p.logs.some((l) => l.r > p.aside.l + 1 || l.l < 0) || p.overflow) widthBad[id] = p;
  }
  await M.eval(`__idxTest.prefs.getState().update({ chatWidth: 'auto' })`);
  check('6 with the chat width control on Narrow, Medium, Wide, Full and Auto the chat never runs under or past the panel', Object.keys(widthBad).length === 0, widthBad);
  // Columns: a column is shown only when it keeps 640 px, so the count steps down when the panel takes room; whatever the count, no column may run under the panel.
  await setBounds(3840, 2160);
  await M.eval(`__idxTest.actions.openInColumn('chat-b')`);
  // Under load the column node is in the DOM before its transcript (role=log) has a box. Wait for those boxes.
  // The assertion below is unchanged: still two columns when the chat area fits them, none under the panel.
  let cols;
  try {
    cols = await until('chat columns laid out beside the panel', async () => {
      const c = await M.eval(PROBE);
      const room = c.main && c.main.w >= 1280;
      const ok = c.logs.length >= (room ? 2 : 1) && c.logs.every((l) => c.aside && l.r <= c.aside.l + 1) && !c.overflow;
      return ok ? c : null;
    }, 8000);
  } catch {
    cols = await M.eval(PROBE);
  }
  const roomForTwo = cols.main && cols.main.w >= 1280;
  check('6 chat columns beside the panel (3840 wide): as many columns as fit, every one inside the chat area and none under the panel', cols.logs.length >= (roomForTwo ? 2 : 1) && cols.logs.every((l) => cols.aside && l.r <= cols.aside.l + 1) && !cols.overflow, cols);
  await M.eval(`__idxTest.actions.closeColumn?.()`);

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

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
import { hostRpc, launch, log, rendererFor, results, sleep, step, until } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-details-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-details-scratch-'));
const PORT_OFFSET = Number(process.env.IDX_LIVE_PORT_OFFSET ?? 0);
const PORTS = { cdp: 9531 + PORT_OFFSET, inspector: 9532 + PORT_OFFSET, renderer: 9533 + PORT_OFFSET };
const { list, check } = results();

const lines = (n, f) => Array.from({ length: n }, (_, i) => f(i)).join('\n');
let run;
let M;
let first;
const setBounds = async (w, h) => { await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}})`); await sleep(900); };
const dpr = async (n) => M.send('Emulation.setDeviceMetricsOverride', { width: 0, height: 0, deviceScaleFactor: n, mobile: false });
const key = (k, opts = {}) => M.eval(`(() => { const t = document.activeElement ?? document.body; t.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true, cancelable: true, ...${JSON.stringify(opts)} })); })()`);
const st = () => M.eval('JSON.parse(JSON.stringify({ panel: __idxTest.getState().rightPanel }))');
const active = `(() => { const a = document.activeElement; return { tag: a?.tagName, chip: a?.getAttribute?.('data-detail-chip') ?? null, header: a?.hasAttribute?.('data-details-header') ?? false, composer: !!a?.closest?.('[data-testid=composer-slot]') }; })()`;
const chipSel = (id) => `[data-detail-chip="agent:${id}"]`;
// A real pointer click (CDP mouse events: detail 1, focus goes to the button as for a person), not element.click() (detail 0 = a keyboard click).
const mouseClick = async (sel) => {
  const r = await M.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; e.scrollIntoView({ block: 'center' }); const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
  if (!r) return false;
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await M.send('Input.dispatchMouseEvent', { type, x: r.x, y: r.y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: type === 'mouseMoved' ? 0 : 1 });
  return true;
};
const clickChip = (id) => mouseClick(chipSel(id));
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
  sess('chat-b', 'Second chat');
  msg('chat-b', 'b1', 'user', [{ type: 'text', text: 'hello' }]);
  msg('chat-b', 'b2', 'assistant', [{ type: 'text', text: 'hi there' }]);
  db.close();

  // ---------- relaunch ----------
  const boot = async () => {
    run = await launch(DIR, PORTS);
    first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
    M = await rendererFor(PORTS, first.id);
    await until('sidebar', () => M.eval(`document.querySelectorAll('[data-chat-row]').length >= 1 || document.querySelectorAll('[data-project-row]').length >= 1`)).catch(async (e) => { throw new Error(`${e.message}; page: ${(await M.eval('document.body.innerText.slice(0, 300)')).replace(/\\s+/g, ' ')}`); });
  };
  await boot();
  await setBounds(1440, 960);
  await M.eval(`document.documentElement.dataset.theme = 'light'`);
  const openChat = async (re = 'Audit invoice sync') => {
    await M.eval(`[...document.querySelectorAll('[data-project-row] button[aria-label^=Expand]')].forEach((b) => b.click())`);
    await sleep(500);
    await M.eval(`[...document.querySelectorAll('[data-chat-row] button')].find((b) => /${re}/i.test(b.innerText))?.click()`);
    await until('chat open', () => M.eval(`document.querySelector('[role=log]')?.innerText.includes('Audit the invoice module')`));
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
  check('1 the thread holds one calm chip per sub-agent (name, status, steps, one-line result)', chips.length === 2 && /Explore.*Done.*14 steps.*Callers of syncInvoices/.test(chips[0].text) && /general-purpose.*Working.*Reading sync\.test\.ts/.test(chips[1].text), chips);
  // IDX-342: the model-written line follows the next progress event in place, and a task without one shows the step it is on.
  const setSummary = (v) => M.eval(`(() => { const s = __idxTest.getState(); const msgs = s.messages['chat-main'].map((m) => m.id === 'task:ag2' ? { ...m, parts: m.parts.map((p) => { const { summary, ...rest } = p; return ${'${v}'} === null ? rest : { ...rest, summary: ${'${v}'} }; }) } : m); __idxTest.setState({ messages: { ...s.messages, 'chat-main': msgs } }); })()`.replaceAll('${v}', JSON.stringify(v)));
  const chip2 = () => M.eval(`document.querySelector('${chipSel('ag2')}')?.innerText.replace(/\\s+/g, ' ').trim()`);
  await setSummary('Checking the retry backoff tests');
  await until('progress line follows', async () => /Checking the retry backoff tests/.test(await chip2()));
  await setSummary(null);
  await until('fallback to the step', async () => /Using Read/.test(await chip2()) && !/Checking the retry/.test(await chip2()));
  check('1 IDX-342 a running chip shows the model-written progress line, follows the next one in place, and falls back to the step when there is none', true);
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
  check('2 Details tab (selected, with a count) shows the prompt, six steps and the result of the run', /^Details\s*1$/.test(view.tab) && /Find every caller/.test(view.prompt) && view.steps === 6 && /Two callers swallow/.test(view.result) && view.head === 'Explore', view);
  await clickChip('ag1');
  await sleep(300);
  check('2 a second click on the same chip closes the item and the empty panel', await M.eval(`!document.querySelector('aside[aria-label=Panel]')`));
  await M.eval(`document.querySelector('${chipSel('ag1')}')?.focus()`);
  await key('o');
  await until('keyboard open', () => M.eval(`!!document.querySelector('[data-testid=agent-view]')`));
  await sleep(300);
  check('2 O on a focused chip opens it and focus moves to the item header', (await M.eval(active)).header, await M.eval(active));
  await shotThread('details-2-open-finished-2560x1440@2x.png').catch(() => {});

  // 3. live updates on the running agent
  step('live');
  await clickChip('ag2');
  await until('ag2 view', () => M.eval(`document.querySelector('[data-testid=agent-title]')?.innerText === 'general-purpose'`));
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
  check('4 [ and ] step to the previous and next sub-agent of the chat', prev === 'Explore' && next === 'general-purpose', { prev, next });
  await M.eval(`(() => { const i = document.createElement('input'); i.id = 'probe-input'; i.setAttribute('aria-label', 'probe'); document.querySelector('[data-testid=details-panel]').appendChild(i); i.focus(); })()`);
  await key('w'); await key(']');
  const typed = await M.eval(`document.querySelector('[data-testid=agent-title]')?.innerText`);
  await M.eval(`document.getElementById('probe-input')?.remove()`);
  check('4 typing in a text field inside the panel does not trigger the item keys', typed === 'general-purpose', typed);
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
  await key('Escape'); await sleep(300);
  check('4 Esc again goes to the message box', (await M.eval(active)).composer, await M.eval(active));

  // 5. pin + relaunch
  step('pin');
  await clickChip('ag1');
  await until('ag1 open', () => M.eval(`!!document.querySelector('[data-details-tab]')`));
  await M.eval(`document.querySelector('[data-details-tab] [role=tab]')?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
  await sleep(300);
  check('5 a double click keeps the tab (pinned)', await M.eval(`!!document.querySelector('[data-details-tab][data-pinned]')`));
  await sleep(1200); // the layout and the open items are written after a short delay
  await run.close();
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);
  run = undefined;
  await boot();
  await setBounds(1440, 960);
  await openChat();
  const restored = await M.eval(`(() => { __idxTest.actions.openPanel('details'); return null; })()`).then(() => sleep(500)).then(() => M.eval(`({ pinned: !!document.querySelector('[data-details-tab][data-pinned]'), head: document.querySelector('[data-testid=agent-title]')?.innerText ?? null })`));
  check('5 after a relaunch the pinned tab and the open item are back', restored.pinned && restored.head === 'Explore', restored);
  await M.eval(`__idxTest.actions.closePanel()`);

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
      await clickChip('ag1'); await sleep(400);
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
  await M.eval(`__idxTest.actions.openInColumn('chat-b')`); await sleep(1500);
  const cols = await M.eval(PROBE);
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

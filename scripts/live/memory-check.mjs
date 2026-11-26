#!/usr/bin/env node
// IDX-460 A1/A2 chat memory record ("What IDX knows"), live check: run before a release that touches it, after `pnpm build`.
//
//   node scripts/live/memory-check.mjs [outDir]      (pnpm live:memory)
//
// Hidden scratch IDX Dev (fake driver with file edits, scratch data dir and HOME, CDP/RPC only; never the user's data, Keychain or
// screen). Labs > Chat memory record Limited to project A:
//   1. real turns in a chat of A (an ask with a ticket, an edit) -> after the turn the host has a record: goal, file, ticket, last
//      state; every line names a source and every message source is a real message of that chat;
//   2. a chat in project B (not ticked) gets nothing;
//   3. Details > What IDX knows lists the groups; "Show in chat" on the goal targets that exact message in the transcript;
//   4. edit (marked "edited by you") and delete in the UI, then another turn: the edit stays, the deleted line does not come back;
//   5. relaunch: the record, the edit and the deletion are still there; the Project scope shows the roll-up.
// Exit 0 only when every check passes.
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as nav from './nav.mjs';
import { CHAT_MEMORY, SUBAGENT_BOARD } from '../../packages/protocol/src/config.ts';
import { hold, hostRpc, launch, livePorts, log, openProject, rendererFor, results, skipIntro, sleep, until } from './lib.mjs';

const args = process.argv.slice(2);
const OUT = args.find((a) => !a.startsWith('--')) ?? mkdtempSync(join(tmpdir(), 'idx-memory-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-memory-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector']);
const { list, check } = results();
const LAB = 'chats.memory-record';
let run;

const T = (C, expr) => C.eval(`(() => { const s = window.__idxTest; ${expr} })()`);
async function ui() {
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1600,height:1000})`);
  const C = await rendererFor(PORTS, first.id);
  await until('app', () => C.eval(`!!window.__idxTest`), 30000);
  await skipIntro(C);
  return C;
}
// IDX-1433: the memory toggle moved under the Details "More" menu (a checked menu row).
async function toggleMemory(C) {
  await until('details more', () => C.eval(`!!document.querySelector('[data-testid=details-more]')`), 15000).catch(async (e) => { console.log('dbg', await C.eval(`JSON.stringify({ panel: __idxTest.getState().rightPanel, toggles: [...document.querySelectorAll('[data-panel-toggle]')].map((b) => b.dataset.panelToggle + ':' + b.getAttribute('aria-pressed')), ids: [...document.querySelectorAll('[data-testid]')].map((x) => x.dataset.testid).slice(0, 60) })`)); throw e; });
  await sleep(600);
  await until('memory menu row', () => C.eval(`(() => { if (!document.querySelector('[role=menu]')) document.querySelector('[data-testid=details-more]')?.click(); return [...document.querySelectorAll('[role^=menuitem]')].some((m) => m.innerText.trim().startsWith(${JSON.stringify(CHAT_MEMORY.copy.open)})); })()`), 8000).catch(async (e) => { console.log('dbg menu', await C.eval(`JSON.stringify([...document.querySelectorAll('[role^=menuitem]')].map((m) => m.innerText.trim()))`), JSON.stringify(CHAT_MEMORY.copy.open)); throw e; });
  await C.eval(`[...document.querySelectorAll('[role^=menuitem]')].find((m) => m.innerText.trim().startsWith(${JSON.stringify(CHAT_MEMORY.copy.open)})).click()`);
}
async function openMemory(C, pid, sid) {
  await openProject(C, pid);
  await nav.chat(C, sid, { projectId: pid }); // IDX-1433: wait until the chat is really on screen before the panel opens
  // IDX-1433: Details closes itself when nothing is opened in it (RightPanel onlyEmptyOpened), so open it the way a person can with no item: the Sub-agents board command in ⌘K.
  await C.eval(`window.__idxTest.actions.setPaletteOpen(true)`);
  await until('palette', () => C.eval(`!!document.querySelector('input[aria-label="Search projects, chats and commands"]')`), 8000);
  await C.eval(`(() => { const i = document.querySelector('input[aria-label="Search projects, chats and commands"]'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, ${JSON.stringify(SUBAGENT_BOARD.copy.command)}); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await until('palette row', () => C.eval(`[...document.querySelectorAll('[role=option]')].some((o) => o.innerText.includes(${JSON.stringify(SUBAGENT_BOARD.copy.command)}))`), 8000);
  await C.eval(`[...document.querySelectorAll('[role=option]')].find((o) => o.innerText.includes(${JSON.stringify(SUBAGENT_BOARD.copy.command)})).click()`);
  await until('details panel open', () => C.eval(`window.__idxTest.getState().rightPanel.open === true && window.__idxTest.getState().rightPanel.tab === 'details'`), 8000).catch(() => null);
  await toggleMemory(C);
  await until('memory view', () => C.eval(`!!document.querySelector('[data-testid=memory-view] [data-memory-group]')`), 15000);
}
const groups = (C) => C.eval(`[...document.querySelectorAll('[data-memory-group]')].map((g) => g.dataset.memoryGroup)`);

try {
  run = await launch(DIR, PORTS, { IDX_FAKE_CHECKPOINTS: '1' });
  const host = await hostRpc(DIR);
  const mk = async (name) => { const p = join(DIR, 'projects', name); mkdirSync(join(p, 'apps', 'host'), { recursive: true }); writeFileSync(join(p, 'apps', 'host', 'a.ts'), 'export {};\n'); return host.call('project.create', { path: p, name }); };
  const A = await mk('memory-a');
  const B = await mk('memory-b');
  await host.call('labs.set', { id: LAB, state: 'limited', projects: [A.id] });
  const labRow = (await host.call('labs.get', {})).features.find((f) => f.id === LAB);
  check('0 Labs row registered, ships On, now Limited to project A', labRow?.ships === 'on' && labRow?.state === 'limited' && labRow.projects[0] === A.id, labRow);

  // ---------- 1. turns -> record ----------
  const a = await host.call('session.create', { projectId: A.id, kind: 'claude', profileId: 'personal' });
  await host.call('session.send', { id: a.id, input: { text: 'Build the IDX-460 memory record' } });
  await host.call('session.send', { id: a.id, input: { text: 'edit apps/host/a.ts' } });
  const rec = await until('record of A', async () => { const r = await host.call('context.read', { chatId: a.id }); const k = new Set(r.entries.map((e) => e.kind)); return k.has('goal') && k.has('file') && k.has('state') && k.has('link') ? r : null; }, 20000).catch(() => null);
  const kinds = rec ? [...new Set(rec.entries.map((e) => e.kind))] : [];
  check('1 after the turns the host recorded goal, file, ticket and last state', !!rec, kinds);
  const msgs = (await host.call('session.messages', { id: a.id, limit: 200 })).messages;
  const ids = new Set(msgs.map((m) => m.id));
  const unsourced = (rec?.entries ?? []).filter((e) => !e.source?.id || !e.source.ts || (e.source.messageId !== undefined && !ids.has(e.source.messageId)) || ((e.source.kind === 'message' || e.source.kind === 'tool') && !e.source.messageId));
  check('1 every line names a source; every message source is a real message of this chat', !!rec && unsourced.length === 0, unsourced);
  const goal = rec?.entries.find((e) => e.kind === 'goal' && e.text === 'Build the IDX-460 memory record');
  const goalMsg = msgs.find((m) => m.id === goal?.source.messageId);
  check('1 the goal is the ask verbatim, sourced to that user message', !!goal && goalMsg?.role === 'user' && goalMsg.parts[0]?.text === goal.text, { goal, goalMsg: goalMsg?.parts });
  const file = rec?.entries.find((e) => e.kind === 'file');
  check('1 the edited file is recorded relative to the project, with +/-', file?.text === 'apps/host/a.ts' && file.detail?.add === 1, file);

  // ---------- 2. not ticked -> nothing ----------
  const b = await host.call('session.create', { projectId: B.id, kind: 'claude', profileId: 'personal' });
  await host.call('session.send', { id: b.id, input: { text: 'Work in the other project' } });
  await hold('other project stays empty', async () => (await host.call('context.read', { chatId: b.id })).entries.length === 0, 3500);
  const recB = await host.call('context.read', { chatId: b.id });
  check('2 a chat in a project Labs does not allow records nothing', recB.entries.length === 0, recB.entries.length);

  // ---------- 3. UI ----------
  let C = await ui();
  await openMemory(C, A.id, a.id);
  const g1 = await groups(C);
  check('3 Details > What IDX knows shows the groups in order', JSON.stringify(g1.filter((k) => ['goal', 'file', 'link', 'state'].includes(k))) === JSON.stringify(['goal', 'file', 'link', 'state']), g1);
  await C.eval(`document.querySelector('[data-memory-entry="${goal.id}"] [data-memory-goto]').click()`);
  const target = await until('transcript target', () => T(C, `return s.getState().transcriptTarget ?? null`), 10000).catch(() => null);
  check('3 "Show in chat" on the goal targets that exact message', target?.sessionId === a.id && target?.messageId === goal.source.messageId, target);
  await T(C, `return s.actions.openPanel('details')`);
  await sleep(300);
  if (!(await C.eval(`!!document.querySelector('[data-testid=memory-view]')`))) await toggleMemory(C);
  await until('memory view again', () => C.eval(`!!document.querySelector('[data-memory-entry="${goal.id}"]')`), 10000);

  // ---------- 4. edit + delete ----------
  await C.eval(`document.querySelector('[data-memory-entry="${goal.id}"] [data-memory-edit]').click()`);
  await until('edit box', () => C.eval(`!!document.querySelector('[data-memory-entry="${goal.id}"] textarea')`), 5000);
  await C.eval(`(() => { const t = document.querySelector('[data-memory-entry="${goal.id}"] textarea'); const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; set.call(t, 'Ship the memory record'); t.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await C.eval(`[...document.querySelectorAll('[data-memory-entry="${goal.id}"] button')].find((x) => x.innerText.trim() === 'Save').click()`);
  const marked = await until('edited mark', () => C.eval(`document.querySelector('[data-memory-entry="${goal.id}"]')?.dataset.origin === 'edited' ? document.querySelector('[data-memory-entry="${goal.id}"] [data-memory-mark]')?.innerText : null`), 8000).catch(() => null);
  check('4 an edit is saved and marked "edited by you"', marked === 'edited by you', marked);
  const state = (await host.call('context.read', { chatId: a.id })).entries.find((e) => e.kind === 'state');
  await C.eval(`document.querySelector('[data-memory-entry="${state.id}"] [data-memory-delete]').click()`);
  await until('state gone', () => C.eval(`!document.querySelector('[data-memory-entry="${state.id}"]')`), 8000);
  await host.call('session.send', { id: a.id, input: { text: 'one more ask' } });
  const rec2 = await until('rebuilt', async () => { const r = await host.call('context.read', { chatId: a.id }); return r.entries.some((e) => e.text === 'one more ask') ? r : null; }, 15000).catch(() => null);
  const g = rec2?.entries.find((e) => e.id === goal.id);
  check('4 after another turn the edit stays (origin edited) and IDX did not rewrite it', g?.text === 'Ship the memory record' && g.origin === 'edited', g);
  check('4 the deleted line did not come back; the new reply gave a new last state', !!rec2 && !rec2.entries.some((e) => e.id === state.id) && rec2.entries.some((e) => e.kind === 'state' && e.text === 'echo: one more ask'), rec2?.entries.filter((e) => e.kind === 'state'));

  // ---------- 5. relaunch ----------
  host.close();
  await run.close();
  run = await launch(DIR, PORTS, { IDX_FAKE_CHECKPOINTS: '1' });
  const host2 = await hostRpc(DIR);
  const rec3 = await host2.call('context.read', { chatId: a.id });
  check('5 after a relaunch the record, the edit and the deletion are kept', rec3.entries.find((e) => e.id === goal.id)?.text === 'Ship the memory record' && !rec3.entries.some((e) => e.id === state.id), rec3.entries.length);
  C = await ui();
  await openMemory(C, A.id, a.id);
  await C.eval(`[...document.querySelectorAll('[data-testid=memory-view] [role=radio]')].find((r) => r.innerText.trim() === 'Project').click()`);
  const proj = await until('project scope', () => C.eval(`document.querySelector('[data-testid=memory-view]')?.dataset.scope === 'project' && document.querySelectorAll('[data-memory-entry]').length > 0 ? document.querySelector('[data-testid=memory-view]').innerText : null`), 8000).catch(() => null);
  check('5 the Project scope shows the roll-up, each line naming its chat', !!proj && /In “/.test(proj), proj?.slice(0, 300));
  host2.close();
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 600));
  if (run) log('app output tail:', run.output?.().slice(-1500));
} finally {
  if (run) await run.close();
}
writeFileSync(join(OUT, 'memory-check.json'), JSON.stringify(list, null, 2));
const passed = list.filter((r) => r.ok).length;
log(`${passed}/${list.length} passed — results in ${OUT}`);
process.exit(passed === list.length && list.length > 0 ? 0 : 1);

#!/usr/bin/env node
// Chat recap, New chat suggestions and Auto-park live check (IDX-705): run before a release that touches them, after `pnpm build`.
//
//   node scripts/live/recap-check.mjs [outDir]      (pnpm live:recap)
//
// Hidden scratch IDX Dev (fake driver, scratch data dir and HOME, CDP only; never the user's data, Keychain or screen).
// Seeds one project with old chats in the database (quotes, a changed file, a usage row, a merged PR, old idle ones, one waiting on
// an approval, one pinned), then in the real UI:
//   1. reopening a chat idle for 3 h shows the recap card with the quoted asks, the files, the ticket and the merged PR; Continue first;
//   2. with Labs > Simpler IDX On (the cost line needs no switch since IDX-737), the big cold chat puts Fresh with hand-off first; Fresh opens a New chat draft with the hand-off text;
//   3. typing in New chat suggests the chat with the same ticket (and the one with the same words); choosing it sends the text there;
//   4. Labs > Auto-park: the row previews "would park N", the first On asks with the list, then the old and merged chats fold; the
//      waiting and pinned chats are never parked; activity brings a parked chat back; Undo brings the rest back and they stay.
// Exit 0 only when every check passes.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hostRpc, launch, livePorts, log, openAllProjects, rendererFor, results, sleep, until } from './lib.mjs';

// IDX-737: this check covers the old layout (Labs > Simpler IDX Off): Simpler IDX ships On, so switch it Off over the host first.
// The Simpler layout has its own check (simpler-check.mjs).
async function oldLayout(dir) {
  const h = await hostRpc(dir);
  try { await h.call('labs.set', { id: 'ui.simpler', state: 'off' }); } finally { h.close(); }
  await sleep(500);
}


const args = process.argv.slice(2);
const OUT = args.find((a) => !a.startsWith('--')) ?? mkdtempSync(join(tmpdir(), 'idx-recap-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-recap-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();
let run;

const H = 3_600_000;
const D = 24 * H;
const u = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const CHAT = { labels: u(1), socket: u(2), merged: u(3), old1: u(4), old2: u(5), waiting: u(6), pinned: u(7) };

async function seed() {
  run = await launch(DIR, PORTS);
  const host = await hostRpc(DIR);
  const path = join(DIR, 'projects', 'recap-work');
  mkdirSync(path, { recursive: true });
  const pid = (await host.call('project.create', { path, name: 'recap-work' })).id;
  host.close();
  await run.close();
  run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);
  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const now = Date.now();
  const sess = (id, title, last, o = {}) => db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at, last_activity_at, pinned, preview)
    VALUES (?, ?, 'personal', 'claude', ?, 'idle', ?, ?, ?, ?, ?, ?, ?)`).run(id, pid, title, `prov-${id.slice(-3)}`, last - H, last, last, last, o.pinned ? 1 : 0, o.preview ?? title);
  let m = 0;
  const msg = (sid, role, parts, ts) => db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run(`seed-${++m}`, sid, role, JSON.stringify(parts), ts);
  const text = (t) => [{ type: 'text', text: t }];
  // 1. A chat idle for 3 h: quotes, one changed file, a big usage row.
  const t1 = now - 3 * H;
  sess(CHAT.labels, 'Chat labels', t1, { preview: 'Build the IDX-702 chat labels' });
  msg(CHAT.labels, 'user', text('Build the IDX-702 chat labels'), t1 - 60_000);
  msg(CHAT.labels, 'assistant', text('Labels are in.\nThe sidebar shows them now.'), t1 - 50_000);
  msg(CHAT.labels, 'system', [{ type: 'files_changed', files: [{ path: 'apps/renderer/src/labels.ts', add: 3, del: 1 }] }], t1 - 40_000);
  msg(CHAT.labels, 'system', [{ type: 'usage', inputTokens: 900000, lastInputTokens: 230000, outputTokens: 10, durationMs: 1000, costUsd: 0, totalCostUsd: 0, totalTokens: 900010 }], t1 - 30_000);
  msg(CHAT.labels, 'user', text('now add them to the tab strip'), t1 - 20_000);
  msg(CHAT.labels, 'assistant', text('Done: the tab strip shows the label too.'), t1);
  // 2. Same words, a day ago.
  sess(CHAT.socket, 'Socket work', now - D, { preview: 'fix the websocket reconnect backoff' });
  msg(CHAT.socket, 'user', text('fix the websocket reconnect backoff'), now - D);
  // 3. Merged its own PR 2 h ago.
  const t3 = now - 2 * H;
  sess(CHAT.merged, 'Ship the PR', t3);
  msg(CHAT.merged, 'user', text('merge it'), t3 - 2000);
  msg(CHAT.merged, 'assistant', [{ type: 'text', text: 'Merging https://github.com/o/r/pull/12345' }, { type: 'tool_use', id: 'tu-merge', name: 'Bash', input: { command: 'gh pr merge 12345 --squash --delete-branch' } }], t3 - 1000);
  msg(CHAT.merged, 'user', [{ type: 'tool_result', id: 'tu-merge', output: '', isError: false }], t3);
  // 4. Old idle chats (8 to 11 days), one of them will wait on an approval, one pinned.
  for (const [id, title, days, o] of [[CHAT.old1, 'Old one', 8], [CHAT.old2, 'Old two', 9], [CHAT.waiting, 'Old but waiting', 10], [CHAT.pinned, 'Old but pinned', 11, { pinned: true }]]) {
    sess(id, title, now - days * D, o);
    msg(id, 'user', text(`${title} first ask`), now - days * D);
  }
  db.close();
  return { pid };
}

const T = (C, expr) => C.eval(`(() => { const s = window.__idxTest; ${expr} })()`);
const parked = (C) => T(C, `return Object.keys(s.prefs.getState().parked)`);

try {
  const { pid } = await seed();
  run = await launch(DIR, PORTS);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:900})`);
  const C = await rendererFor(PORTS, first.id);
  await until('app', () => C.eval(`!!window.__idxTest`), 30000);
  await sleep(1200);
  await C.eval(`[...document.querySelectorAll('[role=dialog] button')].find((b) => /^Skip for now/.test(b.innerText))?.click()`);
  await oldLayout(DIR);
  await openAllProjects(C);
  const host = await hostRpc(DIR);

  // ---------- 1. recap on reopen ----------
  await T(C, `return s.actions.openChat(${JSON.stringify(pid)}, ${JSON.stringify(CHAT.labels)})`);
  const card = await until('recap card', () => C.eval(`document.querySelector('[data-recap-card="${CHAT.labels}"]')?.innerText ?? null`), 20000).catch(() => null);
  check('1 reopening a chat idle 3 h shows the recap card', !!card, card);
  const rows = await C.eval(`Object.fromEntries([...document.querySelectorAll('[data-recap-row]')].map((e) => [e.dataset.recapRow, e.querySelector('dd')?.innerText ?? '']))`);
  check('1 quotes: first ask, last ask, reply first lines, files, ticket, idle', rows.started === 'Build the IDX-702 chat labels' && rows['last-asked'] === 'now add them to the tab strip'
    && rows['last-reply'] === 'Done: the tab strip shows the label too.' && /^1 file \+3 .1$/.test(rows.changed ?? '') && rows.ticket === 'IDX-702' && rows.idle === '3h', rows);
  const order = await C.eval(`[...document.querySelectorAll('[data-recap-action]')].map((b) => b.dataset.recapAction)`);
  check('1 Continue is first while the cost hint is Off (Labs default)', JSON.stringify(order) === JSON.stringify(['continue', 'fresh', 'done']) && !(await C.eval(`!!document.querySelector('[data-recap-cost]')`)), order);
  // The merged chat's card names the PR as merged.
  await T(C, `return s.actions.openChat(${JSON.stringify(pid)}, ${JSON.stringify(CHAT.merged)})`);
  const prRow = await until('merged recap', () => C.eval(`document.querySelector('[data-recap-card="${CHAT.merged}"] [data-recap-row=pr] dd')?.innerText ?? null`), 15000).catch(() => null);
  check('1 the merged chat says its PR was merged', prRow === '#12345 · merged', prRow);

  // ---------- 2. cost hint (Labs) and Fresh with hand-off ----------
  // IDX-737: the Reopen cost hint switch is retired; the line is part of the recap with Simpler IDX on (no switch of its own).
  await host.call('labs.set', { id: 'ui.simpler', state: 'on' });
  await T(C, `return s.actions.openChat(${JSON.stringify(pid)}, ${JSON.stringify(CHAT.socket)})`);
  await sleep(500);
  await T(C, `return s.actions.openChat(${JSON.stringify(pid)}, ${JSON.stringify(CHAT.labels)})`);
  const fresh = await until('fresh primary', () => C.eval(`document.querySelector('[data-recap-card="${CHAT.labels}"]')?.dataset.recapFreshPrimary === 'true' ? document.querySelector('[data-recap-cost]')?.innerText : null`), 15000).catch(() => null);
  check('2 Simpler IDX: 230k tokens idle 3 h makes Fresh with hand-off first, with the re-read line', !!fresh && /230k tokens re-read/.test(fresh), fresh);
  await C.eval(`document.querySelector('[data-recap-action=fresh]')?.click()`);
  const box = await until('hand-off in New chat', () => C.eval(`(() => { const t = document.querySelector('textarea[aria-label=Message]'); return t && t.value.startsWith('Hand-off from an earlier chat') ? t.value : null; })()`), 15000).catch(() => null);
  const draft = await T(C, `const st = s.getState(); return { active: st.activeSessionByProject[${JSON.stringify(pid)}] ?? null, sessions: Object.keys(st.sessions).length }`);
  check('2 Fresh with hand-off opens a New chat draft (nothing created) with the quoted hand-off text', !!box && box.includes('> Build the IDX-702 chat labels') && box.includes(CHAT.labels) && draft.active === null && draft.sessions === 7, { box: box?.slice(0, 300), draft });
  await C.eval(`(() => { const t = document.querySelector('textarea[aria-label=Message]'); const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; set.call(t, ''); t.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await sleep(300);

  await host.call('labs.set', { id: 'ui.simpler', state: 'off' });
  await sleep(500);
  // ---------- 3. suggestions while typing in New chat ----------
  await C.eval(`document.querySelector('textarea[aria-label=Message]').focus()`);
  await C.send('Input.insertText', { text: 'continue IDX-702 and the websocket reconnect' });
  const chips = await until('suggestions', async () => { const r = await C.eval(`[...document.querySelectorAll('[data-suggestion]')].map((b) => [b.dataset.suggestion, b.dataset.suggestionTier])`); return r.length >= 2 ? r : null; }, 10000).catch(() => null);
  check('3 typing suggests the same-ticket chat first, then the same-words chat', JSON.stringify(chips) === JSON.stringify([[CHAT.labels, 'ticket'], [CHAT.socket, 'words']]), chips);
  const before = await T(C, `return Object.keys(s.getState().sessions).length`);
  check('3 suggest only: no chat was created or sent to while typing', before === 7, before);
  await C.eval(`document.querySelector('[data-suggestion="${CHAT.labels}"]')?.click()`);
  const sent = await until('sent into the chat', () => T(C, `const ms = s.getState().messages[${JSON.stringify(CHAT.labels)}] ?? []; return ms.some((m) => m.role === 'user' && m.parts.some((p) => p.type === 'text' && p.text === 'continue IDX-702 and the websocket reconnect')) ? s.getState().activeSessionByProject[${JSON.stringify(pid)}] : null`), 20000).catch(() => null);
  check('3 choosing the chip opens that chat and sends the text there', sent === CHAT.labels, sent);
  await sleep(1500);

  // ---------- 4. auto-park (Labs) ----------
  // One old chat waits on an approval (a needs-you chat is never parked).
  await T(C, `const st = s.getState(); s.setState({ sessions: { ...st.sessions, ${JSON.stringify(CHAT.waiting)}: { ...st.sessions[${JSON.stringify(CHAT.waiting)}], status: 'needs_you' } }, attention: [...st.attention, { sessionId: ${JSON.stringify(CHAT.waiting)}, projectId: ${JSON.stringify(pid)}, kind: 'permission', since: Date.now() - 60000, summary: 'Run it?' }] }); return 1`);
  await T(C, `return s.actions.openChat(${JSON.stringify(pid)}, ${JSON.stringify(CHAT.socket)})`);
  await T(C, `s.actions.openSettings('labs'); return 1`);
  const line = await until('preview line', () => C.eval(`document.querySelector('[data-auto-park-preview]')?.dataset.autoParkPreview ?? null`), 15000).catch(() => null);
  const why = await T(C, `const st = s.getState(); const p = s.prefs.getState(); return Object.fromEntries(Object.values(st.sessions).map((x) => [x.title, { status: x.status, act: x.lastActivityAt, ev: x.lastEventAt, pinned: x.pinned, flag: p.turnMarks[x.id] ?? null, snoozed: !!st.snoozes[x.id], front: Object.values(st.activeSessionByProject).includes(x.id) }]))`);
  check('4 the Labs row previews what it would park (2 old + 1 merged = 3) before it is on', line === '3', { line, why, merged: await host.call('session.mergedPrs', {}) });
  check('4 nothing is parked while Off', (await parked(C)).length === 0, await parked(C));
  await C.eval(`[...document.querySelectorAll('[data-lab="chats.auto-park"] [role=tab]')].find((t) => t.innerText.trim() === 'On')?.click()`);
  const dlg = await until('confirm', () => C.eval(`document.querySelector('[data-auto-park-confirm]')?.dataset.autoParkConfirm ?? null`), 8000).catch(() => null);
  check('4 the first On asks first, with the same count', dlg === '3', dlg);
  check('4 nothing is parked before the confirm', (await parked(C)).length === 0);
  await C.eval(`document.querySelector('[data-auto-park-go]')?.click()`);
  const got = await until('parked', async () => { const p = await parked(C); return p.length >= 3 ? p : null; }, 15000).catch(() => null);
  const want = [CHAT.merged, CHAT.old1, CHAT.old2].sort();
  const why2 = await T(C, `const st = s.getState(); const p = s.prefs.getState(); return { parked: p.parked, stamps: p.autoParkStamps, rows: Object.fromEntries(Object.values(st.sessions).map((x) => [x.id.slice(-2), { status: x.status, act: x.lastActivityAt, ev: x.lastEventAt, front: Object.values(st.activeSessionByProject).includes(x.id) }])) }`);
  check('4 On parks exactly the old and the merged chats', JSON.stringify((got ?? []).sort()) === JSON.stringify(want), { got, why2, now: Date.now() });
  const p1 = await parked(C);
  check('4 the waiting and the pinned chats are never parked, nor the one in front', !p1.includes(CHAT.waiting) && !p1.includes(CHAT.pinned) && !p1.includes(CHAT.socket), p1);
  await T(C, `return s.actions.openChat(${JSON.stringify(pid)}, ${JSON.stringify(CHAT.socket)})`);
  await sleep(600);
  const fold = await C.eval(`document.querySelector('[data-this-project] [data-parked-chats]')?.innerText ?? ''`);
  check('4 the sidebar folds them into the parked row', fold === '3 parked chats', fold);
  // Activity on a parked chat brings it back.
  await T(C, `const st = s.getState(); s.setState({ sessions: { ...st.sessions, ${JSON.stringify(CHAT.old1)}: { ...st.sessions[${JSON.stringify(CHAT.old1)}], lastActivityAt: Date.now() + 1000 } } }); return 1`);
  const back = await until('back on activity', async () => ((await parked(C)).includes(CHAT.old1) ? null : true), 8000).catch(() => null);
  check('4 activity on a parked chat brings it back to its list', back === true, await parked(C));
  // Undo (the toast) brings every one back, and they are not parked again.
  const undo = await C.eval(`(() => { const b = [...document.querySelectorAll('[data-toast-region] button')].find((x) => x.innerText.trim() === 'Undo'); if (b) { b.click(); return true; } return false; })()`);
  await sleep(2500);
  const afterUndo = await parked(C);
  check('4 Undo brings the parked chats back and the rule does not park them again', undo && afterUndo.length === 0, { undo, afterUndo });
  const archived = await T(C, `return Object.values(s.getState().sessions).filter((x) => x.archived).length`);
  check('4 nothing was archived or deleted', archived === 0 && (await T(C, `return Object.keys(s.getState().sessions).length`)) === 7, archived);
  // Off at once.
  await host.call('labs.set', { id: 'chats.auto-park', state: 'off' });
  await sleep(500);
  check('4 Off keeps what it made (nothing is unparked or deleted by the switch)', (await parked(C)).length === 0);
  host.close();
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 600));
  if (run) log('app output tail:', run.output().slice(-1500));
} finally {
  if (run) await run.close();
}
writeFileSync(join(OUT, 'recap-check.json'), JSON.stringify(list, null, 2));
const passed = list.filter((r) => r.ok).length;
log(`${passed}/${list.length} passed — results in ${OUT}`);
process.exit(passed === list.length && list.length > 0 ? 0 : 1);

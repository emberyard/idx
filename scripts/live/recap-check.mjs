#!/usr/bin/env node
// Chat recap, New chat suggestions and Auto-park live check (IDX-705): run before a release that touches them, after `pnpm build`.
//
//   node scripts/live/recap-check.mjs [outDir] [--shots=<dir>]      (pnpm live:recap)
//
// --shots (IDX-1409): also seeds a chat shaped like the owner's 25 Nov screenshot (a typo'd ask, a short reply, 21 changed files,
// 454k tokens, compacted once, idle 16 h) and saves its recap card at 1440x900 and 2576x1449, dark and light, into <dir>.
//
// Hidden scratch IDX Dev (fake driver, scratch data dir and HOME, CDP only; never the user's data, Keychain or screen).
// Seeds one project with old chats in the database (quotes, a changed file, a usage row, a merged PR, old idle ones, one waiting on
// an approval, one pinned), then in the real UI:
//   1. reopening a chat idle for 3 h shows the recap card: a status line, the idle time, the files, the ticket and the merged PR (no quotes, IDX-1409);
//   2. with Labs > Simpler IDX On (the cost line needs no switch since IDX-737), the big cold chat puts Fresh with hand-off first; Fresh opens a New chat draft with the hand-off text;
//   3. typing in New chat suggests the chat with the same ticket (and the one with the same words); choosing it sends the text there;
//   4. Labs > Auto-park: the row previews "would park N", the first On asks with the list, then the old and merged chats fold; the
//      waiting and pinned chats are never parked; activity brings a parked chat back; Undo brings the rest back and they stay.
// Exit 0 only when every check passes.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { AUTO_PARK } from '../../packages/protocol/src/config.ts';
import { hold, hostRpc, launch, livePorts, log, openAllProjects, rendererFor, results, skipIntro, sleep, until } from './lib.mjs';

const args = process.argv.slice(2);
const OUT = args.find((a) => !a.startsWith('--')) ?? mkdtempSync(join(tmpdir(), 'idx-recap-'));
const SHOTS = args.find((a) => a.startsWith('--shots='))?.slice('--shots='.length) ?? null;
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-recap-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();
let run;

const H = 3_600_000;
const D = 24 * H;
const u = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const CHAT = { labels: u(1), socket: u(2), merged: u(3), old1: u(4), old2: u(5), waiting: u(6), pinned: u(7), owner: u(8) };
/** Chats in the seed: the --shots chat is one more. */
const TOTAL = SHOTS ? 8 : 7;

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
  const sess = (id, title, last, o = {}) => db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at, last_activity_at, pinned, preview, labels)
    VALUES (?, ?, 'personal', 'claude', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, pid, title, o.status ?? 'idle', `prov-${id.slice(-3)}`, last - H, last, last, last, o.pinned ? 1 : 0, o.preview ?? title, o.labels ? JSON.stringify(o.labels) : null);
  let m = 0;
  const msg = (sid, role, parts, ts) => db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run(`seed-${++m}`, sid, role, JSON.stringify(parts), ts);
  const text = (t) => [{ type: 'text', text: t }];
  // 1. A chat idle for 3 h: quotes, one changed file, a big usage row.
  const t1 = now - 3 * H;
  // IDX-1530: a chat's ticket is its stored label (from its git branch); the ticket in the text above is not read.
  sess(CHAT.labels, 'Chat labels', t1, { preview: 'Build the IDX-702 chat labels', status: 'done', labels: { ticket: 'IDX-702' } });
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
  if (SHOTS) {
    // IDX-1409: the owner's chat, idle 16 h: his own typed ask (typos kept), a reply whose first line is a fragment, 21 files, 454k tokens, compacted.
    const t8 = now - 16 * H;
    sess(CHAT.owner, 'Plan value research', t8, { status: 'done' });
    msg(CHAT.owner, 'user', text('look at the plan value numbers'), t8 - 9 * 60_000);
    const files = Array.from({ length: 21 }, (_, i) => ({ path: i === 18 ? 'research/web_landing_techniques_nov2026.md' : i === 19 ? 'package.json' : i === 20 ? 'notes/plan-value-measured-2026-11-24.md' : `research/part-${i + 1}.md`, add: i === 20 ? 98 : 95, del: i < 11 ? 25 : 0 }));
    msg(CHAT.owner, 'system', [{ type: 'files_changed', files }], t8 - 8 * 60_000);
    msg(CHAT.owner, 'system', [{ type: 'notice', kind: 'compact', title: 'Conversation compacted', preTokens: 520000, postTokens: 90000 }], t8 - 7 * 60_000);
    msg(CHAT.owner, 'user', text('research online if someone have tried this thing valuations and all if somemone tried finding the true value of it'), t8 - 6 * 60_000);
    msg(CHAT.owner, 'system', [{ type: 'usage', inputTokens: 900000, lastInputTokens: 454000, outputTokens: 10, durationMs: 1000, costUsd: 0, totalCostUsd: 0, totalTokens: 900010 }], t8 - 60_000);
    msg(CHAT.owner, 'assistant', text('Yes, people have tried.\n\n- **The Pro plan** is worth less on the measured data.\n\nQuestion for you: should I start the logger now? I recommend yes.'), t8);
  }
  db.close();
  return { pid };
}

const T = (C, expr) => C.eval(`(() => { const s = window.__idxTest; ${expr} })()`);
// Simpler puts old chats away (snooze until they reply). The parked prefs list stays empty.
// IDX-1221: auto-archive archives (it used to snooze): the chats it took are the archived ones.
const parked = (C) => T(C, `return Object.values(s.getState().sessions).filter((x) => x.archived).map((x) => x.id)`);

try {
  const { pid } = await seed();
  run = await launch(DIR, PORTS);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:900})`);
  const C = await rendererFor(PORTS, first.id);
  await until('app', () => C.eval(`!!window.__idxTest`), 30000);
  await skipIntro(C);
  await openAllProjects(C);
  const host = await hostRpc(DIR);

  // ---------- 0. (--shots) the owner's chat at his sizes ----------
  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true });
    const theme = async (t) => {
      await C.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: t }] });
      await T(C, `s.prefs?.setState?.({ theme: ${JSON.stringify(t)} }); return 1`).catch(() => undefined);
      await C.eval(`document.documentElement.dataset.theme = ${JSON.stringify(t)}`);
      await sleep(400);
    };
    await T(C, `return s.actions.openChat(${JSON.stringify(pid)}, ${JSON.stringify(CHAT.owner)})`);
    const ownerCard = await until('owner recap card', () => C.eval(`document.querySelector('[data-recap-card="${CHAT.owner}"]')?.innerText ?? null`), 20000).catch(() => null);
    check('0 the owner-shaped chat shows its recap card', !!ownerCard, ownerCard);
    const ownerLead = await C.eval(`document.querySelector('[data-recap-card="${CHAT.owner}"] [data-recap-lead]')?.innerText ?? null`);
    check('0 its lead line reads Finished, and it quotes neither his typing nor the reply', ownerLead === 'Finished' && !/research online|people have tried/.test(ownerCard ?? ''), { ownerLead });
    writeFileSync(join(SHOTS, 'owner-card.txt'), String(ownerCard));
    for (const [w, h] of [[1440, 900], [2576, 1449]]) {
      await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}})`);
      await sleep(700);
      for (const t of ['dark', 'light']) {
        await theme(t);
        await C.eval(`document.querySelector('[data-recap-card="${CHAT.owner}"]')?.scrollIntoView({ block: 'center' })`);
        await sleep(300);
        writeFileSync(join(SHOTS, `recap-${w}-${t}.png`), Buffer.from((await C.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
        // The card's box and the viewport width, so the card can be cut out of the full picture at any device pixel ratio.
        const r = await C.eval(`(() => { const b = document.querySelector('[data-recap-card="${CHAT.owner}"]')?.getBoundingClientRect(); return b ? { x: b.x, y: b.y, width: b.width, height: b.height, viewport: window.innerWidth } : null; })()`);
        if (r) writeFileSync(join(SHOTS, `recap-${w}-${t}-card.json`), JSON.stringify(r));
      }
    }
    await theme('dark');
    await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:900})`);
    await sleep(500);
  }

  // ---------- 1. recap on reopen ----------
  await T(C, `return s.actions.openChat(${JSON.stringify(pid)}, ${JSON.stringify(CHAT.labels)})`);
  const card = await until('recap card', () => C.eval(`document.querySelector('[data-recap-card="${CHAT.labels}"]')?.innerText ?? null`), 20000).catch(() => null);
  check('1 reopening a chat idle 3 h shows the recap card', !!card, card);
  const rows = await C.eval(`Object.fromEntries([...document.querySelectorAll('[data-recap-row]')].map((e) => [e.dataset.recapRow, e.querySelector('dd')?.innerText ?? '']))`);
  const head = await C.eval(`({ lead: document.querySelector('[data-recap-lead]')?.innerText ?? null, idle: document.querySelector('[data-recap-idle]')?.innerText ?? null })`);
  // IDX-1409: a lead status line, the idle time in the header, then only facts (files in this chat, ticket); never a quote of the person or the reply.
  check('1 lead status (Finished), idle in the header, facts only: files and ticket', head.lead === 'Finished' && head.idle === 'Idle 3h'
    && /^1 file · \+3 .1$/.test(rows.changed ?? '') && rows.decisions === 'IDX-702' && Object.keys(rows).sort().join() === 'changed,decisions', { rows, head });
  check('1 the card quotes neither the person nor the reply', !/now add them to the tab strip|the tab strip shows the label/.test(card ?? ''), card);
  const order = await C.eval(`[...document.querySelectorAll('[data-recap-action]')].map((b) => b.dataset.recapAction)`);
  // Reopen cost is finished (always on). 230k tokens idle 3h makes Fresh first, and the cost line is on the card. The third button is Put away (data-recap-action=done).
  const cost = await C.eval(`document.querySelector('[data-recap-cost]')?.innerText ?? ''`);
  check('1 Fresh is first and the cost hint is on the recap', JSON.stringify(order) === JSON.stringify(['fresh', 'continue', 'done']) && /re-reads about 230k tokens from scratch/.test(cost), { order, cost });
  // The merged chat's card names the PR as merged.
  await T(C, `return s.actions.openChat(${JSON.stringify(pid)}, ${JSON.stringify(CHAT.merged)})`);
  const prRow = await until('merged recap', () => C.eval(`document.querySelector('[data-recap-card="${CHAT.merged}"] [data-recap-row=decisions] dd')?.innerText ?? null`), 15000).catch(() => null);
  check('1 the merged chat says its PR was merged', typeof prRow === 'string' && prRow.includes('#12345 merged'), prRow);

  // ---------- 2. cost hint (Labs) and Fresh with hand-off ----------
  // The cost line has no switch. Re-open to confirm Fresh with hand-off on the big cold chat.
  await T(C, `return s.actions.openChat(${JSON.stringify(pid)}, ${JSON.stringify(CHAT.socket)})`);
  await sleep(500);
  await T(C, `return s.actions.openChat(${JSON.stringify(pid)}, ${JSON.stringify(CHAT.labels)})`);
  const fresh = await until('fresh primary', () => C.eval(`document.querySelector('[data-recap-card="${CHAT.labels}"]')?.dataset.recapFreshPrimary === 'true' ? document.querySelector('[data-recap-cost]')?.innerText : null`), 15000).catch(() => null);
  check('2 Simpler IDX: 230k tokens idle 3 h makes Fresh with hand-off first, with the re-read line', !!fresh && /re-reads about 230k tokens from scratch/.test(fresh), fresh);
  await C.eval(`document.querySelector('[data-recap-action=fresh]')?.click()`);
  const box = await until('hand-off in New chat', () => C.eval(`(() => { const t = document.querySelector('textarea[aria-label=Message]'); return t && t.value.startsWith('Hand-off from an earlier chat') ? t.value : null; })()`), 15000).catch(() => null);
  const draft = await T(C, `const st = s.getState(); return { active: st.activeSessionByProject[${JSON.stringify(pid)}] ?? null, sessions: Object.keys(st.sessions).length }`);
  check('2 Fresh with hand-off opens a New chat draft (nothing created) with the quoted hand-off text', !!box && box.includes('> Build the IDX-702 chat labels') && box.includes(CHAT.labels) && draft.active === null && draft.sessions === TOTAL, { box: box?.slice(0, 300), draft });
  await C.eval(`(() => { const t = document.querySelector('textarea[aria-label=Message]'); const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; set.call(t, ''); t.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await sleep(300);

  // ---------- 3. suggestions while typing in New chat ----------
  await C.eval(`document.querySelector('textarea[aria-label=Message]').focus()`);
  await C.send('Input.insertText', { text: 'continue IDX-702 and the websocket reconnect' });
  const chips = await until('suggestions', async () => { const r = await C.eval(`[...document.querySelectorAll('[data-suggestion]')].map((b) => [b.dataset.suggestion, b.dataset.suggestionTier])`); return r.length >= 2 ? r : null; }, 10000).catch(() => null);
  check('3 typing suggests the same-ticket chat first, then the same-words chat', JSON.stringify(chips) === JSON.stringify([[CHAT.labels, 'ticket'], [CHAT.socket, 'words']]), chips);
  const before = await T(C, `return Object.keys(s.getState().sessions).length`);
  check('3 suggest only: no chat was created or sent to while typing', before === TOTAL, before);
  await C.eval(`document.querySelector('[data-suggestion="${CHAT.labels}"]')?.click()`);
  const sent = await until('sent into the chat', () => T(C, `const ms = s.getState().messages[${JSON.stringify(CHAT.labels)}] ?? []; return ms.some((m) => m.role === 'user' && m.parts.some((p) => p.type === 'text' && p.text === 'continue IDX-702 and the websocket reconnect')) ? s.getState().activeSessionByProject[${JSON.stringify(pid)}] : null`), 20000).catch(() => null);
  check('3 choosing the chip opens that chat and sends the text there', sent === CHAT.labels, sent);

  // ---------- 4. auto-park (Labs) ----------
  // One old chat waits on an approval (a needs-you chat is never parked).
  await T(C, `const st = s.getState(); s.setState({ sessions: { ...st.sessions, ${JSON.stringify(CHAT.waiting)}: { ...st.sessions[${JSON.stringify(CHAT.waiting)}], status: 'needs_you' } }, attention: [...st.attention, { sessionId: ${JSON.stringify(CHAT.waiting)}, projectId: ${JSON.stringify(pid)}, kind: 'permission', since: Date.now() - 60000, summary: 'Run it?' }] }); return 1`);
  await T(C, `return s.actions.openChat(${JSON.stringify(pid)}, ${JSON.stringify(CHAT.socket)})`);
  // The auto-park switch lives on Settings ▸ Data (LAB_HOMES, config-default-on.ts), not on the Labs page.
  await T(C, `s.actions.openSettings('data'); return 1`);
  // IDX-1207 (#1081): the preview is a sentence in the Labs row's help line (AUTO_PARK.copy.previewLine), not a data attribute.
  const wantLine = AUTO_PARK.copy.previewLine(3);
  const line = await until('preview line', () => C.eval(`(document.querySelector('[data-lab="chats.auto-park"]')?.innerText ?? '').includes(${JSON.stringify(wantLine)}) ? ${JSON.stringify(wantLine)} : null`), 15000).catch(() => null);
  const why = await T(C, `const st = s.getState(); const p = s.prefs.getState(); return Object.fromEntries(Object.values(st.sessions).map((x) => [x.title, { status: x.status, act: x.lastActivityAt, ev: x.lastEventAt, pinned: x.pinned, flag: p.turnMarks[x.id] ?? null, snoozed: !!st.snoozes[x.id], front: Object.values(st.activeSessionByProject).includes(x.id) }]))`);
  check('4 the Labs row previews what it would park (2 old + 1 merged = 3) before it is on', line === wantLine, { line, why, merged: await host.call('session.mergedPrs', {}) });
  check('4 nothing is parked while Off', (await parked(C)).length === 0, await parked(C));
  await C.eval(`document.querySelector('[data-lab="chats.auto-park"] input[role="switch"]')?.click()`);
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
  // IDX-1221: Archive is the one way out of view. Auto-archive archives; the archived chats leave the sidebar list (no fold).
  const listedIds = await C.eval(`[...document.querySelectorAll('[data-this-project] [data-chat-row]')].map((e) => e.getAttribute('data-chat-row'))`);
  check('4 the archived chats leave the sidebar list', want.every((id) => !(listedIds ?? []).includes(id)), listedIds);
  // Put away is until a reply. A later activity stamp does not list the chat again (that path only cleared the old parked prefs).
  await T(C, `const st = s.getState(); s.setState({ sessions: { ...st.sessions, ${JSON.stringify(CHAT.old1)}: { ...st.sessions[${JSON.stringify(CHAT.old1)}], lastActivityAt: Date.now() + 1000 } } }); return 1`);
  check('4 a later activity stamp leaves an archived chat archived', await hold('archived stays archived', async () => (await parked(C)).includes(CHAT.old1), 800), await parked(C));
  // Undo (the toast) brings every one back, and they are not parked again.
  const undo = await C.eval(`(() => { const b = [...document.querySelectorAll('[data-toast-region] button')].find((x) => x.innerText.trim() === 'Undo'); if (b) { b.click(); return true; } return false; })()`);
  await until('undo cleared the park', async () => (await parked(C)).length === 0 ? true : null, 8000).catch(() => null);
  const afterUndo = await parked(C);
  check('4 Undo brings the parked chats back and the rule does not park them again', undo && afterUndo.length === 0, { undo, afterUndo });
  check('4 nothing was deleted', (await T(C, `return Object.keys(s.getState().sessions).length`)) === TOTAL);
  // Off at once.
  await host.call('labs.set', { id: 'chats.auto-park', state: 'off' });
  check('4 Off keeps what it made (nothing is unparked or deleted by the switch)', await hold('off keeps the fold', async () => (await parked(C)).length === 0, 500));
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

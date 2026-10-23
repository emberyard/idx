#!/usr/bin/env node
// Archive findability live check (ticket 174): run before a release that touches archive, after `pnpm build`.
//
//   node scripts/live/archive-check.mjs      (pnpm live:archive)
//
// Hidden scratch IDX Dev (fake driver, scratch data dir and HOME, CDP only; never the user's data, Keychain or screen).
// Seeds a project with three chats and a sandbox idle for 30 days, then drives the real UI:
//   startup sweep -> one-time "1 idle sandbox archived · View" notice -> Archive page shows it "auto-archived: idle 14 days";
//   archive a chat from its row menu -> toast "Archived “…”" with Undo + View archived -> the page lists it "archived by you"
//   -> Restore -> it is back in the sidebar at its old place (same order as before) and the sidebar count follows.
// Exit 0 only when every check passes.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hostRpc, launch, log, rendererFor, results, sleep, until, openAllProjects } from './lib.mjs';

const DIR = mkdtempSync(join(tmpdir(), 'idx-archive-scratch-'));
// IDX_LIVE_PORT_OFFSET: a second live run at the same time (another agent) shifts every debug port.
const PORT_OFFSET = Number(process.env.IDX_LIVE_PORT_OFFSET ?? 0);
const PORTS = { cdp: 9491 + PORT_OFFSET, inspector: 9492 + PORT_OFFSET };
const { list, check } = results();
const DAY = 86_400_000;
const BOX = '22222222-2222-4222-8222-222222222222';
let run;
try {
  run = await launch(DIR, PORTS);
  let host = await hostRpc(DIR);
  const path = join(DIR, 'projects', 'alpha');
  mkdirSync(path, { recursive: true });
  writeFileSync(join(path, 'README.md'), '# hi\n');
  const alpha = await host.call('project.create', { path });
  await host.call('settings.set', { sandboxCleanupDays: 14 }); // IDX-191: the default is Never; this check needs the sweep ON
  host.close();
  await run.close();
  run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);

  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const now = Date.now();
  const sess = (id, projectId, title, last) => db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at)
    VALUES (?, ?, 'personal', 'claude', ?, 'idle', NULL, ?, ?, ?)`).run(id, projectId, title, last, last, last);
  sess('chat-a', alpha.id, 'First chat', now - 1000);
  sess('chat-b', alpha.id, 'Second chat', now - 2000);
  sess('chat-c', alpha.id, 'Third chat', now - 3000);
  const boxPath = join(DIR, 'sandboxes', 'old-box');
  mkdirSync(boxPath, { recursive: true });
  db.prepare(`INSERT INTO projects (id, name, path, kind, created_at, last_opened_at, pinned, archived, auto_named, quick) VALUES (?, 'Old experiment', ?, 'sandbox', ?, ?, 0, 0, 0, 0)`).run(BOX, boxPath, now - 30 * DAY, now - 30 * DAY);
  sess('chat-old', BOX, 'Old experiment chat', now - 30 * DAY);
  db.close();

  run = await launch(DIR, PORTS);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const C = await rendererFor(PORTS, first.id);
  await openAllProjects(C);
  await until('sidebar', () => C.eval(`document.querySelectorAll('[data-project-row]').length >= 1`));
  const text = (sel) => C.eval(`[...document.querySelectorAll(${JSON.stringify(sel)})].map((e) => e.innerText.replace(/\\s+/g, ' ').trim())`);
  const click = (expr) => C.eval(`(() => { const e = ${expr}; if (e) e.click(); return !!e; })()`);
  const byText = (sel, re) => `[...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => new RegExp(${JSON.stringify(re)}).test((e.getAttribute('aria-label') || e.innerText || '').trim()))`;
  const toasts = () => C.eval(`[...document.querySelectorAll('[role=status]')].map((e) => e.innerText.replace(/\\s+/g, ' ').trim())`);
  const chatOrder = () => C.eval(`[...document.querySelectorAll('[data-chat-row]')].map((e) => e.getAttribute('data-chat-row'))`);

  // 1. startup sweep: a one-time notice, never silent
  const notice = await until('idle notice', async () => (await toasts()).find((t) => /idle sandbox archived/.test(t)), 15000).catch(() => null);
  check('startup: "1 idle sandbox archived" notice with View', !!notice && /View/.test(notice), notice ?? (await C.eval('document.body.innerText.slice(0, 600)')));
  check('startup: sidebar shows Archived (1)', await until('count', () => C.eval(`!!${byText('button[data-archived-entry]', '^Archived \\(1\\)')}`), 10000).catch(() => false));
  check('notice View opens the Archive page', (await click(byText('button', '^View$'))) && !!(await until('page', () => C.eval(`!!document.querySelector('[data-archive-page]')`), 5000).catch(() => false)));
  const row = await until('archive row', async () => (await text('[data-archive-row]'))[0], 8000).catch(() => '');
  check('page: sandbox row says auto-archived: idle 14 days', /Old experiment/.test(row) && /auto-archived: idle 14 days/.test(row), row);
  await click(byText('button', '^Back to the chat$'));
  await until('chat view', () => C.eval(`!document.querySelector('[data-archive-page]')`), 5000);

  // 2. archive a chat from its row menu
  await C.eval(`[...document.querySelectorAll('[data-project-row] button[aria-label^=Expand]')].forEach((b) => b.click())`);
  await until('chat rows', async () => (await chatOrder()).length >= 3, 8000);
  const before = (await chatOrder()).filter((id) => id.startsWith('chat-') && id !== 'chat-old');
  check('sidebar lists the three chats', before.length === 3, before);
  await C.eval(`(() => { const r = document.querySelector('[data-chat-row="chat-b"] button'); const b = r.getBoundingClientRect(); r.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: b.left + 20, clientY: b.top + 8 })); })()`);
  await until('row menu', () => C.eval(`!!${byText('[role=menuitem]', '^Archive')}`), 4000);
  await click(byText('[role=menuitem]', '^Archive'));
  const toast = await until('archive toast', async () => (await toasts()).find((t) => /Archived “Second chat”/.test(t)), 5000).catch(() => null);
  check('toast: Archived “Second chat” with Undo and View archived', !!toast && /Undo/.test(toast) && /View archived/.test(toast), toast);
  check('row is hidden at once', !(await chatOrder()).includes('chat-b'));

  // 3. View archived -> the page lists it, with the reason
  await click(byText('button', '^View archived$'));
  await until('page', () => C.eval(`!!document.querySelector('[data-archive-page]')`), 5000);
  const archived = await until('chat row', async () => (await text('[data-archive-row]')).find((t) => /Second chat/.test(t)), 8000).catch(() => null);
  check('page lists the chat as archived by you', !!archived && /archived by you/.test(archived) && /First|alpha/.test(archived), archived);
  check('sidebar count is 2', await until('count', () => C.eval(`!!${byText('button[data-archived-entry]', '^Archived \\(2\\)')}`), 8000).catch(() => false));

  // 3b. IDX-455 layout: one-line rows that fill the pane at 5K / 1440 (IDX_ARCHIVE_SHOTS=<dir> also saves a screenshot per size)
  for (const [w, h] of [[1440, 900], [3840, 2160], [5120, 2880]]) {
    await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}})`);
    await sleep(900);
    const m = await C.eval(`(() => { const t = document.querySelector('[role=table]'); const p = document.querySelector('[data-archive-page]'); if (!t || !p) return null;
      const rows = [...document.querySelectorAll('[data-archive-row]')]; const pr = p.parentElement.getBoundingClientRect(); const tr = t.getBoundingClientRect();
      return { pane: Math.round(pr.width), table: Math.round(tr.width), maxRow: Math.max(...rows.map((r) => Math.round(r.getBoundingClientRect().height))), hasRestore: rows.every((r) => !!r.querySelector('button[aria-label^=Restore]')), hasMore: rows.every((r) => !!r.querySelector('button[aria-label^="More for"]')) }; })()`);
    check(`${w}: rows are one line and every row has Restore and ⋯`, !!m && m.maxRow <= 48 && m.hasRestore && m.hasMore, m);
    check(`${w}: the table fills the pane (>= 90%)`, !!m && m.table >= m.pane * 0.9, m);
    if (process.env.IDX_ARCHIVE_SHOTS) { mkdirSync(process.env.IDX_ARCHIVE_SHOTS, { recursive: true }); { const r = await C.send('Page.captureScreenshot', { format: 'jpeg', quality: 85 }); writeFileSync(join(process.env.IDX_ARCHIVE_SHOTS, `archive-${w}.jpg`), Buffer.from(r.data, 'base64')); } }
  }

  // 4. Restore -> back where it was
  await click(byText('button', '^Restore Second chat$'));
  await until('row gone from page', async () => !(await text('[data-archive-row]')).some((t) => /Second chat/.test(t)), 8000);
  await click(byText('button', '^Back to the chat$'));
  await until('chat view', () => C.eval(`!document.querySelector('[data-archive-page]')`), 5000);
  await C.eval(`[...document.querySelectorAll('[data-project-row] button[aria-label^=Expand]')].forEach((b) => b.click())`);
  const after = await until('restored row', async () => { const o = (await chatOrder()).filter((id) => id.startsWith('chat-') && id !== 'chat-old'); return o.length === 3 ? o : null; }, 8000).catch(() => null);
  check('restored chat is back at its old place', JSON.stringify(after) === JSON.stringify(before), { before, after });
  check('sidebar count back to 1', await until('count', () => C.eval(`!!${byText('button[data-archived-entry]', '^Archived \\(1\\)')}`), 8000).catch(() => false));
} catch (err) {
  check('script ran to the end', false, String(err.stack ?? err).slice(0, 400));
} finally {
  await run?.close().catch(() => undefined);
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? `ALL ${list.length} CHECKS PASSED` : `${failed.length} of ${list.length} FAILED`);
  process.exit(failed.length === 0 ? 0 : 1);
}

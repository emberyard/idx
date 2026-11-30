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
import * as liveNav from './nav.mjs';
import { hostRpc, launch, log, rendererFor, results, sleep, until, openAllProjects, livePorts } from './lib.mjs';

const DIR = mkdtempSync(join(tmpdir(), 'idx-archive-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector']);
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
  // IDX-655: a second project with 3 chats, deleted at the end: its chats must stay in the Archive and restore.
  const betaPath = join(DIR, 'projects', 'beta');
  mkdirSync(betaPath, { recursive: true });
  const beta = await host.call('project.create', { path: betaPath, name: 'beta' });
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
  for (const n of [1, 2, 3]) sess(`bchat-${n}`, beta.id, `Beta chat ${n}`, now - 5000 - n);
  const boxPath = join(DIR, 'sandboxes', 'old-box');
  mkdirSync(boxPath, { recursive: true });
  db.prepare(`INSERT INTO projects (id, name, path, kind, created_at, last_opened_at, pinned, archived, auto_named, quick) VALUES (?, 'Old experiment', ?, 'sandbox', ?, ?, 0, 0, 0, 0)`).run(BOX, boxPath, now - 30 * DAY, now - 30 * DAY);
  sess('chat-old', BOX, 'Old experiment chat', now - 30 * DAY);
  // IDX-1433: an EMPTY chat is now archived by its own rule ("auto-archived: empty chat"), so the old chat says something and the sandbox is archived for being idle.
  db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run('old-1', 'chat-old', 'user', JSON.stringify([{ type: 'text', text: 'an old question' }]), now - 30 * DAY);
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
  // IDX-1433: the sidebar no longer lists a project's chats ("This project" is gone), so the live chats and their order are read from the host's list.
  const hs = await hostRpc(DIR);
  const chatOrder = async () => (await hs.call('session.list', {})).filter((r) => !r.archived).map((r) => r.id);

  // 1. startup sweep: a one-time notice, never silent
  const notice = await until('idle notice', async () => (await toasts()).find((t) => /idle sandbox archived/.test(t)), 15000).catch(() => null);
  check('startup: "1 idle sandbox archived" notice with View', !!notice && /View/.test(notice), notice ?? (await C.eval('document.body.innerText.slice(0, 600)')));
  const archiveBadge = async (n) => {
    await C.eval(`window.__idxTest.actions.openProjects('archived')`);
    return until(`archive ${n}`, () => C.eval(`(() => { const t = [...document.querySelectorAll('[role=radio]')].find((r) => /^Archived/.test(r.innerText)); return t && /(^|\\D)${n}(\\D|$)/.test(t.innerText) ? true : null; })()`), 8000).catch(() => false);
  };
  check('startup: Projects shows Archived (1)', await archiveBadge(1));
  check('notice View opens the Archive page', (await click(byText('button', '^View$'))) && !!(await until('page', () => C.eval(`!!document.querySelector('[data-archive-page]')`), 5000).catch(() => false)));
  const row = await until('archive row', async () => (await text('[data-archive-row]'))[0], 8000).catch(() => '');
  check('page: sandbox row says auto-archived: idle 14 days', /Old experiment/.test(row) && /auto-archived: idle 14 days/.test(row), row);
  // Archive is a Projects tab now. The status strip is gone (IDX-1259); the way back to the chat list is the Inbox, opened by its action (⌘ shortcut inbox.go).
  const leaveArchive = async () => {
    await C.eval(`window.__idxTest.actions.openHome()`);
    return until('chat view', () => C.eval(`!document.querySelector('[data-archive-page]') && !document.querySelector('[data-projects-page]')`), 8000);
  };
  await leaveArchive();

  // 2. archive a chat from its row menu
  await until('chat rows', async () => (await chatOrder()).length >= 3, 8000);
  const before = (await chatOrder()).filter((id) => id.startsWith('chat-') && id !== 'chat-old');
  check('the host lists the three chats', before.length === 3, before);
  // The chat is opened through the store and archived from its header menu (the sidebar row menu is not reachable any more).
  await liveNav.chat(C, 'chat-b', { projectId: alpha.id });
  await click(byText('button', '^More chat actions$'));
  await until('chat menu', () => C.eval(`!!${byText('[role=menuitem]', '^Archive(\\s|$)')}`), 4000);
  await click(byText('[role=menuitem]', '^Archive(\\s|$)'));
  const toast = await until('archive toast', async () => (await toasts()).find((t) => /Archived “Second chat”/.test(t)), 5000).catch(() => null);
  check('toast: Archived “Second chat” with Undo and Archive', !!toast && /Undo/.test(toast) && /Archive/.test(toast), toast);
  check('the chat is hidden at once (pending archive, inside its Undo window)', (await C.eval(`JSON.stringify(window.__idxTest.getState().pendingArchive ?? null)`))?.includes('chat-b') === true);

  // 3. The toast's Archive opens the page. That flushes a chat still inside its Undo window, so the page can list it.
  await click(byText('button, [role=button]', '^Archive$'));
  await until('page', () => C.eval(`!!document.querySelector('[data-archive-page]')`), 8000);
  const archived = await until('chat row', async () => (await text('[data-archive-row]')).find((t) => /Second chat/.test(t) && /archived by you/.test(t)), 15000).catch(() => null);
  check('page lists the chat as archived by you', !!archived && /archived by you/.test(archived) && /alpha/.test(archived), archived);
  check('Projects Archived count is 2', await archiveBadge(2));

  // 3b. IDX-455 layout: one-line rows that fill the pane at 5K / 1440 (IDX_ARCHIVE_SHOTS=<dir> also saves a screenshot per size)
  for (const [w, h] of [[1440, 900], [3840, 2160], [5120, 2880]]) {
    await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}})`);
    await sleep(900);
    const m = await C.eval(`(() => { const t = document.querySelector('[role=table]'); const p = document.querySelector('[data-archive-page]'); if (!t || !p) return null;
      const rows = [...document.querySelectorAll('[data-archive-row]')]; const pr = p.parentElement.getBoundingClientRect(); const tr = t.getBoundingClientRect();
      return { pane: Math.round(pr.width), table: Math.round(tr.width), maxRow: Math.max(...rows.map((r) => Math.round(r.getBoundingClientRect().height))), hasRestore: rows.every((r) => !!r.querySelector('button[aria-label^=Restore]')), chatMenus: rows.filter((r) => r.dataset.archiveKind === 'session').filter((r) => !!r.querySelector('button[aria-label^="More for"]')).length, noDelete: !/Delete/.test(p.textContent ?? '') }; })()`);
    check(`${w}: rows are one line and every row has Restore`, !!m && m.maxRow <= 48 && m.hasRestore, m);
    check(`${w}: IDX-655 no chat row has ⋯ or Delete…`, !!m && m.chatMenus === 0 && m.noDelete, m);
    check(`${w}: the table fills the pane (>= 90%)`, !!m && m.table >= m.pane * 0.9, m);
    if (process.env.IDX_ARCHIVE_SHOTS) { mkdirSync(process.env.IDX_ARCHIVE_SHOTS, { recursive: true }); { const r = await C.send('Page.captureScreenshot', { format: 'jpeg', quality: 85 }); writeFileSync(join(process.env.IDX_ARCHIVE_SHOTS, `archive-${w}.jpg`), Buffer.from(r.data, 'base64')); } }
  }

  // 4. Restore -> back where it was
  await click(byText('button', '^Restore Second chat$'));
  await until('row gone from page', async () => !(await text('[data-archive-row]')).some((t) => /Second chat/.test(t)), 8000);
  await leaveArchive();
  const after = await until('restored row', async () => { const o = (await chatOrder()).filter((id) => id.startsWith('chat-') && id !== 'chat-old'); return o.length === 3 ? o : null; }, 8000).catch(() => null);
  check('restored chat is back at its old place', JSON.stringify(after) === JSON.stringify(before), { before, after });
  check('Projects Archived count is back to 1', await archiveBadge(1));

  // 5. IDX-655: delete a project with 3 chats -> the 3 chats stay in the Archive ("beta · deleted project") and restore
  const h = hs;
  await h.call('project.archive', { id: beta.id });
  // The archive list reloads when the page mounts. Leave and come back so the host's archive is on the page.
  await leaveArchive();
  await C.eval(`window.__idxTest.actions.openArchive()`);
  await until('page', () => C.eval(`!!document.querySelector('[data-archive-page]')`), 8000);
  await until('beta row', () => C.eval(`!!document.querySelector('[data-archive-row="project:${beta.id}"]')`), 15000);
  await click(`document.querySelector('[data-archive-row="project:${beta.id}"] button[aria-label^="More for"]')`);
  await until('delete item', () => C.eval(`!!${byText('[role=menuitem]', '^Delete')}`), 4000);
  await click(byText('[role=menuitem]', '^Delete'));
  const confirmText = await until('confirm', () => C.eval(`document.querySelector('[role=dialog]')?.innerText ?? null`), 4000).catch(() => null);
  check('IDX-655: the delete confirm says the chats are kept', !!confirmText && /chats are kept in the Archive/.test(confirmText), confirmText);
  await click(byText('[role=dialog] button', '^Remove$'));
  const kept = await until('3 kept chats', async () => { const t = (await text('[data-archive-row^="session:bchat-"]')); return t.length === 3 ? t : null; }, 8000).catch(() => null);
  check('IDX-655: after deleting the project its 3 chats are still in the Archive, "beta · deleted project"', !!kept && kept.every((t) => /beta · deleted project/.test(t)), kept);
  const rows = await h.call('session.list', { includeArchived: true });
  check('IDX-655: the host still has all 3 chat rows, archived', rows.filter((r) => r.id.startsWith('bchat-') && r.archived && r.fromProject === 'beta').length === 3, rows.filter((r) => r.id.startsWith('bchat-')));
  check('IDX-655: the project is gone from every list', !(await h.call('project.list', { includeArchived: true })).some((p) => p.id === beta.id));
  await click(byText('button', '^Restore Beta chat 2$'));
  await until('restored row gone', async () => !(await text('[data-archive-row]')).some((t) => /Beta chat 2/.test(t)), 8000);
  const after2 = await h.call('session.list', { includeArchived: true });
  check('IDX-655: Restore brings the chat back, live, with its project', after2.some((r) => r.id === 'bchat-2' && !r.archived) && (await h.call('project.list', {})).some((p) => p.id === beta.id));
  check('IDX-655: the other two stay archived', after2.filter((r) => r.id.startsWith('bchat-') && r.archived).length === 2);
  h.close();
} catch (err) {
  check('script ran to the end', false, String(err.stack ?? err).slice(0, 400));
} finally {
  await run?.close().catch(() => undefined);
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? `ALL ${list.length} CHECKS PASSED` : `${failed.length} of ${list.length} FAILED`);
  process.exit(failed.length === 0 ? 0 : 1);
}

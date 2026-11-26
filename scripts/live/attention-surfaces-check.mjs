#!/usr/bin/env node
// Attention surfaces live check (IDX-636): run before a release that touches the Dock badge, window title, project tabs or notifications,
// after `pnpm build`.
//
//   node --no-warnings scripts/live/attention-surfaces-check.mjs [outDir]      (pnpm live:attnsurfaces)
//
// Hidden scratch IDX Dev (fake driver, scratch data dir and HOME, CDP only; never the user's data, Keychain or screen). Notifications and
// Dock calls are recorded by stealth.cjs (`__idxNotifications`, `__idxDock`); nothing is shown. Seeds Rahul's reality: 13 projects,
// 120 chats, 45 old finished replies left unread (host attention `done` rows). Then:
//   1. calm: Dock badge empty, title without "(N)", no tab marked, no notification, no Dock bounce;
//   2. one approval (fake driver `!permission`): Dock badge 1, title "(1) …", exactly one tab marked (its project), one notification for
//      the approval, one bounce;
//   3. a finished reply in another chat: no notification, no bounce, badge still 1;
//   4. "Notify when a chat finishes" on (host setting `notifyFinished`): the next finished reply notifies once (no bounce, badge still 1);
//   5. answering the approval clears the badge, the title and the tab mark.
// Exit 0 only when every check passes.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hold, hostRpc, launch, log, openAllProjects, rendererFor, results, skipIntro, sleep, until, livePorts } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-attnsurf-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-attnsurf-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();
let run;
let host;

const D = 86_400_000;
const u = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

async function seed() {
  run = await launch(DIR, PORTS, { IDX_LIVE_PROJECT_TABS: '1' }); // IDX-955: project tabs are off by default (#737); this check drives the top strip
  const h = await hostRpc(DIR);
  const ids = [];
  for (let i = 0; i < 13; i++) {
    const path = join(DIR, 'projects', `proj-${i}`);
    mkdirSync(path, { recursive: true });
    ids.push((await h.call('project.create', { path, name: `proj-${i}` }).catch(() => h.call('project.create', { path }))).id);
  }
  h.close();
  await run.close();
  run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);
  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const now = Date.now();
  ids.forEach((id, i) => db.prepare('UPDATE projects SET name = ?, last_opened_at = ? WHERE id = ?').run(`proj-${i}`, now - i * 60_000, id));
  const sess = (n, projectId, last, status) => db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at, pinned, permission_mode, preview)
    VALUES (?, ?, 'personal', 'claude', ?, ?, ?, ?, ?, ?, 0, NULL, NULL)`).run(u(n), projectId, `chat ${n}`, status, `prov-${n}`, last - 60_000, last, last);
  for (let n = 1; n <= 120; n++) {
    const p = ids[n % 13];
    const finished = n <= 45;
    const last = now - (finished ? (1 + (n % 20)) * D : n * 60_000);
    sess(n, p, last, finished ? 'done' : 'idle');
    if (finished) db.prepare('INSERT INTO attention (session_id, project_id, kind, since) VALUES (?, ?, ?, ?)').run(u(n), p, 'done', last);
  }
  db.close();
  return ids;
}

const notes = () => run.main.eval('JSON.stringify(globalThis.__idxNotifications ?? [])').then(JSON.parse);
const dock = () => run.main.eval('JSON.stringify(globalThis.__idxDock ?? { badge: [], bounce: [] })').then(JSON.parse);
let C;
// IDX-1259: the header no longer draws project tabs (sidebar shown or hidden). A project's state is read from its sidebar row (`[data-project-row]`, its header line only,
// not the chats listed under it), so everything that reads it opens the sidebar first. The title alone is read without touching the sidebar.
const setSidebar = (open) => C.eval(`(() => { const s = window.__idxTest; if (s.getState().sidebarOpen !== ${open}) s.actions.toggleSidebar(); return s.getState().sidebarOpen; })()`);
async function withSidebar(fn) {
  await setSidebar(true);
  await until('project rows (sidebar shown)', () => C.eval(`!!document.querySelector('[data-project-row]')`), 6000).catch(() => null);
  await sleep(300);
  return fn();
}
const titleNow = () => C.eval(`document.title.replace(/^DEV · /, '')`);
const surfaces = () => withSidebar(() => surfacesRaw());
const surfacesRaw = () => C.eval(`(() => ({
  title: document.title.replace(/^DEV · /, ''),
  // IDX-652 / IDX-1259: a project row may carry the new-reply roll-up (the ink dot, never a spinner, check or count); it is read on its own. Only the row's header line counts.
  marked: [...document.querySelectorAll('[data-project-row]')].filter((r) => r.firstElementChild?.querySelector('[data-glyph]:not([data-glyph="unread"])')).map((r) => r.getAttribute('data-project-row')),
  tabGlyphs: [...document.querySelectorAll('[data-project-row]')].flatMap((r) => [...(r.firstElementChild?.querySelectorAll('[data-glyph]:not([data-glyph="unread"])') ?? [])]).map((g) => g.getAttribute('data-glyph')),
  // IDX-1433: a folded project row shows its roll-up as up to three small dots (ticket 1264: amber waits, red failed, ink = new reply); the ink one is data-rollup-dot=fresh.
  dots: document.querySelectorAll('nav[aria-label=Sidebar] [data-rollup-dot="fresh"], nav[aria-label=Sidebar] [data-rollup="new_reply"] [data-glyph="unread"]').length,
  strayDots: [...document.querySelectorAll('[data-project-row]')].flatMap((r) => [...(r.firstElementChild?.querySelectorAll('[data-glyph="unread"]') ?? [])]).filter((g) => !g.closest('[data-rollup]')).length,
  stripInHeader: !!document.querySelector('header [data-strip-tab]'),
}))()`);
const lastBadge = async () => (await dock()).badge.at(-1) ?? '';

try {
  const ids = await seed();
  run = await launch(DIR, PORTS, { IDX_LIVE_PROJECT_TABS: '1' }); // IDX-955: project tabs are off by default (#737); this check drives the top strip
  host = await hostRpc(DIR);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  C = await rendererFor(PORTS, first.id);
  await until('app', () => C.eval('!!window.__idxTest'), 30000);
  await skipIntro(C);
  await openAllProjects(C);
  await until('seed on screen', () => C.eval(`(() => { const st = window.__idxTest.getState(); return Object.keys(st.projects).length >= 13 && Object.keys(st.sessions).length === 120 ? true : null; })()`), 8000).catch(() => null);

  // ---------- 1. calm ----------
  const seen = await withSidebar(() => C.eval(`(() => { const st = window.__idxTest.getState(); return { projects: Object.keys(st.projects).length, open: st.windowProjectIds.length, chats: Object.keys(st.sessions).length, unread: st.attention.filter((a) => a.kind === 'done').length, strip: !!document.querySelector('header [data-strip-tab]') }; })()`));
  const seenHostChats = (() => { const d = new DatabaseSync(join(DIR, 'data', 'idx.db'), { readOnly: true }); try { return d.prepare('SELECT COUNT(*) AS n FROM sessions').get().n; } finally { d.close(); } })(); // IDX-1433: the window loads a project's chats when it is opened, so the seed is counted on the host
  check('seeded: 13 projects (all open), 120 chats, 45 unread finished replies, no project tab strip in the header (IDX-1259)', seen.projects >= 13 && seen.open >= 13 && seenHostChats === 120 && seen.unread === 45 && !seen.strip, { ...seen, seenHostChats });
  const s1 = await surfaces();
  const d1 = await dock();
  const n1 = await notes();
  check('1 calm: Dock badge empty (45 finished replies never count)', (d1.badge.at(-1) ?? '') === '', d1.badge.slice(-5));
  check('1 calm: title has no "(N)"', !/^\(\d+\)/.test(s1.title), s1.title);
  // IDX-1433: the ink roll-up of unread replies on a project row (IDX-652) is retired: ProjectRow marks only waiting, failed and working (projectMarkKind), so 45 unread replies leave every project row calm.
  check('1 calm: the 45 unread replies add no mark to any project row (only waiting, failed or working would)', s1.dots === 0 && s1.strayDots === 0, { dots: s1.dots, stray: s1.strayDots });
  check('1 calm: no project row marked (no spinner, no check, no count)', s1.tabGlyphs.length === 0, s1);
  check('1 calm: no notification, no Dock bounce at launch', n1.length === 0 && d1.bounce.length === 0, { n1, bounce: d1.bounce });

  // ---------- 2. one approval ----------
  const pAsk = ids[7];
  const ask = await host.call('session.create', { projectId: pAsk, kind: 'claude', profileId: 'personal', permissionMode: 'ask' });
  await host.call('session.send', { id: ask.id, input: { text: '!permission sudo rm -rf node_modules && pnpm install' } });
  await until('host permission', async () => (await host.call('attention.list', {})).some((a) => a.sessionId === ask.id && a.kind === 'permission'), 15000);
  await until('badge 1', async () => (await lastBadge()) === '1', 10000);
  await until('title shows the count', async () => /^\(1\) /.test(await titleNow()) ? true : null, 8000);
  const s2 = await surfaces();
  await until('approval notification and bounce', async () => (await notes()).length >= 1 && (await dock()).bounce.length >= 1, 8000).catch(() => null);
  const d2 = await dock();
  const n2 = await notes();
  check('2 approval: Dock badge 1', d2.badge.at(-1) === '1', d2.badge.slice(-5));
  check('2 approval: title shows (1)', /^\(1\) /.test(s2.title), s2.title);
  // Ticket 1183 / 1259: the amber mark left the project tab and the tabs left the header. The Needs you group and the bell count (attention-bell data-count) carry it (the Inbox nav row is gone, ticket 1259).
  // IDX-1433: the Needs you list is the bell popover now (the sidebar `data-needs-row` group is gone, IDX-1221): open it and read the chat's block.
  await C.eval(`document.querySelector('[data-testid=attention-bell]')?.click()`);
  await until('bell block', () => C.eval(`!!document.querySelector('[data-bell-block="${ask.id}"]')`), 5000).catch(() => null);
  const attn = await C.eval(`(() => ({ row: document.querySelector('[data-bell-block]')?.getAttribute('data-bell-block') ?? null, inbox: document.querySelector('[data-testid=attention-bell]')?.getAttribute('data-count') ?? null, strip: !!document.querySelector('header [data-strip-tab]') }))()`);
  await C.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  check('2 approval: the Needs you block in the bell and its count carry it, and the header draws no project tab (IDX-1259)', attn.row === ask.id && attn.inbox === '1' && !attn.strip && !s2.stripInHeader, { attn, s2 });
  check('2 approval: exactly one notification, for the approval', n2.length === 1 && /permission/i.test(n2[0]?.body ?? ''), n2);
  check('2 approval: one Dock bounce', d2.bounce.length === 1, d2.bounce);

  // ---------- 3. a finished reply ----------
  const done = await host.call('session.create', { projectId: ids[2], kind: 'claude', profileId: 'personal' });
  await host.call('session.send', { id: done.id, input: { text: 'hello there' } });
  await until('host done', async () => (await host.call('attention.list', {})).some((a) => a.sessionId === done.id && a.kind === 'done'), 15000);
  const notesAtDone = (await notes()).length;
  const bouncesAtDone = (await dock()).bounce.length;
  await hold('a finished reply stays quiet', async () => (await notes()).length === notesAtDone && (await dock()).bounce.length === bouncesAtDone, 2500);
  const d3 = await dock();
  const n3 = await notes();
  // IDX-1433: "Notify when a chat finishes" ships On now (config-default-on `finished`): a finished reply in a chat not in front gives ONE quiet (silent) notification and never a bounce.
  check('3 finished reply (default On): one silent notification, no bounce', n3.length === n2.length + 1 && /Finished/.test(n3.at(-1)?.body ?? '') && n3.at(-1)?.silent === true && d3.bounce.length === d2.bounce.length, n3.slice(n2.length));
  check('3 finished reply: badge still 1, title still (1)', d3.badge.at(-1) === '1' && /^\(1\) /.test(await titleNow()), d3.badge.slice(-4));

  // ---------- 4. the switch Off ----------
  await host.call('settings.set', { notifyFinished: false });
  const done2 = await host.call('session.create', { projectId: ids[3], kind: 'claude', profileId: 'personal' });
  await host.call('session.send', { id: done2.id, input: { text: 'hello again' } });
  await until('host done 2', async () => (await host.call('attention.list', {})).some((a) => a.sessionId === done2.id && a.kind === 'done'), 15000);
  await hold('with the switch Off a finished reply stays quiet', async () => (await notes()).length === n3.length, 2500);
  const d4 = await dock();
  const n4 = await notes();
  check('4 "Notify when a chat finishes" Off: no notification for the finished reply, no bounce, badge still 1', n4.length === n3.length && d4.bounce.length === d3.bounce.length && d4.badge.at(-1) === '1', { new: n4.slice(n3.length), bounce: d4.bounce });
  await host.call('settings.set', { notifyFinished: true });

  // ---------- 5. answering clears everything ----------
  const msgs = await host.call('session.messages', { id: ask.id, limit: 1 });
  const pid = msgs?.pendingPermissions?.[0]?.id;
  if (pid) await host.call('session.answerPermission', { id: ask.id, permissionId: pid, decision: 'allow' }).catch((e) => log('answer', String(e).slice(0, 160)));
  await until('badge cleared', async () => (await lastBadge()) === '', 10000).catch(() => null);
  await until('title cleared', async () => !/^\(\d+\)/.test(await titleNow()) ? true : null, 8000).catch(() => null);
  const s5 = await surfaces();
  check('5 approval answered: badge empty, no "(N)", no project row marked', (await lastBadge()) === '' && !/^\(\d+\)/.test(s5.title) && s5.tabGlyphs.length === 0, { pid, s5, badge: (await dock()).badge.slice(-4) });
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 600));
  if (run) log('app output tail:', run.output().slice(-1500));
} finally {
  host?.close();
  if (run) await run.close();
}
writeFileSync(join(OUT, 'attention-surfaces-check.json'), JSON.stringify(list, null, 2));
const passed = list.filter((r) => r.ok).length;
log(`${passed}/${list.length} passed — results in ${OUT}`);
process.exit(passed === list.length && list.length > 0 ? 0 : 1);

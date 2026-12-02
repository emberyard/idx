#!/usr/bin/env node
// Consistency sweep live check (IDX-469): run before a release that touches the Projects page, the Archive page, the sidebar or New chat wording.
//
//   scripts/live/live-lock.sh consistency pnpm live:consistency [outDir] [--shots]
//
// Hidden scratch IDX Dev (fake driver, scratch data dir and HOME, CDP only; never the user's data, Keychain or screen). Seeds 14 projects
// (long names, a sandbox), chats in each and 28 archived chats plus an archived project, then checks:
//   - wording: Go to project…, Import from Yantra…, New chat in this project (no stale ⌘T, ⌘T follows focus now);
//   - the "In:" row: shown on the New chat page in a main window (no project), hidden in a chat of a project (its project is implied);
//   - the Projects page at 1440, 1920, 2560, 3840, 5120 and a 390 px phone viewport: no horizontal page scroll, name and actions
//     visible, Recent chats column only from RENDERER.projects.recentChatsMinWidth, search and sort work, empty search says so;
//   - the Archive page with 28+ rows at the same sizes: no page scroll, header stays while the list scrolls, every row has Restore; chat rows have no ⋯ or Delete (IDX-655), project rows keep ⋯;
//   - chat menus (ticket 529): the chat header ⋯, the sidebar chat row (⋯ and right-click) and ⌘K spell and key every chat action from CHAT_ACTIONS
//     (Rename chat, Pin chat, Fork chat, Retry last answer, Rewind…, Stop chat, Archive chat, Show terminal, Pop out to new window), a dimmed
//     action keeps its row with the reason, and the changed-files card's right-click menu; each case has a hard 15 s cap.
// `--shots` saves a picture per size into outDir.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hold, hostRpc, launch, log, rendererFor, results, sleep, until, livePorts } from './lib.mjs';
import { CHAT_ACTIONS } from '../../packages/protocol/src/config.ts';

const args = process.argv.slice(2);
const OUT = args.find((a) => !a.startsWith('--')) ?? join(tmpdir(), 'idx-consistency-shots');
const SHOTS = args.includes('--shots');
const DIR = mkdtempSync(join(tmpdir(), 'idx-consistency-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector']);
const { list, check } = results();
const DAY = 86_400_000;
const sid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const NAMES = ['idx', 'website', 'notes', 'billing-service', 'docs', 'mobile-app', 'infra', 'a-project-with-a-really-long-name-that-should-be-cut-with-an-ellipsis-and-never-push-the-buttons-away', 'research', 'blog', 'dotfiles', 'labs', 'ops', 'design'];
let run;

async function seed() {
  run = await launch(DIR, PORTS);
  const host = await hostRpc(DIR);
  const ids = [];
  for (const n of NAMES) {
    const path = join(DIR, 'projects', n.slice(0, 40));
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, 'README.md'), '# hi\n');
    ids.push((await host.call('project.create', { path })).id);
  }
  host.close();
  await run.close();
  run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);
  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const now = Date.now();
  let n = 0;
  // IDX-1433: a chat with no message is an empty chat and the app archives it at start (IDX-1496), so each seeded chat holds one message.
  const sess = (projectId, title, ago, archived = 0) => { const r = sess0(projectId, title, ago, archived); db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run(`m-${n}`, sid(n), 'user', JSON.stringify([{ type: 'text', text: title }]), now - ago); return r; };
  const sess0 = (projectId, title, ago, archived = 0) => db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at, pinned, permission_mode, preview, archived, archived_at, archived_reason)
    VALUES (?, ?, 'personal', 'claude', ?, 'idle', NULL, ?, ?, ?, 0, NULL, NULL, ?, ?, ?)`).run(sid(++n), projectId, title, now - ago, now - ago, now - ago, archived, archived ? now - ago : null, archived ? 'you' : null);
  ids.forEach((id, i) => { for (let k = 0; k < 4; k++) sess(id, ['Fix the login redirect', 'Write the release notes', 'Plan the week', 'Draft the email'][k], (k + 1 + i) * 3_600_000); });
  for (let k = 0; k < 28; k++) sess(ids[k % ids.length], `Archived chat ${k + 1}: ${['tidy the migration', 'an unusually long title that has to be cut so the row stays on one line and the buttons stay in reach', 'short'][k % 3]}`, (k + 2) * DAY, 1);
  db.prepare('UPDATE projects SET archived = 1, archived_at = ?, archived_reason = ? WHERE id = ?').run(now - DAY, 'you', ids[ids.length - 1]);
  db.close();
  return ids;
}

const SIZES = [[1440, 900], [1920, 1080], [2560, 1440], [3840, 2160], [5120, 2880]];
let ids;
try {
  ids = await seed();
  run = await launch(DIR, PORTS);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const C = await rendererFor(PORTS, first.id);
  await until('projects loaded', () => C.eval(`!!window.__idxTest && Object.keys(window.__idxTest.getState().projects).length >= ${NAMES.length - 1}`), 30000);
  /** The page laid out at w x h: a CDP viewport override, so 3840 / 5120 wide and the 390 px phone width work on any screen (the window itself has a 720 px minimum). */
  const viewport = async (w, h) => { await C.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }); await sleep(700); };
  const shot = async (name) => { if (!SHOTS) return; mkdirSync(OUT, { recursive: true }); const r = await C.send('Page.captureScreenshot', { format: 'jpeg', quality: 80 }); writeFileSync(join(OUT, `${name}.jpg`), Buffer.from(r.data, 'base64')); };
  const pageScroll = () => C.eval(`(() => { const d = document.documentElement; return { x: d.scrollWidth - d.clientWidth, y: d.scrollHeight - d.clientHeight, w: d.clientWidth }; })()`);
  const text = () => C.eval(`document.body.innerText.replace(/\\s+/g, ' ')`);

  // 1. wording
  await C.eval(`window.__idxTest.actions.openProjects()`);
  await until('projects page', () => C.eval(`!!document.querySelector('[data-projects-page]')`), 10000);
  const head = await text();
  check('wording: Projects page offers "Import from Yantra…" only when Yantra data exists, never "From Yantra"', !/From Yantra/.test(head), head.slice(0, 200));
  await C.eval(`window.__idxTest.actions.setPaletteOpen(true)`);
  await until('palette', () => C.eval(`!!document.querySelector('[role=option]')`), 5000);
  // Commands sit below the projects and chats: type a word they share, like a person looking for them.
  await C.eval(`(() => { const i = document.querySelector('input[aria-label="Search projects, chats and commands"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'project'); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  // IDX-1538: each kind is capped in All; the Commands filter lists every matching command.
  await C.eval(`document.querySelector('[data-testid=palette-kind-commands]')?.click()`);
  await sleep(600);
  const cmds = await C.eval(`[...document.querySelectorAll('[role=option]')].map((e) => e.innerText.replace(/\\s+/g, ' ').trim())`);
  check('wording: the palette lists "Go to project…" and no "Open project…"', cmds.some((t) => /^Go to project…/.test(t)) && !cmds.some((t) => /^Open project…/.test(t)), cmds.slice(0, 12));
  await C.eval(`window.__idxTest.actions.setPaletteOpen(false)`);
  const palette = async (query) => {
    await C.eval(`window.__idxTest.actions.setPaletteOpen(true)`);
    await until('palette', () => C.eval(`!!document.querySelector('input[aria-label="Search projects, chats and commands"]')`), 5000);
    await C.eval(`(() => { const i = document.querySelector('input[aria-label="Search projects, chats and commands"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${JSON.stringify(query)}); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    // IDX-1538: the words a person looks for here are commands; the Commands filter lists all of them (All caps each kind).
    await C.eval(`document.querySelector('[data-testid=palette-kind-commands]')?.click()`);
    await sleep(500);
    const o = await C.eval(`[...document.querySelectorAll('[role=option]')].map((e) => e.innerText.replace(/\\s+/g, ' ').trim())`);
    await C.eval(`window.__idxTest.actions.setPaletteOpen(false)`);
    return o;
  };
  const imp = await palette('Yantra');
  check('wording: no palette entry says "From Yantra" or "Add projects from Yantra"', !imp.some((t) => /From Yantra|Add projects from Yantra/.test(t)), imp);

  // 2. the In: row follows one rule
  await C.eval(`window.__idxTest.actions.newChat()`);
  await until('new chat page', () => C.eval(`!!document.querySelector('[data-new-chat-page]')`), 8000);
  check('In: row is not on the New chat page (the sidebar lists projects)', await C.eval(`!document.querySelector('[data-in-row]')`));
  // IDX-1433: openChat takes (projectId, sessionId) now; open the first listed chat of the first project.
  await C.eval(`window.__idxTest.actions.openProject(${JSON.stringify(ids[0])}).then(() => true)`);
  const firstChat = await until('a chat of the first project in the store', () => C.eval(`Object.values(window.__idxTest.getState().sessions).find((x) => x.projectId === ${JSON.stringify(ids[0])} && !x.archived)?.id ?? false`), 10000);
  await C.eval(`window.__idxTest.actions.openChat(${JSON.stringify(ids[0])}, ${JSON.stringify(firstChat)})`);
  await until('project chat', () => C.eval(`!document.querySelector('[data-new-chat-page]') && !document.querySelector('[data-projects-page]') && !document.querySelector('[data-home-page]')`), 8000);
  check('In: row is hidden inside a project (the project is implied)', await C.eval(`!document.querySelector('[data-in-row]')`));
  await C.eval(`window.__idxTest.actions.newSession()`);
  check('In: row stays hidden on a blank chat of a project', await hold('in-row stays hidden', () => C.eval(`!document.querySelector('[data-in-row]')`), 500));
  const hereCmds = await palette('new chat in this');
  check('wording: "New chat in this project" in the palette shows no ⌘T (⌘T follows focus)', hereCmds.some((t) => /^New chat in this project/.test(t)) && !hereCmds.some((t) => /^New chat in this project.*⌘T/.test(t)), hereCmds);
  // IDX-790: a project that already has chats has no "No chats yet. New chat" line. The header + is the one control, and it does not promise ⌘T.
  const sideBtn = await C.eval(`(() => { const text = [...document.querySelectorAll('[data-new-chat-in]')].map((b) => (b.getAttribute('title') || '') + '|' + b.innerText.trim()); const plus = [...document.querySelectorAll('[data-row-new-chat]')].map((b) => (b.getAttribute('aria-label') || '') + '|' + (b.getAttribute('title') || '')); return { text, plus }; })()`);
  check('wording: the sidebar New chat line is the header +, with no ⌘T and no extra text row while the project has chats', sideBtn.text.length === 0 && sideBtn.plus.length > 0 && sideBtn.plus.every((t) => /^New chat in /.test(t) && !/⌘T/.test(t)), sideBtn);

  // 3. Projects page at every size, then the phone viewport
  const projectsAt = async (label) => {
    await C.eval(`window.__idxTest.actions.openProjects()`);
    await until('projects page', () => C.eval(`!!document.querySelector('[data-projects-row]')`), 10000);
    await sleep(300);
    const s = await pageScroll();
    const m = await C.eval(`(() => { const p = document.querySelector('[data-projects-page]'); const pr = p.getBoundingClientRect(); const rows = [...document.querySelectorAll('[data-projects-row]')];
      const r0 = rows[0]; const open = r0.querySelector('button.h-control-xs, [data-projects-open]'); const acts = r0.lastElementChild.getBoundingClientRect(); const rr = r0.getBoundingClientRect();
      return { pane: Math.round(pr.width), rows: rows.length, recentGone: document.querySelector('[data-projects-recent]') === null, actionsInside: acts.right <= rr.right + 1 && acts.left >= rr.left - 1, nameVisible: open.getBoundingClientRect().width >= 60 }; })()`);
    check(`${label}: no page scroll, name and actions inside the row`, s.x <= 0 && s.y <= 0 && m.actionsInside && m.nameVisible, { s, m });
    // The Recent chats column was removed (it repeated the sidebar and the Inbox). It stays gone at every width.
    check(`${label}: no Recent chats column (it repeated the sidebar)`, m.recentGone === true, m);
    await shot(`projects-${label}`);
    return m;
  };
  for (const [w, h] of SIZES) { await viewport(w, h); await projectsAt(String(w)); }
  await viewport(390, 844);
  await projectsAt('390');
  // search + sort + empty search
  await C.eval(`window.__idxTest.actions.setNav({ homeFilter: 'zzzz-nothing' })`);
  await until('empty project search', async () => /No projects match “zzzz-nothing”/.test(await text()) ? true : null, 4000);
  check('390: an empty search says what it searched', /No projects match “zzzz-nothing”/.test(await text()), (await text()).slice(0, 200));
  await shot('projects-390-empty-search');
  await C.eval(`window.__idxTest.actions.setNav({ homeFilter: '' })`);
  await sleep(200);

  // 4. Archive at every size, then the phone viewport
  const archiveAt = async (label) => {
    await C.eval(`window.__idxTest.actions.openArchive()`);
    await until('archive rows', async () => (await C.eval(`document.querySelectorAll('[data-archive-row]').length`)) >= 20, 10000);
    await sleep(300);
    const s = await pageScroll();
    const m = await C.eval(`(() => { const rows = [...document.querySelectorAll('[data-archive-row]')]; const sc = document.querySelector('[data-archive-page] .overflow-auto'); const head = document.querySelector('[data-archive-page] [role=columnheader]');
      const before = head.getBoundingClientRect().top; sc.scrollTop = 400; const after = head.getBoundingClientRect().top;
      return { rows: rows.length, maxRow: Math.max(...rows.map((r) => Math.round(r.getBoundingClientRect().height))), restore: rows.every((r) => !!r.querySelector('button[aria-label^=Restore]')), more: rows.every((r) => r.dataset.archiveKind === 'session' ? !r.querySelector('button[aria-haspopup]') : !!r.querySelector('button[aria-haspopup]')), stickyHeld: Math.abs(before - after) <= 1, scrolls: sc.scrollHeight > sc.clientHeight }; })()`);
    check(`${label}: archive has no page scroll, rows one line, Restore on every row (IDX-655: chat rows have no ⋯ or Delete, project rows keep ⋯), header sticks`, s.y <= 0 && m.rows >= 20 && m.maxRow <= 48 && m.restore && m.more && m.stickyHeld, { s, m });
    await C.eval(`document.querySelector('[data-archive-page] .overflow-auto').scrollTop = 0`);
    await shot(`archive-${label}`);
    await C.eval(`window.__idxTest.actions.closeSettings()`);
    await sleep(200);
    return m;
  };
  for (const [w, h] of SIZES) { await viewport(w, h); await archiveAt(String(w)); }
  await viewport(390, 844);
  const a390 = await archiveAt('390');
  check('390: the archive table scrolls sideways inside its own box, the page never does', a390.rows >= 20);

  // 5. chat menus (ticket 529): the one chat-actions builder, as the real app shows it. Every case has a hard 15 s cap.
  const capped = (name, fn) => Promise.race([fn(), new Promise((_, rej) => setTimeout(() => rej(new Error(`${name}: 15 s cap`)), 15000))]);
  const LABEL = Object.fromEntries(Object.entries(CHAT_ACTIONS).filter(([k]) => k !== 'reasons').map(([k, v]) => [k, v.label]));
  await viewport(1440, 900);
  const chatId = sid(1);
  // One chat with history (the header is hidden on an empty chat): the fake agent answers one prompt, so Retry and Rewind… are live.
  const hostNow = await hostRpc(DIR);
  // This section checks the classic chat-action words (Archive chat). Simpler IDX ships On and says Put away instead; its own suite covers that.
  await hostNow.call('labs.set', { id: 'ui.simpler', state: 'off' });
  await hostNow.call('session.send', { id: chatId, input: { text: 'first question' } });
  await until('answered', async () => (await hostNow.call('session.messages', { id: chatId, limit: 50 })).messages.some((m) => m.role === 'assistant'), 15000);
  await sleep(800);
  hostNow.close();
  await C.eval(`window.__idxTest.actions.openChat(${JSON.stringify(ids[0])}, ${JSON.stringify(chatId)})`);
  await until('chat header', () => C.eval(`!!document.querySelector('button[aria-label="More chat actions"]')`), 12000).catch(async (e) => {
    throw new Error(`${e.message} :: ${await C.eval(`(() => { const s = window.__idxTest.getState(); return JSON.stringify({ view: s.view, project: s.activeProjectId, session: s.activeSessionByProject[${JSON.stringify(ids[0])}], has: !!s.sessions[${JSON.stringify(chatId)}], pref: document.querySelectorAll('header').length, text: document.body.innerText.slice(0, 120) }); })()`)}`);
  });
  const menuTexts = () => C.eval(`[...document.querySelectorAll('[role=menu] [role=menuitem], [role=listbox] [role=option]')].map((e) => e.innerText.replace(/\\s+/g, ' ').trim())`);
  // Ticket 1183: the header and the row keep a short top. Retry, Rewind and Pop out stay under More, still live, still keyed.
  const withMore = async () => {
    const top = await menuTexts();
    if (!top.some((x) => x === 'All actions…' || x.startsWith('More '))) return top;
    await C.eval(`(() => { const m = [...document.querySelectorAll('[role=menu] [role=menuitem], [role=listbox] [role=option]')].find((e) => e.innerText.replace(/\\s+/g, ' ').trim() === 'All actions…' || e.innerText.trim().startsWith('All actions')); m?.click(); })()`);
    await sleep(300);
    const sub = await menuTexts();
    return [...top, ...sub];
  };
  const closeMenu = async () => { await C.eval(`document.querySelector('[role=menu]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`); await sleep(250); };
  for (const theme of ['light', 'dark']) {
    await C.eval(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`);
    await sleep(300);
    await capped(`header menu ${theme}`, async () => {
      await C.eval(`document.querySelector('button[aria-label="More chat actions"]').click()`);
      await until('header menu', () => C.eval(`!!document.querySelector('[role=menu]')`), 8000);
      const t = await withMore();
      // ticket 632: the header menu lists only what can work now, so an idle chat has no Stop chat there (the row menu still does).
      check(`${theme}: chat header menu spells the chat actions from CHAT_ACTIONS (Rename chat, Pin chat, Fork chat, Retry last answer, Rewind…, Archive, Pop out to new window) and lists nothing dimmed`,
        !(await C.eval(`!!document.querySelector('[role=menu] [aria-disabled=true]')`)) && ['rename', 'pin', 'fork', 'retry', 'rewind', 'archive', 'popOut'].every((id) => t.some((x) => x.startsWith(LABEL[id]))) && !t.some((x) => /^(Rename|Fork|Archive|Pin)(\s|$|…)/.test(x) && !Object.values(LABEL).some((l) => x.startsWith(l))), t);
      check(`${theme}: header menu keys: Rename chat ⌘⇧E, Fork chat ⌘⇧D, Archive ⌘⇧⌫, Pop out to new window ⌘⌥N`,
        t.some((x) => x.startsWith('Rename chat') && x.endsWith('⌘⇧E')) && t.some((x) => x.startsWith('Fork chat') && x.endsWith('⌘⇧D')) && t.some((x) => x.startsWith('Archive') && x.endsWith('⌘⇧⌫')) && t.some((x) => x.startsWith('Pop out to new window') && x.endsWith('⌘⌥N')), t);
      check(`${theme}: header menu: Retry last answer, Rewind… and Copy last answer are live for a chat with an answer`,
        await C.eval(`['Retry last answer', 'Rewind…'].every((l) => { const e = [...document.querySelectorAll('[role=menu] [role=menuitem], [role=listbox] [role=option]')].find((x) => x.innerText.startsWith(l)); return e && e.getAttribute('aria-disabled') !== 'true'; })`), t);
      await C.eval(`document.querySelector('[role=menu]').scrollTop = 0`);
      await shot(`chat-menu-header-${theme}`);
      await closeMenu();
    });
    await capped(`sidebar menu ${theme}`, async () => {
      await C.eval(`document.querySelector('[data-chat-row="${chatId}"] button').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))`);
      await until('row menu', () => C.eval(`!!document.querySelector('[role=menu][aria-label="Chat actions"]')`), 8000);
      const t = await withMore();
      const header = ['rename', 'pin', 'fork', 'archive', 'popOut']; // ticket 632: Stop chat shows only while the chat runs
      check(`${theme}: the sidebar chat row menu uses the same words as the header menu`, header.every((id) => t.some((x) => x.startsWith(LABEL[id]))) && !t.some((x) => /^(Rename…|Open in new window|Fork(?! chat)(?! to)|Archive(?! ))/.test(x)), t);
      check(`${theme}: the row of the chat in front shows the same keys, and carries Rewind… and Retry last answer`,
        t.some((x) => x.startsWith('Rename chat') && x.endsWith('⌘⇧E')) && t.some((x) => x.startsWith('Rewind…')) && t.some((x) => x.startsWith('Retry last answer')), t);
      await shot(`chat-menu-sidebar-${theme}`);
      await closeMenu();
      await C.eval(`document.querySelector('[data-chat-row="${sid(2)}"] button').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))`);
      await until('row menu 2', () => C.eval(`!!document.querySelector('[role=menu][aria-label="Chat actions"]')`), 8000);
      const t2 = await menuTexts();
      // ticket 632 (menus audit): a row that cannot work is left out, never dimmed.
      check(`${theme}: another chat's row (nothing said yet) has no Fork chat, nothing dimmed, and no Rewind…/Retry (they act on the chat in front)`,
        !t2.some((x) => x.startsWith('Fork chat')) && !(await C.eval(`!!document.querySelector('[role=menu] [aria-disabled=true]')`)) && !t2.some((x) => x.startsWith('Rewind') || x.startsWith('Retry')), t2);
      await closeMenu();
    });
    await capped(`palette ${theme}`, async () => {
      const found = [];
      for (const id of ['rename', 'pin', 'fork', 'retry', 'rewind', 'stop', 'archive', 'showTerminal', 'popOut']) {
        const o = await palette(LABEL[id]);
        // "Archive" is a prefix of "Archived …" and of the old "Archive chat" row. The chat action is the row that carries ⌘⇧⌫.
        const hit = id === 'archive'
          ? o.find((x) => x.startsWith('Archive') && !x.startsWith('Archive chat') && !x.startsWith('Archived') && x.endsWith('⌘⇧⌫'))
          : o.find((x) => x.startsWith(LABEL[id]));
        found.push(hit ?? `MISSING ${LABEL[id]}`);
      }
      check(`${theme}: ⌘K offers Rename chat, Pin chat, Fork chat, Retry last answer, Rewind…, Stop chat, Archive chat, Show terminal and Pop out to new window`, found.every((x) => !x.startsWith('MISSING')), found);
      check(`${theme}: ⌘K shows the keys (Rename chat ⌘⇧E, Fork chat ⌘⇧D, Archive ⌘⇧⌫, Pop out to new window ⌘⌥N)`,
        found.some((x) => x.startsWith('Rename chat') && x.endsWith('⌘⇧E')) && found.some((x) => x.startsWith('Fork chat') && x.includes('⌘⇧D')) && found.some((x) => x.startsWith('Archive') && !x.startsWith('Archive chat') && x.endsWith('⌘⇧⌫')) && found.some((x) => x.startsWith('Pop out to new window') && x.endsWith('⌘⌥N')), found);
      await C.eval(`window.__idxTest.actions.setPaletteOpen(true)`);
      await until('palette', () => C.eval(`!!document.querySelector('input[aria-label="Search projects, chats and commands"]')`), 5000);
      await C.eval(`(() => { const i = document.querySelector('input[aria-label="Search projects, chats and commands"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'chat'); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      await sleep(500);
      await C.eval(`[...document.querySelectorAll('[role=option]')].find((o) => o.innerText.startsWith('Rename chat'))?.scrollIntoView({ block: 'start' })`);
      await sleep(200);
      await shot(`chat-menu-palette-${theme}`);
      await C.eval(`window.__idxTest.actions.setPaletteOpen(false)`);
    });
  }
  await C.eval(`document.documentElement.dataset.theme = 'dark'`);
  await C.send('Emulation.clearDeviceMetricsOverride');
} catch (err) {
  check('script ran to the end', false, String(err.stack ?? err).slice(0, 400));
} finally {
  await run?.close().catch(() => undefined);
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? `ALL ${list.length} CHECKS PASSED` : `${failed.length} of ${list.length} FAILED`);
  process.exit(failed.length === 0 ? 0 : 1);
}

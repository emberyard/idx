#!/usr/bin/env node
// Calm sidebar live check (IDX-617): run before a release that touches the sidebar's attention rule, chat order or park, after `pnpm build`.
//
//   node scripts/live/calm-check.mjs [outDir] [--shots]      (pnpm live:calm)
//
// Hidden scratch IDX Dev (fake driver, scratch data dir and HOME, CDP only; never the user's data, Keychain or screen).
// Seeds Rahul's reality: 13 projects, about 120 chats, 45 of them finished and untouched for 1 to 20 days, across several projects (the
// state that showed 45 amber "Waiting" lines and "Your turn 48" on 27 Oct). Then, in the real UI:
//   1. nothing is amber: no Watch line, no Your turn tag or rail, no Needs you rail, no warning-coloured text, the Your turn count is 0;
//   2. clicking 5 chats (and a later activity bump on each, as a resumed CLI does) never changes the order of the rows;
//   3. the project in front is one open row under Projects (listed once); also after switching projects;
//   4. one real blocker (an approval) shows as exactly one amber row in Needs you and one mark on its row: a handful, never dozens;
//   5. Archive chats not used for 7 days archives the old ones (preview count = archived), the lists shrink, Undo brings every one back;
//   6. no sideways scroll, spill or clipped text without hover text at 3840x2160.
// `--shots` (or an outDir) saves 3840x2160 pictures, dark and light, of the seeded state before and after the bulk park.
// Exit 0 only when every check passes.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { CHAT_LIST, SIDEBAR_NAV } from '../../packages/protocol/src/config.ts';
import { hold, hostRpc, launch, log, openAllProjects, rendererFor, results, skipIntro, sleep, until, livePorts } from './lib.mjs';

const args = process.argv.slice(2);
const OUT = args.find((a) => !a.startsWith('--')) ?? mkdtempSync(join(tmpdir(), 'idx-calm-'));
const SHOTS = args.includes('--shots') || args.some((a) => !a.startsWith('--'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-calm-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();
let run;

const NAMES = ['Universal tool', 'synthetic', 'llm-rating-on-videos', 'Build Super Designing Skills', 'Leak & Public Data-Study', 'deep-research anything',
  'yt-metrics', 'Shitu Health', 'website', 'notes', 'billing-service', 'docs', 'outreach'];
const TITLES = ['what we have on this project', 'anuj work', 'LinkedIn outreach progress', 'I have some questions and points', 'Hi', 'universal-work',
  'grok active chats', 'Full Report', 'elevenlabs voices', 'deep research tool from grok', 'dark web browsing talks', 'local data usability', 'data breaches list',
  'Maximum token throughput', 'PCOD symptoms research', 'What we have on stenography'];
const H = 3_600_000;
const D = 24 * H;
const u = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

async function seed() {
  run = await launch(DIR, PORTS);
  const host = await hostRpc(DIR);
  const ids = [];
  for (const n of NAMES) {
    const path = join(DIR, 'projects', n.replace(/[^a-z0-9-]+/gi, '-'));
    mkdirSync(path, { recursive: true });
    ids.push((await host.call('project.create', { path, name: n }).catch(() => host.call('project.create', { path }))).id);
  }
  host.close();
  await run.close();
  run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);
  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const now = Date.now();
  ids.forEach((id, i) => db.prepare('UPDATE projects SET name = ?, last_opened_at = ? WHERE id = ?').run(NAMES[i], now - i * 60_000, id));
  const kinds = ['claude', 'grok', 'gemini', 'claude', 'cursor'];
  const sess = (n, projectId, title, created, last, status) => db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at, pinned, permission_mode, preview)
    VALUES (?, ?, 'personal', ?, ?, ?, ?, ?, ?, ?, 0, NULL, NULL)`).run(u(n), projectId, kinds[n % kinds.length], title, status, `prov-${n}`, created, last, last);
  // IDX-1433: the host archives a chat that never got a message at start (ticket 176, `archiveEmptyChats`), so every seeded chat gets one user message.
  const sessWithMessage = (n, projectId, title, created, last, status) => { sess(n, projectId, title, created, last, status); db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run(`seed-msg-${n}`, u(n), 'user', JSON.stringify([{ type: 'text', text: title }]), created); };
  let n = 1;
  const old = [];
  // 45 finished chats, untouched for 1 to 20 days, spread over the first 8 projects (most in the first two, as on his screen).
  for (let k = 0; k < 45; k++) {
    const p = ids[k < 12 ? 0 : k < 20 ? 4 : k % 8];
    const last = now - (1 + (k % 20)) * D - k * 60_000;
    old.push(u(n));
    sessWithMessage(n++, p, `${TITLES[k % TITLES.length]} ${k + 1}`, last - 2 * H, last, 'done');
  }
  // About 75 more: recent idle chats and older idle ones (nothing waiting), across all 13 projects.
  for (let k = 0; k < 75; k++) {
    const last = now - (k % 5 === 0 ? (2 + (k % 9)) * D : (k + 1) * 20 * 60_000);
    sessWithMessage(n++, ids[k % ids.length], `${TITLES[(k + 5) % TITLES.length]} (${k + 1})`, last - H, last, 'idle');
  }
  db.close();
  return { ids, old, now };
}

const T = (C, expr) => C.eval(`(() => { const s = window.__idxTest; ${expr} })()`);
// IDX-1433: the "This project" section is gone from a main window (IDX-1259 v5 sidebar); the project in front is one open row under Projects, its chats inside it.
let front = null;
const rowsOf = (C) => C.eval(`[...document.querySelectorAll('[data-project-row="${front}"] [data-chat-row]')].map((e) => e.getAttribute('data-chat-row'))`);
/** Everything in the sidebar that reads as "needs you" (amber or a blocker mark). */
const AMBER = `(() => {
  const nav = document.querySelector('nav[aria-label=Sidebar]');
  const visible = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && s.opacity !== '0'; };
  const warnColour = getComputedStyle(document.documentElement).getPropertyValue('--idx-warning-foreground').trim();
  const probe = document.createElement('span'); probe.className = 'text-warning-foreground'; nav.appendChild(probe); const warn = getComputedStyle(probe).color; probe.remove();
  const warmText = [...nav.querySelectorAll('*')].filter((e) => visible(e) && [...e.childNodes].some((x) => x.nodeType === 3 && x.textContent.trim()) && getComputedStyle(e).color === warn).map((e) => e.textContent.trim().slice(0, 40));
  return {
    watchWaiting: [...nav.querySelectorAll('[data-watch-rule=waiting]')].length,
    turnTags: [...nav.querySelectorAll('[data-turn-tag=you] [data-turn-cause-word]')].filter(visible).length,
    rails: [...nav.querySelectorAll('[data-turn-rail]')].length,
    needsYou: [...nav.querySelectorAll('[data-sidebar-section=needs-you] button')].filter((b) => !b.getAttribute('aria-label')?.startsWith('Dismiss')).length,
    yourTurn: Number(nav.querySelector('[data-testid=turn-choice-you]')?.innerText.replace(/\\D+/g, '') || 0),
    warmText, warnColour,
  };
})()`;
const SIDEBAR_AUDIT = `(() => {
  const nav = document.querySelector('nav[aria-label=Sidebar]'); if (!nav) return ['no sidebar'];
  const nr = nav.getBoundingClientRect(); const out = [];
  const name = (e) => e.tagName.toLowerCase() + ' "' + (e.textContent || '').trim().slice(0, 24) + '"';
  for (const e of nav.querySelectorAll('*')) {
    if (e.closest('.sr-only, svg, [aria-hidden=true]')) continue;
    const r = e.getBoundingClientRect(); const s = getComputedStyle(e);
    if (r.width === 0 || r.height === 0 || s.visibility === 'hidden' || s.display === 'none' || s.opacity === '0') continue;
    const clipped = (() => { for (let p = e.parentElement; p && p !== nav; p = p.parentElement) { const ps = getComputedStyle(p); if (/(hidden|clip)/.test(ps.overflowX) && p.getBoundingClientRect().right <= nr.right + 1) return true; } return false; })();
    if (r.right > nr.right + 1 && !clipped && !e.closest('[role=menu]')) out.push('spill ' + name(e));
    const hasText = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (hasText && /(hidden|clip)/.test(s.overflowX) && e.scrollWidth > e.clientWidth + 1) {
      if (s.textOverflow !== 'ellipsis') out.push('clipped ' + name(e));
      else if (!e.closest('[title], [data-kit=truncate], [data-middle-cut], [data-path]') && !e.querySelector('[title]') && !e.getAttribute('aria-description') /* ticket 1191: a kit Truncate / MiddleText / path shows the cut text in the kit tooltip */ && !e.getAttribute('aria-label')) out.push('no hover text ' + name(e));
    }
  }
  const sc = nav.querySelector('.overflow-y-auto'); if (sc && sc.scrollWidth > sc.clientWidth + 1) out.push('sideways scroll');
  return out;
})()`;

try {
  const { ids, old } = await seed();
  front = ids[0];
  run = await launch(DIR, PORTS);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:3840,height:2160})`);
  let C = await rendererFor(PORTS, first.id); 
  await until('app', () => C.eval(`!!window.__idxTest`), 30000);
  await skipIntro(C);
  await openAllProjects(C);
  await T(C, `return s.actions.openChat(${JSON.stringify(ids[0])})`);
  await until('project in front', () => C.eval(`!!document.querySelector('[data-project-row="${ids[0]}"][data-expanded]')`), 20000);
  await until('chats loaded', async () => (await rowsOf(C)).length >= 5, 20000);
  // The observer runs on a timer (15 s) and after store changes: one full tick must stay quiet.
  await hold('no waiting line through one observer tick', async () => {
    const b = await C.eval(AMBER);
    return b.needsYou === 0 && b.turnTags === 0 && b.rails === 0;
  }, 17000, 500);

  const shoot = async (name) => {
    if (!SHOTS) return;
    await C.send('Emulation.setDeviceMetricsOverride', { width: 3840, height: 2160, deviceScaleFactor: 1, mobile: false });
    for (const theme of ['dark', 'light']) {
      await C.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
      await C.eval(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`);
      await sleep(400);
      const full = await C.send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(join(OUT, `${name}-3840-${theme}.png`), Buffer.from(full.data, 'base64'));
      const box = await C.eval(`(() => { const r = document.querySelector('nav[aria-label=Sidebar]').getBoundingClientRect(); const z = 3840 / innerWidth; return { x: 0, y: 0, width: Math.round(r.width * z), height: 2160 }; })()`);
      const side = await C.send('Page.captureScreenshot', { format: 'png', clip: { ...box, scale: 1 } });
      writeFileSync(join(OUT, `${name}-3840-${theme}-sidebar.png`), Buffer.from(side.data, 'base64'));
    }
    await C.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
    await C.eval(`document.documentElement.dataset.theme = 'dark'`);
  };

  // ---------- 1. nothing is amber ----------
  const seen = await T(C, `const st = s.getState(); return { chats: Object.keys(st.sessions).length, done: Object.values(st.sessions).filter((x) => x.status === 'done').length, projects: Object.keys(st.projects).length }`);
  check('seeded his reality: 13 projects, 120 chats, 45 finished', seen.projects >= 13 && seen.chats === 120 && seen.done === 45, seen);
  const a = await C.eval(AMBER);
  check('1 nothing amber: no Watch line, no Needs you tag or rail, no Needs you rail, no warning-coloured text', a.watchWaiting === 0 && a.turnTags === 0 && a.rails === 0 && a.needsYou === 0 && a.warmText.length === 0, a);
  check('1 Needs you is empty (finished replies are not your turn); the Your turn filter and the Watch list are not in the sidebar', a.yourTurn === 0 && !(await C.eval(`!!document.querySelector('[data-turn-filter], [data-watch-list]')`)), a);
  await shoot('calm-seeded');

  // ---------- 2. order never moves ----------
  const before = await rowsOf(C);
  const clicked = before.slice(1, 6);
  for (const id of clicked) {
    await C.eval(`document.querySelector('[data-project-row="${front}"] [data-chat-row="${id}"] > button')?.click()`);
    check(`2 after clicking ${id.slice(-3)} the order is unchanged`, await hold('sidebar order stays', async () => JSON.stringify(await rowsOf(C)) === JSON.stringify(before), 700), { before, after: await rowsOf(C) });
  }
  // A resumed CLI and a new message bump the chat's activity time: still no move, also after the idle re-sort window.
  await T(C, `const st = s.getState(); const ss = { ...st.sessions }; for (const id of ${JSON.stringify(clicked)}) ss[id] = { ...ss[id], lastEventAt: Date.now() + 1000 }; s.setState({ sessions: ss }); return 1`);
  await C.eval(`document.querySelector('nav[aria-label=Sidebar]')?.dispatchEvent(new PointerEvent('pointerleave'))`);
  check('2 activity on the 5 clicked chats (and the idle re-sort) moves no row', await hold('idle re-sort moves nothing', async () => JSON.stringify(await rowsOf(C)) === JSON.stringify(before), 5500), { before, after: await rowsOf(C) });

  // ---------- 3. the project in front shows once ----------
  // IDX-1433: "This project" is retired (IDX-1259 v5 sidebar): the project in front is ONE row under Projects, open with its chats; the others stay one folded line.
  const once = async (pid) => C.eval(`(() => ({ rowsOfIt: document.querySelectorAll('[data-project-row="${pid}"]').length, open: document.querySelector('[data-project-row="${pid}"]')?.hasAttribute('data-expanded') ?? null, chats: document.querySelectorAll('[data-project-row="${pid}"] [data-chat-row]').length }))()`);
  let o = await once(ids[0]);
  check('3 the project in front is one open row under Projects, listed once', o.rowsOfIt === 1 && o.open === true && o.chats > 0, o);
  await T(C, `return s.actions.openChat(${JSON.stringify(ids[4])})`);
  await until('switched', () => C.eval(`document.querySelector('[data-project-row="${ids[4]}"]')?.hasAttribute('data-expanded') === true`), 10000);
  await sleep(600);
  o = await once(ids[4]);
  const back = await once(ids[0]);
  // The old front project keeps whatever fold state it had (the v5 sidebar remembers folds); what matters is that each project is still ONE row.
  check('3 after switching, the new front project is one open row and the old one is still one row', o.rowsOfIt === 1 && o.open === true && back.rowsOfIt === 1, { o, back });
  await T(C, `return s.actions.openChat(${JSON.stringify(ids[0])})`);
  await until('switched back', () => C.eval(`document.querySelector('[data-project-row="${ids[0]}"]')?.hasAttribute('data-expanded') === true`), 10000);

  // ---------- 4. one real blocker = one amber place ----------
  const ask = before[2];
  await T(C, `const st = s.getState(); s.setState({ sessions: { ...st.sessions, ${JSON.stringify(ask)}: { ...st.sessions[${JSON.stringify(ask)}], status: 'needs_you' } }, attention: [{ sessionId: ${JSON.stringify(ask)}, projectId: ${JSON.stringify(ids[0])}, kind: 'permission', since: Date.now() - 300000, summary: 'Run the tests?' }] }); return 1`);
  // The glyph follows the store. After a heavy suite the row can sit off the painted list for a moment; scroll it in and wait on the glyph, not a fixed sleep.
  // IDX-1433: the sidebar's Needs you group is gone (IDX-1221: one Needs you, in the Inbox and the bell); the blocked chat is its ordinary row with the one attention mark.
  const glyphOf = (id) => C.eval(`(() => {
    const row = document.querySelector('nav[aria-label=Sidebar] [data-chat-row="${id}"]');
    row?.scrollIntoView({ block: 'nearest' });
    const g = row?.querySelector('[data-row-mark-kind]')?.getAttribute('data-row-mark-kind'); // sidebar/marks.tsx RowMark: needs | failed | running
    return g === 'needs' || g === 'failed' ? g : null;
  })()`);
  await until('needs-you mark', () => glyphOf(ask), 20000).catch(async (e) => {
    const dbg = await C.eval(`(() => { const st = window.__idxTest.getState(); const s = st.sessions[${JSON.stringify(ask)}]; return JSON.stringify({ status: s?.status, attn: (st.attention ?? []).filter((a) => a.sessionId === ${JSON.stringify(ask)}).length, row: !!document.querySelector('[data-chat-row="${ask}"]') }); })()`);
    throw new Error(`${e.message} ${dbg}`);
  });
  const b = await C.eval(AMBER);
  const dot = await glyphOf(ask);
  const marked = await C.eval(`[...document.querySelectorAll('nav[aria-label=Sidebar] [data-chat-row] [data-row-mark-kind]')].filter((g) => g.dataset.rowMarkKind === 'needs' || g.dataset.rowMarkKind === 'failed').length`);
  check('4 one approval is one mark on its own row, not a tag, rail or Watch line, and nothing else in the sidebar is marked', marked === 1 && b.turnTags === 0 && b.rails === 0 && b.watchWaiting === 0 && !!dot, { ...b, dot, marked });
  await T(C, `const st = s.getState(); s.setState({ attention: [], sessions: { ...st.sessions, ${JSON.stringify(ask)}: { ...st.sessions[${JSON.stringify(ask)}], status: 'done' } } }); return 1`);
  await sleep(800);

  // ---------- 5. bulk archive of old chats ----------
  // IDX-1433: "Put away" and the "N put away" fold were removed (IDX-1221: Archive only). The same menu entry now archives the chats not used for N days
  // (CHAT_LIST.copy.parkBulk, store/putAway.ts archiveMany), with the same preview and an Undo in the toast.
  const bulkRe = new RegExp('^' + CHAT_LIST.copy.parkBulk.replace(/\u2026$/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const openBulk = async () => {
    await C.eval(`document.querySelector('button[aria-label="${SIDEBAR_NAV.copy.listOptions}"]')?.click()`);
    await until('menu', () => C.eval(`!!document.querySelector('[role=menu]')`), 4000);
    await C.eval(`[...document.querySelectorAll('[role=menu] [role=menuitem]')].find((e) => new RegExp(${JSON.stringify(bulkRe.source)}).test(e.innerText.trim()))?.click()`);
    await until('archive dialog', () => C.eval(`!!document.querySelector('[data-park-old]')`), 4000);
  };
  const listedBefore = await C.eval(`document.querySelectorAll('[data-chat-row]').length`);
  await openBulk();
  const preview = Number(await C.eval(`document.querySelector('[data-park-count]')?.dataset.parkCount`));
  const expected = await T(C, `const st = s.getState(); const open = new Set(st.windowProjectIds); return Object.values(st.sessions).filter((x) => open.has(x.projectId) && x.lastEventAt < Date.now() - 7 * 86400000 && x.status !== 'working').length`);
  check('5 the preview counts the chats not used for 7 days in the open projects', preview > 0 && preview === expected, { preview, expected });
  await C.eval(`document.querySelector('[data-park-confirm]')?.click()`);
  await until('archived', async () => (await T(C, `return Object.values(s.getState().sessions).filter((x) => x.archived).length`)) > 0, 8000).catch(() => undefined);
  await sleep(800);
  const archivedIds = await T(C, `return Object.values(s.getState().sessions).filter((x) => x.archived).map((x) => x.id)`);
  const listedArchived = await C.eval(`[...document.querySelectorAll('[data-chat-row]')].map((e) => e.getAttribute('data-chat-row')).filter((id) => ${JSON.stringify(archivedIds)}.includes(id))`);
  check('5 Archive archives exactly the previewed chats and none stays listed', archivedIds.length === preview && listedArchived.length === 0, { archived: archivedIds.length, preview, listedBefore, listedArchived });
  const c = await C.eval(AMBER);
  check('5 still nothing amber after archiving', c.watchWaiting === 0 && c.turnTags === 0 && c.rails === 0 && c.needsYou === 0 && c.warmText.length === 0, c);
  const hostAll = await (async () => { const h = await hostRpc(DIR); try { return (await h.call('session.list', { includeArchived: true })).length; } finally { h.close(); } })();
  check('5 archiving deleted nothing', hostAll === seen.chats, { hostAll, seen: seen.chats });
  await C.eval(`[...document.querySelectorAll('[data-toast-region] button')].find((b) => b.innerText.trim() === 'Undo')?.click()`);
  await sleep(800);
  const after = await T(C, `return Object.values(s.getState().sessions).filter((x) => x.archived).length`);
  check('5 Undo brings every archived chat back, each in its own place', after === 0 && JSON.stringify(await rowsOf(C)) === JSON.stringify(before), { after, rows: (await rowsOf(C)).length });
  // Archive again for the pictures of the calm state.
  await openBulk();
  await C.eval(`document.querySelector('[data-park-confirm]')?.click()`);
  await until('the toast has left', () => C.eval(`![...document.querySelectorAll('[data-toast-region]')].some((r) => /Undo/.test(r.innerText))`), 12000);
  await shoot('calm-parked');

  // ---------- 6. 4K audit ----------
  const bad = await C.eval(SIDEBAR_AUDIT);
  if (bad.length) log('AUDITDBG', await C.eval(`[...document.querySelectorAll('nav[aria-label=Sidebar] button')].filter((b) => /^Archive$/.test(b.textContent.trim())).map((b) => { const r = b.getBoundingClientRect(), n = document.querySelector('nav[aria-label=Sidebar]').getBoundingClientRect(); return JSON.stringify({ r: [r.left, r.right], navRight: n.right, up: b.parentElement.outerHTML.slice(0, 500) }); }).join('||')`));
  check('6 at 3840x2160: no sideways scroll, spill or clipped text without hover text', bad.length === 0, bad.slice(0, 5));
  log(`old finished chats seeded: ${old.length}; shots in ${OUT}`);
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 600));
  if (run) log('app output tail:', run.output().slice(-1500));
} finally {
  if (run) await run.close();
}
writeFileSync(join(OUT, 'calm-check.json'), JSON.stringify(list, null, 2));
const passed = list.filter((r) => r.ok).length;
log(`${passed}/${list.length} passed — results in ${OUT}`);
process.exit(passed === list.length && list.length > 0 ? 0 : 1);

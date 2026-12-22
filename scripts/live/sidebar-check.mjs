#!/usr/bin/env node
// Sidebar navigation live check (tickets 295 to 300): run before a release that touches the sidebar, after `pnpm build`.
//
//   node scripts/live/sidebar-check.mjs [outDir] [--shots-only] [--shots] [--before]      (pnpm live:sidebar)
//
// Hidden scratch IDX Dev (fake driver, scratch data dir and HOME, CDP only; never the user's data, Keychain or screen).
// Seeds a project in front (one pinned chat), three more projects (one pinned), two quick chats, then drives the real UI (IDX-415: the
// sidebar lists only OPEN projects, so the check opens them first; close / reopen / Needs you from a closed project: live:openprojects):
//   sections in order (This project, Open projects, Quick chats) and Needs you only while something waits (a row opens that chat);
//   Other projects as closed lines (status dot, count, time), collapse / expand and Collapse all / Expand all, remembered after a relaunch;
//   reorder by the row menu (Move to top), the keyboard (shift-option-command arrows) and a drag, remembered after a relaunch,
//   nothing archived or deleted; no overflow, clipped text or missing hover text at sidebar widths 200 to 420 and window widths
//   720 to 3840, dark and light; closing a project tab stops that project's idle chats (ticket 299).
// `--shots-only` seeds the same data and only saves before/after pictures (2560x1440, DPR 2, dark and light) for the design page.
// Exit 0 only when every check passes.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { GLOSSARY } from '../../packages/protocol/src/config.ts';
import { TIP_OF, hold, hostRpc, launch, log, rendererFor, results, skipIntro, sleep, until, livePorts } from './lib.mjs';

const args = process.argv.slice(2);
const OUT = args.find((a) => !a.startsWith('--')) ?? join(tmpdir(), 'idx-sidebar-shots');
const SHOTS_ONLY = args.includes('--shots-only') || args.includes('--before');
const BEFORE = args.includes('--before'); // the build before the redesign: same data, picture only
const SHOTS = SHOTS_ONLY || BEFORE || args.includes('--shots');
// IDX-1496: `--label=<name>` names the pictures, `--prefs=<json>` sets window prefs first (e.g. one sidebar part off for a before picture),
// `--sizes=2576x1449x2,1440x900x2` picks the window sizes (width x height x device pixel ratio).
const opt = (k) => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const LABEL = opt('label') ?? (BEFORE ? 'before' : 'after');
const PREFS = opt('prefs');
// IDX-1537: `--sidebar=<px>` sets the sidebar width for the pictures; `--limit` seeds an account at 15% left so the Activity icon shows its dot.
const SIDEBAR_W = opt('sidebar') ? Number(opt('sidebar')) : null;
const SEED_LIMIT = args.includes('--limit');
// IDX-1580: `--quickchats=<n>` seeds n more chats with no project.
const QUICK_N = Number(opt('quickchats') ?? 0);
const SIZES = opt('sizes')?.split(',').map((t) => t.split('x').map(Number));
const DIR = mkdtempSync(join(tmpdir(), 'idx-sidebar-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector']);
const { list, check } = results();
let run;

const u = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const NAMES = ['idx', 'website', 'notes', 'billing-service-with-a-very-long-name-that-must-truncate', 'docs'];
// IDX-382 pictures: a crowded sidebar (30+ projects, 100+ chats) so density and hierarchy are judged at scale.
const EXTRA = SHOTS_ONLY ? Array.from({ length: 30 }, (_, i) => `project-${String(i + 1).padStart(2, '0')}`) : [];
async function seed() {
  if (SEED_LIMIT) { mkdirSync(join(DIR, 'data', 'accounts'), { recursive: true }); const now = Date.now(); writeFileSync(join(DIR, 'data', 'accounts', 'account-meta.json'), JSON.stringify({ personal: { usage: { accountId: 'personal', current: 'seven_day', status: 'allowed', windows: [{ id: 'seven_day', percent: 85, status: 'allowed', resetsAt: now + 3 * 3600_000 }], updatedAt: now } } })); }
  run = await launch(DIR, PORTS, { IDX_LIVE_PROJECT_TABS: '1' }); // IDX-955: kept for 4c; the project tab strip itself is gone (IDX-1259)
  const host = await hostRpc(DIR);
  const ids = [];
  for (const n of [...NAMES, ...EXTRA]) {
    const path = join(DIR, 'projects', n);
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, 'README.md'), '# hi\n');
    ids.push((await host.call('project.create', { path })).id);
  }
  await host.call('project.setPinned', { id: ids[2], pinned: true });
  host.close();
  await run.close();
  run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);
  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const now = Date.now();
  const H = 3_600_000;
  // IDX-1433: a chat with no message is an empty chat and the app archives it at start (IDX-1496); each seeded chat holds one message.
  const sess = (id, projectId, title, ago, pinned = 0, status = 'idle', o = {}) => { const r = sess0(id, projectId, title, ago, pinned, status, o); db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run(`m-${id}`, id, 'user', JSON.stringify([{ type: 'text', text: title }]), now - ago - 500); return r; };
  const sess0 = (id, projectId, title, ago, pinned = 0, status = 'idle', o = {}) => db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at, pinned, permission_mode, preview)
    VALUES (?, ?, 'personal', ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)`).run(id, projectId, o.kind ?? 'claude', title, status, now - ago, now - ago, now - ago, pinned, o.mode ?? null, o.preview ?? null);
  const [alpha, beta, gamma, delta, eps] = ids;
  // IDX-382: a chat in a mode other than its project's (Bypass), a title repeated as its own preview, a Gemini chat, a long title.
  sess('00000000-0000-4000-8000-000000000001', alpha, 'Fix the login redirect', 5 * 60_000, 0, 'idle', { mode: 'bypass', preview: 'The login page sends people back to / instead of where they were' });
  sess('00000000-0000-4000-8000-000000000002', alpha, 'Refactor the session store', 2 * H, 1);
  sess('00000000-0000-4000-8000-000000000003', alpha, 'Write the release notes', 3 * H, 0, 'idle', { preview: 'write the release notes..???' });
  // IDX-474: a Grok and a Cursor chat beside the Claude and Gemini ones, so the CLI identity mark shows in a mixed list.
  sess('00000000-0000-4000-8000-000000000010', alpha, 'Port the parser to Grok', 4 * H, 0, 'idle', { kind: 'grok' });
  sess('00000000-0000-4000-8000-000000000011', alpha, 'Cursor: tidy the settings page copy', 6 * H, 0, 'idle', { kind: 'cursor' });
  sess('00000000-0000-4000-8000-000000000004', alpha, 'Why is the build slow when nothing changed since yesterday afternoon', 26 * H);
  sess('00000000-0000-4000-8000-000000000005', beta, 'Hero copy', 40 * 60_000, 0, 'needs_you');
  sess('00000000-0000-4000-8000-000000000006', beta, 'Pricing page', 5 * H, 0, 'idle', { kind: 'gemini', mode: 'auto', preview: 'Compare the three tiers and suggest a name for the middle one' });
  for (let i = 0; i < EXTRA.length; i++) for (let k = 0; k < 4; k++) sess(u(100 + i * 4 + k), ids[NAMES.length + i], ['Plan the week', 'Fix the flaky test', 'Draft the email', 'What changed here?'][k], (i * 4 + k + 1) * 0.7 * H);
  sess('00000000-0000-4000-8000-000000000007', gamma, 'Meeting summary', 30 * H);
  sess('00000000-0000-4000-8000-000000000008', delta, 'Invoice export', 3 * H);
  sess('00000000-0000-4000-8000-000000000009', eps, 'Changelog', 50 * H);
  db.prepare('UPDATE projects SET last_opened_at = ? WHERE id = ?').run(now - 60_000, alpha);
  for (const [i, q] of [[u(21), 'Name a theme'], [u(22), 'Quick regex question']]) {
    const path = join(DIR, 'sandboxes', i);
    mkdirSync(path, { recursive: true });
    db.prepare(`INSERT INTO projects (id, name, path, kind, created_at, last_opened_at, pinned, archived, auto_named, quick) VALUES (?, ?, ?, 'sandbox', ?, ?, 0, 0, 0, 1)`).run(i, q, path, now - H, now - H);
    sess(u(Number(i.slice(-2)) + 20), i, q, H);
  }
  for (let k = 0; k < QUICK_N; k++) {
    const i = u(5000 + k);
    const path = join(DIR, 'sandboxes', i);
    mkdirSync(path, { recursive: true });
    db.prepare(`INSERT INTO projects (id, name, path, kind, created_at, last_opened_at, pinned, archived, auto_named, quick) VALUES (?, ?, ?, 'sandbox', ?, ?, 0, 0, 0, 1)`).run(i, `Chat ${k + 1}`, path, now - H - k * 60_000, now - H - k * 60_000);
    sess(u(9000 + k), i, `Chat ${k + 1}: ${['Name a theme', 'Quick regex question', 'Why is the build slow', 'Draft the launch email'][k % 4]}`, H + k * 60_000);
  }
  db.close();
  return { alpha, beta, gamma, delta, eps };
}

const open = async () => {
  run = await launch(DIR, PORTS, { IDX_LIVE_PROJECT_TABS: '1' }); // IDX-955: kept for 4c; the project tab strip itself is gone (IDX-1259)
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:900})`); // a hidden window opens small: the sidebar is a drawer there
  const C = await rendererFor(PORTS, first.id);
  await until('sidebar', () => C.eval(`document.querySelectorAll('[data-sidebar-section], [data-project-row]').length >= 1`), 30000)
    .catch(async (e) => { log('page text:', await C.eval('document.body.innerText.slice(0, 500)').catch(() => '?'), 'size', await C.eval('innerWidth + "x" + innerHeight').catch(() => '?')); throw e; });
  await skipIntro(C);
  await C.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => undefined);
  return { first, C };
};
const T = (C, expr) => C.eval(`(() => { const s = window.__idxTest; ${expr} })()`);
const chatsOf = (C, list) => C.eval(`[...document.querySelectorAll('[data-reorder-list]')].filter((e) => e.dataset.reorderList === ${JSON.stringify(list)}).map((e) => e.dataset.reorderId)`);
const sections = (C) => C.eval(`[...document.querySelectorAll('[data-sidebar-section]')].map((e) => e.getAttribute('data-sidebar-section'))`);
const key = (C, k, mods = {}) => C.eval(`(document.activeElement && document.activeElement !== document.body ? document.activeElement : window).dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true, cancelable: true, ...${JSON.stringify(mods)} }))`);
const MOVE = { metaKey: true, altKey: true, shiftKey: true };
/**
 * IDX-1259: the header draws no project tab strip (sidebar shown or hidden), so there is no strip order to read or drag.
 * The open projects are the sidebar's project rows plus the one in front; `openIds` is the window's open projects in order (state).
 */
const openIds = (C) => C.eval(`window.__idxTest.getState().windowProjectIds`);
const setSidebar = (C, open) => C.eval(`(() => { const s = window.__idxTest; if (s.getState().sidebarOpen !== ${open}) s.actions.toggleSidebar(); return s.getState().sidebarOpen; })()`);
const sideIds = (C) => C.eval(`[...document.querySelectorAll('[data-sidebar-section=other-projects] [data-project-row]')].map((e) => e.getAttribute('data-project-row'))`);
const clickText = (C, sel, re) => C.eval(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => new RegExp(${JSON.stringify(re)}, 'i').test((x.getAttribute('aria-label') || x.innerText || '').trim())); e?.click(); return !!e; })()`);

/** The sidebar's own findings: spill past its edge, clipped text without an ellipsis, an ellipsis with no hover text. */
const SIDEBAR_AUDIT = `(() => {
  const nav = document.querySelector('nav[aria-label=Sidebar]'); if (!nav) {
    // Under 1100 the sidebar is the icon rail (never hidden). A narrower window used to keep the list in a drawer.
    if (innerWidth < 1100) return document.querySelector('nav[aria-label="Sidebar (icons)"]') ? [] : ['no icon rail'];
    return ['no sidebar'];
  }
  const nr = nav.getBoundingClientRect(); const out = [];
  const name = (e) => e.tagName.toLowerCase() + (e.getAttribute('aria-label') ? '[' + e.getAttribute('aria-label').slice(0, 24) + ']' : '') + ' "' + (e.textContent || '').trim().slice(0, 20) + '"';
  for (const e of nav.querySelectorAll('*')) {
    if (e.closest('.sr-only, svg, [aria-hidden=true]')) continue;
    const r = e.getBoundingClientRect(); const s = getComputedStyle(e);
    if (r.width === 0 || r.height === 0 || s.visibility === 'hidden' || s.display === 'none') continue;
    if (s.opacity === '0') continue;
    const clipped = (() => { for (let p = e.parentElement; p && p !== nav; p = p.parentElement) { const ps = getComputedStyle(p); if (/(hidden|clip)/.test(ps.overflowX) && p.getBoundingClientRect().right <= nr.right + 1) return true; } return false; })();
    if (r.right > nr.right + 1 && !clipped && !e.closest('[role=menu]')) out.push('spill ' + name(e) + ' +' + Math.round(r.right - nr.right));
    const hasText = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (hasText && /(hidden|clip)/.test(s.overflowX) && e.scrollWidth > e.clientWidth + 1) {
      if (s.textOverflow !== 'ellipsis') out.push('clipped ' + name(e));
      else if (!e.closest('[title], [data-kit=truncate], [data-middle-cut], [data-path]') && !e.querySelector('[title]') && !e.getAttribute('aria-description') /* ticket 1191: a kit Truncate / MiddleText / path shows the cut text in the kit tooltip */ && !e.getAttribute('aria-label')) out.push('no hover text ' + name(e));
    }
  }
  const sc = nav.querySelector('.overflow-y-auto'); if (sc && sc.scrollWidth > sc.clientWidth + 1) out.push('sideways scroll ' + sc.scrollWidth + '>' + sc.clientWidth);
  if (nav.scrollWidth > nav.clientWidth + 1) out.push('nav scrolls sideways');
  return out;
})()`;

try {
  const ids = await seed();
  let { first, C } = await open();
  // IDX-415: the sidebar lists the projects open as tabs; open the seeded ones (the pinned one first in the list), the project in front last.
  for (const id of [ids.gamma, ids.beta, ids.delta, ids.eps, ids.alpha]) { await T(C, `return s.actions.openProject(${JSON.stringify(id)})`); await sleep(250); }
  if (BEFORE) await T(C, `s.actions.setNav({ expanded: [${JSON.stringify(ids.alpha)}] }); return 1`);
  else {
    await until('project row', () => C.eval(`!!document.querySelector('[data-project-row="${ids.alpha}"]')`), 10000); // IDX-1433: no "This project" section in a main window any more
    await T(C, `s.actions.setNav({ otherOpen: true, expanded: [] }); return 1`);
  }
  await C.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await C.eval(`document.documentElement.dataset.theme = 'dark'`);

  const shoot = async (name, w = 2560, h = 1440, dpr = 2) => {
    mkdirSync(OUT, { recursive: true });
    await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}})`);
    await C.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: dpr, mobile: false });
    await sleep(900);
    // Display size zooms the page: CSS px of the nav times (window px / CSS px) is its size on the capture.
    const box = await C.eval(`(() => { const r = document.querySelector('nav[aria-label=Sidebar]').getBoundingClientRect(); const z = ${w} / innerWidth; return { x: 0, y: 0, width: Math.round(r.width * z), height: Math.min(${h}, 1400) }; })()`);
    for (const theme of ['dark', 'light']) {
      await C.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
      await C.eval(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`);
      await sleep(300);
      const shot = await C.send('Page.captureScreenshot', { format: 'png', clip: { ...box, scale: 1 } });
      writeFileSync(join(OUT, `${name}-${theme}.png`), Buffer.from(shot.data, 'base64'));
      const full = await C.send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(join(OUT, `${name}-${theme}-window.png`), Buffer.from(full.data, 'base64'));
    }
    await C.send('Emulation.setDeviceMetricsOverride', { width: 0, height: 0, deviceScaleFactor: 1, mobile: false });
    await C.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
    await C.eval(`document.documentElement.dataset.theme = 'dark'`);
  };

  if (SHOTS_ONLY) {
    // The needs-you state: one chat waiting in another project; one working, one finished, one failed; two projects open in place.
    await T(C, `s.setState({ attention: [{ sessionId: '00000000-0000-4000-8000-000000000005', projectId: ${JSON.stringify(ids.beta)}, kind: 'permission', since: Date.now() - 600000, summary: 'Run npm publish?' }] }); return 1`);
    await T(C, `const st = s.getState(); const set = (id, status) => { const x = st.sessions[id]; return x ? { [id]: { ...x, status } } : {}; };
      s.setState({ sessions: { ...st.sessions, ...set('00000000-0000-4000-8000-000000000001', 'working'), ...set('00000000-0000-4000-8000-000000000003', 'done'), ...set('00000000-0000-4000-8000-000000000008', 'error') } });
      s.actions.setNav({ otherOpen: true, quickOpen: true, expanded: [${JSON.stringify(ids.beta)}, ${JSON.stringify(ids.delta)}] }); return 1`);
    if (PREFS) await C.eval(`window.__idxTest.prefs.getState().update(${PREFS})`);
    if (SIDEBAR_W) await T(C, `s.setState({ sizes: { ...s.getState().sizes, sidebar: ${SIDEBAR_W} } }); return 1`);
    await sleep(800);
    for (const [w, h, dpr] of SIZES ?? [[2560, 1440, 2], [3840, 2160, 1], [5120, 2880, 1], [1440, 900, 2], [1280, 800, 2]]) await shoot(`${LABEL}-${w}`, w, h, dpr);
    log(`shots in ${OUT}`);
  } else {
    // 1. sections
    await C.eval(`window.__idxTest.prefs.getState().update({ chatListPerProject: 10 })`); // IDX-1593: the list caps at 4 rows now; the seed has more
    // IDX-1433: design v5 has no Needs you section and no "This project" section in a main window: ticket 1728: a pinned chat stays in its project, first in its list (no Pinned group); Projects (every open project, the one in front included), then Chats.
    // ticket 1563: one column, no switch: Needs you only while a chat waits, then the Chats section, then the Projects section (each folds, remembered).
    check('no Chats | Projects switch', await C.eval(`!document.querySelector('[data-testid=sidebar-switch], [data-testid=sidebar-switch-chats], [data-testid=sidebar-switch-projects]')`), null);
    check('One column: Projects, then Chats without a project (no Pinned group, no This project section; ticket 1746)', JSON.stringify((await sections(C)).filter((x) => x !== 'needs-you')) === JSON.stringify(['other-projects', 'quick-chats']), await sections(C));
    check('Chats: the chats with no project in one list under a folding header with + and a menu (All chats is its first entry)', await C.eval(`!!document.querySelector('[data-section-id=chats] [data-section-toggle]') && !!document.querySelector('[data-section-id=chats] [data-testid=chats-head-menu]') && document.querySelectorAll('[data-sidebar-section=quick-chats] [data-quick-chat]').length >= 1`), await sections(C));
    // Each section folds and remembers; folding Projects lets Chats fill the column, and the folded header is one line.
    await C.eval(`document.querySelector('[data-section-toggle=projects]')?.click()`);
    await until('projects folded', () => C.eval(`document.querySelector('[data-section-toggle=projects]')?.getAttribute('aria-expanded') === 'false'`), 4000).catch(() => null);
    await until('project rows hidden', () => C.eval(`![...document.querySelectorAll('[data-sidebar-section=other-projects] [data-project-row]')].some((e) => e.getBoundingClientRect().height > 0)`), 4000).catch(() => null); // IDX-1593: the fold animates
    check('Projects folded: one header line, Chats still listed', await C.eval(`document.querySelector('[data-section-toggle=projects]')?.getAttribute('aria-expanded') === 'false' && ![...document.querySelectorAll('[data-sidebar-section=other-projects] [data-project-row]')].some((e) => e.getBoundingClientRect().height > 0) && /* IDX-1593: a folded section keeps its rows in the page, hidden */ document.querySelectorAll('[data-sidebar-section=quick-chats] [data-quick-chat]').length >= 1`), await C.eval(`({ exp: document.querySelector('[data-section-toggle=projects]')?.getAttribute('aria-expanded'), rows: document.querySelectorAll('[data-sidebar-section=other-projects] [data-project-row]').length, quick: document.querySelectorAll('[data-sidebar-section=quick-chats] [data-quick-chat]').length, sections: [...document.querySelectorAll('[data-sidebar-section]')].map((e) => e.getAttribute('data-sidebar-section')) })`));
    await C.eval(`document.querySelector('[data-section-toggle=projects]')?.click()`);
    await until('projects open', () => C.eval(`document.querySelector('[data-section-toggle=projects]')?.getAttribute('aria-expanded') === 'true'`), 4000).catch(() => null);
    await T(C, `s.actions.toggleExpanded(${JSON.stringify(ids.alpha)}, true); return 1`);
    await until('alpha chats listed', () => C.eval(`!!document.querySelector('[data-project-row="${ids.alpha}"] [data-chat-row]')`), 5000).catch(() => undefined);
    // ticket 1650: only a pinned row is placed by hand (it carries the reorder list); the others follow latest activity.
    const listedNow = await C.eval(`[...document.querySelectorAll('[data-project-row="${ids.alpha}"] [data-chat-row]')].map((e) => ({ id: e.getAttribute('data-chat-row').slice(-3), list: e.getAttribute('data-reorder-list') }))`);
    check('the pinned chat is the first row of its project (no Pinned group); the other chats follow, newest first', JSON.stringify(listedNow.map((r) => r.id)) === '["002","001","003","010","011"]' /* ticket 1571: the chat idle for 26 h is tucked away */ && listedNow[0].list === `chats:${ids.alpha}:pinned` && listedNow.slice(1).every((r) => r.list === null) && !(await C.eval(`!!document.querySelector('[data-sidebar-section=pinned]')`)), listedNow);
    const others = await C.eval(`[...document.querySelectorAll('[data-sidebar-section=other-projects] [data-project-row]')].map((e) => e.getAttribute('data-project-row'))`);
    check('Projects: every open project (the one in front too), the pinned one first, all folded but the one in front', others.length >= 4 && others[0] === ids.gamma && others.includes(ids.alpha) && (await C.eval(`[...document.querySelectorAll('[data-project-row][data-expanded]')].every((e) => e.getAttribute('data-project-row') === ${JSON.stringify(ids.alpha)})`)), others);
    // IDX-382 / IDX-1496: a folded line is the project's name + its latest activity (a <time>) or one labelled mark while something happens.
    const line = await C.eval(`(() => { const e = document.querySelector('[data-project-row="${ids.delta}"]'); const t = e?.querySelector('[data-project-age] time'); const m = e?.querySelector('[data-row-mark-kind]'); return { age: t ? t.getAttribute('datetime') : null, mark: m ? m.getAttribute('aria-label') : null, desc: e?.querySelector('[data-project-open]')?.getAttribute('aria-description') ?? '' }; })()`);
    check('a folded project line shows when it was last active (a time), and a mark only with a label', Number.isFinite(Date.parse(line.age ?? '')) && (line.mark === null || line.mark.length > 0) && line.desc.length > 0, line);
    // IDX-612: no drag grip on any project row (the whole row drags); the icon is visible and has no hover-swap class.
    const grip = await C.eval(`(() => { const rows = [...document.querySelectorAll('[data-project-row]')]; return { rows: rows.length, grips: document.querySelectorAll('nav[aria-label=Sidebar] [data-grip]').length, swap: rows.filter((r) => /group-hover:(in)?visible/.test(r.querySelector('[data-project-open]')?.innerHTML ?? '')).length }; })()`);
    check('IDX-612 no drag grip on project rows and the icon never swaps on hover', grip.rows >= 3 && grip.grips === 0 && grip.swap === 0, grip);

    // 1b. IDX-382 visual language rules on the real sidebar: every chat row starts with a labelled status glyph; no meta line repeats its
    // title; a mode badge only on a chat whose mode differs from its project's (the seeded Bypass chat), never "Mode:" text; one "New chat"
    // line (This project), other projects only a hover "+"; every section header in the one style; every time says what it counts.
    // IDX-617: the second line is off by default (Settings ▸ Sidebar); turn it on so the no-repeat rule is really exercised.
    await C.eval(`window.__idxTest.prefs.getState().update({ sidebarItems: { rowMeta: true } })`); await sleep(400);
    const rules = await C.eval(`(() => {
      const nav = document.querySelector('nav[aria-label=Sidebar]');
      const rows = [...nav.querySelectorAll('[data-chat-row] button[data-roving=chat], [data-quick-chat] button[data-roving=chat]')];
      const words = (t) => t.toLowerCase().replace(/…$/, '').split(/[^\\p{L}\\p{N}]+/u).filter(Boolean).join(' ');
      return {
        rows: rows.length,
        // IDX-1259 (#1137, DESIGN-V3 §2): ticket 1756: the state mark sits at the right ([data-row-meta] [data-r2]); an idle row has no mark and keeps an empty slot; the agent mark leads.
        glyphFirst: rows.every((b) => { const row = b.closest('[data-chat-row], [data-quick-chat]') ?? b; const mark = row.querySelector('[data-row-meta] [data-r2]'); const g = mark?.querySelector('[role=img]'); if (mark && !g) return true; return mark ? !!g && !!(g.getAttribute('aria-label') || g.getAttribute('title')) : true; }),
        repeats: rows.filter((b) => { const t = b.querySelector('span.truncate')?.textContent ?? ''; const p = b.querySelector('[data-preview]')?.textContent ?? ''; return p && t && (words(p).startsWith(words(t)) || words(t).startsWith(words(p))); }).length,
        badges: [...nav.querySelectorAll('[data-mode-badge]')].map((e) => e.closest('[data-chat-row]')?.getAttribute('data-chat-row') ?? e.closest('[data-project-row]')?.getAttribute('data-project-row') ?? 'other'),
        modeText: /Mode:/.test(nav.innerText),
        newChatLines: [...nav.querySelectorAll('[data-new-chat-in]')].filter((e) => e.getBoundingClientRect().height > 0).length,
        // ticket 1757 / 1563: a section header is a shelf name ([data-shelf-label]).
        headerCount: nav.querySelectorAll('[data-section-head] [data-shelf-label]').length,
        headers: [...new Set([...nav.querySelectorAll('[data-section-head] [data-shelf-label]')].map((e) => getComputedStyle(e).fontSize + getComputedStyle(e).fontWeight + getComputedStyle(e).textTransform))].length,
        ages: [...nav.querySelectorAll('[data-age]')].every((e) => /^(Last activity|Waiting since): /.test(e.getAttribute('aria-label') ?? '')),
      };
    })()`);
    check('IDX-382 every chat row mark (right edge) is a labelled status glyph; an idle row has none', rules.rows >= 4 && rules.glyphFirst, rules);
    check('IDX-382 no row repeats its title as its preview (second line on)', rules.repeats === 0 && rules.rows > 0, rules);
    await C.eval(`window.__idxTest.prefs.getState().update({ sidebarItems: {} })`);
    check('ticket 1756 no chat row carries a mode badge (the hover text names the mode), and no "Mode:" text', rules.badges.every((b) => !/^0{8}-0{4}-4000-8000-/.test(b)) && !rules.modeText, rules);
    check('IDX-790 no per-project New chat row while the project has chats; every section header in one style; every time says what it counts', rules.newChatLines === 0 && rules.headerCount >= 2 && rules.headers === 1 && rules.ages, rules);

    // 2. A waiting chat is counted on the attention bell and is a row with the needs mark under its own project (IDX-1433: the Needs you section and its rows are gone; the project list and the Inbox icon's count carry it).
    const waitId = '00000000-0000-4000-8000-000000000005';
    await T(C, `s.setState({ attention: [{ sessionId: ${JSON.stringify(waitId)}, projectId: ${JSON.stringify(ids.beta)}, kind: 'permission', since: Date.now() - 600000, summary: 'Run npm publish?' }] }); return 1`);
    await T(C, `s.actions.toggleExpanded(${JSON.stringify(ids.beta)}, true); return 1`);
    check('a waiting chat is counted on the sidebar Inbox icon and is a row with the needs mark under its own project (no Needs you section)', await until('counted', async () => {
      const bellCount = await C.eval(`document.querySelector('[data-testid=nav-inbox] [data-nav-count]')?.getAttribute('data-nav-count') ?? ''`);
      // IDX-1593: ticket 1563 brought the Needs you section back (only while a chat waits): the chat is a row there (and under its project when that project is open).
      const mark = await C.eval(`document.querySelector('[data-chat-row="${waitId}"] [data-row-mark-kind=needs]')?.getAttribute('aria-label') ?? ''`);
      const section = (await sections(C)).includes('needs-you');
      return bellCount === '1' && mark && section ? true : null;
    }, 5000).catch(() => false));
    await T(C, `return s.actions.openChat(${JSON.stringify(ids.beta)}, ${JSON.stringify(waitId)}).then(() => 1)`);
    check('opening that chat brings its project to the front', await until('open', () => T(C, `return s.getState().activeProjectId === ${JSON.stringify(ids.beta)}`), 8000).catch(() => false));
    await T(C, `const st = s.getState(); const x = st.sessions[${JSON.stringify(waitId)}]; s.setState({ attention: [], sessions: { ...st.sessions, [${JSON.stringify(waitId)}]: { ...x, status: 'idle' } } }); return 1`);
    check('the count goes away when nothing waits', await until('gone', async () => {
      const bellCount = await C.eval(`document.querySelector('[data-testid=nav-inbox] [data-nav-count]')?.getAttribute('data-nav-count') ?? ''`);
      const mark = await C.eval(`!!document.querySelector('[data-chat-row="${waitId}"] [data-row-mark-kind=needs]')`);
      return bellCount === '' && !mark ? true : null;
    }, 5000).catch(() => false));
    await T(C, `return s.actions.openProject(${JSON.stringify(ids.alpha)})`);
    await until('alpha in front again', () => T(C, `return s.getState().activeProjectId === ${JSON.stringify(ids.alpha)}`), 8000);

    // 3. collapse / expand, remembered
    // IDX-1433: the Projects header is a link to the Projects page (design v5), so the old fold of the whole section and its relaunch checks are retired; per-project folds, Expand all and Collapse all below cover the same ground.
    await clickText(C, 'button', '^Project list options$');
    await until('menu', () => C.eval(`!!document.querySelector('[role=menuitem]')`), 3000);
    await clickText(C, '[role=menuitem]', '^Expand all');
    check('Expand all opens every project\'s chats in place', await until('all open', () => C.eval(`document.querySelectorAll('[data-project-row][data-expanded]').length >= 3`), 4000).catch(() => false));
    await clickText(C, 'button', '^Project list options$');
    await until('menu2', () => C.eval(`!!document.querySelector('[role=menuitem]')`), 3000);
    await clickText(C, '[role=menuitem]', '^Collapse all');
    check('Collapse all closes them', await until('all shut', () => C.eval(`!document.querySelector('[data-project-row][data-expanded]')`), 4000).catch(() => false));
    // IDX-1433: Recents (the chats with no project) is a plain list with no fold button any more, so the by-hand open step is retired.
    await sleep(900);

    // 4. reorder: menu, keyboard, drag
    // IDX-1433: Collapse all folded every project, and a folded project draws no chat rows; open the front project again for the row checks.
    await T(C, `s.actions.toggleExpanded(${JSON.stringify(ids.alpha)}, true); return 1`);
    await until('alpha chat rows', () => C.eval(`!!document.querySelector('[data-project-row="${ids.alpha}"] [data-chat-row]')`), 5000);
    // ticket 1650: Pin is the only hand control. An unpinned row offers no Move rows; three pinned rows are moved by menu, keys and drag.
    const paletteRows = () => C.eval(`[...document.querySelectorAll('[role=option]')].map((e) => e.innerText.replace(/\\s+/g, ' '))`);
    const allActions = async (id) => {
      await C.eval(`document.querySelector('[data-chat-row="${id}"] button[aria-label="Chat actions"]')?.click()`);
      await sleep(300);
      // IDX-1600: the row menu is the short one and ends in All actions...; Move to top / up / down are rows of the palette it opens.
      await clickText(C, '[role=menuitem]', '^All actions');
      await until('row palette', async () => (await paletteRows()).length > 0, 4000);
    };
    const chat = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    await allActions(chat(3));
    const unpinnedRows = await paletteRows();
    check('an unpinned chat offers no Move to top / up / down', unpinnedRows.length > 0 && !unpinnedRows.some((x) => /^Move (to top|up|down)/.test(x)), unpinnedRows.slice(0, 40));
    await T(C, `s.actions.setPaletteOpen(false); return 1`);
    await T(C, `return s.actions.setPinned(${JSON.stringify(chat(3))}, true).then(() => s.actions.setPinned(${JSON.stringify(chat(4))}, true)).then(() => 1)`);
    const pinned = () => chatsOf(C, `chats:${ids.alpha}:pinned`);
    const before = await until('three pinned', async () => { const o = await pinned(); return o.length === 3 ? o : null; }, 5000);
    await sleep(900);
    const target = before[1]; // the middle one: all three moves are possible (a move that would do nothing is left out of the palette)
    await allActions(target);
    check('the row menu ends in All actions..., which lists Move to top / up / down for a pinned chat', await C.eval(`(() => { const t = [...document.querySelectorAll('[role=option]')].map((e) => e.innerText.replace(/\\s+/g, ' ')); return t.some((x) => /^Move to top/.test(x)) && t.some((x) => /^Move up/.test(x)) && t.some((x) => /^Move down/.test(x)); })()`), await paletteRows());
    await clickText(C, '[role=option]', '^Move to top');
    const afterTop = await until('moved', async () => { const o = await pinned(); return o[0] === target ? o : null; }, 4000).catch(() => null);
    check('Move to top puts the chat first and the others keep their order', JSON.stringify(afterTop) === JSON.stringify([target, ...before.filter((x) => x !== target)]), { before, afterTop });
    const up = afterTop[2];
    await C.eval(`document.querySelector('[data-chat-row="${up}"] button').focus()`);
    await key(C, 'ArrowUp', MOVE);
    const afterKey = await pinned();
    check('shift-option-command-up moves the focused row up one place and keeps focus on it', afterKey.indexOf(up) === 1 && (await C.eval(`document.activeElement?.closest('[data-chat-row]')?.getAttribute('data-chat-row')`)) === up, afterKey);
    const [dragId, ontoId] = afterKey;
    await C.eval(`(() => {
      const from = document.querySelector('[data-chat-row="${dragId}"]'); const onto = document.querySelector('[data-chat-row="${ontoId}"]');
      const dt = new DataTransfer();
      from.querySelector('button').dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt, screenX: 1000, screenY: 500 }));
      from.querySelector('button').dispatchEvent(new DragEvent('drag', { bubbles: true, dataTransfer: dt, screenX: 1040, screenY: 540 })); // IDX-600/603: 40 px of travel is past clickSlopPx (12): a drag, not a click
      const b = onto.getBoundingClientRect();
      onto.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, clientY: b.bottom - 2, dataTransfer: dt }));
      onto.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, clientY: b.bottom - 2, dataTransfer: dt }));
      from.querySelector('button').dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: dt, screenX: 1040, screenY: 540 }));
    })()`);
    const afterDrag = await until('dragged', async () => { const o = await pinned(); return o.indexOf(dragId) > o.indexOf(ontoId) ? o : null; }, 4000).catch(() => null);
    check('dragging a chat onto the lower half of another puts it after it', !!afterDrag, afterDrag);
    const all = await C.eval(`window.__idxTest.getState().sessions`);
    check('reordering archived and deleted nothing', Object.values(all).filter((x) => /^[0]{8}-0000-4000-8000-0{11}[1-9]$/.test(x.id)).every((x) => !x.archived));
    // 4b. Previous Chat / Next Chat (option-command up / down) walk the rows of the front project exactly as listed, in the order you set (ticket 339)
    const listed = () => C.eval(`[...document.querySelectorAll('[data-project-row="${ids.alpha}"] [data-chat-row]')].map((e) => e.dataset.chatRow)`);
    const inFront = () => C.eval(`(() => { const s = window.__idxTest.getState(); return s.activeSessionByProject[s.activeProjectId] ?? null; })()`);
    const rowsNow = await listed();
    if (rowsNow.length >= 3) {
      await C.eval(`document.querySelector('[data-project-row="${ids.alpha}"] [data-chat-row="${rowsNow[0]}"] button').click()`);
      await until('first row in front', async () => (await inFront()) === rowsNow[0], 4000).catch(() => null);
      const NAV = { metaKey: true, altKey: true };
      await key(C, 'ArrowDown', NAV);
      await sleep(300);
      const second = await inFront();
      await key(C, 'ArrowDown', NAV);
      await sleep(300);
      const third = await inFront();
      await key(C, 'ArrowUp', NAV);
      await sleep(300);
      const back = await inFront();
      check('4b Next Chat goes to the row below in the front project, in the order shown (pinned, then recent, your own order)', second === rowsNow[1] && third === rowsNow[2] && back === rowsNow[1], { rows: rowsNow, second, third, back });
    } else check('4b the front project lists at least three chats to walk', false, rowsNow);

    // 4c. one project order in the sidebar (IDX-383; IDX-1259: the tab strip is gone): drag a row, the order follows, remembered after a relaunch
    for (const id of [ids.beta, ids.delta, ids.eps, ids.alpha]) { await T(C, `return s.actions.openProject(${JSON.stringify(id)})`); await sleep(300); }
    await until('open projects', async () => (await openIds(C)).length >= 3, 8000).catch(() => null);
    const noTabsOpen = await C.eval(`!document.querySelector('header [data-strip-tab]')`);
    await setSidebar(C, false);
    await sleep(500);
    const noTabsHidden = await C.eval(`!document.querySelector('header [data-strip-tab]')`);
    await setSidebar(C, true);
    await until('sidebar back', () => C.eval(`!!document.querySelector('[data-sidebar-section]')`), 6000).catch(() => null);
    check('4c the header draws no project tab strip, with the sidebar shown or hidden (IDX-1259)', noTabsOpen && noTabsHidden);
    const dragProject = (fromId, ontoId) => C.eval(`(() => {
      const from = document.querySelector('[data-project-row="${fromId}"] [data-project-open]'); const onto = document.querySelector('[data-reorder-id="${ontoId}"]');
      if (!from || !onto) return false;
      const dt = new DataTransfer();
      from.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt, screenX: 1000, screenY: 500 }));
      from.dispatchEvent(new DragEvent('drag', { bubbles: true, dataTransfer: dt, screenX: 1040, screenY: 540 })); // IDX-600/603: 40 px of travel is past clickSlopPx (12): a drag, not a click
      const b = onto.getBoundingClientRect(); const y = b.top + 2;
      onto.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, clientY: y, dataTransfer: dt }));
      onto.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, clientY: y, dataTransfer: dt }));
      from.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: dt, screenX: 1040, screenY: 540 }));
      return true;
    })()`);
    // Drag within the projects that are open and listed in Other projects.
    const both = async () => { const st = await openIds(C); return (await sideIds(C)).filter((id) => st.includes(id) && id !== ids.gamma); };
    const sideP0 = await both();
    const lastP = sideP0[sideP0.length - 1];
    const dragged = sideP0.length >= 2 && await dragProject(lastP, sideP0[0]);
    const sideP1 = await until('project dragged', async () => { const o = await sideIds(C); return o.indexOf(lastP) < o.indexOf(sideP0[0]) ? o : null; }, 4000).catch(() => null);
    check('4c dragging a project in Open projects puts it where it was dropped', !!dragged && !!sideP1, { before: sideP0, after: await sideIds(C), open: await openIds(C) });
    // 4d. (IDX-600/603) a press that wobbles under clickSlopPx (12 screen px) is a click: the project comes to the front and NOTHING is reordered, even if the drop lands on another row.
    // IDX-1259: this used to press a strip tab; it is the sidebar project row now.
    {
      const order0 = await sideIds(C);
      const front0 = await T(C, `return s.getState().activeProjectId`);
      const target = order0.find((id) => id !== front0 && id !== ids.gamma) ?? order0.find((id) => id !== front0);
      const other = order0.find((id) => id !== target);
      const wasOpen = await C.eval(`document.querySelector('[data-project-row="${target}"]')?.hasAttribute('data-expanded') ?? false`);
      await C.eval(`(() => {
        const from = document.querySelector('[data-project-row="${target}"] [data-project-open]'); const onto = document.querySelector('[data-reorder-id="${other}"]');
        if (!from || !onto) return false;
        const dt = new DataTransfer(); dt.setData('application/x-idx-project', '${target}');
        from.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt, screenX: 1000, screenY: 500 }));
        from.dispatchEvent(new DragEvent('drag', { bubbles: true, dataTransfer: dt, screenX: 1005, screenY: 503 })); // 5.8 px: under the 12 px slop
        const b = onto.getBoundingClientRect();
        onto.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, clientY: b.top + 2, dataTransfer: dt }));
        onto.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, clientY: b.top + 2, dataTransfer: dt }));
        from.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: dt, screenX: 1005, screenY: 503 }));
        return true;
      })()`);
      // IDX-1433: a press on a project row is the fold toggle (design v5: "click to show or hide its chats"), so a wobbling press must still toggle it.
      const fronted = await until('wobble click', () => C.eval(`document.querySelector('[data-project-row="${target}"]')?.hasAttribute('data-expanded') !== ${wasOpen}`), 4000).catch(() => false);
      check('4d a project row press that wobbles under 12 px still activates it (it is a click: the fold toggles)', !!fronted, { target, wasOpen, now: await C.eval(`document.querySelector('[data-project-row="${target}"]')?.hasAttribute('data-expanded')`) });
      await until('sidebar settled', () => C.eval(`!!document.querySelector('[data-sidebar-section]')`), 6000).catch(() => null);
      const order1 = (await sideIds(C)).filter((id) => order0.includes(id));
      check('4d ... and the project order is untouched', JSON.stringify(order1) === JSON.stringify(order0.filter((id) => order1.includes(id))), { before: order0, after: order1 });
    }
    const orderBefore = { side: await sideIds(C) };

    const sideBefore = afterDrag;

    // 5. widths: sidebar 200 to 420 in windows 720 to 3840, dark and light
    for (const theme of ['dark', 'light']) {
      await C.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
      await C.eval(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`);
      await T(C, `s.setState({ attention: [{ sessionId: '00000000-0000-4000-8000-000000000005', projectId: ${JSON.stringify(ids.beta)}, kind: 'permission', since: Date.now() - 600000, summary: 'A long question that has to be cut off somewhere sensible' }] }); return 1`);
      const bad = [];
      for (const [w, h] of [[720, 480], [1080, 720], [1440, 900], [2560, 1440], [3840, 2160]]) {
        await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}})`);
        await sleep(600);
        for (const sw of w < 900 ? [0] : [200, 260, 320, 420]) {
          if (sw) await T(C, `s.setState({ sizes: { ...s.getState().sizes, sidebar: ${sw} } }); return 1`);
          await sleep(250);
          const f = await C.eval(SIDEBAR_AUDIT);
          if (f.length) bad.push({ theme, w, sw, f: f.slice(0, 4) });
        }
      }
      check(`${theme}: no sideways scroll, spill, clipped text or missing hover text at 720 to 3840 wide, sidebar 200 to 420`, bad.length === 0, bad.slice(0, 3));
    }
    await T(C, `s.setState({ attention: [] }); return 1`);
    await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:900})`);
    await C.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
    await C.eval(`document.documentElement.dataset.theme = 'dark'`);

    // 6. remembered after a relaunch (the window's layout). The save is debounced; the wait is the assertion that the order holds.
    await hold('order holds until the window saves it', async () => JSON.stringify(await T(C, `return s.getState().nav.order.chats[${JSON.stringify(ids.alpha)}] ?? []`)) === JSON.stringify(sideBefore), 1500);
    await C.eval(`window.dispatchEvent(new Event('pagehide'))`);
    await run.close(); run = undefined;
    await until('port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);
    ({ first, C } = await open());
    await until('projects back', () => C.eval(`!!document.querySelector('[data-project-row]')`), 15000).catch(() => undefined);
    const restored = await T(C, `return s.getState().nav.order.chats[${JSON.stringify(ids.alpha)}] ?? []`);
    await T(C, `s.actions.toggleExpanded(${JSON.stringify(ids.alpha)}, true); return 1`);
    const restoredRows = await until('pinned rows back', async () => { const o = await chatsOf(C, `chats:${ids.alpha}:pinned`); return o.length === 3 ? o : null; }, 8000).catch(() => null);
    check('after a relaunch the manual order is still there', JSON.stringify(restored) === JSON.stringify(sideBefore) && JSON.stringify(restoredRows) === JSON.stringify(sideBefore), { sideBefore, restored, restoredRows });
    // IDX-1433: wait for every project that was open (the window restores them one by one; three were enough while the tab strip existed).
    await until('projects back', async () => (await sideIds(C)).length >= orderBefore.side.length, 15000).catch(() => null);
    const orderAfter = { side: await sideIds(C) };
    // IDX-1433: a drag that ends outside the window pops the project out into its own window (main reads the real cursor, which is wherever the machine's pointer is during a run), so that project is in another window after the relaunch; the order of the projects that stay in this window is what must be remembered.
    const keptBefore = orderBefore.side.filter((id) => orderAfter.side.includes(id));
    check('4c after a relaunch the project order in the sidebar is still there', keptBefore.length >= 4 && JSON.stringify(orderAfter.side) === JSON.stringify(keptBefore), { orderBefore, orderAfter });
    check('after a relaunch the Chats section still lists the chats with no project', await until('chats section', () => C.eval(`document.querySelectorAll('[data-sidebar-section=quick-chats] [data-quick-chat]').length >= 2`), 4000).then(() => true, () => false));
    // IDX-1433: the fold-of-the-whole-Projects-section save and relaunch checks are retired with the fold itself (see section 3).

    // 7. closing a project tab stops its idle chats (ticket 299); the thread stays
    const host = await hostRpc(DIR);
    // IDX-1433: there is no project tab to close any more, so nothing stops the chats opened above by itself; project.releaseIdle is what closing a project calls, so it is called for every open project, then nothing may still run.
    await host.call('project.releaseIdle', { projectIds: [ids.alpha, ids.beta, ids.gamma, ids.delta, ids.eps] });
    await until('idle chats released', async () => (await host.call('session.liveIds', {})).length === 0, 8000).catch(() => null);
    check('closing: the chat is in the list, not archived, nothing running', (await host.call('session.list', { includeArchived: true })).every((x) => !x.archived) && (await host.call('session.liveIds', {})).length === 0, await host.call('session.liveIds', {}));
    check('the host answers project.releaseIdle (idle chats of closed tabs)', (await host.call('project.releaseIdle', { projectIds: [ids.alpha] })).stopped === 0);
    host.close();
    if (SHOTS) await shoot('after');
  }
} catch (err) {
  check('script ran to the end', false, String(err.stack ?? err).slice(0, 600));
} finally {
  await run?.close().catch(() => undefined);
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? `ALL ${list.length} CHECKS PASSED` : `${failed.length} of ${list.length} FAILED`);
  process.exit(failed.length === 0 ? 0 : 1);
}

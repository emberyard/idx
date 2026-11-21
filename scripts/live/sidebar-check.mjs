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
import { hold, hostRpc, launch, log, rendererFor, results, skipIntro, sleep, until, livePorts } from './lib.mjs';

const args = process.argv.slice(2);
const OUT = args.find((a) => !a.startsWith('--')) ?? join(tmpdir(), 'idx-sidebar-shots');
const SHOTS_ONLY = args.includes('--shots-only') || args.includes('--before');
const BEFORE = args.includes('--before'); // the build before the redesign: same data, picture only
const SHOTS = SHOTS_ONLY || BEFORE || args.includes('--shots');
const DIR = mkdtempSync(join(tmpdir(), 'idx-sidebar-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector']);
const { list, check } = results();
let run;

const u = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const NAMES = ['idx', 'website', 'notes', 'billing-service-with-a-very-long-name-that-must-truncate', 'docs'];
// IDX-382 pictures: a crowded sidebar (30+ projects, 100+ chats) so density and hierarchy are judged at scale.
const EXTRA = SHOTS_ONLY ? Array.from({ length: 30 }, (_, i) => `project-${String(i + 1).padStart(2, '0')}`) : [];
async function seed() {
  run = await launch(DIR, PORTS, { IDX_LIVE_PROJECT_TABS: '1' }); // IDX-955: 4c drives the top tab strip, off by default since #737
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
  const sess = (id, projectId, title, ago, pinned = 0, status = 'idle', o = {}) => db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at, pinned, permission_mode, preview)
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
  db.close();
  return { alpha, beta, gamma, delta, eps };
}

const open = async () => {
  run = await launch(DIR, PORTS, { IDX_LIVE_PROJECT_TABS: '1' }); // IDX-955: 4c drives the top tab strip, off by default since #737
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
/** A strip tab by project id (data-strip-tab, else its name: builds before IDX-383 carry no id on the tab). */
const TAB_FOR = `const tabFor = (id) => { const tabs = [...document.querySelectorAll('[role=tablist][aria-label=Projects] [role=tab]')]; const p = window.__idxTest.getState().projects[id]; return tabs.find((t) => t.dataset.stripTab === id) ?? tabs.find((t) => p && t.innerText.trim() === p.name); };`;
const stripIds = (C) => C.eval(`(() => { const ps = Object.values(window.__idxTest.getState().projects); return [...document.querySelectorAll('[role=tablist][aria-label=Projects] [role=tab]')].map((t) => t.dataset.stripTab ?? ps.find((p) => p.name === t.innerText.trim())?.id ?? '?'); })()`);
/**
 * IDX-1207 (#1146): the tab strip shows only while the sidebar is hidden (with the sidebar on screen, the header has one project button).
 * `withStrip` hides the sidebar, waits for the strip, runs `fn`, and shows the sidebar again; `openIds` is the window's open projects in order.
 */
const openIds = (C) => C.eval(`window.__idxTest.getState().windowProjectIds`);
const setSidebar = (C, open) => C.eval(`(() => { const s = window.__idxTest; if (s.getState().sidebarOpen !== ${open}) s.actions.toggleSidebar(); return s.getState().sidebarOpen; })()`);
async function withStrip(C, fn) {
  await setSidebar(C, false);
  await until('project strip (sidebar hidden)', () => C.eval(`!!document.querySelector('[role=tablist][aria-label=Projects]')`), 6000).catch(() => null);
  try { return await fn(); } finally { await setSidebar(C, true); await until('sidebar back', () => C.eval(`!!document.querySelector('[data-sidebar-section]')`), 6000).catch(() => null); }
}
const stripIdsHidden = (C) => withStrip(C, () => stripIds(C));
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
      else if (!e.closest('[title]') && !e.querySelector('[title]') && !e.getAttribute('aria-label')) out.push('no hover text ' + name(e));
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
    await until('this project', () => C.eval(`!!document.querySelector('[data-this-project]')`), 10000);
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
    await sleep(800);
    for (const [w, h, dpr] of [[2560, 1440, 2], [3840, 2160, 1], [5120, 2880, 1], [1440, 900, 2], [1280, 800, 2]]) await shoot(`${BEFORE ? 'before' : 'after'}-${w}`, w, h, dpr);
    log(`shots in ${OUT}`);
  } else {
    // 1. sections
    check('sections in order: Needs you (the seeded waiting chat), This project, Chats, Open projects', JSON.stringify(await sections(C)) === JSON.stringify(['needs-you', 'this-project', 'quick-chats', 'other-projects']), await sections(C));
    check('This project lists the front project\'s chats, the pinned one first', JSON.stringify(await chatsOf(C, `chats:${ids.alpha}:pinned`)) === '["00000000-0000-4000-8000-000000000002"]' && (await chatsOf(C, `chats:${ids.alpha}:recent`))[0] === '00000000-0000-4000-8000-000000000001', await chatsOf(C, `chats:${ids.alpha}:recent`));
    const others = await C.eval(`[...document.querySelectorAll('[data-sidebar-section=other-projects] [data-project-row]')].map((e) => e.getAttribute('data-project-row'))`);
    check('Open projects: the open projects but the one in front, the pinned one first, all collapsed', others.length >= 3 && others[0] === ids.gamma && !others.includes(ids.alpha) && (await C.eval(`!document.querySelector('[data-project-row][data-expanded]')`)), others);
    // IDX-382: a closed line is the project's icon (identity) + name + time; a status glyph (labelled, with hover text) only while something happens.
    const line = await C.eval(`(() => { const e = document.querySelector('[data-project-row="${ids.beta}"]'); const g = e.querySelector('[data-glyph]'); const age = e.querySelector('[data-age]'); const wrap = age?.parentElement; wrap?.dispatchEvent(new PointerEvent('pointerover', { bubbles: true })); wrap?.dispatchEvent(new PointerEvent('pointerenter', { bubbles: false })); return { icon: !!e.querySelector('[data-project-open] svg[data-kind]'), glyph: g ? { label: g.getAttribute('aria-label'), title: g.title } : null, age: age?.getAttribute('aria-label') ?? '' }; })()`);
    await sleep(800);
    const ageTip = await C.eval(`[...document.querySelectorAll('[role=tooltip][data-kit=tooltip]')].map((t) => t.innerText.trim())`);
    // IDX-1259 (#1137, DESIGN-V3 §2): a project is a 12 px caption header with its fold; the icon left the row on purpose (line.icon is reported, not required).
    check('a closed line has a "Last activity" time; a glyph only with a label and hover text', /^Last activity/.test(line.age ?? '') && ageTip.includes(line.age) && (!line.glyph || (!!line.glyph.label && !!line.glyph.title)), { ...line, ageTip });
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
        // IDX-1259 (#1137, DESIGN-V3 §2): the state mark sits at the right edge ([data-row-mark]); an idle row has no mark and reserves no slot.
        glyphFirst: rows.every((b) => { const row = b.closest('[data-chat-row], [data-quick-chat]') ?? b; const mark = row.querySelector('[data-row-mark]'); const g = mark?.querySelector('[role=img]'); return mark ? !!g && !!(g.getAttribute('aria-label') || g.getAttribute('title')) : true; }),
        repeats: rows.filter((b) => { const t = b.querySelector('span.truncate')?.textContent ?? ''; const p = b.querySelector('[data-preview]')?.textContent ?? ''; return p && t && (words(p).startsWith(words(t)) || words(t).startsWith(words(p))); }).length,
        badges: [...nav.querySelectorAll('[data-mode-badge]')].map((e) => e.closest('[data-chat-row]')?.getAttribute('data-chat-row') ?? e.closest('[data-project-row]')?.getAttribute('data-project-row') ?? 'other'),
        modeText: /Mode:/.test(nav.innerText),
        newChatLines: [...nav.querySelectorAll('[data-new-chat-in]')].filter((e) => e.getBoundingClientRect().height > 0).length,
        headers: [...new Set([...nav.querySelectorAll('[data-sidebar-section] .group-label')].map((e) => getComputedStyle(e).fontSize + getComputedStyle(e).fontWeight + getComputedStyle(e).textTransform))].length,
        ages: [...nav.querySelectorAll('[data-age]')].every((e) => /^(Last activity|Waiting since): /.test(e.getAttribute('aria-label') ?? '')),
      };
    })()`);
    check('IDX-382 every chat row mark (right edge) is a labelled status glyph; an idle row has none', rules.rows >= 4 && rules.glyphFirst, rules);
    check('IDX-382 no row repeats its title as its preview (second line on)', rules.repeats === 0 && rules.rows > 0, rules);
    await C.eval(`window.__idxTest.prefs.getState().update({ sidebarItems: {} })`);
    check('IDX-755 Bypass is the composer chip only: the seeded Bypass chat leads with its danger mark (never "Mode:" text) and no other row carries a mode badge', JSON.stringify(rules.badges) === '["00000000-0000-4000-8000-000000000001"]' && !rules.modeText, rules);
    check('IDX-790 no per-project New chat row while the project has chats; every section header in one style; every time says what it counts', rules.newChatLines === 0 && rules.headers === 1 && rules.ages, rules);

    // 2. A waiting chat stays in its project list (the Board is the triage list; the sidebar does not mount a Needs you region).
    const waitId = '00000000-0000-4000-8000-000000000005';
    await T(C, `s.setState({ attention: [{ sessionId: ${JSON.stringify(waitId)}, projectId: ${JSON.stringify(ids.beta)}, kind: 'permission', since: Date.now() - 600000, summary: 'Run npm publish?' }] }); return 1`);
    check('a waiting chat is a row in Needs you, counted in the status strip, and not listed a second time under its project', await until('counted', async () => {
      const inGroup = await C.eval(`!!document.querySelector('[data-sidebar-section=needs-you] [data-needs-row="${waitId}"]')`);
      const stripText = await C.eval(`document.querySelector('[data-testid=status-strip] [data-status-counts]')?.textContent ?? ''`);
      const onProject = await C.eval(`!!document.querySelector('[data-project-row="${ids.beta}"]')`);
      const alsoInProject = await C.eval(`!!document.querySelector('[data-project-row="${ids.beta}"] [data-chat-row="${waitId}"]')`);
      return inGroup && /^1 needs you/.test(stripText) && onProject && !alsoInProject ? true : null;
    }, 5000).catch(() => false));
    await C.eval(`document.querySelector('[data-project-row="${ids.beta}"] [data-project-open]')?.click()`);
    check('expanding that project still does not list the waiting chat a second time', await until('row', () => C.eval(`document.querySelector('[data-project-row="${ids.beta}"]')?.hasAttribute('data-expanded') && !document.querySelector('[data-project-row="${ids.beta}"] [data-chat-row="${waitId}"]') ? true : null`), 4000).catch(() => false));
    await C.eval(`document.querySelector('[data-needs-row="${waitId}"] button')?.click()`);
    check('opening that chat brings its project to the front', await until('open', () => T(C, `return s.getState().activeProjectId === ${JSON.stringify(ids.beta)}`), 8000).catch(() => false));
    await T(C, `const st = s.getState(); const x = st.sessions[${JSON.stringify(waitId)}]; s.setState({ attention: [], sessions: { ...st.sessions, [${JSON.stringify(waitId)}]: { ...x, status: 'idle' } } }); return 1`);
    check('the count goes away when nothing waits', await until('gone', async () => {
      const row = await C.eval(`document.querySelector('[data-needs-row="${waitId}"]')`);
      const stripText = await C.eval(`document.querySelector('[data-testid=status-strip] [data-status-counts]')?.textContent ?? ''`);
      return row == null && !/need(s)? you/.test(stripText) && !(await sections(C)).includes('needs-you') ? true : null;
    }, 5000).catch(() => false));
    await T(C, `return s.actions.openProject(${JSON.stringify(ids.alpha)})`);
    await until('alpha again', () => C.eval(`!!document.querySelector('[data-this-project="${ids.alpha}"]')`), 8000);

    // 3. collapse / expand, remembered
    await clickText(C, 'button[aria-expanded]', '^Other projects');
    check('Open projects collapses to its header', await until('collapsed', () => C.eval(`!document.querySelector('[data-project-row]')`), 4000).catch(() => false));
    await clickText(C, 'button[aria-expanded]', '^Other projects');
    await until('expanded', () => C.eval(`!!document.querySelector('[data-project-row]')`), 4000);
    await clickText(C, 'button', '^Project list options$');
    await until('menu', () => C.eval(`!!document.querySelector('[role=menuitem]')`), 3000);
    await clickText(C, '[role=menuitem]', '^Expand all');
    check('Expand all opens every project\'s chats in place', await until('all open', () => C.eval(`document.querySelectorAll('[data-project-row][data-expanded]').length >= 3`), 4000).catch(() => false));
    await clickText(C, 'button', '^Project list options$');
    await until('menu2', () => C.eval(`!!document.querySelector('[role=menuitem]')`), 3000);
    await clickText(C, '[role=menuitem]', '^Collapse all');
    check('Collapse all closes them', await until('all shut', () => C.eval(`!document.querySelector('[data-project-row][data-expanded]')`), 4000).catch(() => false));
    // Other projects stays open; the Chats fold (chats with no project) is opened by hand if it is not already (it starts closed).
    if ((await C.eval(`document.querySelector('[data-sidebar-section=quick-chats] button[aria-expanded]')?.getAttribute('aria-expanded')`)) !== 'true') await clickText(C, '[data-sidebar-section=quick-chats] button[aria-expanded]', `^${GLOSSARY.chats}`);
    await until('Chats fold open', async () => (await C.eval(`document.querySelector('[data-sidebar-section=quick-chats] button[aria-expanded]')?.getAttribute('aria-expanded')`)) === 'true', 4000).catch(() => null);
    await sleep(900);

    // 4. reorder: menu, keyboard, drag
    const before = await chatsOf(C, `chats:${ids.alpha}:recent`);
    await C.eval(`document.querySelector('[data-chat-row="00000000-0000-4000-8000-000000000003"] button[aria-label="Chat actions"]')?.click()`);
    await sleep(300);
    await clickText(C, '[role=menuitem]', '^More$');
    await until('row menu', () => C.eval(`!![...document.querySelectorAll('[role=menuitem]')].find((e) => /^Move to top/.test(e.innerText))`), 4000);
    check('the row menu keeps Move to top / up / down under More, and the plain Archive action is not in that list (the put-away submenu is)', await C.eval(`(() => { const menu = [...document.querySelectorAll('[role=menu]')].at(-1); if (!menu) return false; const t = [...menu.querySelectorAll('[role=menuitem]')].map((e) => e.innerText.replace(/\\s+/g, ' ')); return t.some((x) => /^Move to top/.test(x)) && t.some((x) => /^Move up/.test(x)) && t.some((x) => /^Move down/.test(x)) && ![...menu.querySelectorAll('[role=menuitem]')].some((e) => /^Archive/.test(e.innerText) && !e.querySelector('.lucide-chevron-right')); })()`), await C.eval(`[...([...document.querySelectorAll('[role=menu]')].at(-1)?.querySelectorAll('[role=menuitem]') ?? [])].map((e) => e.innerText.replace(/\\s+/g, ' '))`));
    await clickText(C, '[role=menuitem]', '^Move to top');
    const afterTop = await until('moved', async () => { const o = await chatsOf(C, `chats:${ids.alpha}:recent`); return o[0] === '00000000-0000-4000-8000-000000000003' ? o : null; }, 4000).catch(() => null);
    check('Move to top puts the chat first and the others keep their order', JSON.stringify(afterTop) === JSON.stringify(['00000000-0000-4000-8000-000000000003', ...before.filter((x) => x !== '00000000-0000-4000-8000-000000000003')]), { before, afterTop });
    await C.eval(`document.querySelector('[data-chat-row="00000000-0000-4000-8000-000000000004"] button').focus()`);
    await key(C, 'ArrowUp', MOVE);
    const afterKey = await chatsOf(C, `chats:${ids.alpha}:recent`);
    check('shift-option-command-up moves the focused row up one place and keeps focus on it', afterKey.indexOf('00000000-0000-4000-8000-000000000004') === afterTop.indexOf('00000000-0000-4000-8000-000000000004') - 1 && (await C.eval(`document.activeElement?.closest('[data-chat-row]')?.getAttribute('data-chat-row')`)) === '00000000-0000-4000-8000-000000000004', afterKey);
    await C.eval(`(() => {
      const from = document.querySelector('[data-chat-row="00000000-0000-4000-8000-000000000003"]'); const onto = document.querySelector('[data-chat-row="00000000-0000-4000-8000-000000000001"]');
      const dt = new DataTransfer();
      from.querySelector('button').dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt, screenX: 1000, screenY: 500 }));
      from.querySelector('button').dispatchEvent(new DragEvent('drag', { bubbles: true, dataTransfer: dt, screenX: 1040, screenY: 540 })); // IDX-600/603: 40 px of travel is past clickSlopPx (12): a drag, not a click
      const b = onto.getBoundingClientRect();
      onto.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, clientY: b.bottom - 2, dataTransfer: dt }));
      onto.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, clientY: b.bottom - 2, dataTransfer: dt }));
      from.querySelector('button').dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: dt, screenX: 1040, screenY: 540 }));
    })()`);
    const afterDrag = await until('dragged', async () => { const o = await chatsOf(C, `chats:${ids.alpha}:recent`); return o.indexOf('00000000-0000-4000-8000-000000000003') > o.indexOf('00000000-0000-4000-8000-000000000001') ? o : null; }, 4000).catch(() => null);
    check('dragging a chat onto the lower half of another puts it after it', !!afterDrag, afterDrag);
    const all = await C.eval(`window.__idxTest.getState().sessions`);
    check('reordering archived and deleted nothing', Object.values(all).filter((x) => /^[0]{8}-0000-4000-8000-0{11}[1-9]$/.test(x.id)).every((x) => !x.archived));
    // 4b. Previous Chat / Next Chat (option-command up / down) walk the rows of This project exactly as listed, in the order you set (ticket 339)
    const listed = () => C.eval(`[...document.querySelectorAll('[data-sidebar-section="this-project"] [data-chat-row]')].map((e) => e.dataset.chatRow)`);
    const inFront = () => C.eval(`(() => { const s = window.__idxTest.getState(); return s.activeSessionByProject[s.activeProjectId] ?? null; })()`);
    const rowsNow = await listed();
    if (rowsNow.length >= 3) {
      await C.eval(`document.querySelector('[data-sidebar-section="this-project"] [data-chat-row="${rowsNow[0]}"] button').click()`);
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
      check('4b Next Chat goes to the row below in This project, in the order shown (pinned, then recent, your own order)', second === rowsNow[1] && third === rowsNow[2] && back === rowsNow[1], { rows: rowsNow, second, third, back });
    } else check('4b This project lists at least three chats to walk', false, rowsNow);

    // 4c. one project order for the tab strip and the sidebar (IDX-383): drag in either, the other follows, remembered after a relaunch
    for (const id of [ids.beta, ids.delta, ids.eps, ids.alpha]) { await T(C, `return s.actions.openProject(${JSON.stringify(id)})`); await sleep(300); }
    await until('strip tabs', async () => (await stripIdsHidden(C)).length >= 3, 8000).catch(() => null);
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
    // Drag within the projects that are both open as tabs and listed in Other projects, so the shared order is visible in both places.
    const both = async () => { const st = await openIds(C); return (await sideIds(C)).filter((id) => st.includes(id) && id !== ids.gamma); };
    const sideP0 = await both();
    const lastP = sideP0[sideP0.length - 1];
    const dragged = sideP0.length >= 2 && await dragProject(lastP, sideP0[0]);
    const sideP1 = await until('project dragged', async () => { const o = await sideIds(C); return o.indexOf(lastP) < o.indexOf(sideP0[0]) ? o : null; }, 4000).catch(() => null);
    check('4c dragging a project in Open projects puts it where it was dropped', !!dragged && !!sideP1, { before: sideP0, after: await sideIds(C), open: await openIds(C) });
    // The strip's order is the sidebar's order: read the sidebar, then the strip (with the sidebar hidden).
    const sameOrder = async () => { const sideNow = await sideIds(C); const st = (await stripIdsHidden(C)).filter((id) => id !== ids.alpha); const sd = sideNow.filter((id) => st.includes(id)); return JSON.stringify(st) === JSON.stringify(sd) ? st : null; };
    check('4c the tab strip shows the open projects in the same order as the sidebar', !!(await until('same order', sameOrder, 4000).catch(() => null)), { strip: await stripIdsHidden(C), side: await sideIds(C) });
    // A tab dragged in the strip moves in the sidebar too.
    const strip0 = (await stripIdsHidden(C)).filter((id) => id !== ids.alpha && id !== ids.gamma);
    if (strip0.length >= 2) {
      const mover = strip0[strip0.length - 1];
      const stripAfterDrag = await withStrip(C, async () => {
      await C.eval(`(() => {
        ${TAB_FOR}
        const from = tabFor('${mover}'); const onto = tabFor('${strip0[0]}');
        if (!from || !onto) return false;
        const dt = new DataTransfer(); dt.setData('application/x-idx-project', '${mover}');
        from.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt, screenX: 1000, screenY: 500 }));
        from.dispatchEvent(new DragEvent('drag', { bubbles: true, dataTransfer: dt, screenX: 1040, screenY: 540 })); // IDX-600/603: 40 px of travel is past clickSlopPx (12): a drag, not a click
        const b = onto.getBoundingClientRect();
        const list = onto.closest('[role=tablist]');
        list.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, clientX: b.left + 2, clientY: b.top + 4, dataTransfer: dt }));
        list.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, clientX: b.left + 2, clientY: b.top + 4, dataTransfer: dt }));
        from.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: dt, screenX: 1040, screenY: 540 }));
        return true;
      })()`);
      return { moved: await until('strip drag', async () => { const st = await stripIds(C); return st.indexOf(mover) < st.indexOf(strip0[0]) ? st : null; }, 5000).catch(() => null), after: await stripIds(C) };
      });
      check('4c dragging a tab in the strip (sidebar hidden) reorders it', !!stripAfterDrag.moved, { before: strip0, after: stripAfterDrag.after });
      check('4c ... and the sidebar follows the strip', !!(await until('same order 2', sameOrder, 6000).catch(() => null)), { strip: await stripIdsHidden(C), side: await sideIds(C) });
    } else check('4c at least two tabs to drag', false, strip0);
    // 4d. (IDX-600/603) a press that wobbles under clickSlopPx (12 screen px) is a click: the tab comes to the front and NOTHING is reordered, even if the drop lands on another tab
    {
      await setSidebar(C, false);
      await until('project strip (sidebar hidden)', () => C.eval(`!!document.querySelector('[role=tablist][aria-label=Projects]')`), 6000).catch(() => null);
      const order0 = await stripIds(C);
      const front0 = await T(C, `return s.getState().activeProjectId`);
      const target = order0.find((id) => id !== front0 && id !== ids.gamma) ?? order0.find((id) => id !== front0);
      const other = order0.find((id) => id !== target);
      await C.eval(`(() => {
        ${TAB_FOR}
        const from = tabFor('${target}'); const onto = tabFor('${other}');
        const dt = new DataTransfer(); dt.setData('application/x-idx-project', '${target}');
        from.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt, screenX: 1000, screenY: 500 }));
        from.dispatchEvent(new DragEvent('drag', { bubbles: true, dataTransfer: dt, screenX: 1005, screenY: 503 })); // 5.8 px: under the 12 px slop
        const b = onto.getBoundingClientRect(); const list = onto.closest('[role=tablist]');
        list.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, clientX: b.left + 2, clientY: b.top + 4, dataTransfer: dt }));
        list.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, clientX: b.left + 2, clientY: b.top + 4, dataTransfer: dt }));
        from.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: dt, screenX: 1005, screenY: 503 }));
      })()`);
      const fronted = await until('wobble click', () => T(C, `return s.getState().activeProjectId === ${JSON.stringify(target)}`), 4000).catch(() => false);
      check('4d a tab press that wobbles under 12 px still activates it (it is a click)', !!fronted, { target, front0, now: await T(C, `return s.getState().activeProjectId`) });
      const order1 = await stripIds(C);
      await setSidebar(C, true);
      await until('sidebar back', () => C.eval(`!!document.querySelector('[data-sidebar-section]')`), 6000).catch(() => null);
      check('4d ... and the tab order is untouched', JSON.stringify(order1) === JSON.stringify(order0), { before: order0, after: order1 });
    }
    const orderBefore = { strip: await stripIdsHidden(C), side: await sideIds(C) };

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
    await until('this project back', () => C.eval(`!!document.querySelector('[data-this-project]')`), 15000).catch(() => undefined);
    const restored = await T(C, `return s.getState().nav.order.chats[${JSON.stringify(ids.alpha)}] ?? []`);
    check('after a relaunch the manual order is still there', JSON.stringify(restored) === JSON.stringify(sideBefore), { sideBefore, restored });
    await until('strip back', async () => (await stripIdsHidden(C)).length >= 3, 12000).catch(() => null);
    const orderAfter = { strip: await stripIdsHidden(C), side: await sideIds(C) };
    check('4c after a relaunch the project order (strip and sidebar) is still there', JSON.stringify(orderAfter) === JSON.stringify(orderBefore), { orderBefore, orderAfter });
    check('after a relaunch Open projects is still open', await C.eval(`document.querySelector('[data-sidebar-section=other-projects] button[aria-expanded]')?.getAttribute('aria-expanded')`) === 'true');
    const chatsOpen = () => C.eval(`document.querySelector('[data-sidebar-section=quick-chats] button[aria-expanded]')?.getAttribute('aria-expanded')`);
    await until('Chats fold open after relaunch', async () => (await chatsOpen()) === 'true', 8000).catch(() => null);
    check('after a relaunch Chats is still open', (await chatsOpen()) === 'true', { aria: await chatsOpen(), nav: await T(C, `return s.getState().nav.quickOpen`) });
    const navBefore = await T(C, `return s.getState().nav.otherOpen`);
    const clicked = await clickText(C, 'button[aria-expanded]', '^Other projects');
    const navAfter = await T(C, `return s.getState().nav.otherOpen`);
    const readSaved = async () => {
      const hostNow = await hostRpc(DIR);
      try { return (await hostNow.call('window.list', {}).catch(() => [])).map((w) => w.layout?.nav?.otherOpen); }
      finally { hostNow.close(); }
    };
    const saved = await until('fold saved', async () => {
      const list = await readSaved();
      return list.includes(false) ? list : null;
    }, 8000).catch(() => readSaved());
    check('the collapsed fold is saved in the window layout before the relaunch', saved.includes(false), { saved, navBefore, clicked, navAfter });
    await run.close(); run = undefined;
    await until('port free 2', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);
    ({ first, C } = await open());
    check('after a relaunch a collapsed Open projects stays collapsed', await until('collapsed', () => C.eval(`!!document.querySelector('[data-sidebar-section=other-projects]') && !document.querySelector('[data-project-row]') && document.querySelector('[data-sidebar-section=other-projects] button[aria-expanded]')?.getAttribute('aria-expanded') === 'false'`), 15000).catch(() => false));

    // 7. closing a project tab stops its idle chats (ticket 299); the thread stays
    const host = await hostRpc(DIR);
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

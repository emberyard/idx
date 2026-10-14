#!/usr/bin/env node
// Display / readability live check (ticket 211): run before a release that touches type, spacing or layout, after `pnpm build`.
//
//   node scripts/live/display-check.mjs [outDir] [--shots] [--quick] [--no-assert] [--theme=dark|light|both] [--small]   (pnpm live:display)
//
// Hidden scratch IDX Dev (fake driver, scratch data dir and HOME, CDP only; never the user's data, Keychain or screen).
// Seeds 14 projects, a long Claude transcript (thinking, tool calls, long output, a changed-files card, notices, a
// pending approval) and a Gemini chat, then renders the main screens (Home, Claude chat, Gemini chat, chat + Terminal /
// Files / Diff panels, Settings > Appearance, project menu, Cmd-K) in dark theme at 3840x2160, 2560x1440, 1920x1080,
// 1440x900 and 1280x800, at devicePixelRatio 1 and 2, and measures the real DOM:
//   text      characters per effective font size (CSS px x display zoom); meaningful text under MIN_TEXT_PX fails (at a
//             Display size under 1x, which the user chose to be denser, the CSS size counts: 12px text at Compact is fine;
//             the same goes for the hit-target floor)
//   targets   buttons / tabs / menu items / fields smaller than MIN_TARGET_PX
//   clipped   text cut by overflow:hidden without an ellipsis, and a page that scrolls
//   contrast  text under 4.5:1 against its real background (3:1 for 18px+ text)
//   column    reading width vs the chat column on wide windows (dead space)
//   menus     an open menu stays inside the window
// The continuous sweep (every width and height in 80px steps) runs unless --quick (add --sweep to force it).
// IDX-218: --theme=light|both also runs the matrix in the light theme; --small replaces the size matrix with the small-device one
// (720x480 minimum up to 1440x900) at Display size Compact, Default and Large; every screen also gets the layout audit (spill,
// overlap, covered controls, clipping), the Claude AND Gemini approval cards are on screen (a real card, not an auto-allowed one),
// and a shortcut-tip toast is checked against the composer's Send/Attach row in short windows.
// --focus adds a keyboard-focus audit; --no-sweep skips the continuous sweep; --shots saves a PNG per screen; --quick runs 3 sizes at DPR 1 only; --report lists size-matrix findings without failing; --sweep-only skips the matrix; --no-assert never fails (audit mode).
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { AUDIT, CATS } from './layout-audit.mjs';
import { ROOT, hostRpc, launch, log, rendererFor, results, sleep, until } from './lib.mjs';
import { MIN_TARGET_PX, MIN_TEXT_PX } from '../../packages/protocol/src/config.ts';

const args = process.argv.slice(2);
const flag = (f) => args.includes(f);
const OUT = args.find((a) => !a.startsWith('--')) ?? mkdtempSync(join(tmpdir(), 'idx-display-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-display-scratch-')));
// Fake CLIs behind the REAL drivers (not the in-memory fake driver, which has no Gemini): a fake claude that asks for a tool
// like the real one (`!sudo`), and a fake gemini (ACP) that asks session/request_permission (`!permission <command>`), so the
// Claude AND the Gemini approval cards are real cards. Chats seeded into the database stay inert transcripts.
const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
mkdirSync(join(DIR, 'home'), { recursive: true });
for (const [name, src] of [['claude', 'fake-claude-perm.mjs'], ['gemini', 'fake-gemini-acp.mjs']]) {
  writeFileSync(join(BIN, name), `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live', src), 'utf8').replace(/^#!.*\n/, '')}`);
  chmodSync(join(BIN, name), 0o755);
}
writeFileSync(join(DIR, 'fake-claude.jsonl'), '');
const ENV = {
  IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), IDX_GEMINI_PATH: join(BIN, 'gemini'), PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin`,
  GEMINI_API_KEY: 'fake-key-never-sent', FAKE_CLAUDE_LOG: join(DIR, 'fake-claude.jsonl'), FAKE_CLI_MB: '20',
};
const BASE = Number(process.env.IDX_LIVE_PORT ?? 9493); // a free pair when another run is live
const PORTS = { cdp: BASE, inspector: BASE + 1 };
const { list, check } = results();
const SWEEP_ONLY = flag('--sweep-only');
const SMALL = flag('--small');
const themeArg = args.find((a) => a.startsWith('--theme='))?.slice(8) ?? 'dark';
const THEMES = themeArg === 'both' ? ['dark', 'light'] : [themeArg === 'light' ? 'light' : 'dark'];
/** --small: the small-device matrix, each at Display size Compact, Default and Large (1 = Default, named by the Settings radio). */
const SMALL_SIZES = [[720, 480], [800, 480], [900, 600], [1024, 680], [1280, 800], [1440, 900]];
const ZOOMS = SMALL ? (args.find((a) => a.startsWith('--zooms='))?.slice(8).split(',') ?? ['Compact', 'Default', 'Large']) : [null];
const SIZES_ARG = args.find((a) => a.startsWith('--sizes='))?.slice(8).split(',').map((z) => z.split('x').map(Number)); // e.g. --sizes=1920x1080,1280x800
const SIZES = SWEEP_ONLY ? [] : SIZES_ARG ?? (SMALL ? SMALL_SIZES : flag('--quick') ? [[3840, 2160], [1920, 1080], [1280, 800]] : [[3840, 2160], [2560, 1440], [1920, 1080], [1440, 900], [1280, 800]]);
const STRICT = !flag('--report'); // the size matrix asserts (--report: list findings without failing)
const DPRS = flag('--quick') || SMALL ? [1] : [1, 2];

/** In the page: everything measured for one screen. Returns plain JSON. */
const MEASURE = `(() => {
  const cs = getComputedStyle; const vw = innerWidth; const vh = innerHeight;
  const zoom = outerWidth / innerWidth;
  const vis = (e) => { const r = e.getBoundingClientRect(); const s = cs(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && +s.opacity > 0.05; };
  const skip = (e) => !!e.closest('.sr-only, svg, script, style, .xterm, canvas, iframe, [aria-hidden=true], [data-no-audit]');
  const name = (e) => { let s = e.tagName.toLowerCase(); const a = e.getAttribute('aria-label') || e.getAttribute('data-testid') || e.getAttribute('role'); if (a) s += '[' + a.slice(0, 28) + ']'; else if (typeof e.className === 'string' && e.className) s += '.' + e.className.split(/\\s+/).slice(0, 2).join('.'); return s; };
  const cv = document.createElement('canvas'); cv.width = cv.height = 1; const cx = cv.getContext('2d', { willReadFrequently: true });
  const rgba = (c) => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = '#000'; cx.fillStyle = c; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  const bgOf = (e) => { const layers = []; for (let p = e; p; p = p.parentElement) { const c = rgba(cs(p).backgroundColor); if (c[3] > 0) layers.push(c); if (c[3] >= 0.99) break; } let [r, g, b] = [24, 24, 24]; for (const c of layers.reverse()) { r = r * (1 - c[3]) + c[0] * c[3]; g = g * (1 - c[3]) + c[1] * c[3]; b = b * (1 - c[3]) + c[2] * c[3]; } return [r, g, b]; };
  const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const sizes = {}; const small = {}; const low = {}; const clipped = []; let chars = 0;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n;
  while ((n = walker.nextNode())) {
    const t = n.textContent.trim(); if (t.length < 2) continue;
    const p = n.parentElement; if (!p || skip(p) || !vis(p)) continue;
    const s = cs(p); const fs = parseFloat(s.fontSize); const eff = Math.round(fs * zoom * 10) / 10;
    sizes[eff] = (sizes[eff] || 0) + t.length; chars += t.length;
    if (Math.max(eff, fs) < ${MIN_TEXT_PX}) { const k = eff + ' ' + name(p); (small[k] ??= { n: 0, sample: t.slice(0, 30) }).n += t.length; }
    const fg = rgba(s.color); const bg = bgOf(p); const comp = [0, 1, 2].map((i) => fg[i] * fg[3] + bg[i] * (1 - fg[3]));
    const cr = ratio(comp, bg); const need = eff >= 18 ? 3 : 4.5;
    if (cr < need && +s.opacity > 0.9) { const k = s.color + ' on ' + s.backgroundColor + ' ' + name(p); (low[k] ??= { ratio: Math.round(cr * 100) / 100, n: 0, sample: t.slice(0, 30), fs: eff }).n += t.length; }
  }
  const tsel = 'button, [role=button], [role=tab], [role=menuitem], [role=option], [role=switch], a[href], select, summary, input:not([type=hidden]), textarea';
  const targets = {};
  for (const e of document.querySelectorAll(tsel)) {
    if (skip(e) || !vis(e)) continue;
    if (e.matches('a[href]') && e.closest('p, li, .prose-idx')) continue;
    const r = e.getBoundingClientRect(); const w = r.width * zoom; const h = r.height * zoom; const floor = ${MIN_TARGET_PX} * Math.min(1, zoom);
    if ((h < floor - 0.5 || w < floor - 0.5) && !(e.matches('input[type=checkbox], input[type=radio]') && e.closest('label'))) { const k = name(e); (targets[k] ??= { n: 0, size: Math.round(w) + 'x' + Math.round(h) }).n++; }
  }
  for (const e of document.body.querySelectorAll('*')) {
    if (skip(e) || !vis(e)) continue; const s = cs(e);
    const own = [...e.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim());
    if (own && /(hidden|clip)/.test(s.overflowX) && e.scrollWidth > e.clientWidth + 1 && s.textOverflow !== 'ellipsis') clipped.push(name(e) + ' "' + e.textContent.trim().slice(0, 24) + '"');
  }
  const de = document.documentElement;
  const page = de.scrollWidth > vw + 1 || de.scrollHeight > vh + 1 || document.body.scrollWidth > vw + 1;
  const logEl = document.querySelector('[role=log]');
  let column = null;
  if (logEl && vis(logEl)) {
    const lr = logEl.getBoundingClientRect(); let l = 1e9; let r = -1;
    const w2 = document.createTreeWalker(logEl, NodeFilter.SHOW_TEXT); let m;
    while ((m = w2.nextNode())) { if (!m.textContent.trim()) continue; const pr = m.parentElement.getBoundingClientRect(); if (pr.width > 0 && pr.height > 0) { l = Math.min(l, pr.left); r = Math.max(r, pr.right); } }
    column = { log: Math.round(lr.width), content: r > l ? Math.round(r - l) : 0 };
  }
  const side = document.querySelector('nav[aria-label=Sidebar]');
  const menus = [...document.querySelectorAll('[role=menu]')].filter(vis).map((m) => { const r = m.getBoundingClientRect(); return { name: name(m), top: Math.round(r.top), left: Math.round(r.left), right: Math.round(r.right), bottom: Math.round(r.bottom), ok: r.left >= -1 && r.right <= vw + 1 && r.bottom <= vh + 1 && r.top >= 0 }; });
  return { vw, vh, zoom, chars, sizes, small, low, targets, clipped: [...new Set(clipped)].slice(0, 6), page, column, sidebar: side ? Math.round(side.getBoundingClientRect().width) : null, menus };
})()`;

/** In the page: controls that show nothing when keyboard-focused (no ring, outline or fill change): a keyboard user would lose their place. */
const FOCUS_AUDIT = `(() => {
  const vis = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth; };
  const snap = (e) => { const s = getComputedStyle(e); return [s.outlineStyle, s.outlineWidth, s.boxShadow, s.backgroundColor, s.borderColor, s.color, s.textDecorationLine].join('|'); };
  const name = (e) => (e.tagName.toLowerCase() + '[' + (e.getAttribute('aria-label') || e.getAttribute('title') || e.innerText || e.className || '').toString().trim().slice(0, 28).replace(/\\s+/g, ' ') + ']');
  const out = []; const prev = document.activeElement;
  const st = document.createElement('style'); st.textContent = '*, *::before, *::after { transition: none !important; animation: none !important; }'; document.head.appendChild(st);
  for (const e of [...document.querySelectorAll('button, [role=tab], [role=radio], [role=switch], a[href], input:not([type=hidden]), textarea, select, summary, [tabindex="0"]')].slice(0, 400)) {
    if (!vis(e) || e.disabled || e.closest('[aria-hidden=true], .sr-only, .xterm, [data-no-audit]') || e.getAttribute('tabindex') === '-1') continue;
    const before = snap(e); e.focus({ focusVisible: true }); const after = snap(e); e.blur();
    if (before === after) out.push(name(e));
  }
  st.remove(); prev?.focus?.();
  return [...new Set(out)];
})()`;

const LONG_MD = [
  '## What I found', '',
  'The session list reads from three places. **Two of them agree**, the third (the sidebar cache) lags by one event, which is why a chat can appear twice for a moment after it is renamed.', '',
  '1. `useSessions` subscribes to the host and keeps rows in a map keyed by id.',
  '2. `SidebarCache` is rebuilt on a timer, so it can hold the old title.',
  '3. The palette reads straight from the host.', '',
  '```ts', 'export function mergeRows(host: Row[], cache: Row[]): Row[] {', '  const byId = new Map(cache.map((r) => [r.id, r]));', '  for (const r of host) byId.set(r.id, { ...byId.get(r.id), ...r });', '  return [...byId.values()].sort((a, b) => b.lastEventAt - a.lastEventAt);', '}', '```', '',
  '| Source | Fresh | Notes |', '| --- | --- | --- |', '| host | yes | source of truth |', '| sidebar cache | no | one event behind |', '| palette | yes | reads the host |', '',
  'I would fix this by dropping the cache and reading the store directly. It is a small change and removes the lag.',
].join('\n');

const FOLLOWUPS = ['Looks right. Does the palette have the same problem?', 'Can you add a test for that?', 'What about archived chats?', 'Run the tests and show me the diff.', 'Good. Now explain the change in two lines.'];
const msgs = (sid, startTs) => {
  let ts = startTs; const out = [];
  const m = (id, role, parts) => out.push([`${sid}:${id}`, sid, role, JSON.stringify(parts), ts++]);
  for (let i = 0; i < 6; i++) {
    m(`u${i}`, 'user', [{ type: 'text', text: i === 0 ? 'The sidebar shows a chat twice right after I rename it. Can you find out why and fix it?' : FOLLOWUPS[i - 1] }]);
    m(`th${i}`, 'assistant', [{ type: 'thinking', text: 'Reading the sidebar code first, then the host events, then deciding whether the cache can go.' }]);
    for (let k = 0; k < 3; k++) {
      m(`tu${i}${k}`, 'assistant', [{ type: 'tool_use', id: `t${i}${k}`, name: ['Read', 'Grep', 'Bash'][k], input: k === 0 ? { file_path: '/Users/me/projects/app/src/sidebar/useSessions.ts' } : k === 1 ? { pattern: 'SidebarCache', path: 'src' } : { command: 'pnpm test -- sidebar' } }]);
      m(`tr${i}${k}`, 'assistant', [{ type: 'tool_result', id: `t${i}${k}`, output: Array.from({ length: k === 2 ? 24 : 8 }, (_, j) => `src/sidebar/file${j}.ts:${j * 7 + 3}:  const cache = new SidebarCache(host, ${j});`).join('\n'), isError: false }]);
    }
    m(`a${i}`, 'assistant', [{ type: 'text', text: LONG_MD }]);
    m(`f${i}`, 'system', [{ type: 'files_changed', diff: true, files: [{ path: 'src/sidebar/useSessions.ts', add: 14, del: 6 }, { path: 'src/sidebar/SidebarCache.ts', add: 0, del: 41 }, { path: 'src/sidebar/mergeRows.test.ts', add: 33, del: 0 }] }]);
    m(`n${i}`, 'system', [{ type: 'notice', kind: 'hook', tone: 'info', title: 'Session hook ran', detail: 'SessionStart:resume' }]);
    m(`us${i}`, 'system', [{ type: 'usage', inputTokens: 56139, outputTokens: 288 + i * 40, durationMs: 5251 + i * 900, costUsd: 0.18, totalCostUsd: 0.18 * (i + 1), totalTokens: 57610 * (i + 1) }]);
  }
  return out;
};

let run;
try {
  run = await launch(DIR, PORTS, ENV);
  let host = await hostRpc(DIR);
  const { mkdirSync: mk, writeFileSync: wf } = await import('node:fs');
  const NAMES = ['idx', 'stenograph', 'dubmate-web', 'freshframe', 'ops', 'emberyard-site', 'billing-api', 'mobile-app', 'design-lab', 'data-pipeline', 'docs', 'infra', 'experiments', 'notes'];
  const projects = [];
  for (const nme of NAMES) { const path = join(DIR, 'projects', nme); mk(path, { recursive: true }); wf(join(path, 'README.md'), '# hi\n'); wf(join(path, 'package.json'), '{}\n'); projects.push(await host.call('project.create', { path })); }
  host.close();
  await run.close();
  run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);

  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const now = Date.now();
  const sess = (id, projectId, kind, title, status = 'idle', ago = 60_000) => db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at)
    VALUES (?, ?, 'personal', ?, ?, ?, NULL, ?, ?, ?)`).run(id, projectId, kind, title, status, now - ago - 1000, now - ago, now - ago);
  const main = projects[0];
  sess('chat-claude', main.id, 'claude', 'Sidebar shows a chat twice after rename');
  sess('chat-gemini', main.id, 'gemini', 'Compare list virtualisation options', 'idle', 120_000);
  const TITLES = ['Fix flaky archive test', 'Draft release notes', 'Why is the terminal restore slow', 'Add keyboard shortcut for panels', 'Review the permissions copy', 'Estimate display work', 'Rename project dialog', 'Tidy settings headers'];
  TITLES.forEach((t, i) => sess(`chat-m${i}`, main.id, i % 3 === 2 ? 'gemini' : 'claude', t, i === 1 ? 'working' : i === 4 ? 'needs_you' : 'idle', 300_000 + i * 600_000));
  projects.slice(1).forEach((p, pi) => { for (let i = 0; i < 1 + (pi % 4); i++) sess(`chat-p${pi}-${i}`, p.id, i % 2 ? 'gemini' : 'claude', ['Landing page copy', 'Investigate slow query', 'Bump dependencies', 'Write migration', 'Explain this stack trace'][(pi + i) % 5], 'idle', 900_000 + pi * 1_800_000 + i * 300_000); });
  const ins = db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)');
  for (const r of msgs('chat-claude', now - 5_000_000)) ins.run(...r);
  let ts = now - 4_000_000;
  for (let i = 0; i < 3; i++) {
    ins.run(`g:u${i}`, 'chat-gemini', 'user', JSON.stringify([{ type: 'text', text: 'Which approach keeps scrolling smooth for 10,000 rows?' }]), ts++);
    ins.run(`g:a${i}`, 'chat-gemini', 'assistant', JSON.stringify([{ type: 'text', text: LONG_MD }]), ts++);
    ins.run(`g:us${i}`, 'chat-gemini', 'system', JSON.stringify([{ type: 'usage', inputTokens: 8000, outputTokens: 700, durationMs: 4200, costUsd: 0, totalCostUsd: 0, totalTokens: 8700 * (i + 1) }]), ts++);
  }
  db.close();

  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const M = await rendererFor(PORTS, first.id);
  await until('sidebar', () => M.eval(`document.querySelectorAll('[data-project-row]').length >= 3`));
  await M.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => undefined); // a hidden window is never "focused": without this :focus-visible never applies
  await M.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await M.eval(`document.documentElement.dataset.theme = 'dark'`);
  // Real approval cards (a SERIOUS command is never auto-answered; focus is reported so nothing is judged "away").
  const live = await host.call('session.create', { projectId: main.id, kind: 'claude', profileId: 'personal', permissionMode: 'ask' });
  await host.call('approvals.focus', { windowId: first.id, focused: true, sessionId: live.id });
  await host.call('session.send', { id: live.id, input: { text: '!sudo' } });
  const geminiAcct = (await host.call('profile.list', {})).find((p) => p.provider === 'gemini');
  const liveG = await host.call('session.create', { projectId: main.id, kind: 'gemini', ...(geminiAcct ? { profileId: geminiAcct.id } : {}), permissionMode: 'ask' });
  await host.call('session.send', { id: liveG.id, input: { text: '!permission sudo rm -rf node_modules && pnpm install' } });
  const setTheme = async (t) => { await M.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: t }] }); await M.eval(`document.documentElement.dataset.theme = ${JSON.stringify(t)}`); await sleep(200); };

  const click = (re, sel = 'button, [role=tab], a, [role=menuitem]') => M.eval(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => new RegExp(${JSON.stringify(re)}, 'i').test((x.getAttribute('aria-label') || x.title || x.innerText || '').trim().split('\\n')[0])); if (b) b.click(); return !!b; })()`);
  const key = (k, mods = '') => M.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, ${mods} bubbles: true }))`);
  const openChat = async (id) => {
    const row = `!!document.querySelector('[data-chat-row="${id}"] button')`;
    if (!(await M.eval(row))) { await M.eval(`[...document.querySelectorAll('[data-project-row] button[aria-label^=Expand]')].forEach((b) => b.click())`); await sleep(400); }
    // a narrow window hides the sidebar: open it as the overlay (it closes again when a chat is chosen)
    let overlay = false;
    if (!(await M.eval(row))) { overlay = true; await click('^Toggle sidebar$'); await sleep(500); await M.eval(`[...document.querySelectorAll('[data-project-row] button[aria-label^=Expand]')].forEach((b) => b.click())`); await sleep(400); }
    await M.eval(`document.querySelector('[data-chat-row="${id}"] button')?.click()`);
    await sleep(900);
    if (overlay && (await M.eval(`!!document.querySelector('nav[aria-label=Sidebar]') && document.querySelector('nav[aria-label=Sidebar]').getBoundingClientRect().width > 0`))) { await click('^Toggle sidebar$'); await sleep(400); }
  };
  /** A sidebar button when the sidebar is only an overlay (a narrow window): open it, press the button, close it again. */
  const clickNav = async (re) => {
    if (await click(re)) { await sleep(500); return true; }
    await click('^Toggle sidebar$'); await sleep(400);
    const ok = await click(re); await sleep(500);
    if (await M.eval(`(document.querySelector('nav[aria-label=Sidebar]')?.getBoundingClientRect().width ?? 0) > 0`)) { await click('^Toggle sidebar$'); await sleep(300); }
    return ok;
  };
  /** The sidebar overlay (a narrow window) is not the screen under test: close it. A docked sidebar has its own column. */
  const settleOverlay = async () => {
    if (await M.eval(`!!document.querySelector('nav[aria-label=Sidebar]') && !document.querySelector('[data-testid=sidebar-column]')`)) { await click('^Toggle sidebar$'); await sleep(400); }
  };
  const reset = async () => { await key('Escape'); if (!(await click('^Back to chats')) && (await M.eval(`!!document.querySelector('[data-settings-layout]')`))) { await click('^Toggle sidebar$'); await sleep(400); await click('^Back to chats'); } await sleep(300); await key('Escape'); await M.eval(`document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`); await click('^Turn off all hints$'); await sleep(200); };
  const settingsPage = (label) => async () => { await key(',', 'metaKey: true,'); await sleep(600); await click(`^${label}`); await sleep(500); };
  const PAGES = flag('--quick') ? ['Appearance'] : ['General', 'Trust', 'Appearance', 'Accounts', 'Connections', 'Shortcuts', 'Archive', 'Data', 'Diagnostics', 'About'];
  /** An approval card of the open chat: the tool card with its Allow / Deny buttons (not an auto-allowed note). */
  const cardUp = () => M.eval(`(() => { const bs = [...document.querySelectorAll('button')]; return bs.some((b) => /^Allow once/i.test(b.innerText.trim())) && bs.some((b) => /^Deny\\b/i.test(b.innerText.trim())); })()`);
  const panelTab = (re) => async () => { await openChat('chat-claude'); if (!(await M.eval(`!!document.querySelector('[role=tablist][aria-label=Panel]')`))) await click('Toggle right panel'); await sleep(400); await click(re); await sleep(900); };
  const SCREENS = [
    ['home', async () => { await clickNav('^Home$'); }],
    ['new-chat', async () => { await click('^New chat$'); await sleep(600); }],
    ['claude-chat', async () => { await openChat('chat-claude'); await M.eval(`(() => { const l = document.querySelector('[role=log]'); const s = [...document.querySelectorAll('*')].find((e) => l && e.contains(l) && e.scrollHeight > e.clientHeight + 50 && /auto|scroll/.test(getComputedStyle(e).overflowY)); if (s) s.scrollTop = s.scrollHeight * 0.45; })()`); await sleep(400); }],
    ['claude-approval', async () => { await openChat(live.id); await sleep(500); }, { card: true }],
    ['gemini-chat', async () => { await openChat('chat-gemini'); }],
    ['gemini-approval', async () => { await openChat(liveG.id); await sleep(500); }, { card: true }],
    ['terminal-view', async () => { await openChat('chat-claude'); await click('^Terminal$', '[role=tab], button'); await sleep(900); }],
    ['chat+terminal', async () => { await openChat('chat-claude'); if (!(await M.eval(`!!document.querySelector('[role=tablist][aria-label=Panel]')`))) await click('Toggle right panel'); await sleep(400); await click('^Terminal$'); await sleep(900); }],
    ['chat+files', panelTab('^Files$')],
    ['chat+diff', panelTab('^Diff$')],
    ['project-menu', async () => { await M.eval(`(() => { const r = document.querySelector('[data-project-open]'); const b = r?.getBoundingClientRect(); r?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: b.left + 40, clientY: b.top + 10 })); })()`); await sleep(400); }],
    ['palette', async () => { await key('k', 'metaKey: true,'); await sleep(500); }],
    ['shortcuts-guide', async () => { await key('/', 'metaKey: true,'); await sleep(600); }],
    ['archive', async () => { await clickNav('^Archived'); await sleep(200); }],
    ...PAGES.map((p) => [`settings-${p.toLowerCase()}`, settingsPage(p)]),
  ];
  const setDisplay = async (name) => {
    await reset(); await key(',', 'metaKey: true,'); await sleep(600); await click('^Appearance'); await sleep(400);
    await M.eval(`[...document.querySelectorAll('[role=radiogroup][aria-label="Display size"] [role=radio]')].find((r) => /^${name}/i.test((r.innerText || r.getAttribute('aria-label') || '').trim()))?.click()`);
    await sleep(700); await reset();
  };
  await M.eval(AUDIT);
  const layoutAudit = () => M.eval('JSON.stringify({ out: window.__la(), menus: [...document.querySelectorAll("[role=menu]")].map((m) => { const b = m.getBoundingClientRect(); return b.width > 0 && !(b.left >= -1 && b.right <= innerWidth + 1 && b.bottom <= innerHeight + 1 && b.top >= 0); }).filter(Boolean).length })').then(JSON.parse)
    .then((r) => CATS.filter((c) => c !== 'glass').flatMap((c) => [...new Set(r.out[c])].slice(0, 2).map((x) => `${c}: ${x}`)));

  const all = {};
  const focusAll = {};
  const agg = {};
  for (const theme of THEMES) {
    await setTheme(theme);
    for (const zoomName of ZOOMS) {
      if (zoomName) await setDisplay(zoomName);
      for (const [w, h] of SIZES) {
        for (const dpr of DPRS) {
          await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}})`);
          await sleep(700);
          await M.send('Emulation.setDeviceMetricsOverride', { width: 0, height: 0, deviceScaleFactor: dpr, mobile: false });
          await sleep(400);
          const id = `${THEMES.length > 1 || theme !== 'dark' ? `${theme}-` : ''}${zoomName ? `${zoomName.toLowerCase()}-` : ''}${w}x${h}@${dpr}`; all[id] = {};
          for (const [screen, go, opt] of SCREENS) {
            await reset(); await go().catch((e) => log('screen step failed', screen, String(e).slice(0, 120))); await settleOverlay();
            const m = await M.eval(MEASURE).catch((e) => ({ error: String(e) }));
            all[id][screen] = m;
            if (flag('--shots') || (dpr === 1 && w >= 1920 && !SMALL)) {
              const scale = Math.min(1, 2560 / (w * dpr));
              const r = await M.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: w, height: h, scale } }).catch(() => null);
              if (r) writeFileSync(join(OUT, `${id}-${screen}.png`), Buffer.from(r.data, 'base64'));
            }
            if (m.error) { check(`${id} ${screen}: measured`, false, m.error); continue; }
            const layout = await layoutAudit().catch((e) => [`audit failed: ${e}`]);
            if (flag('--focus')) { const nofocus = await M.eval(FOCUS_AUDIT).catch((e) => [`focus audit failed: ${e}`]); if (nofocus.length) { focusAll[`${id} ${screen}`] = nofocus; layout.push(`focus: ${nofocus.length} control(s) show nothing on keyboard focus: ${nofocus.slice(0, 3).join(', ')}`); } }
            const smallN = Object.values(m.small).reduce((s, v) => s + v.n, 0);
            const tgt = Object.values(m.targets).reduce((s, v) => s + v.n, 0);
            const low = Object.values(m.low).reduce((s, v) => s + v.n, 0);
            const bad = m.menus.filter((x) => !x.ok).length;
            const a2 = (agg[screen] ??= { small: 0, targets: 0, low: 0, clipped: 0, page: 0, menus: 0, layout: 0 });
            a2.small += smallN > 0 ? 1 : 0; a2.targets += tgt > 0 ? 1 : 0; a2.low += low > 0 ? 1 : 0; a2.clipped += m.clipped.length ? 1 : 0; a2.page += m.page ? 1 : 0; a2.menus += bad; a2.layout += layout.length ? 1 : 0;
            const ok = smallN === 0 && tgt === 0 && low === 0 && m.clipped.length === 0 && !m.page && bad === 0 && layout.length === 0;
            const matrixCheck = STRICT ? check : (name, good, detail) => { if (good) check(name, good, detail); else log('WARN', name, JSON.stringify(detail ?? '').slice(0, 300)); };
            matrixCheck(`${id} ${screen}: text >= ${MIN_TEXT_PX}px, targets >= ${MIN_TARGET_PX}px, contrast, no clipping, layout audit, menus anchored`, ok, ok ? undefined : { smallChars: smallN, targets: tgt, lowContrastChars: low, clipped: m.clipped.slice(0, 2), page: m.page, menus: bad, layout: layout.slice(0, 3) });
            if (opt?.card) matrixCheck(`${id} ${screen}: a real approval card is on screen`, await cardUp());
          }
          await key('Escape');
        }
      }
      if (zoomName) await setDisplay('Auto');
    }
  }
  await setTheme('dark');

  // Shortcut-tip toast (IDX-218): a tip must never cover the composer's Send / Attach row, in short windows too.
  if (!SWEEP_ONLY) {
    await M.send('Emulation.setDeviceMetricsOverride', { width: 0, height: 0, deviceScaleFactor: 1, mobile: false });
    await reset(); await key(',', 'metaKey: true,'); await sleep(600); await click('^General'); await sleep(500);
    await M.eval(`(() => { const g = [...document.querySelectorAll('[role=tablist]')].find((t) => /hint/i.test(t.getAttribute('aria-label') || '')); [...(g?.querySelectorAll('[role=tab]') ?? [])].find((t) => /^On$/.test(t.innerText.trim()))?.click(); })()`); await sleep(400);
    // A tip is held back while any chat waits on the user, so the two live approvals are answered first.
    for (const sess of [live, liveG]) {
      for (const pp of (await host.call('session.messages', { id: sess.id })).pendingPermissions ?? []) await host.call('session.answerPermission', { id: sess.id, permissionId: pp.id, decision: 'deny' }).catch(() => undefined);
    }
    await sleep(1500);
    for (const [w, h] of [[720, 480], [800, 480], [1024, 680], [1440, 900]]) {
      await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}})`); await sleep(800);
      // a fresh page, so the in-memory click counts start from the cleared state
      await M.eval(`localStorage.removeItem('idx.shortcuts.learning'); location.reload()`); await sleep(3000);
      await until('sidebar after reload', () => M.eval(`document.querySelectorAll('[data-project-row]').length >= 1 || !!document.querySelector('button[aria-label="Toggle sidebar"]')`), 15000).catch(() => undefined);
      await reset(); await openChat('chat-claude'); await click('^Close panel$'); await sleep(300); // the composer spans the chat column, as in the report
      for (let i = 0; i < 3; i++) { await M.eval(`document.querySelector('button[aria-label="Toggle sidebar"]')?.click()`); await sleep(600); }
      const r = await M.eval(`(() => {
        const t = document.querySelector('[data-toast-region="bottom"] [role=status]'); if (!t) return { shown: false };
        const b = t.getBoundingClientRect(); const hit = [];
        for (const e of document.querySelectorAll('[data-testid=composer-slot] :is(button, textarea, input, [role=tab], [contenteditable=true])')) {
          if (t.contains(e)) continue; const r = e.getBoundingClientRect(); const s = getComputedStyle(e);
          if (r.width < 4 || r.height < 4 || s.visibility === 'hidden' || s.display === 'none') continue;
          const ow = Math.min(b.right, r.right) - Math.max(b.left, r.left); const oh = Math.min(b.bottom, r.bottom) - Math.max(b.top, r.top);
          if (ow > 1 && oh > 1) hit.push((e.getAttribute('aria-label') || e.innerText || e.tagName).trim().slice(0, 24));
        }
        return { shown: true, text: t.textContent.slice(0, 60), covers: hit, inside: b.left >= 0 && b.top >= 0 && b.right <= innerWidth && b.bottom <= innerHeight };
      })()`);
      if (flag('--shots') || !r.shown || r.covers?.length) { const sc = await M.send('Page.captureScreenshot', { format: 'png' }).catch(() => null); if (sc) writeFileSync(join(OUT, `tip-${w}x${h}.png`), Buffer.from(sc.data, 'base64')); }
      check(`tip toast ${w}x${h}: shown, inside the window, covers no composer control (Send, Attach, pickers, the text field)`, r.shown && r.inside && r.covers.length === 0, r);
      await key('Escape'); await M.eval(`document.querySelector('button[aria-label="Toggle sidebar"]')?.click()`); await sleep(400);
    }
    await reset();
  }

  // Display size behaviour (ticket 211): Auto by width, keys, the setting, per window.
  const zoomNow = () => M.eval('outerWidth / innerWidth');
  const setWin = async (w, h) => { await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}})`); await sleep(900); };
  if (!SWEEP_ONLY) {
  await M.send('Emulation.setDeviceMetricsOverride', { width: 0, height: 0, deviceScaleFactor: 1, mobile: false });
  await reset();
  await setWin(1920, 1080);
  check('display: Auto leaves a 1920-wide window at Default (1x)', Math.abs((await zoomNow()) - 1) < 0.01, await zoomNow());
  await setWin(2560, 1440);
  check('display: Auto grows a 2560-wide window (Comfortable, 1.15x)', Math.abs((await zoomNow()) - 1.15) < 0.01, { zoom: await zoomNow(), outer: await M.eval('outerWidth'), inner: await M.eval('innerWidth') });
  await setWin(3840, 2160);
  check('display: Auto grows a 3840-wide window (Extra large, 1.5x)', Math.abs((await zoomNow()) - 1.5) < 0.01, await zoomNow());
  await setWin(1920, 1080);
  await key('=', 'metaKey: true,'); await sleep(500);
  check('display: Cmd+= makes this window one step bigger', Math.abs((await zoomNow()) - 1.15) < 0.01, await zoomNow());
  await key('-', 'metaKey: true,'); await key('-', 'metaKey: true,'); await sleep(500);
  check('display: Cmd+- twice goes down to Compact (0.9x)', Math.abs((await zoomNow()) - 0.9) < 0.01, await zoomNow());
  await key('0', 'metaKey: true, shiftKey: true,'); await sleep(500);
  check('display: Cmd+Shift+0 clears the window override (back to Auto = 1x at 1920)', Math.abs((await zoomNow()) - 1) < 0.01, { zoom: await zoomNow(), outer: await M.eval('outerWidth'), prefs: await M.eval("JSON.parse(localStorage.getItem('idx.prefs')).displaySizeByWindow") });
  await key(',', 'metaKey: true,'); await sleep(600); await click('^Appearance'); await sleep(500);
  await M.eval(`[...document.querySelectorAll('[role=radiogroup][aria-label="Display size"] [role=radio]')].find((r) => /Large/.test(r.innerText || r.getAttribute('aria-label')))?.click()`); await sleep(600);
  check('display: Settings > Display size Large applies 1.3x', Math.abs((await zoomNow()) - 1.3) < 0.01, await zoomNow());
  await M.eval(`[...document.querySelectorAll('[role=radiogroup][aria-label="Display size"] [role=radio]')].find((r) => /Auto/.test(r.innerText || r.getAttribute('aria-label')))?.click()`); await sleep(600);
  await reset();
  }

  // Continuous sweep (ticket 211): the window dragged through every width in 80px steps (16:9 from 720x480 to 3840x2160), then
  // every height in 80px steps at a fixed width, on three screens, at DPR 1 and 2 (every 4th step at DPR 2). Each size audits the
  // real layout (page scroll, off-screen content, clipped text, spill, overlap, squeezed or covered controls) and menu anchoring.
  if ((!flag('--quick') || flag('--sweep')) && !flag('--no-sweep')) {
    await M.eval(AUDIT);
    const audit = async () => {
      const r = await M.eval('JSON.stringify({ vw: innerWidth, out: window.__la(), menus: [...document.querySelectorAll("[role=menu]")].map((m) => { const b = m.getBoundingClientRect(); return b.width > 0 && !(b.left >= -1 && b.right <= innerWidth + 1 && b.bottom <= innerHeight + 1 && b.top >= 0); }).filter(Boolean).length })').then(JSON.parse);
      const bad = CATS.filter((c) => c !== 'glass').flatMap((c) => r.out[c].slice(0, 2).map((x) => `${c}: ${x}`));
      return { vw: r.vw, bad: r.menus ? [...bad, `menu outside the window x${r.menus}`] : bad };
    };
    const SWEEP_SCREENS = [
      ['chat + panel', async () => { await openChat('chat-claude'); if (!(await M.eval(`!!document.querySelector('[role=tablist][aria-label=Panel]')`))) await click('Toggle right panel'); await sleep(250); }],
      ['home', async () => { await click('^Home$'); await sleep(250); }],
      ['project menu', async () => { await openChat('chat-claude'); await M.eval(`(() => { const r = document.querySelector('[data-project-open]'); const b = r?.getBoundingClientRect(); r?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: b.left + 20, clientY: b.top + 8 })); })()`); await sleep(250); }],
    ];
    const sizes = [];
    for (let w = 720, i = 0; w <= 3840; w += 80, i++) sizes.push([w, Math.max(480, Math.min(2160, Math.round((w * 9) / 16))), i]);
    for (let h = 480, i = 0; h <= 2160; h += 80, i++) sizes.push([1440, h, i]);
    const failures = {};
    let audits = 0;
    for (const [w, h, i] of sizes) {
      await setWin(w, h);
      for (const dpr of i % 4 === 0 ? [1, 2] : [1]) {
        await M.send('Emulation.setDeviceMetricsOverride', { width: 0, height: 0, deviceScaleFactor: dpr, mobile: false });
        for (const [name, go] of SWEEP_SCREENS) {
          await reset(); await go().catch(() => undefined);
          if (await click('^Turn off all hints$')) await sleep(250); // a shortcut tip is a toast over the composer: not the layout under test
          const a = await audit(); audits++;
          if (a.bad.length) {
            failures[`${name} ${w}x${h}@${dpr}`] = a.bad;
            if (Object.keys(failures).length <= 12) { const r = await M.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: w, height: h, scale: Math.min(1, 1600 / w) } }).catch(() => null); if (r) writeFileSync(join(OUT, `sweep-fail-${name.replace(/\W+/g, '-')}-${w}x${h}.png`), Buffer.from(r.data, 'base64')); }
          }
        }
      }
    }
    check(`sweep: ${sizes.length} sizes, ${audits} audits: no overflow, clipping, overlap or misplaced menu`, Object.keys(failures).length === 0, Object.fromEntries(Object.entries(failures).slice(0, 6)));
    writeFileSync(join(OUT, 'sweep-failures.json'), JSON.stringify(failures, null, 2));
    for (const [k, v] of Object.entries(failures).slice(0, 12)) log('SWEEP', k, JSON.stringify(v).slice(0, 220));
    await M.send('Emulation.setDeviceMetricsOverride', { width: 0, height: 0, deviceScaleFactor: 1, mobile: false });
  }
  writeFileSync(join(OUT, 'display-metrics.json'), JSON.stringify(all, null, 2));
  if (flag('--focus')) writeFileSync(join(OUT, 'focus-findings.json'), JSON.stringify(focusAll, null, 2));
  console.log('\nScreens with an issue (count of size x DPR combos):');
  for (const [s, v] of Object.entries(agg)) console.log(`  ${s.padEnd(22)} small-text:${v.small} targets:${v.targets} contrast:${v.low} clipped:${v.clipped} page-scroll:${v.page} menus:${v.menus} layout:${v.layout}`);
  host.close();
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 600));
  if (run) log('app output tail:', run.output().slice(-1500));
} finally {
  if (run) await run.close();
}
writeFileSync(join(OUT, 'display-check.json'), JSON.stringify({ list }, null, 2));
const passed = list.filter((r) => r.ok).length;
log(`${passed}/${list.length} passed — results in ${OUT}`);
process.exit(flag('--no-assert') || (passed === list.length && list.length > 0) ? 0 : 1);

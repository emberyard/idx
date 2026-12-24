#!/usr/bin/env node
// Display / readability live check (ticket 211): run before a release that touches type, spacing or layout, after `pnpm build`.
//
//   node scripts/live/display-check.mjs [outDir] [--shard=I/4] [--shots] [--quick] [--no-assert] [--theme=dark|light|both] [--small] [--screens=a,b,settings-drawer] [--matrix-only] [--sizes=WxH,..] [--zooms=Compact,..]   (pnpm live:display)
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
//   width     (ticket 231, IDX-1259) Chat width: Auto / Standard / Wide / Full at 720, 1280, 1920, 2560 and 3840 wide, sidebars open and
//             closed, chat columns on and off, dark and light: transcript and composer edges line up, nothing sticks out of the column,
//             Full uses the whole column, Auto never makes a line longer than CHAT_WIDTH.autoMaxLineChars; the header button, the key,
//             the palette, per-project memory and the window override are driven for real. --width-only runs just this section.
// The continuous sweep (every width and height in 80px steps) runs unless --quick (add --sweep to force it).
// IDX-218: --theme=light|both also runs the matrix in the light theme; --small replaces the size matrix with the small-device one
// (720x480 minimum up to 1440x900) at Display size Compact, Default and Large; every screen also gets the layout audit (spill,
// overlap, covered controls, clipping), the Claude AND Gemini approval cards are on screen (a real card, not an auto-allowed one),
// and a shortcut-tip toast is checked against the composer's Send/Attach row in short windows.
// IDX-230: every chat screen also fails on the same text twice in its chrome (top bar, chat header, composer, limit notice: REPEATS; a planted duplicate proves the audit works) and on a time cut off at the sidebar's edge; --repeats-report writes repeats.json (every repeated string per screen, for triage, never fails).
// --focus adds a keyboard-focus audit; --no-sweep skips the continuous sweep; --shots saves a PNG per screen; --quick runs 3 sizes at DPR 1 only; --report lists size-matrix findings without failing; --sweep-only skips the matrix; --no-assert never fails (audit mode).
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { AUDIT, CATS } from './layout-audit.mjs';
import * as nav from './nav.mjs';
import { ROOT, hold, hostRpc, killLeftovers, launch, log, rendererFor, results, sleep, step as libStep, stallWatch, until, openAllProjects, livePorts } from './lib.mjs';
import { CHAT_WIDTH, LAYOUT, MIN_TARGET_PX, MIN_TEXT_PX, READING_FRAME, TOP_BAR } from '../../packages/protocol/src/config.ts';
import { protocolModule } from './protocol-import.mjs';
import { size as TOKEN_SIZE } from '../../packages/tokens/src/tokens.ts';
// IDX-1433: config-settings-look.ts imports `./x.js` neighbours, which plain Node cannot resolve (a static import crashed this harness).
const { SETTINGS_LOOK, lookLabelOf } = await protocolModule('config-settings-look');
const { TRAFFIC_LIGHTS } = await protocolModule('config-desktop');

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
// IDX-536: --shard=I/4 runs one quarter of the suite so the four can run at once (scripts/live/display-shards.sh). Each shard has its own
// scratch dir (mkdtemp above), its own free debug-port pair (livePorts, IDX-546) and an ephemeral renderer port.
//   1/4 size matrix (first 3 sizes) + narrow drawer   2/4 toast, chat columns, chat width, display size, matrix (last 2 sizes)   3/4 and 4/4 the drag sweep, halves of the 62 sizes
const SHARD_ARG = args.find((a) => a.startsWith('--shard='))?.slice(8);
const [SHARD_I, SHARD_N] = SHARD_ARG ? SHARD_ARG.split('/').map(Number) : [0, 0];
if (SHARD_ARG && (SHARD_N !== 4 || !(SHARD_I >= 1 && SHARD_I <= 4))) { console.error(`bad --shard=${SHARD_ARG}: use 1/4 .. 4/4`); process.exit(2); }
// IDX-491: the whole suite in one app takes about 24 minutes (162 + 174 matrix/column checks and a 62-size drag sweep, one window at a time); callers with a 10 minute tool timeout killed it and read that as a failure.
if (!SHARD_I && !args.some((x) => /^--(quick|matrix-only|sizes=|screens=)/.test(x))) console.log('note IDX-491: unsharded display run, about 24 min. Use `scripts/live/live-lock.sh display pnpm live:display4` (about 7 min under load) and run it in the background.');
const stepT0 = { name: 'start', at: Date.now() };
const step = (name) => { if (SHARD_I) log(`step "${stepT0.name}" took ${Math.round((Date.now() - stepT0.at) / 1000)}s`); stepT0.name = name; stepT0.at = Date.now(); libStep(name); };
const PORTS = await livePorts(['cdp', 'inspector']); // IDX-546: free ports per run (and per shard)
const { list, check } = results();
const SWEEP_ONLY = flag('--sweep-only') || SHARD_I >= 3;
const WIDTH_ONLY = flag('--width-only'); // ticket 231: only the Chat width section (a few minutes)
const OTHER_SECTIONS = !SWEEP_ONLY && !WIDTH_ONLY;
const SMALL = flag('--small');
const themeArg = args.find((a) => a.startsWith('--theme='))?.slice(8) ?? 'dark';
const THEMES = themeArg === 'both' ? ['dark', 'light'] : [themeArg === 'light' ? 'light' : 'dark'];
/** --small: the small-device matrix, each at Display size Compact, Default and Large (1 = Default, named by the Settings radio). */
const SMALL_SIZES = [[720, 480], [800, 480], [900, 600], [1024, 680], [1280, 800], [1440, 900]];
const ZOOMS = SMALL ? (args.find((a) => a.startsWith('--zooms='))?.slice(8).split(',') ?? ['Compact', 'Default', 'Large']) : [null];
const SIZES_ARG = args.find((a) => a.startsWith('--sizes='))?.slice(8).split(',').map((z) => z.split('x').map(Number)); // e.g. --sizes=1920x1080,1280x800
const SIZES_ALL = SWEEP_ONLY || WIDTH_ONLY ? [] : SIZES_ARG ?? (SMALL ? SMALL_SIZES : flag('--quick') ? [[3840, 2160], [1920, 1080], [1280, 800]] : [[3840, 2160], [2560, 1440], [1920, 1080], [1440, 900], [1280, 800]]);
// IDX-536: the size matrix is split between shard 1 (first 3 of 5 sizes) and shard 2 (the rest, after its other sections): about 5 and 6.5 min.
const SIZES = SHARD_I === 1 ? SIZES_ALL.slice(0, Math.ceil(SIZES_ALL.length * 0.6)) : SHARD_I === 2 ? SIZES_ALL.slice(Math.ceil(SIZES_ALL.length * 0.6)) : SIZES_ALL;
const ONLY_SCREENS = args.find((a) => a.startsWith('--screens='))?.slice(10).split(','); // e.g. --screens=settings-accounts,settings-appearance (a fast bisect run)
const MATRIX_ONLY = Symbol('matrix-only'); // --matrix-only: stop after the size matrix and the Settings drawer check (a fast run)
const t0 = Date.now(); let lastProgress = t0;
const repeatsReport = {};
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
    // IDX-273: a link-styled button inside a sentence (a <p> with its own text) is an inline link: the same exemption as a[href].
    if (e.matches('button') && e.parentElement?.matches('p, li') && [...e.parentElement.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 3)) continue;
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
  // IDX-609: the CLI mark, the mode chip and the time never overlap or stick out, the mark sits in the trail right before the time on EVERY row, and no row shows a raw model id.
  for (const row of nav.querySelectorAll('[data-chat-row] > button')) {
    const r = row.getBoundingClientRect(); if (r.width === 0) continue;
    const label = (row.textContent || '').trim().slice(0, 24);
    const parts = [...row.querySelectorAll('[data-row-leading] [data-agent-slot] [data-cli-mark], [data-row-trail] [data-age]')].filter((e) => e.getBoundingClientRect().width > 0 && getComputedStyle(e.closest('[data-row-trail]') ?? e).opacity !== '0');
    for (const e of parts) { const b = e.getBoundingClientRect(); if (b.right > Math.min(edge, r.right) + 0.5 || b.left < r.left - 0.5) out.push('mark/chip/time sticks out: ' + e.tagName + ' in ' + label); }
    for (let i = 0; i < parts.length; i++) for (let j = i + 1; j < parts.length; j++) { const a = parts[i].getBoundingClientRect(); const b = parts[j].getBoundingClientRect(); if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5) out.push('overlap: ' + (parts[i].dataset.cliMark ? 'mark' : parts[i].dataset.modeBadge ? 'chip' : 'time') + ' x ' + (parts[j].dataset.cliMark ? 'mark' : parts[j].dataset.modeBadge ? 'chip' : 'time') + ' in ' + label); }
    const mark = row.querySelector('[data-cli-mark]'); const age = row.querySelector('[data-age]');
    if (mark && !mark.closest('[data-agent-slot]')) out.push('mark outside its slot in ' + label);
    if (mark && age && age.getBoundingClientRect().width > 0) { const m = mark.getBoundingClientRect(); const g = age.getBoundingClientRect(); if (m.left > g.left + 0.5) out.push('mark (first on the row, ticket 1756) after the time in ' + label); }
    const title = row.querySelector('span.truncate'); const t = title && title.getBoundingClientRect(); if (mark && t && mark.getBoundingClientRect().right > t.left + 0.5) out.push('title runs under the mark in ' + label);
    if (/grok-\d/.test(row.textContent || '')) out.push('raw model id in ' + label);
  }
  return [...new Set(out)];
})()`;

/**
 * IDX-230: the same words twice in the chat view's chrome. Collects the visible text of the top bar, the chat header, the composer
 * and the limit banner / usage line above it, and reports any string that appears more than once ("idx" as tab + switcher,
 * "Personal · Claude subscription" in the header and the composer, the weekly-limit notice twice back to back, a model chip
 * twice). Hidden (sr-only, aria-hidden) text and the transcript are not part of it; the sidebar is a list of things, not chrome.
 */
const REPEATS = `(() => {
  const vis = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && +s.opacity > 0.05; };
  const regions = [document.querySelector('header[role=banner]'), ...document.querySelectorAll('header[aria-label=Chat]'), document.querySelector('[data-testid=composer-slot]'), ...document.querySelectorAll('[data-testid=limit-banner], [data-testid=usage-warning]')].filter(Boolean);
  const seen = new Map(); const done = new Set();
  for (const root of regions) {
    if (done.has(root)) continue; done.add(root);
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); let n;
    while ((n = w.nextNode())) {
      const t = n.textContent.replace(/\\s+/g, ' ').trim(); const p = n.parentElement;
      if (t.length < 3 || !/[A-Za-z]{3}/.test(t) || !p || p.closest('.sr-only, svg, [aria-hidden=true], [role=tooltip], kbd, textarea') || !vis(p)) continue;
      const strip = p.closest('[data-strip]');
      (seen.get(t) ?? seen.set(t, []).get(t)).push(strip ? 'strip:' + strip.dataset.strip : (p.closest('[data-testid]')?.dataset.testid ?? p.tagName.toLowerCase()));
    }
  }
  // IDX-1433: the v5 message box strip (IDX-1259, f12f51caf1, composer/ContextStrip.tsx) names the project and where the chat runs on purpose, beside
  // the top bar's crumb and host chip; one copy there plus one elsewhere is the drawing, not a repeat. Two in the chrome outside the strip still fail.
  const byDesign = (where) => where.length === 2 && where.filter((w) => w.startsWith('strip:')).length === 1 && where.some((w) => w === 'strip:project' || w === 'strip:where');
  const cliNamed = new Set(['Claude', 'Gemini CLI', 'Antigravity', 'Grok Build', 'Cursor CLI']);
  return [...seen].filter(([t, where]) => where.length > 1 && !(cliNamed.has(t) && where.length === 2) && !byDesign(where)).map(([t, where]) => t.slice(0, 50) + ' x' + where.length + ' (' + where.slice(0, 3).join(', ') + ')');
})()`;

/**
 * IDX-230 audit mode (--repeats-report): every visible string of a screen's main area (sidebar and the transcript left out)
 * that occurs more than once. Written to repeats.json for a human to triage; it never fails a run.
 */
const SCREEN_REPEATS = `(() => {
  const vis = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && +s.opacity > 0.05; };
  const seen = new Map(); const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n;
  while ((n = w.nextNode())) {
    const t = n.textContent.replace(/\\s+/g, ' ').trim(); const p = n.parentElement;
    if (t.length < 4 || !/[A-Za-z]{4}/.test(t) || !p || p.closest('.sr-only, svg, [aria-hidden=true], [role=tooltip], kbd, textarea, nav[aria-label=Sidebar], [role=log], .xterm, script, style') || !vis(p)) continue;
    (seen.get(t) ?? seen.set(t, []).get(t)).push((p.closest('[role=dialog],[role=menu],header,aside,main,form,section,nav')?.getAttribute('aria-label') ?? p.closest('header,aside,main,form,section,nav')?.tagName.toLowerCase() ?? 'body'));
  }
  return [...seen].filter(([, where]) => where.length > 1).map(([t, where]) => t.slice(0, 60) + ' x' + where.length + ' [' + [...new Set(where)].join(', ') + ']');
})()`;

/** IDX-230: nothing in the sidebar runs past its right edge, and no row's trailing time is cut ("2h" read "2l"). */
/**
 * Ticket 1576: GEOMETRY ONLY (a hidden scratch window draws no native buttons, so their real position is not seen here): the buttons' box is known
 * from TRAFFIC_LIGHTS. Where a header row reserves the inset, the first control starts at least the standard gap after the green button, the
 * row's controls share one centre line (within 1 px, in points), and the sidebar band and the header share the same centre.
 */
const TRAFFIC_AUDIT = `(() => {
  const L = ${JSON.stringify(TRAFFIC_LIGHTS)}; const zoom = outerWidth / innerWidth; const out = [];
  const vis = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const centres = [];
  for (const inset of document.querySelectorAll('[data-traffic-inset]')) {
    const row = inset.parentElement; if (!row || !vis(row)) continue;
    const rr = row.getBoundingClientRect(); const rs = getComputedStyle(row); const pt = parseFloat(rs.paddingTop) || 0; const content = rr.height - pt - (parseFloat(rs.paddingBottom) || 0) - (parseFloat(rs.borderBottomWidth) || 0); const rowC = (rr.top + pt + content / 2) * zoom; centres.push(rowC);
    const need = L.x + L.width + L.gapAfter;
    const controls = [...row.querySelectorAll('button, [role=button], a[href]')].filter((e) => vis(e) && !e.closest('[aria-hidden=true]'));
    const first = controls.sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left)[0];
    if (first && first.getBoundingClientRect().left * zoom < need - 1) out.push('first control starts at ' + Math.round(first.getBoundingClientRect().left * zoom * 10) / 10 + ' pt, needs >= ' + need);
    if (inset.getBoundingClientRect().width * zoom < need - 1) out.push('inset ' + Math.round(inset.getBoundingClientRect().width * zoom * 10) / 10 + ' pt < ' + need);
    for (const c of controls) { const r = c.getBoundingClientRect(); const d = Math.abs((r.top + r.height / 2) * zoom - rowC); if (d > 1) out.push((c.getAttribute('aria-label') || c.tagName) + ' centre off by ' + Math.round(d * 10) / 10 + ' pt'); }
  }
  const header = document.querySelector('header[role=banner]');
  if (header && vis(header) && centres.length) { const r = header.getBoundingClientRect(); const d = Math.abs((r.top + r.height / 2) * zoom - centres[0]); if (d > 1) out.push('header centre differs from the button row by ' + Math.round(d * 10) / 10 + ' pt'); }
  return out;
})()`;

const SIDEBAR_EDGE = `(() => {
  const nav = document.querySelector('nav[aria-label=Sidebar]'); if (!nav) return [];
  const edge = nav.getBoundingClientRect().right; const out = [];
  for (const row of nav.querySelectorAll('[data-chat-row] > button, [data-quick-chat] > button, [data-project-row] button')) {
    const r = row.getBoundingClientRect(); if (r.width === 0) continue;
    for (const t of row.querySelectorAll('.tabular-nums')) {
      const b = t.getBoundingClientRect(); if (b.width === 0 || getComputedStyle(t).opacity === '0') continue;
      if (b.right > Math.min(edge, r.right) + 0.5 || t.scrollWidth > t.clientWidth + 1) out.push('time cut: "' + t.textContent.trim().slice(0, 12) + '" in ' + (row.textContent || '').trim().slice(0, 24) + ' (right ' + Math.round(b.right) + ' vs row ' + Math.round(r.right) + ' / edge ' + Math.round(edge) + ', scroll ' + t.scrollWidth + '/' + t.clientWidth + ')');
    }
  }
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
// IDX-273: a run that gets no answer from the app for STALL_MS fails by step name, kills its own scratch processes and exits 3 (it used to hang).
stallWatch(Number(process.env.IDX_LIVE_STALL_MS ?? 240000), async () => { console.error('app output tail:', run?.output().slice(-1500)); try { run?.app.kill('SIGKILL'); } catch { /* gone */ } killLeftovers(DIR); });
try {
  step('launch and seed');
  run = await launch(DIR, PORTS, ENV);
  let host = await hostRpc(DIR);
  // IDX-764: Simpler is the only layout. labs.set ui.simpler off does not restore the old Settings list or one-line rows.
  const { mkdirSync: mk, writeFileSync: wf } = await import('node:fs');
  const NAMES = ['idx', 'stenograph', 'dubmate-web', 'freshframe', 'ops', 'emberyard-site', 'billing-api', 'mobile-app', 'design-lab', 'data-pipeline', 'docs', 'infra', 'experiments', 'notes'];
  const projects = [];
  for (const nme of NAMES) { const path = join(DIR, 'projects', nme); mk(path, { recursive: true }); wf(join(path, 'README.md'), '# hi\n'); wf(join(path, 'package.json'), '{}\n'); projects.push(await host.call('project.create', { path })); }
  // IDX-230: three quick chats (one with a very long title) so the sidebar's Quick chats rows are on every screen audited.
  const quick = [];
  for (let i = 0; i < 3; i++) quick.push(await host.call('project.createSandbox', { asProject: false }));
  // IDX-478: Gemini chats are seeded on a real Gemini account (since IDX-472 the CLI chip names the account's CLI; on 'personal' it says Claude).
  // IDX-273: since IDX-275 the built-in Gemini account is a sign-in (agy) and `gemini` is only started for an API-key account, so the
  // fake ACP gemini needs one (the key is never sent anywhere: it is the fake's own).
  const geminiAcct = await host.call('account.create', { kind: 'gemini-api-key', label: 'Gemini API key (fake)', config: { apiKey: 'fake-key-never-sent' } });
  host.close();
  await run.close();
  run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);

  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const now = Date.now();
  const sess = (id, projectId, kind, title, status = 'idle', ago = 60_000) => db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at)
    VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`).run(id, projectId, kind === 'gemini' ? geminiAcct.id : 'personal', kind, title, status, now - ago - 1000, now - ago, now - ago);
  const main = projects[0];
  ['Plan the Q4 budget review with finance', 'Hi', 'A deliberately very long quick chat title that must never push its time out of the sidebar edge'].forEach((t, i) => sess(`chat-q${i}`, quick[i].id, 'claude', t, 'idle', 7_200_000 + i * 60_000));
  sess('chat-claude', main.id, 'claude', 'Sidebar shows a chat twice after rename');
  sess('chat-gemini', main.id, 'gemini', 'Compare list virtualisation options', 'idle', 120_000);
  const TITLES = ['Fix flaky archive test', 'Draft release notes', 'Why is the terminal restore slow', 'Add keyboard shortcut for panels', 'Review the permissions copy', 'Estimate display work', 'Rename project dialog', 'Tidy settings headers'];
  TITLES.forEach((t, i) => sess(`chat-m${i}`, main.id, i % 3 === 2 ? 'gemini' : 'claude', t, i === 1 ? 'working' : i === 4 ? 'needs_you' : 'idle', 300_000 + i * 600_000));
  projects.slice(1).forEach((p, pi) => { for (let i = 0; i < 1 + (pi % 4); i++) sess(`chat-p${pi}-${i}`, p.id, i % 2 ? 'gemini' : 'claude', ['Landing page copy', 'Investigate slow query', 'Bump dependencies', 'Write migration', 'Explain this stack trace'][(pi + i) % 5], 'idle', 900_000 + pi * 1_800_000 + i * 300_000); });
  // IDX-609: rows that carry every part of the trail: a Grok and a Cursor chat (CLI mark), a user-named chat, and a Bypass chat (mode chip), with a short and a very long title each.
  sess('chat-grok', main.id, 'grok', 'Hi', 'idle', 90_000);
  sess('chat-cursor', main.id, 'cursor', 'A deliberately very long auto title that has to give way to the mark, the mode chip and the time', 'idle', 36_000_000);
  sess('chat-bypass', main.id, 'claude', 'Short', 'idle', 100_000);
  db.prepare("UPDATE sessions SET permission_mode = 'bypass' WHERE id = 'chat-bypass'").run();
  db.prepare("UPDATE sessions SET title_source = 'user', title = 'universal-work' WHERE id = 'chat-gemini'").run();
  db.prepare("UPDATE sessions SET model = 'grok-4.7-build-fast' WHERE id = 'chat-grok'").run();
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
  // IDX-764: look.new is finished. Auto follows DISPLAY.autoNewLook (3840 → Large, 1.3x), not the classic Extra large 1.5x.
  await host.call('labs.set', { id: 'usage.cost-bar', state: 'off' });
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const M = await rendererFor(PORTS, first.id);
  await openAllProjects(M);
  await until('sidebar', () => M.eval(`document.querySelectorAll('[data-project-row]').length >= 3`));
  await M.eval(`window.__idxTest.actions.setNav({ quickOpen: true })`).catch(() => undefined); // IDX-230: the Quick chats rows are on screen
  await M.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => undefined); // a hidden window is never "focused": without this :focus-visible never applies
  await M.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await M.eval(`document.documentElement.dataset.theme = 'dark'`);
  // Real approval cards (a SERIOUS command is never auto-answered; focus is reported so nothing is judged "away").
  const live = await host.call('session.create', { projectId: main.id, kind: 'claude', profileId: 'personal', permissionMode: 'ask' });
  await host.call('approvals.focus', { windowId: first.id, focused: true, sessionId: live.id });
  await host.call('session.send', { id: live.id, input: { text: '!sudo' } });
  const liveG = await host.call('session.create', { projectId: main.id, kind: 'gemini', profileId: geminiAcct.id, meteredConsent: true, permissionMode: 'ask' });
  await host.call('session.send', { id: liveG.id, input: { text: '!permission sudo rm -rf node_modules && pnpm install' } });
  const setTheme = async (t) => { await M.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: t }] }); await M.eval(`document.documentElement.dataset.theme = ${JSON.stringify(t)}`); await sleep(200); };

  const click = (re, sel = 'button, [role=tab], a, [role=menuitem]') => M.eval(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => new RegExp(${JSON.stringify(re)}, 'i').test((x.getAttribute('aria-label') || x.title || x.innerText || '').trim().split('\\n')[0])); if (b) b.click(); return !!b; })()`);
  const key = (k, mods = '') => M.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, ${mods} bubbles: true }))`);
  // IDX-1433: chats, Settings pages, panes and the start screen are opened through the window's store (nav.mjs), not by clicking sidebar words:
  // the sidebar rows, the "Accounts" word and the panel tablist are gone or renamed (SCR audit 25 Nov, bbe30a1ba0). The sidebar stays as it was.
  const openChat = async (id) => { await nav.chat(M, id); await sleep(400); };
  const openSettings = async (target) => { await nav.settings(M, target); await sleep(300); };
    const openPane = async (name) => { await nav.pane(M, name); await sleep(900); };
  const openNewChat = async () => { await nav.newChat(M, null); await sleep(300); };
  const openProjectsPage = async () => { await M.eval(`window.__idxTest.actions.openBrowser({ kind: 'projects' })`); await until('Projects page', () => M.eval(`!!document.querySelector('[data-projects-page]')`), 8000); };
  /** The sidebar overlay (a narrow window) is not the screen under test: close it. A docked sidebar has its own column. */
  const settleOverlay = async () => {
    if (await M.eval(`!!document.querySelector('nav[aria-label=Sidebar]') && !document.querySelector('[data-testid=sidebar-column]')`)) { await click('^Toggle sidebar$'); await sleep(400); }
    // IDX-1207: the audit measures a still screen. A pane opening (220 ms), a status pill sliding in or sidebar rows re-sorting (FLIP) were
    // caught half way and read as overlaps. Wait (at most 3 s) until no finite animation or transition is running; loops (spinners) are ignored.
    await until('animations settled', () => M.eval(`document.getAnimations().filter((a) => a.playState === 'running' && (a.effect?.getTiming?.().iterations ?? 1) !== Infinity).length === 0 || null`), 3000).catch(() => null);
  };
  // IDX-1433: the Archive and Projects pages are views of their own now (openArchive / openBrowser); a screen after them must not inherit them.
  const reset = async () => { await M.eval(`(() => { const t = window.__idxTest; if (t && ['archive', 'projects'].includes(t.getState().view)) t.setState({ view: 'chat' }); })()`).catch(() => undefined); await M.eval(`document.querySelectorAll('[data-panel-toggle][aria-pressed=true]').forEach((b) => b.click())`).catch(() => undefined); await key('Escape'); if (!(await click('^Back to chats')) && (await M.eval(`!!document.querySelector('[data-settings-layout]')`))) { await click('^Toggle sidebar$'); await sleep(400); await click('^Back to chats'); } await sleep(300); await key('Escape'); await M.eval(`document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`); await M.eval(`document.querySelectorAll('[role=status] button[aria-label=Dismiss]').forEach((b) => b.click())`); await sleep(200); };
  // In a narrow window the Settings list is a drawer: open it, pick the section, and (IDX app fix) it closes itself again.
  const settingsPage = (target, look) => async () => { await openSettings(target); if (look) { await M.eval(`document.querySelector('[data-testid=settings-nav-${look}]')?.click()`); await sleep(300); } };
  // Simpler nav is ten sections. Shortcuts is its own section. Archive opens from a row on Data. Connections is a tab under Accounts, Diagnostics under About.
  // IDX-1433: the page list is the Settings list itself (SETTINGS_LOOK.items, IDX-1441), one screen per stored page it opens on.
  // IDX-1433 (review): one screen per list row, not per stored page: Limits, Voice and Notifications share stored pages with other rows.
  const LOOK_ITEMS = SETTINGS_LOOK.items.filter((x) => !x.devOnly);
  const PAGES = flag('--quick') ? LOOK_ITEMS.filter((i) => i.id === 'appearance') : LOOK_ITEMS;
  /** An approval card of the open chat: the tool card with its Allow / Deny buttons (not an auto-allowed note). */
  const cardUp = () => M.eval(`(() => { /* IDX-955: a serious request leads with Deny and offers Review, not Allow (#753) */ return !!document.querySelector('[data-testid=approval-allow],[data-testid=approval-review]') && !!document.querySelector('[data-testid=approval-deny]'); })()`);
  const SCREENS = [
    ['projects', openProjectsPage],
    ['new-chat', openNewChat],
    ['claude-chat', async () => { await openChat('chat-claude'); await M.eval(`(() => { const l = document.querySelector('[role=log]'); const s = [...document.querySelectorAll('*')].find((e) => l && e.contains(l) && e.scrollHeight > e.clientHeight + 50 && /auto|scroll/.test(getComputedStyle(e).overflowY)); if (s) s.scrollTop = s.scrollHeight * 0.45; })()`); await sleep(400); }],
    ['claude-approval', async () => {
      await until('claude permission pending', async () => ((await host.call('session.messages', { id: live.id })).pendingPermissions ?? []).length >= 1, 25000).catch(() => null);
      await M.eval(`window.__idxTest.actions.openChat(${JSON.stringify(main.id)}, ${JSON.stringify(live.id)})`);
      await until('claude approval card', cardUp, 12000).catch(() => null);
    }, { card: true }],
    ['gemini-chat', async () => { await openChat('chat-gemini'); }],
    ['gemini-approval', async () => {
      await until('gemini permission pending', async () => ((await host.call('session.messages', { id: liveG.id })).pendingPermissions ?? []).length >= 1, 25000).catch(() => null);
      await M.eval(`window.__idxTest.actions.openChat(${JSON.stringify(main.id)}, ${JSON.stringify(liveG.id)})`);
      await until('gemini approval card', cardUp, 12000).catch(() => null);
    }, { card: true }],
    // IDX-1433 (review): 'terminal-view' (the chat shown as its CLI's terminal, the old Chat | Terminal switch) is now Show terminal (⌥⌘.), which
    // hands the conversation to a real `claude --resume` TUI; this suite's fake Claude is the SDK one, not a TUI, so that screen is left to
    // live:termstart and live:terminals. It had become a copy of chat+terminal under another name.
    ['chat+terminal', async () => { await openChat('chat-claude'); await openPane('terminal'); }],
    ['chat+files', async () => { await openChat('chat-claude'); await openPane('files'); }],
    ['chat+diff', async () => { await openChat('chat-claude'); await openPane('diff'); }],
    ['chat+details', async () => { await openChat('chat-claude'); await openPane('info'); }],
    ['project-menu', async () => { await M.eval(`(() => { const r = document.querySelector('[data-project-open]'); const b = r?.getBoundingClientRect(); r?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: b.left + 40, clientY: b.top + 10 })); })()`); await sleep(400); }],
    ['palette', async () => { await key('k', 'metaKey: true,'); await sleep(500); }],
    ['shortcuts-guide', async () => { await key('/', 'metaKey: true,'); await sleep(600); }],
    ['archive', async () => { await M.eval(`window.__idxTest.actions.openArchive()`); await sleep(500); }],
    ['shortcuts', settingsPage('shortcuts')],
    ['connections', settingsPage('connections')],
    ['diagnostics', settingsPage('diagnostics')],
    ...PAGES.map((p) => [`settings-${p.id}`, settingsPage(p.section, p.id)]),
  ];
  const setDisplay = async (name) => {
    await reset(); await openSettings('appearance');
    await M.eval(`[...document.querySelectorAll('[role=radiogroup][aria-label="Display size"] [role=radio]')].find((r) => /^${name}/i.test((r.innerText || r.getAttribute('aria-label') || '').trim()))?.click()`);
    await sleep(700); await reset();
  };
  await M.eval(AUDIT);
  const layoutAudit = () => M.eval('JSON.stringify({ out: window.__la(), menus: [...document.querySelectorAll("[role=menu]")].map((m) => { const b = m.getBoundingClientRect(); return b.width > 0 && !(b.left >= -1 && b.right <= innerWidth + 1 && b.bottom <= innerHeight + 1 && b.top >= 0); }).filter(Boolean).length })').then(JSON.parse)
    .then((r) => CATS.filter((c) => c !== 'glass').flatMap((c) => [...new Set(r.out[c])].slice(0, 2).map((x) => `${c}: ${x}`)));

  step('repeat audit self-test');
  // IDX-230 self-test: the repeat audit must see a repeat. Two copies of one phrase are put into the top bar and the composer of the
  // real chat view; REPEATS has to name it (and name nothing before). Otherwise a quietly broken audit would pass every screen.
  // IDX-1609 (QA-19): a failing (or throwing) self-test is ONE failed check; the matrix and the drag sweep still run and report their own results.
  try {
    await reset(); await openChat('chat-claude');
    const before = await M.eval(REPEATS);
    await M.eval(`for (const sel of ['header[role=banner]', '[data-testid=composer-slot]']) { const s = document.createElement('span'); s.dataset.probe = '1'; s.textContent = 'Personal probe account'; s.style.cssText = 'position:absolute;left:4px;top:4px'; document.querySelector(sel).appendChild(s); }`);
    const probed = await M.eval(REPEATS);
    await M.eval(`document.querySelectorAll('[data-probe]').forEach((e) => e.remove())`);
    check('repeat audit self-test: clean chat has no repeat, a planted duplicate is named', before.length === 0 && probed.some((x) => x.startsWith('Personal probe account x2')), { before, probed });
  } catch (e) { check('repeat audit self-test: ran to the end', false, String(e?.stack ?? e).slice(0, 400)); }
  const all = {};
  const focusAll = {};
  const agg = (globalThis.__agg = {});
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
            if (ONLY_SCREENS && !ONLY_SCREENS.includes(screen)) continue;
            if (Date.now() - lastProgress > 60000) { lastProgress = Date.now(); log(`progress: ${Math.round((Date.now() - t0) / 60000)} min in, at ${id} ${screen}, ${list.filter((r) => r.ok).length} pass / ${list.filter((r) => !r.ok).length} fail so far`); }
            step(`screens: ${id} ${screen}`);
            await reset();
            // ticket 1872: a screen that could not be reached is a failure, not a pass on whatever was left on the window.
            await go().catch((e) => check(`${id} ${screen}: the screen opens`, false, String(e).slice(0, 200))); await settleOverlay();
            const m = await M.eval(MEASURE).catch((e) => ({ error: String(e) }));
            all[id][screen] = m;
            if (flag('--shots') || (dpr === 1 && w >= 1920 && !SMALL)) {
              const scale = Math.min(1, 2560 / (w * dpr));
              const r = await M.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: w, height: h, scale } }).catch(() => null);
              if (r) writeFileSync(join(OUT, `${id}-${screen}.png`), Buffer.from(r.data, 'base64'));
            }
            if (m.error) { check(`${id} ${screen}: measured`, false, m.error); continue; }
            const layout = await layoutAudit().catch((e) => [`audit failed: ${e}`]);
            // IDX-230: the same text twice in the chrome, and a cut-off time in the sidebar, are findings like any layout one.
            if (['claude-chat', 'gemini-chat', 'new-chat', 'claude-approval', 'gemini-approval', 'chat+terminal', 'chat+files', 'chat+diff'].includes(screen)) {
              const reps = await M.eval(REPEATS).catch((e) => [`repeat audit failed: ${e}`]);
              if (reps.length) layout.push(`repeat: ${reps.slice(0, 3).join('; ')}`);
            }
            if (flag('--repeats-report')) {
              (repeatsReport[`${screen}`] ??= {})[id] = await M.eval(SCREEN_REPEATS).catch(() => []);
              // what is painted at the window's left edge, mid-height (a small widget there was reported: is it ours?)
              (repeatsReport[`${screen}`] ??= {})[`${id} left-edge`] = await M.eval(`[[5, innerHeight / 2], [5, innerHeight * 0.4], [2, innerHeight / 2]].map(([x, y]) => document.elementsFromPoint(x, y).map((e) => e.tagName.toLowerCase() + (e.getAttribute('aria-label') ? '[' + e.getAttribute('aria-label') + ']' : '') + (typeof e.className === 'string' && e.className ? '.' + e.className.split(' ')[0] : '')).slice(0, 5))`).catch(() => []);
            }
            const trafficFindings = await M.eval(TRAFFIC_AUDIT).catch((e) => [`traffic audit failed: ${e}`]);
            if (trafficFindings.length) layout.push(`traffic lights (geometry only): ${trafficFindings.slice(0, 3).join('; ')}`);
            const edge = await M.eval(SIDEBAR_EDGE).catch((e) => [`sidebar edge audit failed: ${e}`]);
            if (edge.length) layout.push(`sidebar: ${edge.slice(0, 2).join('; ')}`);
            if (flag('--focus')) { const nofocus = await M.eval(FOCUS_AUDIT).catch((e) => [`focus audit failed: ${e}`]); if (nofocus.length) { focusAll[`${id} ${screen}`] = nofocus; layout.push(`focus: ${nofocus.length} control(s) show nothing on keyboard focus: ${nofocus.slice(0, 3).join(', ')}`); } }
            const smallN = Object.values(m.small).reduce((s, v) => s + v.n, 0);
            const tgt = Object.values(m.targets).reduce((s, v) => s + v.n, 0);
            const low = Object.values(m.low).reduce((s, v) => s + v.n, 0);
            const bad = m.menus.filter((x) => !x.ok).length;
            const a2 = (agg[screen] ??= { small: 0, targets: 0, low: 0, clipped: 0, page: 0, menus: 0, layout: 0 });
            a2.small += smallN > 0 ? 1 : 0; a2.targets += tgt > 0 ? 1 : 0; a2.low += low > 0 ? 1 : 0; a2.clipped += m.clipped.length ? 1 : 0; a2.page += m.page ? 1 : 0; a2.menus += bad; a2.layout += layout.length ? 1 : 0;
            const ok = smallN === 0 && tgt === 0 && low === 0 && m.clipped.length === 0 && !m.page && bad === 0 && layout.length === 0;
            const matrixCheck = STRICT ? check : (name, good, detail) => { if (good) check(name, good, detail); else log('WARN', name, JSON.stringify(detail ?? '').slice(0, 300)); };
            if (process.env.IDX_DEBUG_HEADER && !ok) log('HEADER ' + await M.eval(`JSON.stringify([...document.querySelectorAll('header[role=banner] *')].filter((e) => e.children.length < 4 || e.dataset.testid).map((e) => { const r = e.getBoundingClientRect(); return [e.tagName, e.dataset.testid || e.getAttribute('aria-label') || (e.className && String(e.className).slice(0, 50)), Math.round(r.left), Math.round(r.width), (e.innerText || '').slice(0, 20)]; }).filter((x) => x[3] > 0).slice(0, 80))`));
            matrixCheck(`${id} ${screen}: text >= ${MIN_TEXT_PX}px, targets >= ${MIN_TARGET_PX}px, contrast, no clipping, layout audit, menus anchored`, ok, ok ? undefined : { smallChars: smallN, targets: tgt, ...(tgt ? { targetNames: Object.entries(m.targets).slice(0, 3).map(([k, v]) => `${k} ${v.size}`) } : {}), lowContrastChars: low, ...(low ? { lowNames: Object.entries(m.low).slice(0, 3).map(([k, v]) => `${k} ${v.ratio}:1 "${v.sample}"`) } : {}), clipped: m.clipped.slice(0, 2), page: m.page, menus: bad, layout: layout.slice(0, 3) });
            if (opt?.card) matrixCheck(`${id} ${screen}: a real approval card is on screen`, await cardUp());
          }
          await key('Escape');
        }
      }
      if (zoomName) await setDisplay('Auto');
    }
  }
  await setTheme('dark');

  step('narrow drawer');
  // Under LAYOUT.settingsTopNavBelow (1100) the Settings list is a picker at the top of the column, not a sidebar drawer
  // (ticket 1165). Choosing a page must not leave nav[Settings] or nav[Sidebar] covering the page. Fast: 720x480 only.
  if (OTHER_SECTIONS && SHARD_I !== 2 && (!ONLY_SCREENS || ONLY_SCREENS.includes('settings-drawer'))) {
    await M.send('Emulation.setDeviceMetricsOverride', { width: 0, height: 0, deviceScaleFactor: 1, mobile: false });
    await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:720,height:480})`); await sleep(900);
    await reset(); await key(',', 'metaKey: true,'); await sleep(600);
    const navUp = (label) => M.eval(`(document.querySelector('nav[aria-label=${label}]')?.getBoundingClientRect().width ?? 0) > 0`);
    const topNav = () => M.eval(`!!document.querySelector('[data-testid=settings-top-nav]')`);
    await until('settings top nav', topNav, 4000);
    check('narrow Settings: the section list is the top picker and nothing covers the page', (await topNav()) && !(await navUp('Settings')) && !(await navUp('Sidebar')));
    const pick = async (label) => {
      const opened = await click('^Settings page:', 'button');
      await sleep(300);
      const chosen = await click(`^${label}$`, '[role=menuitem], [role=menuitemcheckbox]');
      await sleep(500);
      return opened && chosen;
    };
    // IDX-1441: labels read from the one Settings list (the rows a stored page opens on).
    const navLabel = (id) => lookLabelOf(id);
    for (const label of [navLabel('profiles'), navLabel('appearance'), navLabel('data'), navLabel('permissions')]) {
      const chosen = await pick(label);
      const bad = await layoutAudit().catch((e) => [`audit failed: ${e}`]);
      const shows = await M.eval(`(() => { const b = [...document.querySelectorAll('button')].find((x) => /^Settings page:/i.test(x.getAttribute('aria-label') || '')); return b ? b.getAttribute('aria-label') : ''; })()`);
      check(`narrow Settings: choosing ${label} leaves no covering drawer`, chosen && !(await navUp('Settings')) && !(await navUp('Sidebar')) && bad.length === 0 && String(shows).includes(label), { chosen, shows, drawerStillOpen: await navUp('Settings'), bad: bad.slice(0, 2) });
    }
    // Data names where the archive lives and does not offer Open the Archive (IDX-1165). Archived is a Projects tab, and it must not sit under a drawer.
    await M.eval(`window.__idxTest.actions.openArchive()`); await sleep(500);
    {
      const bad = await layoutAudit().catch((e) => [`audit failed: ${e}`]);
      // IDX-1221 (#1100): the Archive is its own page (view 'archive', titled Archive in the header), no longer a Projects tab.
      const onArchive = await M.eval(`(() => { const tab = [...document.querySelectorAll('[role=tab]')].find((t) => /^Archived\\b/i.test((t.textContent || '').trim())); return tab?.getAttribute('aria-selected') === 'true' || (window.__idxTest.getState().view === 'archive' && document.querySelector('[data-testid=topbar-title]')?.textContent.trim() === ${JSON.stringify(TOP_BAR.viewTitle.archive)}); })()`);
      check('narrow Settings: the Archive page leaves no drawer covering it', onArchive && !(await navUp('Settings')) && !(await navUp('Sidebar')) && bad.length === 0, { onArchive, bad: bad.slice(0, 2) });
    }
    await click('^Back to chats$');
    check('narrow Settings: Back to chats leaves no drawer open over the chat', await hold('drawers stay closed', async () => !(await navUp('Sidebar')) && !(await navUp('Settings')), 800));
    await reset();
  }
  // ticket 1577: Settings is a page in the content area. At a wide size the main sidebar stays beside it, the section list is a column inside
  // the content sheet, and a click on a chat row in the sidebar leaves Settings for that chat.
  if (OTHER_SECTIONS && SHARD_I !== 2 && (!ONLY_SCREENS || ONLY_SCREENS.includes('settings-drawer'))) {
    await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:900})`); await sleep(700);
    await reset(); await key(',', 'metaKey: true,');
    await until('settings nav in content', () => M.eval(`!!document.querySelector('[data-sheet] [data-testid=settings-nav]')`), 4000);
    const facts = await M.eval(`(() => { const sb = document.querySelector('nav[aria-label=Sidebar]'); const sheet = document.querySelector('[data-sheet]'); const nav = document.querySelector('[data-testid=settings-nav]'); const r = (e) => e?.getBoundingClientRect(); return { sidebarW: r(sb)?.width ?? 0, navInSheet: !!sheet?.contains(nav), navLeftOfPage: (r(nav)?.right ?? 0) <= (r(document.querySelector('[data-testid=settings-column]'))?.left ?? 0) + 1, pressed: document.querySelector('[data-testid=settings-button]')?.getAttribute('aria-pressed') }; })()`);
    check('wide Settings: the main sidebar stays, the section list is inside the content sheet, the foot icon is active', facts.sidebarW > 100 && facts.navInSheet && facts.navLeftOfPage && facts.pressed === 'true', facts);
    const left = await M.eval(`(() => { const row = document.querySelector('nav[aria-label=Sidebar] [data-session-id], nav[aria-label=Sidebar] [data-chat-row]'); if (!row) return 'no-row'; (row.querySelector('button, [role=button]') ?? row).click(); return 'clicked'; })()`);
    if (left === 'clicked') check('wide Settings: a chat row in the sidebar leaves Settings', await until('settings left', () => M.eval(`!document.querySelector('[data-settings-page]')`), 3000).then(() => true).catch(() => false));
    await reset();
  }
  if (flag('--matrix-only') || SHARD_I === 1) throw MATRIX_ONLY;

  step('shortcut tip toast');
  const TIP_SEL = '[data-hint-slot] [role=status], [data-hint-slot] [data-toast]';
  // Shortcut-tip toast (IDX-218): a tip must never cover the composer's Send / Attach row, in short windows too.
  if (OTHER_SECTIONS) {
    await M.send('Emulation.setDeviceMetricsOverride', { width: 0, height: 0, deviceScaleFactor: 1, mobile: false });
    await reset();
    // IDX-1165: the hints switch lives on Keyboard, not General. IDX-1190 (#988, 57c25b7b8) makes a hint one line, once per shortcut.
    await openSettings('shortcuts');
    await M.eval(`(() => { const s = [...document.querySelectorAll('[role=switch]')].find((t) => /hint/i.test(t.getAttribute('aria-label') || '')); if (s && !s.checked) s.click(); })()`); await sleep(400);
    // A tip is held back while any chat waits on the user, so the two live approvals are answered first.
    for (const sess of [live, liveG]) {
      for (const pp of (await host.call('session.messages', { id: sess.id })).pendingPermissions ?? []) await host.call('session.answerPermission', { id: sess.id, permissionId: pp.id, decision: 'deny' }).catch(() => undefined);
    }
    await until('approvals cleared', async () => {
      for (const sess of [live, liveG]) {
        if (((await host.call('session.messages', { id: sess.id })).pendingPermissions ?? []).length) return null;
      }
      return true;
    }, 8000).catch(() => null);
    for (const [w, h] of [[720, 480], [800, 480], [1024, 680], [1440, 900]]) {
      await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}})`); await sleep(800);
      // a fresh page, so the in-memory click counts start from the cleared state
      await M.eval(`localStorage.removeItem('idx.shortcuts.learning'); location.reload()`);
      await until('sidebar after reload', () => M.eval(`document.querySelectorAll('[data-project-row]').length >= 1 || !!document.querySelector('button[aria-label="Toggle sidebar"], button[aria-label="Open sidebar"]')`), 15000).catch(() => undefined);
      await reset();
      // A hint is held back while any chat waits (ticket 183). The seed marks chat-m4 needs_you (IDX-1159 keeps that status as a wait even with no card). Clear it for this step only, and answer every live request.
      for (const sess of await host.call('session.list', {}).catch(() => [])) {
        for (const pp of (await host.call('session.messages', { id: sess.id })).pendingPermissions ?? []) await host.call('session.answerPermission', { id: sess.id, permissionId: pp.id, decision: 'deny' }).catch(() => undefined);
      }
      await M.eval(`(() => { const t = window.__idxTest; const s = t.getState(); const sessions = Object.fromEntries(Object.entries(s.sessions).map(([id, sess]) => [id, sess.status === 'needs_you' ? { ...sess, status: 'idle' } : sess])); t.setState({ sessions, permissions: {}, attention: (s.attention ?? []).filter((a) => a.kind === 'done') }); t.learn.getState().set({ clicks: {}, keys: {}, shown: {}, learned: {}, muted: {}, since: {}, resurfaced: {}, lastShownAt: 0 }); t.prefs.getState().update({ showShortcutHints: true }); t.actions.openChat(${JSON.stringify(main.id)}, 'chat-claude'); })()`);
      await sleep(700);
      await click('^Close panel$'); await sleep(300); // the composer spans the chat column, as in the report
      // Under 1100px the control is "Open sidebar" (icon rail, ticket 1183), not "Toggle sidebar". Either click teaches ⌘B. The first tip is due at 3 clicks.
      for (let i = 0; i < 8; i++) {
        await M.eval(`(() => { const b = [...document.querySelectorAll('button[aria-label="Toggle sidebar"], button[aria-label="Open sidebar"]')].find((e) => { const r = e.getBoundingClientRect(); return r.width > 4 && r.height > 4; }); b?.click(); })()`);
        await sleep(500);
        if (await M.eval(`!!document.querySelector(${JSON.stringify(TIP_SEL)})`)) break;
      }
      // IDX-1207 (#1141/#1143): a shortcut tip is passive: it sits in the sidebar's footer slot (data-hint-slot), never over the chat. With
      // the sidebar hidden it is not drawn (it still counts), so the sidebar is brought back once to read it.
      if (!(await M.eval(`!!document.querySelector(${JSON.stringify(TIP_SEL)})`))) {
        await M.eval(`(() => { const b = [...document.querySelectorAll('button[aria-label="Toggle sidebar"], button[aria-label="Open sidebar"]')].find((e) => { const r = e.getBoundingClientRect(); return r.width > 4 && r.height > 4; }); b?.click(); })()`);
        await until('tip in the sidebar', () => M.eval(`!!document.querySelector(${JSON.stringify(TIP_SEL)})`), 3000).catch(() => null);
      }
      const r = await M.eval(`(() => {
        const t = document.querySelector(${JSON.stringify(TIP_SEL)}); if (!t) return { shown: false };
        const b = t.getBoundingClientRect(); const hit = [];
        for (const e of document.querySelectorAll('[data-testid=composer-slot] :is(button, textarea, input, [role=tab], [contenteditable=true])')) {
          if (t.contains(e)) continue; const r = e.getBoundingClientRect(); const s = getComputedStyle(e);
          if (r.width < 4 || r.height < 4 || s.visibility === 'hidden' || s.display === 'none') continue;
          const ow = Math.min(b.right, r.right) - Math.max(b.left, r.left); const oh = Math.min(b.bottom, r.bottom) - Math.max(b.top, r.top);
          if (ow > 1 && oh > 1) hit.push((e.getAttribute('aria-label') || e.innerText || e.tagName).trim().slice(0, 24));
        }
        // A narrow window shows the sidebar as an overlay over the chat (the user opened it; it closes on a pick): the tip is part of it then,
        // so only a docked sidebar (beside the chat, not over it) must keep the tip clear of the composer.
        const nav = t.closest('nav[aria-label=Sidebar]') ?? document.querySelector('nav[aria-label=Sidebar]'); const nr = nav?.getBoundingClientRect();
        const slot = document.querySelector('[data-testid=composer-slot]')?.getBoundingClientRect();
        const overlay = !!(nr && slot && nr.right > slot.left + 1);
        return { shown: true, inSidebar: !!t.closest('[data-hint-slot]'), overlay, text: t.textContent.slice(0, 60), covers: overlay ? [] : hit, coveredInOverlay: overlay ? hit : undefined, inside: b.left >= 0 && b.top >= 0 && b.right <= innerWidth && b.bottom <= innerHeight };
      })()`);
      if (flag('--shots') || !r.shown || r.covers?.length) { const sc = await M.send('Page.captureScreenshot', { format: 'png' }).catch(() => null); if (sc) writeFileSync(join(OUT, `tip-${w}x${h}.png`), Buffer.from(sc.data, 'base64')); }
      check(`tip ${w}x${h}: shown in the sidebar's tip slot, inside the window, covers no composer control (Send, Attach, pickers, the text field)`, r.shown && r.inSidebar && r.inside && r.covers.length === 0, r);
      await key('Escape'); await M.eval(`document.querySelector('button[aria-label="Toggle sidebar"]')?.click()`); await sleep(400);
    }
    await reset();
  }

  step('sidebar row marks');
  // IDX-609: at the narrowest, default and widest sidebar (the splitter's min, default and max), on a wide window (two-line rows with the about line) and a laptop one, the CLI mark, the mode chip and the time never collide or stick out.
  if (SHARD_I === 0 || SHARD_I === 2) {
    const sbw = LAYOUT.sidebar;
    // IDX-617: the CLI mark and the second line are off by default (Settings ▸ Sidebar); the geometry below is checked with them ON (the crowded case).
    // The shortcut-tip step can leave the sidebar closed. Open it before counting rows. The mark count stays the same.
    if (await M.eval(`document.querySelectorAll('nav[aria-label=Sidebar] [data-chat-row]').length`) < 1) {
      await M.eval(`document.querySelector('button[aria-label="Open sidebar"], button[aria-label="Toggle sidebar"]')?.click()`);
      await sleep(500);
    }
    const defaultMarks = await M.eval(`document.querySelectorAll('nav[aria-label=Sidebar] [data-chat-row] [data-cli-mark]').length`);
    // IDX-1190: company-coloured CLI marks live in the row trail (hidden until hover). The hover text still names the CLI.
    check('sidebar rows: each other-CLI chat row carries a CLI mark in its trail (IDX-1190), hidden until hover', defaultMarks >= 3, defaultMarks);
    await M.eval(`window.__idxTest.prefs.getState().update({ sidebarItems: { cliMark: true, rowMeta: true } })`);
    for (const [w, h] of [[2560, 1440], [1440, 900]]) {
      await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}})`); await sleep(900);
      await reset();
      for (const sw of [sbw.min, sbw.default, sbw.max]) {
        await M.eval(`window.__idxTest.actions.resize('sidebar', ${sw})`); await sleep(500);
        const found = await M.eval(`document.querySelectorAll('nav[aria-label=Sidebar] [data-chat-row] [data-cli-mark]').length`);
        const bad = await M.eval(SIDEBAR_EDGE);
        if (flag('--shots')) { const sc = await M.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: sw + 20, height: h, scale: 1 } }).catch(() => null); if (sc) writeFileSync(join(OUT, `sidebar-rows-${w}x${h}-${sw}.png`), Buffer.from(sc.data, 'base64')); }
        check(`sidebar rows ${w}x${h} at ${sw}px: CLI mark, mode chip and time never overlap or stick out; marks always in the trail before the time; no raw model id`, found >= 3 && bad.length === 0, { marks: found, bad: bad.slice(0, 4) });
      }
      await M.eval(`window.__idxTest.actions.resize('sidebar', ${sbw.default})`);
    }
    await M.eval(`window.__idxTest.prefs.getState().update({ sidebarItems: {} })`);
  }
  step('chat columns');
  // Chat columns (ticket 217): 1, 2 and 3 columns of one project, two live sessions at once, Claude and Gemini together, keys,
  // focus, menus, approvals, remembered per window, and the width plan. Wide windows only keep columns that stay >= LAYOUT.columns.minWidth.
  const COLS = LAYOUT.columns;
  const setW = async (w, h) => { await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}})`); await sleep(900); };
  const T = (code) => M.eval(`(() => { const t = window.__idxTest; const s = t.getState(); ${code} })()`);
  const colState = () => T(`const p = s.activeProjectId; return JSON.stringify({ cols: s.columns[p] ?? null, active: s.activeSessionByProject[p] ?? null, fit: s.columnFit, w: innerWidth })`).then(JSON.parse);
  const colDom = () => M.eval(`JSON.stringify([...document.querySelectorAll('[data-chat-column]')].map((c) => { const r = c.getBoundingClientRect(); return { i: +c.dataset.chatColumn, focused: !!c.dataset.focused, w: Math.round(r.width), l: Math.round(r.left), r: Math.round(r.right), composers: c.querySelectorAll('textarea[aria-label=Message]').length, header: !!c.querySelector('header[aria-label=Chat], [role=group][aria-label=Chat]'), barHeader: !!document.querySelector('[aria-label=Chat][data-in-bar]'), text: c.querySelector('[role=log]')?.innerText.slice(-60) ?? '' }; }))`).then(JSON.parse);
  const setCols = (slots, focus) => T(`const p = s.activeProjectId; t.setState({ columns: { ...s.columns, [p]: { slots: ${JSON.stringify(slots)}, focus: ${focus} } }, activeSessionByProject: { ...s.activeSessionByProject, [p]: ${JSON.stringify(slots[focus] ?? null)} } }); return true`);
  const act = (fn, ...a) => M.eval(`window.__idxTest.actions.${fn}(${a.map((x) => JSON.stringify(x)).join(',')})`);
  const auditNow = async () => {
    await M.eval(AUDIT);
    const r = await M.eval('JSON.stringify({ out: window.__la(), menus: [...document.querySelectorAll("[role=menu]")].map((m) => { const b = m.getBoundingClientRect(); return b.width > 0 && !(b.left >= -1 && b.right <= innerWidth + 1 && b.bottom <= innerHeight + 1 && b.top >= 0); }).filter(Boolean).length })').then(JSON.parse);
    return [...CATS.filter((c) => c !== 'glass').flatMap((c) => r.out[c].slice(0, 2).map((x) => `${c}: ${x}`)), ...(r.menus ? [`menu outside the window x${r.menus}`] : [])];
  };
  if (OTHER_SECTIONS) {
    await M.send('Emulation.setDeviceMetricsOverride', { width: 0, height: 0, deviceScaleFactor: 1, mobile: false });
    await reset();
    const pid = main.id;
    await M.send('Emulation.setFocusEmulationEnabled', { enabled: true }); // a hidden window gets no focus events: pretend the page has focus
    const mk = async (text) => { const x = await host.call('session.create', { projectId: pid, kind: 'claude' }); await host.call('session.send', { id: x.id, input: { text } }); return x.id; };
    // ticket 1877: the columns and chat width sections read the old message box (one chip per choice) and a chat with no card beside it; the screens above
    // ran with Calmer screen on, and it goes back on before the display size section.
    const cA = await mk('column chat A'); const cB = await mk('column chat B');
    await sleep(600);
    await openChat('chat-claude');
    if (await M.eval(`window.__idxTest.getState().rightPanel.open`)) await act('togglePanel');
    const shot = async (name, w, h) => { if (!flag('--shots') && w < 1920) return; const r = await M.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: w, height: h, scale: Math.min(1, 2200 / w) } }).catch(() => null); if (r) writeFileSync(join(OUT, `columns-${name}.png`), Buffer.from(r.data, 'base64')); };
    const state = (n, slots) => `${n} column${n > 1 ? 's' : ''}`;
    const LAYOUTS = [[1, 1280, 800], [2, 1920, 1080], [3, 3840, 2160]];
    for (const [n, w, h] of LAYOUTS) {
      await setW(w, h);
      await setCols(n === 1 ? ['chat-claude'] : n === 2 ? ['chat-claude', 'chat-gemini'] : ['chat-claude', cA, 'chat-gemini'], 0);
      if (n === 1) await T(`const p = s.activeProjectId; const c = { ...s.columns }; delete c[p]; t.setState({ columns: c }); return 1`);
      await sleep(700);
      const st = await colState(); const dom = await colDom();
      check(`columns ${state(n)} @${w}: ${n} chat view(s) on screen, fit ${st.fit}`, dom.length === n && st.fit >= n, { dom: dom.length, fit: st.fit });
      check(`columns ${state(n)}: every column at least ${COLS.minWidth}px wide, side by side without overlap`, dom.every((c, i) => (n === 1 || c.w >= COLS.minWidth - 1) && (i === 0 || c.l >= dom[i - 1].r - 1)), dom.map((c) => `${c.l}-${c.r}`));
      // ticket 1771: with one column the chat's header is in the top bar, not inside the column.
      check(`columns ${state(n)}: one focused column, each with its own composer and header`, dom.filter((c) => c.focused).length === 1 &&
        dom.every((c) => c.composers === 1 && (n === 1 ? c.barHeader && !c.header : c.header)), dom.map((c) => [c.focused, c.composers, c.header, c.barHeader]));
      const bad = await auditNow();
      check(`columns ${state(n)}: no overflow, clipping, overlap, covered or squeezed control`, bad.length === 0, bad.slice(0, 4));
      await shot(`${n}-col`, w, h);
    }
    // 3 columns at 3840: keys, focus, menus.
    await setW(3840, 2160);
    await setCols(['chat-claude', cA, 'chat-gemini'], 0); await sleep(500);
    await act('focusColumn', 0, { composer: true }); await sleep(300);
    const inFocused = () => M.eval(`(() => { const c = document.activeElement?.closest('[data-chat-column]'); return c ? { col: +c.dataset.chatColumn, focused: !!c.dataset.focused, tag: document.activeElement.tagName } : null })()`);
    check('columns: the caret is in the focused column composer', JSON.stringify(await inFocused()) === JSON.stringify({ col: 0, focused: true, tag: 'TEXTAREA' }), await inFocused());
    await key('ArrowRight', 'metaKey: true, altKey: true,'); await sleep(300);
    let st = await colState();
    check('columns: Cmd+Opt+Right moves focus one column right, caret follows, the store focus follows', st.cols?.focus === 1 && st.active === cA && (await inFocused())?.col === 1, { st, f: await inFocused() });
    await key('ArrowLeft', 'metaKey: true, altKey: true,'); await key('ArrowLeft', 'metaKey: true, altKey: true,'); await sleep(300);
    st = await colState();
    check('columns: Cmd+Opt+Left wraps to the last column', st.cols?.focus === 2, st.cols?.focus);
    // Pointing into another column focuses it before the click acts: type in column 1 without any other step.
    await M.eval(`document.querySelector('[data-chat-column="0"] textarea[aria-label=Message]')?.focus()`); await sleep(300);
    st = await colState();
    check('columns: focusing a column composer (tab or click) makes it the focused column', st.cols?.focus === 0 && st.active === 'chat-claude', st);
    // Menus anchor in a column other than the first.
    await act('focusColumn', 1); await sleep(300);
    const menuOf = async (sel, layer = '[role=menu]') => { await M.eval(`document.querySelector(${JSON.stringify(sel)})?.click()`); await sleep(400); const r = await M.eval(`(() => { const m = document.querySelector(${JSON.stringify(layer)}); const t = document.querySelector(${JSON.stringify(sel)}); if (!m || !t) return null; const a = m.getBoundingClientRect(); const b = t.getBoundingClientRect(); return { inside: a.left >= -1 && a.right <= innerWidth + 1 && a.top >= 0 && a.bottom <= innerHeight + 1, near: Math.abs(a.top - b.bottom) < 80 || Math.abs(a.bottom - b.top) < 80, overlapX: a.left < b.right && a.right > b.left, menu: (m.getAttribute('aria-label') || m.getAttribute('role')) + ' ' + Math.round(a.left) + '..' + Math.round(a.right) + ' ' + Math.round(a.top) + '..' + Math.round(a.bottom), trigger: Math.round(b.left) + '..' + Math.round(b.right) + ' ' + Math.round(b.top) }; })()`); await M.eval(`document.querySelector(${JSON.stringify(layer)})?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`); await sleep(400); return r; };
    const m1 = await menuOf('[data-chat-column="1"] button[aria-label="More chat actions"]');
    check('columns: the chat menu of column 2 anchors to its trigger inside the window', m1 && m1.inside && m1.near && m1.overlapX, m1);
    // IDX-1259 (v5 message box): the model chip sits outside the [data-pickers] group (which holds the mode now).
    // ticket 1877: with Calmer screen it is the one agent control (data-picker=all).
    const m2 = await menuOf('[data-chat-column="2"] [data-picker=all]', '[role=menu], [role=listbox], [role=dialog]');
    check('columns: the model picker of column 3 (Gemini) anchors to its trigger', m2 && m2.inside && m2.near && m2.overlapX, m2);
    // Claude and Gemini together: each column's pickers show its own agent.
    // IDX-1162 (1d50a3be0): a started chat hides the account chip (the header names the CLI). IDX-1176: that name is the header CLI mark ("Runs on Claude").
    // ticket 1877: with Calmer screen the box keeps one agent control (model; the account only when it is not the agent's first), and names the
    // mode only when it is not the usual one (Edits only here). Each column still shows its own.
    const chips = await M.eval(`JSON.stringify([...document.querySelectorAll('[data-chat-column]')].map((c) => { const t = (s) => (c.querySelector(s)?.innerText ?? '').replace(/\\s+/g, ' ').trim(); return { cli: c.querySelector('[data-cli-mark]')?.getAttribute('aria-label') ?? '', mode: t('[data-pickers]'), model: t('[data-picker=all]') }; }))`).then(JSON.parse);
    const own = (c, cli, mode) => c.cli.includes(cli) && c.mode === mode && /\S/.test(c.model) && !/\bAuto\b/.test(c.model);
    check('columns: Claude and Gemini chats side by side show their own CLI, model and mode', chips.length === 3
      && own(chips[0], 'Claude', '') && own(chips[1], 'Claude', 'Ask first') && own(chips[2], 'Gemini', '')
      && !chips[2].cli.includes('Claude') && !chips[2].model.includes('Personal'), chips);
    // Two live sessions streaming at once: each column keeps its own transcript while both take a message every beat.
    await act('focusColumn', 0, { composer: true }); await sleep(300);
    const live2 = []; const heap0 = await M.eval('performance.memory?.usedJSHeapSize ?? 0');
    for (let i = 0; i < 8; i++) {
      await Promise.all(['chat-claude', cA].map((id, k) => host.call('session.send', { id, input: { text: `beat ${i} from ${k === 0 ? 'one' : 'two'}` } }).catch((e) => live2.push(String(e)))));
      await sleep(250);
    }
    await sleep(800);
    const dom3 = await colDom();
    check('columns: two live chats streaming at once each show their own latest message', /beat 7 from one/.test(dom3[0].text) && /beat 7 from two/.test(dom3[1].text) && !/from two/.test(dom3[0].text), dom3.map((c) => c.text));
    check('columns: sends to two chats at once did not error', live2.length === 0, live2.slice(0, 2));
    const focusAfter = await colState();
    check('columns: streaming in the other columns never moves focus or the caret', focusAfter.cols?.focus === 0, focusAfter.cols?.focus);
    // Approvals in two columns at once (cards put into the store: the host judge answers safe asks by itself in a window nobody
    // is looking at): the card of the unfocused column neither takes focus nor answers a key press, and answers go to their own chat.
    await M.eval(`(() => { const t = window.__idxTest; window.__ans = []; t.actions.answerPermission = (sid, pid, d) => { window.__ans.push([sid, pid, d]); return Promise.resolve(); };
      window.__card = (sessionId, id) => ({ id, sessionId, tool: 'Bash', input: { command: 'rm -rf ./build && make' }, suggestions: [], ts: Date.now(), allowAlways: true, defaultToNo: false, isQuestion: false }); })()`);
    await setCols(['chat-claude', cA, cB], 0);
    await until('three columns', () => M.eval(`document.querySelectorAll('[data-chat-column]').length >= 3`), 8000).catch(() => null);
    // Host hydrate replaces permissions[sessionId] and can wipe a card just planted (IDX-1189). Replant until both unfocused columns show the card.
    const plantCards = () => M.eval(`(() => { const t = window.__idxTest; t.setState((s) => ({ permissions: { ...s.permissions, ${JSON.stringify(cA)}: [window.__card(${JSON.stringify(cA)}, 'perm-a')], ${JSON.stringify(cB)}: [window.__card(${JSON.stringify(cB)}, 'perm-b')] } })); })()`);
    const readCards = () => M.eval(`JSON.stringify([...document.querySelectorAll('[data-chat-column]')].map((c) => { const card = c.querySelector('[data-testid=approval-card]'); const r = card?.getBoundingClientRect(); const cr = c.getBoundingClientRect(); const onScreen = !!r && r.width > 8 && r.height > 8 && r.bottom > 0 && r.top < innerHeight && r.left < innerWidth && r.right > 0 && r.left < cr.right - 4 && r.right > cr.left + 4; return { i: +c.dataset.chatColumn, cards: c.querySelectorAll('[data-testid=approval-card]').length, pending: !!c.querySelector('[data-testid=column-pending]'), onScreen, top: r ? Math.round(r.top) : null, bottom: r ? Math.round(r.bottom) : null, h: r ? Math.round(r.height) : 0 }; }))`).then(JSON.parse);
    let cards = [];
    for (let i = 0; i < 10; i++) {
      await plantCards(); await sleep(500);
      cards = await readCards();
      if (!(cards[1]?.onScreen && cards[2]?.onScreen && cards[1].pending && cards[2].pending)) continue;
      await sleep(700);
      const again = await readCards();
      if (again[1]?.onScreen && again[2]?.onScreen && again[1].pending && again[2].pending) { cards = again; break; }
      cards = again;
    }
    // The card is the kit Card: a div[role=group][data-testid=approval-card], not a section (Card.tsx). A badge with no card the user can see is a failure.
    check('columns: a pending approval in an unfocused column shows as a badge on its header and the card is on screen in that column', cards[1].pending && cards[2].pending && !cards[0].pending && cards[1].cards >= 1 && cards[1].onScreen && cards[2].onScreen, cards);
    await act('focusColumn', 1); await sleep(500);
    const focusedCard = await M.eval(`(() => { const c = document.activeElement?.closest('[data-chat-column]'); return c ? +c.dataset.chatColumn : null })()`);
    // IDX-384 (was: the card takes keyboard focus and 1 answers it): a card never steals focus, so focus stays where the user was
    // (a composer or nothing), never inside any approval card, and a key typed in the composer answers nothing.
    const inCard = await M.eval(`!!document.activeElement?.closest('[data-testid=approval-card]')`);
    check('columns: a pending approval card never takes keyboard focus (IDX-384), in the focused column or the other', inCard === false && focusedCard !== null, { inCard, focusedCard });
    await key('1'); await sleep(500);
    const ans1 = await M.eval('JSON.stringify(window.__ans)').then(JSON.parse);
    check('columns: pressing 1 with focus outside a card answers no approval (IDX-384; clicks are checked below)', ans1.length === 0, ans1);
    await M.eval(`window.__ans.length = 0`);
    await M.eval(`(() => { const b = document.querySelector('[data-chat-column="2"] [data-testid=approval-card] [data-testid=approval-allow], [data-chat-column="2"] [data-testid=approval-card] [data-testid=approval-deny]'); /* IDX-955: serious requests show Deny first, Allow sits behind Review (#753); either answers that chat */ b?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); b?.click(); })()`); await sleep(500);
    const ans2 = await M.eval('JSON.stringify(window.__ans)').then(JSON.parse);
    check('columns: clicking a button on another column card focuses that column and answers that chat, not the focused one', ans2.length === 1 && ans2[0][0] === cB && (await colState()).cols?.focus === 2, { ans2, st: await colState() });
    await M.eval(`window.__idxTest.setState((s) => ({ permissions: { ...s.permissions, ${JSON.stringify(cA)}: [], ${JSON.stringify(cB)}: [] } }))`);
    // ⌘W closes the focused column, the chat keeps running; New column adds a draft; fit steps the row.
    await act('focusColumn', 2); await key('w', 'metaKey: true,'); await sleep(600);
    st = await colState();
    check('columns: Cmd+W closes the focused column (the chat is not archived)', st.cols?.slots.length === 2 && !(await T(`return !!s.sessions['${cB}']?.archived`)), { cols: st.cols, overlays: await M.eval(`document.querySelectorAll('[role=menu],[role=dialog],[role=listbox]').length`), active: await M.eval(`document.activeElement?.outerHTML.slice(0, 80)`) });
    await key('c', 'metaKey: true, altKey: true,'); await sleep(700);
    st = await colState();
    check('columns: Cmd+Opt+C opens a new chat in a new column (a draft, composer focused)', st.cols?.slots.length === 3 && st.cols.slots[st.cols.focus] === null && (await inFocused())?.tag === 'TEXTAREA', { st, f: await inFocused() });
    // Remembered per window: written with the layout, restored from it.
    await sleep(600);
    const wins = await host.call('window.list', {}).catch(() => []);
    const savedCols = JSON.stringify(wins.map((w) => w.layout?.chatColumns ?? null));
    check('columns: the row is remembered with the window layout (written to the host record)', savedCols.includes(cA) && savedCols.includes('slots'), savedCols.slice(0, 200));
    // Width plan: the row steps down continuously as the window narrows (3 -> 2 -> 1), never under the column minimum.
    await setCols(['chat-claude', cA, 'chat-gemini'], 1);
    const plan = [];
    for (let w = 3840; w >= 720; w -= 240) {
      await setW(w, Math.round((w * 9) / 16)); await sleep(450);
      const d = await colDom();
      const area = await M.eval(`Math.round(document.querySelector('[data-chat-columns]').getBoundingClientRect().width)`);
      // IDX-1163 (0a66f6f01): the approvals rail is gone, so the plan is floor(area / minWidth), capped at 3. columnPlan(..., withRail=false).
      // IDX-1259 (951fb09fdd, 6f5af6fb74; app/ChatColumns.tsx): every chat on the row stays on screen and the row scrolls; the row is drawn as columns
      // only while two fit (columnPlan fit >= 2), else one. Each column keeps at least its minimum.
      const want = Math.floor(area / COLS.minWidth) >= 2 ? 3 : 1;
      plan.push([w, area, d.length, want]);
      if (!(d.length === want && d.every((c) => d.length === 1 || c.w >= COLS.minWidth - 1) && d.some((c) => c.focused))) check(`columns plan @${w} (area ${area}): ${want} column(s), each >= ${COLS.minWidth}px, the focused one stays`, false, { d: d.map((c) => [c.i, c.w, c.focused]), want });
    }
    check('columns plan: three chats stay as three columns while two fit, one column below that, each at least the minimum', plan.every((p) => p[2] === p[3]) && plan[0][2] === 3 && plan.at(-1)[2] === 1, plan);
    // Approvals rail and sheet, sidebar previews (ticket 217).
    await setW(3840, 2160);
    await setCols(['chat-claude', cA, 'chat-gemini'], 0); await sleep(800);
    // IDX-374: both chats are seeded as running; a chat that is not running says Resume and allow (IDX-371), not Allow.
    await M.eval(`window.__ans.length = 0; window.__idxTest.setState((s) => ({ live: { ...s.live, ${JSON.stringify(cA)}: true, ${JSON.stringify(cB)}: true }, permissions: { ...s.permissions, ${JSON.stringify(cA)}: [window.__card(${JSON.stringify(cA)}, 'perm-a')], ${JSON.stringify(cB)}: [window.__card(${JSON.stringify(cB)}, 'perm-b')] } }))`); await until('both requests are in the store', () => M.eval(`!!window.__idxTest.getState().permissions[${JSON.stringify(cA)}]?.length && !!window.__idxTest.getState().permissions[${JSON.stringify(cB)}]?.length`));
    // IDX-1163/IDX-1179: the approvals rail and the Needs you sheet are gone (the Inbox and the sidebar's Needs you group carry the list); the card in the chat answers its own request.
    check('rail: there is no approvals rail beside the columns any more', await M.eval(`!document.querySelector('[data-testid=approvals-rail],[data-rail-request],[data-testid=needs-you-sheet]')`), null);
    await M.eval(`document.querySelector('[data-testid=approval-card][data-permission-card=${JSON.stringify(cB)}] [data-testid=approval-allow], [data-permission-card=${JSON.stringify(cB)}] [data-testid=approval-allow]')?.click()`); await sleep(400);
    if (await M.eval(`document.querySelectorAll('nav[aria-label=Sidebar] [data-chat-row]').length`) < 1) {
      await M.eval(`document.querySelector('button[aria-label="Open sidebar"], button[aria-label="Toggle sidebar"]')?.click()`);
      await sleep(500);
    }
    const prevOff = await M.eval(`document.querySelectorAll('nav[aria-label=Sidebar] [data-chat-row] [data-preview]').length`);
    // IDX-1159 (e93e77450): a chat row is one line. What the chat is doing moved into the row's accessible description (hover text). A second painted line is gone.
    const described = await M.eval(`[...document.querySelectorAll('nav[aria-label=Sidebar] [data-chat-row]')].filter((e) => ((e.getAttribute('aria-description') || e.querySelector('[aria-description]')?.getAttribute('aria-description') || '').length > 8)).length`);
    check('sidebar: by default a wide window shows one line per chat (IDX-1159); the second line is the row description, not a painted preview', prevOff === 0 && described > 0, { previews: prevOff, described });
    await M.eval(`window.__idxTest.prefs.getState().update({ rowLine: false })`); await sleep(300);
    const prevHidden = await M.eval(`document.querySelectorAll('nav[aria-label=Sidebar] [data-chat-row] [data-preview]').length`);
    check('sidebar: turning the line off leaves title-only rows', prevHidden === 0, prevHidden);
    await M.eval(`window.__idxTest.prefs.getState().update({ rowLine: true })`); await sleep(300);
    await setW(1700, 1000); await sleep(600);
    // IDX-382 (was: no [data-preview] at all): the model / agent facts (data-detail before) and the wide-only "what it is doing" line now share
    // ONE meta line, `[data-preview]`. Under the wide threshold only the facts may be there (here the Gemini chats say "Gemini"); a
    // preview of what the chat is doing (wide only, ticket 217) must not.
    const prevNarrow = await M.eval(`[...document.querySelectorAll('nav[aria-label=Sidebar] [data-preview]')].filter((e) => e.innerText.trim() !== 'Gemini').map((e) => e.innerText)`);
    check('sidebar: a window under the wide threshold keeps one-line rows (the meta line carries only model / agent facts)', prevNarrow.length === 0, prevNarrow);
    await M.eval(`window.__idxTest.prefs.getState().update({ sidebarItems: {} })`);
    await M.eval(`window.__idxTest.setState((s) => ({ permissions: { ...s.permissions, ${JSON.stringify(cA)}: [], ${JSON.stringify(cB)}: [] } }))`);
    await setW(1920, 1080);
    // Divider drag: share width between columns 1 and 2, never under the minimum; double click resets.
    await setCols(['chat-claude', cA], 0); await sleep(500);
    const before = await colDom();
    // IDX-1433: aim at a point of the handle a person can actually reach (the first x across its box where it is the topmost element), and keep
    // its box and what covers its centre for the report.
    const div = await M.eval(`(() => { const h = document.querySelector('[role=separator][aria-label^="Resize chats 1 and 2"]'); const b = h?.getBoundingClientRect(); if (!b) return null;
      const y = b.top + b.height / 2; const on = (x) => { const e = document.elementFromPoint(x, y); return e === h || !!h.contains(e); };
      let x = null; for (let i = 0; i <= 8; i++) { const xi = b.left + (b.width * i) / 8; if (on(xi)) { x = xi; break; } }
      const c = document.elementFromPoint(b.left + b.width / 2, y); const centreRole = c && (c === h || h.contains(c)) ? 'separator' : null;
      return { x: x ?? b.left + b.width / 2, y, reachable: x !== null, centreRole, box: [Math.round(b.left), Math.round(b.width)], centre: c ? c.tagName.toLowerCase() + (c.dataset.chatColumn !== undefined ? '[chat ' + c.dataset.chatColumn + ']' : '') + '.' + String(c.className).split(' ').slice(0, 4).join('.') : null, cols: [...document.querySelectorAll('[data-chat-column]')].map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right)]; }) }; })()`);
    if (div) {
      const z = await M.eval('outerWidth / innerWidth');
      const mouse = (type, x, y) => M.send('Input.dispatchMouseEvent', { type, x: x * z, y: y * z, button: 'left', buttons: 1, clickCount: 1 });
      await mouse('mousePressed', div.x, div.y); await mouse('mouseMoved', div.x + 120, div.y); await mouse('mouseMoved', div.x + 200, div.y); await M.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: (div.x + 200) * z, y: div.y * z, button: 'left' });
      await sleep(400);
      const moved = await colDom();
      // IDX-1433: what was under the pointer and the handle's value, so a drag that does nothing says why.
      const sep = await M.eval(`(() => { const h = document.querySelector('[role=separator][aria-label^="Resize chats 1 and 2"]'); const at = document.elementFromPoint(${div.x}, ${div.y}); return { hit: at === h || !!h?.contains(at) ? 'handle' : (at ? at.tagName.toLowerCase() + '.' + String(at.className).split(' ').slice(0, 3).join('.') : null), now: h?.getAttribute('aria-valuenow'), max: h?.getAttribute('aria-valuemax') }; })()`).catch(() => null);
      check('columns: dragging the divider gives the left column more width and the right less, none under the minimum', moved[0].w > before[0].w + 20 && moved[1].w < before[1].w - 20 && moved[1].w >= COLS.minWidth - 1 && Math.abs(moved[0].w + moved[1].w - before[0].w - before[1].w) < 3, { before: before.map((c) => c.w), moved: moved.map((c) => c.w), sep, div });
      // IDX-1433 (review), IDX-1487: the drag above starts where the handle can be hit; a person aims at its middle, so that must be the handle too.
      check('columns: the middle of the divider between two chats is the divider (a person can grab it where it is drawn)', div.centre !== null && /separator|resize/.test(String(div.centreRole ?? '')), { centre: div.centre, box: div.box, cols: div.cols });
    } else check('columns: a divider exists between two columns', false, null);
    await setCols(['chat-claude'], 0);
    await T(`const p = s.activeProjectId; const c = { ...s.columns }; delete c[p]; t.setState({ columns: c }); return 1`);
    await reset();
    // Resource look: renderer heap with 3 live columns stays modest next to one chat.
    const heap1 = await M.eval('performance.memory?.usedJSHeapSize ?? 0');
    check('columns: renderer heap after 3 streaming columns stays under 400 MB', heap1 === 0 || heap1 < 400 * 1024 * 1024, { before: Math.round(heap0 / 1048576), after: Math.round(heap1 / 1048576) });
  }

  step('chat width');
  // Chat width (ticket 231, IDX-1259): Auto / Standard / Wide / Full. Every width x window size x sidebars x columns x theme is measured on
  // the real DOM; then the header button, the key, the palette, per-project memory and the window override are driven for real.
  if (!SWEEP_ONLY) {
    const px = (v) => parseFloat(v);
    // IDX-1899: Auto is one line of answer text (autoMaxLineChars). Standard is CHAT_WIDTH.autoMin; Wide is clamp(autoMin, autoShare% of the chat region, wideMax); all of them
    // stay 24 px inside the region (apps/renderer/src/lib/readingWidth.ts autoColumnPx). Full is the region less (fullMargin - gutter) each side.
    const autoColPx = (R, drawn, read) => { const want = drawn === 'auto' ? Math.floor(CHAT_WIDTH.autoMaxLineChars / CHAT_WIDTH.charsPerEm) * read + 2 * px(TOKEN_SIZE.gutter) : drawn === 'standard' ? CHAT_WIDTH.autoMin : Math.min(CHAT_WIDTH.wideMax, Math.max(CHAT_WIDTH.autoMin, (R * CHAT_WIDTH.autoShare) / 100)); return Math.min(want, R - 48); };
    const WCAP = (drawn, R, read) => (drawn === 'full' ? R - 2 * (CHAT_WIDTH.fullMargin - px(TOKEN_SIZE.gutter)) : autoColPx(R, drawn, read));
    const WIDTH_MEASURE = `(() => {
      const vis = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
      const cols = [...document.querySelectorAll('[data-chat-column]')];
      const scopes = cols.length ? cols : [document];
      const cv = document.createElement('canvas').getContext('2d');
      const out = scopes.map((scope) => {
        const log = scope.querySelector('[role=log]'); if (!log || !vis(log)) return { error: 'no transcript' };
        const root = log.closest('[data-placement]'); const R = root.getBoundingClientRect(); const L = log.getBoundingClientRect();
        const form = scope.querySelector('form[aria-label=Composer]'); const slab = form?.parentElement; const S = slab?.getBoundingClientRect();
        const gutter = parseFloat(getComputedStyle(log).paddingLeft);
        const sc = log.closest('[data-transcript-scroller]'); const sbw = sc ? sc.offsetWidth - sc.clientWidth : 0;
        const inside = (r) => r.left >= L.left - 1 && r.right <= L.right + 1;
        const unclipped = (e) => { for (let p = e.parentElement; p && p !== log; p = p.parentElement) if (getComputedStyle(p).overflowX !== 'visible') return false; return true; };
        const outside = [];
        for (const e of [...log.children, ...log.querySelectorAll('[data-table], [data-block], pre, [data-bubble], img')]) {
          if (!vis(e) || e.classList.contains('sr-only')) continue;
          if (e !== log && !log.contains(e)) continue;
          if (!([...log.children].includes(e)) && !unclipped(e)) continue;
          // IDX-1899: a wide block keeps the text's left edge and may grow right as far as the chat area allows.
          const r = e.getBoundingClientRect(); const wideOk = e.hasAttribute('data-wide-block') && r.left >= L.left - 1 && r.right <= R.right + 1; if (!inside(r) && !wideOk) outside.push(e.tagName.toLowerCase() + (e.getAttribute('data-testid') ? '[' + e.getAttribute('data-testid') + ']' : '') + ' ' + Math.round(r.left - L.left) + '..' + Math.round(r.right - L.right));
        }
        let cpl = 0;
        for (const p of log.querySelectorAll('p, li')) {
          const t = p.textContent.trim(); if (t.length < 120 || !vis(p)) continue;
          const st = getComputedStyle(p); cv.font = st.fontStyle + ' ' + st.fontWeight + ' ' + st.fontSize + ' ' + st.fontFamily;
          const avg = cv.measureText(t).width / t.length; const pad = parseFloat(st.paddingLeft) + parseFloat(st.paddingRight);
          cpl = Math.max(cpl, Math.round((p.getBoundingClientRect().width - pad) / avg));
        }
        const blocks = { table: !!log.querySelector('[data-table]'), pre: !!log.querySelector('pre') };
        // ticket 1877: with the At a glance card beside the text the column is padded, so the text has less room than the chat area.
        const padded = sc?.parentElement; const pad = padded ? parseFloat(getComputedStyle(padded).paddingRight) || 0 : 0;
        const card = scope.querySelector('aside[aria-label="At a glance"]'); const C = card?.getBoundingClientRect();
        if (C && C.width > 0 && getComputedStyle(card).position === 'absolute' && C.left < L.right - 1 && C.width < R.width / 2) outside.push('the card covers the text by ' + Math.round(L.right - C.left) + ' px');
        return { drawn: root.dataset.chatWidth, sbw, pad, read: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--idx-text-read')), avail: Math.round((R.width - sbw) * 10) / 10, R: Math.round(R.width * 10) / 10, log: Math.round(L.width * 10) / 10, logL: Math.round(L.left), logR: Math.round(L.right), slab: S ? Math.round(S.width * 10) / 10 : null, slabL: S ? Math.round(S.left) : null, slabR: S ? Math.round(S.right) : null, gutter, outside, overflowX: log.scrollWidth > log.clientWidth + 1, wideKids: log.scrollWidth > log.clientWidth + 1 ? [...log.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().right > log.getBoundingClientRect().right + 1 && unclipped(e)).slice(0, 2).map((e) => e.tagName.toLowerCase() + '[' + (e.getAttribute('aria-label') || e.getAttribute('data-testid') || (e.innerText || '').trim().slice(0, 30)) + '] ' + Math.round(e.getBoundingClientRect().width) + ' px, ' + Math.round(e.getBoundingClientRect().right - log.getBoundingClientRect().right) + ' px out') : [], cpl, blocks };
      });
      const de = document.documentElement;
      return { vw: innerWidth, zoom: outerWidth / innerWidth, page: de.scrollWidth > innerWidth + 1 || de.scrollHeight > innerHeight + 1, cols: cols.length, sidebar: document.querySelector('nav[aria-label=Sidebar]')?.getBoundingClientRect().width ?? 0, out };
    })()`;
    const setPrefs = (obj) => M.eval(`window.__idxTest.prefs.getState().update(${JSON.stringify(obj)})`);
    const setSidebar = (open) => M.eval(`window.__idxTest.setState({ sidebarOpen: ${open} })`);
    const WIDTHS = CHAT_WIDTH.cycle;
    const WSIZES = [[720, 480], [1280, 800], [1920, 1080], [2560, 1440], [3840, 2160]];
    await M.send('Emulation.setDeviceMetricsOverride', { width: 0, height: 0, deviceScaleFactor: 1, mobile: false });
    await M.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await reset();
    await openChat('chat-claude');
    if (await M.eval(`window.__idxTest.getState().rightPanel.open`)) await act('togglePanel');
    await setPrefs({ chatWidthByProject: {}, chatWidthByWindow: {}, chatColumns: true });
    const wRows = [];
    const wFail = {};
    let wChecks = 0;
    for (const theme of ['dark', 'light']) {
      await setTheme(theme);
      for (const [w, h] of WSIZES) {
        await setW(w, h);
        for (const sidebar of [true, false]) {
          await setSidebar(sidebar);
          for (const columns of [false, true]) {
            if (columns) await setCols(['chat-claude', 'chat-gemini'], 0);
            else await T(`const p = s.activeProjectId; const c = { ...s.columns }; delete c[p]; t.setState({ columns: c }); return 1`);
            for (const id of WIDTHS) {
              await setPrefs({ chatWidth: id }); await sleep(250);
              const m = await M.eval(WIDTH_MEASURE).catch((e) => ({ error: String(e) }));
              const tag = `${theme} ${w}x${h} sidebar ${sidebar ? 'open' : 'closed'} columns ${columns ? 'on' : 'off'} ${CHAT_WIDTH.labels[id]}`;
              wChecks++;
              if (m.error || m.out.some((c) => c.error)) { wFail[tag] = ['not measured: ' + (m.error ?? m.out.find((c) => c.error).error)]; continue; }
              const bad = [];
              if (m.page) bad.push('the page scrolls');
              if (columns && w >= 2560 && m.cols < 2 && sidebar === false) bad.push(`columns on but ${m.cols} column on screen`);
              for (const c of m.out) {
                const want = Math.min(c.avail - c.pad, WCAP(id === 'auto' ? 'auto' : c.drawn, c.avail, c.read));
                if (Math.abs(c.log - want) > 1.5) bad.push(`column ${c.R}: transcript ${c.log}px, expected ${Math.round(want)}`);
                if (c.slab !== null && Math.abs(c.slab - c.log) > c.sbw + 1.5) bad.push(`composer ${c.slab}px vs transcript ${c.log}px`);
                if (c.slab !== null && (Math.abs(c.slabL - c.logL) > c.sbw + 1.5 || Math.abs(c.slabR - c.logR) > c.sbw + 1.5)) bad.push(`composer edges ${c.slabL}-${c.slabR} vs transcript ${c.logL}-${c.logR}`);
                if (id !== 'auto' && c.drawn !== id) bad.push(`drew ${c.drawn} for ${id}`);
                if (id === 'auto' && c.drawn !== (w >= CHAT_WIDTH.autoWideFrom ? 'wide' : 'standard')) bad.push(`Auto drew ${c.drawn} at ${w}`); // the chosen look is still Wide from autoWideFrom; its column is the Auto clamp (autoColPx)
                if (c.outside.length) bad.push('sticks out of the column: ' + c.outside.slice(0, 3).join(', '));
                if (c.overflowX) bad.push(`transcript scrolls sideways: ${c.wideKids.join(', ')}`);
                if (id === 'auto' && c.cpl > CHAT_WIDTH.autoMaxLineChars) bad.push(`Auto line is ${c.cpl} characters (cap ${CHAT_WIDTH.autoMaxLineChars})`);
              }
              const layout = await auditNow().catch((e) => [`audit failed: ${e}`]);
              if (layout.length) bad.push(...layout.slice(0, 2));
              wRows.push({ tag, pad: m.out.map((c) => c.pad), R: m.out.map((c) => c.R), avail: m.out.map((c) => c.avail), log: m.out.map((c) => c.log), cpl: m.out.map((c) => c.cpl), cols: m.cols, zoom: m.zoom });
              if (bad.length) wFail[tag] = bad;
              // Pictures at 3840 for the docs: Standard, Auto (Wide here) and Full.
              if (w === 3840 && theme === 'dark' && !columns && (id === 'standard' || id === 'auto' || id === 'full')) {
                const r = await M.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: w, height: h, scale: 0.5 } }).catch(() => null);
                if (r) writeFileSync(join(OUT, `width-3840-${id}-sidebar-${sidebar ? 'open' : 'closed'}.png`), Buffer.from(r.data, 'base64'));
              }
            }
          }
        }
      }
    }
    await setTheme('dark');
    check(`width: ${wChecks} combinations (4 widths x 5 sizes x sidebars x columns x themes): column width as designed, composer and transcript edges line up, nothing sticks out, Full is the whole column, Auto lines stay readable, no overflow or clipping`, Object.keys(wFail).length === 0, Object.fromEntries(Object.entries(wFail).slice(0, 6)));
    writeFileSync(join(OUT, 'width-matrix.json'), JSON.stringify({ rows: wRows, failures: wFail }, null, 2));
    for (const [k, v] of Object.entries(wFail).slice(0, 12)) log('WIDTH', k, JSON.stringify(v).slice(0, 260));
    const at = (id, size, sidebar) => wRows.find((r) => r.tag === `dark ${size[0]}x${size[1]} sidebar ${sidebar} columns off ${CHAT_WIDTH.labels[id]}`);
    const a4k = at('auto', [3840, 2160], 'closed'); const s4k = at('standard', [3840, 2160], 'closed');
    check(`width: at 3840 with both sidebars closed Auto is the clamp (${CHAT_WIDTH.autoMax} px max) and Standard stays at ${CHAT_WIDTH.autoMin} px`, a4k && s4k && Math.abs(a4k.log[0] - autoColPx(a4k.avail[0], 'auto')) <= 1.5 && Math.abs(s4k.log[0] - CHAT_WIDTH.autoMin) <= 1.5, { auto: a4k?.log, standard: s4k?.log });
    const a13 = at('auto', [1280, 800], 'open');
    check(`width: on a laptop-size window Auto is ${CHAT_WIDTH.autoShare}% of the chat region, not under ${CHAT_WIDTH.autoMin} px, less the room the summary card takes`, a13 && Math.abs(a13.log[0] - Math.min(autoColPx(a13.avail[0], 'auto'), a13.avail[0] - a13.pad[0])) <= 1.5, { auto: a13?.log, region: a13?.avail, pad: a13?.pad });
    const f4k = at('full', [3840, 2160], 'closed');
    log(`width: at 3840, sidebars closed: Standard ${s4k?.log}px, Auto ${a4k?.log}px (${a4k?.cpl} chars a line), Full ${f4k?.log}px (${f4k?.cpl} chars a line)`);

    // The controls, for real (3840 wide, sidebars open, one column, dark).
    await setW(1920, 1080); await setSidebar(true);
    await T(`const p = s.activeProjectId; const c = { ...s.columns }; delete c[p]; t.setState({ columns: c }); return 1`);
    await setPrefs({ chatWidth: 'auto', chatWidthByProject: {}, chatWidthByWindow: {} }); await sleep(300);
    const logW = () => M.eval(`Math.round(document.querySelector('[role=log]')?.getBoundingClientRect().width ?? -1)`);
    // ticket 1877: `room` is what the text has (less the summary card's room); `region` is the chat area the width's share is taken of.
    const availW = () => M.eval(`(() => { const l = document.querySelector('[role=log]'); const sc = l?.closest('[data-transcript-scroller]'); return sc ? sc.clientWidth : -1; })()`);
    const regionW = () => M.eval(`(() => { const sc = document.querySelector('[role=log]')?.closest('[data-transcript-scroller]'); const root = sc?.closest('[data-placement]'); return root ? root.getBoundingClientRect().width - (sc.offsetWidth - sc.clientWidth) : -1; })()`);
    const prefsNow = () => M.eval(`(() => { const p = window.__idxTest.prefs.getState(); return JSON.stringify({ chatWidth: p.chatWidth, byProject: p.chatWidthByProject, byWindow: p.chatWidthByWindow }); })()`).then(JSON.parse);
    // ticket 632 (H7): the header has no width button; the width in force is read off the transcript (READING_WIDTH classes) and set from
    // the chat menu's Chat width list (the same entries the old button had), ⌃⌘W and ⌘K.
    // IDX-1259: the chat column carries the drawn width (Standard, Wide or Full; Auto draws Wide from a 1600 px window, Standard below).
    const btnState = () => M.eval(`document.querySelector('[data-placement]')?.dataset.chatWidth ?? 'none'`);
    // ticket 1600: the menu's "All actions..." opens the palette on this chat, where each width is one row ("Chat width: Full").
    const pick = async (label) => {
      await M.eval(`document.querySelector('button[aria-label="More chat actions"]')?.click()`); await sleep(350);
      await M.eval(`[...document.querySelectorAll('[role=menu] [role=menuitem], [role=listbox] [role=option]')].find((x) => x.innerText.trim().startsWith('All actions'))?.click()`); await sleep(400);
      const r = await M.eval(`(() => { const o = [...document.querySelectorAll('[role=option]')].find((x) => x.innerText.replace(/\\s+/g, ' ').trim().startsWith(${JSON.stringify(`Chat width: ${label}`)})); o?.click(); return !!o; })()`);
      await sleep(350); return r;
    };
    check('width control: no width button in the chat header (ticket 632); Auto draws Standard or Wide', !(await M.eval(`!!document.querySelector('header[aria-label=Chat] [data-testid=chat-width-button]')`)) && ['standard', 'wide'].includes(await btnState()), await btnState());
    const menuOfW = async (sel) => { await M.eval(`document.querySelector(${JSON.stringify(sel)})?.click()`); await sleep(400); const r = await M.eval(`(() => { const m = document.querySelector('[role=menu]'); const t = document.querySelector(${JSON.stringify(sel)}); if (!m || !t) return null; const a = m.getBoundingClientRect(); const b = t.getBoundingClientRect(); return { inside: a.left >= -1 && a.right <= innerWidth + 1 && a.top >= 0 && a.bottom <= innerHeight + 1, near: Math.abs(a.top - b.bottom) < 80 || Math.abs(a.bottom - b.top) < 80, overlapX: a.left < b.right && a.right > b.left }; })()`); await M.eval(`document.querySelector('[role=menu]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`); await sleep(400); return r; };
    const mw = await menuOfW('button[aria-label="More chat actions"]');
    check('width control: the chat menu opens inside the window next to its button', !!mw && mw.inside && mw.near && mw.overlapX, mw);
    await key('Escape'); await sleep(200);
    await pick('Full');
    check('width control: choosing Full in the chat menu applies at once (the transcript fills the chat area less 12 px each side, 32 to the text)', Math.abs((await logW()) - Math.min(await availW(), (await regionW()) - 24)) <= 2 && (await btnState()) === 'full', { log: await logW(), room: await availW(), region: await regionW() });
    let pf = await prefsNow();
    check('width control: the pick is remembered for this project only; the Settings default is untouched', pf.chatWidth === 'auto' && pf.byProject[main.id] === 'full' && Object.keys(pf.byWindow).length === 0, pf);
    await key('w', 'metaKey: true, ctrlKey: true,');
    await until('width Auto', async () => (await btnState()) !== 'full' ? true : null, 4000);
    check('width control: Ctrl+Cmd+W steps to the next width (Full -> Auto) and shows a note', ['standard', 'wide'].includes(await btnState()) && (await M.eval(`!!document.body.innerText.match(/Chat width: Auto/)`)), await btnState());
    await key('w', 'metaKey: true, ctrlKey: true,');
    await until('width Standard', async () => (await M.eval(`!!document.body.innerText.match(/Chat width: Standard/)`)) ? true : null, 4000);
    check('width control: Ctrl+Cmd+W again goes to Standard, at most 880px', (await btnState()) === 'standard' && (await logW()) <= 880, { state: await btnState(), log: await logW() });
    // palette
    await key('k', 'metaKey: true,'); await sleep(500);
    await M.eval(`(() => { const i = document.querySelector('[role=dialog] input, input[role=combobox]'); if (i) { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, 'Chat width'); i.dispatchEvent(new Event('input', { bubbles: true })); } })()`); await sleep(500);
    const palRows = await M.eval(`[...document.querySelectorAll('[role=option]')].map((o) => o.innerText.replace(/\\s+/g, ' ').trim())`);
    check('width control: Cmd-K lists "Chat width: next size" and one command per width', ['next size', 'Auto', 'Standard', 'Wide', 'Full'].every((t) => palRows.some((r) => r.includes('Chat width') && r.includes(t))), palRows.slice(0, 8));
    await M.eval(`[...document.querySelectorAll('[role=option]')].find((o) => /Chat width: Wide/.test(o.innerText))?.click()`);
    await until('width Wide', async () => (await btnState()) === 'wide' ? true : null, 4000);
    check(`width control: the palette command "Chat width: Wide" applies the Wide clamp (up to ${CHAT_WIDTH.wideMax}px), or the chat area when narrower`, (await btnState()) === 'wide' && Math.abs((await logW()) - Math.min(await availW(), autoColPx(await regionW(), 'wide'))) <= 1, { state: await btnState(), log: await logW(), room: await availW(), region: await regionW() });
    // chat menu entry
    await M.eval(`document.querySelector('button[aria-label="More chat actions"]')?.click()`); await sleep(300);
    await M.eval(`[...document.querySelectorAll('[role=menu] [role=menuitem], [role=listbox] [role=option]')].find((x) => x.innerText.trim().startsWith('All actions'))?.click()`); await sleep(300);
    const inMenu = await M.eval(`!![...document.querySelectorAll('[role=menu] [role=menuitem], [role=listbox] [role=option]')].find((x) => /^Chat width/.test(x.innerText.trim()))`);
    check('width control: the chat menu ▸ More has a Chat width entry', inMenu);
    await key('Escape'); await sleep(200);
    // another project keeps its own (default) width; this one is remembered after a reload
    await M.eval(`window.__idxTest.actions.openChat(${JSON.stringify(projects[1].id)}, 'chat-p0-0')`); await sleep(900);
    const other = await prefsNow();
    const slabClass = () => M.eval(`document.querySelector('form[aria-label=Composer]')?.parentElement?.className ?? ''`);
    const activeNow = await M.eval(`window.__idxTest.getState().activeProjectId`);
    check('width memory: another project follows the Settings default (Auto), not this project\'s pick', activeNow === projects[1].id && /max-w-chat-auto/.test(await slabClass()) && other.byProject[main.id] === 'wide', { active: activeNow, cls: await slabClass(), other });
    await M.eval(`window.__idxTest.actions.openChat(${JSON.stringify(main.id)}, 'chat-claude')`); await sleep(700);
    await M.eval(`location.reload()`);
    await until('chat after reload', () => M.eval(`!!document.querySelector('button[aria-label="More chat actions"]') || document.querySelectorAll('[data-project-row]').length >= 1`), 20000).catch(() => undefined);
    await openChat('chat-claude');
    await until('wide after reload', async () => (await btnState()) === 'wide' ? true : null, 8000);
    check('width memory: the project\'s width survives a reload (Wide)', (await btnState()) === 'wide', { state: await btnState(), prefs: await prefsNow() });
    // window override: Only this window beats the project; Use the Settings default clears both
    await pick('Only this window');
    // IDX-1207 (#1141): Narrow and Medium became Standard.
    await pick(CHAT_WIDTH.labels.standard);
    pf = await prefsNow();
    check('width window: "Only this window" keeps the pick in this window; the project keeps its own', Object.values(pf.byWindow).join() === 'standard' && pf.byProject[main.id] === 'wide' && (await btnState()) === 'standard', pf);
    await pick('Use the Settings default');
    pf = await prefsNow();
    check('width window: "Use the Settings default" clears the window and project picks', Object.keys(pf.byWindow).length === 0 && !pf.byProject[main.id] && pf.chatWidth === 'auto' && ['standard', 'wide'].includes(await btnState()), { ...pf, drawn: await btnState() }); // the column carries the DRAWN width: Auto draws Standard or Wide
    // Settings page
    await openSettings('appearance');
    // IDX-1165: Chat width is a select (DropdownMenu), not a tab list. The button's name is "Chat width: <current>".
    await M.eval(`[...document.querySelectorAll('button')].find((b) => /^Chat width:/.test(b.getAttribute('aria-label') || ''))?.click()`); await sleep(400);
    const tabs = await M.eval(`[...document.querySelectorAll('[role=menuitemcheckbox], [role=menuitem]')].map((t) => t.innerText.trim())`);
    check('width settings: Settings > Appearance > Chat layout > Chat width offers Auto, Standard, Wide, Full', ['Auto', 'Standard', 'Wide', 'Full'].every((t) => tabs.includes(t)), tabs);
    await M.eval(`[...document.querySelectorAll('[role=menuitemcheckbox], [role=menuitem]')].find((t) => /^Wide$/.test(t.innerText.trim()))?.click()`); await sleep(400);
    pf = await prefsNow();
    check('width settings: choosing Wide there changes the default for every project', pf.chatWidth === 'wide', pf);
    await setPrefs({ chatWidth: 'auto', chatWidthByProject: {}, chatWidthByWindow: {} });
    await reset();
  }

  await host.call('labs.set', { id: 'ui.calm-screen', state: 'on' });
  step('display size behaviour');
  // Display size behaviour (ticket 211): Auto by width, keys, the setting, per window.
  const zoomNow = () => M.eval('outerWidth / innerWidth');
  const setWin = async (w, h) => { await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}})`); await sleep(900); };
  if (OTHER_SECTIONS) {
  await M.send('Emulation.setDeviceMetricsOverride', { width: 0, height: 0, deviceScaleFactor: 1, mobile: false });
  await reset();
  await setWin(1920, 1080);
  check('display: Auto leaves a 1920-wide window at Default (1x)', Math.abs((await zoomNow()) - 1) < 0.01, await zoomNow());
  await setWin(2560, 1440);
  check('display: Auto grows a 2560-wide window (Comfortable, 1.15x)', Math.abs((await zoomNow()) - 1.15) < 0.01, { zoom: await zoomNow(), outer: await M.eval('outerWidth'), inner: await M.eval('innerWidth') });
  await setWin(3840, 2160);
  // DISPLAY.autoNewLook: 3200+ is Large (DISPLAY.scale.large === 1.3), not Extra large 1.5. 1.299 passes within 0.01.
  check('display: Auto grows a 3840-wide window (Large, 1.3x)', Math.abs((await zoomNow()) - 1.3) < 0.01, await zoomNow());
  await setWin(1920, 1080);
  await key('=', 'metaKey: true,');
  await until('zoom 1.15', async () => Math.abs((await zoomNow()) - 1.15) < 0.01 ? true : null, 4000);
  check('display: Cmd+= makes this window one step bigger', Math.abs((await zoomNow()) - 1.15) < 0.01, await zoomNow());
  await key('-', 'metaKey: true,'); await key('-', 'metaKey: true,');
  await until('zoom 0.9', async () => Math.abs((await zoomNow()) - 0.9) < 0.01 ? true : null, 4000);
  check('display: Cmd+- twice goes down to Compact (0.9x)', Math.abs((await zoomNow()) - 0.9) < 0.01, await zoomNow());
  await key('0', 'metaKey: true, shiftKey: true,');
  await until('zoom 1', async () => Math.abs((await zoomNow()) - 1) < 0.01 ? true : null, 4000);
  check('display: Cmd+Shift+0 clears the window override (back to Auto = 1x at 1920)', Math.abs((await zoomNow()) - 1) < 0.01, { zoom: await zoomNow(), outer: await M.eval('outerWidth'), prefs: await M.eval("JSON.parse(localStorage.getItem('idx.prefs')).displaySizeByWindow") });
  await openSettings('appearance');
  // IDX-1165: Display size is a select. A checked row is menuitemcheckbox (DropdownMenu.tsx). Large is still DISPLAY.scale.large === 1.3.
  await M.eval(`[...document.querySelectorAll('button')].find((b) => /^Display size:/.test(b.getAttribute('aria-label') || ''))?.click()`); await sleep(300);
  await M.eval(`[...document.querySelectorAll('[role=menuitemcheckbox], [role=menuitem]')].find((r) => /^Large$/.test(r.innerText.trim()))?.click()`);
  await until('zoom 1.3', async () => Math.abs((await zoomNow()) - 1.3) < 0.01 ? true : null, 4000);
  check('display: Settings > Display size Large applies 1.3x', Math.abs((await zoomNow()) - 1.3) < 0.01, await zoomNow());
  await M.eval(`[...document.querySelectorAll('button')].find((b) => /^Display size:/.test(b.getAttribute('aria-label') || ''))?.click()`); await sleep(300);
  await M.eval(`[...document.querySelectorAll('[role=menuitemcheckbox], [role=menuitem]')].find((r) => /^Auto$/.test(r.innerText.trim()))?.click()`); await sleep(600);
  await reset();
  }

  step('continuous sweep');
  // Continuous sweep (ticket 211): the window dragged through every width in 80px steps (16:9 from 720x480 to 3840x2160), then
  // every height in 80px steps at a fixed width, on three screens, at DPR 1 and 2 (every 4th step at DPR 2). Each size audits the
  // real layout (page scroll, off-screen content, clipped text, spill, overlap, squeezed or covered controls) and menu anchoring.
  if ((!flag('--quick') || flag('--sweep')) && !flag('--no-sweep') && !WIDTH_ONLY && SHARD_I !== 2) {
    await M.eval(AUDIT);
    const audit = async () => {
      const r = await M.eval('JSON.stringify({ vw: innerWidth, out: window.__la(), menus: [...document.querySelectorAll("[role=menu]")].map((m) => { const b = m.getBoundingClientRect(); return b.width > 0 && !(b.left >= -1 && b.right <= innerWidth + 1 && b.bottom <= innerHeight + 1 && b.top >= 0)? { l: Math.round(b.left), t: Math.round(b.top), r: Math.round(b.right), b: Math.round(b.bottom), vh: innerHeight, mh: m.style.maxHeight, sh: m.scrollHeight } : null; }).filter(Boolean) })').then(JSON.parse);
      const bad = CATS.filter((c) => c !== 'glass').flatMap((c) => r.out[c].slice(0, 2).map((x) => `${c}: ${x}`));
      return { vw: r.vw, bad: r.menus.length ? [...bad, `menu outside the window x${r.menus.length} ${JSON.stringify(r.menus[0])}`] : bad };
    };
    // IDX-273: a menu pops in with an animation and is placed after it is measured; under load 250 ms was not always enough, and the
    // audit caught it mid-way ("menu outside the window" that a second look never reproduced). Wait until its box stops moving.
    const menuSettled = async () => {
      let prev = ''; let same = 0;
      for (let i = 0; i < 40 && same < 2; i++) {
        await sleep(100);
        const cur = await M.eval(`JSON.stringify([...document.querySelectorAll('[role=menu]')].map((m) => { const r = m.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom].map(Math.round); }))`);
        same = cur === prev && cur !== '[]' ? same + 1 : 0; prev = cur;
      }
    };
    const SWEEP_SCREENS = [
      ['chat + panel', async () => { await openChat('chat-claude'); await nav.pane(M, 'files'); await sleep(250); }],
      // ticket 217: three chats in columns (the row steps down to what fits), panel closed.
      ['chat columns', async () => { await openChat('chat-claude'); await M.eval(`(() => { const t = window.__idxTest; const s = t.getState(); const p = s.activeProjectId; if (s.rightPanel.open) t.actions.togglePanel(); t.setState({ columns: { ...s.columns, [p]: { slots: ['chat-claude', 'chat-gemini', 'chat-m0'], focus: 0 } } }); })()`); await sleep(450); }],
      ['projects', async () => { await openProjectsPage(); await sleep(250); }],
      // IDX-273: right-click a row that is on screen. In a 480 px window the sidebar list can have the row below the fold (the failing run's menu was
      // anchored at y~650 in a 480 px window: a click no user can make), so it is scrolled into view first.
      ['project menu', async () => { await openChat('chat-claude'); await M.eval(`document.querySelector('[data-project-open]')?.scrollIntoView({ block: 'nearest' })`); await sleep(150); await M.eval(`(() => { const r = document.querySelector('[data-project-open]'); const b = r?.getBoundingClientRect(); r?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: b.left + 20, clientY: b.top + 8 })); })()`); await menuSettled(); }],
    ];
    const sizes = [];
    for (let w = 720, i = 0; w <= 3840; w += 80, i++) sizes.push([w, Math.max(480, Math.min(2160, Math.round((w * 9) / 16))), i]);
    for (let h = 480, i = 0; h <= 2160; h += 80, i++) sizes.push([1440, h, i]);
    // IDX-536: shards 3 and 4 split the sizes by cost: every 4th position also runs at DPR 2 (twice the work), so each position goes to whichever shard has the
    // smaller total so far (a plain even / odd split left one shard with all the DPR 2 sizes: 7m22s against 5m08s).
    const owners = []; const load = { 3: 0, 4: 0 };
    sizes.forEach(([, , i]) => { const o = load[3] <= load[4] ? 3 : 4; load[o] += i % 4 === 0 ? 2 : 1; owners.push(o); });
    const sweepOwner = (p) => owners[p];
    const failures = {};
    let audits = 0;
    const only = args.find((a) => a.startsWith('--sweep-sizes='))?.slice(14).split(',').map((z) => z.split('x').map(Number)); // e.g. --sweep-sizes=1440x480: re-check one failing size alone
    for (const [w, h, i] of sizes) {
      if (SHARD_I >= 3 && sweepOwner(sizes.findIndex((z) => z[0] === w && z[1] === h)) !== SHARD_I) continue; // IDX-536: this shard's share of the sweep
      if (only && !only.some(([ow, oh]) => ow === w && oh === h)) continue;
      if (Date.now() - lastProgress > 60000) { lastProgress = Date.now(); log(`progress: ${Math.round((Date.now() - t0) / 60000)} min in, sweep size ${sizes.findIndex((z) => z[0] === w && z[1] === h && z[2] === i) + 1}/${sizes.length} (${w}x${h}), ${audits} audits, ${Object.keys(failures).length} failing`); }
      await setWin(w, h);
      for (const dpr of i % 4 === 0 ? [1, 2] : [1]) {
        await M.send('Emulation.setDeviceMetricsOverride', { width: 0, height: 0, deviceScaleFactor: dpr, mobile: false });
        for (const [name, go] of SWEEP_SCREENS) {
          step(`sweep: ${name} ${w}x${h}@${dpr}`);
          await reset(); await go().catch(() => undefined);
          await M.eval(`document.querySelectorAll('[data-toast-region="bottom"] button[aria-label=Dismiss]').forEach((b) => b.click())`); await sleep(250); // a shortcut tip is a line toast: not the layout under test
          await M.eval(`document.querySelectorAll('[role=status] button[aria-label=Dismiss]').forEach((b) => b.click())`); await sleep(350); // and so is the "hints are off" toast it leaves
          const a = await audit(); audits++;
          if (a.bad.length) {
            failures[`${name} ${w}x${h}@${dpr}`] = a.bad;
            if (Object.keys(failures).length <= 12) { const r = await M.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: w, height: h, scale: Math.min(1, 1600 / w) } }).catch(() => null); if (r) writeFileSync(join(OUT, `sweep-fail-${name.replace(/\W+/g, '-')}-${w}x${h}.png`), Buffer.from(r.data, 'base64')); }
          }
        }
      }
    }
    check(`sweep${SHARD_I >= 3 ? ` (shard ${SHARD_I}/4)` : ''}: ${SHARD_I >= 3 ? sizes.filter((_, p) => sweepOwner(p) === SHARD_I).length : sizes.length} sizes, ${audits} audits: no overflow, clipping, overlap or misplaced menu`, Object.keys(failures).length === 0, Object.fromEntries(Object.entries(failures).slice(0, 6)));
    writeFileSync(join(OUT, 'sweep-failures.json'), JSON.stringify(failures, null, 2));
    for (const [k, v] of Object.entries(failures).slice(0, 12)) log('SWEEP', k, JSON.stringify(v).slice(0, 220));
    await M.send('Emulation.setDeviceMetricsOverride', { width: 0, height: 0, deviceScaleFactor: 1, mobile: false });
  }
  writeFileSync(join(OUT, 'display-metrics.json'), JSON.stringify(all, null, 2));
  if (flag('--repeats-report')) writeFileSync(join(OUT, 'repeats.json'), JSON.stringify(repeatsReport, null, 2));
  if (flag('--focus')) writeFileSync(join(OUT, 'focus-findings.json'), JSON.stringify(focusAll, null, 2));
  console.log('\nScreens with an issue (count of size x DPR combos):');
  for (const [s, v] of Object.entries(agg)) console.log(`  ${s.padEnd(22)} small-text:${v.small} targets:${v.targets} contrast:${v.low} clipped:${v.clipped} page-scroll:${v.page} menus:${v.menus} layout:${v.layout}`);
  host.close();
} catch (err) {
  if (err === MATRIX_ONLY) { console.log('\nScreens with an issue (count of size x DPR combos):'); for (const [sc, v] of Object.entries(globalThis.__agg ?? {})) console.log(`  ${sc.padEnd(22)} small-text:${v.small} targets:${v.targets} contrast:${v.low} clipped:${v.clipped} page-scroll:${v.page} menus:${v.menus} layout:${v.layout}`); } else
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 600));
  if (run) log('app output tail:', run.output().slice(-1500));
} finally {
  if (run) await run.close();
  killLeftovers(DIR); // IDX-569: the host outlives its app on purpose, so its fake CLIs outlive the run unless the suite ends them (IDX-435 fails the run on them)
}
writeFileSync(join(OUT, 'display-check.json'), JSON.stringify({ list }, null, 2));
const passed = list.filter((r) => r.ok).length;
log(`${passed}/${list.length} passed — results in ${OUT}`);
process.exit(flag('--no-assert') || (passed === list.length && list.length > 0) ? 0 : 1);

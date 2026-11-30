#!/usr/bin/env node
// IDX-1350: what the app shows when there is nothing, while it waits, and when something failed. Run after `pnpm build`:
//   pnpm live:states [outDir]      WIDTHS=2560,1440 (default both)   SHOTS=1 saves a frame per screen and a crop per finding
//
// Hidden scratch IDX Dev (scratch data dir and HOME, CDP only; never the installed apps or the owner's profile), invented demo data only.
// Two launches:
//   fresh     no project, no chat, no agent installed (no CLI on PATH, Claude path pointing nowhere): every page, every Settings page,
//             searches with no match.
//   one       one empty project (no git, no files), one account that has reported no usage, a chat that failed to start (its CLI prints a
//             stack trace and exits), every side panel tab empty; then every list while it loads (the host's answers held), after it
//             failed (the host's answers rejected with a raw error), and offline (the window's network cut).
// On every screen the probe reads the real DOM (no eyeballing) and reports:
//   raw        raw error text a person can see: "Error:", a stack line, an error code (ENOENT, -32603), JSON, "undefined", "null",
//              "[object", NaN, an internal RPC name, a path inside the app itself
//   blank      a pane, page, menu or dialog that shows no words at all, or a spinner with no words beside it
//   nostep     an error with no next step (no button or link in it or on its row)
//   filler     a line that says nothing ("Not reported", "Unknown", "None", "N/A") or the same second line on 3+ rows of one list
//   alarm      "nothing here yet" drawn in the error or warning colour
//   voice      an empty state outside the kit EmptyState, or one that shouts (!), uses Title Case or an emoji
//   jump       a heading, tab row or search field that moves when the loading list is replaced by its content
// Exit 0 only when no finding is left (ALLOW lists the measured exceptions with their reason).
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hostRpc, launch, log, quiet, rendererFor, results, sleep, stallWatch, step, until, openProject, livePorts } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-states-'));
mkdirSync(OUT, { recursive: true });
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const HEIGHT = { 2560: 1440, 1440: 900 };
const WIDTHS = (process.env.WIDTHS ?? '2560,1440').split(',').map(Number);
const SHOTS = process.env.SHOTS === '1';
const PHASE = process.env.PHASE ?? 'run';
const ONLY = process.env.ONLY ? new Set(process.env.ONLY.split(',')) : null; // fresh,one
const FAILING = new Set((process.env.FAIL_KINDS ?? 'raw,blank,nostep,filler,alarm,voice,jump').split(','));
/** Measured exceptions: [kind, a part of `where`, a text prefix, reason]. It may only shrink. */
const ALLOW = [
  ['voice', 'settings-row', '', 'a setting\'s current value or help line ("No backup yet.", "No connections saved in this project."), not an empty list'],
  ['voice', 'agent-version', 'No update command', 'a fact about the agent (it has no update command), not an empty list'],
  ['voice', 'What this project has', 'Nothing scheduled', 'the value of the Scheduled fact row on a project page, beside its Open action'],
  ['voice', 'models-status', 'No models listed', 'the model rail\'s one status line (it also says "Reading models…" with a spinner); a whole EmptyState would not fit the 1-line rail'],
  ['filler', 'settings-column', 'Checking…', 'each account card is checked on its own; the line is true per card while its own check runs'],
  ['filler', 'settings-column', 'Check failed · checked', 'each account card\'s own check result and time (the host failed every check on purpose in this condition); Retry sits beside each'],
  // IDX-1433: added with the two findings that went red after the IDX-1384 / IDX-1388 redesigns (each is a true per-row fact, not filler).
  // IDX-1551: the palette's no-match line is ACTION_COPY.noMatch, the one sentence every search uses (IDX-469, glossary rule); the EmptyState title carries it whole.
  ['voice', 'palette-empty', 'No results match', 'the Command palette\'s no-match line is the shared ACTION_COPY.noMatch sentence (one wording for every search), not a headline'],
  ['voice', 'palette-count', 'Nothing listed', 'the palette footer\'s count line (PALETTE_VIEW.copy.count: "6 chats · 4 projects"); with no result it says Nothing listed beside the real EmptyState above it'],
  ['filler', 'settings-column', 'Not installed', 'Agents on this Mac: each agent card states its own presence; this scratch Mac has none of the CLIs, so every row is true (IDX-1384)'],
  ['voice', 'switch-options', 'No effort setting for this model', 'the model tray\'s Effort row for a model without effort levels: a dimmed control with its reason, never removed (IDX-1388, CLI_FEATURES rule)'],
  ['filler', 'settings-column', "Couldn't check this path.", 'each agent card\'s own path check (the host failed every call on purpose in this condition)'],
];
const { list, check } = results();
let run; let M;
const stop = stallWatch(300000, async () => { await run?.close(); });

/* ---------- page-side probe ---------- */
const PROBE = String.raw`(() => {
  if (window.__states) return true;
  const cs = (e) => getComputedStyle(e);
  const R = (e) => e.getBoundingClientRect();
  const hiddenEl = (e) => { for (let p = e; p && p.nodeType === 1; p = p.parentElement) { const s = cs(p); if (+s.opacity < 0.05 || s.visibility === 'hidden' || s.display === 'none' || p.hasAttribute('inert') && !p.closest('[role=dialog]')) return true; } return false; };
  const skip = (e) => !!e.closest('.sr-only, svg, canvas, .xterm, iframe, webview, textarea, input, pre, code, .cm-editor, [data-code-scroll], [data-terminal], [data-no-audit], [role=log] [data-message-body], [data-kit=kbd]');
  const onScreen = (r) => r.width > 1 && r.height > 1 && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight;
  const name = (e) => { const parts = []; for (let p = e, i = 0; p && p !== document.body && i < 4; p = p.parentElement) { const id = p.getAttribute('data-testid') || p.getAttribute('data-kit') || p.getAttribute('aria-label') || (p.getAttribute('role') && p.getAttribute('role') !== 'presentation' && p.getAttribute('role') !== 'status' ? p.getAttribute('role') : null) || [...p.attributes].map((a) => a.name).find((n) => n.startsWith('data-') && !/^data-(state|side|align|shown|variant|size|reveal|radix|orientation)/.test(n))?.slice(5); if (id) { parts.unshift(id.slice(0, 32)); i += 1; } } return parts.join(' > ') || e.tagName.toLowerCase(); };
  const box = (r) => [r.left, r.top, r.right, r.bottom].map(Math.round);
  const words = (e, any = false) => { let t = ''; const w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) { const p = n.parentElement; if (!p || !n.textContent.trim() || p.closest('.sr-only, svg') || hiddenEl(p)) continue; if (!any && !onScreen(R(p))) continue; t += ' ' + n.textContent.trim(); } return t.trim(); };
  const controls = (e) => [...e.querySelectorAll('button, a[href], input, select, textarea, [role=button], [role=menuitem], [role=option], [role=tab], [contenteditable=true]')].filter((c) => !hiddenEl(c) && onScreen(R(c)));
  // Raw error text: what a program says to a programmer. Words a person reads never look like this.
  const RAW = [
    [/\b(?:Type|Reference|Syntax|Range)?Error: /, 'Error:'], [/\bat (?:file:|node:|async |Object\.|\/|[\w$.]+ \()/, 'stack line'], [/\bE(?:NOENT|ACCES|PERM|CONNREFUSED|CONNRESET|ADDRINUSE|TIMEDOUT|NOTFOUND|PIPE|EXIST|ISDIR|NOTDIR)\b/, 'error code'],
    [/(?:^|\s)-32\d{3}\b/, 'RPC code'], [/SQLITE_[A-Z]+/, 'error code'], [/\[object \w+\]/, '[object'], [/\bundefined\b/, 'undefined'], [/(?:^|[\s:(=])null(?:$|[\s,.)])/, 'null'], [/\bNaN\b/, 'NaN'],
    [/\{\s*"[\w-]+"\s*:/, 'JSON'], [/\b(?:session|project|profile|usage|schedule|host|git|files?|account|window|agent|outside|recall|compare|orch|review)\.[a-z][A-Za-z]+(?:\(|\b failed| timed out|: )/, 'internal name'],
    [/app\.asar|\/Contents\/(?:Resources|MacOS)\/|\/out\/(?:main|host|renderer)\/|node_modules\/|\/apps\/(?:host|desktop|renderer)\/|\.m?js:\d+(?::\d+)?/, 'app path'],
    [/Cannot read propert|is not a function|is not defined|Unexpected token|Maximum call stack/, 'program error'],
  ];
  const FILLER = /^(?:not reported|usage not reported|unknown|none|n\/a|no data|not available|nothing to report|—|–|-|tbd|null|undefined|no description|untitled)\.?$/i;
  const EMPTYISH = /^(?:no |nothing|none |not any |you have no |there (?:are|is) no |empty|no$)/i;
  const ERRISH = /(?:couldn['’]t|could not|can['’]t|cannot|failed|failure|didn['’]t|did not|unable|lost|not (?:installed|found|signed)|error|offline|unreachable|stopped working)/i;
  const rgb = (c) => { const m = c.match(/[\d.]+/g); return m ? m.slice(0, 3).map(Number) : [0, 0, 0]; };
  // the error and warning colours of this theme, read from the kit (a probe that guessed the hex would drift with the tokens)
  const tone = (() => { const mk = (cls) => { const s = document.createElement('span'); s.className = cls; s.textContent = 'x'; s.style.cssText = 'position:fixed;left:-99px;top:-99px'; document.body.appendChild(s); const c = cs(s).color; s.remove(); return c; }; return { err: [mk('text-danger-text'), mk('text-error-foreground'), mk('text-destructive')], warn: [mk('text-warning-foreground'), mk('text-attn-text'), mk('text-warning')] }; })();
  const near = (a, b) => { const x = rgb(a); const y = rgb(b); return Math.abs(x[0] - y[0]) + Math.abs(x[1] - y[1]) + Math.abs(x[2] - y[2]) < 24; };
  const fg = rgb(cs(document.body).color);
  const isAlarm = (c) => { const x = rgb(c); if (Math.abs(x[0] - fg[0]) + Math.abs(x[1] - fg[1]) + Math.abs(x[2] - fg[2]) < 24) return null; return tone.err.some((t) => near(c, t)) ? 'error colour' : tone.warn.some((t) => near(c, t)) ? 'warning colour' : null; };
  const titleCase = (t) => { const w = t.replace(/[“”"'‘’(),.:;?]/g, '').split(/\s+/).filter((x) => /^[A-Za-z]{3,}$/.test(x)); return w.length >= 3 && w.slice(1).every((x) => /^[A-Z][a-z]/.test(x)); };
  const EMOJI = /\p{Extended_Pictographic}/u;
  window.__states = (condition) => {
    const out = []; const seen = new Set();
    const add = (kind, el, text, nums = {}) => { const where = name(el); const key = kind + '|' + where + '|' + (text || '').slice(0, 40); if (seen.has(key)) return; seen.add(key); out.push({ kind, where, text: (text || '').replace(/\s+/g, ' ').slice(0, 160), nums, box: box(R(el)) }); };
    // raw: every text node a person can see
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const blocks = new Map(); // block element -> its visible text
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      const t = n.textContent; if (!t.trim()) continue;
      const p = n.parentElement; if (!p || skip(p) || hiddenEl(p) || !onScreen(R(p))) continue;
      let b = p; while (b.parentElement && /^inline/.test(cs(b).display) && b.parentElement !== document.body) b = b.parentElement;
      blocks.set(b, (blocks.get(b) ?? '') + t);
    }
    for (const [b, t] of blocks) {
      for (const [re, what] of RAW) { const m = t.match(re); if (m) { add('raw', b, t.trim(), { what, match: m[0].trim().slice(0, 40) }); break; } }
      const tt = t.trim();
      if (FILLER.test(tt) && !b.closest('button, [role=tab], [role=option], select, [data-kit=select]')) add('filler', b, tt, { what: 'says nothing' });
    }
    // blank: panes, pages, menus and dialogs with no words; a spinner with no words beside it
    const areas = [...document.querySelectorAll('main, [role=main], [role=tabpanel], [role=dialog], [role=menu], [role=listbox], [data-pane-body], [data-panel-body], [data-testid=right-panel] > *, [data-kit=card], [role=region]')];
    for (const a of areas) {
      if (hiddenEl(a)) continue; const r = R(a); if (!onScreen(r) || r.width < 120 || r.height < 60) continue;
      if (a.closest('[data-no-audit], .xterm, [data-terminal], webview, iframe') || a.querySelector('webview, iframe, canvas, .xterm, [data-terminal], .cm-editor, img, video')) continue;
      if (a.querySelector('[data-kit=skeleton], [aria-busy=true]')) continue; // a skeleton shaped like the content is the loading state
      // a card that only starts above the fold (a Settings card whose first line is below the window edge) is judged by all its words, not only the ones in view
      if (!words(a, r.bottom > innerHeight || r.top < 0) && !controls(a).length) add('blank', a, '', { w: Math.round(r.width), h: Math.round(r.height) });
    }
    for (const l of document.querySelectorAll('[data-kit=loader], [role=progressbar], .animate-spin')) {
      if (hiddenEl(l) || !onScreen(R(l))) continue;
      if (l.closest('button, [role=menuitem], [role=option], [role=tab], [data-chat-row], [data-project-row], [data-kit=row], [data-kit=chip], [data-kit=badge]')) continue; // a working row or control says what it is
      let c = l.parentElement; for (let i = 0; i < 4 && c && R(c).width < 160; i += 1) c = c.parentElement;
      const label = l.closest('[role=status][aria-label], [aria-busy=true][aria-label]')?.getAttribute('aria-label');
      if (c && !words(c)) add('blank', c, label ? '(spinner, label only: ' + label + ')' : '(spinner)', { what: 'spinner with no words' });
    }
    // errors: what failed, and the one action that helps
    const errs = new Set([...document.querySelectorAll('[role=alert], [data-kit=notice][data-variant=error], [data-kit=empty-state] .text-error-foreground')].map((e) => e.closest('[data-kit=empty-state], [data-kit=notice], [role=alert]') ?? e));
    for (const e of errs) {
      if (hiddenEl(e) || !onScreen(R(e)) || e.closest('[data-kit=toast]')) continue;
      const t = words(e); if (!t) continue;
      const row = e.closest('[data-kit=row], [role=row], li, [data-kit=card]') ?? e;
      if (!controls(e).length && !controls(row).length) add('nostep', e, t, {});
    }
    // empty states: one kit component, one voice; never in the error colour when there is just nothing yet
    const kitEmpty = [...document.querySelectorAll('[data-kit=empty-state]')].filter((e) => !hiddenEl(e) && onScreen(R(e)));
    const empties = [];
    for (const e of kitEmpty) {
      const tEl = e.querySelector('h2, h3') ?? e.querySelector('p'); const title = tEl?.textContent?.trim() ?? ''; const desc = [...e.querySelectorAll('p')].find((x) => x !== tEl)?.textContent?.trim() ?? '';
      const icon = e.querySelector('svg'); const ir = icon ? R(icon) : null;
      empties.push({ where: name(e), variant: e.getAttribute('data-variant'), title, desc, icon: ir ? Math.round(ir.width) : 0, action: controls(e).length > 0, error: e.getAttribute('role') === 'alert' });
      const all = (title + ' ' + desc).trim();
      if (/!/.test(all)) add('voice', e, all, { what: 'exclamation mark' });
      if (EMOJI.test(all)) add('voice', e, all, { what: 'emoji' });
      if (titleCase(title)) add('voice', e, title, { what: 'Title Case' });
      if (/[^.]\.$/.test(title) || /\.\s+\S/.test(title)) add('voice', e, title, { what: 'title is a sentence (one short line, no full stop; the sentence goes in the description)' });
      if (e.getAttribute('role') === 'alert' && !ERRISH.test(all) && condition === 'empty') add('alarm', e, all, { what: 'empty drawn as an error' });
    }
    for (const [b, t] of blocks) {
      const tt = t.trim(); if (tt.length > 120 || !EMPTYISH.test(tt)) continue;
      if (b.closest('[data-kit=empty-state], [data-kit=notice], button, [role=option], [role=menuitem], [role=tab], [role=tooltip], label, [data-kit=row] [data-kit=row-meta], [data-kit=select], [role=listbox] [role=option], h1, h2, h3, legend, [data-kit=field] p')) continue;
      const a = isAlarm(cs(b).color); if (a && !ERRISH.test(tt)) add('alarm', b, tt, { what: a });
      // a hand-made empty line: a "No ..." sentence alone in a box that holds nothing else
      if (R(b).height < 60 && !b.closest('[data-kit=row], [role=row], li')) add('voice', b, tt, { what: 'hand-made empty line (not the kit EmptyState)' });
    }
    for (const e of kitEmpty) { const c = [...e.querySelectorAll('p, h2, h3, li, svg')].filter((x) => !x.closest('button, a[href], [data-kit=kbd]')).map((x) => isAlarm(cs(x).color)).find(Boolean); const all = words(e); if (c && !ERRISH.test(all)) add('alarm', e, all, { what: c }); }
    // filler: the same second line on three or more rows of one list
    // every box with three or more children that each carry words is a list (rows, cards, menu items)
    const lists = new Set(); for (const e of document.querySelectorAll('body *')) { if (e.childElementCount >= 3 && !skip(e)) lists.add(e); }
    for (const L of lists) {
      if (hiddenEl(L)) continue;
      const rows = [...L.children].filter((c) => !hiddenEl(c) && onScreen(R(c)) && c.textContent.trim());
      if (rows.length < 3) continue;
      // a control's own label (Open, Show me, Retry) on every row is a button, not a line that says nothing
      const lines = rows.map((r) => { const ls = []; for (const [b, t] of blocks) if (r.contains(b) && b !== r && !b.closest('button, a[href], [role=button], [role=switch], [role=checkbox], [data-kit=select]')) ls.push(t.trim()); return ls; });
      const count = new Map(); lines.forEach((ls) => new Set(ls.slice(1)).forEach((x) => count.set(x, (count.get(x) ?? 0) + 1)));
      // "Name · No plan limit from this agent" on every row: the same tail after the name is the same filler line
      const tails = rows.map((r) => { const t = r.textContent.trim(); const i = t.lastIndexOf(' · '); return i > 0 ? t.slice(i + 3) : null; });
      if (tails.every((t) => t && t === tails[0]) && tails[0].length >= 5 && !/^[\d\s.,:%+×x\/·$€£kKmMhsd-]+$/.test(tails[0])) count.set(tails[0], Math.max(count.get(tails[0]) ?? 0, rows.length));
      for (const [x, n] of count) {
        if (n < 3 || n < rows.length * 0.6 || x.length < 5 || /^[\d\s.,:%+×x\/·$€£kKmMhsd-]+$/.test(x)) continue;
        if (lines.every((ls) => ls[0] === x)) continue; // a heading repeated as a column label
        add('filler', L, x, { what: 'same line on ' + n + ' of ' + rows.length + ' rows' });
      }
    }
    return { findings: out, empties };
  };
  // the things a person reads first on a page: where they are before and after a load
  window.__statesLayout = () => { const m = document.querySelector('main, [role=main]') ?? document.body; return [...m.querySelectorAll('h1, h2, h3, [role=tablist], [role=searchbox], input[type=search], [data-kit=search-field], [data-kit=segmented]')].filter((e) => !hiddenEl(e) && onScreen(R(e))).slice(0, 40).map((e) => ({ key: e.tagName + '|' + (e.getAttribute('aria-label') || e.textContent.trim().slice(0, 40)), where: name(e), top: Math.round(R(e).top), left: Math.round(R(e).left) })); };
  return true;
})()`;

/** Hold or reject the window's host calls (the dev test hook hands the client out). Subscriptions, windows and pings pass. */
const FAULT = (mode, re) => String.raw`(() => {
  const c = window.__idxTest?.host?.(); if (!c) return false;
  if (!c.__origCall) c.__origCall = c.call;
  window.__held = window.__held ?? [];
  const pass = /^(?:host\.ping|window\.|app\.|prefs\.|layout\.|session\.(?:send|interrupt)|terminal\.)/;
  const hit = new RegExp(${JSON.stringify(re ?? '.')});
  const raw = () => Object.assign(new Error('Error: SQLITE_BUSY: database is locked\n    at Statement.all (file:///Applications/IDX%20Dev.app/Contents/Resources/app.asar/out/host/index.js:4211:17)'), { code: -32603, data: { stack: 'at file:///x/out/host/index.js:1:1' } });
  c.call = function (method, params, options) {
    const m = ${JSON.stringify(mode)};
    if (m === 'off' || pass.test(method) || !hit.test(method)) return c.__origCall.call(c, method, params, options);
    if (m === 'fail') return Promise.reject(raw());
    if (m === 'offline') return Promise.reject(Object.assign(new Error('getaddrinfo ENOTFOUND api.anthropic.com'), { code: 'ENOTFOUND' }));
    return new Promise((res, rej) => { window.__held.push(() => c.__origCall.call(c, method, params, options).then(res, rej)); });
  };
  if (${JSON.stringify(mode)} === 'off') { c.call = c.__origCall; const h = window.__held.splice(0); h.forEach((f) => f()); }
  return true;
})()`;

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 70);
const FINDINGS = []; const EMPTIES = []; const SCREENS = [];
let LAUNCH = 'fresh';
let frame = null;
const grabFrame = async () => { const r = await M.send('Page.captureScreenshot', { format: 'png' }); frame = { buf: Buffer.from(r.data, 'base64'), k: await M.eval('devicePixelRatio') }; return frame; };
const crop = async (path, b, pad = 32) => {
  const f = frame ?? await grabFrame();
  const [l, t, r, bt] = b.map((v) => v * f.k); const p = pad * f.k;
  const x = Math.max(0, Math.round(l - p)); const y = Math.max(0, Math.round(t - p));
  const w = Math.max(60, Math.round(r - l + 2 * p)); const h = Math.max(40, Math.round(bt - t + 2 * p));
  const src = `${path}.frame.png`; writeFileSync(src, f.buf);
  try { execFileSync('magick', [src, '-crop', `${w}x${h}+${x}+${y}`, '+repage', path], { stdio: 'ignore' }); } finally { try { execFileSync('rm', ['-f', src]); } catch { /* gone */ } }
};
async function settle() {
  await sleep(350);
  await until('settled', () => M.eval(`document.getAnimations().filter((a) => a.playState === 'running' && Number.isFinite(a.effect?.getComputedTiming?.().endTime)).length === 0`), 3000, 100).catch(() => null);
  const key = `[...document.querySelectorAll('[data-testid], [role=button], button, p')].slice(0, 400).map((e) => { const r = e.getBoundingClientRect(); return Math.round(r.left) + ',' + Math.round(r.top) + ',' + Math.round(r.width); }).join(';')`;
  let prev = await M.eval(key);
  for (let i = 0; i < 10; i += 1) { await sleep(250); const now = await M.eval(key); if (now === prev) break; prev = now; }
}
/** condition: empty | loading | failed | offline | nostart | noagent | search */
async function measure(width, condition, screen, { wait = true } = {}) {
  if (wait) await settle(); else await sleep(500);
  await M.eval(PROBE);
  const got = await M.eval(`__states(${JSON.stringify(condition)})`);
  frame = null; if (SHOTS) await grabFrame();
  const fresh = [];
  for (const f of got.findings) {
    const key = `${f.kind}|${f.where}|${f.text.slice(0, 40)}`;
    const dupe = FINDINGS.find((x) => x.key === key && x.width === width && x.condition === condition);
    if (dupe) { if (!dupe.screens.includes(screen)) dupe.screens.push(screen); continue; }
    const row = { key, width, condition, screen, launch: LAUNCH, screens: [screen], ...f };
    FINDINGS.push(row); fresh.push(row);
  }
  for (const e of got.empties) if (!EMPTIES.some((x) => x.title === e.title && x.where === e.where)) EMPTIES.push({ ...e, width, condition, screen });
  SCREENS.push({ width, condition, screen, findings: got.findings.length });
  log(`${width} ${condition} ${screen}: ${got.findings.length} findings, ${fresh.length} new`);
  if (SHOTS) {
    mkdirSync(join(OUT, 'crops'), { recursive: true });
    writeFileSync(join(OUT, `${PHASE}-${width}-${slug(LAUNCH + '-' + condition + '-' + screen)}.png`), frame.buf);
    for (const f of fresh.slice(0, 30)) await crop(join(OUT, 'crops', `${PHASE}-${width}-${f.kind}-${slug(LAUNCH + '-' + condition + '-' + screen + '-' + (f.text || f.where))}.png`), f.box).catch(() => null);
  }
  return got;
}
const A = '__idxTest.actions';
const go = async (expr, ready, ms = 8000) => { await M.eval(`(() => { ${expr}; return true; })()`); if (ready) await until(`screen ${expr}`, () => M.eval(ready), ms).catch(() => log('note: not ready', expr)); await sleep(600); };
const key = async (k, code = k, vk = 27, mods = 0) => { await M.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers: mods }); await M.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers: mods }); await sleep(120); };
const esc = async () => { await key('Escape'); await key('Escape'); };
const typeInto = async (sel, text) => {
  const ok = await M.eval(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => x.getBoundingClientRect().width > 0); if (!e) return false; e.focus(); const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), 'value')?.set; set ? set.call(e, ${JSON.stringify(text)}) : (e.value = ${JSON.stringify(text)}); e.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await sleep(700); return ok;
};
async function withMenu(width, condition, screen, sel) {
  const ok = await M.eval(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.getBoundingClientRect().width > 0); if (!b) return false; b.scrollIntoView({ block: 'nearest' }); b.click(); return true; })()`);
  if (!ok) { log(`note: ${screen}: no trigger ${sel}`); return; }
  await until('menu', () => M.eval(`!!document.querySelector('[role=menu], [role=listbox], [role=dialog], [data-kit=popover]')`), 2500).catch(() => null);
  await measure(width, condition, screen);
  await esc();
}
const PAGES = [
  ['Home (Inbox)', `${A}.openHome()`],
  ['Projects', `${A}.openProjects('projects')`],
  ['Projects: Archived', `${A}.openProjects('archived')`],
  ['All chats', `${A}.openAllChats(null)`],
  ['Activity', `${A}.openActivity()`],
  ['Activity: Time', `${A}.openActivity('time')`],
  ['Scheduled', `${A}.openScheduled()`],
  ['Memory', `${A}.openMemory()`],
  ['Outputs', `${A}.openOutputs(null)`],
];
const SETTINGS = ['capabilities', 'general', 'notifications', 'appearance', 'shortcuts', 'profiles', 'connections', 'rules', 'permissions', 'data', 'labs', 'diagnostics', 'about'];
const PANEL = [['Details', 'info'], ['Changes', 'diff'], ['Files', 'files'], ['Browser', 'browser'], ['Reports', 'reports'], ['Opened', 'details'], ['Agents', 'agents']];
async function sizeTo(first, w) {
  const h = HEIGHT[w] ?? 900;
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}}); __idxWindows.focus(${JSON.stringify(first.id)})`);
  await M.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
  await until('window laid out', () => M.eval(`document.documentElement.clientWidth >= ${w - 40}`), 8000).catch(() => null);
}
async function darkWindow(first) {
  M = await rendererFor(PORTS, first.id, 20000);
  await until('test hook', () => M.eval('!!window.__idxTest'), 30000);
  await M.eval(`localStorage.setItem('idx.prefs', JSON.stringify({ linkMode: 'panel', linkModeChosen: true })); localStorage.setItem('idx-theme', 'dark'); location.reload()`);
  M = await rendererFor(PORTS, first.id, 20000);
  await until('test hook again', () => M.eval('!!window.__idxTest'), 30000);
  await M.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await M.eval(`document.documentElement.dataset.theme = 'dark'; 0`);
}
async function pages(w, condition, { settings = true } = {}) {
  for (const [screen, expr] of PAGES) { try { await go(expr); await measure(w, condition, screen); } catch (e) { check(`${w} ${condition} ${screen}: probe ran`, false, String(e).slice(0, 300)); } }
  if (settings) for (const s of SETTINGS) { try { await go(`${A}.openSettings(${JSON.stringify(s)})`); await measure(w, condition, `Settings: ${s}`); } catch (e) { check(`${w} ${condition} Settings ${s}: probe ran`, false, String(e).slice(0, 300)); } }
  await go(`${A}.closeSettings?.()`);
}
async function searches(w) {
  const q = 'zqxv-nothing-matches-this';
  await go(`${A}.setPaletteOpen(true)`, `!!document.querySelector('[role=dialog] input, [cmdk-input]')`);
  await typeInto('[role=dialog] input, [cmdk-input]', q); await measure(w, 'search', 'Command palette, no match'); await esc();
  await go(`${A}.openAllChats(null)`); if (await typeInto('main input[type=search], main [role=searchbox], main input', q)) await measure(w, 'search', 'All chats, no match');
  await go(`${A}.openProjects('projects')`); if (await typeInto('main input[type=search], main [role=searchbox], main input', q)) await measure(w, 'search', 'Projects, no match');
  await go(`${A}.openSettings('general')`); if (await typeInto('[data-settings-search] input, [role=searchbox], input[type=search], input[placeholder*=earch]', q)) await measure(w, 'search', 'Settings, no match');
  await go(`${A}.closeSettings?.()`);
}

const CRASH = `#!${process.execPath}
// IDX-1350: a claude CLI that is installed and signed in but cannot start a chat (it prints a stack trace and exits).
const a = process.argv.slice(2);
if (a.includes('--version')) { process.stdout.write('2.1.295 (Claude Code)\\n'); process.exit(0); }
if (a[0] === 'auth') { process.stdout.write(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: 'demo@example.invalid' }) + '\\n'); process.exit(0); }
process.stderr.write('TypeError: Cannot read properties of undefined (reading \\'model\\')\\n    at file:///opt/claude/cli.js:12:7\\n');
process.exit(1);
`;

try {
  /* ---------- fresh: nothing at all, no agent installed ---------- */
  if (!ONLY || ONLY.has('fresh')) {
    step('fresh launch');
    const DIR = mkdtempSync(join(tmpdir(), 'idx-states-fresh-'));
    run = await launch(DIR, PORTS, { IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(DIR, 'no-such-claude'), PATH: '/usr/bin:/bin:/usr/sbin:/sbin' });
    const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0], 30000);
    await darkWindow(first);
    for (const w of WIDTHS) {
      step(`fresh ${w}`);
      await sizeTo(first, w);
      await go(`${A}.openHome()`);
      await measure(w, 'empty', 'First window');
      await pages(w, 'empty');
      await withMenu(w, 'noagent', 'Home: account and model menu', '[data-testid=model-picker], [data-testid=composer-model], button[aria-label*=odel]');
      await searches(w);
    }
    const guard = await run.screenGuard();
    check('fresh: nothing reached the real screen', guard.dialogs.length === 0 && guard.visible.length === 0, guard);
    await run.close(); run = undefined;
    await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);
  }

  /* ---------- one: an empty project, a chat that failed to start, every list loading / failed / offline ---------- */
  if (!ONLY || ONLY.has('one')) {
    step('one launch'); LAUNCH = 'one';
    const DIR = mkdtempSync(join(tmpdir(), 'idx-states-one-'));
    const BIN = join(DIR, 'bin'); mkdirSync(BIN, { recursive: true });
    writeFileSync(join(BIN, 'claude'), CRASH); chmodSync(join(BIN, 'claude'), 0o755);
    const env = { IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin` };
    run = await launch(DIR, PORTS, env);
    const h = await hostRpc(DIR);
    await until('host ready', () => h.call('host.ping', {}).then(() => true), 20000);
    const proj = await h.call('project.createSandbox', { asProject: true, name: 'Northwind onboarding' });
    let chat = null;
    try { chat = await h.call('session.create', { projectId: proj.id, kind: 'claude', profileId: 'personal', permissionMode: 'ask' }); await h.call('session.send', { id: chat.id, input: { text: 'Summarise the README' } }).catch(() => null); } catch (e) { log('note: session.create', String(e).slice(0, 200)); }
    h.close();
    const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0], 30000);
    await darkWindow(first);
    await openProject(M, proj.id);
    const openChat = async () => {
      if (chat) await M.eval(`void ${A}.openChat(${JSON.stringify(proj.id)}, ${JSON.stringify(chat.id)})`); else await M.eval(`void ${A}.openChat(${JSON.stringify(proj.id)})`);
      await until('chat open', () => M.eval(`window.__idxTest.getState().view === 'chat'`), 8000).catch(() => null);
      await quiet('chat painted', () => M.eval('document.getElementsByTagName("*").length'), { quietMs: 400 }).catch(() => null);
    };
    for (const w of WIDTHS) {
      step(`one ${w}`);
      await sizeTo(first, w);
      await openChat();
      await go(`${A}.closePanel?.()`);
      await measure(w, 'nostart', 'Chat that failed to start');
      await withMenu(w, 'empty', 'Chat: account and model menu', '[data-testid=model-picker], [data-testid=composer-model], button[aria-label*=odel]');
      for (const [label, tab] of PANEL) { await go(`${A}.openPanel(${JSON.stringify(tab)})`); await measure(w, 'empty', `Side panel: ${label}`); }
      await go(`${A}.closePanel?.()`);
      await pages(w, 'empty', { settings: false });
      for (const s of ['profiles', 'connections', 'data', 'diagnostics']) { await go(`${A}.openSettings(${JSON.stringify(s)})`); await measure(w, 'empty', `Settings: ${s}`); }
      await go(`${A}.closeSettings?.()`);
      await searches(w);
      // loading: every host answer held; then released, and nothing the person reads first may move
      for (const cond of ['loading', 'failed', 'offline']) {
        step(`one ${w} ${cond}`);
        const targets = [...PAGES, ...['profiles', 'connections'].map((s) => [`Settings: ${s}`, `${A}.openSettings(${JSON.stringify(s)})`]), ...PANEL.slice(0, 3).map(([l, t]) => [`Side panel: ${l}`, `${A}.closeSettings?.(); void ${A}.openChat(${JSON.stringify(proj.id)}${chat ? `, ${JSON.stringify(chat.id)}` : ''}); ${A}.openPanel(${JSON.stringify(t)})`])];
        for (const [screen, expr] of targets) {
          try {
            await go(`${A}.openProjects('idx')`); // away, so the screen asks the host again when it comes back
            await go(`${A}.closePanel?.()`);
            await M.eval(FAULT(cond === 'loading' ? 'hold' : cond === 'failed' ? 'fail' : 'offline', cond === 'offline' ? 'usage|account|profile|agent|update|recall|limits|connect|mcp|remote|release' : '.'));
            if (cond === 'offline') await M.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }).catch(() => null);
            await go(expr);
            if (cond === 'loading') {
              await sleep(900); // past the skeleton delay
              await measure(w, 'loading', screen, { wait: false });
              await M.eval(PROBE); const before = await M.eval('__statesLayout()');
              await M.eval(FAULT('off')); await settle();
              const after = await M.eval('__statesLayout()');
              const nth = (xs) => { const seen = new Map(); return xs.map((x) => { const n = seen.get(x.key) ?? 0; seen.set(x.key, n + 1); return { ...x, nth: n }; }); }; // IDX-1352: two "Show" controls were paired with each other
              const afterN = nth(after); for (const b of nth(before)) { const a = afterN.find((x) => x.key === b.key && x.nth === b.nth); if (a && Math.abs(a.top - b.top) > 2) { const row = { key: `jump|${b.where}|${b.key}`, width: w, condition: 'loading', screen, screens: [screen], kind: 'jump', where: b.where, text: b.key.split('|')[1], nums: { before: b.top, after: a.top }, box: [a.left, a.top, a.left + 200, a.top + 24] }; if (!FINDINGS.some((x) => x.key === row.key && x.width === w)) FINDINGS.push(row); } }
            } else {
              await measure(w, cond, screen);
            }
          } catch (e) { check(`${w} ${cond} ${screen}: probe ran`, false, String(e).slice(0, 300)); } finally {
            await M.eval(FAULT('off')).catch(() => null);
            await M.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }).catch(() => null);
          }
        }
        await go(`${A}.closeSettings?.()`);
      }
    }
    const guard = await run.screenGuard();
    check('one: nothing reached the real screen', guard.dialogs.length === 0 && guard.visible.length === 0, guard);
  }
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 700));
  if (run) log('app output tail:', run.output().slice(-1500));
} finally {
  if (run) await run.close();
  stop();
}
const allowed = (f) => ALLOW.find(([kind, where, text]) => f.kind === kind && f.where.includes(where) && f.text.startsWith(text));
const bad = FINDINGS.filter((f) => FAILING.has(f.kind) && !allowed(f));
check('the probe visited the screens', SCREENS.length >= 20, SCREENS.length);
for (const kind of [...FAILING]) {
  const n = bad.filter((f) => f.kind === kind);
  check(`no "${kind}" finding on the screens visited`, n.length === 0, n.slice(0, 8).map((f) => `${f.width} ${f.condition} ${f.screen}: ${f.where} "${f.text.slice(0, 50)}" ${JSON.stringify(f.nums)}`));
}
writeFileSync(join(OUT, `states-${PHASE}.json`), JSON.stringify({ findings: FINDINGS, empties: EMPTIES, screens: SCREENS, allowed: FINDINGS.filter(allowed).map((f) => ({ key: f.key, why: allowed(f)[3] })), checks: list }, null, 2));
const failed = list.filter((r) => !r.ok);
log(`${FINDINGS.length} findings (${bad.length} failing) on ${SCREENS.length} screens. ${list.length - failed.length}/${list.length} checks passed. Results in ${OUT}`);
process.exit(failed.length === 0 && list.length > 0 ? 0 : 1);

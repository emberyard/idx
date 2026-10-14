#!/usr/bin/env node
// Layout robustness live check (IDX-172): run before a release that touches layout, after `pnpm build`.
//
//   node scripts/live/layout-check.mjs [outDir]      (pnpm live:layout)
//
// Hidden scratch IDX Dev (fake driver, scratch data dir and HOME, CDP only; never the user's data, Keychain or screen).
// Seeds hostile content (200-character project / chat / account names, unbroken strings, long URLs and paths, a wide code
// block and table, RTL, CJK, emoji, a huge tool output, many tabs) and, for each screen (Home, chat, project browser, panels,
// every Settings page, ⌘K, a pop-out), resizes the window through a size matrix and drags the sidebar / panel splitters to
// their extremes. At every step it audits the real layout for:
//   page      the page itself scrolls (html/body wider or taller than the window)
//   offscreen visible content past the window edge with no clipping ancestor
//   clipped   text cut by overflow:hidden without an ellipsis
//   spill     a box whose children run outside it (a flex child missing min-w-0)
//   overlap   two in-flow siblings of a flex/grid row drawn on top of each other
//   chain     an inner scroller inside a scrollable parent without overscroll-behavior (scroll chains to the page)
//   squeezed  a control crushed below 12px
//   covered   a button / tab / field whose centre is painted over by other text (content colliding with a header's controls)
//   glass     a translucent surface holding controls (a header, toolbar, composer) with text of other content showing through it
//   notitle   text truncated with an ellipsis and no title / label to read the rest
// Results (counts per screen and size, first examples) go to outDir. Exit 0 only when every audit is clean.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hostRpc, launch, log, rendererFor, results, sleep, until } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-layout-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-layout-scratch-'));
const PORTS = { cdp: 9483, inspector: 9484 };
const { list, check } = results();
const SIZES = [[360, 640], [520, 760], [700, 500], [900, 520], [1280, 720], [1920, 1080], [3840, 2160], [5000, 1000]];
const CATS = ['page', 'offscreen', 'clipped', 'spill', 'overlap', 'chain', 'squeezed', 'notitle', 'covered', 'glass'];
const LONG = 'Averyveryverylongprojectnamewithoutanyspacesatall'.repeat(4);

const AUDIT = `(() => {
  if (window.__la) return true;
  const cs = (e) => getComputedStyle(e);
  const R = (e) => e.getBoundingClientRect();
  const vis = (e) => { const r = R(e); const s = cs(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const skip = (e) => !!e.closest('[role=tooltip], [aria-hidden=true], .sr-only, [data-no-audit], svg, canvas, .xterm, iframe, webview');
  const clipper = (e) => { for (let p = e.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) { const s = cs(p); if (/(hidden|auto|scroll|clip)/.test(s.overflowX + s.overflowY)) return p; } return null; };
  const scrollable = (e, ax) => { const s = cs(e); return ax === 'y' ? /(auto|scroll)/.test(s.overflowY) && e.scrollHeight > e.clientHeight + 1 : /(auto|scroll)/.test(s.overflowX) && e.scrollWidth > e.clientWidth + 1; };
  const name = (e) => { let s = e.tagName.toLowerCase(); const a = e.getAttribute('aria-label') || e.getAttribute('data-testid') || e.getAttribute('role'); if (a) s += '[' + a.slice(0, 24) + ']'; else if (e.className && typeof e.className === 'string') s += '.' + e.className.split(/\\s+/).slice(0, 3).join('.'); return s; };
  window.__la = () => {
    const vw = innerWidth; const vh = innerHeight;
    const out = Object.fromEntries(${JSON.stringify(CATS)}.map((c) => [c, []]));
    const de = document.documentElement;
    if (de.scrollWidth > vw + 1 || document.body.scrollWidth > vw + 1) out.page.push('x ' + Math.max(de.scrollWidth, document.body.scrollWidth) + '>' + vw);
    if (de.scrollHeight > vh + 1 || document.body.scrollHeight > vh + 1) out.page.push('y ' + Math.max(de.scrollHeight, document.body.scrollHeight) + '>' + vh);
    const all = [...document.querySelectorAll('body *')];
    for (const e of all) {
      if (skip(e) || !vis(e)) continue;
      const s = cs(e); const r = R(e);
      const fixed = s.position === 'fixed';
      if ((r.right > vw + 1 || r.left < -1 || r.bottom > vh + 1) && !clipper(e) && !(e.closest('[role=menu]'))) out.offscreen.push(name(e) + ' ' + Math.round(r.left) + '..' + Math.round(r.right) + ' of ' + vw);
      const hasText = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      if (hasText && /(hidden|clip)/.test(s.overflowX) && e.scrollWidth > e.clientWidth + 1) {
        if (s.textOverflow !== 'ellipsis') out.clipped.push(name(e) + ' ' + e.scrollWidth + '>' + e.clientWidth + ' "' + e.textContent.trim().slice(0, 24) + '"');
        else { e.dispatchEvent(new PointerEvent('pointerover', { bubbles: true })); if (!e.closest('[title]') && !e.querySelector('[title]')) out.notitle.push(name(e) + ' "' + e.textContent.trim().slice(0, 24) + '"'); }
      }
      if (s.overflowX === 'visible' && !fixed && s.display !== 'inline' && s.display !== 'contents') {
        for (const c of e.children) {
          if (skip(c) || !vis(c)) continue;
          const cc = cs(c); if (cc.position === 'absolute' || cc.position === 'fixed') continue;
          const cr = R(c);
          if (cr.right > r.right + 1.5 && r.width > 0 && !clipper(c)) { out.spill.push(name(e) + ' > ' + name(c) + ' +' + Math.round(cr.right - r.right)); break; }
        }
      }
      if (/flex|grid/.test(s.display)) {
        const kids = [...e.children].filter((c) => vis(c) && !skip(c) && !/absolute|fixed|sticky/.test(cs(c).position));
        outer: for (let i = 0; i < kids.length; i++) for (let j = i + 1; j < kids.length; j++) {
          const a = R(kids[i]); const b = R(kids[j]);
          const w = Math.min(a.right, b.right) - Math.max(a.left, b.left); const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          if (w > 2 && h > 2 && a.width > 4 && b.width > 4) { out.overlap.push(name(e) + ': ' + name(kids[i]) + ' x ' + name(kids[j]) + ' ' + Math.round(w) + 'x' + Math.round(h)); break outer; }
        }
      }
      for (const ax of ['y', 'x']) {
        if (!scrollable(e, ax)) continue;
        const ob = ax === 'y' ? s.overscrollBehaviorY : s.overscrollBehaviorX;
        if (ob !== 'auto') continue;
        for (let p = e.parentElement; p; p = p.parentElement) if (scrollable(p, ax) || (p === document.body && ax === 'y' && de.scrollHeight > vh + 1)) { out.chain.push(name(e) + ' (' + ax + ') inside ' + name(p)); break; }
      }
      if (/^(BUTTON|INPUT|TEXTAREA)$/.test(e.tagName) || e.getAttribute('role') === 'tab') {
        const cx = r.left + r.width / 2; const cy = r.top + r.height / 2;
        // a point scrolled out of (clipped by) a scroll container is not painted at all: nothing can be "covered" there
        const clippedOut = (() => { for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) { const ps = cs(p); if (/(hidden|auto|scroll|clip)/.test(ps.overflowX + ps.overflowY)) { const pr = R(p); if (cx < pr.left || cx > pr.right || cy < pr.top || cy > pr.bottom) return true; } } return false; })();
        if (cx >= 0 && cy >= 0 && cx < vw && cy < vh && !clippedOut) {
          const top = document.elementFromPoint(cx, cy);
          if (top && top !== e && !e.contains(top) && !top.contains(e) && !top.closest('[role=tooltip], [role=menu], [role=dialog], .dialog-backdrop, [data-sonner-toast], [data-toast]') && !(top.closest('label') && top.closest('label') === e.closest('label')) && cs(top).pointerEvents !== 'none' && ((top.textContent || '').trim() || /^(IMG|INPUT|BUTTON)$/.test(top.tagName))) out.covered.push(name(e) + ' under ' + name(top));
        }
      }
      if (e.querySelector('button, input, textarea, [role=tab]') && !e.closest('[role=menu], [role=dialog], [role=tooltip], .dialog-backdrop') && !/^(menu|dialog|tooltip)$/.test(e.getAttribute('role') || '')) {
        const bg = s.backgroundColor.match(/[\d.]+/g) || []; const alpha = bg.length > 3 ? +bg[3] : (s.backgroundColor === 'transparent' ? 0 : 1);
        const translucent = (alpha > 0 && alpha < 0.99) || (s.backdropFilter && s.backdropFilter !== 'none') || (alpha === 0 && (s.position === 'sticky' || s.position === 'fixed'));
        if (translucent && r.width > 40 && r.height > 16) {
          let hit = null;
          for (const [px, py] of [[0.1, 0.5], [0.5, 0.2], [0.5, 0.8], [0.9, 0.5], [0.5, 0.5]]) {
            const x = r.left + r.width * px; const y = r.top + r.height * py;
            if (x < 0 || y < 0 || x >= vw || y >= vh) continue;
            const stack = document.elementsFromPoint(x, y); const i = stack.indexOf(e);
            if (i < 0) continue;
            hit = stack.slice(i + 1).find((u) => !u.contains(e) && !e.contains(u) && [...u.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && u.closest('body') && !['HTML', 'BODY'].includes(u.tagName));
            if (hit) break;
          }
          if (hit) out.glass.push(name(e) + ' (bg alpha ' + alpha + ') over text of ' + name(hit));
        }
      }
      if (/^(BUTTON|INPUT|SELECT|TEXTAREA)$/.test(e.tagName) && (r.width < 12 || r.height < 12) && e.type !== 'radio' && e.type !== 'checkbox' && e.type !== 'hidden' && !e.closest('[class*=resize]')) out.squeezed.push(name(e) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height));
    }
    return out;
  };
  return true;
})()`;

/** Audits one window now; returns { counts, examples }. */
async function audit(C) {
  await C.eval(AUDIT);
  const r = await C.eval('JSON.stringify({ vw: innerWidth, vh: innerHeight, out: window.__la() })').then(JSON.parse);
  const counts = Object.fromEntries(CATS.map((c) => [c, r.out[c].length]));
  const examples = Object.fromEntries(CATS.filter((c) => r.out[c].length).map((c) => [c, [...new Set(r.out[c])].slice(0, 3)]));
  return { vw: r.vw, vh: r.vh, counts, examples, total: CATS.reduce((n, c) => n + counts[c], 0) };
}

const summary = {}; // screen -> { audits, violations, byCat }
function record(screen, size, a) {
  const s = (summary[screen] ??= { audits: 0, violations: 0, byCat: Object.fromEntries(CATS.map((c) => [c, 0])), examples: {} });
  s.audits++; s.violations += a.total; (s.windows ??= new Set()).add(`${a.vw}x${a.vh}`);
  for (const c of CATS) { s.byCat[c] += a.counts[c]; if (a.examples[c] && !s.examples[c]) s.examples[c] = a.examples[c]; }
  check(`${screen} @ ${size}: layout clean`, a.total === 0, a.total ? { counts: a.counts, examples: a.examples, window: `${a.vw}x${a.vh}` } : undefined);
}

let run;
try {
  run = await launch(DIR, PORTS);
  let host = await hostRpc(DIR);
  const { mkdirSync: mk, writeFileSync: wf } = await import('node:fs');
  const mkProject = async (name) => { const path = join(DIR, 'projects', name); mk(path, { recursive: true }); wf(join(path, 'README.md'), '# hi\n'); wf(join(path, `${'longfilename'.repeat(10)}.ts`), 'export {};\n'); return host.call('project.create', { path }); };
  const names = [LONG.slice(0, 120), 'rtl-مشروع-طويل-جدا-بدون-مسافات', '日本語のとても長いプロジェクト名前', 'emoji-🚀🚀🚀🚀🚀-project', 'alpha'];
  const projects = [];
  for (const n of names) projects.push(await mkProject(n));
  await host.call('account.update', { id: 'personal', label: 'Personal account with a really long name '.repeat(5) }).catch(() => undefined);
  host.close();
  await run.close();
  run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);

  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const now = Date.now();
  const sess = (id, projectId, title) => db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at)
    VALUES (?, ?, 'personal', 'claude', ?, 'idle', NULL, ?, ?, ?)`).run(id, projectId, title, now - 60_000, now - 60_000, now - 1000);
  let ts = now - 50_000;
  const msg = (sid, id, role, parts) => db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run(id, sid, role, JSON.stringify(parts), ts++);
  const alpha = projects[4]; const long = projects[0];
  sess('chat-fuzz', alpha.id, LONG);
  sess('chat-rtl', alpha.id, 'محادثة طويلة جدا '.repeat(8));
  sess('chat-cjk', alpha.id, '日本語のとても長いチャットのタイトル'.repeat(4));
  sess('chat-emoji', alpha.id, '🚀🎉🔥'.repeat(30));
  for (let i = 0; i < 4; i++) sess(`chat-long-${i}`, long.id, `${LONG} ${i}`);
  msg('chat-fuzz', 'u1', 'user', [{ type: 'text', text: LONG.repeat(6) + ' https://example.com/' + 'very/long/path/'.repeat(30) + '?q=' + 'x'.repeat(200) }]);
  msg('chat-fuzz', 'a1', 'assistant', [{ type: 'text', text: [
    'Unbroken: ' + 'abcdefghij'.repeat(60),
    '', 'A path: /Users/someone/' + 'deeply/nested/folder/'.repeat(12) + 'file.ts',
    '', '```ts\n' + 'const aVeryLongLine = ' + '"x".repeat(10) + '.repeat(12) + ';\n' + 'function f() { return 1; }\n```',
    '', '| ' + Array.from({ length: 14 }, (_, i) => `Column ${i} header`).join(' | ') + ' |', '|' + ' --- |'.repeat(14), '| ' + Array.from({ length: 14 }, (_, i) => `cell ${i} ` + 'w'.repeat(14)).join(' | ') + ' |',
    '', 'RTL: ' + 'هذا نص عربي طويل جدا '.repeat(10), '', 'CJK: ' + '日本語の長い文章です。'.repeat(20), '', 'Emoji: ' + '🚀🎉🔥👩‍👩‍👧‍👦'.repeat(30),
  ].join('\n') }]);
  msg('chat-fuzz', 'a2', 'assistant', [
    { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'echo ' + 'x'.repeat(400) } },
    { type: 'tool_result', id: 't1', output: Array.from({ length: 400 }, (_, i) => `line ${i} ` + 'output '.repeat(40)).join('\n'), isError: false },
  ]);
  msg('chat-fuzz', 'turn:files', 'system', [{ type: 'files_changed', diff: true, files: Array.from({ length: 80 }, (_, i) => ({ path: `/Users/x/projects/${'deep/'.repeat(6)}file-${i}.ts`, add: i, del: 80 - i })) }]);
  db.close();

  run = await launch(DIR, PORTS);
  host = await hostRpc(DIR);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const M = await rendererFor(PORTS, first.id);
  await until('sidebar', () => M.eval(`document.querySelectorAll('[data-project-row]').length >= 3`));
  const setSize = async (id, [w, h]) => { await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(id)}, {x:0,y:0,width:${w},height:${h}})`); await sleep(650); };
  const click = (C, re) => C.eval(`(() => { const b = [...document.querySelectorAll('button, [role=tab], a')].find((x) => new RegExp(${JSON.stringify(re)}, 'i').test((x.getAttribute('aria-label') || x.title || x.innerText || '').trim().split('\\n')[0])); if (b) b.click(); return !!b; })()`);
  await setSize(first.id, [1440, 900]);
  // self-test: the audit must catch known-bad boxes (so a clean run means something)
  await M.eval(AUDIT);
  const bad = await M.eval(`(() => {
    const d = document.createElement('div'); d.id = '__bad';
    d.innerHTML = '<div style="position:absolute;left:0;top:0;z-index:99999;width:200px;display:flex"><div style="flex:none">' + 'x'.repeat(200) + '</div><div style="flex:none;width:150px;height:20px;margin-left:-100px;background:red"></div></div><div style="width:100px;overflow:hidden;white-space:nowrap">' + 'y'.repeat(100) + '</div><div style="width:3000px;height:5px"></div><div style="overflow:auto;height:50px"><div style="overflow:auto;height:50px"><div style="height:500px"></div></div><div style="height:500px"></div></div>';
    document.body.appendChild(d);
    const out = window.__la(); d.remove();
    return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.length]));
  })()`);
  check('self-test: the audit catches page scroll, spill, overlap, clipped text and scroll chaining', bad.page > 0 && bad.spill > 0 && bad.overlap > 0 && bad.clipped > 0 && bad.chain > 0, bad);
  const openChat = async (id) => {
    if (!(await M.eval(`!!document.querySelector('[data-chat-row="${id}"] button')`))) { await M.eval(`[...document.querySelectorAll('[data-project-row] button[aria-label^=Expand]')].forEach((b) => b.click())`); await sleep(400); }
    await M.eval(`document.querySelector('[data-chat-row="${id}"] button')?.click()`);
    await sleep(900);
    if (id === 'chat-fuzz') check('seed: the hostile chat is on screen', await M.eval(`/Averyvery/.test(document.querySelector('[role=log]')?.innerText ?? '')`) || undefined, await M.eval(`({ rows: [...document.querySelectorAll('[data-chat-row]')].map((e) => e.dataset.chatRow), log: (document.querySelector('[role=log]')?.innerText ?? '').slice(0, 300).replace(/\\s+/g, ' '), text: document.body.innerText.slice(0, 200).replace(/\\s+/g, ' ') })`));
  };
  const sweep = async (screen, sizes = SIZES) => {
    for (const s of sizes) { await setSize(first.id, s); record(screen, `${s[0]}x${s[1]}`, await audit(M)); }
    await setSize(first.id, [1440, 900]);
  };
  const splitters = async (screen) => {
    const n = await M.eval(`document.querySelectorAll('[role=separator][aria-orientation]').length`);
    for (let i = 0; i < n; i++) for (const key of ['Home', 'End', 'Home']) {
      await M.eval(`(() => { const h = document.querySelectorAll('[role=separator][aria-orientation]')[${i}]; h?.focus(); h?.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, bubbles: true })); })()`);
      await sleep(300);
      if (key !== 'Home' || i === 0) record(`${screen} splitter ${i} → ${key}`, '1440x900', await audit(M));
    }
  };

  // Home
  await click(M, '^Home$'); await sleep(600);
  await sweep('home');
  // chats
  for (const [id, label] of [['chat-fuzz', 'chat (hostile transcript)'], ['chat-rtl', 'chat (RTL title)'], ['chat-long-0', 'chat (200-char project)']]) {
    await openChat(id);
    await sweep(label);
    if (id === 'chat-fuzz') {
      await M.eval(`(() => { const log = document.querySelector('[role=log]'); const s = [...document.querySelectorAll('*')].find((e) => e.scrollHeight > e.clientHeight + 50 && /auto|scroll/.test(getComputedStyle(e).overflowY) && e.contains(log)); if (s) s.scrollTop = 0; })()`);
      await sleep(400);
      await sweep('chat (hostile transcript, top)');
      // a long "changed files" card scrolled so its sticky header sits over its own rows
      await M.eval(`(() => { const card = document.querySelector('[aria-label="Changed files"]'); const s = card && [...document.querySelectorAll('*')].find((e) => e.scrollHeight > e.clientHeight + 50 && /auto|scroll/.test(getComputedStyle(e).overflowY) && e.contains(card)); if (s) s.scrollTop += card.getBoundingClientRect().top - s.getBoundingClientRect().top + 120; })()`);
      await sleep(400);
      await M.shot(join(OUT, 'changed-files-stuck.png'));
      await sweep('chat (changed-files card, header stuck)', SIZES.filter((z) => z[0] <= 1920));
      await splitters('chat');
    }
  }
  await openChat('chat-fuzz');
  // right panels
  if (!(await M.eval(`!!document.querySelector('[role=tablist][aria-label=Panel]')`))) await click(M, 'Toggle right panel');
  await sleep(500);
  for (const panel of ['Files', 'Browser', 'Diff', 'Terminal']) {
    if (!(await click(M, `^${panel}$`))) { log('no panel button', panel); continue; }
    await sleep(900);
    await sweep(`panel ${panel}`, SIZES.filter((s) => s[0] <= 1920));
  }
  await splitters('panel');
  // project browser and ⌘K
  await click(M, 'All projects');
  await sleep(700);
  await sweep('project browser', SIZES.filter((s) => s[0] <= 1920));
  await M.eval(`document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await M.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }))`);
  await sleep(500);
  await M.eval(`(() => { const i = document.querySelector('[role=dialog] input'); if (i) { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, 'a'); i.dispatchEvent(new Event('input', { bubbles: true })); } })()`);
  await sleep(400);
  await sweep('palette', SIZES.filter((s) => s[0] <= 1920));
  await M.eval(`document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  // Settings pages
  await M.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: ',', metaKey: true, bubbles: true }))`);
  await sleep(800);
  for (const page of ['General', 'Permissions', 'Appearance', 'Accounts', 'Connections', 'Shortcuts', 'Archive', 'Data', 'Diagnostics', 'About', 'Third-party']) {
    if (!(await click(M, `^${page}`))) { log('no settings page', page); continue; }
    await sleep(700);
    await sweep(`settings ${page}`, SIZES.filter((s) => s[0] <= 1920));
  }
  host.close();
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 600));
  if (run) log('app output tail:', run.output().slice(-1500));
} finally {
  if (run) await run.close();
}
writeFileSync(join(OUT, 'layout-check.json'), JSON.stringify({ summary: Object.fromEntries(Object.entries(summary).map(([k, v]) => [k, { ...v, windows: [...v.windows] }])), list }, null, 2));
console.log('\nViolations per screen (audits / violations / by category):');
for (const [k, v] of Object.entries(summary)) console.log(`  ${k.padEnd(34)} ${String(v.audits).padStart(3)} ${String(v.violations).padStart(5)}  [${[...v.windows].join(' ')}] ${CATS.filter((c) => v.byCat[c]).map((c) => `${c}:${v.byCat[c]}`).join(' ')}`);
const passed = list.filter((r) => r.ok).length;
log(`${passed}/${list.length} passed — results in ${OUT}`);
process.exit(passed === list.length && list.length > 0 ? 0 : 1);

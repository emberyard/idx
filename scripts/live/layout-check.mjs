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
// IDX-670: `IDX_LIVE_LAYOUT_SHOTS=1` also saves one 1440x900 picture per screen (`screen-<name>.png`), so two builds can be compared
// pixel by pixel (the New look switch Off must change nothing). The New look section (IDX-1433: always, it ships On) turns Settings ▸ Labs ▸ New look On over the
// host first (no restart) and checks the root attribute, the bundled fonts in use and that no font came from the network.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { AUDIT, CATS } from './layout-audit.mjs';
import * as nav from './nav.mjs';
import { COMPOSER } from '../../packages/protocol/src/config.ts';
import { hostRpc, launch, log, rendererFor, results, skipIntro, sleep, until, openAllProjects, livePorts } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-layout-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-layout-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector']);
const { list, check } = results();
const SIZES = [[360, 640], [520, 760], [600, 700], [700, 500], [855, 700], [900, 520], [1280, 720], [1920, 1080], [3840, 2160], [5000, 1000]];
const LONG = 'Averyveryverylongprojectnamewithoutanyspacesatall'.repeat(4);
const SHOTS = process.env.IDX_LIVE_LAYOUT_SHOTS === '1';
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');


/** Audits one window now; returns { counts, examples }. */
async function audit(C) {
  await C.eval(AUDIT);
  const r = await C.eval('JSON.stringify({ vw: innerWidth, vh: innerHeight, out: window.__la() })').then(JSON.parse);
  // The command palette and the project switcher are a full-window layer (dim off, so no dialog-backdrop class).
  // Controls under that layer are covered on purpose. Anything else still counts.
  const covered = r.out.covered.filter((line) => !/under div\.app-no-drag\.fixed\.inset-0/.test(line));
  r.out.covered = covered;
  const counts = Object.fromEntries(CATS.map((c) => [c, r.out[c].length]));
  const examples = Object.fromEntries(CATS.filter((c) => r.out[c].length).map((c) => [c, [...new Set(r.out[c])].slice(0, 3)]));
  // IDX-632 (C1): at a composer toolbar >= 620 px wide no picker label may be ellipsised: it shows in full or the chip is icon only.
  const cut = await C.eval(`(() => { const out = []; for (const tb of document.querySelectorAll('[role=group][aria-label="Message options"]')) { if (tb.getBoundingClientRect().width < 620) continue; for (const l of tb.querySelectorAll('[data-picker-label]')) { if (getComputedStyle(l).display === 'none') continue; if (l.scrollWidth > l.clientWidth + 1) out.push((l.closest('[data-picker]')?.dataset.picker ?? '?') + ' "' + l.textContent.trim() + '"'); } } return out; })()`);
  counts.chipcut = cut.length;
  if (cut.length) examples.chipcut = cut.slice(0, 3);
  return { vw: r.vw, vh: r.vh, counts, examples, total: CATS.reduce((n, c) => n + counts[c], 0) + cut.length };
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
  // IDX-626: fake meters for the usage strip (the long account name above is its worst case) and a finished turn with a cache lifetime for the cache chip.
  mk(join(DIR, 'data', 'accounts'), { recursive: true });
  const soon = Date.now() + 3 * 3_600_000;
  wf(join(DIR, 'data', 'accounts', 'account-meta.json'), JSON.stringify({ personal: { usage: { accountId: 'personal', current: 'five_hour', updatedAt: Date.now() - 60_000, windows: [{ id: 'five_hour', percent: 86, resetsAt: soon }, { id: 'seven_day', percent: 40, resetsAt: soon + 4 * 86_400_000 }] } } }));
  sess('chat-cjk', alpha.id, '日本語のとても長いチャットのタイトル'.repeat(4));
  sess('chat-emoji', alpha.id, '🚀🎉🔥'.repeat(30));
  for (let i = 0; i < 4; i++) sess(`chat-long-${i}`, long.id, `${LONG} ${i}`);
  msg('chat-rtl', 'cache-u', 'user', [{ type: 'text', text: 'hi' }]);
  msg('chat-rtl', 'cache-a', 'assistant', [{ type: 'text', text: 'ok' }, { type: 'usage', inputTokens: 4200, outputTokens: 5, durationMs: 900, costUsd: 0, totalCostUsd: 0, totalTokens: 4205, cacheReadTokens: 4000, cacheWriteTokens: 200, cacheTtl: '1h' }]);
  msg('chat-fuzz', 'u1', 'user', [{ type: 'text', text: LONG.repeat(6) + ' https://example.com/' + 'very/long/path/'.repeat(30) + '?q=' + 'x'.repeat(200) }]);
  msg('chat-fuzz', 'a1', 'assistant', [{ type: 'text', text: [
    'Unbroken: ' + 'abcdefghij'.repeat(60),
    '', 'A path: /Users/someone/' + 'deeply/nested/folder/'.repeat(12) + 'file.ts',
    '', '```ts\n' + 'const aVeryLongLine = ' + '"x".repeat(10) + '.repeat(12) + ';\n' + 'function f() { return 1; }\n```',
    '', '| ' + Array.from({ length: 14 }, (_, i) => `Column ${i} header`).join(' | ') + ' |', '|' + ' --- |'.repeat(14),
    '| ' + Array.from({ length: 14 }, (_, i) => `cell ${i} ` + 'w'.repeat(14)).join(' | ') + ' |',
    '| ' + Array.from({ length: 14 }, (_, i) => `more ${i}`).join(' | ') + ' |',
    '', 'RTL: ' + 'هذا نص عربي طويل جدا '.repeat(10), '', 'CJK: ' + '日本語の長い文章です。'.repeat(20), '', 'Emoji: ' + '🚀🎉🔥👩‍👩‍👧‍👦'.repeat(30),
    '', '> a quoted line that stays inside the answer',
    '', '- parent item', '  - nested item', '- [x] done item', '- [ ] open item',
    '', '```mermaid', 'flowchart LR', '  A-->B', '```',
  ].join('\n') }]);
  msg('chat-fuzz', 'a2', 'assistant', [
    { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'echo ' + 'x'.repeat(400) } },
    { type: 'tool_result', id: 't1', output: Array.from({ length: 400 }, (_, i) => `line ${i} ` + 'output '.repeat(40)).join('\n'), isError: false },
  ]);
  msg('chat-fuzz', 'turn:files', 'system', [{ type: 'files_changed', diff: true, files: Array.from({ length: 80 }, (_, i) => ({ path: `/Users/x/projects/${'deep/'.repeat(6)}file-${i}.ts`, add: i, del: 80 - i })) }]);
  // IDX-702: rule-read labels with hostile long values, so the row's did line and the header chips are audited at every size.
  db.prepare('UPDATE sessions SET labels = ? WHERE id = ?').run(JSON.stringify({ ticket: 'ABCDEFGHIJ-999999', branch: 'feature/' + 'very-long-branch-name-'.repeat(8), areas: ['apps/' + 'x'.repeat(60), 'packages/' + 'y'.repeat(60)], cli: 'claude', pr: 1234567, did: { files: 1234, add: 987654, del: 123456 } }), 'chat-fuzz');
  db.close();

  run = await launch(DIR, PORTS);
  host = await hostRpc(DIR);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const M = await rendererFor(PORTS, first.id);
  await openAllProjects(M);
  await until('sidebar', () => M.eval(`document.querySelectorAll('[data-project-row]').length >= 3`));
  // ticket 218: the first-run "Set up permissions" dialog sat over every screen of this run (audits skip dialogs, so the screens behind it were never judged); skip it.
  await skipIntro(M);
  // IDX-763: New look ships On, so a fresh window carries data-look="v2" with no click.
  await until('new look on', () => M.eval(`document.documentElement.dataset.look === 'v2'`), 4000);
  check('New look On by default: data-look="v2" on the root', await M.eval(`document.documentElement.dataset.look === 'v2'`));
  // IDX-1433: New look ships On (IDX-763), so its bundled-font checks run every time (they hid behind IDX_LIVE_LAYOUT_LOOK=on and never ran).
  {
    await host.call('labs.set', { id: 'look.new', state: 'on' });
    await until('new look on, no restart', () => M.eval(`document.documentElement.dataset.look === 'v2'`), 10000).catch(() => undefined);
    check('New look On: data-look="v2" without a restart', await M.eval(`document.documentElement.dataset.look === 'v2'`));
    await M.eval(`document.fonts.ready.then(() => true)`);
    const f = await M.eval(`(async () => { await document.fonts.load('14px "Inter Bundled"'); await document.fonts.load('13px "JetBrains Mono Bundled"'); await document.fonts.ready;
      const res = performance.getEntriesByType('resource').filter((e) => /\\.(woff2?|ttf|otf)(\\?|$)/.test(e.name)).map((e) => e.name);
      return { body: getComputedStyle(document.body).fontFamily, sans: document.fonts.check('14px "Inter Bundled"'), mono: document.fonts.check('13px "JetBrains Mono Bundled"'),
        loaded: [...document.fonts].filter((x) => x.status === 'loaded').map((x) => x.family), fontUrls: res, remote: res.filter((u) => /^https?:/.test(u) && !/^https?:\\/\\/(127\\.0\\.0\\.1|localhost)[:/]/.test(u)) }; })()`);
    check('New look On: body text is the bundled Inter', /Inter Bundled/.test(f.body) && f.sans && f.loaded.some((x) => /Inter Bundled/.test(x)), f);
    check('New look On: the bundled JetBrains Mono loads', f.mono && f.loaded.some((x) => /JetBrains Mono Bundled/.test(x)), f);
    check('New look On: no font from the network', f.remote.length === 0, f);
  }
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
  // IDX-1619: a toast is a transient layer (like a tooltip or a menu): a toast button drawn over a field is not a "covered" finding, a plain button over it still is.
  const toastCover = await M.eval(`(() => {
    const mk = (id, toast) => { const d = document.createElement('div'); d.id = id; d.style.cssText = 'position:fixed;left:20px;top:20px;width:300px;height:80px;z-index:99998;background:#fff';
      d.innerHTML = '<textarea aria-label="Probe" style="width:300px;height:80px"></textarea><div ' + (toast ? 'data-toast-region="top"' : '') + ' style="position:absolute;left:0;top:0;width:300px;height:80px"><button style="width:200px;height:60px;background:#ccc">View</button></div>'; document.body.appendChild(d); const n = window.__la().covered.length; d.remove(); return n; };
    return { toast: mk('__t1', true), plain: mk('__t2', false) };
  })()`);
  check('self-test: a toast button over a field is not "covered", a plain button over it is', toastCover.toast === 0 && toastCover.plain > 0, toastCover);
  // IDX-1433: open a chat through the store (nav.chat), not by clicking a sidebar row.
  const openChat = async (id) => {
    await nav.chat(M, id);
    await sleep(500);
    // IDX-273: the transcript renders a moment after the click, longer under load (another run, a build): wait for it, not a fixed 900 ms.
    if (id === 'chat-fuzz') await until('hostile chat transcript', () => M.eval(`/Averyvery/.test(document.querySelector('[role=log]')?.innerText ?? '')`), 10000).catch(() => undefined);
    if (id === 'chat-fuzz') check('seed: the hostile chat is on screen', await M.eval(`/Averyvery/.test(document.querySelector('[role=log]')?.innerText ?? '')`) || undefined, await M.eval(`({ rows: [...document.querySelectorAll('[data-chat-row]')].map((e) => e.dataset.chatRow), log: (document.querySelector('[role=log]')?.innerText ?? '').slice(0, 300).replace(/\\s+/g, ' '), text: document.body.innerText.slice(0, 200).replace(/\\s+/g, ' '), dbg: (() => { const st = window.__idxTest.getState(); const row = document.querySelector('[data-chat-row="chat-fuzz"]'); return { active: st.activeSessionByProject, proj: st.activeProjectId, view: st.view, wp: st.windowProjectIds, buttons: [...(row?.querySelectorAll('button') ?? [])].map((b) => (b.getAttribute('aria-label') || b.innerText).slice(0, 40)) }; })() })`));
  };
  const sweep = async (screen, sizes = SIZES) => {
    for (const s of sizes) { await setSize(first.id, s); record(screen, `${s[0]}x${s[1]}`, await audit(M)); }
    await setSize(first.id, [1440, 900]);
    if (SHOTS) { await sleep(300); await M.shot(join(OUT, `screen-${slug(screen)}.png`)); }
  };
  const splitters = async (screen) => {
    const n = await M.eval(`document.querySelectorAll('[role=separator][aria-orientation]').length`);
    for (let i = 0; i < n; i++) for (const key of ['Home', 'End', 'Home']) {
      await M.eval(`(() => { const h = document.querySelectorAll('[role=separator][aria-orientation]')[${i}]; h?.focus(); h?.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, bubbles: true })); })()`);
      await sleep(300);
      if (key !== 'Home' || i === 0) record(`${screen} splitter ${i} → ${key}`, '1440x900', await audit(M));
    }
  };

  const newDraft = (projectId) => nav.newChat(M, projectId);
  // IDX-727 Home (the landing page: hostile chat titles in Pick up where you left, tickets), Projects and New chat
  await M.eval(`window.__idxTest.actions.openHome()`); await until('home page', () => M.eval(`!!document.querySelector('[data-home-page]')`), 8000).catch(() => undefined); await sleep(800);
  await sweep('home');
  await M.eval(`window.__idxTest.actions.openBrowser({ kind: 'projects' })`); await until('projects page', () => M.eval(`!!document.querySelector('[data-projects-page]')`), 8000); await sleep(600);
  await sweep('projects');
  await newDraft(null); await sleep(600); // IDX-1388: New chat is the start screen
  await sweep('new chat');
  // chats
  for (const [id, label] of [['chat-fuzz', 'chat (hostile transcript)'], ['chat-rtl', 'chat (RTL title)'], ['chat-long-0', 'chat (200-char project)']]) {
    await openChat(id);
    await sweep(label);
    if (id === 'chat-fuzz') {
      // IDX-801: answers at a desktop width and in both themes. A diagram is sandboxed; a failure stays a code block.
      await setSize(first.id, [1440, 900]);
      for (const theme of ['light', 'dark']) {
        await M.eval(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`);
        await sleep(400);
        const style = await M.eval(`(() => {
          const table = document.querySelector('[data-table]');
          const firstCell = table?.querySelector('td, th');
          const block = document.querySelector('[data-testid=code-block]');
          const scroll = block?.querySelector('.code-scroll');
          const diagram = document.querySelector('[data-diagram] iframe');
          const fallback = [...document.querySelectorAll('[data-testid=code-block]')].some((b) => /mermaid/.test(b.textContent ?? '') && /flowchart/.test(b.textContent ?? ''));
          const odd = table?.querySelector('tbody tr:nth-child(odd) td');
          const even = table?.querySelector('tbody tr:nth-child(even) td');
          const quote = document.querySelector('[role=log] blockquote');
          const nested = document.querySelector('[role=log] li ul, [role=log] li ol');
          const prose = document.querySelector('[role=log] .prose-idx');
          const bubble = document.querySelector('[data-bubble]');
          return {
            theme: document.documentElement.dataset.theme,
            table: !!table && getComputedStyle(table).overflowX === 'auto',
            sticky: firstCell ? getComputedStyle(firstCell).position === 'sticky' : false,
            // ticket 1177: rows are separated by a hairline, not a zebra fill. The first column stays sticky and the table still scrolls in its box.
            rules: !!(odd && even) && parseFloat(getComputedStyle(odd).borderBottomWidth) > 0,
            lang: /ts/.test(block?.textContent ?? ''),
            copy: !!block?.querySelector('[aria-label="Copy code"], [aria-label="Copied"]'),
            nowrap: !!scroll && !scroll.hasAttribute('data-wrap'),
            quote: !!quote,
            nested: !!nested,
            // IDX-1259 (#1141, DESIGN-V3 "Thread"): code, tables, diffs and images may run wider than the prose column (up to the wide block),
            // so a wide block must stay inside the thread's scroller, not inside the prose box.
            fits: (!prose || [...prose.querySelectorAll('*')].every((e) => { const r = e.getBoundingClientRect(); const log = document.querySelector('[role=log]'); const sc = [...document.querySelectorAll('*')].find((x) => x.contains(log) && x.scrollHeight > x.clientHeight + 50 && /auto|scroll/.test(getComputedStyle(x).overflowY)) ?? log; const l = sc.getBoundingClientRect(); const clippedInside = (() => { for (let a = e.parentElement; a && a !== prose; a = a.parentElement) if (getComputedStyle(a).overflowX !== 'visible') return true; return false; })(); return r.width === 0 || clippedInside || (r.left >= l.left - 2 && r.right <= l.right + 2); })) && (!bubble || bubble.scrollWidth <= bubble.clientWidth + 2),
            widths: { prose: prose ? [prose.scrollWidth, prose.clientWidth] : null, bubble: bubble ? [bubble.scrollWidth, bubble.clientWidth] : null,
              wide: prose ? [...prose.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().right > prose.getBoundingClientRect().right + 2).slice(0, 3).map((e) => e.tagName + '.' + String(e.className).slice(0, 60)) : [] },
            diagram: (diagram?.getAttribute('sandbox') === '') || fallback,
          };
        })()`);
        check(`IDX-801 answer styling @ 1440 ${theme}`, style.table && style.sticky && style.rules && style.lang && style.copy && style.nowrap && style.quote && style.nested && style.fits && style.diagram, style);
      }
      await M.eval(`(() => { const log = document.querySelector('[role=log]'); const s = [...document.querySelectorAll('*')].find((e) => e.scrollHeight > e.clientHeight + 50 && /auto|scroll/.test(getComputedStyle(e).overflowY) && e.contains(log)); if (s) s.scrollTop = 0; })()`);
      await sleep(400);
      await sweep('chat (hostile transcript, top)');
      // the changed-files chip on the answer row (ticket 1798; it replaced the card) scrolled into view
      await M.eval(`(() => { const card = document.querySelector('[data-testid="changed-chip"]'); const s = card && [...document.querySelectorAll('*')].find((e) => e.scrollHeight > e.clientHeight + 50 && /auto|scroll/.test(getComputedStyle(e).overflowY) && e.contains(card)); if (s) s.scrollTop += card.getBoundingClientRect().top - s.getBoundingClientRect().top + 120; })()`);
      await sleep(400);
      await M.shot(join(OUT, 'changed-files-stuck.png'));
      await sweep('chat (changed-files chip)', SIZES.filter((z) => z[0] <= 1920));
      await splitters('chat');
    }
  }
  // ticket 218: an empty chat of the 200-character project (the hero title is an unbroken string)
  // A new chat in the 200-character project (IDX-1433: nav.newChat opens the draft in that project; no In: row to pick from since IDX-1388).
  await newDraft(long.id);
  // IDX-1259 (f12f51caf1, #1224): the project shows once, in the strip above the box (`COMPOSER.strip.label`), as its name; the In: chip is gone from a draft in a project.
  const stripProject = `(document.querySelector('[role=group][aria-label="${COMPOSER.strip.label}"] button')?.innerText ?? '')`;
  const heroName = `${stripProject}.trim().startsWith('Avery')`;
  await until('long project hero', () => M.eval(heroName), 4000);
  check('seed: the new-chat hero shows the long project name', await M.eval(heroName), await M.eval(stripProject));
  await sweep('new chat (200-char project)');
  await openChat('chat-fuzz');
  // right panels
  // IDX-1433: panes open by their header toggle (nav.pane); the old Panel tablist is gone.
  for (const [pane, label] of [['files', 'Files'], ['browser', 'Browser'], ['diff', 'Changes'], ['terminal', 'Shell']]) {
    await nav.pane(M, pane);
    await sleep(900);
    await sweep(`panel ${label}`, SIZES.filter((s) => s[0] <= 1920));
  }
  await splitters('panel');
  // project browser and ⌘K
  await M.eval(`window.__idxTest.actions.setPaletteOpen(true, 'projects')`); // ⌘P (ticket 456: no All projects… row any more)
  await sleep(700);
  await sweep('project switcher', SIZES.filter((s) => s[0] <= 1920));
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
  // IDX-737: Simpler IDX (On) has 9 sections with tabs; Chats is new, Time opens from Diagnostics. Advanced folds are opened so their rows are audited too, at 1440 and 3840 as well.
  // IDX-1433 (review): old ids are aliases now (settings/routes.ts): chats -> general, context -> rules, notices -> about; archive and time leave
  // Settings (the Archive tab of Projects, the Time region of Activity). Each is waited for where it really lands; one that does not open fails.
  // ticket 1680: the Labs page is gone; its old id opens Chats at the Beta features fold.
  const LANDS = { chats: 'general', context: 'rules', notices: 'about', labs: 'general' };
  const PLACES = { archive: `['archive', 'projects'].includes(window.__idxTest.getState().view)`, time: `window.__idxTest.getState().view === 'activity'` };
  for (const page of ['general', 'chats', 'permissions', 'appearance', 'shortcuts', 'profiles', 'connections', 'phone', 'rules', 'context', 'data', 'archive', 'about', 'diagnostics', 'time', 'labs', 'notices']) {
    try {
      if (PLACES[page]) { await M.eval(`window.__idxTest.actions.openSettings(${JSON.stringify(page)})`); await until(`${page} view`, () => M.eval(PLACES[page]), 10000); }
      else await nav.settings(M, page, { section: LANDS[page] ?? page });
    } catch (e) { check(`settings page ${page} opens`, false, String(e.message).slice(0, 160)); continue; }
    await sleep(700);
    await M.eval(`document.querySelectorAll('[data-advanced-toggle][aria-expanded=false]').forEach((b) => b.click())`);
    await sleep(300);
    if (page === 'labs') check('settings page labs shows the Beta features switches', await M.eval(`/Beta features/.test(document.querySelector('[data-settings-layout]')?.innerText ?? '') && /Calmer screen/.test(document.querySelector('[data-settings-layout]')?.innerText ?? '')`));
    await sweep(`settings ${page}`, [[1440, 900], [3840, 2160], ...SIZES.filter((s) => s[0] <= 1920)]);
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

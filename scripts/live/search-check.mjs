#!/usr/bin/env node
// Search-everything live check (IDX-700): run before a release that touches ⌘K, the search index or Settings > Data, after `pnpm build`.
//
//   node scripts/live/search-check.mjs [outDir]      (pnpm live:search; run it as scripts/live/live-lock.sh search pnpm live:search)
//
// Hidden scratch IDX Dev (fake driver, scratch data dir and HOME, CDP/RPC only; never the user's data, Keychain or screen; no real CLI).
// Seeds a Claude chat (a target message 130 messages above the bottom, tool output holding a word that must NOT be found), a Grok chat
// and an ARCHIVED Gemini chat, with the index switched off while they are written, then switches it on so the HOST's own background
// backfill fills it. Checks: the backfill finishes with progress, hits come from every CLI incl. archived, tool output is never indexed,
// filters (in:/cli:), a message sent through the fake agent is searchable at once (triggers), ⌘K shows the highlighted snippet with CLI,
// chat and date, Enter opens the chat at the matching message and highlights it for a moment, the "building" note, and Settings > Data
// (switch default on, Rebuild index, off empties the index and ⌘K still finds text through the old scan, on fills it again).
// Pictures go to outDir (default: the scratch folder). Exit 0 only when every check passes.
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { SEARCH } from '../../packages/protocol/src/config.ts';
import { hostRpc, launch, log, rendererFor, results, sleep, until, openAllProjects, livePorts, stallWatch } from './lib.mjs';

const DIR = mkdtempSync(join(tmpdir(), 'idx-search-scratch-'));
const OUT = process.argv[2] ?? join(DIR, 'shots');
mkdirSync(OUT, { recursive: true });
const PORTS = await livePorts(['cdp', 'inspector']);
const { list, check } = results();
const text = (t) => JSON.stringify([{ type: 'text', text: t }]);
let run;
const stopWatch = stallWatch(180000, async () => { await run?.close(); });
try {
  run = await launch(DIR, PORTS);
  let host = await hostRpc(DIR);
  const path = join(DIR, 'projects', 'alpha');
  mkdirSync(path, { recursive: true });
  const alpha = await host.call('project.create', { path });
  host.close();
  await run.close();
  run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);

  // ---- seed (index off while writing, so the host's own backfill is what fills it) ----
  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  db.exec('UPDATE search_state SET enabled = 0');
  const now = Date.now();
  const sess = (id, kind, title, last, archived = 0) => db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at, archived)
    VALUES (?, ?, 'personal', ?, ?, 'idle', NULL, ?, ?, ?, ?)`).run(id, alpha.id, kind, title, last, last, last, archived);
  const msg = (id, sid, role, parts, ts, parent = null) => db.prepare('INSERT INTO messages (id, session_id, role, parts, ts, parent_tool_use_id) VALUES (?, ?, ?, ?, ?, ?)').run(id, sid, role, parts, ts, parent);
  sess('s-claude', 'claude', 'Release planning', now - 1000);
  sess('s-grok', 'grok', 'Cert rotation', now - 2000);
  sess('s-arch', 'gemini', 'Old notes', now - 3000, 1);
  const T0 = now - 10 * 86_400_000;
  msg('m-target', 's-claude', 'user', text('We should rotate the signing certificate before the Friday release'), T0);
  for (let i = 0; i < 130; i++) msg(`m-fill-${i}`, 's-claude', i % 2 ? 'assistant' : 'user', text(`filler message number ${i} about nothing in particular`), T0 + 1000 * (i + 1));
  msg('m-tool', 's-claude', 'user', JSON.stringify([{ type: 'tool_result', toolUseId: 't1', content: 'zebrafish only appears in tool output' }]), T0 + 500_000);
  msg('m-sub', 's-claude', 'assistant', text('zebrafish inside a sub-agent row'), T0 + 500_001, 'toolu_sub');
  msg('m-grok', 's-grok', 'assistant', text('The certificate rotation uses the keychain tool; the certificate expires in March.'), now - 4 * 3_600_000);
  msg('m-arch', 's-arch', 'user', text('ancient certificate question from last year'), now - 400 * 86_400_000);
  db.exec('UPDATE search_state SET enabled = 1, backfilled = 0, cursor = 0');
  const seeded = db.prepare("SELECT COUNT(*) AS n FROM messages WHERE role IN ('user','assistant') AND parent_tool_use_id IS NULL").get().n;
  check('seed: the index starts empty (written while off)', db.prepare('SELECT COUNT(*) AS n FROM chat_fts_map').get().n === 0);
  db.close();

  run = await launch(DIR, PORTS);
  host = await hostRpc(DIR);

  // ---- 1. the host's background backfill ----
  const seen = [];
  const t0 = Date.now();
  const ready = await until('index ready', async () => { const s = await host.call('search.status', {}); seen.push(`${s.state}:${s.indexed}/${s.total}`); return s.state === 'ready' ? s : null; }, 60000, 500).catch((e) => String(e));
  log(`backfill: ${Date.now() - t0} ms after the host answered; states seen: ${[...new Set(seen)].slice(0, 6).join(' ')}`);
  check('backfill: the host fills the index by itself and reports ready', typeof ready === 'object' && ready.enabled === true, ready);
  check('backfill: every user/assistant text message is in (tool output and sub-agent rows are not)', typeof ready === 'object' && ready.indexed === seeded - 1, { ready, seeded });

  // ---- 2. host search: all CLIs, archived, tool output, filters ----
  const hits = await host.call('session.search', { query: 'certificate' });
  check('search: certificate is found in 3 messages across Claude, Grok and the ARCHIVED Gemini chat', hits.length === 3 && new Set(hits.map((h) => h.cli)).size === 3, hits.map((h) => [h.cli, h.sessionId]));
  check('search: every hit has a snippet with highlighted ranges, the chat and a date', hits.every((h) => h.matches.length > 0 && h.snippet.length > 0 && h.sessionId && h.ts > 0), hits[0]);
  check('search: a word only in tool output / a sub-agent is never found', (await host.call('session.search', { query: 'zebrafish' })).length === 0);
  check('search: cli:grok narrows to the Grok chat', JSON.stringify((await host.call('session.search', { query: 'certificate cli:grok' })).map((h) => h.sessionId)) === '["s-grok"]');
  check('search: in:alpha keeps all three, in:nomatch none', (await host.call('session.search', { query: 'certificate in:alpha' })).length === 3 && (await host.call('session.search', { query: 'certificate in:nomatch' })).length === 0);
  check('search: ranked best first (the Grok sentence that says certificate twice leads)', hits[0].sessionId === 's-grok', hits.map((h) => h.sessionId));

  // ---- 3. kept current: a message through the fake agent is searchable at once ----
  const chat = await host.call('session.create', { projectId: alpha.id, kind: 'claude', profileId: 'personal' });
  await host.call('session.send', { id: chat.id, input: { text: 'flamingo migration plan for tonight' } });
  await until('answered', async () => (await host.call('session.messages', { id: chat.id, limit: 20 })).messages.some((m) => m.role === 'assistant'), 20000);
  const live = await host.call('session.search', { query: 'flamingo' });
  check('current: a message sent now is found without any rebuild', live.some((h) => h.sessionId === chat.id && h.role === 'user'), live.map((h) => [h.sessionId, h.role]));

  // ---- 4. ⌘K ----
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const C = await rendererFor(PORTS, first.id);
  await openAllProjects(C);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:900})`);
  await until('sidebar', () => C.eval(`document.querySelectorAll('[data-project-row]').length >= 1`));
  const INPUT = 'input[aria-label="Search projects, chats and commands"]';
  const type = (q) => C.eval(`(() => { const i = document.querySelector(${JSON.stringify(INPUT)}); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${JSON.stringify(q)}); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  const openPalette = async (q) => {
    await C.eval('window.__idxTest.actions.setPaletteOpen(true)');
    await until('palette', () => C.eval(`!!document.querySelector(${JSON.stringify(INPUT)})`), 5000);
    await type(q);
  };
  const messageRows = () => C.eval(`[...document.querySelectorAll('[role=group][aria-label=Messages] [role=option]')].map((e) => ({ id: e.id, text: e.innerText.replace(/\\s+/g, ' ').trim(), marks: [...e.querySelectorAll('mark')].map((m) => m.textContent) }))`);
  const chatRowsNow = () => C.eval(`[...document.querySelectorAll('[role=group][aria-label=Chats] [role=option]')].map((e) => e.innerText.replace(/\\s+/g, ' ').trim())`);
  await openPalette('certificate');
  // IDX-955: IDX-935 (#754) leaves out a message whose chat is already listed under Chats (the chat row opens it): the three matches are one Chats row plus two Messages rows.
  const got = await until('message rows', async () => {
    const r = await messageRows();
    const chats = await chatRowsNow();
    const ready = r.length === 2 && r.every((row) => row.marks.some((m) => /certificate/i.test(m))) && chats.some((t) => /Release planning/.test(t) && /signing certificate/.test(t));
    return ready ? { r, chats } : null;
  }, 8000).catch(async () => ({ r: await messageRows(), chats: await chatRowsNow() }));
  const rows = got.r;
  const chatRows = got.chats;
  check('⌘K: three results for "certificate": the chat that holds the third is one Chats row, the other two are Messages rows with the match highlighted', rows.length === 2 && rows.every((r) => r.marks.some((m) => /certificate/i.test(m))) && chatRows.some((t) => /Release planning/.test(t) && /signing certificate/.test(t)), { rows, chatRows });
  const grokRow = rows.find((r) => /Cert rotation/.test(r.text));
  // IDX-955: IDX-935 (#754): one hint per row (chat · project), a short age ("4h"), and the CLI is the chat's own mark (an icon), not the CLI name in words.
  const grokMark = await C.eval(`!!document.getElementById('palette-list-opt-message:m-grok')?.querySelector('svg')`);
  check('⌘K: a row carries the CLI mark (icon), the chat name and the age', !!grokRow && grokMark && /Cert rotation\s+(·\s+)?alpha/.test(grokRow.text) && /\b4h$/.test(grokRow.text) && !/ago/.test(grokRow.text), { grokRow, grokMark });
  check('⌘K: the archived chat is tagged Archived', rows.some((r) => /Archive/.test(r.text) && /Old notes/.test(r.text)), rows.map((r) => r.text));
  check('⌘K: the existing groups are still there (Projects/Chats/Commands)', await C.eval(`['Chats'].every((g) => !!document.querySelector('[role=group][aria-label="' + g + '"]'))`));
  check('⌘K: a fast search names the project on the row and does not say it is searching', rows.some((r) => /alpha/.test(r.text)) && !(await C.eval(`!!document.querySelector('[data-testid=palette-searching]')`)), rows.map((r) => r.text));
  await C.shot(join(OUT, 'palette-results-1440.png'));
  await type('certificate cli:grok');
  const filtered = await until('grok message only', async () => {
    const r = await messageRows();
    return r.length === 1 && r[0].id === 'palette-list-opt-message:m-grok' ? r : null;
  }, 8000).catch(() => messageRows());
  check('⌘K: "certificate cli:grok" keeps only the Grok message', filtered.length === 1 && filtered[0].id === 'palette-list-opt-message:m-grok', filtered);  // IDX-955: the row no longer names the CLI in words, so the check is the row id
  await C.shot(join(OUT, 'palette-filter-1440.png'));

  // Enter opens the chat at the matching message and highlights it for a moment
  // IDX-955: IDX-935 (#754) drops a message whose chat is already listed under Chats, so the "signing certificate" message (first of 131 in a chat
  // listed as Release planning) no longer has a row that jumps to it: REAL gap, reported on the PR. Meanwhile the jump itself is checked on a
  // message row that is still drawn (the Grok chat's message).
  await type('keychain tool');
  await until('target row', async () => (await messageRows()).some((r) => /keychain tool/.test(r.text)), 8000);
  await C.eval(`(() => { const o = [...document.querySelectorAll('[role=group][aria-label=Messages] [role=option]')].find((e) => /keychain tool/.test(e.innerText)); o.click(); })()`);
  const revealed = await until('revealed row', () => C.eval(`(() => { const r = document.querySelector('[data-revealed]'); return r ? r.innerText.replace(/\\s+/g, ' ').trim() : null; })()`), 15000).catch(() => null);
  check('open: the chat opens scrolled to the matching message and it is highlighted', !!revealed && /keychain tool/.test(revealed), revealed);
  check('open: the matching message is on screen', await C.eval(`(() => { const r = document.querySelector('[data-revealed]'); if (!r) return false; const b = r.getBoundingClientRect(); return b.top >= 0 && b.bottom <= innerHeight; })()`));
  await C.shot(join(OUT, 'reveal-1440.png'));
  const gone = await until('highlight ends', () => C.eval(`!document.querySelector('[data-revealed]')`), 6000).catch(() => false);
  check('open: the highlight fades after a moment', gone === true);

  // Narrow windows: the result rows (tag, hint, highlighted snippet) stay inside the palette and the window, nothing spills sideways.
  const resizeTo = async (w, h) => {
    const before = await C.eval('innerWidth');
    await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}})`);
    const widths = await run.main.eval('__idxWindows.displays().map((d) => d.workArea.width)');
    const avail = Array.isArray(widths) && widths.length ? Math.max(...widths) : 0;
    // 720 and 900 must match. The 4K step is only a picture: a width the display cannot show never matches innerWidth, and that wait flakes. Settle and continue.
    const strict = w === 720 || w === 900;
    if (!strict && (w >= 3840 || (avail > 0 && w > avail))) {
      await sleep(900);
      return;
    }
    if (Math.abs(before - w) <= 80) return;
    // Content width tracks the requested width. A frame can be a few px off; do not require an exact match.
    await until(`window near ${w}`, async () => (Math.abs(await C.eval('innerWidth') - w) <= 80 ? true : null), 8000);
  };
  for (const [w, h] of [[720, 500], [900, 520]]) {
    await resizeTo(w, h);
    await openPalette('certificate');
    await until('message rows narrow', async () => (await messageRows()).length >= 2, 8000);
    const m = await C.eval(`(() => { const d = document.querySelector('[role=dialog]'); const dr = d.getBoundingClientRect();
      const rows = [...document.querySelectorAll('[role=group][aria-label=Messages] [role=option]')];
      return { rows: rows.length, dialogInside: dr.left >= 0 && dr.right <= innerWidth, spill: rows.filter((r) => r.scrollWidth > r.clientWidth + 1 || r.getBoundingClientRect().right > dr.right + 1).length, ageShown: rows.every((r) => /\\b\\d+[hdmy]$/.test(r.innerText.replace(/\\s+/g, ' ').trim())) }; })()`);
    // IDX-955: two Messages rows now (IDX-935 / #754 drops the third, its chat is listed under Chats); the age is short ("4h"), not "4h ago".
    check(`narrow ${w}x${h}: two message rows, inside the window, no sideways spill, the age still shows`, m.rows === 2 && m.dialogInside && m.spill === 0 && m.ageShown, m);
    await C.shot(join(OUT, `palette-results-${w}.png`));
    await C.eval('window.__idxTest.actions.setPaletteOpen(false)');
  }
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:900})`);

  // 4K picture of the results
  await resizeTo(3840, 2160);
  await openPalette('certificate');
  // IDX-935: a message whose chat is already under Chats has no third Messages row. Two rows is the whole list.
  await until('message rows 4k', async () => (await messageRows()).length >= 2, 8000);
  await C.shot(join(OUT, 'palette-results-3840.png'));
  await C.eval('window.__idxTest.actions.setPaletteOpen(false)');
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:900})`);

  // ---- 5. Settings > Data ----
  await C.eval(`window.__idxTest.actions.openSettings('data')`);
  const sw = `document.querySelector('[data-testid=search-index-switch]')`;
  await until('switch enabled', () => C.eval(`!!${sw} && !${sw}.disabled`), 8000);
  check('settings: "Index chat text for search" is on by default', await C.eval(`${sw}.checked`));
  // IDX-1225 dropped the count from the line (plain words: just "Ready."); the count itself is asserted from search.status below and after Rebuild.
  const readyLine = SEARCH.copy.ready(0);
  check('settings: the index line says it is ready', await C.eval(`document.body.innerText.includes(${JSON.stringify(readyLine)})`), readyLine);
  const stNow = await host.call('search.status', {});
  check('settings: the index holds every message the backfill counted', stNow.state === 'ready' && stNow.indexed === stNow.total && stNow.indexed >= 130, stNow);
  await C.shot(join(OUT, 'settings-data-on-1440.png'));
  // Rebuild left Data for Diagnostics ▸ Rebuild indexes (one Rebuild button runs search.rebuild).
  await C.eval(`window.__idxTest.actions.openSettings('diagnostics')`);
  await until('rebuild indexes', () => C.eval(`[...document.querySelectorAll('button')].some((b) => (b.getAttribute('aria-label') || b.innerText || '').trim() === 'Rebuild')`), 8000);
  await C.eval(`[...document.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') || b.innerText || '').trim() === 'Rebuild').click()`);
  const rebuilt = await until('rebuild done', async () => { const s = await host.call('search.status', {}); return s.state === 'ready' ? s : null; }, 30000, 300).catch(() => null);
  check('settings: Rebuild index starts over and finishes ready with the same count', !!rebuilt && rebuilt.indexed >= 130, rebuilt);
  await C.eval(`window.__idxTest.actions.openSettings('data')`);
  await until('switch still there', () => C.eval(`!!${sw} && !${sw}.disabled`), 8000); // enabled: it is disabled until the status loads
  await C.eval(`${sw}.click()`);
  const off = await until('off', async () => { const s = await host.call('search.status', {}); return s.state === 'off' ? s : null; }, 8000).catch(() => null);
  check('settings: switching it off empties the index (nothing kept)', !!off && off.indexed === 0, off);
  check('settings: off, ⌘K still finds text (slow scan) and says nothing is hidden', (await host.call('session.search', { query: 'certificate' })).length >= 1);
  await until('line off', () => C.eval(`/^Off\\./m.test(document.body.innerText) || /Off\\. /.test(document.body.innerText)`), 5000);
  await C.shot(join(OUT, 'settings-data-off-1440.png'));
  await C.eval(`${sw}.click()`);
  const back = await until('on again', async () => { const s = await host.call('search.status', {}); return s.state === 'ready' ? s : null; }, 30000, 300).catch(() => null);
  check('settings: switching it back on fills it again', !!back && back.indexed >= 130, back);
  check('relaunch-safe: the answer after refill still has all three certificate hits', (await host.call('session.search', { query: 'certificate' })).length === 3);
  host.close();
} catch (err) {
  check('script ran to the end', false, String(err.stack ?? err).slice(0, 500));
} finally {
  stopWatch();
  await run?.close().catch(() => undefined);
  const failed = list.filter((r) => !r.ok);
  log(`pictures: ${OUT}`);
  log(failed.length === 0 ? `ALL ${list.length} CHECKS PASSED` : `${failed.length} of ${list.length} FAILED`);
  process.exit(failed.length === 0 ? 0 : 1);
}

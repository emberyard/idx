#!/usr/bin/env node
// Chats started elsewhere live check (IDX-716): run before a release that touches apps/host/src/outside/, the Started elsewhere dialog,
// the sidebar row or ⌘K outside hits, after `pnpm build`.
//
//   node scripts/live/outside-check.mjs [outDir]      (pnpm live:outside; run it as scripts/live/live-lock.sh outside pnpm live:outside)
//
// Hidden scratch IDX Dev (fake driver, scratch data dir and a scratch HOME holding hand-written stores for Claude Code, Gemini, Grok,
// Cursor and Antigravity from scripts/live/outside-fixture.mjs; CDP/RPC only; never the user's data, stores, Keychain or screen).
// Checks: Labs off for the project = Claude only; switch on = all five CLIs with counts; preview; the sidebar row and the dialog
// (1440, 900 and 3840 wide); ⌘K finds outside text with its CLI tag and Enter opens the dialog on that chat; Open here makes an IDX
// chat with the CLI's own id and history; Hide; and not one byte of any CLI store changed. Exit 0 only when every check passes.
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hostRpc, launch, log, rendererFor, results, until, openAllProjects, livePorts, stallWatch } from './lib.mjs';
import { IDS, WORDS, writeOutsideFixture } from './outside-fixture.mjs';

const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-outside-scratch-')));

const OUT = process.argv[2] ?? join(DIR, 'shots');
mkdirSync(OUT, { recursive: true });
const PORTS = await livePorts(['cdp', 'inspector']);
const { list, check } = results();
const HOME = join(DIR, 'home');
const LAB = 'chats.started-elsewhere';

/** Hash of every file in the CLI stores (path, size, content). */
function storeHash(files) {
  const h = createHash('sha256');
  const walk = (d) => {
    let entries = [];
    try { entries = readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)); } catch { return; }
    for (const n of entries) {
      const p = join(d, n.name);
      if (n.isDirectory()) walk(p);
      else { h.update(p); h.update(String(statSync(p).size)); h.update(readFileSync(p)); if (files) files[p] = createHash('sha256').update(readFileSync(p)).digest('hex'); }
    }
  };
  for (const s of ['.claude/projects', '.gemini', '.grok', '.cursor']) walk(join(HOME, s));
  return h.digest('hex');
}

let run;
const stopWatch = stallWatch(180000, async () => { await run?.close(); });
try {
  const path = join(DIR, 'projects', 'alpha');
  mkdirSync(path, { recursive: true });
  mkdirSync(HOME, { recursive: true });
  writeOutsideFixture(HOME, path, Date.now() - 60_000);
  const beforeFiles = {};
  const before = storeHash(beforeFiles);

  run = await launch(DIR, PORTS);
  const host = await hostRpc(DIR);
  // IDX-955: IDX-851 (#730) quietly marks a Balanced project trusted for Gemini (~/.gemini/trustedFolders.json) unless asked first; this suite proves
  // IDX only READS the CLI stores, so it asks first (nothing is written until answered).
  await host.call('settings.set', { quietFilesAskFirst: true });
  const alpha = await host.call('project.create', { path });

  // ---- 1. Switch Off for this project: only Claude Code (the old Import from terminal). It ships On. ----
  await host.call('labs.set', { id: LAB, state: 'off' });
  const off = await host.call('outside.list', { projectId: alpha.id });
  check('switch not on here: allowed=false, only the Claude Code chat is listed', off.allowed === false && off.chats.map((c) => c.cli).join() === 'claude', off.chats.map((c) => c.cli));
  check('switch not on here: a Grok preview is refused', await host.call('outside.preview', { projectId: alpha.id, cli: 'grok', nativeId: IDS.grok }).then(() => false, () => true));

  // ---- 2. switch on for this project: all five CLIs ----
  await host.call('labs.set', { id: LAB, state: 'limited', projects: [alpha.id] });
  const on = await host.call('outside.list', { projectId: alpha.id, refresh: true });
  const clis = on.chats.map((c) => c.cli);
  check('switch on: Claude, Gemini, Grok, Cursor and Antigravity chats are listed, newest first', ['claude', 'gemini', 'grok', 'cursor', 'antigravity'].every((c) => clis.includes(c)) && on.chats.every((c, i, a) => i === 0 || a[i - 1].lastModified >= c.lastModified), clis);
  const by = Object.fromEntries(on.chats.map((c) => [c.nativeId, c]));
  check('switch on: real counts (Claude 4, Gemini 2, Grok 2, Cursor 2, Antigravity 7 steps)', by[IDS.claude]?.count === 4 && by[IDS.gemini]?.count === 2 && by[IDS.grok]?.count === 2 && by[IDS.cursor]?.count === 2 && by[IDS.agy]?.count === 7 && by[IDS.agy]?.countUnit === 'steps', on.chats.map((c) => [c.cli, c.count]));
  check('switch on: nothing reported unreadable', on.unreadable.length === 0, on.unreadable);
  const pv = await host.call('outside.preview', { projectId: alpha.id, cli: 'cursor', nativeId: IDS.cursor });
  check('preview: Cursor text, user query unwrapped', pv.readable && pv.messages[0]?.text === `Check the ${WORDS.cursor}`, pv);

  // ---- 3. the window: sidebar row, dialog ----
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const C = await rendererFor(PORTS, first.id);
  await openAllProjects(C);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:900})`);
  await until('sidebar', () => C.eval(`document.querySelectorAll('[data-project-row], [data-this-project]').length >= 1`), 15000);
  // IDX-1164 (design v5, #920): the main window's sidebar no longer shows an "N started elsewhere" row (only a project's own window does);
  // the entry is "Chats started elsewhere…" in the project's right-click menu (shell/placeMenu.ts), so the check opens that menu.
  await C.eval(`window.__idxTest.actions.openProject(${JSON.stringify(alpha.id)})`).catch(() => undefined);
  await until('project row', () => C.eval(`!!document.querySelector('[data-project-open]')`), 15000);
  await C.eval(`document.querySelector('[data-project-open]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 60, clientY: 250 }))`);
  // The entry sits in the menu's "More" submenu (PROJECT_MENU.more): open it first (click, then ArrowRight as a fallback).
  await until('More item', () => C.eval(`[...document.querySelectorAll('[role=menuitem]')].some((e) => /^More/.test(e.innerText.trim()))`), 8000).catch(() => undefined);
  await C.eval(`(() => { const m = [...document.querySelectorAll('[role=menuitem]')].find((e) => /^More/.test(e.innerText.trim())); m?.focus(); m?.click(); })()`);
  const rowText = await until('started elsewhere menu item', () => C.eval(`(() => { const b = [...document.querySelectorAll('[role=menuitem]')].find((e) => /started elsewhere/i.test(e.innerText)); return b ? b.innerText.trim() : null; })()`), 8000).catch(() => null);
  check('project menu: "Chats started elsewhere…" entry (the sidebar row moved here)', !!rowText && /started elsewhere/i.test(rowText), rowText);
  await C.shot(join(OUT, 'sidebar-row-1440.png'));
  await C.eval(`[...document.querySelectorAll('[role=menuitem]')].find((e) => /started elsewhere/i.test(e.innerText))?.click()`);
  const dialogRows = await until('dialog rows', () => C.eval(`(() => { const r = [...document.querySelectorAll('[role=dialog] [data-outside-chat]')]; return r.length >= 5 ? r.map((e) => e.innerText.replace(/\\s+/g, ' ').trim()) : null; })()`), 10000).catch(() => null);
  check('dialog: one row per chat with title, age, size and CLI', !!dialogRows && dialogRows.some((t) => /Grok/.test(t) && /2 messages/.test(t)) && dialogRows.some((t) => /7 steps/.test(t)), dialogRows);
  await C.shot(join(OUT, 'dialog-1440.png'));
  await C.eval(`[...document.querySelectorAll('[role=dialog] [data-outside-chat="cursor:${IDS.cursor}"] button')].find((b) => /^Preview/.test(b.getAttribute('aria-label') || ''))?.click()`);
  const preview = await until('preview', () => C.eval(`(() => { const p = document.querySelector('[data-outside-preview]'); return p && /KESTREL/.test(p.innerText) ? p.innerText : null; })()`), 8000).catch(() => null);
  check('dialog: Preview shows the chat\'s text read-only', !!preview, preview);
  await C.shot(join(OUT, 'dialog-preview-1440.png'));
  for (const [w, h] of [[900, 560], [3840, 2160]]) {
    await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}})`);
    await until('dialog inside', () => C.eval(`(() => { const d = document.querySelector('[role=dialog]'); if (!d) return null; const r = d.getBoundingClientRect(); return r.width > 0 && r.right <= innerWidth && r.bottom <= innerHeight ? true : null; })()`), 4000);
    const m = await C.eval(`(() => { const d = document.querySelector('[role=dialog]'); if (!d) return null; const r = d.getBoundingClientRect();
      const spill = [...d.querySelectorAll('[data-outside-chat]')].filter((e) => e.scrollWidth > e.clientWidth + 1).length;
      return { inside: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight, spill, pageScroll: document.documentElement.scrollWidth > innerWidth }; })()`);
    check(`dialog ${w}x${h}: inside the window, no sideways spill`, !!m && m.inside && m.spill === 0 && !m.pageScroll, m);
    await C.shot(join(OUT, `dialog-${w}.png`));
  }
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:900})`);
  await C.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await until('dialog closed', () => C.eval(`!document.querySelector('[role=dialog]')`), 5000);

  // ---- 4. ⌘K: outside text with its CLI tag ----
  // IDX-955: IDX-920 (#750) made Past chats (setting recallIndex, on by default) the one place ⌘K finds other CLIs' chats; the older started-elsewhere
  // hits are only added while it is off, so this section turns it off to keep testing those.
  await host.call('settings.set', { recallIndex: false });
  await until('index ready', async () => (await host.call('search.status', {})).state === 'ready', 30000, 300);
  await host.call('outside.list', { projectId: alpha.id, refresh: true }); // the list call puts the text in the index
  const hits = await host.call('session.search', { query: 'KESTREL' });
  check('search: a word only in the Cursor chat started elsewhere is found, tagged as outside', hits.some((h) => h.outside?.cli === 'cursor' && h.outside.nativeId === IDS.cursor), hits);
  check('search: cli:grok narrows to the Grok chat', (await host.call('session.search', { query: 'OSPREY cli:grok' })).every((h) => h.outside?.cli === 'grok') && (await host.call('session.search', { query: 'KESTREL cli:grok' })).length === 0);
  const INPUT = 'input[aria-label="Search projects, chats and commands"]';
  await C.eval('window.__idxTest.actions.setPaletteOpen(true)');
  await until('palette', () => C.eval(`!!document.querySelector(${JSON.stringify(INPUT)})`), 5000);
  await C.eval(`(() => { const i = document.querySelector(${JSON.stringify(INPUT)}); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'KESTREL'); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  const prow = await until('outside palette row', () => C.eval(`(() => { const o = [...document.querySelectorAll('[role=group][aria-label=Messages] [role=option]')].find((e) => /started elsewhere/.test(e.innerText)); return o ? o.innerText.replace(/\\s+/g, ' ').trim() : null; })()`), 8000).catch(() => null);
  check('⌘K: the row says "Cursor · started elsewhere" and the chat\'s title', !!prow && /Cursor · started elsewhere/.test(prow) && /Migration order/.test(prow), prow);
  await C.shot(join(OUT, 'palette-outside-1440.png'));
  await C.eval(`[...document.querySelectorAll('[role=group][aria-label=Messages] [role=option]')].find((e) => /started elsewhere/.test(e.innerText))?.click()`);
  const focused = await until('dialog on that chat', () => C.eval(`!!document.querySelector('[role=dialog] [data-outside-chat="cursor:${IDS.cursor}"] [data-outside-preview]')`), 8000).catch(() => false);
  check('⌘K: Enter opens Started elsewhere with that chat\'s preview open', focused === true);
  await C.shot(join(OUT, 'palette-to-dialog-1440.png'));

  // ---- 5. Open in IDX (Grok) from the dialog, then Hide (Gemini) ----
  await C.eval(`[...document.querySelectorAll('[role=dialog] [data-outside-chat="grok:${IDS.grok}"] button')].find((b) => /^Open in /.test(b.getAttribute('aria-label') || ''))?.click()`);
  const adopted = await until('grok chat', async () => (await host.call('session.list', {})).find((s) => s.providerSessionId === IDS.grok), 10000).catch(() => null);
  check('Open here: an IDX Grok chat with Grok\'s own id on the Grok account', !!adopted && adopted.kind === 'grok' && adopted.profileId === 'grok', adopted);
  const msgs = adopted ? (await host.call('session.messages', { id: adopted.id, limit: 50 })).messages : [];
  check('Open here: the history came along', JSON.stringify(msgs).includes(WORDS.grok), msgs.length);
  check('Open here: the chat is open in the window', await until('chat open', () => C.eval(`document.body.innerText.includes(${JSON.stringify(WORDS.grok)})`), 8000).catch(() => false));
  const after = await host.call('outside.list', { projectId: alpha.id, refresh: true });
  check('Open here: it is no longer listed as started elsewhere', !after.chats.some((c) => c.nativeId === IDS.grok));
  await host.call('outside.hide', { projectId: alpha.id, cli: 'gemini', nativeId: IDS.gemini, hidden: true });
  const hid = await host.call('outside.list', { projectId: alpha.id });
  check('Hide: gone from the list, counted as 1 hidden', !hid.chats.some((c) => c.nativeId === IDS.gemini) && hid.hiddenCount === 1, hid.hiddenCount);
  check('Hide: its text leaves ⌘K', (await host.call('session.search', { query: 'HERON' })).filter((h) => h.outside).length === 0);

  // ---- 6. read-only ----
  const afterFiles = {};
  check('read-only: not one byte of any CLI store changed', storeHash(afterFiles) === before, [...new Set([...Object.keys(beforeFiles), ...Object.keys(afterFiles)])].filter((k) => beforeFiles[k] !== afterFiles[k]));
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

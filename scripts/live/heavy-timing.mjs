#!/usr/bin/env node
// IDX-1593: how long things take at a REAL heavy size. Not a pass/fail gate: it writes timing.json (every rep, median, worst, limit, verdict) for a person to read.
//
//   scripts/live/live-lock.sh heavytiming node --no-warnings scripts/live/heavy-timing.mjs [outDir] [--reps=7] [--quick]
//
// Hidden scratch IDX Dev (fake CLIs behind the real drivers, scratch data dir and HOME, CDP only; never the user's data or screen), 2560x1440.
// Data: scripts/live/heavy-seed.mjs (60 projects, 3,000 chats with stored messages, 750,000 ledger rows, ...). Each timing is a median of --reps (7).
// A click is judged against 300 ms, a page against 1 s, the host's event loop against 100 ms (a second socket pings `host.ping` every few ms while a
// step runs; the longest round trip is the longest pause, a stall of the host thread shows as one long round trip).
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import * as nav from './nav.mjs';
import { ROOT, hostRpc, launch, log, rendererFor, skipIntro, sleep, until, livePorts, openAllProjects } from './lib.mjs';
import { seedHeavy, HEAVY, chatIdOf } from './heavy-seed.mjs';

const args = process.argv.slice(2);
const REPS = Number(args.find((a) => a.startsWith('--reps='))?.slice(7) ?? 7);
const QUICK = args.includes('--quick');
const HOST_ONLY = args.includes('--only=host'); // the host calls only (after the starts); about 2 minutes
const OUT = args.find((a) => !a.startsWith('--')) ?? mkdtempSync(join(tmpdir(), 'idx-heavy-timing-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-heavy-scratch-')));
const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true }); mkdirSync(join(DIR, 'home'), { recursive: true });
for (const [name, src] of [['claude', 'fake-claude-perm.mjs'], ['gemini', 'fake-gemini-acp.mjs']]) {
  writeFileSync(join(BIN, name), `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live', src), 'utf8').replace(/^#!.*\n/, '')}`);
  chmodSync(join(BIN, name), 0o755);
}
writeFileSync(join(DIR, 'fake-claude.jsonl'), '');
const ENV = { IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), IDX_GEMINI_PATH: join(BIN, 'gemini'), PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin`, GEMINI_API_KEY: 'fake-key-never-sent', FAKE_CLAUDE_LOG: join(DIR, 'fake-claude.jsonl'), FAKE_CLI_MB: '20' };
const PORTS = await livePorts(['cdp', 'inspector']);
const LIMIT = { click: 300, page: 1000, host: 100 };
const WORDS = ['billing', 'auth', 'search', 'mobile', 'docs', 'infra', 'onboarding', 'payments', 'reports', 'sync', 'admin', 'api'];
const LONG = 'Averyveryverylongnamewithoutanyspacesatall'.repeat(5);
const heavyTitles = [LONG, 'محادثة طويلة جدا '.repeat(8), '日本語のとても長いチャットのタイトル'.repeat(3), '🚀🎉🔥'.repeat(20), 'Fix the flaky test in the billing worker', 'Why does the sidebar jump when a chat finishes?', 'Plan: migrate the settings store', 'x'.repeat(90)];
const titles = (i) => (i < 40 ? heavyTitles[i % heavyTitles.length] : `${WORDS[i % WORDS.length]} task ${i}: ${['fix', 'add', 'refactor', 'explain', 'review'][i % 5]} ${WORDS[(i * 7) % WORDS.length]}`);

const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null; };
const rows = []; // { id, group, kind, reps: [{ms, hostPauseMs, longTaskMs}], median, worst, limit, verdict }
const facts = {}; // anything that is not a timing (counts, archived, memory)
const writeOut = () => writeFileSync(join(OUT, 'timing.json'), JSON.stringify({ at: new Date().toISOString(), size: '2560x1440', reps: REPS, limits: LIMIT, facts, rows }, null, 1));
const addRow = (id, group, kind, reps, note) => {
  const ms = reps.map((r) => r.ms).filter((x) => x >= 0);
  const med = median(ms); const worst = ms.length ? Math.max(...ms) : null;
  const limit = LIMIT[kind] ?? null;
  const hp = Math.max(0, ...reps.map((r) => r.hostPauseMs ?? 0));
  const fails = reps.length - ms.length;
  const verdict = fails ? 'NO ANSWER' : limit !== null && med !== null && med > limit ? 'OVER' : limit !== null && worst !== null && worst > limit ? 'worst over' : 'ok';
  const loopVerdict = hp > LIMIT.host ? 'loop over' : 'ok';
  rows.push({ id, group, kind, limit, median: med, worst, hostPauseMaxMs: Math.round(hp), loopVerdict, longTaskMaxMs: Math.round(Math.max(0, ...reps.map((r) => r.longTaskMs ?? 0))), verdict, note: note ?? null, reps });
  log(`${id}: median ${med === null ? '-' : Math.round(med)} ms, worst ${worst === null ? '-' : Math.round(worst)} ms, host pause ${Math.round(hp)} ms, ${verdict}${loopVerdict === 'ok' ? '' : ' / ' + loopVerdict}`);
  writeOut();
};

let run; let host; let probe; let M; let first;
const probeState = { on: false, max: 0, n: 0 };
async function startProbe() {
  probe = await hostRpc(DIR); probeState.on = true;
  void (async () => { while (probeState.on) { const t = performance.now(); try { await probe.call('host.ping'); } catch { break; } const d = performance.now() - t; probeState.n++; if (d > probeState.max) probeState.max = d; await sleep(4); } })();
}
const stopProbe = () => { probeState.on = false; try { probe?.close(); } catch { /* gone */ } };
/** Waits until the host answers pings quickly twice in a row (its start-up work has settled), at most 20 s. */
const quiet = async () => { let calm = 0; for (let i = 0; i < 40 && calm < 2; i++) { takePause(); await sleep(500); calm = takePause() < 30 ? calm + 1 : 0; } };
const takePause = () => { const m = probeState.max; probeState.max = 0; return m; };

const PAGE_LIB = `(() => {
  if (window.__ht) return true;
  const lt = []; try { new PerformanceObserver((l) => { for (const e of l.getEntries()) lt.push(e.duration); }).observe({ type: 'longtask', buffered: false }); } catch {}
  const raf2 = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  window.__ht = {
    lt, raf2,
    /** act, then wait until ready() is true (polled every frame), then two frames: ms from the act. */
    async timed(act, ready, cap) {
      lt.length = 0; const t0 = performance.now();
      try { await act(); } catch (e) { return { ms: -1, err: String(e && e.message || e) }; }
      for (;;) {
        let ok = false; try { ok = !!ready(); } catch {}
        if (ok) break;
        if (performance.now() - t0 > cap) return { ms: -1, err: 'not ready in ' + cap + ' ms', lt: Math.max(0, ...lt) };
        await new Promise((r) => requestAnimationFrame(r));
      }
      await raf2();
      return { ms: performance.now() - t0, lt: Math.max(0, ...lt) };
    },
    nodes: () => document.querySelectorAll('*').length,
    heap: () => (performance.memory ? performance.memory.usedJSHeapSize : null),
  };
  return true;
})()`;
const T = (act, ready, cap = 20000) => M.eval(`(async () => { ${PAGE_LIB}; return await window.__ht.timed(async () => { ${act} }, () => { ${ready} }, ${cap}); })()`);

async function step(id, group, kind, { reset, act, ready, cap, note }) {
  const reps = [];
  const n = REPS;
  for (let i = 0; i < n; i++) {
    if (reset) { try { await reset(i); } catch (e) { log(`${id}: reset failed`, String(e.message).slice(0, 120)); } await sleep(350); }
    takePause();
    let r;
    try { r = await T(typeof act === 'function' ? act(i) : act, typeof ready === 'function' ? ready(i) : ready, cap); } catch (e) { r = { ms: -1, err: String(e.message).slice(0, 160) }; }
    await sleep(150);
    reps.push({ ms: r.ms, longTaskMs: r.lt ?? 0, hostPauseMs: takePause(), ...(r.err ? { err: r.err } : {}) });
  }
  addRow(id, group, kind, reps, note);
  return reps;
}
async function hostStep(id, group, fn, { kind = 'page', note } = {}) {
  const reps = [];
  for (let i = 0; i < REPS; i++) {
    takePause();
    const t = performance.now(); let err;
    try { await fn(i); } catch (e) { err = String(e.message).slice(0, 160); }
    reps.push({ ms: err ? -1 : performance.now() - t, hostPauseMs: takePause(), ...(err ? { err } : {}) });
    await sleep(120);
  }
  addRow(id, group, kind, reps, note);
}
const memory = async (label) => {
  const m = await run.main.eval(`(() => { const { app } = process.mainModule.require('electron'); return app.getAppMetrics().map((p) => ({ type: p.type, kb: p.memory.workingSetSize })); })()`).catch(() => []);
  const heap = await M.eval('window.__ht ? window.__ht.heap() : null').catch(() => null);
  const nodes = await M.eval('window.__ht ? window.__ht.nodes() : null').catch(() => null);
  let hostKb = null;
  try { const l = JSON.parse(readFileSync(join(DIR, 'data', 'host.json'), 'utf8')); hostKb = Number(execFileSync('ps', ['-o', 'rss=', '-p', String(l.pid)], { encoding: 'utf8' }).trim()); } catch { /* gone */ }
  const rend = m.filter((p) => p.type === 'Tab' || p.type === 'Renderer').reduce((s, p) => s + p.kb, 0);
  (facts.memory ??= []).push({ at: label, rendererMB: Math.round(rend / 1024), jsHeapMB: heap === null ? null : Math.round(heap / 1048576), hostMB: hostKb === null ? null : Math.round(hostKb / 1024), domNodes: nodes });
  writeOut();
};

try {
  // 1. first start: the projects, through the host so every row is the real shape
  const t0seed = Date.now();
  const tb = performance.now();
  run = await launch(DIR, PORTS, ENV);
  { first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0], 60000); const Mb = await rendererFor(PORTS, first.id); await until('home painted', () => Mb.eval(`!!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page]')`), 60000, 50).catch(() => undefined); facts.baselineStartMs_60projects_noChats = Math.round(performance.now() - tb); try { Mb.close(); } catch { /* ok */ } }
  host = await hostRpc(DIR);
  const projects = [];
  for (let i = 0; i < 60; i++) {
    const path = join(DIR, 'projects', `${WORDS[i % WORDS.length]}-${i}`); mkdirSync(path, { recursive: true }); writeFileSync(join(path, 'README.md'), `# ${i}\n`);
    const p = await host.call('project.create', { path }); projects.push({ id: p.id, path, name: `${WORDS[i % WORDS.length]}-${i}` });
  }
  host.close(); host = undefined; await run.close(); run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);
  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const now = Date.now();
  const seeded = seedHeavy(db, { projects, dir: DIR, now, titles });
  const sizes = { dbBytes: null };
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); db.close();
  try { sizes.dbBytes = Number(execFileSync('stat', ['-f', '%z', join(DIR, 'data', 'idx.db')], { encoding: 'utf8' }).trim()); } catch { /* ok */ }
  facts.seed = { ...seeded.counts, msgCount: undefined, dbMB: sizes.dbBytes ? Math.round(sizes.dbBytes / 1048576) : null, seedSeconds: Math.round((Date.now() - t0seed) / 1000), bigChatMessages: seeded.msgCount.get(seeded.bigId), hugeChatMessages: seeded.msgCount.get(seeded.hugeId) };
  log('seeded', JSON.stringify(facts.seed)); writeOut();

  // 2. app start: N cold starts, each to the first paint of Home (a launch resolves when the window hook is up; the paint marker follows)
  const starts = [];
  const startReps = QUICK ? 2 : REPS;
  for (let i = 0; i < startReps; i++) {
    const t = performance.now();
    run = await launch(DIR, PORTS, ENV);
    const tHook = performance.now() - t;
    first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0], 60000);
    M = await rendererFor(PORTS, first.id);
    await until('home painted', () => M.eval(`!!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page]') && !document.querySelector('[aria-busy=true]')`), 90000, 50).catch(() => undefined);
    const tHome = performance.now() - t;
    starts.push({ ms: tHome, hookMs: tHook });
    if (i === 0) {
      host = await hostRpc(DIR);
      const all = await host.call('session.list', { includeArchived: true });
      const live = await host.call('session.list', {});
      const by = (k) => all.reduce((o, s) => { o[s[k]] = (o[s[k]] ?? 0) + 1; return o; }, {});
      facts.afterFirstStart = { seededChats: HEAVY.chats, listedWithArchived: all.length, notArchived: live.length, archived: all.filter((s) => s.archived).length, archivedByReason: all.filter((s) => s.archived).reduce((o, s) => { o[s.archivedReason ?? 'none'] = (o[s.archivedReason ?? 'none'] ?? 0) + 1; return o; }, {}), statuses: by('status') };
      host.close(); host = undefined;
      log('after first start', JSON.stringify(facts.afterFirstStart)); writeOut();
    }
    if (i < startReps - 1) { await run.close(); run = undefined; await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000); await sleep(900); }
  }
  addRow('App start to first paint of Home', 'start', 'page', starts.map((s) => ({ ms: s.ms, hostPauseMs: 0 })), `window hook up at median ${Math.round(median(starts.map((s) => s.hookMs)))} ms`);

  // 3. the same instance for everything else
  await skipIntro(M).catch(() => undefined);
  await M.eval(`document.documentElement.dataset.theme = 'dark'`);
  await until('ready', () => M.eval(`!!window.__idxTest`), 30000);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:2560,height:1440})`); await sleep(900);
  await M.eval(PAGE_LIB);
  await openAllProjects(M).catch(() => undefined);
  host = await hostRpc(DIR);
  await startProbe();
  // let the background index and first passes settle, and say what they were (a step measured while the host is still busy is not a step)
  for (let i = 0; i < 40; i++) { const s = await host.call('search.status', {}).catch(() => null); if (!s || s.state !== 'building') { facts.searchIndex = s; break; } await sleep(900); }
  await quiet(); takePause(); await memory('after start');
  const bigId = seeded.bigId; const hugeId = seeded.hugeId; const bigProject = (await host.call('session.list', {})).find((s) => s.id === bigId)?.projectId; const hugeProject = (await host.call('session.list', {})).find((s) => s.id === hugeId)?.projectId;
  const sid = (i) => chatIdOf(i);

  // --- host calls the pages use
  const endOfToday = (() => { const d = new Date(); d.setHours(24, 0, 0, 0); return d.getTime(); })();
  const lifeFrom = Date.now() - 366 * 86_400_000;
  await hostStep('host work.countsByProject', 'host', () => host.call('work.countsByProject', {}));
  await hostStep('host work.counts (withChats, what the Work tab asks)', 'host', () => host.call('work.counts', { withChats: true }));
  await hostStep('host work.list (all, includeDone, withChats, what the Work tab asks)', 'host', () => host.call('work.list', { all: true, includeDone: true, withChats: true }));
  await hostStep('host work.updates', 'host', () => host.call('work.updates', { since: Date.now() - 86_400_000 }));
  await hostStep('host running.list', 'host', () => host.call('running.list', {}));
  await hostStep('host asks.list (one chat)', 'host', () => host.call('asks.list', { sessionId: seeded.leadId }));
  await hostStep('host usage.messages.activity Lifetime (cold: a new end each time)', 'host', (i) => host.call('usage.messages.activity', { from: lifeFrom, to: endOfToday + i, groupBy: 'cli', scope: 'app', limit: 1000 }));
  await hostStep('host usage.messages.activity Lifetime by chat (cold)', 'host', (i) => host.call('usage.messages.activity', { from: lifeFrom, to: endOfToday + i, groupBy: 'chat', scope: 'app', limit: 1000 }));
  await hostStep('host usage.messages.activity 7 days (cold)', 'host', (i) => host.call('usage.messages.activity', { from: Date.now() - 7 * 86_400_000, to: endOfToday + i, groupBy: 'cli', scope: 'app', limit: 1000 }));
  await hostStep('host usage.ledgerHealth', 'host', () => host.call('usage.ledgerHealth', {}));
  await hostStep('host session.list (all chats)', 'host', () => host.call('session.list', {}));
  await hostStep('host session.list (one project)', 'host', () => host.call('session.list', { projectId: projects[0].id }));
  await hostStep('host session.list (with archived)', 'host', () => host.call('session.list', { includeArchived: true }));
  await hostStep('host session.messages 500-message chat (newest page)', 'host', () => host.call('session.messages', { id: bigId, limit: 100 }));
  await hostStep('host session.messages 5,000-message chat (newest page)', 'host', () => host.call('session.messages', { id: hugeId, limit: 100 }));
  await hostStep('host session.search "billing task"', 'host', (i) => host.call('session.search', { query: i % 2 ? 'billing task' : 'task billing' }));
  await hostStep('host work.list', 'host', () => host.call('work.list', {}));
  await hostStep('host project.list', 'host', () => host.call('project.list', {}));

  if (HOST_ONLY) throw Object.assign(new Error('host-only run done'), { hostOnly: true });
  // --- screens (a reset goes somewhere else first so each rep is a real navigation)
  const away = () => M.eval(`window.__idxTest.actions.openMemory()`);
  const homeUp = `const s = window.__idxTest.getState(); return s.view === 'home' && !!document.querySelector('[data-home-page]') && !document.querySelector('[data-home-page] [aria-busy=true]');`;
  await step('Home', 'page', 'page', { reset: away, act: `window.__idxTest.actions.openHome()`, ready: homeUp });
  await step('Projects page', 'page', 'page', { reset: away, act: `window.__idxTest.actions.openProjects()`, ready: `return window.__idxTest.getState().view === 'projects' && !!document.querySelector('[data-projects-page]');` });
  await step('All chats page', 'page', 'page', { reset: away, act: `window.__idxTest.actions.openAllChats()`, ready: `return window.__idxTest.getState().view === 'chats' && !!document.querySelector('[data-all-chats-agent]');` });
  // all chats: scrolling (longest gap between frames over 90 frames) and how much it keeps in the page
  {
    await M.eval(`window.__idxTest.actions.openAllChats()`); await until('all chats rows', () => M.eval(`!!document.querySelector('[data-all-chats-agent]')`), 15000); await sleep(400);
    const reps = [];
    for (let i = 0; i < REPS; i++) {
      takePause();
      const r = await M.eval(`(async () => { const el = (() => { const all = [...document.querySelectorAll('*')].filter((e) => e.scrollHeight > e.clientHeight + 200 && /(auto|scroll)/.test(getComputedStyle(e).overflowY) && e.clientHeight > 300); return all.sort((a, b) => b.scrollHeight - a.scrollHeight)[0]; })(); if (!el) return { ms: -1, err: 'no scroller' }; el.scrollTop = 0; await new Promise((r) => requestAnimationFrame(r)); window.__ht.lt.length = 0; let last = performance.now(); let worst = 0; for (let f = 0; f < 90; f++) { el.scrollTop += 900; await new Promise((r) => requestAnimationFrame(r)); const n = performance.now(); worst = Math.max(worst, n - last); last = n; } return { ms: worst, lt: Math.max(0, ...window.__ht.lt), nodes: document.querySelectorAll('*').length, rows: document.querySelectorAll('[data-all-chats-agent]').length, scrollH: el.scrollHeight }; })()`);
      reps.push({ ms: r.ms, longTaskMs: r.lt ?? 0, hostPauseMs: takePause(), ...(r.err ? { err: r.err } : {}) });
      if (i === 0) facts.allChatsScroll = { domNodes: r.nodes, rowsInDom: r.rows, scrollHeight: r.scrollH };
    }
    addRow('All chats page: longest frame gap while scrolling', 'page', 'click', reps, `rows in the page: ${facts.allChatsScroll?.rowsInDom}, DOM nodes ${facts.allChatsScroll?.domNodes} (the list holds ${HEAVY.chats} chats)`);
    await memory('all chats page');
  }
  // sidebar with every section open
  await M.eval(`window.__idxTest.actions.openHome()`); await sleep(800);
  const projIds = `Object.keys(window.__idxTest.getState().projects ?? {})`;
  await step('Sidebar: open every project (60) and section', 'click', 'click', {
    reset: async () => { await M.eval(`window.__idxTest.actions.setNav({ expanded: [] })`); await sleep(700); await M.eval(`window.__navBase = document.querySelectorAll('*').length`); },
    act: `window.__idxTest.actions.setNav({ expanded: ${projIds} })`,
    ready: `return window.__idxTest.getState().nav.expanded.length >= 20 && document.querySelectorAll('*').length > (window.__navBase ?? 0) + 1500;`,
    note: 'every project in the window folded open; each lists at most the per-project cap of chats',
  });
  facts.sidebar = await M.eval(`({ domNodes: document.querySelectorAll('*').length, openFolds: document.querySelectorAll('[data-fold][data-open]').length, folds: document.querySelectorAll('[data-fold]').length, projectsInWindow: ${projIds}.length })`).catch(() => null);
  await memory('sidebar open');
  // ⌘K
  const palOpen = `document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }))`;
  await step('⌘K opens', 'click', 'click', { reset: () => M.eval(`document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`), act: palOpen, ready: `return window.__idxTest.getState().paletteOpen === true && document.activeElement && document.activeElement.tagName === 'INPUT';` });
  await step('⌘K text search ("billing task")', 'page', 'page', {
    reset: async () => { await M.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`); await sleep(400); await M.eval(palOpen); await sleep(500); },
    act: `document.execCommand('insertText', false, 'billing task')`, ready: `return [...document.querySelectorAll('[role=option]')].some((o) => /billing task/i.test(o.innerText));`, cap: 20000,
  });
  await M.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`); await sleep(500);

  // chats
  const openChat = (pid, id) => `window.__idxTest.actions.openChat(${JSON.stringify(pid)}, ${JSON.stringify(id)})`;
  const chatUp = (id) => `const s = window.__idxTest.getState(); return s.view === 'chat' && (s.activeSessionByProject?.[s.activeProjectId ?? ''] ?? null) === ${JSON.stringify(id)} && !!document.querySelector('form[aria-label=Composer]') && !!document.querySelector('[role=log] *');`;
  const typing = async (id, label) => {
    const reps = [];
    await M.eval(`document.querySelector('form[aria-label=Composer] textarea, [data-composer] textarea')?.focus()`);
    for (let i = 0; i < REPS; i++) {
      takePause();
      const r = await M.eval(`(async () => { const t = document.querySelector('form[aria-label=Composer] textarea, [data-composer] textarea'); if (!t) return { ms: -1, err: 'no composer' }; t.focus(); const lat = []; window.__ht.lt.length = 0; for (let k = 0; k < 24; k++) { const a = performance.now(); document.execCommand('insertText', false, 'ab'[k % 2]); await window.__ht.raf2(); lat.push(performance.now() - a); } lat.sort((x, y) => x - y); document.execCommand('selectAll'); document.execCommand('delete'); return { ms: lat[Math.floor(lat.length / 2)], worst: lat[lat.length - 1], lt: Math.max(0, ...window.__ht.lt) }; })()`);
      reps.push({ ms: r.ms, longTaskMs: r.lt ?? 0, hostPauseMs: takePause(), ...(r.err ? { err: r.err } : {}), worstKey: r.worst });
    }
    const w = Math.max(0, ...reps.map((x) => x.worstKey ?? 0));
    addRow(`Typing in the ${label} chat (median key to paint, two frames)`, 'chat', 'click', reps, `slowest single key ${Math.round(w)} ms; two frames are about 33 ms of the figure`);
  };
  await step('Open the 500-message chat', 'chat', 'page', { reset: () => M.eval(`window.__idxTest.actions.openHome()`), act: openChat(bigProject, bigId), ready: chatUp(bigId) });
  facts.bigChatDom = await M.eval(`document.querySelectorAll('*').length`); await memory('500-message chat');
  await typing(bigId, '500-message');
  await step('Chat menu opens (500-message chat)', 'click', 'click', { reset: () => M.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`), act: `document.querySelector('button[aria-label="More chat actions"]')?.click()`, ready: `return !!document.querySelector('[role=menu]');` });
  await M.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`); await sleep(400);
  await step('Open the 5,000-message chat', 'chat', 'page', { reset: () => M.eval(`window.__idxTest.actions.openHome()`), act: openChat(hugeProject, hugeId), ready: chatUp(hugeId), cap: 40000 });
  facts.hugeChatDom = await M.eval(`document.querySelectorAll('*').length`); await memory('5,000-message chat');
  await typing(hugeId, '5,000-message');
  await step('Chat menu opens (5,000-message chat)', 'click', 'click', { reset: () => M.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`), act: `document.querySelector('button[aria-label="More chat actions"]')?.click()`, ready: `return !!document.querySelector('[role=menu]');` });
  await M.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`); await sleep(400);
  // Details > Work (500-message chat has work items linked? the owner chats of the first items do; open one)
  await M.eval(openChat(bigProject, bigId)); await until('chat shown', () => M.eval(`!!document.querySelector('form[aria-label=Composer]')`), 15000);
  await nav.pane(M, 'info').catch(() => undefined);
  await step('Details > Work tab', 'click', 'click', {
    reset: () => M.eval(`[...document.querySelectorAll('[role=tab]')].find((b) => /^Outputs/i.test((b.innerText || b.getAttribute('aria-label') || '').trim()))?.click()`),
    act: `[...document.querySelectorAll('[role=tab]')].find((b) => /^Work/i.test((b.innerText || b.getAttribute('aria-label') || '').trim()))?.click()`,
    ready: `const t = [...document.querySelectorAll('[role=tab]')].find((b) => /^Work/i.test((b.innerText || b.getAttribute('aria-label') || '').trim())); return !!t && t.getAttribute('aria-selected') === 'true';`,
  });
  await nav.closePanes(M).catch(() => undefined);

  // Activity
  const actUp = `return window.__idxTest.getState().view === 'activity' && !!document.querySelector('[data-testid=activity-column]') && document.querySelector('[data-testid=activity-usage-status]')?.getAttribute('data-state') === 'ready' && !!(document.querySelector('[data-testid=activity-total-turns]') || document.querySelector('[data-testid=activity-none]'));`;
  await step('Activity opens (Usage tab, default range)', 'page', 'page', { reset: away, act: `window.__idxTest.actions.openActivity()`, ready: actUp, cap: 40000 });
  const tab = (id) => `document.querySelector('[data-testid=activity-tab-${id}]')?.click()`;
  await step('Activity tab: Limits', 'click', 'click', { reset: () => M.eval(tab('usage')), act: tab('limits'), ready: `return !!document.querySelector('[data-testid=activity-panel-limits]');`, cap: 30000 });
  await step('Activity tab: Time', 'click', 'click', { reset: () => M.eval(tab('usage')), act: tab('time'), ready: `return !!document.querySelector('[data-testid=activity-panel-time]') && !document.querySelector('[data-testid=activity-panel-time] [aria-busy=true]');`, cap: 30000 });
  await step('Activity tab: Usage', 'click', 'click', { reset: () => M.eval(tab('limits')), act: tab('usage'), ready: `return !!document.querySelector('[data-testid=activity-panel-usage]') && document.querySelector('[data-testid=activity-usage-status]')?.getAttribute('data-state') === 'ready';`, cap: 30000 });
  const range = (label) => `[...document.querySelectorAll('[data-testid=activity-range] [role=radio], [data-testid=activity-range] button')].find((b) => (b.innerText || '').trim() === ${JSON.stringify(label)})?.click()`;
  await step('Activity range: Lifetime (750,000 replies)', 'page', 'page', { reset: () => M.eval(range('Today')), act: range('Lifetime'), ready: `return document.querySelector('[data-testid=activity-usage-status]')?.getAttribute('data-state') === 'ready' && /^(7[0-9]{2}|[1-9])[0-9,]*$/.test((document.querySelector('[data-testid=activity-total-turns]')?.innerText || '').trim()) && Number((document.querySelector('[data-testid=activity-total-turns]')?.innerText || '0').replace(/,/g, '')) > 100000;`, cap: 60000 });
  await memory('activity lifetime');
  // Settings > Diagnostics > Running now
  await step('Settings > Diagnostics > Running now', 'page', 'page', { reset: away, act: `window.__idxTest.actions.openSettings('diagnostics')`, ready: `return window.__idxTest.getState().view === 'settings' && !!document.querySelector('[data-testid=running-now]');`, cap: 30000 });
  await memory('end');
  // the host's own log: any stall the watcher named, and every "slow" line
  try {
    const log = readFileSync(join(DIR, 'data', 'logs', 'host.jsonl'), 'utf8').split('\n').filter((l) => /blocked|slow|stall/i.test(l)).slice(-40);
    facts.hostLogLines = log.map((l) => { try { const j = JSON.parse(l); return `${j.ts} ${j.level} ${j.msg}`; } catch { return l.slice(0, 200); } });
  } catch { facts.hostLogLines = ['host log not found at data/logs/host.jsonl']; }
  facts.probePings = probeState.n;
} catch (err) {
  if (!err?.hostOnly) console.error('heavy timing ended early:', String(err?.stack ?? err).slice(0, 900));
  if (!err?.hostOnly) facts.endedEarly = String(err?.message ?? err).slice(0, 400);
  if (run) log('app output tail:', run.output().slice(-1000));
} finally {
  stopProbe();
  writeOut();
  try { host?.close(); } catch { /* gone */ }
  if (run) await run.close();
}
log(`heavy timing: ${rows.length} rows, written to ${join(OUT, 'timing.json')}`);
process.exit(0);

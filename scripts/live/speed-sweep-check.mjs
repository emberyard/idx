#!/usr/bin/env node
// IDX-1349: the speed sweep. How fast the desktop app answers a person directing many agents, measured on a heavy profile, with budgets.
//   pnpm live:speed [outDir] [--measure] [--runs=5] [--renders] [--only=<id,id>]     (after `pnpm build`)
//
// Hidden scratch IDX Dev at 2560x1440 (the dev-flavor app, scratch data dir and HOME, never the installed apps), seeded with invented
// data (speed-sweep-seed.mjs): 30 projects, 300 chats, five 400-turn chats with long code blocks and tables, a git project with changes.
// The REAL Claude driver runs on a fake `claude` that streams markdown, so 8 chats stream at once for the whole sweep, with the side
// panel open on Browser, Changes and Files. Real input (CDP mouse and key events); times are taken in the page (speed-sweep-page.mjs):
//   cold start (spawn -> usable window, -> first chat list), click to first correct paint for every interaction below, key press to
//   paint in the message box (idle and while 8 chats stream), frame gaps while a reply streams into the long chat and while it scrolls,
//   and renderer memory after opening 50 chats in a row. Every timing is taken RUNS times (default 5): median and spread.
// --renders: a second pass with a React commit census (a devtools hook installed before React): commits and the components that
//   rendered per interaction, and the ones whose props did not change. Readable names need IDX_LIVE_RENDERER_DIST=<unminified build>.
// --measure prints the table and exits 0. Without it every median must be within BUDGET (below), else exit 1.
// Results: <outDir>/speed.json and <outDir>/speed.md.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { morePaneJs, Cdp, ROOT, hostRpc, killLeftovers, launch, listLeftovers, livePorts, log, quiet, dirStamp, setLiveHeadScript, sleep, stallWatch, step, until } from './lib.mjs';
import { PROBES, REACT_HOOK, frameStat, stat } from './speed-sweep-page.mjs';
import { LONG_IDS, PROJECTS, SHORT_IDS, STREAM_IDS, marker, seedGitChanges, seedSpeedData } from './speed-sweep-seed.mjs';

const args = process.argv.slice(2);
const flag = (n) => args.find((a) => a.startsWith(`--${n}=`))?.split('=').slice(1).join('=');
const OUT = args[0] && !args[0].startsWith('--') ? args[0] : mkdtempSync(join(tmpdir(), 'idx-speed-'));
mkdirSync(OUT, { recursive: true });
const MEASURE = args.includes('--measure');
const RENDERS = args.includes('--renders');
const RUNS = Number(flag('runs') ?? 5);
const ONLY = flag('only')?.split(',') ?? null;
const want = (id) => !ONLY || ONLY.some((o) => id.startsWith(o));
const DIR = mkdtempSync(join(tmpdir(), 'idx-speed-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);

/**
 * Budgets (median ms; frames: ms per frame at the 95th percentile). Set from the IDX-1349 numbers on the shared 24-core gate Mac with
 * other workers running, with headroom for that load: a budget catches a regression of the kind fixed there, not a noisy minute.
 */
export const BUDGET = {
  'cold.usable': 3500, 'cold.chatList': 3500,
  // IDX-1352: kept markdown, strip room from the observer: a 400-turn chat switch 196 -> ~145 ms (median); a return to the old cost fails.
  'switch.short': 160, 'switch.longFirst': 200, 'switch.long': 185,
  'settings.open': 120, 'settings.close': 120, 'menu.model': 120, 'search.open': 120, 'search.type': 150,
  'allchats.open': 150, 'panel.close': 150, 'panel.open': 200, 'panel.changes': 220, 'panel.terminal': 200, 'project.switch': 150,
  // Typing and frames: IDX-1349 measured 34 ms a key and 34-50 ms frames (p95) before the :has() fix, 3-18 ms after.
  'type.long': 28, 'type.streaming': 28, 'frames.streamLong.p95': 28, 'frames.scrollLong.p95': 28,
};
/** The slowest single sample must stay under these too: a first open that suspends (React's 300 ms reveal throttle) shows only in the max. */
export const BUDGET_MAX = { 'settings.open': 200, 'allchats.open': 200 };

const TABLE = [];
const RESULTS = { at: new Date().toISOString(), runs: RUNS, timings: {}, frames: {}, typing: {}, memory: null, renders: {}, notes: [] };
const record = (id, label, xs) => { const s = stat(xs); RESULTS.timings[id] = { label, ...s, samples: xs }; TABLE.push({ id, label, ...s }); log(id, JSON.stringify(s)); };

const BIN = join(DIR, 'bin'); mkdirSync(BIN, { recursive: true });
writeFileSync(join(BIN, 'claude'), `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live/fake-claude-md-stream.mjs'), 'utf8').replace(/^#!.*\n/, '')}`);
chmodSync(join(BIN, 'claude'), 0o755);
// 40000 deltas of 6 characters every 16 ms (about 90 tokens a second): one turn lasts about 11 minutes, the whole sweep. The fake keeps no
// transcript, so a chat it answered cannot be resumed: each stream is started once, never stopped and restarted.
const ENV = { IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin`, FAKE_DELTAS: '40000', FAKE_DELTA_EVERY_MS: '16', FAKE_CHUNK: '6', FAKE_FIRST_MS: '300' };

/** The boot clock: page times of the first usable frame and the first chat list. */
const BOOT = String.raw`(() => { const B = window.__boot = {}; const after = (k) => requestAnimationFrame(() => { const ch = new MessageChannel(); ch.port1.onmessage = () => { B[k] = B[k] ?? performance.now(); }; ch.port2.postMessage(0); });
  const look = () => { if (!B.u && document.querySelector('[data-testid=sidebar-new-chat]') && (document.querySelector('[data-testid=shell-column]')?.textContent.length ?? 0) > 40) { B.u = 1; after('usable'); }
    if (!B.c && document.querySelector('[data-chat-row]')) { B.c = 1; after('chatList'); } if (B.u && B.c) mo.disconnect(); };
  const mo = new MutationObserver(look); mo.observe(document, { subtree: true, childList: true }); })()`;

let run; let M; let host;
const stopWatch = stallWatch(240000, async () => { try { run?.app.kill('SIGKILL'); } catch { /* gone */ } });
const portFree = () => until('port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 20000);

async function attach() {
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0], 60000);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:2560,height:1440})`);
  M = await until('renderer', async () => {
    const targets = (await (await fetch(`http://127.0.0.1:${PORTS.cdp}/json/list`)).json()).filter((t) => t.type === 'page' && !t.url.startsWith('devtools'));
    for (const t of targets) { const c = await Cdp.open(t.webSocketDebuggerUrl); if ((await c.eval('window.idx?.windowId ?? null').catch(() => null)) === first.id) return c; c.close(); }
    return null;
  }, 60000, 50);
  await until('store', () => M.eval('!!window.__idxTest && Object.keys(window.__idxTest.getState().projects).length > 0'), 60000, 50);
  return first;
}

/* ---------- input ---------- */
const ev = (src) => M.eval(src);
const center = async (sel, i = 0) => {
  const r = await ev(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(sel)})].filter((x) => x.getClientRects().length)[${i}]; if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
  if (!r) throw new Error(`not on screen: ${sel}`);
  return r;
};
const click = async (sel, i = 0) => {
  const { x, y } = await center(sel, i);
  await M.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await M.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
  await M.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
};
// ticket 1757: the All chats page is the first entry of the Chats header's menu (the old All button is gone).
const allChats = async () => { await click('[data-testid=chats-head-menu]'); await sleep(150); await click('[role=menuitem]'); };
const VK = { Escape: 27, Enter: 13, Backspace: 8 };
const key = async (k, { meta = false, text } = {}) => {
  const vk = VK[k] ?? (k.length === 1 ? k.toUpperCase().charCodeAt(0) : 0);
  const code = k.length === 1 ? (/[a-z]/i.test(k) ? `Key${k.toUpperCase()}` : /\d/.test(k) ? `Digit${k}` : k === ' ' ? 'Space' : '') : k;
  await M.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers: meta ? 4 : 0 });
  if (text !== undefined && !meta) await M.send('Input.dispatchKeyEvent', { type: 'char', key: k, text, unmodifiedText: text });
  await M.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers: meta ? 4 : 0 });
};

/** One timed interaction: `cond` is a page expression that is true once the result is correctly on screen. */
async function timed(cond, act, capMs = 8000) {
  await ev(PROBES);
  await ev(`__ss.arm(() => (${cond}), ${capMs})`);
  await act();
  return ev('__ss.wait()');
}

/* ---------- page facts ---------- */
const st = (expr) => ev(`(() => { const s = window.__idxTest.getState(); return ${expr}; })()`);
const logHas = (text) => `(document.querySelector('[role=log]')?.textContent ?? '').includes(${JSON.stringify(text)})`;
const projectOf = (id) => st(`s.sessions[${JSON.stringify(id)}]?.projectId`);
const openChat = async (id) => { const p = await until(`chat ${id} listed`, () => projectOf(id), 30000, 50); /* the chat list can land after the projects */ await ev(`window.__idxTest.actions.openChat(${JSON.stringify(p)}, ${JSON.stringify(id)})`); await until(`chat ${id}`, () => ev(logHas(marker(id))), 30000, 50); await sleep(300); };
const shown = (sel) => `[...document.querySelectorAll(${JSON.stringify(sel)})].some((e) => e.getClientRects().length > 0)`;
const panesOpen = `(${shown('[data-testid=browser-view]')} && ${shown('[data-pane=diff]')} && ${shown('[data-panel-toggle=files][aria-pressed=true]')})`;
const ensurePanel = async () => {
  for (const t of ['browser', 'diff', 'files']) {
    if (t === 'diff') { await ev(morePaneJs('Changes', true)); await sleep(400); continue; } // IDX-1570: Changes is a row of More
    if (!(await ev(`document.querySelector('[data-panel-toggle=${t}]')?.getAttribute('aria-pressed') === 'true'`))) { await click(`[data-panel-toggle=${t}]`); await sleep(400); }
  }
};
const streaming = () => st(`${JSON.stringify(STREAM_IDS)}.filter((id) => s.sessions[id]?.status === 'working').length`);
const started = new Set();
async function ensureStreams() {
  const live = await streaming();
  if (live >= STREAM_IDS.length) return live;
  const idle = await st(`${JSON.stringify(STREAM_IDS)}.filter((id) => s.sessions[id]?.status !== 'working')`);
  for (const id of idle) if (!started.has(id) && started.add(id)) await host.call('session.send', { id, input: { text: `keep streaming (${Date.now()})`, attachments: [] } }).catch((e) => log('send failed', id, String(e).slice(0, 120)));
  return until('8 streams', async () => ((await streaming()) >= STREAM_IDS.length ? STREAM_IDS.length : null), 30000, 200).catch(() => streaming());
}

/* ---------- the interactions ---------- */
async function interactions() {
  const N = RUNS;
  if (want('switch.short')) {
    await openChat(SHORT_IDS[0]);
    const xs = [];
    for (let i = 1; i <= N; i++) { const id = SHORT_IDS[i % SHORT_IDS.length]; xs.push(await timed(logHas(marker(id)), () => click(`[data-chat-row="${id}"] button`))); await sleep(400); }
    record('switch.short', 'Switch chat (short)', xs);
  }
  if (want('switch.long')) {
    const first = []; const warm = [];
    for (let i = 0; i < Math.min(N, LONG_IDS.length); i++) {
      await openChat(SHORT_IDS[0]);
      const id = LONG_IDS[i];
      first.push(await timed(logHas(marker(id)), () => click(`[data-chat-row="${id}"] button`), 20000)); await sleep(500);
    }
    record('switch.longFirst', 'Switch to a 400-turn chat (first open)', first);
    for (let i = 0; i < N; i++) {
      await openChat(SHORT_IDS[0]);
      warm.push(await timed(logHas(marker(LONG_IDS[0])), () => click(`[data-chat-row="${LONG_IDS[0]}"] button`), 20000)); await sleep(500);
    }
    record('switch.long', 'Switch to a 400-turn chat (opened before)', warm);
  }
  await openChat(SHORT_IDS[0]);
  if (want('settings')) {
    const o = []; const c = [];
    for (let i = 0; i < N; i++) {
      o.push(await timed(shown('[data-testid=settings-nav]'), () => click('[data-testid=settings-button]'))); await sleep(400);
      c.push(await timed(`!document.querySelector('[data-testid=settings-nav]') && ${logHas(marker(SHORT_IDS[0]))}`, () => click('[data-testid=settings-back]'))); await sleep(400);
    }
    record('settings.open', 'Open Settings', o); record('settings.close', 'Close Settings', c);
  }
  if (want('menu')) {
    const xs = [];
    for (let i = 0; i < N; i++) { xs.push(await timed(`[...document.querySelectorAll('[role=listbox] [role=option]')].some((e) => e.getClientRects().length)`, () => click('[data-picker=model]'))); await sleep(300); await key('Escape'); await sleep(400); }
    record('menu.model', 'Open account and model menu', xs);
  }
  if (want('search')) {
    const o = []; const t = [];
    const input = 'input[placeholder^="Search projects"]';
    for (let i = 0; i < N; i++) {
      o.push(await timed(`document.activeElement?.matches(${JSON.stringify(input)})`, () => click('[data-testid=nav-search]'))); await sleep(300);
      await M.send('Input.insertText', { text: 'demo project ' }); await sleep(500);
      // IDX-1538: the palette caps each kind and ends it with a "Show N more" row; that row names no project, every other row must match.
      const opts = `[...document.querySelector(${JSON.stringify(input)}).closest('[role=dialog]').querySelectorAll('[role=option]')]`;
      t.push(await timed(`(() => { const o = ${opts}; return o.length > 0 && o.every((e) => /^Show \\d+ more/.test(e.textContent) || e.textContent.includes('demo project 2')); })()`, () => key('2', { text: '2' }))); await sleep(300);
      await key('Escape'); await sleep(400);
    }
    record('search.open', 'Open Search', o); record('search.type', 'Search: key to filtered results', t);
  }
  if (want('allchats')) {
    const xs = [];
    for (let i = 0; i < N; i++) { xs.push(await timed(`document.querySelectorAll('[data-testid=all-chats-page] [data-all-chat]').length >= 10`, () => allChats())); await sleep(400); await openChat(SHORT_IDS[0]); }
    record('allchats.open', 'Open All chats', xs);
  }
  if (want('panel')) {
    await ensurePanel();
    const o = []; const c = []; const d = []; const term = [];
    const pane = (k) => `[...document.querySelectorAll('[data-pane=${k}]')].some((e) => e.getClientRects().length > 0)`;
    for (let i = 0; i < N; i++) {
      c.push(await timed(`!${shown('[data-testid=browser-view]')}`, () => key('j', { meta: true }))); await sleep(400);
      o.push(await timed(panesOpen, () => key('j', { meta: true }))); await sleep(400);
    }
    for (let i = 0; i < N; i++) {
      await ev(morePaneJs('Changes')); await sleep(400);
      d.push(await timed(`${pane('diff')} && /files changed/.test(document.querySelector('[data-pane=diff]').textContent)`, () => ev(morePaneJs('Changes')))); await sleep(400);
      term.push(await timed(pane('terminal'), () => click('[data-panel-toggle=terminal]'))); await sleep(300);
      await click('[data-panel-toggle=terminal]'); await sleep(400);
      await ensurePanel();
    }
    record('panel.close', 'Close side panel (Browser, Changes, Files)', c); record('panel.open', 'Open side panel (Browser, Changes, Files)', o);
    record('panel.changes', 'Side panel: bring back Changes', d); record('panel.terminal', 'Side panel: switch to Terminal', term);
  }
  if (want('project')) {
    const xs = [];
    for (let i = 0; i < N; i++) {
      const name = `demo project ${String(12 + i).padStart(2, '0')}`;
      const pid = await st(`Object.values(s.projects).find((p) => p.name === ${JSON.stringify(name)})?.id`);
      const row = `[data-project-row="${pid}"]`;
      xs.push(await timed(`document.querySelectorAll('${row} [data-chat-row]').length > 0`, () => click(`${row} button[data-project-open]`))); await sleep(400);
      await click(`${row} button[data-project-open]`); await sleep(400);
    }
    record('project.switch', 'Switch project in the sidebar (open its chats)', xs);
  }
}

/* ---------- typing, frames ---------- */
const box = '[data-testid=composer-slot] textarea';
async function typing(label, id, target = box) {
  await click(target); await sleep(200);
  await ev(PROBES); await ev('__ss.typeArm()');
  const s = 'the quick brown fox jumps over the lazy dog again';
  for (const ch of s) { await key(ch, { text: ch }); await sleep(45); }
  const lat = await ev('__ss.typeRead()');
  await ev(`(() => { const t = document.querySelector(${JSON.stringify(target)}); t.select(); })()`); await key('Backspace'); await sleep(200);
  const s2 = stat(lat); RESULTS.typing[id] = { label, ...s2 }; TABLE.push({ id, label, ...s2 }); log(id, JSON.stringify(s2));
}
async function framesWhile(id, label, during) {
  await ev(PROBES); await ev('__ss.frames()');
  await during();
  const f = frameStat(await ev('__ss.stopFrames()'));
  RESULTS.frames[id] = { label, ...f }; TABLE.push({ id: `${id}.p95`, label: `${label} (frame ms, p95)`, n: f.frames, median: f.p95, min: f.median, max: f.max, extra: `median ${f.median} · >33ms ${f.over33} · long tasks ${f.longTasks} (max ${f.longestTask})` });
  log(id, JSON.stringify(f));
}

/* ---------- memory ---------- */
async function memory() {
  const rendererPid = await run.main.eval(`(() => { const { webContents } = process.mainModule.require('electron'); const w = webContents.getAllWebContents().find((c) => c.getURL().startsWith('http://127.0.0.1:${PORTS.renderer}')); return w ? w.getOSProcessId() : null; })()`);
  const read = async () => {
    await M.send('HeapProfiler.collectGarbage'); await sleep(500);
    const h = await M.send('Runtime.getHeapUsage');
    const dom = await M.send('Memory.getDOMCounters').catch(() => ({}));
    const proc = await run.main.eval(`(() => { const m = process.mainModule.require('electron').app.getAppMetrics().find((x) => x.pid === ${rendererPid}); return m ? m.memory : null; })()`);
    return { heapMB: +(h.usedSize / 1048576).toFixed(1), nodes: dom.nodes ?? null, listeners: dom.jsEventListeners ?? null, privateMB: proc ? +((proc.privateBytes ?? proc.workingSetSize) / 1024).toFixed(1) : null, workingSetMB: proc ? +(proc.workingSetSize / 1024).toFixed(1) : null };
  };
  await openChat(SHORT_IDS[0]);
  const before = await read();
  const ids = await st(`Object.keys(s.sessions).filter((id) => id.startsWith('speed-p') && !${JSON.stringify(STREAM_IDS)}.includes(id)).slice(0, 50)`);
  const t0 = Date.now();
  for (const id of ids) await openChat(id).catch((e) => RESULTS.notes.push(`memory: ${id} ${String(e).slice(0, 80)}`));
  const after = await read();
  RESULTS.memory = { opened: ids.length, secs: Math.round((Date.now() - t0) / 1000), before, after, growthMB: +(after.heapMB - before.heapMB).toFixed(1) };
  log('memory', JSON.stringify(RESULTS.memory));
}

/* ---------- React commit census ---------- */
async function renders() {
  // The hook was served in <head> at launch (before React loaded); it counts only while __rc.on.
  await openChat(SHORT_IDS[0]); await ensurePanel(); await ensureStreams(); await quiet('chat painted', () => ev('document.getElementsByTagName("*").length'), { quietMs: 500 });
  const census = async (id, act) => { await ev('(__rc.reset(), __rc.on = true)'); await act(); await sleep(700); const r = await ev('(__rc.on = false, __rc.read())'); RESULTS.renders[id] = r; log('renders', id, JSON.stringify(r).slice(0, 400)); };
  await census('idle 1 s, 8 chats streaming (no input)', () => sleep(300));
  await census('switch.short', () => click(`[data-chat-row="${SHORT_IDS[1]}"] button`));
  await census('switch.long', () => click(`[data-chat-row="${LONG_IDS[0]}"] button`));
  await census('type 10 keys (400-turn chat, 8 streaming)', async () => { await click(box); for (const ch of 'abcdefghij') { await key(ch, { text: ch }); await sleep(40); } });
  await ev(`(() => { const t = document.querySelector(${JSON.stringify(box)}); t.select(); })()`); await key('Backspace');
  await openChat(SHORT_IDS[0]);
  await census('settings.open', () => click('[data-testid=settings-button]'));
  await census('settings.close', () => click('[data-testid=settings-back]'));
  await census('menu.model', () => click('[data-picker=model]')); await key('Escape'); await sleep(300);
  await census('search.open', () => click('[data-testid=nav-search]'));
  await census('search.type', async () => { await M.send('Input.insertText', { text: 'demo project ' }); await key('2', { text: '2' }); }); await key('Escape'); await sleep(300);
  await census('allchats.open', () => allChats()); await openChat(SHORT_IDS[0]);
  await census('panel.close', () => key('j', { meta: true }));
  await census('panel.open', () => key('j', { meta: true }));
  const pid = await st(`Object.values(s.projects).find((p) => p.name === 'demo project 20')?.id`);
  await census('project.switch', () => click(`[data-project-row="${pid}"] button[data-project-open]`));
}

/* ---------- the run ---------- */
try {
  step('seed');
  run = await launch(DIR, PORTS);
  host = await hostRpc(DIR);
  const projects = [];
  for (let i = 0; i < PROJECTS; i++) projects.push(await host.call('project.createSandbox', { asProject: true, name: `demo project ${String(i + 1).padStart(2, '0')}`, gitInit: i === 0 }));
  host.close(); host = undefined; await run.close(); run = undefined; await portFree(); killLeftovers(DIR);
  seedSpeedData(join(DIR, 'data', 'idx.db'), projects);
  seedGitChanges(projects[0].path);

  // First launch: open every project in the window and the first short chat, so later launches restore a full sidebar (a real Mac's state).
  step('first launch');
  setLiveHeadScript(BOOT);
  run = await launch(DIR, PORTS, ENV);
  await attach();
  await ev(`(() => { const s = window.__idxTest; const ids = Object.values(s.getState().projects).map((p) => p.id); s.setState({ windowProjectIds: ids }); })()`);
  await openChat(SHORT_IDS[0]);
  await quiet('window state saved', () => dirStamp(DIR), { quietMs: 1500, maxMs: 15000 }); // the app writes it a moment after the change
  M.close(); await run.close(); run = undefined; await portFree(); killLeftovers(DIR);

  if (want('cold')) {
    step('cold start');
    const usable = []; const list = [];
    for (let i = 0; i < RUNS; i++) {
      run = await launch(DIR, PORTS, ENV);
      await attach();
      const b = await until('boot clock', () => ev('(() => { const b = window.__boot; return b && b.usable !== undefined && b.chatList !== undefined ? { o: performance.timeOrigin, ...b } : null; })()'), 60000, 100).catch(() => ev('({ o: performance.timeOrigin, ...window.__boot })'));
      usable.push(b.usable === undefined ? -1 : b.o + b.usable - run.t0); list.push(b.chatList === undefined ? -1 : b.o + b.chatList - run.t0);
      M.close(); await run.close(); run = undefined; await portFree(); killLeftovers(DIR); await until('old app processes gone', () => listLeftovers(DIR).filter((r) => !/crashpad-handler/.test(r.command)).length === 0 ? true : null, 10000, 100);
    }
    record('cold.usable', 'Cold start to a usable window', usable);
    record('cold.chatList', 'Cold start to the first chat list', list);
  }

  step('sweep launch');
  if (RENDERS) setLiveHeadScript(`${BOOT};${REACT_HOOK}`);
  run = await launch(DIR, PORTS, ENV);
  await attach();
  host = await hostRpc(DIR);
  await openChat(SHORT_IDS[0]);
  await ensurePanel();
  if (want('type')) {
    step('typing, nothing streaming');
    // The floor: the same keys into a bare <input> on this page (what the browser and this machine cost before any app work).
    await ev(`(() => { const i = document.createElement('input'); i.id = '__ssFloor'; i.style.cssText = 'position:fixed;left:0;top:0;width:200px;z-index:2147483647'; document.body.append(i); })()`);
    await typing('Typing floor: a bare input on the same page', 'type.floor', '#__ssFloor');
    await ev(`document.getElementById('__ssFloor').remove()`);
    await openChat(LONG_IDS[0]);
    await typing('Typing, 400-turn chat open (key to paint)', 'type.long');
    await openChat(SHORT_IDS[0]);
  }
  const live = await ensureStreams();
  RESULTS.notes.push(`streams live at start: ${live}`);
  log('streams', live);

  step('interactions');
  await interactions();
  RESULTS.notes.push(`streams live after interactions: ${await streaming()}`);

  if (want('type')) {
    step('typing');
    await openChat(LONG_IDS[0]);
    await typing('Typing while 8 chats stream, 400-turn chat open (key to paint)', 'type.streaming');
  }
  if (want('frames')) {
    step('frames');
    await ensureStreams();
    await openChat(LONG_IDS[0]);
    await ev(`(() => { const s = document.querySelector('[data-transcript-scroller]'); s.scrollTop = s.scrollHeight; })()`); await sleep(400);
    await host.call('session.send', { id: LONG_IDS[0], input: { text: 'stream into the long chat', attachments: [] } });
    await until('long chat streams', () => st(`s.sessions[${JSON.stringify(LONG_IDS[0])}]?.status === 'working'`), 20000, 100);
    await sleep(800);
    await framesWhile('frames.streamLong', 'Reply streaming into the 400-turn chat', () => sleep(5000));
    await host.call('session.interrupt', { id: LONG_IDS[0] }).catch(() => null);
    await until('long chat stopped', () => st(`s.sessions[${JSON.stringify(LONG_IDS[0])}]?.status !== 'working'`), 10000, 100);
    const { x, y } = await center('[data-transcript-scroller]');
    await framesWhile('frames.scrollLong', 'Scrolling the 400-turn chat (8 streaming)', async () => {
      for (let i = 0; i < 90; i++) { await M.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY: i < 60 ? -300 : 300 }); await sleep(16); }
      await sleep(300);
    });
  }
  if (want('memory')) { step('memory'); await memory(); }
  if (RENDERS) { step('renders'); await renders(); }
} catch (err) {
  console.error('FAILED', err);
  RESULTS.notes.push(`FAILED: ${String(err?.stack ?? err).slice(0, 500)}`);
  process.exitCode = 1;
} finally {
  stopWatch();
  try { host?.close(); } catch { /* closed */ }
  try { M?.close(); } catch { /* closed */ }
  if (run) await run.close().catch(() => {});
  killLeftovers(DIR);
}

/* ---------- report ---------- */
const over = [];
const fmt = (r) => `| ${r.label} | ${r.median ?? '–'} | ${r.min ?? '–'}–${r.max ?? '–'} | ${r.n}${r.misses ? ` (+${r.misses} missed)` : ''} | ${BUDGET[r.id] ?? '–'} | ${r.extra ?? ''} |`;
for (const r of TABLE) { const b = BUDGET[r.id]; if (b !== undefined && (r.median === null || r.median > b || r.misses > 0)) over.push(`${r.id}: ${r.median} > ${b}${r.misses ? ` (${r.misses} missed)` : ''}`); }
for (const r of TABLE) { const b = BUDGET_MAX[r.id]; if (b !== undefined && r.max !== null && r.max > b) over.push(`${r.id}: slowest ${r.max} > ${b}`); }
const md = ['| What | Median ms | Spread (min–max) | n | Budget | Notes |', '|---|---:|---:|---:|---:|---|', ...TABLE.map(fmt)];
if (RESULTS.memory) md.push('', `Memory after opening ${RESULTS.memory.opened} chats: JS heap ${RESULTS.memory.before.heapMB} -> ${RESULTS.memory.after.heapMB} MB, renderer process ${RESULTS.memory.before.privateMB} -> ${RESULTS.memory.after.privateMB} MB, DOM nodes ${RESULTS.memory.before.nodes} -> ${RESULTS.memory.after.nodes}.`);
for (const [k, v] of Object.entries(RESULTS.renders)) md.push('', `Renders, ${k}: ${v.commits} commits, ${v.rendered} component renders (${v.unchangedProps} with unchanged props), ${v.mounted} mounts. Widest: ${v.widest.join(', ')}. Unchanged props: ${v.wasted.join(', ')}.`);
RESULTS.over = over;
writeFileSync(join(OUT, 'speed.json'), JSON.stringify(RESULTS, null, 2));
writeFileSync(join(OUT, 'speed.md'), md.join('\n') + '\n');
console.log(md.join('\n'));
if (over.length) console.log(`${MEASURE ? 'NOTE' : 'FAIL'} over budget: ${over.join('; ')}`);
if (!MEASURE && over.length) process.exitCode = 1;
log('results in', OUT);
process.exit(process.exitCode ?? 0);

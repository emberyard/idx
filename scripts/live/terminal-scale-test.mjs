#!/usr/bin/env node
// Terminal scale test (IDX-115/116/117): live, hidden, scratch. Run after `pnpm build`:
//
//   node scripts/live/terminal-scale-test.mjs [outDir] [--tabs-per-window 40] [--claude-per-window 10]
//
// A hidden scratch IDX Dev (fake chat driver, scratch data dir and HOME, a fake `claude` TUI first on the shell's PATH;
// never the user's data, Keychain, CLI or screen) is driven over CDP through three launches:
//   1. build: 3 project windows on the displays there are; per window N terminal tabs: K Claude terminal chats (⌥⌘T path,
//      `claude --session-id`, one prompt each) and the rest shells with scrollback. Hooks: a permission prompt needs you
//      once and clears when answered; 200 bells + 50 idle prompts never alert. A 1 MB paste arrives whole. An output
//      flood keeps the window responsive. Memory is sampled. Clean quit.
//   2. relaunch: time to the first usable window and to every window; windows on the same displays and bounds; every tab
//      back; only the chats in front start (lazy); they resume (`claude --resume <id>`) in the project folder; every other
//      Claude chat resumes when shown; shell scrollback is back. Memory again.
//   3. force quit (SIGKILL main + host), relaunch: the same checks, plus a prompt that reached the conversation before the kill is kept.
// Exit 0 only when every check passes. Results (JSON) go to outDir (default: a temp folder).
import { execFileSync } from 'node:child_process';
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, STATE, hold, hostRpc, killLeftovers, launch, log, rendererFor, results, sleep, until, livePorts } from './lib.mjs';

const args = process.argv.slice(2);
const opt = (name, d) => { const i = args.indexOf(name); return i >= 0 ? Number(args[i + 1]) : d; };
const OUT = args[0] && !args[0].startsWith('--') ? args[0] : mkdtempSync(join(tmpdir(), 'idx-terms-'));
mkdirSync(OUT, { recursive: true });
const TABS = opt('--tabs-per-window', 40);
const CLAUDES = opt('--claude-per-window', 10);
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-terms-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector']);
const FAKE_LOG = join(DIR, 'fake-claude.jsonl');
const { list, check } = results();
const numbers = {};

// ---------- the fake claude, first on the login shell's PATH ----------
const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
mkdirSync(join(DIR, 'home'), { recursive: true });
writeFileSync(join(BIN, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${join(ROOT, 'scripts/live/fake-claude.mjs')}" "$@"\n`);
chmodSync(join(BIN, 'claude'), 0o755);
// .zprofile runs after /etc/zprofile's path_helper, .zshrc last: the fake stays first whatever the system adds.
for (const rc of ['.zshenv', '.zprofile', '.zshrc']) writeFileSync(join(DIR, 'home', rc), `export PATH="${BIN}:$PATH"\n`);
writeFileSync(FAKE_LOG, '');
const fakeLog = () => readFileSync(FAKE_LOG, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const ENV = { FAKE_CLAUDE_LOG: FAKE_LOG, PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin` };

const ready = (c) => until('window ready', () => c.eval(`!!window.__idxTest && !!document.querySelector('[data-placement], [data-home-page], [data-projects-page], [data-new-chat-page]') && !document.querySelector('[aria-label^="Starting"]')`), 30000)
  .catch(async (err) => { throw new Error(`${err.message}; window shows ${JSON.stringify(await c.eval(STATE).catch(() => null))}`); });
const st = (c, expr) => c.eval(`(() => { const s = window.__idxTest.getState(); return ${expr}; })()`);
const act = (c, expr) => c.eval(`(async () => { const a = window.__idxTest.actions; const s = window.__idxTest.getState(); return ${expr}; })()`);
const rss = (pid) => { try { return Number(execFileSync('ps', ['-o', 'rss=', '-p', String(pid)], { encoding: 'utf8' }).trim()) || 0; } catch { return 0; } };
const descendants = (pid) => {
  try { return execFileSync('pgrep', ['-P', String(pid)], { encoding: 'utf8' }).split('\n').filter(Boolean).flatMap((p) => [Number(p), ...descendants(p)]); } catch { return []; }
};
async function memory(run, label) {
  const m = await run.main.eval('__idxWindows.metrics()');
  const hostPid = await run.main.eval('__idxWindows.hostPid()');
  const electronMb = Math.round(m.reduce((a, x) => a + x.workingSetKb, 0) / 1024);
  const hostMb = Math.round(rss(hostPid) / 1024);
  const kids = hostPid ? descendants(hostPid) : [];
  const ptyMb = Math.round(kids.reduce((a, p) => a + rss(p), 0) / 1024);
  const fakes = fakeLog().filter((e) => e.event === 'start');
  const r = { electronMb, hostMb, ptyProcesses: kids.length, ptyTreeMb: ptyMb, totalMb: electronMb + hostMb + ptyMb, renderers: m.filter((x) => x.type === 'Tab').length, fakeClaudeStartsSoFar: fakes.length };
  numbers[`memory_${label}`] = r;
  log('memory', label, JSON.stringify(r));
  return r;
}
const windowsOf = async (main) => (await main.eval('__idxWindows.list()')).filter((w) => w.kind !== 'view');
const startsSince = (t) => fakeLog().filter((e) => e.event === 'start' && e.t >= t);

let run;
const teardown = async () => { try { await run?.close(); } catch { /* gone */ } };
try {
  // ================= launch 1: build the Yantra-scale workspace =================
  run = await launch(DIR, PORTS, ENV);
  const first = await until('first window', async () => (await windowsOf(run.main))[0]);
  const W1 = await rendererFor(PORTS, first.id);
  await ready(W1);
  numbers.firstLaunchInteractiveMs = Date.now() - run.t0;
  const host = await hostRpc(DIR);
  const mk = async (name) => { const path = join(DIR, 'projects', name); mkdirSync(path, { recursive: true }); return host.call('project.create', { path }); };
  const projects = [await mk('alpha'), await mk('beta'), await mk('gamma')];
  const displays = await run.main.eval('__idxWindows.displays()');
  numbers.displays = displays.length;
  log(`${displays.length} display(s)`);

  // Window 1 holds alpha; windows 2 and 3 are dedicated project windows (beta, gamma), placed on the last display.
  await act(W1, `a.openProject(${JSON.stringify(projects[0].id)})`);
  const wins = [{ id: first.id, c: W1, project: projects[0] }];
  for (const p of projects.slice(1)) {
    const before = new Set((await windowsOf(run.main)).map((w) => w.id));
    await W1.eval(`window.idx.window.openPlace(${JSON.stringify(p.id)}, { newWindow: true })`);
    const id = await until('new window', async () => (await windowsOf(run.main)).find((w) => !before.has(w.id))?.id ?? null);
    const c = await rendererFor(PORTS, id);
    await ready(c);
    wins.push({ id, c, project: p });
  }
  const d0 = displays[0].workArea; const dl = displays.at(-1).workArea;
  const placed = [
    { x: d0.x + 40, y: d0.y + 40, width: 1400, height: 900 },
    { x: dl.x + 60, y: dl.y + 50, width: Math.min(1600, dl.width - 120), height: Math.min(1000, dl.height - 100) },
    { x: dl.x + 200, y: dl.y + 120, width: 1200, height: 800 },
  ];
  for (const [i, w] of wins.entries()) await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(w.id)}, ${JSON.stringify(placed[i])})`);
  // setBounds can land after the call returns when the Mac is busy. Read bounds only once they stop moving (IDX-1030).
  await until('bounds settled', async () => {
    const a = await windowsOf(run.main);
    await sleep(200);
    const b = await windowsOf(run.main);
    const same = (left, right) => left && right && left.x === right.x && left.y === right.y && left.width === right.width && left.height === right.height;
    return wins.every((w) => same(a.find((x) => x.id === w.id)?.bounds, b.find((x) => x.id === w.id)?.bounds)) ? true : null;
  }, 8000);
  const savedBounds = Object.fromEntries((await windowsOf(run.main)).map((w) => [w.id, w.bounds]));

  // Tabs: K Claude terminal chats (the real ⌥⌘T action) + shells (host-opened, scrollback written, then listed as tabs).
  const expected = {}; // windowId -> { project, claude: [{ sessionId, terminalId, providerSessionId }], shells: [terminalId] }
  const t0Build = Date.now();
  for (const w of wins) {
    const pid = w.project.id;
    expected[w.id] = { project: w.project, claude: [], shells: [] };
    for (let k = 0; k < CLAUDES; k++) {
      const before = Date.now();
      const sid = await act(w.c, 'a.newTerminalChat().then(() => a.startClaudeTerminal()).then((x) => x?.id ?? null)' /* IDX-423: the first call opens the Start card; the second is Start */);
      if (!sid) throw new Error(`newTerminalChat returned nothing in ${w.project.name}`);
      const tid = await until('chat terminal tab', () => st(w.c, `(s.terminals[${JSON.stringify(pid)}] ?? []).find((t) => t.inChat && t.launch?.sessionId === ${JSON.stringify(sid)})?.id ?? null`));
      const start = await until(`fake claude for ${tid}`, () => startsSince(before).find((e) => e.terminalId === tid), 20000);
      if (k === 0) check(`new Claude terminal chat (${w.project.name}): claude --settings … --session-id <id> in the project folder, hooks on`,
        start.mode === 'new' && start.cwd === w.project.path && start.hooks && start.args.includes('--session-id'), start);
      expected[w.id].claude.push({ sessionId: sid, terminalId: tid, providerSessionId: start.sessionId });
      // IDX-572: type only once the fake TUI reads keys (`ready`), then wait until the prompt became a conversation turn. Typing right after
      // `start` lost the prompt in about 1 run of 3 (tty still cooked), so the chat had no conversation and rightly relaunched as a new one.
      await until(`fake claude ready for ${tid}`, () => fakeLog().find((e) => e.event === 'ready' && e.terminalId === tid), 20000);
      const hello = `hello from ${w.project.name} ${k}`;
      await host.call('terminal.write', { terminalId: tid, data: `${hello}\r` });
      await until(`prompt reached the conversation of ${tid}`, () => fakeLog().find((e) => e.event === 'turn' && e.terminalId === tid && hello.startsWith(e.prompt)), 20000);
    }
    for (let k = 0; k < TABS - CLAUDES; k++) {
      const tid = `term-scale-${w.project.name}-${k}`;
      await host.call('terminal.open', { terminalId: tid, projectId: pid, cwd: w.project.path, cols: 120, rows: 40 });
      await host.call('terminal.write', { terminalId: tid, data: `echo MARK-${tid}; seq 1 3000\r` });
      expected[w.id].shells.push(tid);
    }
    await w.c.eval(`window.__idxTest.setState((s) => ({ terminals: { ...s.terminals, ${JSON.stringify(pid)}: [...(s.terminals[${JSON.stringify(pid)}] ?? []), ...${JSON.stringify(expected[w.id].shells.map((id) => ({ id })))}] } }))`);
  }
  numbers.buildMs = Date.now() - t0Build;
  const totalTabs = Object.values(expected).reduce((a, e) => a + e.claude.length + e.shells.length, 0);
  check(`built ${totalTabs} terminal tabs (${CLAUDES * wins.length} running claude) across ${wins.length} windows`, totalTabs === TABS * wins.length);
  await until('every prompt answered', () => fakeLog().filter((e) => e.event === 'turn').length >= CLAUDES * wins.length, 30000).catch(() => null);
  numbers.turnsAnswered = fakeLog().filter((e) => e.event === 'turn').length;

  // ---- attention: a real prompt needs you once; answering clears it; spam never alerts ----
  const att = () => host.call('attention.list', {});
  const c0 = expected[wins[0].id].claude.at(-1); // the chat in front of window 1
  for (const a of await att()) await host.call('attention.dismiss', { sessionId: a.sessionId }); // the "done" of the first turns
  const askedAt = Date.now();
  await host.call('terminal.write', { terminalId: c0.terminalId, data: 'ask\r' });
  // Settle is 1.5 s (CLAUDE_HOOKS.promptSettleMs). Poll for the alert and require it took at least 1 s,
  // so a slow Mac is not a failure and an instant alert still is (IDX-1030).
  const perm = await until('permission needs you', async () => (await att()).find((a) => a.sessionId === c0.sessionId && a.kind === 'permission'), 15000).catch(() => null);
  const waited = perm ? Date.now() - askedAt : 0;
  check('hooks: a permission dialog left open needs you only after the settle time', !!perm && waited >= 1000, { waited, perm });
  await host.call('terminal.write', { terminalId: c0.terminalId, data: 'y\r' });
  const cleared = await until('permission cleared', async () => !(await att()).some((a) => a.sessionId === c0.sessionId && a.kind === 'permission'), 6000).catch(() => false);
  check('hooks: answering in the terminal clears it (then the turn is done)', cleared);
  for (const a of await att()) await host.call('attention.dismiss', { sessionId: a.sessionId });
  const c1 = expected[wins[1].id].claude.at(-1);
  await host.call('terminal.write', { terminalId: c1.terminalId, data: 'spam\r' });
  await until('spam sent', () => fakeLog().some((e) => e.event === 'hook' && e.name === 'Notification' && e.notification_type === 'idle_prompt'), 10000);
  await hold('spam raises nothing', async () => (await att()).filter((a) => a.kind !== 'done').length === 0, 2500);
  const afterSpam = (await att()).filter((a) => a.kind !== 'done');
  check('de-spam: 200 bells + 50 idle prompts raise no "needs you"', afterSpam.length === 0, afterSpam);
  numbers.spamAlerts = afterSpam.length;

  // ---- fidelity: 1 MB paste arrives whole; an output flood keeps the window responsive ----
  const pasteTab = expected[wins[0].id].shells[0];
  await host.call('terminal.write', { terminalId: pasteTab, data: 'clear; wc -c\r' });
  await sleep(500);
  const MB = 1_000_000;
  const chunk = `${'x'.repeat(99)}\n`;
  await host.call('terminal.write', { terminalId: pasteTab, data: chunk.repeat(MB / chunk.length) });
  await host.call('terminal.write', { terminalId: pasteTab, data: '\x04' });
  const pasteOk = await until('wc output', async () => {
    const r = await host.call('terminal.open', { terminalId: pasteTab, projectId: wins[0].project.id, cwd: wins[0].project.path, cols: 120, rows: 40 });
    return /\b1000000\b/.test(r.replay) ? true : null;
  }, 20000).catch(() => false);
  check('large paste: 1,000,000 bytes reach the program whole', pasteOk);
  // The flood runs in a visible terminal (the panel, next to the Claude chat), while the window is sampled.
  const floodTab = expected[wins[0].id].shells[1];
  await W1.eval(`window.__idxTest.setState({ rightPanel: { open: true, tab: 'terminal' } })`);
  await sleep(800);
  const lat = [];
  let flooding = true;
  const sampler = (async () => { while (flooding) { const t = Date.now(); await W1.eval('1'); lat.push(Date.now() - t); await sleep(50); } })();
  await host.call('terminal.write', { terminalId: floodTab, data: 'yes "the quick brown fox 0123456789 ─│┼ 日本語 🚀" | head -n 400000\r' });
  const floodSamples = 120;
  const enough = await until('flood samples', () => (lat.length >= floodSamples ? lat.length : null), 20000).catch(() => 0);
  flooding = false;
  await sampler;
  lat.sort((a, b) => a - b);
  numbers.floodRendererLatencyMs = { samples: lat.length, p50: lat[Math.floor(lat.length / 2)], p95: lat[Math.floor(lat.length * 0.95)], max: lat.at(-1) };
  check('no freeze: a 400k-line flood keeps the window answering (p95 < 250 ms, max < 1 s)', enough >= floodSamples && numbers.floodRendererLatencyMs.p95 < 250 && numbers.floodRendererLatencyMs.max < 1000, numbers.floodRendererLatencyMs);
  await W1.eval(`window.__idxTest.setState({ rightPanel: { open: false, tab: 'terminal' } })`);

  const idsBeforeSave = (await host.call('session.list', {})).map((s) => s.id).sort().join();
  await hold('sessions stay while the layout is saved', async () => (await host.call('session.list', {})).map((s) => s.id).sort().join() === idsBeforeSave, 2500);
  await memory(run, 'built');
  const providerBefore = Object.fromEntries((await host.call('session.list', {})).map((s) => [s.id, s.providerSessionId]));
  host.close();
  writeFileSync(join(OUT, 'expected.json'), JSON.stringify({ expected, savedBounds }, null, 2));

  // ================= launch 2 / 3: clean relaunch, then force quit =================
  const verifyRelaunch = async (label, { killedPrompt } = {}) => {
    const tLaunch = Date.now();
    run = await launch(DIR, PORTS, ENV);
    const firstUp = await until('first window', async () => (await windowsOf(run.main))[0], 30000);
    const c = await rendererFor(PORTS, firstUp.id, 30000);
    await ready(c);
    numbers[`${label}_firstWindowUsableMs`] = Date.now() - tLaunch;
    const all = await until('all windows', async () => { const w = await windowsOf(run.main); return w.length >= wins.length ? w : null; }, 30000).catch(async () => windowsOf(run.main));
    const conns = {};
    for (const w of all) { conns[w.id] = await rendererFor(PORTS, w.id, 30000); await ready(conns[w.id]); }
    numbers[`${label}_allWindowsUsableMs`] = Date.now() - tLaunch;
    check(`${label}: all ${wins.length} project windows come back`, all.length === wins.length, all.map((w) => w.id));
    const boundsOk = all.every((w) => JSON.stringify(w.bounds) === JSON.stringify(savedBounds[w.id]));
    check(`${label}: every window on its display at its size`, boundsOk, all.map((w) => ({ id: w.id, now: w.bounds, saved: savedBounds[w.id] })));
    // Tabs back, and lazy: only the chat in front of each window starts its claude.
    for (const w of wins) {
      const cw = conns[w.id];
      if (!cw) { check(`${label}: window of ${w.project.name} present`, false); continue; }
      const tabs = await st(cw, `(s.terminals[${JSON.stringify(w.project.id)}] ?? []).map((t) => ({ id: t.id, inChat: !!t.inChat }))`);
      const front = await cw.eval(`(() => { const s = window.__idxTest.getState(); return { activeProjectId: s.activeProjectId, active: s.activeSessionByProject, view: s.view, chatTerminal: document.querySelector('[data-testid=chat-terminal]')?.getAttribute('data-terminal-id') ?? null, text: document.body.innerText.slice(0, 160) }; })()`);
      const e = expected[w.id];
      const want = [...e.claude.map((x) => x.terminalId), ...e.shells].sort();
      check(`${label}: ${w.project.name}: all ${want.length} tabs back (${e.claude.length} Claude chats in the chat column)`,
        JSON.stringify(tabs.map((t) => t.id).sort()) === JSON.stringify(want) && tabs.filter((t) => t.inChat).length === e.claude.length, { tabs, want, front });
    }
    // A window whose front is the Inbox has no chat terminal, so it starts no claude. Only a visible chat terminal may start, and a hidden one must not.
    const fronts = [];
    for (const w of wins) {
      const cw = conns[w.id];
      if (!cw) continue;
      fronts.push({ project: w.project.name, ...(await cw.eval(`(() => { const s = window.__idxTest.getState(); const id = document.querySelector('[data-testid=chat-terminal]')?.getAttribute('data-terminal-id') ?? null; return { view: s.view, activeProjectId: s.activeProjectId, chatTerminal: id }; })()`)) });
    }
    const visible = fronts.map((f) => f.chatTerminal).filter(Boolean);
    const front = await until('front chats resumed', () => {
      const s = startsSince(tLaunch);
      return s.length >= visible.length ? s : null;
    }, 30000).catch(() => startsSince(tLaunch));
    numbers[`${label}_frontClaudeResumedMs`] = front.length ? Math.max(...front.slice(0, Math.max(visible.length, 1)).map((e) => e.t)) - tLaunch : null;
    await hold('only the front chats start', () => startsSince(tLaunch).length === visible.length, 1500);
    const startedAtLaunch = startsSince(tLaunch);
    const startedIds = startedAtLaunch.map((e) => e.terminalId).sort();
    check(`${label}: lazy start: only the chats in front start claude (not ${CLAUDES * wins.length})`,
      visible.length > 0 && startedIds.length === visible.length && startedIds.every((id) => visible.includes(id)),
      { startedIds, visible, fronts });
    await memory(run, `${label}_lazy`);
    // Every Claude chat resumes its own conversation, in its project folder, when shown.
    let resumed = 0; const bad = []; const switchMs = [];
    for (const w of wins) {
      for (const x of expected[w.id].claude) {
        const t = Date.now();
        await act(conns[w.id], `a.openChatTerminal(${JSON.stringify(x.sessionId)})`);
        const e = await until(`resume ${x.terminalId}`, () => fakeLog().find((l) => l.event === 'start' && l.terminalId === x.terminalId && l.t >= tLaunch), 15000).catch(() => null);
        if (e) switchMs.push(e.t - t);
        const want = x.providerSessionId;
        if (e && e.mode === 'resume' && e.sessionId === want && e.cwd === w.project.path && e.hooks) resumed++;
        else bad.push({ tid: x.terminalId, want, got: e && { mode: e.mode, sessionId: e.sessionId, cwd: e.cwd } });
      }
    }
    switchMs.sort((a, b) => a - b);
    numbers[`${label}_switchToResumedClaudeMs`] = { p50: switchMs[Math.floor(switchMs.length / 2)], max: switchMs.at(-1) };
    check(`${label}: all ${CLAUDES * wins.length} Claude chats resume (claude --resume <their id>) in the project folder`, resumed === CLAUDES * wins.length, bad.slice(0, 5));
    const failedResumes = fakeLog().filter((l) => l.event === 'resume-failed' && l.t >= tLaunch);
    check(`${label}: no "No conversation found"`, failedResumes.length === 0, failedResumes.slice(0, 3));
    // Scrollback of shells (sample every 5th tab of every window).
    const h = await hostRpc(DIR);
    let sb = 0; let sbN = 0; const sbBad = [];
    for (const w of wins) for (const [i, tid] of expected[w.id].shells.entries()) {
      // Every 5th tab, never the paste / flood tabs of window 1 (`clear` and 1 MB of output rightly push their marks out).
      if (i % 5 !== 1 || (w === wins[0] && i < 2)) continue;
      sbN++;
      const r = await h.call('terminal.open', { terminalId: tid, projectId: w.project.id, cwd: w.project.path, cols: 120, rows: 40, restore: true });
      if (r.replay.includes(`MARK-${tid}`) && r.replay.includes('3000')) sb++; else sbBad.push(tid);
    }
    check(`${label}: shell scrollback back (${sb}/${sbN} sampled tabs)`, sb === sbN, sbBad.slice(0, 5));
    if (killedPrompt) {
      const s = (await h.call('session.list', {})).find((x) => x.id === killedPrompt.sessionId);
      const file = join(DIR, 'home', '.claude', 'projects', killedPrompt.cwd.replace(/[^A-Za-z0-9]/g, '-'), `${s?.providerSessionId}.jsonl`);
      check(`${label}: the prompt that reached the conversation before the kill is still there when the chat resumes`, existsSync(file) && readFileSync(file, 'utf8').includes(killedPrompt.text), { file });
    }
    const providerNow = Object.fromEntries((await h.call('session.list', {})).map((s) => [s.id, s.providerSessionId]));
    const lost = Object.keys(providerBefore).filter((id) => !providerNow[id]);
    check(`${label}: no chat lost`, lost.length === 0, lost);
    await memory(run, `${label}_after_all_resumed`);
    return { conns, h };
  };

  // ---- launch 2: clean quit → relaunch ----
  await run.close();
  run = null;
  const second = await verifyRelaunch('relaunch');
  // Before the force quit: a prompt in a Claude chat, then 2 s, then SIGKILL main + host.
  const victim = expected[wins[0].id].claude[0];
  const text = `typed right before the crash ${Date.now()}`;
  await second.h.call('terminal.write', { terminalId: victim.terminalId, data: `${text}\r` });
  const beforeKill = (await second.h.call('session.list', {})).find((x) => x.id === victim.sessionId);
  const beforeFile = join(DIR, 'home', '.claude', 'projects', wins[0].project.path.replace(/[^A-Za-z0-9]/g, '-'), `${beforeKill?.providerSessionId}.jsonl`);
  await until('prompt reached the conversation before the kill', () => existsSync(beforeFile) && readFileSync(beforeFile, 'utf8').includes(text) ? true : null, 8000);
  const hostPid = await run.main.eval('__idxWindows.hostPid()');
  const mainPid = run.app.pid;
  second.h.close();
  try { process.kill(hostPid, 'SIGKILL'); } catch { /* gone */ }
  try { process.kill(mainPid, 'SIGKILL'); } catch { /* gone */ }
  await until('orphans gone', () => {
    const still = [...new Set(fakeLog().filter((e) => e.event === 'start').map((e) => e.pid))].filter((p) => { try { process.kill(p, 0); return true; } catch { return false; } });
    return still.length === 0 ? true : null;
  }, 4000).catch(() => null);
  try { run.main.close(); } catch { /* gone */ }
  run = null;
  // The killed host's PTYs get SIGHUP: no claude may outlive it (orphans would keep writing to the conversation).
  const alive = [...new Set(fakeLog().filter((e) => e.event === 'start').map((e) => e.pid))].filter((p) => { try { process.kill(p, 0); return true; } catch { return false; } });
  check('force quit: no orphaned claude survives the killed host', alive.length === 0, alive);
  // Orphaned shells of the killed host (the PTY children) must not linger as zombies holding the scratch dir.
  const third = await verifyRelaunch('force-quit', { killedPrompt: { sessionId: victim.sessionId, cwd: wins[0].project.path, text } });
  third.h.close();
} catch (err) {
  check('run completed', false, String(err?.stack ?? err));
} finally {
  await teardown();
  // IDX-158: anything of this run still alive is a leak (spawn-helpers stuck before their exec included); killed and failed.
  const left = killLeftovers(DIR);
  check('teardown: no process of this run (shell, claude, spawn-helper) outlives it', left.length === 0, left.map((r) => `${r.pid} pgid=${r.pgid} ${r.command.slice(-260)}`));
  writeFileSync(join(OUT, 'terminal-scale-results.json'), JSON.stringify({ numbers, checks: list }, null, 2));
  try { appendFileSync(join(OUT, 'fake-claude.jsonl'), readFileSync(FAKE_LOG, 'utf8')); } catch { /* none */ }
  rmSync(DIR, { recursive: true, force: true });
}
const failed = list.filter((c) => !c.ok);
log(`numbers: ${JSON.stringify(numbers)}`);
log(`${list.length - failed.length}/${list.length} checks passed; results in ${OUT}`);
process.exit(failed.length === 0 ? 0 : 1);

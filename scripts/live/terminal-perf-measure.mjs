#!/usr/bin/env node
// ticket 324 terminal performance measurement (live, hidden scratch IDX Dev, CDP only, fake CLI): prints one JSON line (RESULT ...).
//   node scripts/live/terminal-perf-measure.mjs   (after `pnpm build`)
// flood: 60,000 plain rows to the tab in front; colour: 30,000 coloured rows; hidden: the same flood in a tab that was shown and
// then hidden (its xterm keeps parsing, nothing paints); echo: a key typed into `cat` until it is on screen (renderer side);
// resize: 60 window-size changes in a second while output flows. Each reports wall time, longest frame gap, and CPU seconds
// the renderer + GPU processes used (ps).
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, hostRpc, launch, log, rendererFor, sleep, until } from './lib.mjs';

const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-termperf-')));
const OFF = Number(process.env.IDX_LIVE_PORT_OFFSET ?? 0);
const PORTS = { cdp: 9551 + OFF, inspector: 9552 + OFF };
const CLI = join(ROOT, 'scripts/live/fake-copy-output.mjs');
const act = (c, expr) => c.eval(`(async () => { const a = window.__idxTest.actions; const s = window.__idxTest.getState(); return ${expr}; })()`);
const cpuSecs = (pid) => { try { const t = execFileSync('ps', ['-o', 'time=', '-p', String(pid)], { encoding: 'utf8' }).trim(); const [m, s] = t.split(':'); return Number(m) * 60 + Number(s); } catch { return 0; } };
let run, W;
const out = {};
try {
  run = await launch(DIR, PORTS, {});
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  W = await rendererFor(PORTS, first.id);
  await until('ready', () => W.eval(`!!window.__idxTest && !!window.__idxTerm && !!document.querySelector('[data-placement], [data-projects-page], [data-new-chat-page]')`), 30000);
  const host = await hostRpc(DIR);
  const path = join(DIR, 'projects', 'alpha'); mkdirSync(path, { recursive: true });
  const project = await host.call('project.create', { path });
  await act(W, `a.openProject(${JSON.stringify(project.id)})`);
  const d = (await run.main.eval('__idxWindows.displays()'))[0].workArea;
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, ${JSON.stringify({ x: d.x + 40, y: d.y + 40, width: 1500, height: 1000 })})`);
  await sleep(500);
  const pids = async () => (await run.main.eval('__idxWindows.metrics()')).filter((m) => m.type === 'Tab' || m.type === 'GPU').map((m) => m.pid);
  const cpu = async () => (await pids()).reduce((a, p) => a + cpuSecs(p), 0);
  let n = 0;
  const open = async (args, file = process.execPath, argv = null) => {
    const id = `perf-${n++}`;
    const launchSpec = { type: 'command', file, args: argv ?? [CLI, ...args] };
    await host.call('terminal.open', { terminalId: id, projectId: project.id, cwd: path, cols: 80, rows: 24, launch: launchSpec });
    await W.eval(`window.__idxTest.setState((s) => ({ terminals: { ...s.terminals, [${JSON.stringify(project.id)}]: [...(s.terminals[${JSON.stringify(project.id)}] ?? []), { id: ${JSON.stringify(id)}, launch: ${JSON.stringify(launchSpec)} }] }, rightPanel: { open: true, tab: 'terminal' } }))`);
    return id;
  };
  const has = (id, text) => W.eval(`window.__idxTerm.inspect(${JSON.stringify(id)})?.lines.some((l) => l.includes(${JSON.stringify(text)})) === true`);
  const gapProbe = () => W.eval(`window.__gap = 0; window.__gaps = []; window.__stop = false; (function f(last) { requestAnimationFrame((t) => { if (last) { const g = t - last; window.__gap = Math.max(window.__gap, g); } if (!window.__stop) f(t); }); })(0); true`);
  const scenario = async (name, args, endText, hide = false) => {
    await gapProbe();
    const c0 = await cpu(); const t0 = Date.now();
    const id = await open(args);
    if (hide) { await until('shown', () => W.eval(`window.__idxTerm.inspect(${JSON.stringify(id)})?.attached === true`), 15000); const other = await open(['--find']); await until('other shown', () => has(other, 'row'), 20000).catch(() => null); }
    await until(`${name} done`, () => has(id, endText), 180000, 100);
    const ms = Date.now() - t0;
    const gap = await W.eval('window.__gap'); await W.eval('window.__stop = true');
    out[name] = { ms, longestFrameGapMs: Math.round(gap), cpuSeconds: Math.round((await cpu() - c0) * 10) / 10 };
    log(name, JSON.stringify(out[name]));
    return id;
  };
  await scenario('flood60k', ['--flood'], 'flood end');
  await scenario('colour30k', ['--colour'], 'colour end');
  await scenario('flood60k_hidden', ['--flood'], 'flood end', true);

  // keystroke echo into `cat` (the tty echoes; nothing else in the path): renderer side, xterm to screen
  const cat = await open([], '/bin/cat', []);
  await until('cat shown', () => W.eval(`window.__idxTerm.inspect(${JSON.stringify(cat)})?.attached === true`), 15000);
  await W.eval(`[...document.querySelectorAll('.xterm-helper-textarea')].find((t) => t.closest('[data-testid=terminal-view]')?.offsetParent !== null)?.focus()`);
  const samples = [];
  for (let i = 0; i < 40; i++) {
    const ch = String.fromCharCode(97 + (i % 26));
    const ms = await W.eval(`(async () => { const ta = document.activeElement; const t0 = performance.now(); ta.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(ch)}, code: 'Key' + ${JSON.stringify(ch.toUpperCase())}, keyCode: ${97 + (i % 26) - 32}, bubbles: true })); ta.dispatchEvent(new KeyboardEvent('keypress', { key: ${JSON.stringify(ch)}, charCode: ${97 + (i % 26)}, keyCode: ${97 + (i % 26)}, bubbles: true })); const want = ${JSON.stringify(ch.repeat(1))}; const prev = window.__idxTerm.inspect(${JSON.stringify(cat)}).lines.join('').length; const ch2 = new MessageChannel(); return await new Promise((res) => { const tick = () => { const l = window.__idxTerm.inspect(${JSON.stringify(cat)}).lines.join('').length; if (l > prev) res(performance.now() - t0); else if (performance.now() - t0 > 500) res(-1); else ch2.port2.postMessage(0); }; ch2.port1.onmessage = tick; tick(); }); })()`);
    if (ms >= 0) samples.push(ms);
    await sleep(60);
  }
  samples.sort((a, b) => a - b);
  out.echo = { n: samples.length, medianMs: Math.round(samples[Math.floor(samples.length / 2)] * 10) / 10, p95Ms: Math.round(samples[Math.floor(samples.length * 0.95)] * 10) / 10 };
  log('echo', JSON.stringify(out.echo));

  // resize storm while output flows
  const storm = await open(['--find', '--tick']);
  await until('storm shown', () => has(storm, 'find end'), 30000);
  const c0 = await cpu(); await gapProbe();
  for (let i = 0; i < 60; i++) {
    await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, ${JSON.stringify({ x: d.x + 40, y: d.y + 40, width: 1500, height: 1000 })}.constructor === Object ? { x: ${d.x + 40}, y: ${d.y + 40}, width: ${1200 + (i % 2) * 300 + (i % 7) * 11}, height: ${900 + (i % 3) * 60} } : null)`);
    await sleep(15);
  }
  await sleep(800);
  const ins = await W.eval(`window.__idxTerm.inspect(${JSON.stringify(storm)})`);
  out.resize = { longestFrameGapMs: Math.round(await W.eval('window.__gap')), cpuSeconds: Math.round((await cpu() - c0) * 10) / 10, xtermMatchesPty: ins.cols === ins.hostCols && ins.rows === ins.hostRows };
  log('resize', JSON.stringify(out.resize));
  host.close();
} catch (e) { log('ERROR', e.stack ?? e); out.error = String(e.message ?? e); }
finally { W?.close(); await run?.close().catch(() => {}); }
console.log('RESULT ' + JSON.stringify(out));

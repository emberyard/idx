#!/usr/bin/env node
// IDX-181 terminal "scatter" check: a full-screen TUI (scripts/live/fake-tui.mjs: cursor-up redraws, alternate screen,
// absolute positioning, box drawing, CJK, emoji, redraw on SIGWINCH) in terminal tabs, through everything that changes a
// terminal's size or visibility. After each step: xterm's cols/rows == the PTY's (the size the TUI itself reports in its
// frame title) and the frame read back from xterm's buffer is whole. A hidden scratch IDX Dev, CDP only, never the
// user's data or screen:  node scripts/live/terminal-scatter-test.mjs [--explore]
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, hold, hostRpc, launch, log, rendererFor, results, sleep, until, livePorts } from './lib.mjs';

const EXPLORE = process.argv.includes('--explore');
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-scatter-')));
const PORTS = await livePorts(['cdp', 'inspector']);
const TUI = join(ROOT, 'scripts/live/fake-tui.mjs');
const ALT_PID = join(DIR, 'scat-alt.pid'); // IDX-733: the alt tab's TUI writes its pid here (to stop it for a moment, by exact pid)
const { list, check } = results();
const act = (c, expr) => c.eval(`(async () => { const a = window.__idxTest.actions; const s = window.__idxTest.getState(); return ${expr}; })()`);
const st = (c, expr) => c.eval(`(() => { const s = window.__idxTest.getState(); return ${expr}; })()`);
const inspect = (c, id) => c.eval(`window.__idxTerm.inspect(${JSON.stringify(id)})`);
const ready = (c) => until("window ready", () => c.eval(`!!window.__idxTest && !!window.__idxTerm && !!document.querySelector("[data-placement], [data-home-page], [data-projects-page], [data-new-chat-page]") && !document.querySelector("[aria-label^=Starting]")`), 30000).catch(async (e) => { throw new Error(e.message + " " + JSON.stringify(await c.eval("[!!window.__idxTest, !!window.__idxTerm, document.body.innerText.slice(0,200)]").catch((x) => String(x)))); });

/** Is the screen read from xterm a whole frame of the size the TUI drew for? Returns '' when whole, else why not. */
export function screenProblems(i, mode) {
  if (!i) return 'no terminal';
  const why = [];
  if (i.hostCols !== i.cols || i.hostRows !== i.rows) why.push(`xterm ${i.cols}x${i.rows} != host PTY ${i.hostCols}x${i.hostRows}`);
  const L = i.lines;
  const fi = L.map((l, n) => (/FRAME \d+ \d+x\d+/.test(l) ? n : -1)).filter((n) => n >= 0);
  if (fi.length === 0) return [...why, 'no frame on screen'].join('; ');
  const last = fi.at(-1);
  const m = /FRAME \d+ (\d+)x(\d+)/.exec(L[last]);
  if (Number(m[1]) !== i.cols || Number(m[2]) !== i.rows) why.push(`TUI drew for ${m[1]}x${m[2]}, xterm is ${i.cols}x${i.rows}`);
  if (mode === 'alt') {
    if (!i.alt) why.push('not on the alternate screen');
    if (last !== 0 || !L[0].startsWith('╭') || !L[0].endsWith('╮')) why.push(`top border misplaced (row ${last})`);
    if (!L[i.rows - 1].startsWith('╰') || !L[i.rows - 1].endsWith('╯')) why.push('bottom border misplaced');
    for (let y = 1; y < i.rows - 1; y++) if (!L[y].startsWith('│') || !L[y].endsWith('│') || i.widths[y] !== i.cols) { why.push(`row ${y} not framed: ${JSON.stringify(L[y] ?? "").slice(0, 60)}`); break; }
  } else {
    if (!L[last].startsWith('╭') || !L[last].endsWith('╮') || i.widths[last] !== i.cols) why.push(`top border broken: ${JSON.stringify(L[last] ?? "").slice(0, 80)} (${i.widths[last]} cells of ${i.cols})`);
    let y = last + 1;
    while (y < L.length && L[y].startsWith('│')) { if (!L[y].endsWith('│') || i.widths[y] !== i.cols) why.push(`row ${y} lost its right border / wrong width ${i.widths[y]} of ${i.cols}: ${JSON.stringify(L[y] ?? "").slice(0, 60)}`); y++; }
    if (!(L[y] ?? '').startsWith('╰') || !L[y].endsWith('╯')) why.push(`bottom border missing/broken at row ${y}: ${JSON.stringify(L[y] ?? "").slice(0, 60)}`);
    if (fi.length > 1) why.push(`${fi.length} frames on screen (old ones not erased)`);
  }
  return why.join('; ');
}

/** Waits up to `ms` for a whole screen; passes with the detail of the last problem when it never gets there. */
async function settle(c, id, mode, ms = 4000) {
  const end = Date.now() + ms; let p = '';
  for (;;) {
    p = screenProblems(await inspect(c, id), mode);
    if (!p || Date.now() > end) return p;
    await sleep(150);
  }
}
const verify = async (c, name, id, mode, ms) => {
  const p = await settle(c, id, mode, ms);
  check(name, EXPLORE ? true : p === '', p ? { problem: p } : undefined);
  if (EXPLORE && p) log('  PROBLEM', name, '->', p);
  if (EXPLORE && p) { const i = await inspect(c, id); log(i ? `${i.cols}x${i.rows} host ${i.hostCols}x${i.hostRows} alt=${i.alt}\n` + i.lines.map((l, n) => `${String(n).padStart(2)}|${l}`).join('\n') : 'no inspection'); }
};

let run;
const teardown = async () => { try { await run?.close(); } catch { /* gone */ } };
try {
  run = await launch(DIR, PORTS, { PATH: `${process.env.PATH}` });
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const W = await rendererFor(PORTS, first.id);
  await ready(W);
  const host = await hostRpc(DIR);
  const path = join(DIR, 'projects', 'alpha'); mkdirSync(path, { recursive: true });
  const project = await host.call('project.create', { path });
  await act(W, `a.openProject(${JSON.stringify(project.id)})`);
  await sleep(500);
  const setBounds = (b) => run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, ${JSON.stringify(b)})`);
    const d = (await run.main.eval('__idxWindows.displays()'))[0].workArea;
  const base = { x: d.x + 40, y: d.y + 40, width: 1400, height: 900 };
  await setBounds(base); await sleep(600);

  /** A tab running the fake TUI. `hiddenFirst`: the PTY is started (80x24, as a handoff/restore would) before any view exists. */
  const addTab = async (id, mode, show = true) => {
    await host.call('terminal.open', { terminalId: id, projectId: project.id, cwd: path, cols: 80, rows: 24 });
    await host.call('terminal.write', { terminalId: id, data: `exec ${JSON.stringify(process.execPath)} ${JSON.stringify(TUI)}${mode === 'alt' ? ` --alt --pidfile ${JSON.stringify(ALT_PID)}` : ''}\r` });
    await sleep(500);
    await W.eval(`window.__idxTest.setState((s) => ({ terminals: { ...s.terminals, [${JSON.stringify(project.id)}]: [...(s.terminals[${JSON.stringify(project.id)}] ?? []), { id: ${JSON.stringify(id)} }] }, rightPanel: { open: ${show}, tab: 'terminal' } }))`);
  };
  const clickTab = (n) => W.eval(`(() => { const t = document.querySelectorAll('[role=tablist][aria-label=Terminals] [role=tab]')[${n}]; t?.click(); return !!t; })()`);

  const typeInto = (id, data) => host.call('terminal.write', { terminalId: id, data });
  const redraws = () => W.eval(`window.__idxTerm.redrawVisible()`);
  const ghost = process.argv.includes('--ghost'); // informational: a TUI that does not clear on resize (reflow ghosts)

  // 1. A tab created hidden (its PTY started at 80x24 before any view existed), then one visible alt-screen tab.
  await addTab('scat-inline', 'inline');
  await addTab('scat-alt', 'alt');
  await verify(W, 'visible alt-screen TUI: whole, xterm == PTY size', 'scat-alt', 'alt');

  // 2. The tab created hidden is shown for the first time (its replay was drawn for another size).
  await clickTab(0);
  await verify(W, 'tab created hidden, first shown: whole (inline TUI)', 'scat-inline', 'inline');

  // 3. Resize the window while a tab is hidden, then show it.
  await clickTab(1); await sleep(300);
  await setBounds({ ...base, width: 1100, height: 760 }); await sleep(600);
  await clickTab(0);
  await verify(W, 'inline tab shown after the window shrank while it was hidden', 'scat-inline', 'inline');
  await clickTab(1);
  await verify(W, 'alt tab shown after the window shrank while it was hidden', 'scat-alt', 'alt');

  // 4. Resize while visible, in steps like a drag.
  for (const w of [1000, 900, 1200, 1400]) { await setBounds({ ...base, width: w, height: 800 }); await sleep(120); }
  await verify(W, 'alt tab after a drag-resize of the window', 'scat-alt', 'alt');
  await clickTab(0);
  for (const w of [1000, 800, 1300]) { await setBounds({ ...base, width: w, height: 700 }); await sleep(120); }
  await verify(W, 'inline tab after a drag-resize of the window', 'scat-inline', 'inline');

  // 5. Switch back and forth quickly.
  for (let k = 0; k < 12; k++) { await clickTab(k % 2); await sleep(40); }
  await clickTab(0);
  await verify(W, 'inline tab after 12 quick switches', 'scat-inline', 'inline');
  await clickTab(1);
  await verify(W, 'alt tab after 12 quick switches', 'scat-alt', 'alt');

  // 6. The same terminal moves between surfaces: right panel -> drawer (its own shell) and back is a different terminal,
  //    so move the drawer's terminal into the panel (⤢) and check it fits its new home.
  await act(W, 'a.toggleDrawer()');
  const drawerId = await until('drawer terminal', () => st(W, `s.drawerTerminals[${JSON.stringify(project.id)}] ?? null`));
  await until('drawer terminal attached', async () => (await inspect(W, drawerId))?.attached);
  await typeInto(drawerId, `exec ${JSON.stringify(process.execPath)} ${JSON.stringify(TUI)} --alt\r`);
  await verify(W, 'drawer: alt-screen TUI whole, xterm == PTY size', drawerId, 'alt');
  await act(W, 'a.moveDrawerToPanel()');
  await sleep(300); await clickTab(2);
  await until('moved terminal attached', async () => (await inspect(W, drawerId))?.attached);
  await verify(W, 'drawer terminal moved to the right panel: whole, xterm == PTY size', drawerId, 'alt');
  await setBounds({ ...base, width: 900, height: 650 }); await sleep(400);
  await verify(W, 'moved terminal after the window shrank', drawerId, 'alt');

  // 7. Redraw terminal: a misdrawn screen (junk over the frame) is repainted by the TUI itself (SIGWINCH at an unchanged size).
  // IDX-1433: below the side-by-side width the panel is closed by the shrink in step 6 and stays closed; step 7 needs the alt tab on screen, so restore the size and reopen the Terminal pane.
  await setBounds(base); await sleep(500);
  await W.eval(`window.__idxTest.setState({ rightPanel: { open: true, tab: 'terminal' } })`); await sleep(400);
  await clickTab(1);
  await until('alt tab in front', async () => (await inspect(W, 'scat-alt'))?.attached);
  await typeInto('scat-alt', 'x');
  const junk = await until('junk on screen', async () => (await inspect(W, 'scat-alt'))?.lines.some((l) => l.includes('#####')));
  // a TUI does not heal itself: the junk stays
  check('a misdrawn screen is not whole (the premise of the redraw check)', junk && await hold('junk stays', async () => screenProblems(await inspect(W, 'scat-alt'), 'alt') !== '', 800));
  const before = await inspect(W, 'scat-alt');
  const n = await redraws();
  check('Redraw terminal (⌘K command) reaches the terminals on screen', n >= 1, { redrawn: n });
  // IDX-491 saw this fail on a loaded Mac and gave it more time; IDX-733 found why: the narrow size and the real one reached the
  // program in one host tick, so it read an unchanged size and never repainted (the junk on row 8 stays, however long the wait).
  // The budget only absorbs a slow machine; the busy-host case below proves the order.
  await verify(W, 'after Redraw terminal: the TUI repainted itself, whole', 'scat-alt', 'alt', 20000);
  const after = await inspect(W, 'scat-alt');
  check('Redraw terminal keeps the size (xterm == PTY) and the alternate screen', after.cols === before.cols && after.rows === before.rows && after.hostCols === after.cols && after.alt, { before: [before.cols, before.rows], after: [after.cols, after.rows] });

  // 8. IDX-733: Redraw pressed while the program is slow to look at its size (stopped for 400 ms, as a busy TUI on a loaded Mac
  //    is): a Node TUI reads the size when its SIGWINCH handler finally runs and repaints only if it changed. Narrow-and-back sent
  //    at once is over by then (measured: no repaint, the junk stays); the width must come back only after the program answered.
  await typeInto('scat-alt', 'x');
  await until('junk on screen again', async () => (await inspect(W, 'scat-alt'))?.lines.some((l) => l.includes('#####')));
  const tuiPid = Number(readFileSync(ALT_PID, 'utf8'));
  let slow = 0;
  process.kill(tuiPid, 'SIGSTOP');
  try { slow = await redraws(); await sleep(400); } finally { process.kill(tuiPid, 'SIGCONT'); }
  await until('slow redraw counted', () => (slow >= 1 ? true : null), 1000);
  check('Redraw terminal with a slow program reaches the terminal on screen', slow >= 1, { redrawn: slow });
  await verify(W, 'after Redraw terminal with a slow program: the TUI repainted itself, whole', 'scat-alt', 'alt', 20000);
  const afterSlow = await inspect(W, 'scat-alt');
  check('Redraw terminal with a slow program keeps the size (xterm == PTY)', afterSlow.cols === before.cols && afterSlow.rows === before.rows && afterSlow.hostCols === afterSlow.cols && afterSlow.hostRows === afterSlow.rows, { after: [afterSlow.cols, afterSlow.rows], host: [afterSlow.hostCols, afterSlow.hostRows] });
  if (ghost) log('--ghost: inline TUI without clear-on-resize left ghosts by design; not asserted');
} catch (err) {
  console.error(err);
  check('the run completed', false, String(err?.message ?? err).slice(0, 300));
} finally {
  // Descendants of this app only. killLeftovers also matches every node-pty helper of this checkout, so a
  // neighbour suite running beside this one used to be killed and counted as a leak.
  const psRows = () => execFileSync('ps', ['-axo', 'pid=,ppid=,command='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\n').map((l) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l)).filter(Boolean)
    .map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]), command: m[3] }));
  const descendants = (root) => {
    const kids = new Map();
    for (const r of psRows()) { const list = kids.get(r.ppid) ?? []; list.push(r); kids.set(r.ppid, list); }
    const out = [];
    const walk = (pid) => { for (const c of kids.get(pid) ?? []) { out.push(c); walk(c.pid); } };
    walk(root);
    return out;
  };
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
  const ours = (r) => r.command.includes(DIR) || r.command.includes('node-pty') || r.command.includes('fake-tui');
  const mine = new Set();
  if (run?.app?.pid) for (const r of descendants(run.app.pid)) if (ours(r)) mine.add(r.pid);
  for (const r of psRows()) if (r.command.includes(DIR) && r.pid !== process.pid) mine.add(r.pid);
  await teardown();
  await until('this run\'s processes exit', () => ([...mine].every((pid) => !alive(pid)) ? true : null), 8000).catch(() => null);
  const left = [...mine].filter((pid) => alive(pid));
  for (const pid of left) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
  const names = new Map(psRows().map((r) => [r.pid, r.command]));
  check('teardown: no process of this run outlives it', left.length === 0, left.map((pid) => (names.get(pid) ?? String(pid)).slice(0, 80)));
  const failed = list.filter((r) => !r.ok);
  log(`${list.length - failed.length}/${list.length} checks passed`);
  process.exitCode = failed.length === 0 ? 0 : 1;
}

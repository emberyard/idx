#!/usr/bin/env node
// IDX-462 terminal recovery check: a stale terminal surface repairs itself. A hidden scratch IDX Dev (CDP only) replays a real
// recorded `grok` TUI session into a terminal tab, then forces the renderer stale in the ways a busy Mac does:
//   WEBGL_lose_context on the terminal's canvas (xterm's own context-loss path, ~3 s later), the same loss followed at once by
//   a window focus (the probe sees gl.isContextLost() and rebuilds before xterm reports anything), Redraw terminal (toolbar
//   button, replaces the WebGL canvas), window focus / page visible / switching tabs (repaint triggers).
// After each: the screen read from xterm's buffer is unchanged, the renderer is WebGL again with a live context.
//   node scripts/live/terminal-recovery-test.mjs     (run it through scripts/live/live-lock.sh)
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, hostRpc, killLeftovers, launch, log, rendererFor, results, sleep, until, livePorts } from './lib.mjs';

const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-termrec-')));
const PORTS = await livePorts(['cdp', 'inspector']);
const REPLAY = join(ROOT, 'scripts/live/fake-tui-replay.mjs');
const { list, check } = results();
const act = (c, expr) => c.eval(`(async () => { const a = window.__idxTest.actions; const s = window.__idxTest.getState(); return ${expr}; })()`);
const inspect = (c, id) => c.eval(`window.__idxTerm.inspect(${JSON.stringify(id)})`);
const ready = (c) => until('window ready', () => c.eval(`!!window.__idxTest && !!window.__idxTerm && !!document.querySelector("[data-placement], [data-home-page], [data-projects-page], [data-new-chat-page]") && !document.querySelector("[aria-label^=Starting]")`), 60000);

/** The WebGL canvas of a terminal: marks it so a later look can tell whether it was replaced, and reports its context. */
const glState = (c, id, mark) => c.eval(`(() => {
  const v = document.querySelector('[data-terminal-id=${JSON.stringify(id)}]'); if (!v) return { canvases: -1 };
  const out = { canvases: 0, webgl: 0, lost: 0, marked: 0 };
  for (const cv of v.querySelectorAll('canvas')) {
    out.canvases++;
    let gl = null; try { gl = cv.getContext('webgl2'); } catch { /* 2d */ }
    if (!gl) continue;
    out.webgl++; if (gl.isContextLost()) out.lost++;
    ${mark ? "cv.dataset.idxMark = 'old';" : ''}
    if (cv.dataset.idxMark === 'old') out.marked++;
  }
  return out;
})()`);
const loseContext = (c, id) => c.eval(`(() => {
  const v = document.querySelector('[data-terminal-id=${JSON.stringify(id)}]'); let n = 0;
  for (const cv of v.querySelectorAll('canvas')) { const gl = cv.getContext('webgl2'); const x = gl?.getExtension('WEBGL_lose_context'); if (x) { x.loseContext(); n++; } }
  return n;
})()`);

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

  const addTab = async (id, cmd) => {
    await host.call('terminal.open', { terminalId: id, projectId: project.id, cwd: path, cols: 80, rows: 24 });
    await host.call('terminal.write', { terminalId: id, data: `exec ${cmd}\r` });
    await sleep(300);
    await W.eval(`window.__idxTest.setState((s) => ({ terminals: { ...s.terminals, [${JSON.stringify(project.id)}]: [...(s.terminals[${JSON.stringify(project.id)}] ?? []), { id: ${JSON.stringify(id)} }] }, rightPanel: { open: true, tab: 'terminal' } }))`);
  };
  const clickTab = (n) => W.eval(`(() => { const t = document.querySelectorAll('[role=tablist][aria-label=Terminals] [role=tab]')[${n}]; t?.click(); return !!t; })()`);
  const screen = async (id) => (await inspect(W, id))?.lines.join('\n') ?? '';
  const ID = 'rec-grok';

  await addTab(ID, `${JSON.stringify(process.execPath)} ${JSON.stringify(REPLAY)}`);
  await addTab('rec-other', `${JSON.stringify(process.execPath)} ${JSON.stringify(REPLAY)}`);
  await clickTab(0);
  const shown = await until('recorded session on screen', async () => { const i = await inspect(W, ID); return i?.attached && i.alt && i.lines.some((l) => l.includes('Hi there, friend.')) ? i : null; }, 30000);
  check('recorded grok session replays into xterm: alternate screen, answer text, prompt box', shown.alt && shown.lines.some((l) => l.includes('╭')) && shown.lines.some((l) => l.includes('Hi there, friend.')));
  const baseline = await screen(ID);
  const gl0 = await glState(W, ID, true);
  check('the terminal renders with WebGL (precondition for the loss checks)', shown.renderer === 'webgl' && gl0.webgl >= 1 && gl0.lost === 0, { renderer: shown.renderer, gl: gl0 });
  const back = async (name, minRebuilds) => {
    const i = await until(`${name}: WebGL back`, async () => { const x = await inspect(W, ID); const g = await glState(W, ID); return x && x.renderer === 'webgl' && !x.rendererLost && x.rebuilds >= minRebuilds && g.webgl >= 1 && g.lost === 0 ? { x, g } : null; }, 20000, 300);
    check(`${name}: new WebGL context live, renderer healthy`, i.x.renderer === 'webgl' && !i.x.rendererLost && i.x.rebuilds >= minRebuilds && i.g.webgl >= 1 && i.g.lost === 0, { rebuilds: i.x.rebuilds, gl: i.g });
    check(`${name}: screen unchanged`, (await screen(ID)) === baseline);
    return i;
  };

  // 1. Context lost, then a window focus right away: the probe sees isContextLost() and the repaint builds a new renderer.
  const n1 = await loseContext(W, ID);
  check('forced a WebGL context loss on the terminal canvas', n1 >= 1, { canvases: n1 });
  await W.eval(`window.dispatchEvent(new Event('focus'))`);
  const a = await back('context lost + window focus', 1);

  // 2. Context lost and nothing else: xterm reports it after its own restore timeout; the loader builds a new renderer.
  const r0 = a.x.rebuilds;
  await loseContext(W, ID);
  await back('context lost, xterm reports it', r0 + 1);

  // 3. Redraw terminal (toolbar button): a new WebGL canvas replaces the old one, the screen stays.
  await glState(W, ID, true);
  const before = await inspect(W, ID);
  const clicked = await W.eval(`(() => { const b = document.querySelector('[data-testid=terminal-toolbar] [data-testid=terminal-redraw-button]'); b?.click(); return !!b; })()`);
  check('the terminal tab row has a Redraw button (#1142: toolbar sits in the tab row, for the selected tab)', clicked);
  const after = await until('redraw rebuilt the renderer', async () => { const x = await inspect(W, ID); return x.rebuilds > before.rebuilds && x.lastRepaint === 'manual' ? x : null; }, 10000);
  const g3 = await glState(W, ID);
  check('Redraw terminal: WebGL canvas replaced by a new one, context live', g3.marked === 0 && g3.webgl >= 1 && g3.lost === 0, { gl: g3, rebuilds: after.rebuilds });
  check('Redraw terminal: screen unchanged, same alternate screen', (await screen(ID)) === baseline && after.alt);
  const palette = await W.eval(`window.__idxTerm.redrawVisible()`);
  check('Redraw terminal (⌘K command path) reaches the terminals on screen', palette >= 1, { redrawn: palette });

  // 4. Repaint triggers: window focus, page visible again, switching to another tab and back.
  const c0 = (await inspect(W, ID)).repaints;
  await W.eval(`window.dispatchEvent(new Event('focus'))`);
  await until('focus repainted', async () => (await inspect(W, ID)).lastRepaint === 'focus', 5000, 100);
  await W.eval(`document.dispatchEvent(new Event('visibilitychange'))`);
  await sleep(400);
  await clickTab(1); await sleep(400); await clickTab(0);
  const sw = await until('switch back repainted', async () => { const x = await inspect(W, ID); return x.attached && x.repaints >= c0 + 2 && ['attach', 'shown'].includes(x.lastRepaint) ? x : null; }, 10000); // IDX-569: coming back repaints twice, 'attach' and 'shown', in either order; the last one standing is not the test
  check('focus, page visible and tab switch each repaint the terminal', sw.repaints >= c0 + 2, { before: c0, after: sw.repaints });
  check('screen unchanged after all triggers', (await screen(ID)) === baseline);
} catch (err) {
  console.error(err);
  check('the run completed', false, String(err?.message ?? err).slice(0, 300));
} finally {
  await teardown();
  const left = killLeftovers(DIR);
  check('teardown: no process of this run outlives it', left.length === 0, left.map((r) => r.command.slice(0, 80)));
  const failed = list.filter((r) => !r.ok);
  log(`${list.length - failed.length}/${list.length} checks passed`);
  process.exitCode = failed.length === 0 ? 0 : 1;
}

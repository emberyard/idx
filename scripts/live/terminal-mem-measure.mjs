#!/usr/bin/env node
// ticket 316 measurement (live, hidden scratch IDX Dev, CDP only): memory per terminal tab, full of output, at each scrollback setting.
//   node scripts/live/terminal-mem-measure.mjs <scrollback> [counts=1,5,20]   -> prints JSON; renderer private memory and host RSS deltas.
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { ROOT, hold, hostRpc, launch, log, rendererFor, sleep, until, livePorts } from './lib.mjs';

const SCROLL = Number(process.argv[2] ?? 5000);
const COUNTS = (process.argv[3] ?? '1,5,20').split(',').map(Number);
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-termmem-')));
const PORTS = await livePorts(['cdp', 'inspector']);
const CLI = join(ROOT, 'scripts/live/fake-copy-output.mjs');
const act = (c, expr) => c.eval(`(async () => { const a = window.__idxTest.actions; const s = window.__idxTest.getState(); return ${expr}; })()`);
let run, W;
const out = { scrollback: SCROLL, points: [] };
try {
  run = await launch(DIR, PORTS, {});
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  W = await rendererFor(PORTS, first.id);
  await until('ready', () => W.eval(`!!window.__idxTest && !!window.__idxTerm`), 30000);
  await W.eval(`localStorage.setItem('idx.prefs', JSON.stringify({ terminalScrollback: ${SCROLL} })); location.reload(); true`).catch(() => {});
  await until('page target back', async () => {
    const list = await (await fetch(`http://127.0.0.1:${PORTS.cdp}/json`)).json();
    return list.some((t) => t.type === 'page') ? true : null;
  }, 15000);
  W = await rendererFor(PORTS, first.id);
  await until('ready2', () => W.eval(`!!window.__idxTest && !!window.__idxTerm && !!document.querySelector('[data-placement], [data-home-page], [data-projects-page], [data-new-chat-page]')`), 30000);
  const host = await hostRpc(DIR);
  const path = join(DIR, 'projects', 'alpha'); mkdirSync(path, { recursive: true });
  const project = await host.call('project.create', { path });
  await act(W, `a.openProject(${JSON.stringify(project.id)})`);
  const mem = async () => {
    const m = await run.main.eval('__idxWindows.metrics()');
    const kb = (t) => m.filter((x) => x.type === t).reduce((a, x) => a + (x.privateKb ?? x.workingSetKb), 0);
    return { rendererMb: Math.round(kb('Tab') / 1024), gpuMb: Math.round(kb('GPU') / 1024), allMb: Math.round(m.reduce((a, x) => a + (x.privateKb ?? x.workingSetKb), 0) / 1024) };
  };
  out.base = await mem();
  let n = 0;
  for (const target of COUNTS) {
    while (n < target) {
      const id = `mem-${n++}`;
      const launchSpec = { type: 'command', file: process.execPath, args: [CLI, '--flood'] };
      await host.call('terminal.open', { terminalId: id, projectId: project.id, cwd: path, cols: 80, rows: 24, launch: launchSpec, scrollbackLines: SCROLL });
      await W.eval(`window.__idxTest.setState((s) => ({ terminals: { ...s.terminals, [${JSON.stringify(project.id)}]: [...(s.terminals[${JSON.stringify(project.id)}] ?? []), { id: ${JSON.stringify(id)}, launch: ${JSON.stringify(launchSpec)} }] }, rightPanel: { open: true, tab: 'terminal' } }))`);
      await until(`tab ${id} full`, async () => (await W.eval(`window.__idxTerm.inspect(${JSON.stringify(id)})`))?.lines.some((l) => l.includes('flood end')), 60000);
    }
    await hold('tabs stay open before the memory sample', async () => (await W.eval(`Object.values(window.__idxTest.getState().terminals ?? {}).flat().length`)) === n, 3000);
    out.points.push({ tabs: n, ...(await mem()) });
  }
  host.close();
} catch (e) { log('ERROR', e.stack ?? e); out.error = String(e.message ?? e); }
finally { W?.close(); await run?.close().catch(() => {}); }
console.log('RESULT ' + JSON.stringify(out));

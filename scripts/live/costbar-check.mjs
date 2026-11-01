#!/usr/bin/env node
// IDX-626 cost bar. Hidden scratch app, fake driver, no real CLI, no spend.
//   pnpm build && scripts/live/live-lock.sh costbar pnpm live:costbar [outDir]
// Off: no bar. On with an empty ledger: "Not reported" and no dollar. After a CLI-reported row is in the ledger: this chat and today
// show that figure, labelled an estimate. An estimated row is not added into the dollar.
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hostRpc, launch, livePorts, openProject, rendererFor, results, sleep, until } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-costbar-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-costbar-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();
const LAB = 'usage.cost-bar';
let run;
try {
  run = await launch(DIR, PORTS);
  const host = await hostRpc(DIR);
  const proj = await host.call('project.createSandbox', { asProject: true, name: 'cost bar' });
  const session = await host.call('session.create', { projectId: proj.id, kind: 'claude', title: 'Cost bar chat', deferStart: true });
  const row = (await host.call('labs.get', {})).features.find((f) => f.id === LAB);
  check('Cost bar ships on', row?.ships === 'on' && row?.name === 'Cost bar', row);
  await host.call('labs.set', { id: LAB, state: 'off' });
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const C = await rendererFor(PORTS, first.id);
  await until('window ready', () => C.eval('!!window.__idxTest'), 30000);
  await openProject(C, proj.id);
  await C.eval(`window.__idxTest.actions.showChat(${JSON.stringify(session.id)})`);
  await sleep(400);
  check('off: no cost bar', (await C.eval(`document.querySelector('[data-testid=cost-bar]')`)) === null);
  await host.call('labs.set', { id: LAB, state: 'on' });
  const empty = await until('empty bar', () => C.eval(`document.querySelector('[data-testid=cost-bar]')?.innerText ?? null`), 8000).catch(() => null);
  check('on, nothing reported: Not reported and no dollar', typeof empty === 'string' && /Not reported/.test(empty) && !/\$/.test(empty), empty);
  host.close();
  await run.close();
  run = undefined;
  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const now = Date.now();
  const day = new Date(now).toLocaleDateString('en-CA');
  const ins = db.prepare(`INSERT INTO usage_events (id, kind, ts, day, origin, cost_usd, cost_source, session_id, in_total, out)
    VALUES (?, 'turn', ?, ?, 'chat', ?, ?, ?, ?, ?)`);
  ins.run(`turn:cli-${now}`, now, day, 1.25, 'cli', session.id, 1000, 50);
  ins.run(`turn:est-${now}`, now, day, 99, 'estimated', session.id, 1, 1);
  db.close();
  run = await launch(DIR, PORTS);
  const host2 = await hostRpc(DIR);
  await host2.call('labs.set', { id: LAB, state: 'on' });
  const first2 = await until('window again', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const C2 = await rendererFor(PORTS, first2.id);
  await until('ready again', () => C2.eval('!!window.__idxTest'), 30000);
  await openProject(C2, proj.id);
  await C2.eval(`window.__idxTest.actions.showChat(${JSON.stringify(session.id)})`);
  const shown = await until('priced bar', () => C2.eval(`(() => { const n = document.querySelector('[data-testid=cost-bar]'); return n && /\\$1\\.25/.test(n.innerText) ? n.innerText : null; })()`), 20000).catch(() => null);
  check('CLI cost shows as $1.25 and the $99 estimate is not added', typeof shown === 'string' && shown.includes('$1.25') && !shown.includes('99') && /estimate/i.test(shown), shown);
  const shot = await C2.send('Page.captureScreenshot', { format: 'jpeg', quality: 70 });
  (await import('node:fs')).writeFileSync(join(OUT, 'cost-bar.jpg'), Buffer.from(shot.data, 'base64'));
  host2.close();
} catch (err) {
  check('harness', false, String(err?.stack ?? err));
} finally {
  if (run) await run.close();
}
const passed = list.filter((r) => r.ok).length;
console.log(`${passed}/${list.length} passed — ${OUT}`);
process.exit(passed === list.length && list.length > 0 ? 0 : 1);

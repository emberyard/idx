#!/usr/bin/env node
// IDX-626 cost bar. Hidden scratch app, fake driver, no real CLI, no spend.
//   pnpm build && scripts/live/live-lock.sh costbar pnpm live:costbar [outDir]
// IDX-790: the composer cost line is gone (the same dollars live on the usage ledger). labs.set off does not bring it back.
// The ledger still reports the CLI dollar and does not add an estimated row.
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hold, hostRpc, launch, livePorts, openProject, rendererFor, results, sleep, until } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-costbar-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-costbar-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();
let run;
try {
  run = await launch(DIR, PORTS);
  const host = await hostRpc(DIR);
  const proj = await host.call('project.createSandbox', { asProject: true, name: 'cost bar' });
  const session = await host.call('session.create', { projectId: proj.id, kind: 'claude', title: 'Cost bar chat', deferStart: true });
  await host.call('labs.set', { id: 'usage.cost-bar', state: 'off' });
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const C = await rendererFor(PORTS, first.id);
  await until('window ready', () => C.eval('!!window.__idxTest'), 30000);
  await openProject(C, proj.id);
  await C.eval(`window.__idxTest.actions.showChat(${JSON.stringify(session.id)})`);
  await sleep(400);
  await sleep(600);
  const empty = await C.eval(`document.querySelector('[data-testid=cost-bar]')`);
  check('finished: the composer cost line stays gone after labs.set off', empty === null, empty);
  const above = await C.eval(`document.querySelector('form[aria-label=Composer]')?.innerText ?? ''`);
  check('nothing reported: the composer does not say Not reported or a dollar', !/Not reported/.test(above) && !/\$/.test(above), above.slice(0, 200));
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
  const first2 = await until('window again', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const C2 = await rendererFor(PORTS, first2.id);
  await until('ready again', () => C2.eval('!!window.__idxTest'), 30000);
  await openProject(C2, proj.id);
  await C2.eval(`window.__idxTest.actions.showChat(${JSON.stringify(session.id)})`);
  check('the composer cost line is still gone once the ledger has dollars', await hold('cost line stays gone', () => C2.eval(`document.querySelector('[data-testid=cost-bar]') === null`), 600));
  const priced = await host2.call('usage.costBar', { sessionId: session.id });
  check('CLI cost is $1.25 and the $99 estimate is not added', priced.chatUsd === 1.25 && priced.dayUsd === 1.25 && priced.chatUnpriced >= 1 && !JSON.stringify(priced).includes('99'), priced);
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

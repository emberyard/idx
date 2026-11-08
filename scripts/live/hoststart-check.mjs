#!/usr/bin/env node
// Host start is all-or-degraded, never half (IDX-550): live, hidden, scratch IDX Dev with the FAKE driver (no CLI runs; HOME and PATH are scratch).
//   pnpm build && scripts/live/live-lock.sh hoststart pnpm live:hoststart [outDir]
// Damage is done to the SCRATCH database only:
//   A. a windows row with unreadable JSON, a wrong-shaped one, and a bad popped-out view row, beside the good window: the app comes up, the host
//      says ready and answers window.list with the good window only, the bad rows are skipped and noted under Diagnostics (errors.jsonl, kind row),
//      their raw values are still in the database, and no Recovery screen or dialog appears.
//   B. the ONLY window row is unreadable: the app still opens a fresh window (Home) instead of nothing, with the same quiet record.
//   C. a host that never says ready (a stand-in node that prints a line and sleeps): after the wait, the Recovery screen (kind host-silent) shows the
//      reason, the host's last output, Retry / Open data folder / Copy details / Quit, in both themes; with the stand-in fixed, Retry brings the app up
//      and the sleeping stand-in is gone.
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Cdp, ROOT, hostRpc, launch, log, livePorts, rendererFor, results, settled, until } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-hoststart-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-hoststart-scratch-')));
const DATA = join(DIR, 'data');
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();
const Database = createRequire(join(ROOT, 'apps/host/package.json'))('better-sqlite3');
const sqlite = (fn) => { const db = new Database(join(DATA, 'idx.db')); try { return fn(db); } finally { db.close(); } };

let run; let host; let M; let closed = false;
const open = async (env = {}, { withHost = true } = {}) => {
  run = await launch(DIR, PORTS, env);
  closed = false;
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0], 60000);
  M = await rendererFor(PORTS, first.id);
  if (withHost) { host = await hostRpc(DIR); await until('window ready', () => M.eval(`!!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`), 40000); }
  return first;
};
const quit = async () => { try { host?.close(); } catch { /* gone */ } host = undefined; try { M?.close(); } catch { /* gone */ } if (run && !closed) { closed = true; await run.close().catch(() => {}); await settled(run); } };
const errorsFile = () => join(DATA, 'diagnostics', 'errors.jsonl');
const rowRecords = () => (existsSync(errorsFile()) ? readFileSync(errorsFile(), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.kind === 'row') : []);
const shots = async (name) => {
  await M.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  for (const theme of ['light', 'dark']) {
    await M.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
    await M.eval(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`);
    await until(`${name} ${theme}`, () => M.eval(`document.documentElement.dataset.theme === ${JSON.stringify(theme)} && innerWidth === 1440 ? true : null`), 5000);
    await M.shot(join(OUT, `${name}-${theme}.png`));
  }
};

try {
  // ---------- A. bad rows beside a good window ----------
  const first = await open();
  const proj = join(DIR, 'proj');
  mkdirSync(proj);
  await host.call('project.create', { path: proj });
  const goodId = first.id;
  await until('window row saved', () => { try { return sqlite((db) => db.prepare('SELECT id FROM windows WHERE id = ?').get(goodId)) ? true : null; } catch { return null; } }, 8000);
  await quit();
  sqlite((db) => {
    const ins = db.prepare('INSERT INTO windows (id, bounds, project_ids, active_project_id, layout, updated_at) VALUES (?, ?, ?, ?, ?, 1)');
    ins.run('bad-json', '{oops this is not json', '[]', null, '{}');
    ins.run('bad-shape', '"a string, not bounds"', '{"not":"a list"}', null, '{}');
    db.prepare("INSERT INTO views (id, kind, project_id, ref, target_key, window_id, home_window_id, created_at) VALUES ('bad-view', 'session', 'p1', '{nope', 'session:bad', 'bad-json', NULL, 2)").run();
  });
  const rawBefore = sqlite((db) => db.prepare("SELECT bounds FROM windows WHERE id = 'bad-json'").get().bounds);
  const second = await open();
  const ping = await host.call('host.ping', {}).catch((e) => String(e));
  const wl = await host.call('window.list', {});
  check('A. the host is up and answers (it said ready; the app is not stuck on a service that never came)', !!ping && typeof ping !== 'string', ping);
  check('A. window.list answers with the good window only (the two bad rows are skipped)', wl.some((w) => w.id === goodId) && !wl.some((w) => w.id.startsWith('bad-')), wl.map((w) => w.id));
  check('A. view.list answers (the bad view row is skipped)', Array.isArray(await host.call('view.list', {})));
  check('A. the app restored its window', second.id === goodId, { first: goodId, now: second.id });
  const recs = rowRecords();
  check('A. each skipped row is noted quietly under Diagnostics (kind row, table and id)', ['bad-json', 'bad-shape', 'bad-view'].every((id) => recs.some((r) => r.message.includes(id))), recs.map((r) => r.message));
  check('A. no Recovery screen and no native dialog', !(await M.eval(`!!document.querySelector('[data-testid=recovery]')`)) && (await run.screenGuard()).allDialogs.length === 0, (await run.screenGuard()).allDialogs);
  check('A. the raw value of the bad row is untouched in the database', sqlite((db) => db.prepare("SELECT bounds FROM windows WHERE id = 'bad-json'").get().bounds) === rawBefore, rawBefore);
  const hostLog = existsSync(join(DATA, 'logs', 'host.jsonl')) ? readFileSync(join(DATA, 'logs', 'host.jsonl'), 'utf8') : '';
  check('A. the host log says which rows it skipped', /skipped unreadable windows row bad-json/.test(hostLog), hostLog.split('\n').filter((l) => /skipped unreadable/.test(l)).slice(0, 3));
  await quit();

  // ---------- B. the only window row is unreadable ----------
  sqlite((db) => { db.prepare('DELETE FROM windows').run(); db.prepare("INSERT INTO windows (id, bounds, project_ids, active_project_id, layout, updated_at) VALUES ('only-bad', '{broken', '[]', NULL, '{}', 1)").run(); db.prepare('DELETE FROM views').run(); });
  const third = await open();
  const wl2 = await host.call('window.list', {});
  check('B. with the only window row unreadable the app still opens a fresh window (not nothing)', !!third.id && third.id !== 'only-bad', { opened: third.id });
  check('B. window.list lists no bad row', !wl2.some((w) => w.id === 'only-bad'), wl2.map((w) => w.id));
  check('B. the unreadable row is noted under Diagnostics', rowRecords().some((r) => r.message.includes('only-bad')), rowRecords().length);
  await quit();

  // ---------- C. a host that never says ready ----------
  const WRAP = join(DIR, 'silent-node.sh');
  const MODE = join(DIR, 'silent-mode');
  const SPAWNS = join(DIR, 'wrapper-spawns.log');
  writeFileSync(MODE, 'silent');
  writeFileSync(SPAWNS, '');
  writeFileSync(WRAP, `#!/bin/sh\necho "spawn $$" >> ${JSON.stringify(SPAWNS)}\nif [ -f ${JSON.stringify(MODE)} ]; then\n  echo "fake host: opening the database..."\n  echo "fake host: restoring windows... (stuck here)"\n  exec sleep 613\nfi\nexec ${JSON.stringify(process.execPath)} "$@"\n`);
  chmodSync(WRAP, 0o755);
  await open({ IDX_HOST_NODE: WRAP, IDX_HOST_FIRST_READY_MS: '4000' }, { withHost: false });
  await until('host-silent Recovery screen', () => M.eval(`document.querySelector('[data-testid=recovery]')?.dataset.kind === 'host-silent'`), 40000);
  const rec = await M.eval(`(() => { const r = document.querySelector('[data-testid=recovery]'); return { title: r.querySelector('[data-testid=recovery-title]')?.innerText, reason: r.querySelector('[data-testid=recovery-reason]')?.innerText, details: r.querySelector('[data-testid=recovery-message]')?.textContent, buttons: [...r.querySelectorAll('button')].map((b) => b.innerText.trim()) }; })()`);
  check('C. the Recovery screen says the service did not start, in plain words', /did not start/.test(rec.title) && /never said it was ready/.test(rec.reason), rec);
  check('C. ...with the host\'s last output in Details', /restoring windows\.\.\. \(stuck here\)/.test(rec.details), rec.details);
  check('C. ...and Retry, Open data folder, Copy details, Quit (no database exits)', ['Retry', 'Open data folder', 'Copy details', 'Quit'].every((t) => rec.buttons.includes(t)) && !rec.buttons.some((t) => /Restore|Start fresh/.test(t)), rec.buttons);
  check('C. no native dialog (the old bare dialog is gone)', (await run.screenGuard()).allDialogs.length === 0, (await run.screenGuard()).allDialogs);
  await shots('host-silent');
  const spawnsBefore = readFileSync(SPAWNS, 'utf8').split('\n').filter(Boolean).length;
  rmSync(MODE); // the stand-in is "fixed": it now runs the real host
  await M.eval(`[...document.querySelectorAll('[data-testid=recovery] button')].find((b) => b.innerText.trim() === 'Retry').click()`);
  host = await hostRpc(DIR);
  const up = await host.call('host.ping', {}).catch((e) => String(e));
  check('C. Retry started the host again and it answers', !!up && typeof up !== 'string', up);
  check('C. the stand-in was started exactly once more (Retry did not double-start)', readFileSync(SPAWNS, 'utf8').split('\n').filter(Boolean).length === spawnsBefore + 1, { before: spawnsBefore });
  const pages = async () => {
    const targets = (await (await fetch(`http://127.0.0.1:${PORTS.cdp}/json/list`)).json()).filter((t) => t.type === 'page' && !t.url.startsWith('devtools'));
    const out = [];
    for (const t of targets) { const c = await Cdp.open(t.webSocketDebuggerUrl); out.push(await c.eval(`({ recovery: !!document.querySelector('[data-testid=recovery]'), text: document.body.innerText.slice(0, 60) })`).catch((e) => String(e))); c.close(); }
    return out;
  };
  await until('app up after Retry', async () => (await pages()).some((p) => p.recovery === false), 30000).then(async () => check('C. the Recovery screen closed and the app is up (a window without the Recovery screen)', (await pages()).some((p) => p.recovery === false), await pages()), async (e) => check('C. the Recovery screen closed and the app is up', false, { err: String(e), pages: await pages(), windows: await run.main.eval('__idxWindows.list()') }));
  await quit();
  const sleepers = execFileSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\n').filter((l) => l.includes('sleep 613'));
  check('C. the sleeping stand-in is gone (nothing left running)', sleepers.length === 0, sleepers);
} catch (err) {
  check('the check ran to the end', false, String(err?.stack ?? err));
} finally {
  try { host?.close(); } catch { /* gone */ }
  if (run && !closed) { closed = true; await run.close().catch(() => {}); }
  writeFileSync(join(OUT, 'hoststart-results.json'), JSON.stringify(list, null, 2));
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? `PASS ${list.length} checks` : `FAIL ${failed.length} of ${list.length} checks`);
  if (failed.length > 0) process.exitCode = 1;
  rmSync(DIR, { recursive: true, force: true });
}

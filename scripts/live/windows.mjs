#!/usr/bin/env node
// Ticket 719: hidden scratch app. Two windows, a crash, both come back in place; Re-attach moves the project back.
//
//   pnpm build && pnpm live:windows
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hostRpc, killLeftovers, launch, livePorts, log, results, sleep, until } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-windows-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-windows-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();

const near = (a, b) => Math.abs(a.x - b.x) <= 8 && Math.abs(a.y - b.y) <= 8 && Math.abs(a.width - b.width) <= 8 && Math.abs(a.height - b.height) <= 8;

let run;
let host;
try {
  run = await launch(DIR, PORTS);
  host = await hostRpc(DIR);
  const mk = async (name) => {
    const path = join(DIR, 'projects', name);
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, 'README.md'), '# hi\n');
    return host.call('project.create', { path });
  };
  const a = await mk('alpha');
  const b = await mk('beta');
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  await run.main.eval(`__idxWindows.adopt(${JSON.stringify(first.id)}, ${JSON.stringify(a.id)})`);
  await run.main.eval(`__idxWindows.adopt(${JSON.stringify(first.id)}, ${JSON.stringify(b.id)})`);
  await until('both projects in the main window', async () => {
    const rows = await run.main.eval('__idxWindows.placement()');
    return rows.some((w) => w.projectIds.includes(a.id) && w.projectIds.includes(b.id));
  });
  const opened = await run.main.eval(`__idxWindows.place(${JSON.stringify(b.id)}, ${JSON.stringify(first.id)}, 'newWindow')`);
  check('the second project opened in its own window', opened && opened.here === false && opened.windowId && opened.windowId !== first.id, opened);
  const detachedId = opened.windowId;
  const displays = await run.main.eval('__idxWindows.displays()');
  const area = displays[0].workArea;
  const mainBounds = { x: area.x + 40, y: area.y + 40, width: 900, height: 640 };
  const detachedBounds = { x: area.x + 80, y: area.y + 90, width: 820, height: 600 };
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, ${JSON.stringify(mainBounds)})`);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(detachedId)}, ${JSON.stringify(detachedBounds)})`);
  await sleep(500);
  const before = await run.main.eval('__idxWindows.list()');
  const mainBefore = before.find((w) => w.id === first.id);
  const detachedBefore = before.find((w) => w.id === detachedId);
  check('one main and one detached window', mainBefore?.role === 'main' && detachedBefore?.role === 'detached', before);
  writeFileSync(join(OUT, 'before.json'), JSON.stringify(before, null, 2));

  await sleep(300);
  const hostPid = await run.main.eval('__idxWindows.hostPid()');
  host.close();
  try { process.kill(hostPid, 'SIGKILL'); } catch { /* gone */ }
  run.app.kill('SIGKILL');
  await sleep(800);
  run.dropAfterCrash();
  killLeftovers(DIR);
  rmSync(join(DIR, 'data', 'host.json'), { force: true });
  run = null;
  host = null;

  run = await launch(DIR, PORTS);
  host = await hostRpc(DIR);
  await until('two windows back', async () => (await run.main.eval('__idxWindows.list()')).length >= 2, 20000);
  const after = await run.main.eval('__idxWindows.list()');
  writeFileSync(join(OUT, 'after.json'), JSON.stringify(after, null, 2));
  const mainAfter = after.find((w) => w.role === 'main') ?? after.find((w) => w.id === first.id);
  const detachedAfter = after.find((w) => w.role === 'detached');
  check('the main window came back', !!mainAfter, after);
  check('the detached window came back', !!detachedAfter, after);
  check('the main window is in place', !!mainAfter && near(mainAfter.bounds, mainBounds), { want: mainBounds, got: mainAfter?.bounds });
  check('the detached window is in place', !!detachedAfter && near(detachedAfter.bounds, detachedBounds), { want: detachedBounds, got: detachedAfter?.bounds });
  const projects = await run.main.eval('__idxWindows.placement()');
  check('each window kept its project', projects.some((w) => w.id === mainAfter?.id && w.projectIds.includes(a.id)) && projects.some((w) => w.id === detachedAfter?.id && w.projectIds.includes(b.id)), projects);

  // A saved place no display can show is not where the window opens. The file is rewritten after the
  // process is gone: moving a live window that far can close it, which is a user close, not a restore.
  const offPid = await run.main.eval('__idxWindows.hostPid()');
  const detachedSavedId = detachedAfter.id;
  host.close();
  try { process.kill(offPid, 'SIGKILL'); } catch { /* gone */ }
  run.app.kill('SIGKILL');
  await sleep(800);
  run.dropAfterCrash();
  killLeftovers(DIR);
  const rosterPath = join(DIR, 'data', 'window-roster.json');
  const roster = JSON.parse(readFileSync(rosterPath, 'utf8'));
  const row = roster.find((w) => w.id === detachedSavedId);
  if (row) {
    row.bounds = { x: 20000, y: 20000, width: 800, height: 600 };
    row.displayId = null;
  }
  writeFileSync(rosterPath, JSON.stringify(roster));
  rmSync(join(DIR, 'data', 'host.json'), { force: true });
  run = null;

  run = await launch(DIR, PORTS);
  host = await hostRpc(DIR);
  await until('windows after the off-screen place', async () => {
    const rows = await run.main.eval('__idxWindows.list()');
    return rows.length >= 2 && rows.some((w) => w.role === 'detached');
  }, 20000);
  const displaysNow = await run.main.eval('__idxWindows.displays()');
  const back = await run.main.eval('__idxWindows.list()');
  const onScreen = (bounds) => displaysNow.some((d) => {
    const area = d.workArea;
    const x = Math.max(bounds.x, area.x);
    const y = Math.max(bounds.y, area.y);
    const right = Math.min(bounds.x + bounds.width, area.x + area.width);
    const bottom = Math.min(bounds.y + bounds.height, area.y + area.height);
    return right - x >= 100 && bottom - y >= 20;
  });
  check('no window opens off-screen', back.every((w) => onScreen(w.bounds)), { back, displaysNow });
  const detached = back.find((w) => w.role === 'detached');
  check('the detached window is still there to re-attach', !!detached, back);
  const moved = await run.main.eval(`__idxWindows.reattach(${JSON.stringify(b.id)})`);
  check('re-attach succeeded', moved?.ok === true, moved);
  await until('detached window closed', async () => (await run.main.eval('__idxWindows.list()')).every((w) => w.role !== 'detached'));
  const placement = await run.main.eval('__idxWindows.placement()');
  check('both projects are in the main window', placement.some((w) => w.projectIds.includes(a.id) && w.projectIds.includes(b.id)) && placement.filter((w) => w.projectIds.length > 0).length === 1, placement);
  log('windows ok');
  if (list.some((r) => !r.ok)) process.exitCode = 1;
} finally {
  try { host?.close(); } catch { /* closed */ }
  if (run) await run.close();
}

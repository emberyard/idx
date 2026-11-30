// Huge-project check (IDX-512). Host only (no Electron window, nothing on screen): a REAL host process started under
// `ulimit -n 256` (or --ulimit=N) (what a GUI app inherits from launchd) on a synthetic 55k-folder fixture in the OS temp dir, driven over its
// WebSocket like the Files panel does. NEVER touches a real project. Run:
//   pnpm build && scripts/live/live-lock.sh hugefiles pnpm live:hugefiles [--baseline /abs/path/to/old/apps/host/dist/main.js] [--folders=55000]
// Proves: the first tree arrives fast, the host answers pings the whole time, the watcher holds a handful of handles (not
// one per folder), the log has no EMFILE flood, opening folders still lists them and reports their changes, and the
// process is stopped by exact PID and the fixture removed afterwards. With --baseline it measures an older host the same way
// (that host has no files.watchDirs: it watches the whole tree) and only prints, without asserting.
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFixture, cleanFixture } from '../huge-fixture.mjs';
import { ROOT, hold, log, sleep, spawnHostToken, until } from './lib.mjs';
import { MARKER_ENV, TAG_ENV, runGuard } from './reaper.mjs';

const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
const baselineIdx = process.argv.indexOf('--baseline');
const baseline = baselineIdx > 0 ? process.argv[baselineIdx + 1] : null;
const folders = Number(arg('folders') ?? 55_000);
const ulimit = Number(arg('ulimit') ?? 256); // a smaller limit shows how the host behaves with fewer handles to spare
const hostMain = baseline ?? join(ROOT, 'apps/host/dist/main.js');
if (!existsSync(hostMain)) { console.error(`build the host first (pnpm build): ${hostMain} is missing`); process.exit(2); }

const run = mkdtempSync(join(tmpdir(), 'idx-512-run-'));
const dataDir = join(run, 'data'); mkdirSync(dataDir, { recursive: true }); mkdirSync(join(run, 'home'), { recursive: true });
let fixture = null, child = null, failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++; };
const hardCap = setTimeout(() => { console.error('FAIL hard time cap (5 min) hit'); cleanup().finally(() => process.exit(1)); }, 300_000);

async function cleanup() {
  clearTimeout(hardCap);
  if (child && child.exitCode === null && child.signalCode === null) {
    child.kill('SIGTERM'); // exact PID: sh exec'd node, so child.pid IS the host
    for (let i = 0; i < 30 && child.exitCode === null && child.signalCode === null; i++) await sleep(250);
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  }
  if (fixture) { try { cleanFixture(fixture.root); } catch (e) { console.error('fixture cleanup failed:', e.message, '- remove by hand:', fixture.root); } }
  rmSync(run, { recursive: true, force: true });
}

try {
  log(`creating ${folders}-folder fixture`);
  const t0 = Date.now();
  fixture = createFixture({ dirs: folders });
  log(`fixture ${fixture.root}: ${fixture.folders} folders in ${((Date.now() - t0) / 1000).toFixed(1)} s`);

  // IDX-491: like the app launcher: the host is tracked by exact pid and marked, so a throw, a signal or a SIGKILL of this harness (watchdog) still ends it.
  const guard = runGuard(run);
  const hostTok = spawnHostToken(); // IDX-1334: the full token is given on stdin, never read from host.json
  child = guard.track(spawn('/bin/sh', ['-c', `ulimit -n ${ulimit}; exec "$0" "$@"`, process.execPath, hostMain], {
    env: { ...hostTok.env, [MARKER_ENV]: guard.runId, ...(process.env[TAG_ENV] ? { [TAG_ENV]: process.env[TAG_ENV] } : {}), HOME: join(run, 'home'), PATH: '/usr/bin:/bin:/usr/sbin:/sbin', IDX_DATA_DIR: dataDir, IDX_PHONE_DEFAULT_OFF: '1', IDX_FAKE_DRIVER: '1', IDX_INSECURE_SECRETS: '1', IDX_BUILD_FLAVOR: 'dev' },
    stdio: ['pipe', 'pipe', 'pipe'],
  }), { detached: false });
  child.stdin.end(hostTok.stdin);
  let out = ''; child.stdout.on('data', (b) => { out += b; }); child.stderr.on('data', (b) => { out += b; });
  const lock = await until('host lockfile', () => { try { return JSON.parse(readFileSync(join(dataDir, 'host.json'), 'utf8')); } catch { return null; } }, 30_000);
  const ws = new WebSocket(`ws://127.0.0.1:${lock.port}/?token=${encodeURIComponent(hostTok.token)}`);
  await new Promise((r, j) => { ws.addEventListener('open', r); ws.addEventListener('error', j); });
  let n = 0; const wait = new Map(); const events = [];
  ws.addEventListener('message', (m) => {
    const d = JSON.parse(m.data);
    if (d.id && wait.has(d.id)) { wait.get(d.id)(d); wait.delete(d.id); } else if (d.method) events.push(d);
  });
  const call = (method, params = {}, ms = 90_000) => new Promise((r, j) => {
    const id = ++n; const t = setTimeout(() => { wait.delete(id); j(new Error(`${method} timed out after ${ms} ms`)); }, ms);
    wait.set(id, (d) => { clearTimeout(t); d.error ? j(new Error(`${method}: ${d.error.message}`)) : r(d.result); });
    ws.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
  });
  const fds = () => { try { return execFileSync('lsof', ['-p', String(child.pid)], { encoding: 'utf8' }).split('\n').length - 2; } catch { return -1; } };

  const proj = await call('project.create', { path: fixture.root, name: 'huge-fixture' });
  const root = fixture.root;

  // Ping the host every 250 ms for the whole run: a blocked event loop shows up as a gap (the desktop kills a host after 3 missed 5 s pings).
  let maxGap = 0, lastOk = Date.now(), stopPing = false;
  const pinger = (async () => { while (!stopPing) { try { await call('host.ping', {}, 30_000); } catch { /* counted as a gap */ } const now = Date.now(); maxGap = Math.max(maxGap, now - lastOk); lastOk = now; await sleep(250); } })();

  // What the Files panel does on open: watch + list the root, together.
  const tOpen = Date.now();
  const watchP = call('files.watch', { root, on: true, owner: 'check' }, 60_000).then((r) => ({ r, ms: Date.now() - tOpen })).catch((e) => ({ r: e.message, ms: Date.now() - tOpen, timedOut: true }));
  const tree = await call('files.tree', { root }, 120_000).catch((e) => ({ entries: [], truncated: false, error: e.message }));
  const treeMs = Date.now() - tOpen;
  if (tree.error) log(`files.tree FAILED after ${treeMs} ms: ${tree.error}`);
  const w = await watchP;
  log(`first tree ${treeMs} ms (${tree.entries.length} entries, truncated=${tree.truncated}); files.watch ${w.ms} ms ${JSON.stringify(w.r)}`);
  const fdsAfterOpen = fds();

  // Open three folders: list them and (new hosts) tell the host which are open.
  const open = ['top000', 'top000/mid000', 'top001'];
  let state = null;
  if (!baseline) state = await call('files.watchDirs', { root, owner: 'check', dirs: open });
  const lists = await Promise.all(open.map((d) => call('files.tree', { root, dir: d }, 120_000).catch((e) => ({ entries: [], error: e.message }))));
  const flat = await call('files.tree', { root, dir: 'flat' }, 120_000).catch((e) => ({ entries: [], truncated: false, error: e.message }));
  const listErrors = [...lists, flat].map((l) => l.error).filter(Boolean);
  if (listErrors.length) log(`folder listings FAILED: ${[...new Set(listErrors)].join(' | ')}`);
  log(`opened ${open.length} folders; flat folder listed ${flat.entries.length} entries (truncated=${flat.truncated}, limit=${flat.limit ?? '-'})`);
  const fdsOpen = fds();

  // A change inside an open folder must be reported (new host). macOS can deliver events late for a folder tree created seconds ago
  // (fseventsd is still chewing through the fixture's 75k creations), so poll up to 45 s and report the delay.
  let changeMs = null;
  if (!baseline) {
    const tChange = Date.now();
    for (let i = 0; i < 180 && changeMs === null; i++) {
      writeFileSync(join(root, 'top000', 'mid000', `new${i}.txt`), 'x'); await sleep(250);
      if (events.some((e) => e.method === 'files.changed' && e.params.changes.some((c) => c.path.startsWith('top000/mid000/')))) changeMs = Date.now() - tChange;
    }
    log(changeMs === null ? 'no change event within 45 s' : `change event after ${changeMs} ms`);
  }
  // Open far more folders than the budget (a user pressing Expand all on a huge tree): the host must not exceed its handles, must say
  // 'fallback' once, and must keep listing.
  const many = [];
  for (let t = 0; many.length < 250; t++) for (let m = 0; m < 100 && many.length < 250; m++) many.push(`top${String(t).padStart(3, '0')}/mid${String(m).padStart(3, '0')}`);
  let manyState = null;
  const evBefore = events.length;
  if (!baseline) manyState = await call('files.watchDirs', { root, owner: 'check', dirs: many });
  await sleep(500);
  const fallbackEvents = events.slice(evBefore).filter((e) => e.method === 'files.changed' && e.params.fallback);
  const fdsMany = fds();
  const afterMany = await call('files.tree', { root, dir: 'top005' }, 60_000).catch((e) => ({ entries: [], error: e.message }));
  if (!baseline) log(`250 folders open: ${JSON.stringify(manyState)}; handles ${fdsMany}; fallback events ${fallbackEvents.length}; listing still works: ${afterMany.entries.length > 0}`);
  if (process.env.IDX_HUGE_DEBUG) log('host log tail: ' + (existsSync(join(dataDir, 'logs/host.jsonl')) ? readFileSync(join(dataDir, 'logs/host.jsonl'), 'utf8').split('\n').filter((l) => /error|warn/.test(l) && !/gemini|budget/.test(l)).slice(-5).join('\n') : 'no log'));
  log(`events seen: ${events.map((e) => e.method + ':' + JSON.stringify(e.params).slice(0, 120)).join(' ; ') || 'none'}`);
  await hold('host stays up while watcher noise would show', () => child.exitCode === null && child.signalCode === null, 3000);
  stopPing = true; await pinger;
  const lines = existsSync(join(dataDir, 'logs/host.jsonl')) ? readFileSync(join(dataDir, 'logs/host.jsonl'), 'utf8').split('\n').filter((l) => /files watcher/.test(l)) : [];
  const emfile = lines.filter((l) => /EMFILE|file handles/.test(l)).length;
  const alive = child.exitCode === null && child.signalCode === null;

  const result = { mode: baseline ? 'baseline' : 'fixed', folders: fixture.folders, ulimit, firstTreeMs: treeMs, treeError: tree.error ?? null, watchCallMs: w.ms, watchTimedOut: w.timedOut ?? false, maxPingGapMs: maxGap, fdsAfterOpen, fdsWithFoldersOpen: fdsOpen, listErrors: listErrors.length, watcherLogLines: lines.length, emfileLines: emfile, hostAlive: alive, manyState, fdsMany, changeEventMs: changeMs, watchState: state };
  console.log(`RESULT ${JSON.stringify(result)}`);
  if (!baseline) {
    check(alive, 'host still running');
    check(treeMs < 3000, `first tree under 3 s (${treeMs} ms)`);
    check(maxGap < 2000, `host answered pings throughout, longest gap ${maxGap} ms (desktop kills at 15 s)`);
    check(lines.length <= 2, `watcher log lines ${lines.length} (was a flood: 687 a day)`);
    check(fdsOpen > 0 && fdsOpen < 180, `host holds ${fdsOpen} file handles with 3 folders open (limit 256)`);
    check(state?.fallback === null && state.watched === 4, `watchDirs: ${JSON.stringify(state)} (root + 3 open folders)`);
    check(lists.every((l) => l.entries.length > 0) && listErrors.length === 0, 'opened folders list');
    check(flat.entries.length > 0 && (flat.truncated ? flat.entries.length <= 5000 : true), 'the 20,000-file folder lists within its cap');
    check(fdsMany < ulimit, `250 folders asked: host holds ${fdsMany} handles, under the limit of ${ulimit}`);
    check(['budget', 'emfile'].includes(manyState?.fallback), `250 folders asked: fallback "${manyState?.fallback}" (budget ${manyState?.budget}, watching ${manyState?.watched})`);
    check(fallbackEvents.length === 1, `fallback announced exactly once (${fallbackEvents.length} event(s))`);
    check(afterMany.entries.length > 0, 'listing still works in fallback');
    check(changeMs !== null, `a change inside an open folder is reported (after ${changeMs} ms)`);
  }
} catch (e) {
  console.error('FAIL', e.message); failed++;
} finally {
  await cleanup();
}
const leftover = fixture ? existsSync(fixture.root) : false;
check(!leftover, 'fixture removed');
process.exit(failed ? 1 : 0);

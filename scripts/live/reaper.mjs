// IDX-435: a live run owns the scratch IDX Dev it launched and nothing else. Every app a harness spawns is tracked by its exact
// pid (it is its own process group leader, `detached: true`), carries this run's marker in its environment (IDX_LIVE_RUN=<id>,
// inherited by its children), and is reaped even when the harness throws before close(): on exit, SIGINT, SIGTERM and an
// uncaught error. At the end of the run `finalCheck()` lists anything still carrying the marker (or the scratch dir) and fails
// the run loudly. Nothing here ever kills by name or pattern: only tracked pids / groups, or rows that carry this run's marker.
// Everything that touches the OS (ps, kill, liveness) is injected, so the tests use a fake child and a fake process table.
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const MARKER_ENV = 'IDX_LIVE_RUN';
// IDX-491: the second, coarser tag. live-lock.sh exports IDX_LIVE_TAG=<label>-<pid>-<time> for the whole queued run (every shard and relaunch below it),
// the launcher passes it on to the scratch app, and the lock's post-run check lists anything that still carries it (see sweepTag / sweep.mjs).
export const TAG_ENV = 'IDX_LIVE_TAG';

/** `ps` rows with the environment appended (see PS_ARGS) -> rows. */
export function parsePs(text) {
  return String(text).split('\n').map((l) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l)).filter(Boolean)
    .map((m) => ({ pid: Number(m[1]), pgid: Number(m[2]), command: m[3] }));
}

// IDX-591: on macOS `-axeww -o command=` does NOT append the environment (only `ps eww -p <pid>` does), so the run marker was never seen and a host
// that outlived its app (own group, command line without the scratch dir) was missed at the end of the run. `-E` is the macOS spelling that works with `-o`.
export const PS_ARGS = process.platform === 'darwin' ? ['-axww', '-E', '-o', 'pid=,pgid=,command='] : ['-axeww', '-o', 'pid=,pgid=,command='];
export const psRows = () => parsePs(execFileSync('ps', PS_ARGS, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }));

const gone = (child) => (child.exitCode !== null && child.exitCode !== undefined) || (child.signalCode !== null && child.signalCode !== undefined);

/**
 * deps: { runId, dir?, rows(): [{pid,pgid,command}], kill(pid, signal), selfPid, selfPgid, sleepMs?(ms) }
 * `dirs` (the scratch dirs, a live array) are a second way to recognise this run's processes when an env block is not shown.
 */
export function createGuard(deps) {
  const { runId, dirs = [], rows, kill, selfPid, selfPgid, sleepMs = () => {} } = deps;
  const tracked = [];
  const safe = (n) => Number.isInteger(n) && n > 1 && n !== selfPid && n !== selfPgid;
  const send = (target, signal) => { try { kill(target, signal); return true; } catch { return false; } };

  /** SIGKILLs the tracked child's whole process group (it leads one) and the child itself. Returns the pids it signalled. */
  const reap = (child) => {
    const hit = [];
    if (!safe(child.pid)) return hit;
    if (child.__detached !== false && send(-child.pid, 'SIGKILL')) hit.push(-child.pid);
    if (!gone(child) && send(child.pid, 'SIGKILL')) hit.push(child.pid);
    return hit;
  };

  const mine = (r) => r.pid !== selfPid && r.pid !== process.ppid && (r.command.includes(`${MARKER_ENV}=${runId}`) || dirs.some((d) => d && r.command.includes(d))) && !/<defunct>/.test(r.command);

  return {
    runId,
    dirs,
    tracked,
    track(child, { detached = true } = {}) { child.__detached = detached; tracked.push(child); return child; },
    reap,
    reapAll() { return tracked.flatMap(reap); },
    /** Rows still carrying this run's marker. crashpad handlers leave by themselves a moment after their app: killed, not reported. */
    leftovers() { return rows().filter(mine); },
    /** Waits (up to `graceMs`), kills what is left by exact pid / group, and returns the rows that outlived the run. */
    finalCheck({ graceMs = 3000 } = {}) {
      let left = this.leftovers();
      for (let waited = 0; left.length > 0 && waited < graceMs; waited += 250) { sleepMs(250); left = this.leftovers(); }
      for (const r of left) {
        if (safe(r.pgid)) send(-r.pgid, 'SIGKILL');
        if (safe(r.pid)) send(r.pid, 'SIGKILL');
      }
      return left.filter((r) => !/crashpad[-_]handler/.test(r.command));
    },
  };
}

/** One guard per harness process, wired to the real OS and to the process's exit paths (installed once, on the first launch). */
let shared;
export function runGuard(dir) {
  if (shared) { if (!shared.dirs.includes(dir)) shared.dirs.push(dir); return shared; }
  const runId = `${process.pid}-${Date.now().toString(36)}`;
  const selfPgid = Number(execFileSync('ps', ['-o', 'pgid=', '-p', String(process.pid)], { encoding: 'utf8' }).trim());
  const guard = createGuard({
    runId, dirs: [dir], rows: psRows, kill: (pid, sig) => process.kill(pid, sig), selfPid: process.pid, selfPgid,
    sleepMs: (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms),
  });
  // IDX-491: a harness that is SIGKILLed runs none of the handlers below; a detached watcher (watchdog.mjs) then kills what carries this run's marker, by exact pid.
  // Its environment has neither the marker nor the tag, so it never matches itself and the lock's post-run check never counts it.
  try {
    const { [MARKER_ENV]: _m, [TAG_ENV]: _t, ...cleanEnv } = process.env;
    spawn(process.execPath, [fileURLToPath(new URL('./watchdog.mjs', import.meta.url)), String(process.pid), runId], { detached: true, stdio: 'ignore', env: cleanEnv }).unref();
  } catch { /* no watcher: the exit handlers still run */ }
  const bail = (code) => () => { guard.reapAll(); process.exit(code); };
  // IDX-591: SIGHUP too (the terminal or the shell that ran the harness went away): without it the app and its host were left orphaned at ppid 1. SIGKILL cannot be caught.
  process.once('SIGINT', bail(130)); process.once('SIGTERM', bail(143)); process.once('SIGHUP', bail(129));
  process.on('uncaughtException', (err) => { console.error('FAIL uncaught error in the harness:', err?.stack ?? err); guard.reapAll(); process.exit(1); });
  process.on('unhandledRejection', (err) => { console.error('FAIL unhandled rejection in the harness:', err?.stack ?? err); guard.reapAll(); process.exit(1); });
  process.on('exit', () => {
    guard.reapAll();
    let left = [];
    try { left = guard.finalCheck(); } catch { /* ps unavailable: nothing to report */ }
    // IDX-591: the host outliving its app is by design (IDX-567: the next launch adopts it), so one still alive at harness exit is killed (the call above)
    // and noted, not a failure. Anything else carrying the marker is.
    const hosts = left.filter((r) => /@idx\/host\/dist\/main\.js/.test(r.command));
    if (hosts.length > 0) console.error(`note IDX-591: reaped ${hosts.length} host process(es) that outlived their app (pid ${hosts.map((r) => r.pid).join(', ')})`);
    left = left.filter((r) => !hosts.includes(r));
    if (left.length > 0) {
      console.error(`FAIL IDX-435: ${left.length} process(es) of this run outlived it (marker ${MARKER_ENV}=${runId}); killed by pid:`);
      for (const r of left) console.error(`  pid ${r.pid} pgid ${r.pgid}: ${r.command.replace(/\s+\w+=\S*/g, '').slice(0, 140)}`);
      process.exitCode = 1;
    }
  });
  shared = guard;
  return guard;
}

/**
 * IDX-491: rows carrying `tag` in their environment, never this process, its parent, or a zombie. Pure (rows are passed in).
 * The tag value is matched whole (`IDX_LIVE_TAG=<tag>` followed by a space or the end), so tag `a-1` never matches `a-12`.
 */
export function taggedRows(rows, tag, selfPids = []) {
  if (!tag) return [];
  const re = new RegExp(`(^|\\s)${TAG_ENV}=${tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s|$)`);
  return rows.filter((r) => !selfPids.includes(r.pid) && re.test(r.command) && !/<defunct>/.test(r.command) && !/^ps\s/.test(r.command));
}

/**
 * The post-run check: waits up to `graceMs` for rows with `tag` to leave by themselves, then SIGKILLs the survivors BY EXACT PID (never a group, never a name)
 * and returns them (crashpad handlers leave by themselves a moment after their app: killed, not reported). deps: { rows(), kill(pid, signal), selfPids, sleepMs }.
 */
export function sweepTag(tag, { rows, kill, selfPids = [], sleepMs = () => {}, graceMs = 4000 }) {
  let left = taggedRows(rows(), tag, selfPids);
  for (let waited = 0; left.length > 0 && waited < graceMs; waited += 250) { sleepMs(250); left = taggedRows(rows(), tag, selfPids); }
  for (const r of left) { if (Number.isInteger(r.pid) && r.pid > 1 && !selfPids.includes(r.pid)) { try { kill(r.pid, 'SIGKILL'); } catch { /* gone */ } } }
  return left.filter((r) => !/crashpad[-_]handler/.test(r.command));
}

/** The real-OS wiring of sweepTag (used by sweep.mjs and tests). */
export function sweepTagNow(tag, opts = {}) {
  return sweepTag(tag, {
    rows: psRows, kill: (pid, sig) => process.kill(pid, sig), selfPids: [process.pid, process.ppid],
    sleepMs: (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms), ...opts,
  });
}

/**
 * The harness died without running its exit handlers (SIGKILL from a tool timeout, a crash of node itself): one detached watcher per harness notices (kill -0 on
 * the harness pid, every `everyMs`) and kills what still carries the run marker, by exact pid. Pure core: deps { alive(pid), rows(), kill, sleepMs, now() }.
 * Returns the pids it killed. Never runs while the harness is alive; gives up after `capMs`.
 */
export function watchHarness(harnessPid, runId, { alive, rows, kill, sleepMs, now = Date.now, everyMs = 1000, capMs = 8 * 3600 * 1000, selfPids = [] }) {
  const t0 = now();
  while (alive(harnessPid)) {
    if (now() - t0 > capMs) return [];
    sleepMs(everyMs);
  }
  const killed = [];
  for (let pass = 0; pass < 2; pass++) {
    for (const r of rows()) {
      if (selfPids.includes(r.pid) || !r.command.includes(`${MARKER_ENV}=${runId}`) || /<defunct>/.test(r.command) || !(r.pid > 1)) continue;
      try { kill(r.pid, 'SIGKILL'); killed.push(r.pid); } catch { /* gone */ }
    }
    if (pass === 0) sleepMs(2000); // a host that was mid-spawn when the harness died shows up on the second pass
  }
  return killed;
}

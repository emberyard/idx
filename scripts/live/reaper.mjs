// IDX-435: a live run owns the scratch IDX Dev it launched and nothing else. Every app a harness spawns is tracked by its exact
// pid (it is its own process group leader, `detached: true`), carries this run's marker in its environment (IDX_LIVE_RUN=<id>,
// inherited by its children), and is reaped even when the harness throws before close(): on exit, SIGINT, SIGTERM and an
// uncaught error. At the end of the run `finalCheck()` lists anything still carrying the marker (or the scratch dir) and fails
// the run loudly. Nothing here ever kills by name or pattern: only tracked pids / groups, or rows that carry this run's marker.
// Everything that touches the OS (ps, kill, liveness) is injected, so the tests use a fake child and a fake process table.
import { execFileSync } from 'node:child_process';

export const MARKER_ENV = 'IDX_LIVE_RUN';
/** Per launch (IDX-569): lets a closing app sweep its own helpers without touching another app of the same harness. */
export const LAUNCH_ENV = 'IDX_LIVE_LAUNCH';

/** `ps -axeww -o pid=,pgid=,command=` (BSD `e` appends the environment, on macOS and procps alike) -> rows. */
export function parsePs(text) {
  return String(text).split('\n').map((l) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l)).filter(Boolean)
    .map((m) => ({ pid: Number(m[1]), pgid: Number(m[2]), command: m[3] }));
}

export const psRows = () => parsePs(execFileSync('ps', ['-axeww', '-o', 'pid=,pgid=,command='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }));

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
    /** IDX-569: after one app quit: waits (up to `graceMs`) for rows carrying its launch tag to leave on their own, then kills the rest by exact pid. Not reported. */
    sweepLaunch(tag, { graceMs = 3000, dir } = {}) {
      const has = (r) => r.pid !== selfPid && new RegExp(`${LAUNCH_ENV}=${tag.replace(/[.]/g, '\\.')}(\\s|$)`).test(r.command) && !/<defunct>/.test(r.command);
      const inDir = (r) => typeof dir === 'string' && dir.length > 8 && r.pid !== selfPid && r.command.includes(dir) && !/<defunct>/.test(r.command); // the fake CLIs of this app's scratch dir (their env is scrubbed)
      const mineRow = (r) => has(r) || inDir(r);
      let left = rows().filter(mineRow);
      for (let waited = 0; left.length > 0 && waited < graceMs; waited += 250) { sleepMs(250); left = rows().filter(mineRow); }
      for (const r of left) if (safe(r.pid)) send(r.pid, 'SIGKILL');
      return left;
    },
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
  const bail = (code) => () => { guard.reapAll(); process.exit(code); };
  process.once('SIGINT', bail(130)); process.once('SIGTERM', bail(143));
  process.on('uncaughtException', (err) => { console.error('FAIL uncaught error in the harness:', err?.stack ?? err); guard.reapAll(); process.exit(1); });
  process.on('unhandledRejection', (err) => { console.error('FAIL unhandled rejection in the harness:', err?.stack ?? err); guard.reapAll(); process.exit(1); });
  process.on('exit', () => {
    guard.reapAll();
    let left = [];
    try { left = guard.finalCheck(); } catch { /* ps unavailable: nothing to report */ }
    if (left.length > 0) {
      console.error(`FAIL IDX-435: ${left.length} process(es) of this run outlived it (marker ${MARKER_ENV}=${runId}); killed by pid:`);
      for (const r of left) console.error(`  pid ${r.pid} pgid ${r.pgid}: ${r.command.replace(/\s+\w+=\S*/g, '').slice(0, 140)}`);
      process.exitCode = 1;
    }
  });
  shared = guard;
  return guard;
}

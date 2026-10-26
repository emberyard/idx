// IDX-435: a live run owns the scratch IDX Dev it launched and nothing else. Every app a harness spawns is tracked by its exact
// pid (it is its own process group leader, `detached: true`), carries this run's marker in its environment (IDX_LIVE_RUN=<id>,
// inherited by its children), and is reaped even when the harness throws before close(): on exit, SIGINT, SIGTERM and an
// uncaught error. At the end of the run `finalCheck()` lists anything still carrying the marker (or the scratch dir) and fails
// the run loudly. Nothing here ever kills by name or pattern: only tracked pids / groups, or rows that carry this run's marker.
// Everything that touches the OS (ps, kill, liveness) is injected, so the tests use a fake child and a fake process table.
import { execFileSync } from 'node:child_process';

export const MARKER_ENV = 'IDX_LIVE_RUN';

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

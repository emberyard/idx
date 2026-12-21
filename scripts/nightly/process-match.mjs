// IDX-1346: which processes are the Nightly app itself. `pgrep -f` matched any command line that merely mentioned the app path
// (a log watcher, grep, a shell), so a closed app looked open and a staged build never installed.
//
// IDX-1363: matching the executable path alone was not enough. The app runs several processes through its own binary as Node
// (ELECTRON_RUN_AS_NODE): the host, the `idx` MCP bridge that claude sessions start (they can outlive the app), and this
// updater itself when the app's Restart button starts it. All of them have the app binary as their executable, so after the
// app quit the updater still counted itself and refused the update ("did not quit"). The app's main process is the one that
// runs the binary with no script: a process whose arguments name a .js/.mjs/.cjs file, or the updater script, is never the app.

import { statSync } from 'node:fs';

const SCRIPT_ARG = /(^|\s)\S*\.(?:c|m)?js(?=\s|$)/;
const UPDATER_SCRIPT = /scripts\/nightly\/update\.mjs/;

/** kill(pid, 0): EPERM still means the process exists. */
function pidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e?.code === 'EPERM'; }
}

function parsePs(output) {
  const rows = new Map();
  for (const line of String(output ?? '').split('\n')) {
    const m = /^\s*(\d+)\s+(.+?)\s*$/.exec(line);
    if (m) rows.set(Number(m[1]), m[2]);
  }
  return rows;
}

/** Device + inode of a path (following symlinks), or null when it cannot be read. */
function identity(path, stat) {
  try { const st = stat(path); return `${st.dev}:${st.ino}`; } catch { return null; }
}

/**
 * Explains each process from the app's binary: `app` (counts as "Nightly is open") or why it does not.
 * `comm`: output of `ps -axo pid=,comm=` (the executable path as it was launched); `args`: output of `ps -axo pid=,args=`.
 * `binary`: the installed app's main binary. U-4: `ps` shows the path as exec'd (through a symlinked folder, or in another
 * case on a case-insensitive disk), not the resolved path, so a process counts when its executable path is the same FILE
 * (device + inode) as `binary`. When `binary` cannot be read (mid-swap), the paths are compared ignoring case.
 * Another copy of the app elsewhere never counts. `stat` is injectable for tests.
 */
export function classifyAppProcesses({ comm, args, binary, selfPid, stat = statSync, alive = pidAlive }) {
  const out = [];
  const argsByPid = parsePs(args);
  const want = identity(binary, stat);
  const base = binary.split('/').pop().toLowerCase();
  const same = new Map();
  const isBinary = (exe) => {
    if (exe.split('/').pop().toLowerCase() !== base) return false;
    if (!same.has(exe)) same.set(exe, want ? identity(exe, stat) === want : exe.toLowerCase() === binary.toLowerCase());
    return same.get(exe);
  };
  for (const [pid, exe] of parsePs(comm)) {
    if (!isBinary(exe)) continue;
    const line = argsByPid.get(pid);
    let kind = 'app';
    if (pid === selfPid) kind = 'self';
    // IDX-1859: `comm` and `args` are two separate `ps` calls. A process in `comm` with no line in `args` is gone only if it is
    // really gone. A live one whose arguments could not be read is counted as the app (unknown means open): on 21 Dec 2026 the
    // running app's main process looked 'gone', so a build was swapped under its open windows and nothing reopened.
    else if (line === undefined) kind = alive(pid) ? 'app' : 'gone';
    else if (UPDATER_SCRIPT.test(line)) kind = 'updater';
    else if (SCRIPT_ARG.test(line.toLowerCase().startsWith(exe.toLowerCase()) ? line.slice(exe.length) : line)) kind = 'node-script';
    out.push({ pid, kind, args: line ?? '' });
  }
  return out;
}

/** The pids that mean "Nightly is open": the main process of the installed app only. */
export function appPids(o) {
  return classifyAppProcesses(o).filter((p) => p.kind === 'app').map((p) => p.pid);
}

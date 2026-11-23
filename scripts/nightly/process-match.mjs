// IDX-1346: which processes are the Nightly app itself. `pgrep -f` matched any command line that merely mentioned the app path
// (a log watcher, grep, a shell), so a closed app looked open and a staged build never installed.
//
// IDX-1363: matching the executable path alone was not enough. The app runs several processes through its own binary as Node
// (ELECTRON_RUN_AS_NODE): the host, the `idx` MCP bridge that claude sessions start (they can outlive the app), and this
// updater itself when the app's Restart button starts it. All of them have the app binary as their executable, so after the
// app quit the updater still counted itself and refused the update ("did not quit"). The app's main process is the one that
// runs the binary with no script: a process whose arguments name a .js/.mjs/.cjs file, or the updater script, is never the app.

const SCRIPT_ARG = /(^|\s)\S*\.(?:c|m)?js(?=\s|$)/;
const UPDATER_SCRIPT = /scripts\/nightly\/update\.mjs/;

function parsePs(output) {
  const rows = new Map();
  for (const line of String(output ?? '').split('\n')) {
    const m = /^\s*(\d+)\s+(.+?)\s*$/.exec(line);
    if (m) rows.set(Number(m[1]), m[2]);
  }
  return rows;
}

/**
 * Explains each process from the app's binary: `app` (counts as "Nightly is open") or why it does not.
 * `comm`: output of `ps -axo pid=,comm=` (the executable path); `args`: output of `ps -axo pid=,args=` (the command line).
 * `binary`: the full path of the installed app's main binary (another copy of the app elsewhere never counts).
 */
export function classifyAppProcesses({ comm, args, binary, selfPid }) {
  const out = [];
  const argsByPid = parsePs(args);
  for (const [pid, exe] of parsePs(comm)) {
    if (exe !== binary) continue;
    const line = argsByPid.get(pid);
    let kind = 'app';
    if (pid === selfPid) kind = 'self';
    else if (line === undefined) kind = 'gone';
    else if (UPDATER_SCRIPT.test(line)) kind = 'updater';
    else if (SCRIPT_ARG.test(line.startsWith(binary) ? line.slice(binary.length) : line)) kind = 'node-script';
    out.push({ pid, kind, args: line ?? '' });
  }
  return out;
}

/** The pids that mean "Nightly is open": the main process of the installed app only. */
export function appPids(o) {
  return classifyAppProcesses(o).filter((p) => p.kind === 'app').map((p) => p.pid);
}

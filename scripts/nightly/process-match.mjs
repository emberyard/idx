// IDX-1346: which processes are the Nightly app itself. `pgrep -f` matched any command line that merely mentioned the app path
// (a log watcher, grep, a shell), so a closed app looked open and a staged build never installed.
// Input is the output of `ps -axo pid=,comm=`; comm is the executable path, so only the app's main binary matches.
export function appPidsFromPs(output, appName) {
  const suffix = `/${appName}.app/Contents/MacOS/${appName}`;
  const pids = [];
  for (const line of String(output ?? '').split('\n')) {
    const m = /^\s*(\d+)\s+(.+?)\s*$/.exec(line);
    if (m && m[2].endsWith(suffix)) pids.push(Number(m[1]));
  }
  return pids;
}

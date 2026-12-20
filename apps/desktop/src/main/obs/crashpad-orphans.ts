import { spawnSync } from 'node:child_process';
import { basename, resolve } from 'node:path';

/**
 * IDX-1855: a crash-report helper (`chrome_crashpad_handler`) belongs to ONE run of the app and exits when nothing is left that could
 * crash into it. On macOS it also counts every process the app started that is still alive (a child inherits the app's crash port),
 * so after a restart or an update a long-lived child keeps the old run's helper alive for days. The new run ends the ones from earlier
 * runs of THIS data folder.
 *
 * Hardened (security review of the first cut): the process list is never trusted as text. Only integer pids come from `pgrep` and
 * `ps -o etime=`; each candidate is re-read alone (`ps -o command= -p <pid>`) right before it is signalled, and must be the helper of
 * THIS app's bundle (argv[0] exactly `<bundle>/Contents/Frameworks/…/chrome_crashpad_handler`) with `--database=` equal to this run's
 * crash folder. No sweep at all while any earlier-run process of this app is alive (the helper may still serve it). At most
 * `maxSignals` per run. Every helper ended is logged with pid and age.
 */
export const CRASHPAD_ORPHANS = {
  /** Wait after start so the run's own helper is surely up (it must not be mistaken for an old one). */
  delayMs: 20_000,
  /** A helper must be older than this run by at least this much to count as an earlier run's. */
  marginS: 30,
  helperName: 'chrome_crashpad_handler',
  /** Most helpers signalled in one run. */
  maxSignals: 10,
} as const;

/** `ps` elapsed time `[[dd-]hh:]mm:ss` in seconds, or null. */
export function parseEtime(s: string): number | null {
  const m = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/.exec(s.trim());
  if (!m) return null;
  return Number(m[1] ?? 0) * 86_400 + Number(m[2] ?? 0) * 3600 + Number(m[3]) * 60 + Number(m[4]);
}

/** Pids from lines that are nothing but an integer. Anything else is dropped. */
export function parsePids(output: string): number[] {
  return output.split('\n').map((l) => l.trim()).filter((l) => /^\d{1,10}$/.test(l)).map(Number).filter((n) => Number.isInteger(n) && n > 1);
}

/**
 * Is this command line (one process, read alone) the crash helper of the bundle at `bundle` for the crash folder `crashDir`?
 * argv[0] must be exactly `<bundle>/Contents/Frameworks/<...>/chrome_crashpad_handler` and `--database=<dir>` its own argument
 * (it runs to the next ` --` or the end), equal to `crashDir` after path.resolve. The text of a foreign process that merely
 * mentions the name or the path does not match: its argv[0] is something else.
 */
export function isOurHelper(command: string, o: { bundle: string; crashDir: string }): boolean {
  const prefix = `${o.bundle}/Contents/Frameworks/`;
  if (!command.startsWith(prefix)) return false;
  const nameAt = command.indexOf(`/${CRASHPAD_ORPHANS.helperName}`, prefix.length);
  if (nameAt < 0) return false;
  const argv0End = nameAt + 1 + CRASHPAD_ORPHANS.helperName.length;
  const rest = command.slice(argv0End);
  if (rest !== '' && !rest.startsWith(' ')) return false;
  const argv0 = command.slice(0, argv0End);
  if (basename(argv0) !== CRASHPAD_ORPHANS.helperName || argv0.includes(' --')) return false;
  const m = / --database=(.*?)(?= --|$)/.exec(rest);
  return m !== null && m[1] !== '' && resolve(m[1]!) === resolve(o.crashDir);
}

export interface SweepDeps {
  /** Pids whose command line mentions `pattern` (pgrep -f). Text is not trusted: only integers are used. */
  pids(pattern: string): string;
  etime(pid: number): string;
  command(pid: number): string;
  kill(pid: number): void;
}

export function realDeps(): SweepDeps {
  const out = (cmd: string, a: string[]): string => String(spawnSync(cmd, a, { encoding: 'utf8', timeout: 10_000, maxBuffer: 8 * 1024 * 1024 }).stdout ?? '');
  return {
    pids: (pattern) => out('pgrep', ['-f', '--', pattern]),
    etime: (pid) => out('ps', ['-o', 'etime=', '-p', String(pid)]),
    command: (pid) => out('ps', ['-ww', '-o', 'command=', '-p', String(pid)]).replace(/\n+$/, ''),
    kill: (pid) => { process.kill(pid, 'SIGTERM'); },
  };
}

export interface SweepResult { ended: { pid: number; ageS: number }[]; skipped?: 'earlier-run-alive' }

/**
 * Ends the helpers of earlier runs of this data folder. `bundle` = this app's `.app` folder, `execPath` = its main binary.
 * Never throws.
 */
export function endEarlierHelpers(o: { bundle: string; execPath: string; crashDir: string; uptimeS: number; selfPid: number; deps?: SweepDeps }): SweepResult {
  const d = o.deps ?? realDeps();
  const older = (pid: number): number | null => { const a = parseEtime(d.etime(pid)); return a !== null && a > o.uptimeS + CRASHPAD_ORPHANS.marginS ? a : null; };
  try {
    // Any earlier-run process of this app (its binary: the main process, the host adopted from before, a node bridge) still alive: stop.
    for (const pid of parsePids(d.pids(o.execPath))) {
      if (pid === o.selfPid) continue;
      const cmd = d.command(pid);
      if ((cmd === o.execPath || cmd.startsWith(`${o.execPath} `)) && older(pid) !== null) return { ended: [], skipped: 'earlier-run-alive' };
    }
    const ended: SweepResult['ended'] = [];
    for (const pid of parsePids(d.pids(CRASHPAD_ORPHANS.helperName))) {
      if (ended.length >= CRASHPAD_ORPHANS.maxSignals) break;
      if (!Number.isInteger(pid) || pid <= 1 || pid === o.selfPid) continue;
      const ageS = older(pid);
      if (ageS === null) continue;
      if (!isOurHelper(d.command(pid), o)) continue; // re-read alone, right before signalling
      try { d.kill(pid); ended.push({ pid, ageS }); } catch { /* already gone */ }
    }
    return { ended };
  } catch { return { ended: [] }; }
}

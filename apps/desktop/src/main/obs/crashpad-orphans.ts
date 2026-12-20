import { spawnSync } from 'node:child_process';

/**
 * IDX-1855: a crash-report helper (`chrome_crashpad_handler`) belongs to ONE run of the app and exits when nothing is left that could
 * crash into it. On macOS it also counts every process the app started that is still alive (a child inherits the app's crash port),
 * so after a restart or an update a long-lived child (a background job, a dev server a chat started) keeps the old run's helper alive for
 * days. They are harmless but pile up. The new run ends the ones from earlier runs of THIS data folder (same `--database=` path) that are
 * older than itself: it holds the single-instance lock, so no earlier run of this folder can still be using one. It never touches another
 * app's helper, another data folder's (a scratch or dev copy), or its own.
 */
export const CRASHPAD_ORPHANS = {
  /** Wait after start so the run's own helper is surely up (it must not be mistaken for an old one). */
  delayMs: 20_000,
  /** A helper must be older than this run by at least this much to count as an earlier run's. */
  marginS: 30,
  helperName: 'chrome_crashpad_handler',
} as const;

export interface PsRow { pid: number; ageS: number; args: string }

/** `ps` elapsed time `[[dd-]hh:]mm:ss` in seconds, or null. */
export function parseEtime(s: string): number | null {
  const m = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/.exec(s.trim());
  if (!m) return null;
  return Number(m[1] ?? 0) * 86_400 + Number(m[2] ?? 0) * 3600 + Number(m[3]) * 60 + Number(m[4]);
}

/** Rows from `ps -axo pid=,etime=,args=`. */
export function parsePs(output: string): PsRow[] {
  const rows: PsRow[] = [];
  for (const line of output.split('\n')) {
    const m = /^\s*(\d+)\s+(\S+)\s+(.+?)\s*$/.exec(line);
    const ageS = m ? parseEtime(m[2]!) : null;
    if (m && ageS !== null) rows.push({ pid: Number(m[1]), ageS, args: m[3]! });
  }
  return rows;
}

/** The helpers of earlier runs of this data folder: same crash folder, older than this run (by the margin), never this process's own. */
export function earlierRunsHelpers(rows: readonly PsRow[], o: { crashDir: string; uptimeS: number; selfPid: number }): number[] {
  const flag = `--database=${o.crashDir}`;
  return rows
    .filter((r) => r.pid !== o.selfPid
      && r.args.includes(CRASHPAD_ORPHANS.helperName)
      && (r.args.endsWith(flag) || r.args.includes(`${flag} --`))
      && r.ageS > o.uptimeS + CRASHPAD_ORPHANS.marginS)
    .map((r) => r.pid);
}

/** Ends them (SIGTERM, the helper's normal way out). Returns the pids it signalled. Never throws. */
export function endEarlierHelpers(o: { crashDir: string; uptimeS: number; selfPid: number; ps?: () => string; kill?: (pid: number) => void }): number[] {
  try {
    const out = o.ps ? o.ps() : spawnSync('ps', ['-axo', 'pid=,etime=,args='], { encoding: 'utf8', timeout: 10_000, maxBuffer: 32 * 1024 * 1024 }).stdout;
    const done: number[] = [];
    for (const pid of earlierRunsHelpers(parsePs(String(out ?? '')), o)) {
      try { (o.kill ?? ((p: number) => process.kill(p, 'SIGTERM')))(pid); done.push(pid); } catch { /* already gone */ }
    }
    return done;
  } catch { return []; }
}

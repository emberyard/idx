import { statSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { runsFromRows, type RunRow, type ShellRun } from '@idx/protocol/check-runs';

/*
 * ticket 1918: `runsFromRows` plus what only the Mac can see: a changed file written after a run's result came in makes that run out of date too.
 * One reader, so the answer's checks and the pull request text agree. Stored rows and file times only.
 */
export type { RunRow };

/** A write this soon after a result is the command's own last words, not a later edit (ms). */
const WRITE_SLACK_MS = 50;

export function shellRunsOf(rows: readonly RunRow[], changed: readonly string[] = []): ShellRun[] {
  const written = changed.reduce((latest, path) => {
    if (!isAbsolute(path)) return latest;
    try { return Math.max(latest, statSync(path).mtimeMs); } catch { return latest; }
  }, 0);
  return runsFromRows(rows).map(({ resultTs, ...run }) => ({ ...run, stale: run.stale === true || (resultTs !== null && written > resultTs + WRITE_SLACK_MS) }));
}

import { DB_SAFETY, type DbProblemLine } from '@idx/protocol/config-db-safety';
import type { Log } from './context.js';
import { writeProblem } from './db/recovery-files.js';
import { DbProblemError } from './db/safety.js';

/**
 * IDX-549: a host that could not start says so, honestly, and exits non-zero. Before this, a failed start inside main.ts's top-level
 * await reached the last-resort handler, which logged "host keeps running" and let the process exit 0, so the desktop retried the
 * same failure forever. A database the host will not open exits with `DB_SAFETY.exitCode`, leaves the report in `db-problem.json`
 * and prints it once; anything else exits 1.
 */
export function handleStartFailure(err: unknown, o: { dataDir: string; log: Log; stdout: (line: string) => void }): number {
  if (err instanceof DbProblemError) {
    try { writeProblem(o.dataDir, err.report); } catch (e) { o.log('could not write db-problem.json', e); }
    o.log(`host not started: database needs attention (${err.report.kind}): ${err.report.detail}`);
    const line: DbProblemLine = { type: 'db-problem', report: err.report };
    o.stdout(`${JSON.stringify(line)}\n`);
    return DB_SAFETY.exitCode;
  }
  o.log('host failed to start', err);
  return 1;
}

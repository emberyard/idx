import { homedir } from 'node:os';
import { join } from 'node:path';
import { OBSERVABILITY, type IdxPaths } from '@idx/protocol/config';
import { ErrorStore, RotatingFile, createJsonLogger } from '@idx/protocol/log-file';
import { describeError } from '@idx/protocol/observability';
import type { Log } from './context.js';
import type { RecordFault } from './last-resort.js';

/**
 * IDX-67: the host process's log and error records. `log(message, extra)` (the host's existing signature) becomes a
 * JSON line in `logs/host.jsonl`: `info` without `extra`, `warn` with it (an Error's message and stack are redacted;
 * any other value is never dumped, only its type). Warnings are echoed to stderr so the desktop's start-failure dialog
 * (which tails host.log) still sees them.
 */
export function hostObservability(paths: IdxPaths, version: string): { log: Log; errors: ErrorStore; record: RecordFault } {
  const home = homedir();
  const file = new RotatingFile(join(paths.logs, OBSERVABILITY.log.hostFile));
  const json = createJsonLogger(file, 'host', {
    home,
    echo: (line, level) => { if (level !== 'info' && level !== 'debug') process.stderr.write(`${line}\n`); },
  });
  const errors = new ErrorStore(join(paths.root, OBSERVABILITY.errors.dir, OBSERVABILITY.errors.file), { version, home });
  const log: Log = (message, extra) => {
    if (extra === undefined || extra === '') json('info', message);
    else json('warn', message, extra instanceof Error ? { err: extra } : { err: describeError(extra, home).message });
  };
  const record: RecordFault = (kind, err) => {
    errors.add({ component: 'host', kind, ...describeError(err, home), context: { pid: process.pid } });
  };
  return { log, errors, record };
}

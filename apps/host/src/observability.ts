import { homedir } from 'node:os';
import { join } from 'node:path';
import { HEALTH, OBSERVABILITY, type IdxPaths } from '@idx/protocol/config';
import { createDedupingLogger, type RepeatNotice } from '@idx/protocol/log-dedupe';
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
export function hostObservability(paths: IdxPaths, version: string): { log: Log; errors: ErrorStore; record: RecordFault; onRepeat: (cb: (n: RepeatNotice) => void) => void; flush: () => void } {
  const home = homedir();
  const file = new RotatingFile(join(paths.logs, OBSERVABILITY.log.hostFile));
  const json = createJsonLogger(file, 'host', {
    home,
    echo: (line, level) => { if (level !== 'info' && level !== 'debug') process.stderr.write(`${line}\n`); },
  });
  const errors = new ErrorStore(join(paths.root, OBSERVABILITY.errors.dir, OBSERVABILITY.errors.file), { version, home });
  // Ticket 521: the same message inside HEALTH.dedupe.windowMs is written once, then one count line; a warning that keeps repeating is reported to `onRepeat`.
  let repeatSink: ((n: RepeatNotice) => void) | undefined;
  const deduped = createDedupingLogger(json, { onRepeat: (n) => repeatSink?.(n) });
  setInterval(() => deduped.sweep(), HEALTH.dedupe.sweepMs).unref();
  const log: Log = Object.assign((message: string, extra?: unknown) => {
    if (extra === undefined || extra === '') deduped('info', message);
    else deduped('warn', message, extra instanceof Error ? { err: extra } : { err: describeError(extra, home).message });
  }, { debug: (message: string) => { deduped('debug', message); } });
  const record: RecordFault = (kind, err) => {
    errors.add({ component: 'host', kind, ...describeError(err, home), context: { pid: process.pid } });
  };
  return { log, errors, record, onRepeat: (cb) => { repeatSink = cb; }, flush: () => deduped.flush() };
}

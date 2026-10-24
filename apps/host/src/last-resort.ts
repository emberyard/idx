import type { Log } from './context.js';

/** IDX-67: an error record for a last-resort catch (main.ts passes the host's ErrorStore). */
export type RecordFault = (kind: 'uncaught' | 'unhandledRejection', err: unknown) => void;

/**
 * Last-resort safety net for the host process (main.ts only, never in library code or tests): a subsystem bug that
 * escapes as an unhandled rejection or uncaught exception is logged and the host keeps running, because the host owns
 * every session and PTY and outlives windows (spec §4). Real fixes still belong at the throw site.
 */
export function installLastResortHandlers(proc: Pick<NodeJS.Process, 'on'>, log: Log, record?: RecordFault, startup?: { starting: () => boolean; exit: (code: number) => void }): void {
  // IDX-549: until the host has printed `ready`, an escaped error means it never started. "Keeps running" was false there (the process
  // then ended with exit 0 and the desktop retried the same failure forever), so it says so and exits non-zero.
  proc.on('unhandledRejection', (reason) => {
    if (startup?.starting()) { log('unhandled rejection while starting (host stops)', reason); record?.('unhandledRejection', reason); startup.exit(1); return; }
    log('unhandled rejection (host keeps running)', reason); record?.('unhandledRejection', reason);
  });
  proc.on('uncaughtException', (err) => {
    if (startup?.starting()) { log('uncaught exception while starting (host stops)', err); record?.('uncaught', err); startup.exit(1); return; }
    log('uncaught exception (host keeps running)', err); record?.('uncaught', err);
  });
}

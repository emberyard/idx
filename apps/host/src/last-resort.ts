import type { Log } from './context.js';

/**
 * Last-resort safety net for the host process (main.ts only, never in library code or tests): a subsystem bug that
 * escapes as an unhandled rejection or uncaught exception is logged and the host keeps running, because the host owns
 * every session and PTY and outlives windows (spec §4). Real fixes still belong at the throw site.
 */
export function installLastResortHandlers(proc: Pick<NodeJS.Process, 'on'>, log: Log): void {
  proc.on('unhandledRejection', (reason) => { log('unhandled rejection (host keeps running)', reason); });
  proc.on('uncaughtException', (err) => { log('uncaught exception (host keeps running)', err); });
}

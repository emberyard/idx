import type { IdxPaths } from '@idx/protocol/config';
import type { EventName, EventPayload } from '@idx/protocol/schemas';
import type { Db } from './db/database.js';

export type Broadcast = <E extends EventName>(event: E, payload: EventPayload<E>) => void;
export type Log = ((message: string, extra?: unknown) => void) & {
  /** Ticket 521: a line that is only worth keeping for a developer (still written, de-duplicated, never counted as a warning). */
  debug?: (message: string) => void;
};
/** Ticket 521: log at debug level where the logger has one, else as a plain line (tests pass plain functions). */
export const logDebug = (log: Log | undefined, message: string): void => { if (!log) return; if (log.debug) log.debug(message); else log(message); };

export interface HostDeps {
  readonly db: Db;
  readonly paths: IdxPaths;
  readonly now: () => number;
  readonly broadcast: Broadcast;
  readonly log: Log;
}

import type { IdxPaths } from '@idx/protocol/config';
import type { EventName, EventPayload } from '@idx/protocol/schemas';
import type { Db } from './db/database.js';

export type Broadcast = <E extends EventName>(event: E, payload: EventPayload<E>) => void;
export type Log = (message: string, extra?: unknown) => void;

export interface HostDeps {
  readonly db: Db;
  readonly paths: IdxPaths;
  readonly now: () => number;
  readonly broadcast: Broadcast;
  readonly log: Log;
}

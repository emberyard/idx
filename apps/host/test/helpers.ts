import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { idxPathsFromRoot } from '@idx/protocol/config';
import type { EventName, EventPayload, Session } from '@idx/protocol/schemas';
import type { HostDeps } from '../src/context.js';
import { openDatabase, type Db } from '../src/db/database.js';
import { SecretStore } from '../src/secrets/secret-store.js';

export interface TestEnv {
  deps: HostDeps;
  events: Array<{ event: EventName; payload: unknown }>;
  root: string;
  tick(ms?: number): number;
  eventsOf<E extends EventName>(event: E): EventPayload<E>[];
  cleanup(): void;
}

export function makeTestEnv(): TestEnv {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'idx-test-')));
  const paths = idxPathsFromRoot(root);
  mkdirSync(paths.sandboxes, { recursive: true });
  const db = openDatabase(':memory:');
  const events: TestEnv['events'] = [];
  let t = 1_000;
  const deps: HostDeps = {
    db,
    paths,
    now: () => t,
    broadcast: (event, payload) => { events.push({ event, payload }); },
    log: () => undefined,
  };
  return {
    deps,
    events,
    root,
    tick: (ms = 1) => (t += ms),
    eventsOf: <E extends EventName>(event: E) => events.filter((e) => e.event === event).map((e) => e.payload as EventPayload<E>),
    cleanup: () => { db.close(); rmSync(root, { recursive: true, force: true }); },
  };
}

export function seedProject(db: Db, id = 'p1', path = `/tmp/idx-seed-${id}`): void {
  db.prepare("INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES (?, ?, ?, 'repo', 1, 1)").run(id, id, path);
}

export function sessionFixture(overrides: Partial<Session> = {}): Session {
  return {
    id: 's1', projectId: 'p1', profileId: 'personal', kind: 'claude', title: 'New session', status: 'idle',
    createdAt: 1, updatedAt: 1, lastEventAt: 1, pinned: false, archived: false, ...overrides,
  };
}

export async function waitFor<T>(fn: () => T | undefined, timeoutMs = 2000): Promise<T> {
  const start = Date.now();
  for (;;) {
    const value = fn();
    if (value !== undefined) return value;
    if (Date.now() - start > timeoutMs) throw new Error('waitFor timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
}

/** A secret store unlocked with a random key, as if the desktop had provided one from the keychain. */
export function unlockedSecrets(deps: HostDeps, key: Buffer = randomBytes(32)): SecretStore {
  const secrets = new SecretStore(deps);
  secrets.provide({ key, state: 'keychain' });
  return secrets;
}

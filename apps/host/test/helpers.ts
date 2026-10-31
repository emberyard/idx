import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { idxPathsFromRoot } from '@idx/protocol/config';
import type { EventName, EventPayload, Session } from '@idx/protocol/schemas';
import type { HostDeps } from '../src/context.js';
import { openDatabase, type Db } from '../src/db/database.js';
import { ClaudeCliService } from '../src/claude/cli-service.js';
import type { ResolverIo } from '../src/claude/cli-resolver.js';
import { CursorCliService } from '../src/cursor/cursor-cli-service.js';
import { GeminiCliService } from '../src/gemini/gemini-cli-service.js';
import { GrokCliService } from '../src/grok/grok-cli-service.js';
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

/**
 * IDX-690: the terminal Gemini driver's CLI finder for host tests. Without it the driver asks the real login shell
 * (`zsh -lic 'command -v agy'`), which reads the user's dotfiles, takes ~2.5 s on a dev Mac and over 5 s under load.
 * `agy` "exists" at a path nothing runs (the PTY is faked); `gemini` does not.
 */
export const hermeticWhich = async (bin: string): Promise<string | null> => (bin === 'agy' ? '/idx-hermetic/bin/agy' : null);

/**
 * IDX-560: CLI finders that can never reach a real `claude` / `gemini` / `agy` / `grok` / `cursor-agent`: an empty home, no
 * login-shell PATH, nothing executable, and every version/model probe throws. A test that boots a host without
 * its own fakes passes these (a Mac with the real CLIs installed otherwise ran them and timed out under load).
 */
export function hermeticClis(): { claudeCli: ClaudeCliService; geminiCli: GeminiCliService; grokCli: GrokCliService; cursorCli: CursorCliService } {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'idx-nocli-')));
  const io: ResolverIo = { isExecutable: async () => false, listDir: async () => [], loginShellPath: async () => ({ path: null, timedOut: false }) };
  const never = async (file: string): Promise<never> => { throw new Error(`a test tried to run a real CLI: ${file}`); };
  const base = { setting: () => undefined, env: {}, home, io, run: never };
  return {
    claudeCli: new ClaudeCliService(base),
    geminiCli: new GeminiCliService({ ...base, agyRun: never }),
    grokCli: new GrokCliService(base),
    cursorCli: new CursorCliService(base),
  };
}

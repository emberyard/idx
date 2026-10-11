import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { SECRETS, idxPathsFromRoot } from '@idx/protocol/config';
import { RpcErrorCode, createRpcClient, type RpcClient } from '@idx/protocol/rpc';
import { migrations } from '../src/db/database.js';
import { startHost, type RunningHost } from '../src/index.js';
import { FakeDriver } from '../src/testing.js';
import { waitFor } from './helpers.js';

/**
 * IDX-34 end to end: a host with no desktop is locked; a fake secrets provider (what desktop main does after
 * unwrapping the key with safeStorage) unlocks it over the token-protected socket; pre-IDX-34 plaintext is migrated;
 * a driver spawn gets the plaintext env; the database file never holds the value afterwards.
 */
const PLAINTEXT = 'AIza-e2e-legacy-plaintext-key-4242';
const NEW_KEY = 'AIza-e2e-set-from-settings-7777';

let dataDir: string;
const hosts: RunningHost[] = [];
const clients: RpcClient[] = [];

beforeEach(() => { dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'idx-secrets-e2e-'))); });
afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  for (const h of hosts.splice(0)) await h.close();
  rmSync(dataDir, { recursive: true, force: true });
});

/** A v4 database (the schema before IDX-34) whose Gemini and Personal profiles carry plaintext keys. */
function seedPreviousVersionDb(): void {
  const db = new Database(idxPathsFromRoot(dataDir).db);
  db.pragma('journal_mode = WAL');
  for (let v = 0; v < 4; v++) { db.exec(migrations[v]!); db.pragma(`user_version = ${v + 1}`); }
  db.prepare("UPDATE profiles SET env = ? WHERE id IN ('gemini', 'personal')").run(JSON.stringify({ GEMINI_API_KEY: PLAINTEXT }));
  db.close();
}

const made: FakeDriver[] = [];
async function boot(): Promise<RunningHost> {
  const host = await startHost({
    dataDir, eagerResume: 0, log: () => undefined, insecureSecrets: false,
    drivers: {
      claude: (id) => { const d = new FakeDriver(id, { autoReply: true }); made.push(d); return d; },
      gemini: (id) => { const d = new FakeDriver(id, { kind: 'gemini', autoReply: true }); made.push(d); return d; },
    },
  });
  hosts.push(host);
  return host;
}
async function connect(host: RunningHost): Promise<RpcClient> {
  const c = createRpcClient(new WebSocket(host.url));
  clients.push(c);
  await c.ready;
  return c;
}
/** Every byte SQLite keeps on disk for this database. */
const dbBytes = (): string => {
  const file = idxPathsFromRoot(dataDir).db;
  return [file, `${file}-wal`, `${file}-shm`].filter(existsSync).map((f) => readFileSync(f).toString('latin1')).join('');
};

describe('secrets end-to-end (IDX-34)', () => {
  it('locked host → fake provider unlocks → plaintext migrated out of the file → spawn gets the key → relaunch', async () => {
    seedPreviousVersionDb();
    expect(dbBytes()).toContain(PLAINTEXT);
    const key = randomBytes(SECRETS.keyBytes).toString('base64');

    const host = await boot();
    const ui = await connect(host);
    expect(await ui.call('secrets.status', {})).toEqual({ state: 'locked', message: SECRETS.copy.locked });
    // Locked: a new key is refused (fail closed), the list is masked.
    await expect(ui.call('profile.setEnv', { id: 'gemini', name: 'GEMINI_API_KEY', value: NEW_KEY })).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
    expect((await ui.call('profile.list', {})).find((p) => p.id === 'gemini')?.env).toEqual({ GEMINI_API_KEY: '••••42' });

    const changed: unknown[] = [];
    ui.on('secrets.changed', (s) => { changed.push(s); });
    const provider = await connect(host);
    expect(await provider.call('secrets.provide', { key })).toEqual({ state: 'keychain' });
    await waitFor(() => (changed.length > 0 ? true : undefined));
    expect(changed).toEqual([{ state: 'keychain' }]);

    // Migration ran on unlock: no plaintext in any row, nor anywhere in the database files.
    expect(dbBytes()).not.toContain(PLAINTEXT);
    expect(dbBytes()).not.toContain(PLAINTEXT.slice(0, 20));

    // Settings saves a new key: sealed on the way in.
    expect((await ui.call('profile.setEnv', { id: 'gemini', name: 'GEMINI_API_KEY', value: NEW_KEY })).env).toEqual({ GEMINI_API_KEY: '••••77' });
    expect(dbBytes()).not.toContain(NEW_KEY);

    // A Gemini session's driver receives the plaintext env.
    const project = await ui.call('project.create', { path: dataDir });
    const gem = await ui.call('session.create', { projectId: project.id, kind: 'gemini', profileId: 'gemini' });
    expect(gem.status).not.toBe('error');
    expect(made.at(-1)?.started?.profileEnv).toEqual({ GEMINI_API_KEY: NEW_KEY });

    // Relaunch: a fresh host is locked again until the same key comes back; then the spawn works as before.
    await host.close();
    hosts.splice(0);
    const again = await boot();
    const ui2 = await connect(again);
    expect((await ui2.call('secrets.status', {})).state).toBe('locked');
    const pending = ui2.call('session.create', { projectId: project.id, kind: 'claude', profileId: 'personal' });
    const provider2 = await connect(again);
    await new Promise((r) => setTimeout(r, 50));
    await provider2.call('secrets.provide', { key });
    const claude = await pending;
    expect(claude.status).not.toBe('error');
    expect(made.at(-1)?.started?.profileEnv).toEqual({ GEMINI_API_KEY: PLAINTEXT });

    // A different key is refused and changes nothing.
    await expect(provider2.call('secrets.provide', { key: randomBytes(SECRETS.keyBytes).toString('base64') })).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
    expect((await ui2.call('secrets.status', {})).state).toBe('keychain');
  });

  it('a provider that reports no secure store makes the host refuse to save, with the reason', async () => {
    const host = await boot();
    const c = await connect(host);
    const status = await c.call('secrets.provide', { unavailable: 'safeStorage is using the basic_text backend.' });
    expect(status).toEqual({ state: 'unavailable', message: `${SECRETS.copy.unavailable} safeStorage is using the basic_text backend.` });
    await expect(c.call('profile.setEnv', { id: 'gemini', name: 'GEMINI_API_KEY', value: NEW_KEY })).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
    expect(dbBytes()).not.toContain(NEW_KEY);
  });

  it('IDX_INSECURE_SECRETS mode unlocks without a desktop (tests/CLI) and says so', async () => {
    const host = await startHost({ dataDir, eagerResume: 0, log: () => undefined, insecureSecrets: true });
    hosts.push(host);
    const c = await connect(host);
    expect(await c.call('secrets.status', {})).toEqual({ state: 'insecure', message: SECRETS.copy.insecure });
    await c.call('profile.setEnv', { id: 'gemini', name: 'GEMINI_API_KEY', value: NEW_KEY });
    expect(dbBytes()).not.toContain(NEW_KEY);
    expect(existsSync(join(dataDir, SECRETS.insecureKeyFile))).toBe(true);
  });
});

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
/** What desktop main writes to the host's stdin at spawn; windows never get it. */
const PROVIDER = randomBytes(32).toString('hex');
const newKey = (): string => randomBytes(SECRETS.keyBytes).toString('base64');

/** Saved account values, plus the chat id and token every launch now carries. Nothing else. */
function expectLaunchEnv(env: Record<string, string> | undefined, saved: Record<string, string>): void {
  expect(env?.IDX_CHAT_ID).toEqual(expect.any(String));
  expect(env?.IDX_CHAT_TOKEN).toEqual(expect.any(String));
  expect(env?.IDX_CHAT_ID).not.toBe('');
  expect(env?.IDX_CHAT_TOKEN).not.toBe('');
  const rest = { ...(env ?? {}) };
  delete rest.IDX_CHAT_ID;
  delete rest.IDX_CHAT_TOKEN;
  expect(rest).toEqual(saved);
}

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
    dataDir, eagerResume: 0, log: () => undefined, insecureSecrets: false, secretsProviderToken: PROVIDER,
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

type Status = { state: string; message?: string; sealed: boolean; keyRequested: boolean };
/** Collects `secrets.changed` on a client and resolves when one matches. */
function watch(c: RpcClient): { next(pred: (s: Status) => boolean): Promise<Status> } {
  const seen: Status[] = [];
  c.on('secrets.changed', (s) => { seen.push(s as Status); });
  return { next: (pred) => waitFor(() => seen.find(pred), 5_000) };
}

describe('secrets end-to-end (IDX-34)', () => {
  it('lazy unlock, provider-token gate, plaintext migration, spawn env, relaunch', async () => {
    seedPreviousVersionDb();
    expect(dbBytes()).toContain(PLAINTEXT);
    const key = newKey();

    const host = await boot();
    const ui = await connect(host);
    // Plaintext waiting to be migrated: the host asks for the key (the desktop opens the Keychain for this, correctly).
    expect(await ui.call('secrets.status', {})).toEqual({ state: 'locked', message: SECRETS.copy.locked, sealed: false, keyRequested: true });
    // IDX-68 v9: the Gemini profile's saved key became its own metered "Gemini API key" account; `gemini` is the default.
    const listed = await ui.call('profile.list', {});
    expect(listed.find((p) => p.id === 'gemini')?.env).toEqual({});
    expect(listed.find((p) => p.id === 'gemini-key')).toMatchObject({ kind: 'gemini-api-key', metered: true, config: { apiKey: '••••42' } });

    // A window holds the host token but not the provider token: it can neither install a key nor reset.
    await expect(ui.call('secrets.provide', { providerToken: 'x', key })).rejects.toMatchObject({ code: RpcErrorCode.Forbidden });
    await expect(ui.call('secrets.provide', { providerToken: randomBytes(32).toString('hex'), key })).rejects.toMatchObject({ code: RpcErrorCode.Forbidden });
    await expect(ui.call('secrets.reset', { providerToken: 'x' })).rejects.toMatchObject({ code: RpcErrorCode.Forbidden });
    expect((await ui.call('secrets.status', {})).state).toBe('locked');

    const provider = await connect(host);
    expect(await provider.call('secrets.provide', { providerToken: PROVIDER, key, fresh: true })).toEqual({ state: 'keychain', sealed: true, keyRequested: false });

    // Migration ran on unlock: no plaintext in any row, nor anywhere in the database files.
    expect(dbBytes()).not.toContain(PLAINTEXT);
    expect(dbBytes()).not.toContain(PLAINTEXT.slice(0, 20));

    expect((await ui.call('account.update', { id: 'gemini-key', config: { apiKey: NEW_KEY } })).config).toEqual({ apiKey: '••••77' });
    expect(dbBytes()).not.toContain(NEW_KEY);

    const project = await ui.call('project.create', { path: dataDir });
    // Metered: refused without the project's confirm, then runs once confirmed.
    await expect(ui.call('session.create', { projectId: project.id, kind: 'gemini', profileId: 'gemini-key' })).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
    const gem = await ui.call('session.create', { projectId: project.id, kind: 'gemini', profileId: 'gemini-key', meteredConsent: true });
    expect(gem.status).not.toBe('error');
    expectLaunchEnv(made.at(-1)?.started?.profileEnv, { GEMINI_API_KEY: NEW_KEY, GEMINI_DEFAULT_AUTH_TYPE: 'gemini-api-key', GEMINI_CLI_HOME: join(dataDir, 'accounts', 'gemini-key', 'gemini-home') });

    // Relaunch: locked, and NOT asking for the key until something needs it (no Keychain access at launch).
    await host.close();
    hosts.splice(0);
    const again = await boot();
    const ui2 = await connect(again);
    const w = watch(ui2);
    expect(await ui2.call('secrets.status', {})).toEqual({ state: 'locked', message: SECRETS.copy.locked, sealed: true, keyRequested: false });
    const pending = ui2.call('session.create', { projectId: project.id, kind: 'claude', profileId: 'personal', meteredConsent: true });
    await w.next((s) => s.keyRequested);
    const provider2 = await connect(again);
    await provider2.call('secrets.provide', { providerToken: PROVIDER, key });
    const claude = await pending;
    expect(claude.status).not.toBe('error');
    expectLaunchEnv(made.at(-1)?.started?.profileEnv, { GEMINI_API_KEY: PLAINTEXT });
    await expect(provider2.call('secrets.provide', { providerToken: PROVIDER, key: newKey() })).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
    expect((await ui2.call('secrets.status', {})).state).toBe('keychain');
  });

  it('secrets.key deleted: the fresh key is refused with the reset instruction; Reset saved keys ends in a working state', async () => {
    const key = newKey();
    let host = await boot();
    let p = await connect(host);
    await p.call('secrets.provide', { providerToken: PROVIDER, key, fresh: true });
    const ui0 = await connect(host);
    await ui0.call('profile.setEnv', { id: 'gemini', name: 'GEMINI_API_KEY', value: 'AIza-before-loss-0001' });
    await host.close();
    hosts.splice(0);

    // The user deleted secrets.key; main generates a new key (fresh) and offers it. The host must not adopt it.
    host = await boot();
    p = await connect(host);
    const ui = await connect(host);
    await expect(p.call('secrets.provide', { providerToken: PROVIDER, key: newKey(), fresh: true })).rejects.toMatchObject({ message: SECRETS.copy.reasonKeyFileMissing });
    expect((await ui.call('secrets.status', {})).state).toBe('locked'); // a rejected key changes nothing
    // What desktop main does when secrets.key is missing for sealed keys: says so (it never offers a made-up key).
    await p.call('secrets.provide', { providerToken: PROVIDER, unavailable: SECRETS.copy.reasonKeyFileMissing });
    const status = await ui.call('secrets.status', {});
    expect(status).toMatchObject({ state: 'unavailable', sealed: true });
    expect(status.message).toContain(SECRETS.copy.resetLabel);
    await expect(ui.call('profile.setEnv', { id: 'gemini', name: 'GEMINI_API_KEY', value: NEW_KEY })).rejects.toMatchObject({ code: RpcErrorCode.Conflict });

    // Settings ▸ Reset saved keys… → main → secrets.reset (provider token) → everything sealed is gone.
    expect(await p.call('secrets.reset', { providerToken: PROVIDER })).toEqual({ state: 'locked', message: SECRETS.copy.locked, sealed: false, keyRequested: false });
    expect((await ui.call('profile.list', {})).find((x) => x.id === 'gemini')?.env).toEqual({});

    // Saving again asks for a key; main provides a new one; the save and a spawn work.
    const w = watch(ui);
    const saving = ui.call('profile.setEnv', { id: 'gemini', name: 'GEMINI_API_KEY', value: NEW_KEY });
    await w.next((s) => s.keyRequested);
    await p.call('secrets.provide', { providerToken: PROVIDER, key: newKey(), fresh: true });
    expect((await saving).env).toEqual({ GEMINI_API_KEY: '••••77' });
    const project = await ui.call('project.create', { path: dataDir });
    await ui.call('session.create', { projectId: project.id, kind: 'gemini', profileId: 'gemini', meteredConsent: true });
    expectLaunchEnv(made.at(-1)?.started?.profileEnv, { GEMINI_API_KEY: NEW_KEY });
  });

  it('copied data folder (the Keychain cannot open secrets.key): unavailable with the reset instruction, then reset works', async () => {
    const host0 = await boot();
    const p0 = await connect(host0);
    await p0.call('secrets.provide', { providerToken: PROVIDER, key: newKey(), fresh: true });
    await (await connect(host0)).call('profile.setEnv', { id: 'gemini', name: 'GEMINI_API_KEY', value: 'AIza-other-mac-00001' });
    await host0.close();
    hosts.splice(0);

    const host = await boot();
    const p = await connect(host);
    const ui = await connect(host);
    const status = await p.call('secrets.provide', { providerToken: PROVIDER, unavailable: SECRETS.copy.reasonUnreadable });
    expect(status).toMatchObject({ state: 'unavailable', message: SECRETS.copy.reasonUnreadable, sealed: true });
    expect(SECRETS.copy.reasonUnreadable).toContain(SECRETS.copy.resetLabel);
    await p.call('secrets.reset', { providerToken: PROVIDER });
    const saving = ui.call('profile.setEnv', { id: 'gemini', name: 'GEMINI_API_KEY', value: NEW_KEY });
    await p.call('secrets.provide', { providerToken: PROVIDER, key: newKey(), fresh: true });
    expect((await saving).env).toEqual({ GEMINI_API_KEY: '••••77' });
  });

  it('a rogue provide (right provider token, random key) cannot break a working store or a waiting session', async () => {
    const key = newKey();
    let host = await boot();
    const p0 = await connect(host);
    await p0.call('secrets.provide', { providerToken: PROVIDER, key, fresh: true });
    const ui0 = await connect(host);
    await ui0.call('profile.setEnv', { id: 'gemini', name: 'GEMINI_API_KEY', value: NEW_KEY });
    // Unlocked: refused, still keychain.
    await expect(p0.call('secrets.provide', { providerToken: PROVIDER, key: newKey() })).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
    expect((await ui0.call('secrets.status', {})).state).toBe('keychain');
    await host.close();
    hosts.splice(0);

    // Locked after a relaunch, a session waiting: the rogue key is refused, state stays locked, the session still
    // starts once the real key arrives (no "secrets.key is missing", no Reset suggestion).
    host = await boot();
    const ui = await connect(host);
    const rogue = await connect(host);
    const project = await ui.call('project.create', { path: dataDir });
    const w = watch(ui);
    const pending = ui.call('session.create', { projectId: project.id, kind: 'gemini', profileId: 'gemini', meteredConsent: true });
    await w.next((s) => s.keyRequested);
    await expect(rogue.call('secrets.provide', { providerToken: PROVIDER, key: newKey(), fresh: true })).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
    await expect(rogue.call('secrets.provide', { providerToken: PROVIDER, key: newKey() })).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
    expect(await ui.call('secrets.status', {})).toMatchObject({ state: 'locked', sealed: true, keyRequested: true });
    await (await connect(host)).call('secrets.provide', { providerToken: PROVIDER, key });
    expect((await pending).status).not.toBe('error');
    expectLaunchEnv(made.at(-1)?.started?.profileEnv, { GEMINI_API_KEY: NEW_KEY });
  });

  it('a provider that reports no secure store makes the host refuse to save, with the reason', async () => {
    const host = await boot();
    const c = await connect(host);
    const status = await c.call('secrets.provide', { providerToken: PROVIDER, unavailable: SECRETS.copy.reasonBasicText });
    expect(status).toEqual({ state: 'unavailable', message: SECRETS.copy.reasonBasicText, sealed: false, keyRequested: false });
    await expect(c.call('profile.setEnv', { id: 'gemini', name: 'GEMINI_API_KEY', value: NEW_KEY })).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
    expect(dbBytes()).not.toContain(NEW_KEY);
  });

  it('a host started without a provider token refuses every provide (CLI host)', async () => {
    const host = await startHost({ dataDir, eagerResume: 0, log: () => undefined, insecureSecrets: false });
    hosts.push(host);
    const c = await connect(host);
    await expect(c.call('secrets.provide', { providerToken: PROVIDER, key: newKey() })).rejects.toMatchObject({ code: RpcErrorCode.Forbidden });
  });

  it('IDX_INSECURE_SECRETS mode unlocks without a desktop (tests/CLI) and says so', async () => {
    const host = await startHost({ dataDir, eagerResume: 0, log: () => undefined, insecureSecrets: true });
    hosts.push(host);
    const c = await connect(host);
    expect(await c.call('secrets.status', {})).toMatchObject({ state: 'insecure', message: SECRETS.copy.insecure });
    await c.call('profile.setEnv', { id: 'gemini', name: 'GEMINI_API_KEY', value: NEW_KEY });
    expect(dbBytes()).not.toContain(NEW_KEY);
    expect(existsSync(join(dataDir, SECRETS.insecureKeyFile))).toBe(true);
  });
});

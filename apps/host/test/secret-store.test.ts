import { statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SECRETS } from '@idx/protocol/config';
import { RpcErrorCode } from '@idx/protocol/rpc';
import { ProfileService } from '../src/profiles/profile-service.js';
import { loadInsecureKey } from '../src/secrets/insecure-key.js';
import { SecretStore } from '../src/secrets/secret-store.js';
import { makeTestEnv, type TestEnv } from './helpers.js';

let env: TestEnv;
afterEach(() => env.cleanup());

const KEY = Buffer.alloc(32, 1);
const OTHER = Buffer.alloc(32, 2);

describe('SecretStore (IDX-34)', () => {
  it('starts locked without asking for a key, unlocks with a provided key, and broadcasts each change', () => {
    env = makeTestEnv();
    const s = new SecretStore(env.deps);
    expect(s.status()).toEqual({ state: 'locked', message: SECRETS.copy.locked, sealed: false, keyRequested: false });
    expect(s.provide({ key: KEY, state: 'keychain', fresh: true })).toEqual({ state: 'keychain', sealed: true, keyRequested: false });
    expect(env.eventsOf('secrets.changed')).toEqual([{ state: 'keychain', sealed: true, keyRequested: false }]);
    const ref = s.put('value-123', 'hint');
    expect(s.read(ref)).toBe('value-123');
    expect(s.hint(ref)).toBe('hint');
  });

  it('a new store accepts the same key again (relaunch) and refuses a different one', () => {
    env = makeTestEnv();
    const first = new SecretStore(env.deps);
    first.provide({ key: KEY, state: 'keychain', fresh: true });
    const ref = first.put('survives-restart', 'h');
    expect(first.provide({ key: KEY, state: 'keychain' }).state).toBe('keychain'); // reconnect: no-op
    expect(() => first.provide({ key: OTHER, state: 'keychain' })).toThrow(expect.objectContaining({ code: RpcErrorCode.Conflict }));

    const relaunched = new SecretStore(env.deps);
    expect(relaunched.status()).toMatchObject({ state: 'locked', sealed: true });
    relaunched.provide({ key: KEY, state: 'keychain' });
    expect(relaunched.read(ref)).toBe('survives-restart');

    const wrong = new SecretStore(env.deps);
    expect(() => wrong.provide({ key: OTHER, state: 'keychain' })).toThrow(expect.objectContaining({ message: SECRETS.copy.mismatch }));
    // A rejected key changes nothing: still locked, and the right key still works afterwards.
    expect(wrong.status()).toMatchObject({ state: 'locked', sealed: true });
    expect(SECRETS.copy.mismatch).toContain(SECRETS.copy.resetLabel); // points at the button, not at deleting a file
    expect(() => wrong.read(ref)).toThrow(expect.objectContaining({ code: RpcErrorCode.Conflict }));
    wrong.provide({ key: KEY, state: 'keychain' });
    expect(wrong.read(ref)).toBe('survives-restart');
  });

  it('a rogue key (right provider token, random key) leaves every state and waiter untouched, and is logged', async () => {
    env = makeTestEnv();
    const logs: string[] = [];
    const deps = { ...env.deps, log: (m: string) => { logs.push(m); } };
    const first = new SecretStore(deps);
    first.provide({ key: KEY, state: 'keychain', fresh: true });
    const ref = first.put('legit', 'h');
    // Unlocked store: a rogue key is refused, the store stays unlocked and readable.
    expect(() => first.provide({ key: OTHER, state: 'keychain' })).toThrow();
    expect(first.status().state).toBe('keychain');
    expect(first.read(ref)).toBe('legit');
    // Locked store with a session waiting: the rogue key does not fail the waiter or flip the state.
    const locked = new SecretStore(deps);
    const waiting = locked.whenUnlocked(5_000);
    const before = locked.status();
    expect(() => locked.provide({ key: OTHER, state: 'keychain' })).toThrow(expect.objectContaining({ message: SECRETS.copy.mismatch }));
    expect(() => locked.provide({ key: OTHER, state: 'keychain', fresh: true })).toThrow(expect.objectContaining({ message: SECRETS.copy.reasonKeyFileMissing }));
    expect(locked.status()).toEqual(before);
    expect(logs.filter((l) => l.startsWith('secrets.provide rejected'))).toHaveLength(2);
    expect(logs.join(' ')).not.toContain(OTHER.toString('base64'));
    locked.provide({ key: KEY, state: 'keychain' });
    await expect(waiting).resolves.toBeUndefined();
    expect(locked.read(ref)).toBe('legit');
  });

  it('never adopts a freshly generated key when sealed keys exist (secrets.key was lost)', () => {
    env = makeTestEnv();
    const first = new SecretStore(env.deps);
    first.provide({ key: KEY, state: 'keychain', fresh: true });
    first.put('old', 'h');
    const next = new SecretStore(env.deps);
    expect(() => next.provide({ key: OTHER, state: 'keychain', fresh: true })).toThrow(expect.objectContaining({ message: SECRETS.copy.reasonKeyFileMissing }));
    expect(next.status()).toMatchObject({ state: 'locked', sealed: true }); // unchanged; the desktop reports the reason itself
    next.provide({ unavailable: SECRETS.copy.reasonKeyFileMissing });
    expect(next.status()).toMatchObject({ state: 'unavailable', message: SECRETS.copy.reasonKeyFileMissing });
    expect(SECRETS.copy.reasonKeyFileMissing).toContain(SECRETS.copy.resetLabel);
    // Even the right key, if marked fresh, is not taken: fresh means "made up just now".
    expect(() => new SecretStore(env.deps).provide({ key: KEY, state: 'keychain', fresh: true })).toThrow();
  });

  it('reset wipes sealed values, the check and every profile ref; a new key then works', async () => {
    env = makeTestEnv();
    const s = new SecretStore(env.deps);
    const profiles = new ProfileService(env.deps, s);
    s.provide({ key: KEY, state: 'keychain', fresh: true });
    await profiles.setEnv('gemini', 'GEMINI_API_KEY', 'AIza-before-reset-01');
    env.deps.db.prepare("UPDATE profiles SET env = json_set(env, '$.PLAIN', 'kept') WHERE id = 'personal'").run();

    const locked = new SecretStore(env.deps); // a relaunch whose key no longer matches
    expect(() => locked.provide({ key: OTHER, state: 'keychain' })).toThrow();
    expect(locked.reset()).toEqual({ state: 'locked', message: SECRETS.copy.locked, sealed: false, keyRequested: false });
    expect(env.deps.db.prepare('SELECT COUNT(*) AS n FROM secrets').get()).toEqual({ n: 0 });
    expect(env.deps.db.prepare('SELECT COUNT(*) AS n FROM secret_meta').get()).toEqual({ n: 0 });
    expect(new ProfileService(env.deps, locked).get('gemini').env).toEqual({});
    expect(new ProfileService(env.deps, locked).get('personal').env).toEqual({ PLAIN: '••••' }); // pre-IDX-34 plaintext is left for the migration
    expect(locked.provide({ key: OTHER, state: 'keychain', fresh: true }).state).toBe('keychain');
  });

  it('only the provider token holder may provide or reset', () => {
    env = makeTestEnv();
    const noToken = new SecretStore(env.deps);
    expect(() => noToken.authorize('anything')).toThrow(expect.objectContaining({ code: RpcErrorCode.Forbidden, message: SECRETS.copy.noProvider }));
    const s = new SecretStore(env.deps, { providerToken: 'p'.repeat(64) });
    expect(() => s.authorize('p'.repeat(63))).toThrow(expect.objectContaining({ code: RpcErrorCode.Forbidden }));
    expect(() => s.authorize('q'.repeat(64))).toThrow(expect.objectContaining({ code: RpcErrorCode.Forbidden }));
    expect(() => s.authorize('p'.repeat(64))).not.toThrow();
  });

  it('rejects a key of the wrong size', () => {
    env = makeTestEnv();
    expect(() => new SecretStore(env.deps).provide({ key: Buffer.alloc(16), state: 'keychain' })).toThrow(/32 bytes/);
  });

  it('stores only ciphertext; a ciphertext moved to another ref does not open (row id is the AAD)', () => {
    env = makeTestEnv();
    const s = new SecretStore(env.deps);
    s.provide({ key: KEY, state: 'keychain' });
    const a = s.put('alpha-secret-value', 'a');
    const b = s.put('bravo-secret-value', 'b');
    const rows = env.deps.db.prepare('SELECT * FROM secrets').all() as Array<{ ciphertext: Buffer }>;
    for (const r of rows) expect(r.ciphertext.toString('latin1')).not.toMatch(/alpha|bravo/);
    env.deps.db.prepare('UPDATE secrets SET iv = (SELECT iv FROM secrets WHERE id = ?), tag = (SELECT tag FROM secrets WHERE id = ?), ciphertext = (SELECT ciphertext FROM secrets WHERE id = ?) WHERE id = ?').run(a, a, a, b);
    expect(() => s.read(b)).toThrow();
  });

  it('whenUnlocked flags keyRequested, resolves on provide, fails at once when unavailable, and times out', async () => {
    env = makeTestEnv();
    const s = new SecretStore(env.deps);
    const waiting = s.whenUnlocked(5_000);
    expect(s.status().keyRequested).toBe(true);
    s.provide({ key: KEY, state: 'keychain' });
    await expect(waiting).resolves.toBeUndefined();

    const none = new SecretStore(env.deps);
    await expect(none.whenUnlocked(20)).rejects.toMatchObject({ message: SECRETS.copy.locked });
    expect(none.status().keyRequested).toBe(false);
    const pending = none.whenUnlocked(5_000);
    none.provide({ unavailable: SECRETS.copy.reasonNoEncryption });
    await expect(pending).rejects.toMatchObject({ message: SECRETS.copy.reasonNoEncryption });
    await expect(none.whenUnlocked(5_000)).rejects.toMatchObject({ message: SECRETS.copy.reasonNoEncryption });
  });

  it('an unlocked store ignores a later "unavailable"', () => {
    env = makeTestEnv();
    const s = new SecretStore(env.deps);
    s.provide({ key: KEY, state: 'keychain' });
    expect(s.provide({ unavailable: 'second instance' }).state).toBe('keychain');
  });

  it('insecure mode: the key file is created 0600 once and reused; reset re-unlocks with it', () => {
    env = makeTestEnv();
    const k1 = loadInsecureKey(env.root);
    expect(k1).toHaveLength(SECRETS.keyBytes);
    expect(statSync(join(env.root, SECRETS.insecureKeyFile)).mode & 0o777).toBe(SECRETS.fileMode);
    expect(loadInsecureKey(env.root).equals(k1)).toBe(true);
    const s = new SecretStore(env.deps, { insecureKey: k1 });
    s.unlockInsecure();
    expect(s.status()).toMatchObject({ state: 'insecure', message: SECRETS.copy.insecure });
    expect(s.provide({ key: KEY, state: 'keychain' }).state).toBe('insecure'); // a desktop key later is not an error
    expect(s.reset().state).toBe('insecure');
  });
});

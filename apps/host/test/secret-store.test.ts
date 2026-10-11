import { statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SECRETS } from '@idx/protocol/config';
import { RpcErrorCode } from '@idx/protocol/rpc';
import { loadInsecureKey } from '../src/secrets/insecure-key.js';
import { SecretStore } from '../src/secrets/secret-store.js';
import { makeTestEnv, type TestEnv } from './helpers.js';

let env: TestEnv;
afterEach(() => env.cleanup());

const KEY = Buffer.alloc(32, 1);

describe('SecretStore (IDX-34)', () => {
  it('starts locked, unlocks with a provided key, and broadcasts each change', () => {
    env = makeTestEnv();
    const s = new SecretStore(env.deps);
    expect(s.status()).toEqual({ state: 'locked', message: SECRETS.copy.locked });
    expect(s.provide({ key: KEY, state: 'keychain' })).toEqual({ state: 'keychain' });
    expect(env.eventsOf('secrets.changed')).toEqual([{ state: 'keychain' }]);
    const ref = s.put('value-123', 'hint');
    expect(s.read(ref)).toBe('value-123');
    expect(s.hint(ref)).toBe('hint');
  });

  it('a new store accepts the same key again (relaunch) and refuses a different one', () => {
    env = makeTestEnv();
    const first = new SecretStore(env.deps);
    first.provide({ key: KEY, state: 'keychain' });
    const ref = first.put('survives-restart', 'h');
    expect(first.provide({ key: KEY, state: 'keychain' })).toEqual({ state: 'keychain' }); // reconnect: no-op
    expect(() => first.provide({ key: Buffer.alloc(32, 2), state: 'keychain' })).toThrow(expect.objectContaining({ code: RpcErrorCode.Conflict }));

    const relaunched = new SecretStore(env.deps);
    relaunched.provide({ key: KEY, state: 'keychain' });
    expect(relaunched.read(ref)).toBe('survives-restart');

    const wrong = new SecretStore(env.deps);
    expect(() => wrong.provide({ key: Buffer.alloc(32, 2), state: 'keychain' })).toThrow(expect.objectContaining({ message: SECRETS.copy.mismatch }));
    expect(wrong.status()).toEqual({ state: 'unavailable', message: SECRETS.copy.mismatch });
    expect(() => wrong.read(ref)).toThrow(expect.objectContaining({ code: RpcErrorCode.Conflict }));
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

  it('whenUnlocked waits for a provider, fails at once when unavailable, and times out when nobody comes', async () => {
    env = makeTestEnv();
    const s = new SecretStore(env.deps);
    const waiting = s.whenUnlocked(5_000);
    s.provide({ key: KEY, state: 'keychain' });
    await expect(waiting).resolves.toBeUndefined();

    const none = new SecretStore(env.deps);
    await expect(none.whenUnlocked(20)).rejects.toMatchObject({ message: SECRETS.copy.locked });
    none.provide({ unavailable: 'Linux without a secret service.' });
    await expect(none.whenUnlocked(5_000)).rejects.toMatchObject({ message: expect.stringContaining('Linux without a secret service.') });
  });

  it('an unlocked store ignores a later "unavailable"', () => {
    env = makeTestEnv();
    const s = new SecretStore(env.deps);
    s.provide({ key: KEY, state: 'keychain' });
    expect(s.provide({ unavailable: 'second instance' })).toEqual({ state: 'keychain' });
  });

  it('insecure mode: the key file is created 0600 once and reused', () => {
    env = makeTestEnv();
    const k1 = loadInsecureKey(env.root);
    expect(k1).toHaveLength(SECRETS.keyBytes);
    expect(statSync(join(env.root, SECRETS.insecureKeyFile)).mode & 0o777).toBe(SECRETS.fileMode);
    expect(loadInsecureKey(env.root).equals(k1)).toBe(true);
    const s = new SecretStore(env.deps);
    expect(s.provide({ key: k1, state: 'insecure' })).toEqual({ state: 'insecure', message: SECRETS.copy.insecure });
    // A desktop's keychain key arriving later is not an error in test mode.
    expect(s.provide({ key: KEY, state: 'keychain' }).state).toBe('insecure');
  });
});

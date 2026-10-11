import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SECRETS } from '@idx/protocol/config';
import { HostConnection, type RpcLike } from '../host/host-api';
import { keyFileIo } from './key-file';
import { SecretsProvider, provisionDataKey, type KeyFileIo, type SafeStorageLike } from './secret-key';

/**
 * Stand-in for Electron's safeStorage: real AES-GCM under a key that plays the Keychain's part, so a round trip
 * proves main's wrap/unwrap without touching the developer's login Keychain.
 */
function fakeSafeStorage(o: { available?: boolean; backend?: string; keychainKey?: Buffer; reEncrypt?: boolean } = {}): SafeStorageLike & { keychainKey: Buffer } {
  const keychainKey = o.keychainKey ?? randomBytes(32);
  return {
    keychainKey,
    isEncryptionAvailable: () => o.available ?? true,
    isAsyncEncryptionAvailable: async () => o.available ?? true,
    getSelectedStorageBackend: () => o.backend ?? 'unknown',
    encryptStringAsync: async (plain) => {
      const iv = randomBytes(12);
      const c = createCipheriv('aes-256-gcm', keychainKey, iv);
      const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
      return Buffer.concat([Buffer.from('v10'), iv, c.getAuthTag(), ct]);
    },
    decryptStringAsync: async (b) => {
      const d = createDecipheriv('aes-256-gcm', keychainKey, b.subarray(3, 15));
      d.setAuthTag(b.subarray(15, 31));
      return { result: Buffer.concat([d.update(b.subarray(31)), d.final()]).toString('utf8'), shouldReEncrypt: o.reEncrypt ?? false };
    },
  };
}

function memIo(initial: Buffer | null = null): KeyFileIo & { data: Buffer | null; writes: number } {
  const io = {
    data: initial,
    writes: 0,
    read: async () => io.data,
    create: async (d: Buffer) => { if (io.data) throw new Error('EEXIST'); io.data = d; io.writes++; },
    replace: async (d: Buffer) => { io.data = d; io.writes++; },
  };
  return io;
}

const deps = (ss: SafeStorageLike, io: KeyFileIo, platform: NodeJS.Platform = 'darwin') => ({ safeStorage: ss, io, platform, randomKey: () => randomBytes(SECRETS.keyBytes) });

describe('provisionDataKey (IDX-34, safeStorage mocked)', () => {
  it('first run: makes a 32-byte key, stores only the wrapped form; the next run unwraps the same key', async () => {
    const ss = fakeSafeStorage();
    const io = memIo();
    const first = await provisionDataKey(deps(ss, io));
    if (!('key' in first)) throw new Error('expected a key');
    expect(Buffer.from(first.key, 'base64')).toHaveLength(SECRETS.keyBytes);
    expect(io.data?.toString('latin1')).not.toContain(first.key);
    const second = await provisionDataKey(deps(ss, io));
    expect(second).toEqual(first);
    expect(io.writes).toBe(1);
  });

  it('fails closed when encryption is unavailable', async () => {
    const io = memIo();
    expect(await provisionDataKey(deps(fakeSafeStorage({ available: false }), io))).toEqual({ unavailable: SECRETS.copy.reasonNoEncryption });
    expect(io.data).toBeNull();
  });

  it('fails closed on Linux basic_text (a hard-coded password is not a secret store)', async () => {
    expect(await provisionDataKey(deps(fakeSafeStorage({ backend: 'basic_text' }), memIo(), 'linux'))).toEqual({ unavailable: SECRETS.copy.reasonBasicText });
    expect(await provisionDataKey(deps(fakeSafeStorage({ backend: 'gnome_libsecret' }), memIo(), 'linux'))).toHaveProperty('key');
  });

  it('a key file the Keychain cannot open is reported, never overwritten', async () => {
    const io = memIo();
    await provisionDataKey(deps(fakeSafeStorage(), io));
    const before = io.data;
    expect(await provisionDataKey(deps(fakeSafeStorage(), io))).toEqual({ unavailable: SECRETS.copy.reasonUnreadable }); // a different Keychain key
    expect(io.data).toBe(before);
  });

  it('re-wraps when safeStorage asks for it', async () => {
    const ss = fakeSafeStorage();
    const io = memIo();
    const first = await provisionDataKey(deps(ss, io));
    const again = await provisionDataKey(deps({ ...ss, decryptStringAsync: async (b) => ({ ...(await ss.decryptStringAsync(b)), shouldReEncrypt: true }) }, io));
    expect(again).toEqual(first);
    expect(io.writes).toBe(2);
  });
});

describe('SecretsProvider', () => {
  it('unwraps once and sends on every connect; a failed send is logged without the key', async () => {
    const ss = fakeSafeStorage();
    const decrypt = vi.spyOn(ss, 'decryptStringAsync');
    const sent: unknown[] = [];
    const log = vi.fn();
    let fail = false;
    const p = new SecretsProvider({
      ...deps(ss, memIo()), log,
      send: async (x) => { if (fail) throw new Error('host not connected (secrets.provide)'); sent.push(x); },
    });
    await p.provide();
    await p.provide();
    fail = true;
    await p.provide();
    expect(sent).toHaveLength(2);
    expect(sent[0]).toEqual(sent[1]);
    expect(decrypt).not.toHaveBeenCalled(); // first run creates; nothing to unwrap, and no second Keychain access
    const key = (sent[0] as { key: string }).key;
    expect(log.mock.calls.flat().join(' ')).not.toContain(key);
    expect(log).toHaveBeenCalledWith('warn', expect.stringContaining('secrets.provide failed'));
  });

  it('HostConnection runs onConnected after each connect and sends secrets.provide', async () => {
    const calls: Array<[string, unknown]> = [];
    const client: RpcLike = { call: async (m, params) => { calls.push([m, params]); return { state: 'keychain' }; }, on: () => () => undefined, onClose: () => undefined, close: () => undefined };
    const host = new HostConnection(() => client, 1000);
    const p = new SecretsProvider({ ...deps(fakeSafeStorage(), memIo()), log: () => undefined, send: (x) => host.secretsProvide(x) });
    let runs: Promise<void> = Promise.resolve();
    host.onConnected(() => { runs = p.provide(); });
    host.connect({ port: 1, token: 't' });
    await runs;
    host.connect({ port: 2, token: 't' }); // a restarted host
    await runs;
    expect(calls.map((c) => c[0])).toEqual(['secrets.provide', 'secrets.provide']);
    expect(calls[0]![1]).toEqual({ key: expect.any(String) });
  });
});

describe('keyFileIo', () => {
  let dir = '';
  afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });

  it('creates the wrapped key owner-only, refuses to clobber it, and replaces atomically', async () => {
    dir = mkdtempSync(join(tmpdir(), 'idx-keyfile-'));
    const file = join(dir, SECRETS.keyFile);
    const io = keyFileIo(file);
    expect(await io.read()).toBeNull();
    await io.create(Buffer.from('one'));
    expect(statSync(file).mode & 0o777).toBe(SECRETS.fileMode);
    await expect(io.create(Buffer.from('two'))).rejects.toThrow();
    await io.replace(Buffer.from('three'));
    expect(readFileSync(file, 'utf8')).toBe('three');
    expect(statSync(file).mode & 0o777).toBe(SECRETS.fileMode);
  });
});

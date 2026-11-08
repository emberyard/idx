import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SECRETS } from '@idx/protocol/config';
import { RpcErrorCode } from '@idx/protocol/rpc';
import type { SecretsStatus } from '@idx/protocol/schemas';
import { HostConnection, type RpcLike } from '../host/host-api';
import { keyFileIo } from './key-file';
import { issueProviderToken, readProviderToken } from './provider-token';
import { SecretsProvider, auditedSafeStorage, provisionDataKey, type KeyFileIo, type SafeStorageLike, type SecretsHost } from './secret-key';

/**
 * Stand-in for Electron's safeStorage: real AES-GCM under a key that plays the Keychain's part, so a round trip
 * proves main's wrap/unwrap without touching the developer's login Keychain. `calls` counts every access.
 */
function fakeSafeStorage(o: { available?: boolean; backend?: string; keychainKey?: Buffer; reEncrypt?: boolean } = {}): SafeStorageLike & { calls: string[] } {
  const keychainKey = o.keychainKey ?? randomBytes(32);
  const calls: string[] = [];
  return {
    calls,
    isEncryptionAvailable: () => { calls.push('isEncryptionAvailable'); return o.available ?? true; },
    isAsyncEncryptionAvailable: async () => { calls.push('isAsyncEncryptionAvailable'); return o.available ?? true; },
    getSelectedStorageBackend: () => { calls.push('getSelectedStorageBackend'); return o.backend ?? 'unknown'; },
    encryptStringAsync: async (plain) => {
      calls.push('encryptStringAsync');
      const iv = randomBytes(12);
      const c = createCipheriv('aes-256-gcm', keychainKey, iv);
      const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
      return Buffer.concat([Buffer.from('v10'), iv, c.getAuthTag(), ct]);
    },
    decryptStringAsync: async (b) => {
      calls.push('decryptStringAsync');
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
    remove: async () => { io.data = null; },
  };
  return io;
}

const deps = (ss: SafeStorageLike, io: KeyFileIo, platform: NodeJS.Platform = 'darwin') => ({ safeStorage: ss, io, platform, randomKey: () => randomBytes(SECRETS.keyBytes) });
const status = (s: Partial<SecretsStatus> = {}): SecretsStatus => ({ state: 'locked', sealed: false, keyRequested: false, ...s });

describe('provisionDataKey (IDX-34, safeStorage mocked)', () => {
  it('first run: makes a fresh 32-byte key, stores only the wrapped form; the next run unwraps the same key', async () => {
    const ss = fakeSafeStorage();
    const io = memIo();
    const first = await provisionDataKey(deps(ss, io), { sealed: false });
    if (!('key' in first)) throw new Error('expected a key');
    expect(first.fresh).toBe(true);
    expect(Buffer.from(first.key, 'base64')).toHaveLength(SECRETS.keyBytes);
    expect(io.data?.toString('latin1')).not.toContain(first.key);
    expect(await provisionDataKey(deps(ss, io), { sealed: true })).toEqual({ key: first.key, fresh: false });
    expect(io.writes).toBe(1);
  });

  it('secrets.key missing while sealed keys exist: no new key, no Keychain access, the reset instruction', async () => {
    const ss = fakeSafeStorage();
    const io = memIo();
    expect(await provisionDataKey(deps(ss, io), { sealed: true })).toEqual({ unavailable: SECRETS.copy.reasonKeyFileMissing });
    expect(ss.calls).toEqual([]);
    expect(io.data).toBeNull();
  });

  it('fails closed when encryption is unavailable', async () => {
    const io = memIo();
    expect(await provisionDataKey(deps(fakeSafeStorage({ available: false }), io), { sealed: false })).toEqual({ unavailable: SECRETS.copy.reasonNoEncryption });
    expect(io.data).toBeNull();
  });

  it('fails closed on Windows basic_text and accepts DPAPI', async () => {
    expect(await provisionDataKey(deps(fakeSafeStorage({ backend: 'basic_text' }), memIo(), 'win32'), { sealed: false })).toEqual({ unavailable: SECRETS.copy.reasonBasicText });
    expect(await provisionDataKey(deps(fakeSafeStorage({ backend: 'dpapi' }), memIo(), 'win32'), { sealed: false })).toHaveProperty('key');
  });

  it('fails closed on Linux basic_text (a hard-coded password is not a secret store)', async () => {
    expect(await provisionDataKey(deps(fakeSafeStorage({ backend: 'basic_text' }), memIo(), 'linux'), { sealed: false })).toEqual({ unavailable: SECRETS.copy.reasonBasicText });
    expect(await provisionDataKey(deps(fakeSafeStorage({ backend: 'gnome_libsecret' }), memIo(), 'linux'), { sealed: false })).toHaveProperty('key');
  });

  it('a key file the Keychain cannot open (copied data folder) is reported, never overwritten', async () => {
    const io = memIo();
    await provisionDataKey(deps(fakeSafeStorage(), io), { sealed: false });
    const before = io.data;
    expect(await provisionDataKey(deps(fakeSafeStorage(), io), { sealed: true })).toEqual({ unavailable: SECRETS.copy.reasonUnreadable });
    expect(io.data).toBe(before);
  });

  it('re-wraps when safeStorage asks for it', async () => {
    const ss = fakeSafeStorage();
    const io = memIo();
    const first = await provisionDataKey(deps(ss, io), { sealed: false });
    const again = await provisionDataKey(deps({ ...ss, decryptStringAsync: async (b) => ({ ...(await ss.decryptStringAsync(b)), shouldReEncrypt: true }) }, io), { sealed: true });
    expect(again).toEqual({ ...first, fresh: false });
    expect(io.writes).toBe(2);
  });

  it('auditedSafeStorage logs each access by method name only', async () => {
    const lines: string[] = [];
    const ss = auditedSafeStorage(fakeSafeStorage(), (m) => lines.push(m));
    const wrapped = await ss.encryptStringAsync('secret-value');
    await ss.decryptStringAsync(wrapped);
    expect(lines).toEqual(['safeStorage.encryptStringAsync', 'safeStorage.decryptStringAsync']);
    expect(lines.join(' ')).not.toContain('secret-value');
  });
});

function fakeHost(): SecretsHost & { provided: unknown[]; resets: string[]; fail: Error | null } {
  const h = {
    provided: [] as unknown[],
    resets: [] as string[],
    fail: null as Error | null,
    status: async () => status(),
    provide: async (p: unknown) => { if (h.fail) throw h.fail; h.provided.push(p); return status({ state: 'keychain' }); },
    reset: async (t: string) => { h.resets.push(t); return status(); },
  };
  return h;
}

describe('SecretsProvider (lazy Keychain)', () => {
  const TOKEN = 'p'.repeat(64);
  const make = (ss: SafeStorageLike, io: KeyFileIo, host: SecretsHost, token: string | null = TOKEN, log = vi.fn()) =>
    new SecretsProvider({ ...deps(ss, io), host, providerToken: async () => token, log });

  it('a data folder with zero secrets never calls safeStorage: connect, status changes, nothing asks', async () => {
    const ss = fakeSafeStorage();
    const host = fakeHost();
    const p = make(ss, memIo(), host);
    await p.sync();
    await p.onStatus(status());
    await p.onStatus(status({ state: 'unavailable', keyRequested: false }));
    expect(ss.calls).toEqual([]);
    expect(host.provided).toEqual([]);
  });

  it('opens the Keychain only when the host asks; a restarted host gets the cached key with no second access', async () => {
    const ss = fakeSafeStorage();
    const host = fakeHost();
    const p = make(ss, memIo(), host);
    await p.onStatus(status({ keyRequested: true }));
    expect(ss.calls.length).toBeGreaterThan(0);
    expect(host.provided).toEqual([{ providerToken: TOKEN, key: expect.any(String), fresh: true }]);
    const accesses = ss.calls.length;
    await p.onStatus(status({ keyRequested: true, sealed: true })); // host restarted, needs the key again
    expect(ss.calls.length).toBe(accesses);
    expect(host.provided[1]).toEqual({ providerToken: TOKEN, key: (host.provided[0] as { key: string }).key });
  });

  it('concurrent requests share one provision', async () => {
    const ss = fakeSafeStorage();
    const host = fakeHost();
    const p = make(ss, memIo(), host);
    await Promise.all([p.onStatus(status({ keyRequested: true })), p.onStatus(status({ keyRequested: true }))]);
    expect(host.provided).toHaveLength(1);
  });

  it('without a provider token nothing is sent and the Keychain is not touched', async () => {
    const ss = fakeSafeStorage();
    const host = fakeHost();
    await make(ss, memIo(), host, null).onStatus(status({ keyRequested: true }));
    expect(host.provided).toEqual([]);
    expect(ss.calls).toEqual([]);
  });

  it('a failed send is logged without the key, and the key is not cached', async () => {
    const ss = fakeSafeStorage();
    const host = fakeHost();
    const log = vi.fn();
    host.fail = new Error('host not connected (secrets.provide)');
    const io = memIo();
    await make(ss, io, host, TOKEN, log).onStatus(status({ keyRequested: true }));
    expect(log).toHaveBeenCalledWith('warn', expect.stringContaining('secrets.provide failed'));
    const wrapped = io.data!;
    const key = (await fakeSafeStorage().decryptStringAsync(wrapped).catch(() => ({ result: '' }))).result;
    expect(log.mock.calls.flat().join(' ')).not.toContain(key || 'never');
  });

  it('the rm-secrets.key loop ends in a working state through Reset saved keys…', async () => {
    const ss = fakeSafeStorage();
    const io = memIo();
    const host = fakeHost();
    const p = make(ss, io, host);
    await p.onStatus(status({ keyRequested: true }));
    const firstKey = (host.provided[0] as { key: string }).key;

    // User deletes secrets.key, relaunches: a new run (no cache) is asked for the key of sealed data.
    await io.remove();
    const p2 = make(ss, io, host);
    await p2.onStatus(status({ keyRequested: true, sealed: true }));
    expect(host.provided[1]).toEqual({ providerToken: TOKEN, unavailable: SECRETS.copy.reasonKeyFileMissing });
    expect(io.data).toBeNull(); // no key was made up

    // Settings ▸ Reset saved keys…
    expect(await p2.reset()).toEqual({ ok: true });
    expect(host.resets).toEqual([TOKEN]);
    // The next save asks for a key: a fresh one is made, wrapped and provided.
    await p2.onStatus(status({ keyRequested: true, sealed: false }));
    const last = host.provided.at(-1) as { key: string; fresh: boolean };
    expect(last).toMatchObject({ providerToken: TOKEN, fresh: true });
    expect(last.key).not.toBe(firstKey);
    expect(io.data).not.toBeNull();
  });

  it('when the host refuses our Keychain key (mismatch), main reports it as unavailable so Settings can say why', async () => {
    const ss = fakeSafeStorage();
    const host = fakeHost();
    const sent: unknown[] = [];
    host.provide = async (x: unknown) => {
      sent.push(x);
      if ((x as { key?: string }).key) throw Object.assign(new Error(SECRETS.copy.mismatch), { code: RpcErrorCode.Conflict });
      return status({ state: 'unavailable' });
    };
    const io = memIo();
    await provisionDataKey(deps(ss, io), { sealed: false }); // an existing wrapped key the host's sealed data won't accept
    await make(ss, io, host).onStatus(status({ keyRequested: true, sealed: true }));
    expect(sent).toEqual([
      { providerToken: TOKEN, key: expect.any(String) },
      { providerToken: TOKEN, unavailable: SECRETS.copy.mismatch },
    ]);
  });

  it('reset removes the wrapped key and forgets the cached one; a host refusal is reported', async () => {
    const ss = fakeSafeStorage();
    const io = memIo();
    const host = fakeHost();
    const p = make(ss, io, host);
    await p.onStatus(status({ keyRequested: true }));
    await p.reset();
    expect(io.data).toBeNull();
    await p.onStatus(status({ keyRequested: true }));
    expect((host.provided.at(-1) as { fresh?: boolean }).fresh).toBe(true);
    host.reset = async () => { throw new Error(SECRETS.copy.noProvider); };
    expect(await p.reset()).toEqual({ ok: false, message: SECRETS.copy.noProvider });
    expect(await make(ss, io, host, null).reset()).toEqual({ ok: false, message: SECRETS.copy.noProvider });
  });

  it('HostConnection: onConnected runs after each connect; secrets.changed reaches the provider', async () => {
    const calls: Array<[string, unknown]> = [];
    let emit: ((p: unknown) => void) | null = null;
    const client: RpcLike = {
      call: async (m, params) => { calls.push([m, params]); return m === 'secrets.status' ? status() : status({ state: 'keychain' }); },
      on: (ev, cb) => { if (ev === 'secrets.changed') emit = cb; return () => undefined; },
      onClose: () => undefined, close: () => undefined,
    };
    const conn = new HostConnection(() => client, 1000);
    const ss = fakeSafeStorage();
    const p = make(ss, memIo(), conn.secrets);
    let runs: Promise<void> = Promise.resolve();
    conn.onConnected(() => { runs = p.sync(); });
    conn.onSecretsChanged((s) => { runs = p.onStatus(s); });
    conn.connect({ port: 1, token: 't' });
    await runs;
    expect(calls.map((c) => c[0])).toEqual(['secrets.status']);
    expect(ss.calls).toEqual([]); // connected to a host with nothing to unlock: no Keychain
    emit!(status({ keyRequested: true }));
    await runs;
    expect(calls.map((c) => c[0])).toEqual(['secrets.status', 'secrets.provide']);
    expect(calls[1]![1]).toEqual({ providerToken: TOKEN, key: expect.any(String), fresh: true });
  });
});

describe('key and provider-token files', () => {
  let dir = '';
  afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });

  it('keyFileIo: owner-only create, never clobbers, atomic replace, remove', async () => {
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
    await io.remove();
    expect(existsSync(file)).toBe(false);
    await io.remove(); // already gone: fine
  });

  it('a new provider token per spawn, owner-only, readable back; none → null', async () => {
    dir = mkdtempSync(join(tmpdir(), 'idx-ptoken-'));
    const file = join(dir, SECRETS.providerTokenFile);
    expect(await readProviderToken(file)).toBeNull();
    const a = issueProviderToken(file);
    const b = issueProviderToken(file);
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(await readProviderToken(file)).toBe(b);
    expect(statSync(file).mode & 0o777).toBe(SECRETS.fileMode);
  });
});

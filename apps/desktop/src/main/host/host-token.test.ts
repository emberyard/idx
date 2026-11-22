import { describe, expect, it, vi } from 'vitest';
import type { SafeStorageLike } from '../secrets/secret-key';
import { resolveHostToken, type HostTokenDeps } from './host-token';

/** A stand-in secure store: "sealing" reverses the text, so the test can see it is never stored plain. */
function store(over: Partial<SafeStorageLike> = {}): SafeStorageLike {
  return {
    isEncryptionAvailable: () => true,
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async (p) => Buffer.from([...p].reverse().join('')),
    decryptStringAsync: async (b) => ({ result: [...b.toString()].reverse().join(''), shouldReEncrypt: false }),
    getSelectedStorageBackend: vi.fn(() => 'keychain'),
    ...over,
  };
}
function deps(over: Partial<HostTokenDeps> = {}): HostTokenDeps & { written: Buffer[] } {
  const written: Buffer[] = [];
  return { safeStorage: store(), platform: 'darwin', read: () => written.at(-1) ?? null, write: (b) => { written.push(b); }, liveHostWithoutToken: false, secureStoreInUse: true, log: () => {}, written, ...over };
}

describe('IDX-1334 the host token for this desktop run', () => {
  it('makes a fresh 64-hex token and keeps only a sealed copy (never the plain token)', async () => {
    const d = deps();
    const t = await resolveHostToken(d);
    expect(t).toMatch(/^[a-f0-9]{64}$/);
    expect(d.written).toHaveLength(1);
    expect(d.written[0]!.toString()).not.toContain(t);
    expect(d.safeStorage.getSelectedStorageBackend).not.toHaveBeenCalled(); // macOS: never asked (it can prompt the Keychain)
  });

  it('a relaunch with the host still running adopts it with the unsealed token', async () => {
    const d = deps();
    const first = await resolveHostToken(d);
    expect(await resolveHostToken({ ...d, liveHostWithoutToken: true })).toBe(first);
    // No live host: a new token, even with a copy on disk.
    expect(await resolveHostToken({ ...d, liveHostWithoutToken: false })).not.toBe(first);
  });

  it('a data folder that keeps no key in the secure store never touches it (no copy; a crash relaunch restarts the host)', async () => {
    const encryptStringAsync = vi.fn(async (p: string) => Buffer.from(p));
    const d = deps({ secureStoreInUse: false, safeStorage: store({ encryptStringAsync }), liveHostWithoutToken: true });
    expect(await resolveHostToken(d)).toMatch(/^[a-f0-9]{64}$/);
    expect(encryptStringAsync).not.toHaveBeenCalled();
    expect(d.written).toHaveLength(0);
  });

  it('a copy that cannot be opened, or a Linux store with a hard-coded password, gives a new token', async () => {
    const d = deps({ liveHostWithoutToken: true, read: () => Buffer.from('x'), safeStorage: store({ decryptStringAsync: async () => { throw new Error('locked'); } }) });
    expect(await resolveHostToken(d)).toMatch(/^[a-f0-9]{64}$/);
    const linux = deps({ platform: 'linux', safeStorage: store({ getSelectedStorageBackend: () => 'basic_text' }) });
    await resolveHostToken(linux);
    expect(linux.written).toHaveLength(0);
  });
});

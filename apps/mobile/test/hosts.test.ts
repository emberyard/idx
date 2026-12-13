import { beforeEach, describe, expect, it, jest } from '@jest/globals';

const mockStore = new Map<string, string>();
const mockCalls: Array<{ fn: string; options: unknown }> = [];
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
  getItemAsync: jest.fn(async (k: string, o: unknown) => { mockCalls.push({ fn: 'get', options: o }); return mockStore.get(k) ?? null; }),
  setItemAsync: jest.fn(async (k: string, v: string, o: unknown) => { mockCalls.push({ fn: 'set', options: o }); mockStore.set(k, v); }),
  deleteItemAsync: jest.fn(async (k: string, o: unknown) => { mockCalls.push({ fn: 'delete', options: o }); mockStore.delete(k); }),
}));

// eslint-disable-next-line import/first -- after the mock
import { addHost, forgetHost, hasAwayAddress, loadHosts, type PairedHost } from '../src/hosts';
import { PHONE_REMOTE } from '@idx/protocol/config';

const host = (origin: string, token = 'a'.repeat(64)): PairedHost => ({ origin, deviceId: 'd', token, label: origin, pairedAt: 1 });

describe('device token in the Keychain', () => {
  beforeEach(() => { mockStore.clear(); mockCalls.length = 0; });

  it('stores this device only, unlocked only (never iCloud Keychain), under one key', async () => {
    await addHost(host('https://a.ts.net'));
    expect([...mockStore.keys()]).toEqual([PHONE_REMOTE.native.secureKeys.hosts]);
    expect(mockCalls.every((c) => (c.options as { keychainAccessible?: string }).keychainAccessible === 'WHEN_UNLOCKED_THIS_DEVICE_ONLY')).toBe(true);
    expect(await loadHosts()).toEqual([host('https://a.ts.net')]);
  });

  it('re-pairing the same Mac replaces it and puts it first; forgetting the last one deletes the entry', async () => {
    await addHost(host('https://a.ts.net'));
    await addHost(host('https://b.ts.net'));
    await addHost(host('https://a.ts.net', 'b'.repeat(64)));
    expect((await loadHosts()).map((h) => [h.origin, h.token[0]])).toEqual([['https://a.ts.net', 'b'], ['https://b.ts.net', 'a']]);
    await forgetHost('https://a.ts.net');
    await forgetHost('https://b.ts.net');
    expect(mockStore.size).toBe(0);
    expect(await loadHosts()).toEqual([]);
  });

  it('a damaged entry reads as not paired', async () => {
    mockStore.set(PHONE_REMOTE.native.secureKeys.hosts, '{not json');
    expect(await loadHosts()).toEqual([]);
    mockStore.set(PHONE_REMOTE.native.secureKeys.hosts, JSON.stringify([{ origin: 'x', token: 'short' }, host('https://ok.ts.net')]));
    expect((await loadHosts()).map((h) => h.origin)).toEqual(['https://ok.ts.net']);
  });
});

describe('an address that works away from home (IDX-1682)', () => {
  it('is known from the Tailscale or away address, not from home addresses alone', () => {
    expect(hasAwayAddress(host('https://mac.tail1.ts.net'))).toBe(true);
    expect(hasAwayAddress({ ...host('http://mac.local:47625'), addresses: ['https://mac.tail1.ts.net'] })).toBe(true);
    expect(hasAwayAddress(host('http://mac.local:47625'))).toBe(false);
  });
});

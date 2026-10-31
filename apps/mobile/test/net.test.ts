import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { parsePairingUrl, retryDelay } from '@idx/phone-core';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { pair } from '../src/net';

const origFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = origFetch; });

describe('pairing from the app', () => {
  it('posts the scanned code as the native client and keeps the token only from the reply body', async () => {
    const token = 'c'.repeat(64);
    const seen: Array<{ url: string; init: RequestInit | undefined }> = [];
    globalThis.fetch = jest.fn(async (url: unknown, init?: RequestInit) => {
      seen.push({ url: String(url), init });
      return { status: 200, json: async () => ({ ok: true, token, deviceId: 'dev1' }) } as Response;
    }) as typeof fetch;
    const t = parsePairingUrl('https://studio.tail1.ts.net/pair#ABCD2345')!;
    const r = await pair(t, 'iPhone');
    expect(r).toMatchObject({ ok: true, host: { origin: 'https://studio.tail1.ts.net', token, deviceId: 'dev1', label: 'studio.tail1.ts.net' } });
    expect(seen).toHaveLength(1);
    expect(seen[0]!.url).toBe('https://studio.tail1.ts.net/api/pair');
    expect(seen[0]!.url).not.toContain('ABCD2345');
    expect(JSON.parse(String(seen[0]!.init?.body))).toEqual({ code: 'ABCD2345', name: 'iPhone', client: PHONE_REMOTE.native.pairClient });
  });

  it('says why pairing failed, in the pairing page words', async () => {
    for (const [status, error] of [[403, 'wrong'], [410, 'expired'], [429, 'limited'], [409, 'full'], [500, 'failed']] as const) {
      globalThis.fetch = jest.fn(async () => ({ status, json: async () => ({ error }) }) as Response) as typeof fetch;
      expect(await pair({ origin: 'https://x.ts.net', code: 'ABCD2345' }, 'iPhone')).toEqual({ ok: false, error });
    }
    // A Mac on an IDX from before the native app refuses the request itself (403 {error:'failed'}): not a wrong code.
    globalThis.fetch = jest.fn(async () => ({ status: 403, json: async () => ({ error: 'failed' }) }) as Response) as typeof fetch;
    expect(await pair({ origin: 'https://x.ts.net', code: 'ABCD2345' }, 'iPhone')).toEqual({ ok: false, error: 'outdated' });
    globalThis.fetch = jest.fn(async () => { throw new Error('offline'); }) as typeof fetch;
    expect(await pair({ origin: 'https://x.ts.net', code: 'ABCD2345' }, 'iPhone')).toEqual({ ok: false, error: 'failed' });
  });

  it('reconnects with growing waits', () => {
    expect(retryDelay(0)).toBeLessThan(retryDelay(3));
    expect(retryDelay(99)).toBe(PHONE_REMOTE.app.retryMs.at(-1));
  });
});

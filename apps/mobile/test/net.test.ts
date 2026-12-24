import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { parsePairingUrl, retryDelay } from '@idx/phone-core';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_COMPAT } from '@idx/protocol/config-compat';
import { APP_VERSION } from '../src/appInfo';
import { connect, loadHome, pair } from '../src/net';
import { originsOf, type PairedHost } from '../src/hosts';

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
    // IDX-746: the Mac is asked what it is first; the code goes only in the POST body.
    expect(seen.map((x) => x.url)).toEqual(['https://studio.tail1.ts.net/api/info', 'https://studio.tail1.ts.net/api/pair']);
    expect(seen.every((x) => !x.url.includes('ABCD2345'))).toBe(true);
    expect(JSON.parse(String(seen[1]!.init?.body))).toEqual({
      code: 'ABCD2345', name: 'iPhone', client: PHONE_REMOTE.native.pairClient, appVersion: APP_VERSION, protocol: PHONE_COMPAT.protocol, features: PHONE_COMPAT.features.map((f) => f.id),
      // IDX-1373: what this phone is (kind, iOS, channel, build), shown on the Mac; never a secret.
      device: expect.objectContaining({ channel: 'stable' }),
    });
  });

  it('says why pairing failed, in the pairing page words', async () => {
    for (const [status, error] of [[403, 'wrong'], [410, 'expired'], [429, 'limited'], [409, 'full'], [500, 'failed']] as const) {
      globalThis.fetch = jest.fn(async () => ({ status, json: async () => ({ error }) }) as Response) as typeof fetch;
      expect(await pair({ origin: 'https://x.ts.net', code: 'ABCD2345' }, 'iPhone')).toMatchObject({ ok: false, error });
    }
    // A Mac on an IDX from before the native app refuses the request itself (403 {error:'failed'}): not a wrong code.
    // IDX-746: nor is a 403 whose body cannot be read.
    globalThis.fetch = jest.fn(async () => ({ status: 403, json: async () => { throw new SyntaxError('html'); } }) as unknown as Response) as typeof fetch;
    expect(await pair({ origin: 'https://x.ts.net', code: 'ABCD2345' }, 'iPhone')).toMatchObject({ ok: false, error: 'outdated' });
    globalThis.fetch = jest.fn(async () => ({ status: 403, json: async () => ({ error: 'failed' }) }) as Response) as typeof fetch;
    expect(await pair({ origin: 'https://x.ts.net', code: 'ABCD2345' }, 'iPhone')).toMatchObject({ ok: false, error: 'outdated' });
    const offline: string[] = [];
    globalThis.fetch = jest.fn(async (url: unknown) => { offline.push(String(url)); throw new Error('offline'); }) as typeof fetch;
    expect(await pair({ origin: 'https://x.ts.net', code: 'ABCD2345' }, 'iPhone')).toMatchObject({ ok: false, error: 'failed' });
    expect(offline).toEqual(['https://x.ts.net/api/info']);
  });

  it('reconnects with growing waits', () => {
    expect(retryDelay(0)).toBeLessThan(retryDelay(3));
    expect(retryDelay(99)).toBe(PHONE_REMOTE.app.retryMs.at(-1));
  });

  it('IDX-746: asks the Mac first, and a Mac that is too old or too new is told apart before the code is sent', async () => {
    const info = (over: Record<string, unknown>) => ({ app: 'idx', hostVersion: '0.1.60', protocol: { current: 1, min: 1 }, features: [], pairing: { native: true }, ...over });
    const run = async (infoBody: unknown) => {
      const urls: string[] = [];
      globalThis.fetch = jest.fn(async (url: unknown) => { urls.push(String(url)); return { status: 200, json: async () => infoBody } as Response; }) as typeof fetch;
      return { urls, r: await pair({ origin: 'https://x.ts.net', code: 'ABCD2345' }, 'iPhone') };
    };
    const tooNew = await run(info({ protocol: { current: 3, min: 2 } }));
    expect(tooNew.r).toMatchObject({ ok: false, error: 'appOutdated' });
    expect(tooNew.urls).toEqual(['https://x.ts.net/api/info']); // no code sent
    const noNative = await run(info({ pairing: { native: false } }));
    expect(noNative.r).toMatchObject({ ok: false, error: 'outdated' });
    expect(noNative.urls).toEqual(['https://x.ts.net/api/info']);
  });
});

describe('away from home (IDX-1113)', () => {
  it('refuses to send a code to a plain http address that is not home or Tailscale, before any request is made', async () => {
    const seen: string[] = [];
    globalThis.fetch = jest.fn(async (url: unknown) => { seen.push(String(url)); throw new Error('no network'); }) as typeof fetch;
    expect(await pair({ origin: 'http://mac.example.com', code: 'ABCD2345' }, 'iPhone')).toMatchObject({ ok: false, error: 'plain' });
    expect(await pair({ origin: 'http://8.8.8.8:47624', code: 'ABCD2345' }, 'iPhone')).toMatchObject({ ok: false, error: 'plain' });
    expect(seen).toEqual([]);
    // Home and Tailscale http are still allowed (they are asked).
    await pair({ origin: 'http://192.168.1.4:47624', code: 'ABCD2345' }, 'iPhone');
    expect(seen).toEqual(['http://192.168.1.4:47624/api/info']);
  });

  it('keeps the other addresses the Mac sent at pairing, and drops any that are plain http to the internet', async () => {
    const token = 'c'.repeat(64);
    globalThis.fetch = jest.fn(async (url: unknown) => String(url).endsWith('/api/info')
      ? ({ status: 401, json: async () => ({}) } as Response)
      : ({ status: 200, json: async () => ({ ok: true, token, deviceId: 'd', addresses: ['http://192.168.1.4:47624', 'http://evil.example.com', 'https://mac.example.com', 'junk', 5] }) } as Response)) as typeof fetch;
    const r = await pair({ origin: 'https://studio.tail1.ts.net', code: 'ABCD2345' }, 'iPhone');
    expect(r.ok && r.host.addresses).toEqual(['http://192.168.1.4:47624', 'https://mac.example.com']);
  });

  it('tries home first, then Tailscale, then away, whichever address it was paired on', () => {
    const h = (origin: string, addresses: string[]): PairedHost => ({ origin, deviceId: 'd', token: 'a'.repeat(64), label: 'x', pairedAt: 1, addresses });
    const room = `relay+wss://relay.example/v1/rooms/${'ab'.repeat(16)}`;
    expect(originsOf(h('https://mac.example.com', ['http://192.168.1.4:47624', 'https://studio.tail1.ts.net', room])))
      .toEqual(['https://studio.tail1.ts.net', room, 'https://mac.example.com']);
    // Paired over plain home Wi-Fi: home stays first.
    expect(originsOf(h('http://192.168.1.4:47624', ['https://mac.example.com']))).toEqual(['http://192.168.1.4:47624', 'https://mac.example.com']);
    // A damaged stored entry can never make the phone talk plain http to the internet.
    expect(originsOf(h('https://mac.example.com', ['http://evil.example.com']))).toEqual(['https://mac.example.com']);
  });

  it('connects to the first address and moves to the next when it does not answer', async () => {
    const opened: string[] = [];
    const real = globalThis.WebSocket;
    class FakeWs {
      readyState = 0;
      private l: Record<string, Array<(e: unknown) => void>> = {};
      constructor(url: string) {
        opened.push(url);
        setTimeout(() => { if (url.startsWith('wss://')) { this.readyState = 1; for (const f of this.l.open ?? []) f({}); } else { this.readyState = 3; for (const f of this.l.close ?? []) f({}); } }, 0);
      }
      send(): void { /* none */ }
      close(): void { this.readyState = 3; for (const f of this.l.close ?? []) f({}); }
      addEventListener(t: string, f: (e: unknown) => void): void { (this.l[t] ??= []).push(f); }
    }
    globalThis.WebSocket = FakeWs as unknown as typeof WebSocket;
    globalThis.fetch = jest.fn(async () => { throw new Error('no network'); }) as typeof fetch;
    try {
      const c = connect({ origin: 'http://192.168.1.4:47624', deviceId: 'd', token: 'a'.repeat(64), label: 'x', pairedAt: 1, addresses: ['https://mac.example.com'] });
      c.start();
      await new Promise<void>((r) => setTimeout(() => r(), 40));
      expect(opened.slice(0, 2)).toEqual(['ws://192.168.1.4:47624/ws', 'wss://mac.example.com/ws']);
      c.stop();
    } finally { globalThis.WebSocket = real; }
  });
});

describe('Home loads per section (IDX-746)', () => {
  it('one failing call leaves that section as it was; only when all fail does it throw', async () => {
    const ok = { 'project.list': [], 'session.list': [], 'attention.list': [], 'profile.list': [] } as Record<string, unknown>;
    const mk = (fail: string[]) => ({ call: async (m: string) => { if (fail.includes(m)) throw new Error(`${m} failed`); return ok[m] ?? (m === 'snooze.list' ? [] : null); } });
    await expect(loadHome(mk(['session.list', 'snooze.list']) as never)).resolves.toBeUndefined();
    await expect(loadHome(mk(['project.list', 'session.list', 'attention.list', 'profile.list']) as never)).rejects.toThrow('project.list failed');
  });
});

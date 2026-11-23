/**
 * @jest-environment node
 */
/* eslint-disable @typescript-eslint/no-require-imports, import/first -- copied into a checkout of a SHIPPED iPhone app's commit */
// IDX-1365: the phone side of scripts/compat/shipped-phones.mjs. This file is copied into apps/mobile/test/ of a checkout of the commit a
// shipped iPhone app was built from, and run with that checkout's own jest, so the code under test is exactly the app's embedded JS:
// scan the QR the Mac shows (its own parser), pair (its own `pair()`: every request it makes), keep the pairing (its own Keychain code),
// then connect and make one call (its own `connect()`). Network: real sockets to the test Mac on loopback.
import { expect, it, jest } from '@jest/globals';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
  getItemAsync: jest.fn(async (k: string) => mockStore.get(k) ?? null),
  setItemAsync: jest.fn(async (k: string, v: string) => { mockStore.set(k, v); }),
  deleteItemAsync: jest.fn(async (k: string) => { mockStore.delete(k); }),
}));

const OUT = process.env.IDX_COMPAT_OUT ?? '';
type Res = { status: number; ok: boolean; json(): Promise<unknown>; text(): Promise<string>; clone(): Res };

/** The app's `fetch`, over node:http (the jest preset's own fetch does not reach a real socket). */
function nodeFetch(log: string[]) {
  const http = require('node:http');
  const mk = (status: number, body: string): Res => ({ status, ok: status >= 200 && status < 300, json: async () => JSON.parse(body), text: async () => body, clone: () => mk(status, body) });
  return (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }): Promise<Res> => new Promise((ok, fail) => {
    const req = http.request(url, { method: init?.method ?? 'GET', headers: init?.headers ?? {} }, (res: { statusCode: number; on: (e: string, f: (b?: unknown) => void) => void }) => {
      let b = '';
      res.on('data', (c) => { b += String(c); });
      res.on('end', () => { log.push(`phone ${init?.method ?? 'GET'} ${new URL(url).port ? `:${new URL(url).port}` : ''}${new URL(url).pathname} -> ${res.statusCode}`); ok(mk(res.statusCode, b)); });
    });
    req.on('error', (e: unknown) => { log.push(`phone ${init?.method ?? 'GET'} ${url} -> THREW`); fail(e); });
    init?.signal?.addEventListener('abort', () => req.destroy(new Error('aborted')));
    if (init?.body) req.write(init.body);
    req.end();
  });
}

(OUT ? it : it.skip)('a shipped iPhone app pairs by QR and connects', async () => {
  const log: string[] = [];
  const result: { parsed: boolean; pair: string; connect: string; log: string[] } = { parsed: false, pair: 'not tried', connect: 'not tried', log };
  (globalThis as { fetch: unknown }).fetch = nodeFetch(log);
  const WS = require(process.env.IDX_COMPAT_WS!).WebSocket;
  (globalThis as { WebSocket: unknown }).WebSocket = class extends WS {
    // IDX-1372: as on a real iPhone. React Native's WebSocket there is SocketRocket, which ALWAYS sends `Origin: http://<host>[:port]` of
    // the URL it dials (SRHTTPConnectMessage.m: Origin = SRURLOrigin(url)). Node's `ws` sends none, which hid a 403 on the sealed path.
    constructor(url: string, p?: unknown, o?: { headers?: Record<string, string> }) {
      const u = new URL(url);
      const origin = `${u.protocol === 'wss:' ? 'https' : 'http'}://${u.host}`;
      super(url, p as never, { ...(o ?? {}), headers: { ...(o?.headers ?? {}), Origin: origin } } as never);
      log.push(`phone socket ${u.port ? `:${u.port}` : ''}${u.pathname}`);
      this.on('unexpected-response', (_q: unknown, res: { statusCode?: number }) => log.push(`phone socket ${u.port ? `:${u.port}` : ''}${u.pathname} -> ${res.statusCode ?? '?'}`));
    }
  };
  // A binary with the device key (Secure Enclave + random source): the app's own software stand-in, as its tests use. Older binaries
  // have no such module in their JS at all.
  if (process.env.IDX_COMPAT_KEY === 'on') {
    const { p256 } = require('@noble/curves/nist.js');
    const { randomBytes } = require('@noble/hashes/utils.js');
    const secret = p256.utils.randomSecretKey();
    require('../src/secure/device').deviceSecurityOverride.current = {
      secureEnclave: false, random: (n: number) => randomBytes(n),
      publicKey: async () => Buffer.from(p256.getPublicKey(secret, false)).toString('base64'),
      sign: async (m: Uint8Array) => p256.sign(m, secret, { prehash: true, format: 'der' }),
    };
  }
  const { parsePairingUrl } = require('@idx/phone-core');
  const { addHost } = require('../src/hosts');
  const { connect, pair } = require('../src/net');
  try {
    const t0 = Date.now();
    while (!existsSync(join(OUT, 'qr.txt')) && Date.now() - t0 < 120_000) await new Promise((r) => setTimeout(r, 100));
    const scanned = parsePairingUrl(readFileSync(join(OUT, 'qr.txt'), 'utf8'));
    // IDX-1372: "typed" = the owner types the bare address and the code (Other ways to pair), so no sealed secret comes with it.
    const t = scanned && process.env.IDX_COMPAT_VIA === 'typed' ? require('@idx/phone-core').pairTargetFromTyped(scanned.origin, scanned.code) : scanned;
    result.parsed = t !== null;
    if (t) {
      const r = await pair(t, 'iPhone');
      result.pair = r.ok ? 'ok' : `error:${r.error}`;
      if (r.ok) {
        await addHost(r.host, r.replaced);
        const c = connect(r.host);
        c.start();
        await new Promise<void>((res) => { const off = c.onOnline(() => { off(); res(); }); setTimeout(res, 15_000); });
        result.connect = await Promise.race([
          c.call('session.list', {}).then((x: unknown[]) => `ok:${x.length}`, (e: unknown) => `error:${String(e)}`),
          new Promise<string>((res) => setTimeout(() => res('timeout'), 15_000)),
        ]);
        c.stop();
      }
    }
  } finally {
    writeFileSync(join(OUT, 'client.json'), JSON.stringify(result, null, 2));
  }
  expect(result.parsed).toBe(true);
}, 150_000);

import { afterEach, describe, expect, it, jest } from '@jest/globals';

jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));

// eslint-disable-next-line import/first -- after the mock
import { PHONE_REMOTE } from '@idx/protocol/config';
// eslint-disable-next-line import/first
import * as linkClient from '@idx/phone-relay/link';
// eslint-disable-next-line import/first
import { macText, pair, pairDetail, socketWhy } from '../src/net';
// eslint-disable-next-line import/first
import { deviceSecurityOverride, type DeviceSecurity } from '../src/secure/device';

/**
 * IDX-1365: "Could not pair. Check that your Mac is on" was shown when the Mac WAS reached and said no. Now the app says what failed:
 * not reached (`failed`), reached and the QR no longer valid (`qrClosed`), reached and refused (`refused`), or reached by an app that can
 * pair only in the clear while the Mac accepts only encrypted pairing on that Wi-Fi (`tooOld`).
 */
const origFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = origFetch; deviceSecurityOverride.current = undefined; jest.restoreAllMocks(); });
const home = 'http://192.168.1.4:47627';
const ROOM = 'ab'.repeat(16);
const SECRET = 'A'.repeat(43);
const info = { app: 'idx', hostVersion: '0.1.93', protocol: { current: 1, min: 1 }, features: ['link.v1'], pairing: { native: true }, link: { path: '/v1/link', room: ROOM } };
const json = (status: number, body: unknown): Response => ({ status, ok: status < 300, json: async () => body, clone() { return json(status, body); } }) as unknown as Response;
const key = (): DeviceSecurity => ({ secureEnclave: false, random: (n) => new Uint8Array(n).fill(7), publicKey: async () => 'k', sign: async () => new Uint8Array(1) });

describe('IDX-1365 pairing says what failed', () => {
  it('a Mac that never answers: failed (not reached)', async () => {
    deviceSecurityOverride.current = null;
    globalThis.fetch = jest.fn(async () => { throw new Error('offline'); }) as typeof fetch;
    expect(await pair({ origin: home, code: 'ABCDEFGH' }, 'iPhone')).toMatchObject({ ok: false, error: 'failed' });
  });

  it('an app without the sealed path, refused in the clear after the Mac answered (404 on its encrypted listener, 403 on the main one): tooOld', async () => {
    deviceSecurityOverride.current = null;
    for (const status of [PHONE_REMOTE.http.notFound, PHONE_REMOTE.http.forbidden]) {
      globalThis.fetch = jest.fn(async (url: unknown) => (String(url).endsWith('/api/info') ? json(200, info) : json(status, status === 403 ? { error: 'failed' } : null))) as typeof fetch;
      expect(await pair({ origin: home, code: 'ABCDEFGH', link: SECRET }, 'iPhone')).toMatchObject({ ok: false, error: 'tooOld' });
    }
    // IDX-1369: the fix is updating the app, never turning encryption off on the Mac.
    expect(PHONE_REMOTE.native.copy.pairReached.tooOld).toMatch(/update the IDX app on this iPhone/i);
    expect(PHONE_REMOTE.native.copy.pairReached.tooOld).not.toMatch(/unencrypted/i);
  });

  it('the Mac answered inside the seal and refused: qrClosed; a wrong code stays "wrong"; a seal never opened stays "failed"', async () => {
    deviceSecurityOverride.current = key();
    globalThis.fetch = jest.fn(async () => { throw new Error('nothing is asked in the clear'); }) as typeof fetch;
    const t = { origin: home, code: 'ABCDEFGH', link: SECRET, room: ROOM };
    const spy = jest.spyOn(linkClient, 'pairSealed');
    spy.mockResolvedValueOnce({ ok: false, error: 'failed', macRefused: true });
    expect(await pair(t, 'iPhone')).toMatchObject({ ok: false, error: 'qrClosed' });
    spy.mockResolvedValueOnce({ ok: false, error: 'wrong', macRefused: true });
    expect(await pair(t, 'iPhone')).toMatchObject({ ok: false, error: 'wrong' });
    spy.mockResolvedValueOnce({ ok: false, error: 'failed' });
    expect(await pair(t, 'iPhone')).toMatchObject({ ok: false, error: 'failed' });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('IDX-1373: the error card names the failed step: a sealed link refused at the upgrade (as an iPhone saw it) says what the socket said (ticket 1376: no status read from text, address masked)', async () => {
    deviceSecurityOverride.current = key();
    globalThis.fetch = jest.fn(async () => { throw new Error('nothing is asked in the clear'); }) as typeof fetch;
    const orig = globalThis.WebSocket;
    // React Native's WebSocket on iOS reports a refused upgrade as an error event with this message, then closes.
    (globalThis as { WebSocket: unknown }).WebSocket = class {
      readyState = 0;
      private l = new Map<string, ((e: unknown) => void)[]>();
      constructor() { setTimeout(() => { this.readyState = 3; for (const f of this.l.get('error') ?? []) f({ message: 'Received bad response code from server: 403.' }); for (const f of this.l.get('close') ?? []) f({}); }, 0); }
      addEventListener(t: string, f: (e: unknown) => void) { this.l.set(t, [...(this.l.get(t) ?? []), f]); }
      send() { /* never open */ }
      close() { /* closed */ }
    };
    try {
      const r = await pair({ origin: home, code: 'ABCDEFGH', link: SECRET, room: ROOM }, 'iPhone');
      expect(r).toEqual({ ok: false, error: 'failed', detail: 'step: open link · Received bad response code from server: 403. · 192.168.x.x:47627 · key on' });
    } finally {
      (globalThis as { WebSocket: unknown }).WebSocket = orig;
    }
  });

  it('IDX-1373: a Mac that never answers the probe says so, with no code or secret in the line', async () => {
    deviceSecurityOverride.current = null;
    globalThis.fetch = jest.fn(async () => { throw new Error('offline'); }) as typeof fetch;
    const r = await pair({ origin: home, code: 'ABCDEFGH' }, 'iPhone');
    expect(r).toEqual({ ok: false, error: 'failed', detail: 'step: ask Mac · no answer · 192.168.x.x:47627 · key off' });
    expect(JSON.stringify(r)).not.toContain('ABCDEFGH');
  });

  it('ticket 1376 (H-1, H-3, H-5): the Details line masks the address, cleans and caps Mac text, and reads a status only from a status', () => {
    expect(pairDetail('send code', 'http 403', 'http://192.168.1.4:47625', true)).toBe('step: send code · http 403 · 192.168.x.x:47625 · key on');
    expect(pairDetail('ask Mac', 'no answer', 'http://10.0.0.7', false)).toBe('step: ask Mac · no answer · 10.0.x.x · key off');
    expect(pairDetail('ask Mac', 'no answer', 'https://studio.tail1.ts.net', false)).toBe('step: ask Mac · no answer · studio.tail1.ts.net · key off');
    expect(macText('<b>wrong</b>\u202e é_{}')).toBe('bwrongb');
    expect(macText('x'.repeat(100))).toHaveLength(32);
    expect(macText('limited: 1.2.3.4 - ok')).toBe('limited: 1.2.3.4 - ok');
    expect(socketWhy({ status: 403 })).toBe('http 403');
    expect(socketWhy({ status: 42 })).toBe('closed');
    expect(socketWhy({ message: 'could not connect to 192.168.1.5' })).toBe('could not connect to 192.168.x.x');
    expect(socketWhy({ message: 'timeout 192' })).toBe('timeout 192');
    expect(socketWhy(null)).toBe('closed');
  });
});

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
import { pair } from '../src/net';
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
    expect(await pair({ origin: home, code: 'ABCDEFGH' }, 'iPhone')).toEqual({ ok: false, error: 'failed' });
  });

  it('an app without the sealed path, refused in the clear after the Mac answered (404 on its encrypted listener, 403 on the main one): tooOld', async () => {
    deviceSecurityOverride.current = null;
    for (const status of [PHONE_REMOTE.http.notFound, PHONE_REMOTE.http.forbidden]) {
      globalThis.fetch = jest.fn(async (url: unknown) => (String(url).endsWith('/api/info') ? json(200, info) : json(status, status === 403 ? { error: 'failed' } : null))) as typeof fetch;
      expect(await pair({ origin: home, code: 'ABCDEFGH', link: SECRET }, 'iPhone')).toEqual({ ok: false, error: 'tooOld' });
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
    expect(await pair(t, 'iPhone')).toEqual({ ok: false, error: 'qrClosed' });
    spy.mockResolvedValueOnce({ ok: false, error: 'wrong', macRefused: true });
    expect(await pair(t, 'iPhone')).toEqual({ ok: false, error: 'wrong' });
    spy.mockResolvedValueOnce({ ok: false, error: 'failed' });
    expect(await pair(t, 'iPhone')).toEqual({ ok: false, error: 'failed' });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});

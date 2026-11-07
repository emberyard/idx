import { describe, expect, it } from 'vitest';
import { FcmChannel } from '../src/phone/fcm.js';

describe('IDX-997 FCM channel', () => {
  const ch = new FcmChannel();
  const token = 'ExponentPushToken[abcdefghij1234]';

  it('stores an Expo token and does not call a push service', async () => {
    const t = ch.accept({ token, platform: 'android' });
    expect(ch.label()).toBe('android');
    expect(ch.key(t)).toBe(token);
    expect(ch.read(t)).toEqual(t);
    const sent = await ch.send();
    expect(sent).toEqual({ status: 0, body: 'deferred', deferred: true });
  });

  it('refuses a raw key', () => {
    expect(() => ch.accept({ token: 'secret', platform: 'android' })).toThrow(/Android push token/);
  });
});

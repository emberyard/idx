import { describe, expect, it } from '@jest/globals';
import { Platform } from 'react-native';
import { FCM_ALERTS_SUBSCRIBE, fcmSubscription } from '../src/pushDesign';
import { targetFromLink } from '../src/links';
import { keyboardBehavior } from '../src/keyboard';
import { secureStoreOptions } from '../src/secure';

describe('IDX-997 Android', () => {
  it('reads a pairing QR and an idx:// link, and rejects a token in the link', () => {
    expect(targetFromLink('https://mac.tail.ts.net/pair#23456789')?.origin).toBe('https://mac.tail.ts.net');
    expect(targetFromLink('idx://pair?origin=https%3A%2F%2Fmac.tail.ts.net&code=23456789')).toEqual({
      origin: 'https://mac.tail.ts.net', code: '23456789',
    });
    expect(targetFromLink('idx://pair?origin=https%3A%2F%2Fmac.tail.ts.net&code=' + 'a'.repeat(64))).toBeNull();
    expect(targetFromLink('https://evil.example/steal')).toBeNull();
  });

  it('accepts only an Expo push token for Android', () => {
    const token = 'ExponentPushToken[abcdefghij1234]';
    expect(FCM_ALERTS_SUBSCRIBE).toBe('phone.alerts.fcm.subscribe');
    expect(fcmSubscription(token)).toEqual({ channel: 'fcm', subscription: { token, platform: 'android' } });
    expect(fcmSubscription('fcm-secret-key')).toBeNull();
  });

  it('pads the keyboard on every platform and omits the iOS keychain flag off iOS', () => {
    expect(keyboardBehavior()).toBe('padding');
    const opts = secureStoreOptions();
    if (Platform.OS === 'ios') expect(opts.keychainAccessible).toBeDefined();
    else expect(opts.keychainAccessible).toBeUndefined();
  });
});

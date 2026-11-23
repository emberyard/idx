import { describe, expect, it, jest } from '@jest/globals';

const natives: Record<string, unknown> = {};
jest.mock('expo', () => ({ requireOptionalNativeModule: (name: string) => natives[name] ?? null }));

// eslint-disable-next-line import/first -- after the mock
import { deviceInfo } from '../src/deviceInfo';
// eslint-disable-next-line import/first
import { phoneDeviceLabel } from '@idx/protocol/config-phone-native';

/** IDX-1373: what the phone says it is comes only from what the binary has; nothing fails when a part is missing. */
describe('IDX-1373 deviceInfo', () => {
  it('this binary (no expo-device): kind, iOS, build number and channel; the generic "iPhone" name is not shown', () => {
    natives.ExponentConstants = { deviceName: 'iPhone', platform: { ios: { buildNumber: '2611231459' } } };
    delete natives.ExpoDevice;
    const d = deviceInfo();
    expect(d).toMatchObject({ build: '2611231459', name: 'iPhone', channel: 'stable' });
    expect(phoneDeviceLabel(d)).toMatch(/^iPhone · IDX app build 2611231459$/);
  });

  it('a later binary with expo-device and the name entitlement: the model and the owner\'s name', () => {
    natives.ExponentConstants = { deviceName: 'Rahul’s iPhone', platform: { ios: { buildNumber: '2612010900' } } };
    natives.ExpoDevice = { modelName: 'iPhone 18 Pro Max' };
    expect(phoneDeviceLabel(deviceInfo())).toBe('iPhone 18 Pro Max · Rahul’s iPhone · IDX app build 2612010900');
  });

  it('no native parts at all: still a usable answer', () => {
    delete natives.ExponentConstants;
    delete natives.ExpoDevice;
    expect(() => deviceInfo()).not.toThrow();
    expect(deviceInfo().channel).toBe('stable');
  });
});

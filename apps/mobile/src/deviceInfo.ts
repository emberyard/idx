import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import { cleanDeviceInfo, type PhoneDeviceInfo } from '@idx/protocol/config-phone-native';

/**
 * IDX-1373: what this phone says about itself when it pairs and on every connect, so the Mac can tell paired phones apart. JS only, from
 * what this binary already has: the kind and iOS version (React Native), the app's build number and the phone's name (`ExponentConstants`,
 * part of every Expo binary; iOS 16+ gives apps a generic "iPhone" as the name unless the app has Apple's user-assigned-device-name
 * entitlement), the channel and the JS build (set at bundle time). The marketing model ("iPhone 18 Pro Max") needs `expo-device`, which
 * this binary does not have: it is read when a later binary does. Nothing here prompts or fails.
 */
export function deviceInfo(): PhoneDeviceInfo {
  const out: Record<string, unknown> = {};
  try {
    const c = Platform.constants as { interfaceIdiom?: unknown; osVersion?: unknown };
    if (Platform.OS === 'ios') out.kind = c.interfaceIdiom === 'pad' ? 'iPad' : 'iPhone';
    if (c.osVersion !== undefined) out.os = String(c.osVersion);
  } catch { /* not known */ }
  out.channel = process.env.EXPO_PUBLIC_IDX_VARIANT === 'nightly' ? 'nightly' : 'stable';
  const sha = process.env.EXPO_PUBLIC_IDX_SHA ?? '';
  if (sha) out.js = sha.slice(0, 9);
  try {
    const k = requireOptionalNativeModule<{ deviceName?: unknown; platform?: { ios?: { buildNumber?: unknown } } }>('ExponentConstants');
    if (typeof k?.platform?.ios?.buildNumber === 'string') out.build = k.platform.ios.buildNumber;
    if (typeof k?.deviceName === 'string') out.name = k.deviceName;
  } catch { /* not in this binary */ }
  try {
    const d = requireOptionalNativeModule<{ modelName?: unknown }>('ExpoDevice');
    if (typeof d?.modelName === 'string') out.model = d.modelName;
  } catch { /* not in this binary */ }
  return cleanDeviceInfo(out) ?? {};
}

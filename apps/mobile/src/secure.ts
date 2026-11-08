import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

/**
 * Where a paired Mac's device token lives.
 * iOS: Keychain, this device only, while unlocked (never iCloud Keychain).
 * Android: expo-secure-store uses the Android Keystore (EncryptedSharedPreferences). The iOS
 * keychainAccessible flag is not an Android API and is omitted so the call does not fail.
 */
export function secureStoreOptions(): SecureStore.SecureStoreOptions {
  if (Platform.OS === 'ios') return { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
  return {};
}

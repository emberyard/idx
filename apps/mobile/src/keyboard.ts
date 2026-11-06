import { Platform, type KeyboardAvoidingViewProps } from 'react-native';

/**
 * Both platforms pad the composer above the keyboard.
 * Android used to pass `undefined`, which left the composer under the keyboard.
 * `app.json` also sets `softwareKeyboardLayoutMode` to `resize`.
 */
export function keyboardBehavior(): KeyboardAvoidingViewProps['behavior'] {
  return 'padding';
}

/** True on Android. Call sites that used to assume iPhone-only keep the check next to the behaviour. */
export function isAndroid(): boolean {
  return Platform.OS === 'android';
}

import type { KeyboardAvoidingViewProps } from 'react-native';

/**
 * Both platforms pad the composer above the keyboard.
 * Android used to pass `undefined`, which left the composer under the keyboard.
 * `app.json` also sets `softwareKeyboardLayoutMode` to `resize`.
 */
export function keyboardBehavior(): KeyboardAvoidingViewProps['behavior'] {
  return 'padding';
}

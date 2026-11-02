import { Vibration } from 'react-native';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';

/** A short buzz when Allow is armed or a confirm is accepted. No-op where the platform has no vibrator. */
export function tapHaptic(): void {
  Vibration.vibrate(PHONE_V2.hapticMs);
}

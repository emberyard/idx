import { Platform, Vibration } from 'react-native';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';

/**
 * A short buzz when Allow is armed or a confirm is accepted. iOS ignores the length and always buzzes for about 0.4 s, which feels
 * like an error, so on the iPhone this stays silent until the app has a real haptics module (the visible Undo line carries it).
 */
export function tapHaptic(): void {
  if (Platform.OS === 'ios') return;
  Vibration.vibrate(PHONE_V2.hapticMs);
}

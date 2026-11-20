import { Platform, Vibration } from 'react-native';
import * as Haptics from 'expo-haptics';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';

/**
 * IDX-1185 PH-07: the iPhone uses expo-haptics. Android keeps a short vibration.
 * The feel of each buzz is checked on a real iPhone by the owner; the calls are what the tests see.
 */
function ios(): boolean {
  return Platform.OS === 'ios';
}

/** Light impact: Deny, and Later. */
export function denyHaptic(): void {
  if (ios()) { void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); return; }
  Vibration.vibrate(PHONE_V2.hapticMs);
}

/** Medium impact: Stop was pressed. */
export function stopHaptic(): void {
  if (ios()) { void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium); return; }
  Vibration.vibrate(PHONE_V2.hapticMs);
}

/** Selection tick when a high-risk hold starts. */
export function holdStartHaptic(): void {
  if (ios()) void Haptics.selectionAsync();
}

/** Success when an Allow is actually sent (after undo, from the confirm sheet, or when the hold completes). */
export function allowSentHaptic(): void {
  if (ios()) void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
}

/** Warning when a hold is released before it finishes. Nothing is sent. */
export function holdCancelHaptic(): void {
  if (ios()) void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
}

/** IDX-1256: a light tick when a message leaves the composer. */
export function sendHaptic(): void {
  if (ios()) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
}

/** Older call sites. On iOS this is the same light impact as Deny. */
export function tapHaptic(): void {
  denyHaptic();
}

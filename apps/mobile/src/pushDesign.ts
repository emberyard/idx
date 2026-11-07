/**
 * Android alerts (IDX-997). Design only in the app: this build does not load expo-notifications
 * and does not call FCM or the Expo push service.
 *
 * When a later build adds expo-notifications it should:
 * 1. Ask for POST_NOTIFICATIONS on Android 13+.
 * 2. Read an Expo push token (`ExponentPushToken[...]`).
 * 3. Call `phone.alerts.subscribe` with `fcmSubscription(token)`.
 * The host stores that token and does not send it to Google (see FcmChannel).
 */
export const EXPO_PUSH_TOKEN = /^ExponentPushToken\[[A-Za-z0-9_-]{10,180}\]$/;

export function fcmSubscription(token: string): { channel: 'fcm'; subscription: { token: string; platform: 'android' } } | null {
  if (!EXPO_PUSH_TOKEN.test(token)) return null;
  return { channel: 'fcm', subscription: { token, platform: 'android' } };
}

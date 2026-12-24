/**
 * Android alerts (IDX-997). Design only in the app: expo-notifications is used on the iPhone alone (push.ts),
 * and nothing calls FCM or the Expo push service.
 *
 * A later build that adds Android alerts should:
 * 1. Ask for POST_NOTIFICATIONS on Android 13+.
 * 2. Read an Expo push token (`ExponentPushToken[...]`).
 * 3. Call `phone.alerts.fcm.subscribe` with `fcmSubscription(token).subscription`
 *    after `host.hello` lists `alerts-fcm`. Do not send channel `fcm` on `phone.alerts.subscribe`.
 * The host stores that token and does not send it to Google (see FcmChannel).
 */
export const EXPO_PUSH_TOKEN = /^ExponentPushToken\[[A-Za-z0-9_-]{10,180}\]$/;

/** The host method a new Android build calls. Older phones never see this method's answers. */
export const FCM_ALERTS_SUBSCRIBE = 'phone.alerts.fcm.subscribe';

export function fcmSubscription(token: string): { channel: 'fcm'; subscription: { token: string; platform: 'android' } } | null {
  if (!EXPO_PUSH_TOKEN.test(token)) return null;
  return { channel: 'fcm', subscription: { token, platform: 'android' } };
}

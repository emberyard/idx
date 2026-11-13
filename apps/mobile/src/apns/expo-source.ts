import * as Notifications from 'expo-notifications';
import type { ApnsPermission, ApnsTokenSource } from './device-token';

/**
 * SDK 58 (`expo-notifications` ~58). The device token is `getDevicePushTokenAsync().data`.
 * That value is the APNs token on iOS. This file does not call `getExpoPushTokenAsync`.
 */
function classify(status: Notifications.NotificationPermissionsStatus): ApnsPermission {
  const ios = status.ios?.status;
  if (ios === Notifications.IosAuthorizationStatus.DENIED) return 'denied';
  if (
    ios === Notifications.IosAuthorizationStatus.AUTHORIZED
    || ios === Notifications.IosAuthorizationStatus.PROVISIONAL
    || ios === Notifications.IosAuthorizationStatus.EPHEMERAL
  ) return 'granted';
  if (status.status === 'granted') return 'granted';
  if (status.status === 'denied') return 'denied';
  return 'undetermined';
}

export function expoDeviceTokenSource(): ApnsTokenSource {
  return {
    async permission() {
      return classify(await Notifications.getPermissionsAsync());
    },
    async request() {
      const next = await Notifications.requestPermissionsAsync({
        ios: { allowAlert: true, allowBadge: true, allowSound: true },
      });
      return classify(next) === 'granted' ? 'granted' : 'denied';
    },
    async token() {
      const row = await Notifications.getDevicePushTokenAsync();
      return typeof row.data === 'string' ? row.data : '';
    },
  };
}

/** `addPushTokenListener` fires when APNs rotates the token. The listener argument is a `DevicePushToken`. */
export function subscribeExpoDeviceToken(onToken: (token: string) => void): () => void {
  const sub = Notifications.addPushTokenListener((row) => {
    if (typeof row.data === 'string' && row.data.length > 0) onToken(row.data);
  });
  return () => sub.remove();
}

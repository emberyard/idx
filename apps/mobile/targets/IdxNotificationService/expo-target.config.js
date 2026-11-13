/**
 * Notification service extension. `@bacons/apple-targets` (current README, EvanBacon/expo-apple-targets)
 * treats each folder under `targets/` with this file as one Xcode target. `type: notification-service`
 * is the Notification Service Extension row in that README's supported-types table.
 * Entitlements here are written to the generated entitlements on `expo prebuild`, not into this folder.
 * The Keychain group is the same string the app target declares, so the extension can read the push key.
 * @type {import('@bacons/apple-targets/app.plugin').Config}
 */
module.exports = {
  type: 'notification-service',
  name: 'IdxNotificationService',
  frameworks: ['UserNotifications'],
  entitlements: {
    'keychain-access-groups': ['$(AppIdentifierPrefix)dev.emberyard.idx.phone.push'],
  },
};

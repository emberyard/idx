/**
 * Notification service extension in the shape `@bacons/apple-targets` expects (`type: notification-service`).
 * The package is not installed in this lane: prebuild is not run here. The tested decrypt is `src/apns/actions.ts`.
 * This extension sets the generic text when it cannot open `enc`, which is the same fallback.
 * @type {{ type: 'notification-service'; name: string }}
 */
module.exports = {
  type: 'notification-service',
  name: 'IdxNotificationService',
};

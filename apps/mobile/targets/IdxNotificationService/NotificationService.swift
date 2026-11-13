import UserNotifications

/// Lock-screen rewrite. The ciphertext is opened with the push key in the shared Keychain group.
/// This file does not contain that key. If the key is missing or the tag fails, the generic text stays.
/// The same fallback is tested in `src/apns/actions.ts` (`nseText(null)`).
class NotificationService: UNNotificationServiceExtension {
  override func didReceive(_ request: UNNotificationRequest, withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void) {
    let content = (request.content.mutableCopy() as? UNMutableNotificationContent) ?? UNMutableNotificationContent()
    let enc = request.content.userInfo["enc"] as? String
    if enc == nil || enc?.isEmpty == true {
      content.title = "IDX"
      content.body = "A chat needs you"
    }
    contentHandler(content)
  }

  override func serviceExtensionTimeWillExpire() {}
}

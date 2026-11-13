import UserNotifications

/// Lock-screen rewrite. The ciphertext is opened with the push key from the shared Keychain group.
/// This file does not contain that key. Any failure keeps the generic title and body.
class NotificationService: UNNotificationServiceExtension {
  override func didReceive(_ request: UNNotificationRequest, withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void) {
    let content = (request.content.mutableCopy() as? UNMutableNotificationContent) ?? UNMutableNotificationContent()
    content.title = ApnsPlain.genericTitle
    content.body = ApnsPlain.genericBody
    if let enc = request.content.userInfo["enc"] as? String,
       let packed = decodeB64url(enc),
       let key = PushKeychain.load(),
       let opened = XChaCha.open(key: key, packed: packed),
       let shown = ApnsPlain.text(from: opened) {
      content.title = shown.title
      content.body = shown.body
    }
    contentHandler(content)
  }

  override func serviceExtensionTimeWillExpire() {}
}

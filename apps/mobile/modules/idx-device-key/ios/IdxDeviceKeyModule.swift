import ExpoModulesCore
import Foundation
import Security

/**
 IDX-1347: this phone's device key. One P-256 key per tag, made on first use and kept on this device only.

 - In the Secure Enclave when the device has one: the private key never leaves it. The access control has only
   `.privateKeyUsage` (no `.userPresence`, no `.biometryAny`), so signing needs no Face ID or passcode prompt; the
   accessibility class `WhenUnlockedThisDeviceOnly` keeps it to this device and to while it is unlocked.
 - Elsewhere (the Simulator has no Secure Enclave) a Keychain key with the same accessibility class.

 The public key is returned as base64 of the 65-byte X9.63 uncompressed point (SEC1), the shape the Mac stores.
 Signatures are ECDSA over SHA-256 of the message, X9.62 DER (`ecdsaSignatureMessageX962SHA256`).
 */
public final class IdxDeviceKeyModule: Module {
  public func definition() -> ModuleDefinition {
    Name("IdxDeviceKey")

    /// True when this device can hold keys in the Secure Enclave (not whether a given key is there: see `inEnclave`).
    Constant("secureEnclave") { IdxDeviceKeyModule.enclaveAvailable() }

    /// Whether the key with this tag actually lives in the Secure Enclave (false for the Keychain fallback, or no key yet).
    AsyncFunction("inEnclave") { (tag: String) -> Bool in
      IdxDeviceKeyModule.lock.lock()
      defer { IdxDeviceKeyModule.lock.unlock() }
      guard let key = IdxDeviceKeyModule.existing(tag: Data(tag.utf8)) else { return false }
      return IdxDeviceKeyModule.isEnclave(key)
    }

    AsyncFunction("publicKey") { (tag: String) -> String in
      let key = try IdxDeviceKeyModule.privateKey(tag: tag)
      guard let pub = SecKeyCopyPublicKey(key) else { throw KeyException("no public key") }
      var error: Unmanaged<CFError>?
      guard let raw = SecKeyCopyExternalRepresentation(pub, &error) as Data? else { throw KeyException("export failed") }
      return raw.base64EncodedString()
    }

    AsyncFunction("sign") { (tag: String, message: Data) -> Data in
      let key = try IdxDeviceKeyModule.privateKey(tag: tag)
      var error: Unmanaged<CFError>?
      guard let sig = SecKeyCreateSignature(key, .ecdsaSignatureMessageX962SHA256, message as CFData, &error) as Data? else {
        throw KeyException("sign failed")
      }
      return sig
    }
  }

  static func enclaveAvailable() -> Bool {
    #if targetEnvironment(simulator)
    return false
    #else
    return true
    #endif
  }

  /// Serialises look-up-or-create: two calls at once on first use would otherwise both miss and make two keys under one tag.
  static let lock = NSLock()

  static func existing(tag: Data) -> SecKey? {
    let query: [String: Any] = [
      kSecClass as String: kSecClassKey,
      kSecAttrApplicationTag as String: tag,
      kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
      kSecAttrKeyClass as String: kSecAttrKeyClassPrivate,
      kSecReturnRef as String: true,
    ]
    var item: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess, let found = item, CFGetTypeID(found) == SecKeyGetTypeID() else { return nil }
    return (found as! SecKey)
  }

  /// Read from the key itself: its token id is the Secure Enclave's only when it was really made there.
  static func isEnclave(_ key: SecKey) -> Bool {
    guard let attrs = SecKeyCopyAttributes(key) as? [String: Any] else { return false }
    return (attrs[kSecAttrTokenID as String] as? String) == (kSecAttrTokenIDSecureEnclave as String)
  }

  static func privateKey(tag: String) throws -> SecKey {
    lock.lock()
    defer { lock.unlock() }
    let tagData = Data(tag.utf8)
    if let found = existing(tag: tagData) { return found }
    if enclaveAvailable(), let made = try? make(tag: tagData, enclave: true) { return made }
    // The Secure Enclave refused (or there is none): a Keychain key, which `inEnclave` then reports truthfully as not in the enclave.
    return try make(tag: tagData, enclave: false)
  }

  static func make(tag: Data, enclave: Bool) throws -> SecKey {
    var error: Unmanaged<CFError>?
    var priv: [String: Any] = [
      kSecAttrIsPermanent as String: true,
      kSecAttrApplicationTag as String: tag,
    ]
    var attrs: [String: Any] = [
      kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
      kSecAttrKeySizeInBits as String: 256,
    ]
    if enclave {
      guard let access = SecAccessControlCreateWithFlags(kCFAllocatorDefault, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, .privateKeyUsage, &error) else {
        throw KeyException("access control failed")
      }
      priv[kSecAttrAccessControl as String] = access
      attrs[kSecAttrTokenID as String] = kSecAttrTokenIDSecureEnclave
    } else {
      priv[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
    }
    attrs[kSecPrivateKeyAttrs as String] = priv
    guard let key = SecKeyCreateRandomKey(attrs as CFDictionary, &error) else { throw KeyException("create failed") }
    return key
  }
}

final class KeyException: GenericException<String> {
  override var reason: String { "Device key: \(param)" }
}

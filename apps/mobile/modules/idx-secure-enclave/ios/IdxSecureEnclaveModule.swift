import CryptoKit
import ExpoModulesCore
import LocalAuthentication
import Security

/// Face ID was cancelled or failed. Callers must send nothing.
internal class FaceIdCancelledException: Exception, @unchecked Sendable {
  override var reason: String { "cancelled" }
  override var code: String { "ERR_CANCELLED" }
}

internal class EnclaveUnavailableException: Exception, @unchecked Sendable {
  override var reason: String { "Secure Enclave is not available" }
}

/// P-256 approval key in the Secure Enclave.
/// `biometryCurrentSet` plus `privateKeyUsage`: signing needs the current Face ID set.
/// `kSecAttrAccessibleWhenUnlockedThisDeviceOnly`: the keychain item is not synced and not restored to another device.
/// `compactRepresentable: false`: the private key is not exportable. JS receives the public point and DER signatures only.
public class IdxSecureEnclaveModule: Module {
  private let tag = "dev.emberyard.idx.phone.approval".data(using: .utf8)!

  public func definition() -> ModuleDefinition {
    Name("IdxSecureEnclave")

    Function("backend") { () -> String in
      #if targetEnvironment(simulator)
      return "simulator-keychain"
      #else
      return "secure-enclave"
      #endif
    }

    AsyncFunction("publicKey") { () -> String in
      try self.publicPoint()
    }

    AsyncFunction("sign") { (message: String) -> String in
      guard let raw = b64urlDecode(message) else {
        throw EnclaveUnavailableException()
      }
      do {
        return try self.signPoint(raw)
      } catch {
        if isCancelled(error) { throw FaceIdCancelledException() }
        throw error
      }
    }

    AsyncFunction("deleteKey") { () in
      let query: [String: Any] = [
        kSecClass as String: kSecClassKey,
        kSecAttrApplicationTag as String: self.tag,
        kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
      ]
      SecItemDelete(query as CFDictionary)
    }
  }

  /// Device: Secure Enclave only. A missing enclave is an error, never a software key.
  /// Simulator: the enclave is absent, so the same item is a Keychain P-256 key. That branch is not compiled for a device.
  #if targetEnvironment(simulator)
  private func publicPoint() throws -> String {
    b64url(try simulatorKey().publicKey.x963Representation)
  }

  private func signPoint(_ raw: Data) throws -> String {
    b64url(try simulatorKey().signature(for: raw).derRepresentation)
  }

  private func simulatorKey() throws -> P256.Signing.PrivateKey {
    if let existing = try? loadSimulator() { return existing }
    let key = P256.Signing.PrivateKey()
    let add: [String: Any] = [
      kSecClass as String: kSecClassKey,
      kSecAttrApplicationTag as String: tag,
      kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
      kSecAttrSynchronizable as String: false,
      kSecValueData as String: key.rawRepresentation,
    ]
    let status = SecItemAdd(add as CFDictionary, nil)
    if status != errSecSuccess && status != errSecDuplicateItem {
      throw EnclaveUnavailableException()
    }
    return key
  }

  private func loadSimulator() throws -> P256.Signing.PrivateKey? {
    let query: [String: Any] = [
      kSecClass as String: kSecClassKey,
      kSecAttrApplicationTag as String: tag,
      kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
      kSecAttrSynchronizable as String: false,
      kSecReturnData as String: true,
      kSecMatchLimit as String: kSecMatchLimitOne,
    ]
    var item: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &item)
    if status == errSecItemNotFound { return nil }
    guard status == errSecSuccess, let data = item as? Data else { throw EnclaveUnavailableException() }
    return try P256.Signing.PrivateKey(rawRepresentation: data)
  }
  #else
  private func publicPoint() throws -> String {
    b64url(try loadOrCreate().publicKey.x963Representation)
  }

  private func signPoint(_ raw: Data) throws -> String {
    b64url(try loadOrCreate().signature(for: raw).derRepresentation)
  }

  private func loadOrCreate() throws -> SecureEnclave.P256.Signing.PrivateKey {
    if let existing = try? load() { return existing }
    guard SecureEnclave.isAvailable else { throw EnclaveUnavailableException() }
    var error: Unmanaged<CFError>?
    guard let access = SecAccessControlCreateWithFlags(
      nil,
      kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
      [.privateKeyUsage, .biometryCurrentSet],
      &error
    ) else {
      throw EnclaveUnavailableException()
    }
    let key = try SecureEnclave.P256.Signing.PrivateKey(compactRepresentable: false, accessControl: access)
    let blob = key.dataRepresentation
    let add: [String: Any] = [
      kSecClass as String: kSecClassKey,
      kSecAttrApplicationTag as String: tag,
      kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
      kSecAttrSynchronizable as String: false,
      kSecValueData as String: blob,
    ]
    let status = SecItemAdd(add as CFDictionary, nil)
    if status != errSecSuccess && status != errSecDuplicateItem {
      throw EnclaveUnavailableException()
    }
    return key
  }

  private func load() throws -> SecureEnclave.P256.Signing.PrivateKey? {
    let query: [String: Any] = [
      kSecClass as String: kSecClassKey,
      kSecAttrApplicationTag as String: tag,
      kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
      kSecAttrSynchronizable as String: false,
      kSecReturnData as String: true,
      kSecMatchLimit as String: kSecMatchLimitOne,
    ]
    var item: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &item)
    if status == errSecItemNotFound { return nil }
    guard status == errSecSuccess, let data = item as? Data else { throw EnclaveUnavailableException() }
    return try SecureEnclave.P256.Signing.PrivateKey(dataRepresentation: data)
  }
  #endif
}

private func isCancelled(_ error: Error) -> Bool {
  let ns = error as NSError
  if ns.domain == LAError.errorDomain {
    return ns.code == LAError.userCancel.rawValue
      || ns.code == LAError.appCancel.rawValue
      || ns.code == LAError.systemCancel.rawValue
      || ns.code == LAError.biometryNotAvailable.rawValue
  }
  let text = String(describing: error).lowercased()
  return text.contains("cancel")
}

private let alphabet = Array("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_")
private let alphabetIndex: [Character: Int] = {
  var map: [Character: Int] = [:]
  for (i, ch) in alphabet.enumerated() { map[ch] = i }
  return map
}()

private func b64url(_ data: Data) -> String {
  var out = ""
  var i = 0
  let bytes = [UInt8](data)
  while i + 3 <= bytes.count {
    let n = (Int(bytes[i]) << 16) | (Int(bytes[i + 1]) << 8) | Int(bytes[i + 2])
    out.append(alphabet[(n >> 18) & 63])
    out.append(alphabet[(n >> 12) & 63])
    out.append(alphabet[(n >> 6) & 63])
    out.append(alphabet[n & 63])
    i += 3
  }
  let left = bytes.count - i
  if left == 1 {
    let n = Int(bytes[i]) << 16
    out.append(alphabet[(n >> 18) & 63])
    out.append(alphabet[(n >> 12) & 63])
  } else if left == 2 {
    let n = (Int(bytes[i]) << 16) | (Int(bytes[i + 1]) << 8)
    out.append(alphabet[(n >> 18) & 63])
    out.append(alphabet[(n >> 12) & 63])
    out.append(alphabet[(n >> 6) & 63])
  }
  return out
}

private func b64urlDecode(_ s: String) -> Data? {
  if s.isEmpty || s.contains("=") || s.contains("+") || s.contains("/") { return nil }
  var out = [UInt8]()
  var buf = 0
  var bits = 0
  for ch in s {
    guard let v = alphabetIndex[ch] else { return nil }
    buf = (buf << 6) | v
    bits += 6
    if bits >= 8 {
      bits -= 8
      out.append(UInt8((buf >> bits) & 0xff))
    }
  }
  return Data(out)
}

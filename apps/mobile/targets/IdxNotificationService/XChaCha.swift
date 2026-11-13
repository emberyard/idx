import CryptoKit
import Foundation
import Security

/// XChaCha20-Poly1305 (draft-irtf-cfrg-xchacha). CryptoKit's ChaChaPoly takes a 12-byte nonce.
/// The 24-byte nonce is split: HChaCha20(key, nonce[0..16]) is the subkey, and the ChaCha nonce is
/// 4 zero bytes followed by nonce[16..24]. Empty associated data. A bad key or tag returns nil.
enum XChaCha {
  static func open(key: Data, packed: Data) -> Data? {
    guard key.count == 32, packed.count >= 24 + 16 else { return nil }
    let nonce = packed.prefix(24)
    let tag = packed.suffix(16)
    let ciphertext = packed.dropFirst(24).dropLast(16)
    guard let sub = hchacha20(key: key, nonce16: Data(nonce.prefix(16))) else { return nil }
    var iv = Data(count: 4)
    iv.append(nonce.suffix(8))
    do {
      let box = try ChaChaPoly.SealedBox(nonce: ChaChaPoly.Nonce(data: iv), ciphertext: ciphertext, tag: tag)
      return try ChaChaPoly.open(box, using: SymmetricKey(data: sub))
    } catch {
      return nil
    }
  }

  /// HChaCha20: 10 ChaCha double-rounds, then the first and last rows of the state.
  static func hchacha20(key: Data, nonce16: Data) -> Data? {
    guard key.count == 32, nonce16.count == 16 else { return nil }
    var s = [UInt32](repeating: 0, count: 16)
    let sigma: [UInt32] = [0x61707865, 0x3320646e, 0x79622d32, 0x6b206574]
    for i in 0..<4 { s[i] = sigma[i] }
    for i in 0..<8 { s[4 + i] = load32(key, i * 4) }
    for i in 0..<4 { s[12 + i] = load32(nonce16, i * 4) }
    var w = s
    for _ in 0..<10 {
      quarter(&w, 0, 4, 8, 12); quarter(&w, 1, 5, 9, 13); quarter(&w, 2, 6, 10, 14); quarter(&w, 3, 7, 11, 15)
      quarter(&w, 0, 5, 10, 15); quarter(&w, 1, 6, 11, 12); quarter(&w, 2, 7, 8, 13); quarter(&w, 3, 4, 9, 14)
    }
    var out = Data(count: 32)
    for i in 0..<4 { store32(&out, i * 4, w[i]) }
    for i in 0..<4 { store32(&out, 16 + i * 4, w[12 + i]) }
    return out
  }

  private static func load32(_ d: Data, _ o: Int) -> UInt32 {
    UInt32(d[o]) | (UInt32(d[o + 1]) << 8) | (UInt32(d[o + 2]) << 16) | (UInt32(d[o + 3]) << 24)
  }

  private static func store32(_ d: inout Data, _ o: Int, _ v: UInt32) {
    d[o] = UInt8(v & 0xff)
    d[o + 1] = UInt8((v >> 8) & 0xff)
    d[o + 2] = UInt8((v >> 16) & 0xff)
    d[o + 3] = UInt8((v >> 24) & 0xff)
  }

  private static func rotl(_ v: UInt32, _ n: UInt32) -> UInt32 { (v << n) | (v >> (32 - n)) }

  private static func quarter(_ s: inout [UInt32], _ a: Int, _ b: Int, _ c: Int, _ d: Int) {
    s[a] = s[a] &+ s[b]; s[d] = rotl(s[d] ^ s[a], 16)
    s[c] = s[c] &+ s[d]; s[b] = rotl(s[b] ^ s[c], 12)
    s[a] = s[a] &+ s[b]; s[d] = rotl(s[d] ^ s[a], 8)
    s[c] = s[c] &+ s[d]; s[b] = rotl(s[b] ^ s[c], 7)
  }
}

enum PushKeychain {
  /// Same query expo-secure-store writes: service, and the key name as account and generic (UTF-8).
  /// The entitlement is `$(AppIdentifierPrefix)` plus `group`. The stored value is base64url of the 32-byte key.
  static let group = "dev.emberyard.idx.phone.push"
  static let service = "idx.apns"
  static let account = "idx.apns.pushKey"

  static func load() -> Data? {
    let name = Data(account.utf8)
    let q: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: name,
      kSecAttrGeneric as String: name,
      kSecAttrAccessGroup as String: group,
      kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
      kSecReturnData as String: true,
    ]
    var out: CFTypeRef?
    let status = SecItemCopyMatching(q as CFDictionary, &out)
    guard status == errSecSuccess, let data = out as? Data,
          let text = String(data: data, encoding: .utf8),
          let key = decodeB64url(text), key.count == 32 else { return nil }
    return key
  }
}

enum ApnsPlain {
  static let genericTitle = "IDX"
  static let genericBody = "A chat needs you"

  /// Default: project and risk. The command is shown only when the sealed payload says so, and then at most 200 characters
  /// (`PHONE_REMOTE.push.apns.previewChars`).
  static func text(from opened: Data) -> (title: String, body: String)? {
    guard let o = try? JSONSerialization.jsonObject(with: opened) as? [String: Any],
          let project = o["project"] as? String else { return nil }
    if (o["showCommand"] as? Bool) != true {
      return (project, o["risk"] as? String ?? "")
    }
    guard let chat = o["chat"] as? String else { return nil }
    let preview = o["commandPreview"] as? String ?? ""
    let cap = 200
    let cut = preview.count > cap ? String(preview.prefix(cap)) : preview
    if cut.isEmpty { return (project, chat) }
    return (project, chat + ": " + cut)
  }
}

func decodeB64url(_ s: String) -> Data? {
  var t = s.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
  let pad = (4 - (t.count % 4)) % 4
  t.append(String(repeating: "=", count: pad))
  return Data(base64Encoded: t)
}

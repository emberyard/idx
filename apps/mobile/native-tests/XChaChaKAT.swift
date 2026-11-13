import Foundation

/// Known-answer checks for `targets/IdxNotificationService/XChaCha.swift`.
/// The hex is the same file the TypeScript encrypt test reads (`xchacha-vectors.json`).
/// Run it with `scripts/ci/xchacha-kat.sh` (pull-request CI has no macOS runner).
/// A wrong key returns nil, which is the path that keeps the generic notification text.

func dataHex(_ s: String) -> Data {
  var out = Data()
  var i = s.startIndex
  while i < s.endIndex {
    let j = s.index(i, offsetBy: 2)
    out.append(UInt8(s[i..<j], radix: 16)!)
    i = j
  }
  return out
}

@main
enum XChaChaKAT {
  static func main() {
    run()
  }
}

private func fail(_ message: String) -> Never {
  fputs(message + "\n", stderr)
  exit(1)
}

private func run() {
let packedHex = "222222222222222222222222222222222222222222222222f845977e33d381f7916f2ee9e418d38610bbe1b77dff8ec65a693282018c365c7cfb9420ea92b723891b335832424a4d059a120e18caa6254d72fcd4b38c4ce5a6f071d98c08f6283faba88252219a3e2c2a962bd21ab7a95ef7a56cd94e6112fc8ccf8ab6c67f49b4ffacc38bcd722527589e1c0070848b16340880b91f105134ab6be6d2d69e52d1ed47ed725ea7a603ff14273fa9e1f8"
let subkeyHex = "81fcf0d478f5767e2c57e169720162f9da489a1de2ca36c8cc9aad677fc06956"
let vectorPath = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "apps/mobile/native-tests/xchacha-vectors.json"
guard let raw = try? Data(contentsOf: URL(fileURLWithPath: vectorPath)),
      let json = try? JSONSerialization.jsonObject(with: raw) as? [String: String],
      json["packed"] == packedHex,
      json["subkey"] == subkeyHex else { fail("vector file mismatch") }

let key = dataHex("1111111111111111111111111111111111111111111111111111111111111111")
let packed = dataHex(packedHex)
let sub = dataHex(subkeyHex)
let plaintext = Data("{\"project\":\"Yard\",\"chat\":\"Deploy\",\"commandPreview\":\"rm -rf /tmp/idx-secret-preview-UNIQUE\",\"permissionId\":\"perm-1\",\"risk\":\"high\",\"ts\":5}".utf8)

guard XChaCha.hchacha20(key: key, nonce16: dataHex("22222222222222222222222222222222")) == sub else { fail("subkey mismatch") }
guard XChaCha.open(key: key, packed: packed) == plaintext else { fail("open mismatch") }
guard XChaCha.open(key: Data(count: 32), packed: packed) == nil else { fail("wrong key opened") }
guard let hidden = ApnsPlain.text(from: plaintext), hidden.title == "Yard", hidden.body == "high", !hidden.body.contains("idx-secret-preview-UNIQUE") else {
  fail("hidden text mismatch")
}
let shownPlain = Data("{\"project\":\"Yard\",\"chat\":\"Deploy\",\"commandPreview\":\"rm -rf /tmp/idx-secret-preview-UNIQUE\",\"permissionId\":\"perm-1\",\"risk\":\"high\",\"ts\":5,\"showCommand\":true}".utf8)
guard let shown = ApnsPlain.text(from: shownPlain), shown.title == "Yard", shown.body.contains("idx-secret-preview-UNIQUE") else {
  fail("shown text mismatch")
}
let longPreview = String(repeating: "x", count: 250)
let longPlain = Data("{\"project\":\"Yard\",\"chat\":\"Deploy\",\"commandPreview\":\"\(longPreview)\",\"showCommand\":true}".utf8)
guard let capped = ApnsPlain.text(from: longPlain), capped.body == "Deploy: " + String(repeating: "x", count: 200) else {
  fail("preview cap mismatch")
}
var bad = packed
bad[bad.count - 1] ^= 0x01
guard XChaCha.open(key: key, packed: bad) == nil else { fail("tampered tag opened") }
print("ok")
}

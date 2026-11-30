import ExpoModulesCore
import Foundation
import Network

/**
 IDX-1356: finds the Mac on this Wi-Fi. One Bonjour browser at a time (Network.framework `NWBrowser`, with TXT records) for the one
 service type of this app's channel; the type must be listed in the app's `NSBonjourServices`, or iOS refuses the browse.

 - `start(type)` / `stop()`: browse. Events: `onFound` {name, txt} for a new or changed advert, `onLost` {name}, and `onState`
   {state: ready | denied | failed}. `denied` = Local Network is off for this app (the browser waits with
   kDNSServiceErr_PolicyDenied, Apple TN3179); it turns `ready` by itself when the person turns it back on.
 - `resolve(name, type)`: the advert's IPv4 address and port, read from a TCP connection to the service once it is ready (the
   connection is cancelled at once, nothing is sent). Null after about 5 s or on failure.

 Nothing is sent to the Mac here and nothing is kept. Everything runs on one serial queue.
 */
public final class IdxFindModule: Module {
  private let queue = DispatchQueue(label: "dev.emberyard.idx.find")
  private var browser: NWBrowser?
  private var lastState: String?

  /// kDNSServiceErr_PolicyDenied (dns_sd.h): the person turned Local Network off for this app.
  private static let policyDenied: DNSServiceErrorType = -65570
  private static let resolveSeconds: Double = 5

  public func definition() -> ModuleDefinition {
    Name("IdxFind")

    Events("onFound", "onLost", "onState")

    Function("start") { (type: String) in
      self.queue.async { self.begin(type: type) }
    }

    Function("stop") {
      self.queue.async { self.end() }
    }

    AsyncFunction("resolve") { (name: String, type: String, promise: Promise) in
      self.queue.async { self.resolve(name: name, type: type, promise: promise) }
    }

    OnDestroy {
      self.queue.async { self.end() }
    }
  }

  private func begin(type: String) {
    end()
    let params = NWParameters()
    params.includePeerToPeer = false
    let b = NWBrowser(for: .bonjourWithTXTRecord(type: type, domain: "local."), using: params)
    b.stateUpdateHandler = { [weak self] state in
      guard let self else { return }
      switch state {
      case .ready:
        self.report("ready")
      case .waiting(let error):
        if IdxFindModule.isDenied(error) { self.report("denied") }
      case .failed(let error):
        self.report(IdxFindModule.isDenied(error) ? "denied" : "failed")
      default:
        break
      }
    }
    b.browseResultsChangedHandler = { [weak self] _, changes in
      guard let self else { return }
      for change in changes {
        switch change {
        case .added(let r):
          self.found(r)
        case .changed(old: _, new: let r, flags: _):
          self.found(r)
        case .removed(let r):
          if let name = IdxFindModule.nameOf(r) { self.sendEvent("onLost", ["name": name]) }
        default:
          break
        }
      }
    }
    browser = b
    lastState = nil
    b.start(queue: queue)
  }

  private func end() {
    browser?.stateUpdateHandler = nil
    browser?.browseResultsChangedHandler = nil
    browser?.cancel()
    browser = nil
    lastState = nil
  }

  private func report(_ state: String) {
    if state == lastState { return }
    lastState = state
    sendEvent("onState", ["state": state])
  }

  private func found(_ r: NWBrowser.Result) {
    guard let name = IdxFindModule.nameOf(r) else { return }
    var txt: [String: String] = [:]
    if case .bonjour(let record) = r.metadata { txt = record.dictionary }
    sendEvent("onFound", ["name": name, "txt": txt])
  }

  private static func nameOf(_ r: NWBrowser.Result) -> String? {
    if case .service(let name, _, _, _) = r.endpoint { return name }
    return nil
  }

  private static func isDenied(_ error: NWError) -> Bool {
    if case .dns(let code) = error { return code == policyDenied }
    return false
  }

  private func resolve(name: String, type: String, promise: Promise) {
    let tcp = NWProtocolTCP.Options()
    tcp.connectionTimeout = Int(IdxFindModule.resolveSeconds)
    let params = NWParameters(tls: nil, tcp: tcp)
    params.includePeerToPeer = false
    // IPv4 only: the address becomes `http://<ip>:<port>`, and the Mac's home addresses are IPv4.
    if let ip = params.defaultProtocolStack.internetProtocol as? NWProtocolIP.Options { ip.version = .v4 }
    let conn = NWConnection(to: .service(name: name, type: type, domain: "local.", interface: nil), using: params)
    var done = false
    let finish: ([String: Any]?) -> Void = { value in
      if done { return }
      done = true
      conn.stateUpdateHandler = nil
      conn.cancel()
      promise.resolve(value)
    }
    conn.stateUpdateHandler = { state in
      switch state {
      case .ready:
        guard case .hostPort(let host, let port)? = conn.currentPath?.remoteEndpoint, case .ipv4(let v4) = host else {
          finish(nil)
          return
        }
        let ip = v4.rawValue.map { String($0) }.joined(separator: ".")
        finish(["host": ip, "port": Int(port.rawValue)])
      case .failed, .cancelled:
        finish(nil)
      default:
        break
      }
    }
    conn.start(queue: queue)
    queue.asyncAfter(deadline: .now() + IdxFindModule.resolveSeconds) { finish(nil) }
  }
}

import { createHash, createPublicKey, randomBytes, randomUUID } from 'node:crypto';
import { WebSocket } from 'ws';
import {
  generateEd25519,
  generateX25519,
  macId,
  signRelayChallenge,
  startHandshake,
  type Handshake,
  type KeyPair,
  type Transport,
} from '@idx/link';
import { LINK_HOST, RelayToMac, type MacToRelay } from '@idx/protocol';
import { RpcError, RpcErrorCode, decodeFrame, encodeError, encodeResult } from '@idx/protocol/rpc';
import type { Db } from '../db/database.js';
import { b64urlDecode, b64urlEncode } from './b64url.js';
import { guardCall, type GuardContext, type PhoneCaller } from './guard.js';
import { PairingDesk, type PairSheet } from './link-pairing.js';
import { TokenBucket } from './pairing.js';
import { PhoneStore, type DeviceKind, type StoredDevice } from './phone-store.js';

/** A relay socket. Production uses `dialRelay`. Tests pass a fake that never touches the network. */
export interface LinkSocket {
  send(data: string): void;
  close(): void;
  onMessage(cb: (data: string) => void): void;
  onClose(cb: () => void): void;
}

export interface MacIdentity {
  staticKey: KeyPair;
  relayKey: KeyPair;
  macId: string;
}

export function createMacIdentity(): MacIdentity {
  const staticKey = generateX25519();
  return { staticKey, relayKey: generateEd25519(), macId: macId(staticKey.publicKey) };
}

/** Largest relay message the Mac reads: one Noise frame (65,535 B, D2) as base64url plus the JSON envelope. */
export const RELAY_MAX_MESSAGE = LINK_HOST.relayMaxMessageBytes;
/** Sessions held at once (pairing and paired). A relay cannot grow host memory past this. */
export const MAX_LINK_SESSIONS = LINK_HOST.maxSessions;

/**
 * Outbound WebSocket. Not called unless Use anywhere is on and a relay URL is stored. `wss:` only. A socket error
 * closes the link instead of throwing out of the host (an unhandled `error` event would end the host process).
 */
export function dialRelay(url: string): LinkSocket {
  if (!url.startsWith('wss://')) throw new Error('relay URL must be wss://');
  const ws = new WebSocket(url, { maxPayload: RELAY_MAX_MESSAGE, handshakeTimeout: LINK_HOST.dialTimeoutMs });
  ws.on('error', () => { try { ws.terminate(); } catch { /* already gone */ } });
  const message = new Set<(data: string) => void>();
  const closed = new Set<() => void>();
  ws.on('message', (data, isBinary) => {
    if (isBinary) return;
    const text = data.toString();
    for (const cb of message) cb(text);
  });
  ws.on('close', () => { for (const cb of closed) cb(); });
  return {
    send(data) { if (ws.readyState === WebSocket.OPEN) ws.send(data); },
    close() { ws.close(); },
    onMessage(cb) { message.add(cb); },
    onClose(cb) { closed.add(cb); },
  };
}

export function useAnywhereEnabled(db: Db): boolean {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(LINK_HOST.settingKey) as { value: string } | undefined;
  if (!row) return false;
  try { return JSON.parse(row.value) === true; } catch { return false; }
}

export function storedRelayUrl(db: Db): string | undefined {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'relayUrl'").get() as { value: string } | undefined;
  if (!row) return undefined;
  try {
    const v = JSON.parse(row.value) as unknown;
    return typeof v === 'string' && v.length > 0 ? v : undefined;
  } catch { return undefined; }
}

interface Conn {
  id: string;
  kind: 'pair' | 'device';
  hs: Handshake | null;
  transport: Transport | null;
  remoteStatic: Uint8Array | null;
  device: StoredDevice | null;
  /** D6: true only after the first transport frame from the phone decrypts. */
  connected: boolean;
  open: boolean;
  bucket: TokenBucket;
  ip?: string;
}

export interface HostLinkDeps {
  db: Db;
  now: () => number;
  /** When this is false, `start` returns without creating a socket. */
  useAnywhere?: (() => boolean) | undefined;
  relayUrl?: (() => string | undefined) | undefined;
  /** Injected so a test can prove no socket is created. Defaults to `dialRelay`. */
  dial?: ((url: string) => LinkSocket) | undefined;
  identity?: MacIdentity | undefined;
  relayHost?: string | undefined;
  guard?: GuardContext | undefined;
  /** State change after a call the guard allowed, and only while the link is still open. */
  apply?: ((method: string, params: unknown, device: StoredDevice) => void) | undefined;
  onSheet?: ((sheet: PairSheet) => void) | undefined;
  log?: ((msg: string) => void) | undefined;
}

/**
 * IDX-1185 L3: the Mac dials the relay and speaks Noise to a paired phone.
 * With Use anywhere off, `start` does not open a socket.
 */
export class HostLink {
  readonly store: PhoneStore;
  desk: PairingDesk;
  private identity: MacIdentity;
  private sock: LinkSocket | null = null;
  private readonly sessions = new Map<string, Conn>();
  private authed = false;
  /** How many requests were applied. A failed frame must leave this unchanged. */
  applied = 0;
  /** Sessions that have decrypted a transport frame (D6). Handshake alone does not count. */
  connectedSessions = 0;

  constructor(private readonly deps: HostLinkDeps) {
    this.store = new PhoneStore(deps.db);
    this.identity = deps.identity ?? createMacIdentity();
    this.desk = this.newDesk();
  }

  private newDesk(): PairingDesk {
    return new PairingDesk({
      relayHost: this.deps.relayHost ?? 'relay.invalid',
      macStaticPub: this.identity.staticKey.publicKey,
      now: this.deps.now,
    });
  }

  get macId(): string { return this.identity.macId; }
  get macStatic(): KeyPair { return this.identity.staticKey; }

  /** No dial, no socket, when Use anywhere is off or no relay URL is stored. Never throws. */
  start(): void {
    if (this.sock) return;
    const on = this.deps.useAnywhere ? this.deps.useAnywhere() : useAnywhereEnabled(this.deps.db);
    if (!on) return;
    const url = this.deps.relayUrl ? this.deps.relayUrl() : storedRelayUrl(this.deps.db);
    if (!url) return;
    const dial = this.deps.dial ?? dialRelay;
    this.authed = false;
    try {
      this.sock = dial(url);
    } catch {
      this.sock = null;
      this.deps.log?.('relay: could not dial');
      return;
    }
    const sock = this.sock;
    sock.onMessage((data) => { if (this.sock === sock) this.onRelay(data); });
    sock.onClose(() => { if (this.sock === sock) this.close(); });
  }

  close(): void {
    this.failAll();
    this.desk.cancel();
    const sock = this.sock;
    this.sock = null;
    this.authed = false;
    sock?.close();
  }

  /** `kind` is chosen on the Mac when the QR is shown, never by the device that scans it. */
  showQr(kind: DeviceKind = 'native'): { url: string } {
    return this.desk.show(kind);
  }

  /** The owner confirmed the sheet for this pairing session. Until this, the phone is not stored. */
  confirmPair(sessionId: string): StoredDevice | null {
    const session = this.sessions.get(sessionId);
    if (!session?.transport || !session.open || session.kind !== 'pair') return null;
    let sheet: PairSheet;
    try { sheet = this.desk.confirm(sessionId); } catch { return null; }
    // Any other pairing connection on this QR is now pointless: close it.
    for (const other of [...this.sessions.values()]) if (other !== session && other.kind === 'pair' && !other.device) this.drop(other, LINK_HOST.closeFailed);
    const token = randomBytes(LINK_HOST.secretBytes).toString('hex');
    const device: StoredDevice = {
      id: randomUUID(),
      name: sheet.name,
      pairedAt: this.deps.now(),
      schema: 2,
      kind: sheet.kind,
      staticPub: sheet.deviceStaticPub,
      ...(sheet.approvalPub !== undefined ? { approvalPub: sheet.approvalPub } : {}),
      scopes: sheet.kind === 'guest' ? ['view'] : ['phone'],
      relayTokenHash: createHash('sha256').update(token, 'utf8').digest('hex'),
      // Older builds require a bearer hash on every row. This one is of a secret nobody keeps, so it never matches `find`.
      tokenHash: createHash('sha256').update(randomBytes(LINK_HOST.secretBytes).toString('hex'), 'utf8').digest('hex'),
      ...(sheet.kind === 'guest' ? { expiresAt: this.deps.now() + LINK_HOST.guestTtlMs } : {}),
    };
    const stored = this.store.addLinked(device);
    if (!stored) return null;
    session.device = stored;
    this.send(session, this.encode({ type: 'paired', deviceId: stored.id, relayToken: token }));
    this.sendRelay({ type: 'route', deviceId: stored.id, tokenHash: stored.relayTokenHash! });
    return stored;
  }

  /** Remove one phone and cut its sockets. */
  revoke(id: string): void {
    this.store.remove(id);
    this.sendRelay({ type: 'revoke', deviceId: id });
    for (const session of this.sessions.values()) {
      if (session.device?.id === id) this.drop(session, LINK_HOST.closeRevoked);
    }
  }

  /** Every phone is removed and the Mac's static key changes, so old sessions cannot resume. */
  signOutEverywhere(): string[] {
    const gone = this.store.removeAll().map((d) => d.id);
    this.sendRelay({ type: 'drop-all' });
    this.failAll();
    this.identity = createMacIdentity();
    // The pairing desk carried the old public key; a QR shown after this must carry the new one.
    this.desk.cancel();
    this.desk = this.newDesk();
    return gone;
  }

  unlockAnswers(id: string): void {
    this.store.unlockAnswers(id);
  }

  private sendRelay(msg: MacToRelay): void {
    this.sock?.send(JSON.stringify(msg));
  }

  private send(session: Conn, plain: Uint8Array): void {
    if (!session.transport || !session.open) return;
    const frame = session.transport.encrypt(plain, this.deps.now());
    this.sendRelay({ type: 'frame', to: session.id, body: b64urlEncode(frame) });
  }

  private encode(value: unknown): Uint8Array {
    return new TextEncoder().encode(JSON.stringify(value));
  }

  private onRelay(data: string): void {
    let parsed: unknown;
    try { parsed = JSON.parse(data) as unknown; } catch { this.close(); return; }
    const msg = RelayToMac.safeParse(parsed);
    if (!msg.success) { this.close(); return; }
    if (!this.authed) {
      if (msg.data.type !== 'challenge') { this.close(); return; }
      let nonce: Uint8Array;
      try { nonce = b64urlDecode(msg.data.nonce, LINK_HOST.secretBytes); } catch { this.close(); return; }
      const signature = signRelayChallenge(this.identity.relayKey.secretKey, nonce, this.identity.macId);
      this.sendRelay({ type: 'auth', macId: this.identity.macId, signature: b64urlEncode(signature) });
      this.authed = true;
      return;
    }
    if (msg.data.type === 'bye') {
      const session = this.sessions.get(msg.data.from);
      if (session) this.drop(session, LINK_HOST.closeFailed);
      return;
    }
    if (msg.data.type !== 'frame') return;
    let body: Uint8Array;
    try { body = b64urlDecode(msg.data.body, this.bodyLen(msg.data.body)); } catch { this.close(); return; }
    this.onFrame(msg.data.from, msg.data.kind, body, msg.data.ip);
  }

  /** base64url length is not fixed for frames. Try the only length that matches the character count. */
  private bodyLen(body: string): number {
    const len = Math.floor((body.length * 6) / 8);
    return len;
  }

  private onFrame(id: string, kind: 'pair' | 'device', body: Uint8Array, ip?: string): void {
    let session = this.sessions.get(id);
    if (!session) {
      if (this.sessions.size >= MAX_LINK_SESSIONS) {
        this.sendRelay({ type: 'drop', to: id, code: LINK_HOST.closeFailed });
        return;
      }
      const created: Conn = {
        id, kind, hs: null, transport: null, remoteStatic: null, device: null, connected: false, open: true,
        bucket: new TokenBucket(LINK_HOST.callsPerSecond, LINK_HOST.burst, this.deps.now),
        ...(ip !== undefined ? { ip } : {}),
      };
      this.sessions.set(id, created);
      session = created;
    }
    if (!session) return;
    if (!session.open) return;
    if (!session.transport) {
      this.handshake(session, body);
      return;
    }
    let plain: Uint8Array;
    try { plain = session.transport.decrypt(body); } catch {
      this.drop(session, LINK_HOST.closeFailed);
      return;
    }
    if (!session.connected) {
      session.connected = true;
      this.connectedSessions += 1;
      if (session.device) this.store.touchLink(session.device.id, this.deps.now());
    }
    if (session.kind === 'pair' && !session.device) {
      this.pairingPayload(session, plain);
      return;
    }
    if (!session.device || !this.store.devices().some((d) => d.id === session.device!.id)) {
      this.drop(session, LINK_HOST.closeRevoked);
      return;
    }
    session.device = this.store.devices().find((d) => d.id === session.device!.id) ?? null;
    if (!session.device) { this.drop(session, LINK_HOST.closeRevoked); return; }
    this.rpc(session, plain);
  }

  /** D5: message 1 and message 2 payloads are empty. D6: unknown static keys get no message 2. */
  private handshake(session: Conn, body: Uint8Array): void {
    try {
      if (!session.hs) {
        if (session.kind === 'pair') {
          const psk = this.desk.beginAttempt();
          session.hs = startHandshake({ pattern: 'IKpsk2', role: 'responder', staticKey: this.identity.staticKey, psk, now: this.deps.now() });
        } else {
          session.hs = startHandshake({ pattern: 'IK', role: 'responder', staticKey: this.identity.staticKey, now: this.deps.now() });
        }
      }
      const payload = session.hs.readMessage(body);
      if (payload.length !== 0) throw new Error('payload');
      const remote = session.hs.remoteStatic;
      if (!remote) throw new Error('identity');
      session.remoteStatic = remote;
      if (!session.hs.transport) {
        if (session.kind === 'device') {
          const known = this.store.findByStaticPub(b64urlEncode(remote));
          // D6: paired, and not past its absolute expiry on this Mac's clock (guests). Revoked rows are gone from the store.
          if (!known || (known.expiresAt !== undefined && this.deps.now() >= known.expiresAt)) {
            this.drop(session, LINK_HOST.closeRevoked);
            return;
          }
          session.device = known;
        }
        const reply = session.hs.writeMessage();
        if (session.hs.transport) session.transport = session.hs.transport;
        const wire = reply;
        this.sendRelay({ type: 'frame', to: session.id, body: b64urlEncode(wire) });
      }
    } catch {
      this.drop(session, LINK_HOST.closeFailed);
    }
  }

  private pairingPayload(session: Conn, plain: Uint8Array): void {
    let msg: { type?: unknown; name?: unknown; deviceStaticPub?: unknown; approvalPub?: unknown; kind?: unknown };
    try { msg = JSON.parse(new TextDecoder().decode(plain)) as typeof msg; } catch { this.drop(session, LINK_HOST.closeFailed); return; }
    if (msg.type !== 'pair' || !session.remoteStatic) { this.drop(session, LINK_HOST.closeFailed); return; }
    const presented = typeof msg.deviceStaticPub === 'string' ? msg.deviceStaticPub : '';
    if (presented !== b64urlEncode(session.remoteStatic)) { this.drop(session, LINK_HOST.closeFailed); return; }
    // The kind is the one the owner chose when showing the QR. A device that claims another kind is refused.
    const kind = this.desk.offerKind;
    if (kind === null || msg.kind !== kind) { this.drop(session, LINK_HOST.closeFailed); return; }
    const words = session.transport?.fingerprint;
    const name = typeof msg.name === 'string' ? msg.name.trim() : '';
    if (!words || name.length === 0 || name.length > LINK_HOST.maxDeviceName) { this.drop(session, LINK_HOST.closeFailed); return; }
    // A native device must bring a valid P-256 approval key (uncompressed or compressed SEC1); others get none.
    let approvalPub: string | undefined;
    if (kind === 'native') {
      if (typeof msg.approvalPub !== 'string' || !validP256(msg.approvalPub)) { this.drop(session, LINK_HOST.closeFailed); return; }
      approvalPub = msg.approvalPub;
    }
    const staged = this.desk.stage(session.id, { name, words, deviceStaticPub: presented, ...(approvalPub !== undefined ? { approvalPub } : {}), kind });
    if (!staged) {
      // A second device answered the same QR: someone else holds the secret. Kill the offer and every pairing session.
      for (const other of [...this.sessions.values()]) if (other.kind === 'pair' && !other.device) this.drop(other, LINK_HOST.closeFailed);
      this.deps.log?.('relay pairing: a second device used the same QR; the QR was cancelled');
      return;
    }
    this.deps.onSheet?.(staged);
  }

  private rpc(session: Conn, plain: Uint8Array): void {
    if (plain.length > LINK_HOST.maxRpcBytes) { this.drop(session, LINK_HOST.closeFailed); return; }
    const decoded = decodeFrame(new TextDecoder().decode(plain));
    if (!decoded || decoded.kind !== 'request') return;
    const { id, method, params } = decoded.frame;
    if (!session.bucket.take()) {
      this.reply(session, encodeError(id, new RpcError(RpcErrorCode.Forbidden, 'Too many requests. Slow down.')));
      return;
    }
    const device = session.device!;
    // Production wiring that cannot apply a call must say so, never answer `ok` for a call that did nothing.
    const apply = this.deps.apply;
    if (!apply) {
      this.reply(session, encodeError(id, new RpcError(RpcErrorCode.Forbidden, LINK_HOST.copy.notWired)));
      return;
    }
    const caller: PhoneCaller = {
      deviceId: device.id,
      origin: undefined,
      channel: 'relay',
      kind: device.kind ?? 'native',
      assurance: 'none',
      answersLocked: device.answersLocked === true,
      ...(device.expiresAt !== undefined ? { expiresAt: device.expiresAt } : {}),
    };
    const guardCtx: GuardContext = {
      folders: this.deps.guard?.folders ?? (async () => []),
      ...(this.deps.guard?.account ? { account: this.deps.guard.account } : {}),
      ...(this.deps.guard?.bypass ? { bypass: this.deps.guard.bypass } : {}),
      ...(this.deps.guard?.stepUp ? { stepUp: this.deps.guard.stepUp } : {}),
      caller,
    };
    void guardCall(method, params, guardCtx).then((g) => {
      if (!session.open) return;
      if (!g.ok) {
        this.reply(session, encodeError(id, new RpcError(RpcErrorCode.Forbidden, g.message)));
        return;
      }
      let next = g.params;
      if (method === 'session.answerPermission' && next && typeof next === 'object') {
        next = {
          ...(next as object),
          via: 'phone',
          phoneName: device.name,
          phonePath: 'relay',
          // Only a step-up the guard verified for this call. A `stepUp` field the phone sent is never evidence.
          ...(g.stepUp === true ? { phoneAssurance: 'face-id' as const } : {}),
        };
      }
      apply(method, next, device);
      this.applied += 1;
      this.store.touchLink(device.id, this.deps.now());
      this.reply(session, encodeResult(id, { ok: true }));
    }, () => {
      if (session.open) this.reply(session, encodeError(id, new RpcError(RpcErrorCode.InternalError, 'Internal error')));
    });
  }

  private reply(session: Conn, frame: string): void {
    this.send(session, new TextEncoder().encode(frame));
  }

  private drop(session: Conn, code: number): void {
    if (!session.open) return;
    session.open = false;
    session.transport?.close();
    this.sessions.delete(session.id);
    this.sendRelay({ type: 'drop', to: session.id, code });
  }

  private failAll(): void {
    for (const session of [...this.sessions.values()]) this.drop(session, LINK_HOST.closeFailed);
  }
}

const P256_SPKI_UNCOMPRESSED = Buffer.from('3059301306072a8648ce3d020106082a8648ce3d030107034200', 'hex');
const P256_SPKI_COMPRESSED = Buffer.from('3039301306072a8648ce3d020106082a8648ce3d030107032200', 'hex');

function validP256(b64: string): boolean {
  try {
    const bytes = b64urlDecode(b64);
    // SEC1 point: 0x04 ‖ x ‖ y (uncompressed) or 0x02/0x03 ‖ x (compressed). Each SPKI prefix ends with the BIT STRING
    // length byte and then the unused-bits byte (0); the length counts that byte too, so the point is length - 1.
    const want = (prefix: Buffer): number => prefix[prefix.length - 2]! - 1;
    const prefix = bytes.length === want(P256_SPKI_UNCOMPRESSED) && bytes[0] === 4 ? P256_SPKI_UNCOMPRESSED
      : bytes.length === want(P256_SPKI_COMPRESSED) && (bytes[0] === 2 || bytes[0] === 3) ? P256_SPKI_COMPRESSED : null;
    if (!prefix) return false;
    // OpenSSL refuses a point that is not on the curve.
    const key = createPublicKey({ key: Buffer.concat([prefix, bytes]), format: 'der', type: 'spki' });
    return key.asymmetricKeyDetails?.namedCurve === 'prime256v1';
  } catch {
    return false;
  }
}

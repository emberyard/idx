import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { WebSocket } from 'ws';
import {
  b64urlDecode,
  b64urlEncode,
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

/** Outbound WebSocket. Not called unless Use anywhere is on and a relay URL is stored. */
export function dialRelay(url: string): LinkSocket {
  const ws = new WebSocket(url);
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
  readonly desk: PairingDesk;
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
    this.desk = new PairingDesk({
      relayHost: deps.relayHost ?? 'relay.invalid',
      macStaticPub: this.identity.staticKey.publicKey,
      now: deps.now,
    });
  }

  get macId(): string { return this.identity.macId; }
  get macStatic(): KeyPair { return this.identity.staticKey; }

  /** No dial, no socket, when Use anywhere is off or no relay URL is stored. */
  start(): void {
    const on = this.deps.useAnywhere ? this.deps.useAnywhere() : useAnywhereEnabled(this.deps.db);
    if (!on) return;
    const url = this.deps.relayUrl ? this.deps.relayUrl() : storedRelayUrl(this.deps.db);
    if (!url) return;
    const dial = this.deps.dial ?? dialRelay;
    this.sock = dial(url);
    this.sock.onMessage((data) => this.onRelay(data));
    this.sock.onClose(() => this.failAll());
  }

  close(): void {
    this.failAll();
    this.sock?.close();
    this.sock = null;
  }

  showQr(): { url: string } {
    return this.desk.show();
  }

  /** The owner confirmed the sheet. Until this, the phone is not stored. */
  confirmPair(sessionId: string): StoredDevice | null {
    const session = this.sessions.get(sessionId);
    const sheet = this.desk.confirm();
    if (!session?.transport) return null;
    const token = randomBytes(LINK_HOST.secretBytes).toString('hex');
    const device: StoredDevice = {
      id: randomUUID(),
      name: sheet.name,
      pairedAt: this.deps.now(),
      schema: 2,
      kind: sheet.kind,
      staticPub: sheet.deviceStaticPub,
      approvalPub: sheet.approvalPub,
      scopes: sheet.kind === 'guest' ? ['view'] : ['phone'],
      relayTokenHash: createHash('sha256').update(token, 'utf8').digest('hex'),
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
    this.identity = createMacIdentity();
    this.sendRelay({ type: 'drop-all' });
    this.failAll();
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
      if (session.device) this.store.touch(session.device.id, this.deps.now(), 'relay');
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
          if (!known) {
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
    let msg: { type?: string; name?: string; deviceStaticPub?: string; approvalPub?: string; kind?: string };
    try { msg = JSON.parse(new TextDecoder().decode(plain)) as typeof msg; } catch { this.drop(session, LINK_HOST.closeFailed); return; }
    if (msg.type !== 'pair' || !session.remoteStatic) { this.drop(session, LINK_HOST.closeFailed); return; }
    const presented = msg.deviceStaticPub ?? '';
    if (presented !== b64urlEncode(session.remoteStatic)) { this.drop(session, LINK_HOST.closeFailed); return; }
    const kind: DeviceKind = msg.kind === 'browser' || msg.kind === 'guest' ? msg.kind : 'native';
    const words = session.transport?.fingerprint;
    if (!words || typeof msg.name !== 'string' || typeof msg.approvalPub !== 'string') { this.drop(session, LINK_HOST.closeFailed); return; }
    const sheet = this.desk.stage({ name: msg.name, words, deviceStaticPub: presented, approvalPub: msg.approvalPub, kind });
    this.deps.onSheet?.(sheet);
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
    const caller: PhoneCaller = {
      deviceId: device.id,
      origin: undefined,
      channel: 'relay',
      kind: device.kind ?? 'native',
      assurance: 'none',
      answersLocked: device.answersLocked === true,
      ...(device.expiresAt !== undefined ? { expiresAt: device.expiresAt } : {}),
    };
    const hadStepUp = typeof (params as { stepUp?: unknown } | null)?.stepUp === 'string';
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
          ...(hadStepUp ? { phoneAssurance: 'face-id' as const } : {}),
        };
      }
      this.deps.apply?.(method, next, device);
      this.applied += 1;
      this.store.touch(device.id, this.deps.now(), 'relay');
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

import { createHash, createPrivateKey, createPublicKey, randomBytes, randomUUID, sign as edSign } from 'node:crypto';
import { WebSocket } from 'ws';
import {
  generateEd25519,
  generateX25519,
  macId,
  signRelayChallenge,
  startHandshake,
  x25519Public,
  type Handshake,
  type KeyPair,
  type Transport,
} from '@idx/link';
import { LINK_HOST, canonicalRelayAddress, relayAddressLogLine } from '@idx/protocol';
import type { Db } from '../db/database.js';
import { b64urlDecode, b64urlEncode } from './b64url.js';
import type { PhoneCaller } from './guard.js';
import { PairingDesk, type DeskState, type OpenQr, type PairSheet } from './link-pairing.js';
import { droppedNotice, pack, partsOf, tooLargeError, utf8Bytes, type OutMsg } from './link-frames.js';
import { TokenBucket } from './pairing.js';
import type { PhoneConn, PipelineCtx } from './pipeline.js';
import { PhoneStore, type DeviceKind, type StoredDevice } from './phone-store.js';

/**
 * IDX-1185 L3: the Mac dials the relay (`services/relay`, PR #961) and speaks Noise to paired phones through it.
 * Relay protocol (spec "L2/L3 decisions"): the Mac answers `{type:'challenge'}` with `{type:'auth', pub, sig}`; it
 * registers and removes device token hashes with Ed25519-signed `{type:'control'}` frames; frames are
 * `{type:'frame', to, body}` with `body` = `h.<base64url>` (a Noise handshake message) or `t.<base64url>` (a transport
 * frame). A pairing phone presents the QR's one-time ticket; the Mac registered it under a `pair-…` device id, which is
 * how the Mac tells pairing from paired traffic.
 */

/** A relay socket. Production uses `dialRelay`. Tests pass a fake, or dial a local relay. */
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

/** Where the Mac's keys live. Production: sealed in the secret store (`link-keys.ts`). Null = none yet. */
export interface IdentityStore {
  load(): Promise<MacIdentity | null>;
  save(identity: MacIdentity): Promise<void>;
}

/** In memory only (tests). */
export function memoryIdentity(initial?: MacIdentity): IdentityStore {
  let held: MacIdentity | null = initial ?? null;
  return { load: async () => held, save: async (i) => { held = i; } };
}

export const RELAY_MAX_MESSAGE = LINK_HOST.relayMaxMessageBytes;
export const MAX_LINK_SESSIONS = LINK_HOST.maxSessions;

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** `wss://` only; `ws://` is allowed for a loopback relay (the local test relay), never for anything else. */
export function relayUrlAllowed(url: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol === 'wss:') return true;
    return u.protocol === 'ws:' && LOOPBACK.has(u.hostname);
  } catch { return false; }
}

/**
 * Outbound WebSocket. Not called unless Use anywhere is on and a relay URL is stored. A socket error closes the link
 * instead of throwing out of the host (an unhandled `error` event would end the host process).
 */
export function dialRelay(url: string, opts: { pingMs?: number } = {}): LinkSocket {
  if (!relayUrlAllowed(url)) throw new Error('relay URL must be wss://');
  const ws = new WebSocket(url, { maxPayload: RELAY_MAX_MESSAGE, handshakeTimeout: LINK_HOST.dialTimeoutMs });
  ws.on('error', () => { try { ws.terminate(); } catch { /* already gone */ } });
  // Second review: a half-open TCP connection (Wi-Fi change, NAT timeout) never emits 'close'. Ping, and drop the
  // socket when the last ping got no pong, so the Mac redials instead of believing it is reachable.
  let alive = true;
  const beat = setInterval(() => {
    if (ws.readyState !== WebSocket.OPEN) return;
    if (!alive) { try { ws.terminate(); } catch { /* gone */ } return; }
    alive = false;
    try { ws.ping(); } catch { /* closing */ }
  }, opts.pingMs ?? LINK_HOST.pingMs);
  beat.unref?.();
  ws.on('pong', () => { alive = true; });
  const message = new Set<(data: string) => void>();
  const closed = new Set<() => void>();
  ws.on('message', (data, isBinary) => {
    if (isBinary) return;
    const text = data.toString();
    for (const cb of message) cb(text);
  });
  ws.on('close', () => { clearInterval(beat); for (const cb of closed) cb(); });
  return {
    send(data) { if (ws.readyState === WebSocket.OPEN) ws.send(data); },
    close() { try { ws.close(); } catch { ws.terminate(); } },
    onMessage(cb) { message.add(cb); },
    onClose(cb) { closed.add(cb); },
  };
}

export function useAnywhereEnabled(db: Db): boolean {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(LINK_HOST.settingKey) as { value: string } | undefined;
  if (!row) return false;
  try { return JSON.parse(row.value) === true; } catch { return false; }
}

/**
 * Store the relay address in the settings table (`relayUrl`), or remove the row when `raw` is empty.
 * Refuses anything other than https or wss. Does not log the address.
 */
export function writeRelayAddress(db: Db, raw: string): { url: string; log: string } {
  const url = canonicalRelayAddress(raw);
  if (url === null) throw new Error(LINK_HOST.copy.relayAddress);
  if (url === '') db.prepare('DELETE FROM settings WHERE key = ?').run(LINK_HOST.relayUrlKey);
  else db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(LINK_HOST.relayUrlKey, JSON.stringify(url));
  return { url, log: relayAddressLogLine(url) };
}

export function storedRelayUrl(db: Db): string | undefined {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(LINK_HOST.relayUrlKey) as { value: string } | undefined;
  if (!row) return undefined;
  try {
    const v = JSON.parse(row.value) as unknown;
    return typeof v === 'string' && v.length > 0 ? v : undefined;
  } catch { return undefined; }
}

/** The signed control bytes, exactly as `services/relay/src/control-format.ts` verifies them. */
export function controlMessage(input: { op: ControlOp; deviceId: string; tokenHash: string; macId: string; ts: number; nonce: string }): Uint8Array {
  return new TextEncoder().encode(['idx-relay-control-v1', input.op, input.deviceId, input.tokenHash, input.macId, String(input.ts), input.nonce].join('\n'));
}
export type ControlOp = 'add' | 'remove' | 'drop' | 'sleep' | 'sweep';

/** The QR secret (`s`) must not reach a log line or an error report. The Settings page still receives the full URL from `showQr`. */
export function redactPairingSecret(text: string): string {
  return text.replace(/([?&]s=)[^&\s"']*/g, '$1');
}

const ED25519_PKCS8 = Buffer.from('302e020100300506032b657004220420', 'hex');
function ed25519Sign(seed: Uint8Array, message: Uint8Array): Uint8Array {
  const key = createPrivateKey({ key: Buffer.concat([ED25519_PKCS8, Buffer.from(seed)]), format: 'der', type: 'pkcs8' });
  return new Uint8Array(edSign(null, Buffer.from(message), key));
}

/** SHA-256 hex of a bearer secret's UTF-8 bytes: what the relay stores (`services/relay` `sha256Hex(utf8(token))`). */
export const tokenHash = (token: string): string => createHash('sha256').update(token, 'utf8').digest('hex');

interface Conn {
  /** The relay device id the frames come from (a paired device id, or the QR's `pair-…` id). */
  id: string;
  pairing: boolean;
  hs: Handshake | null;
  transport: Transport | null;
  remoteStatic: Uint8Array | null;
  device: StoredDevice | null;
  /** D6: true only after the first transport frame from the phone decrypts. */
  connected: boolean;
  open: boolean;
  bucket: TokenBucket;
  /** The pipeline's callbacks, once served. */
  onText: ((text: string) => void) | null;
  onClose: Array<() => void>;
  /** Plaintext waiting for the relay's rate (second review): bounded by `sessionQueueBytes`. */
  out: OutMsg[];
  outBytes: number;
  /** Pushed events shed for this phone so far (reported in `link.dropped`). */
  dropped: number;
  /** Numbers split replies (`link.part` m). */
  partSeq: number;
}

interface Pending { op: ControlOp; deviceId: string; tokenHash: string; resolve: (ok: boolean) => void; timer: ReturnType<typeof setTimeout> | null; done: boolean }

export interface StepUpLocal {
  /** Answers `link.stepUp` for a relay caller. Throws (as an RpcError) when it may not. */
  challenge(caller: PhoneCaller, params: unknown): Promise<unknown>;
}

export interface HostLinkDeps {
  db: Db;
  now: () => number;
  /** When this is false, `start` returns without creating a socket. */
  useAnywhere?: (() => boolean) | undefined;
  /** The relay's base address (`wss://idx-relay.example.workers.dev`). */
  relayUrl?: (() => string | undefined) | undefined;
  /** Injected so a test can prove no socket is created. Defaults to `dialRelay`. */
  dial?: ((url: string) => LinkSocket) | undefined;
  /** Where the Mac's keys are sealed. Without one, the link refuses to start (no keys in memory only in production). */
  identity: IdentityStore;
  relayHost?: string | undefined;
  /**
   * The shared phone pipeline (same guard, same handlers as Wi-Fi and Tailscale). Without it, every call is refused:
   * the link never answers "ok" for work it did not do.
   */
  serve?: ((conn: PhoneConn, ctx: PipelineCtx) => void) | undefined;
  stepUp?: StepUpLocal | undefined;
  onSheet?: ((sheet: PairSheet) => void) | undefined;
  /** Status changed (relay state, devices, desk). */
  onChange?: (() => void) | undefined;
  log?: ((msg: string) => void) | undefined;
  /** Reconnect delays; tests shorten them. */
  backoff?: { minMs: number; maxMs: number } | undefined;
  /** Deadlines; tests shorten them. `controlMs` counts from when a control frame is asked for, not from when it is sent. */
  timeouts?: { controlMs?: number; authMs?: number } | undefined;
}

export interface LinkStatus {
  state: 'off' | 'connecting' | 'connected' | 'error';
  macId: string | null;
  error?: string | undefined;
  desk: DeskState;
}

/**
 * IDX-1185 L3: the Mac dials the relay and speaks Noise to paired phones. With Use anywhere off, `start` does nothing.
 */
export class HostLink {
  readonly store: PhoneStore;
  desk: PairingDesk;
  private identity: MacIdentity | null = null;
  private sock: LinkSocket | null = null;
  private readonly sessions = new Map<string, Conn>();
  private authed = false;
  private stopped = true;
  private retryMs = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private qrTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly controls: Pending[] = [];
  private inFlight: Pending | null = null;
  private lastError: string | undefined;
  private authTimer: ReturnType<typeof setTimeout> | null = null;
  /** Device routes whose `remove` the relay never confirmed: sent again after every re-authentication. */
  private readonly unsyncedRemovals = new Set<string>();
  /** Second review: every message to the relay is paced so the relay never closes the Mac's socket for its rate. */
  private readonly sendBucket = new TokenBucket(LINK_HOST.relaySendPerSec, LINK_HOST.relaySendBurst, () => Date.now());
  private readonly relayOut: string[] = [];
  private readonly ready: Conn[] = [];
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  /** Sessions that have decrypted a transport frame (D6). Handshake alone does not count. */
  connectedSessions = 0;

  constructor(private readonly deps: HostLinkDeps) {
    this.store = new PhoneStore(deps.db);
    this.desk = this.newDesk(new Uint8Array(LINK_HOST.secretBytes));
  }

  get macId(): string | null { return this.identity?.macId ?? null; }
  /** Second review: the link holds the Mac's private keys; printing it (a log, a crash report) must not show them (D17). */
  [Symbol.for('nodejs.util.inspect.custom')](): string { return `[HostLink ${this.macId ?? 'off'}]`; }
  toJSON(): { macId: string | null } { return { macId: this.macId }; }
  /** Live relay sessions (pairing and paired). */
  sessionCount(): number { return this.sessions.size; }
  /** Bytes waiting for the relay's rate, across every phone. */
  queuedBytes(): number { let n = 0; for (const s of this.sessions.values()) n += s.outBytes; return n; }
  private get controlMs(): number { return this.deps.timeouts?.controlMs ?? LINK_HOST.controlTimeoutMs; }
  /** Tests only: the Mac's static key pair, to drive a phone. */
  get macStatic(): KeyPair {
    if (!this.identity) throw new Error('not started');
    return this.identity.staticKey;
  }

  private newDesk(pub: Uint8Array): PairingDesk {
    return new PairingDesk({ relayHost: this.deps.relayHost ?? 'relay.invalid', macStaticPub: pub, now: this.deps.now, sha256Hex: tokenHash });
  }

  private base(): string | undefined {
    const on = this.deps.useAnywhere ? this.deps.useAnywhere() : useAnywhereEnabled(this.deps.db);
    if (!on) return undefined;
    const url = this.deps.relayUrl ? this.deps.relayUrl() : storedRelayUrl(this.deps.db);
    if (!url || !relayUrlAllowed(url)) return undefined;
    return url.replace(/\/+$/, '');
  }

  /** No keys, no dial, no socket, when Use anywhere is off or no relay URL is stored. Never throws. */
  async start(): Promise<void> {
    if (!this.stopped) return;
    if (!this.base()) return;
    let identity: MacIdentity | null;
    try {
      identity = await this.deps.identity.load();
      if (!identity) {
        // Paired relay phones but no keys: a new key would silently orphan them (a new macId they never pinned). Say so.
        if (this.store.devices().some((d) => d.staticPub !== undefined)) {
          this.lastError = LINK_HOST.copy.keysMissing;
          this.say('relay: paired phones exist but the Mac keys are missing; Use anywhere stays off');
          this.deps.onChange?.();
          return;
        }
        identity = createMacIdentity();
        await this.deps.identity.save(identity);
      }
    } catch {
      this.lastError = LINK_HOST.copy.keysLocked;
      this.say('relay: the Mac keys could not be opened; Use anywhere stays off');
      this.deps.onChange?.();
      return;
    }
    this.identity = identity;
    this.desk = this.newDesk(identity.staticKey.publicKey);
    this.stopped = false;
    this.dial();
  }

  private dial(): void {
    if (this.stopped || !this.identity) return;
    const base = this.base();
    if (!base) { this.close(); return; }
    this.authed = false;
    const dial = this.deps.dial ?? dialRelay;
    let sock: LinkSocket;
    try {
      sock = dial(`${base}/v1/mac/${this.identity.macId}`);
    } catch {
      this.say('relay: could not dial');
      this.scheduleRedial();
      return;
    }
    this.sock = sock;
    const gone = (): void => {
      if (this.sock !== sock) return;
      this.sock = null;
      this.authed = false;
      this.relayOut.length = 0;
      this.clearAuthTimer();
      this.failSessions();
      this.failControl();
      this.deps.onChange?.();
      this.scheduleRedial();
    };
    sock.onMessage((data) => { if (this.sock === sock) this.onRelay(data); });
    sock.onClose(gone);
    // Second review: a relay that accepts the socket but never authenticates the Mac must not hold it forever.
    this.clearAuthTimer();
    this.authTimer = setTimeout(() => {
      this.authTimer = null;
      if (this.sock !== sock || this.authed) return;
      this.lastError = LINK_HOST.copy.relayTimeout;
      gone();
      try { sock.close(); } catch { /* already closed */ }
    }, this.deps.timeouts?.authMs ?? LINK_HOST.authTimeoutMs);
    this.authTimer.unref?.();
    this.deps.onChange?.();
  }

  private clearAuthTimer(): void {
    if (this.authTimer) clearTimeout(this.authTimer);
    this.authTimer = null;
  }

  private scheduleRedial(): void {
    if (this.stopped || this.retryTimer) return;
    const b = this.deps.backoff ?? { minMs: LINK_HOST.redialMinMs, maxMs: LINK_HOST.redialMaxMs };
    this.retryMs = this.retryMs === 0 ? b.minMs : Math.min(this.retryMs * 2, b.maxMs);
    this.retryTimer = setTimeout(() => { this.retryTimer = null; this.dial(); }, this.retryMs);
    this.retryTimer.unref?.();
  }

  close(): void {
    this.stopped = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.qrTimer) clearTimeout(this.qrTimer);
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.retryTimer = null;
    this.qrTimer = null;
    this.flushTimer = null;
    this.clearAuthTimer();
    this.failSessions();
    this.failControl();
    this.desk.cancel();
    const sock = this.sock;
    this.sock = null;
    this.authed = false;
    this.relayOut.length = 0;
    sock?.close();
    this.deps.onChange?.();
  }

  status(): LinkStatus {
    const state = this.stopped ? (this.lastError ? 'error' : 'off') : this.authed ? 'connected' : 'connecting';
    const desk = this.desk.state();
    const safe = desk.state === 'qr' ? { state: 'qr' as const, qr: { ...desk.qr, url: redactPairingSecret(desk.qr.url) } } : desk;
    return { state, macId: this.macId, ...(this.lastError ? { error: redactPairingSecret(this.lastError) } : {}), desk: safe };
  }

  // ── Pairing (the Mac's sheet; Settings calls these through `link.pair.*`) ───────────────────────────────────────

  /** `kind` is chosen on the Mac when the QR is shown, never by the device that scans it. */
  async showQr(kind: DeviceKind = 'native'): Promise<{ url: string; expiresAt: number }> {
    // Second review: never wait on a relay that is not there; the Settings sheet says "Not connected" at once.
    if (this.stopped || !this.identity || !this.authed) throw new Error(LINK_HOST.copy.notConnected);
    const qr = this.desk.show(kind);
    await this.drainClosedQrs();
    // The relay must know the one-time ticket before the phone can connect with it.
    const ok = await this.control('add', qr.pairId, qr.ticketHash);
    if (!ok) { this.desk.cancel(); await this.drainClosedQrs(); throw new Error(LINK_HOST.copy.notConnected); }
    if (this.qrTimer) clearTimeout(this.qrTimer);
    this.qrTimer = setTimeout(() => { void this.expireQr(); }, Math.max(0, qr.expiresAt - this.deps.now()) + LINK_HOST.sheetTtlMs);
    this.qrTimer.unref?.();
    this.deps.onChange?.();
    return { url: qr.url, expiresAt: qr.expiresAt };
  }

  private async expireQr(): Promise<void> {
    this.desk.current();
    this.desk.pending();
    await this.drainClosedQrs();
    this.dropPairing();
    this.deps.onChange?.();
  }

  async cancelPairing(): Promise<void> {
    this.desk.cancel();
    this.dropPairing();
    await this.drainClosedQrs();
    this.deps.onChange?.();
  }

  /** A log line or error text never carries the QR secret. */
  private say(msg: string): void {
    this.deps.log?.(redactPairingSecret(msg));
  }

  /**
   * On every successful Mac auth (including the first start after a crash): delete pairing-ticket rows the desk no
   * longer has. A QR still on screen is registered again.
   */
  private async afterAuth(): Promise<void> {
    const open = this.desk.current();
    const swept = await this.control('sweep', '', '');
    if (swept) {
      const still = this.desk.current();
      if (open && still && still.pairId === open.pairId) await this.control('add', still.pairId, still.ticketHash);
    }
    for (const id of [...this.unsyncedRemovals]) {
      void this.control('remove', id, '').then((ok) => { if (ok) this.unsyncedRemovals.delete(id); });
    }
  }

  private async drainClosedQrs(): Promise<void> {
    for (const q of this.desk.closed.splice(0)) await this.control('remove', q.pairId, '');
  }

  private dropPairing(): void {
    for (const s of [...this.sessions.values()]) if (s.pairing) this.drop(s);
  }

  /** The owner confirmed sheet `sheetId`. Until this, the phone is not stored. Null when that sheet is gone. */
  async confirmPair(sheetId: string): Promise<StoredDevice | null> {
    const shown = this.desk.pending();
    if (!shown || shown.id !== sheetId) return null;
    const session = this.sessions.get(shown.sessionId);
    if (!session?.transport || !session.open || !session.pairing) return null;
    let sheet: PairSheet;
    try { sheet = this.desk.confirm(sheetId); } catch { return null; }
    const qr = this.desk.takeOpen();
    const token = b64urlEncode(randomBytes(LINK_HOST.secretBytes));
    const device: StoredDevice = {
      id: randomUUID(),
      name: sheet.name,
      pairedAt: this.deps.now(),
      schema: 2,
      kind: sheet.kind,
      staticPub: sheet.deviceStaticPub,
      ...(sheet.approvalPub !== undefined ? { approvalPub: sheet.approvalPub } : {}),
      scopes: sheet.kind === 'guest' ? ['view'] : ['phone'],
      relayTokenHash: tokenHash(token),
      // Older builds require a bearer hash on every row. This one is of a secret nobody keeps, so it never matches `find`.
      tokenHash: tokenHash(randomBytes(LINK_HOST.secretBytes).toString('hex')),
      ...(sheet.kind === 'guest' ? { expiresAt: this.deps.now() + LINK_HOST.guestTtlMs } : {}),
    };
    const stored = this.store.addLinked(device);
    if (!stored) { this.drop(session); if (qr) await this.control('remove', qr.pairId, ''); return null; }
    if (!await this.control('add', stored.id, stored.relayTokenHash!)) {
      this.store.remove(stored.id);
      this.drop(session);
      if (qr) await this.control('remove', qr.pairId, '');
      return null;
    }
    // The phone learns its device id and relay token inside Noise; then the one-time ticket is removed, which also
    // closes the pairing socket on the relay, and the phone reconnects as the paired device.
    this.sendNow(session, { type: 'paired', deviceId: stored.id, relayToken: token, macId: this.macId });
    this.drop(session);
    if (qr) await this.control('remove', qr.pairId, '');
    this.deps.onChange?.();
    return stored;
  }

  /** Remove one phone: the store, the relay route (which cuts its sockets) and any live session. */
  async revoke(id: string): Promise<void> {
    this.store.remove(id);
    for (const s of [...this.sessions.values()]) if (s.device?.id === id || s.id === id) this.drop(s);
    // The Mac stops serving this device whatever the relay does (D6 re-reads the store). The relay route is defence in
    // depth: when the relay does not confirm the removal, it is sent again after the next authentication.
    this.unsyncedRemovals.add(id);
    if (await this.control('remove', id, '')) this.unsyncedRemovals.delete(id);
    this.deps.onChange?.();
  }

  /**
   * Every phone is removed, the relay drops every route of this Mac, and the Mac's keys are replaced (a new macId, a
   * new relay room). Old sessions cannot resume: their Mac key is gone.
   */
  async signOutEverywhere(): Promise<string[]> {
    const gone = this.store.removeAll().map((d) => d.id);
    this.desk.cancel();
    this.desk.closed.splice(0);
    // Second review: cut every live session BEFORE waiting on the relay, so nothing in flight is applied meanwhile.
    this.failSessions();
    this.unsyncedRemovals.clear();
    await this.control('drop', '', '');
    const next = createMacIdentity();
    try {
      await this.deps.identity.save(next);
    } catch {
      // The keys could not be sealed: stay off rather than run on a key that is not saved (no phone is paired now).
      this.close();
      this.lastError = LINK_HOST.copy.keysLocked;
      this.deps.onChange?.();
      return gone;
    }
    this.identity = next;
    this.desk = this.newDesk(next.staticKey.publicKey);
    const sock = this.sock;
    this.sock = null;
    this.authed = false;
    this.relayOut.length = 0;
    this.failControl();
    sock?.close();
    this.retryMs = 0;
    if (!this.stopped) this.dial();
    this.deps.onChange?.();
    return gone;
  }

  // ── Relay messages ─────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * Every message to the relay goes through here, paced by `sendBucket` (40/s, burst 40: at most 80 in any second; the
   * relay closes the Mac's socket above 100). Control frames and handshake replies wait in `relayOut`; phone traffic waits
   * in each session's own queue and is packed when it is sent (`flush`).
   */
  private sendRelay(msg: Record<string, unknown>): void {
    if (!this.sock) return;
    const text = JSON.stringify(msg);
    if (this.relayOut.length === 0 && this.sendBucket.take()) { this.sock.send(text); return; }
    if (this.relayOut.length >= LINK_HOST.relayOutMax) {
      // Cannot happen within the session and control caps; if it does, start the socket again rather than grow.
      this.say('relay: outbound queue full; reconnecting');
      const sock = this.sock;
      sock.close();
      return;
    }
    this.relayOut.push(text);
    this.scheduleFlush();
  }

  private scheduleFlush(): void {
    if (this.flushTimer || this.stopped) return;
    this.flushTimer = setTimeout(() => { this.flushTimer = null; this.flush(); }, Math.ceil(LINK_HOST.msPerSec / LINK_HOST.relaySendPerSec));
    this.flushTimer.unref?.();
  }

  /** Sends what the rate allows: relay messages first, then one packed frame per phone in turn (round robin). */
  private flush(): void {
    const sock = this.sock;
    if (!sock) { this.relayOut.length = 0; return; }
    for (;;) {
      if (this.relayOut.length > 0) {
        if (!this.sendBucket.take()) break;
        sock.send(this.relayOut.shift()!);
        continue;
      }
      const s = this.ready.shift();
      if (!s) return;
      if (!s.open || !s.transport || s.out.length === 0) continue;
      if (!this.sendBucket.take()) { this.ready.unshift(s); break; }
      this.sendPacked(s);
      if (s.out.length > 0) this.ready.push(s);
    }
    this.scheduleFlush();
  }

  private sendPacked(s: Conn): void {
    const { text, taken } = pack(s.out);
    for (const t of taken) s.outBytes -= t.bytes;
    const frame = s.transport!.encrypt(new TextEncoder().encode(text), this.deps.now());
    this.sock?.send(JSON.stringify({ type: 'frame', to: s.id, body: `t.${b64urlEncode(frame)}` }));
  }

  private control(op: ControlOp, deviceId: string, hash: string): Promise<boolean> {
    return new Promise((resolve) => {
      if (this.stopped || this.controls.length >= LINK_HOST.controlQueueMax) return resolve(false);
      const entry: Pending = { op, deviceId, tokenHash: hash, resolve, timer: null, done: false };
      // The deadline runs from now, whether or not the relay is there to send it to (second review: no hang).
      entry.timer = setTimeout(() => this.finishControl(entry, false), this.controlMs);
      entry.timer.unref?.();
      this.controls.push(entry);
      this.pumpControl();
    });
  }

  private finishControl(entry: Pending, ok: boolean): void {
    if (entry.done) return;
    entry.done = true;
    if (entry.timer) clearTimeout(entry.timer);
    const i = this.controls.indexOf(entry);
    if (i >= 0) this.controls.splice(i, 1);
    if (this.inFlight === entry) this.inFlight = null;
    if (!ok) this.say(`relay: control ${entry.op} was not confirmed`);
    entry.resolve(ok);
    this.pumpControl();
  }

  private pumpControl(): void {
    if (this.inFlight || !this.authed || !this.identity) return;
    const next = this.controls.shift();
    if (!next) return;
    const ts = Date.now();
    const nonce = b64urlEncode(randomBytes(LINK_HOST.secretBytes));
    const sig = ed25519Sign(this.identity.relayKey.secretKey, controlMessage({ op: next.op, deviceId: next.deviceId, tokenHash: next.tokenHash, macId: this.identity.macId, ts, nonce }));
    this.inFlight = next;
    this.sendRelay({ type: 'control', op: next.op, deviceId: next.deviceId, tokenHash: next.tokenHash, ts, nonce, sig: b64urlEncode(sig) });
  }

  private settleControl(ok: boolean): void {
    if (this.inFlight) this.finishControl(this.inFlight, ok);
  }

  /** The socket closed: what was sent is lost. Queued controls keep their own deadlines; on close() everything settles. */
  private failControl(): void {
    if (this.inFlight) this.finishControl(this.inFlight, false);
    if (this.stopped) for (const p of [...this.controls]) this.finishControl(p, false);
  }

  private onRelay(data: string): void {
    if (data.length > RELAY_MAX_MESSAGE) { this.sock?.close(); return; }
    let msg: Record<string, unknown>;
    try {
      const parsed = JSON.parse(data) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('shape');
      msg = parsed as Record<string, unknown>;
    } catch { this.sock?.close(); return; }
    const id = this.identity;
    if (!id) return;
    if (!this.authed) {
      if (msg.type === 'challenge' && typeof msg.nonce === 'string') {
        let nonce: Uint8Array;
        try { nonce = b64urlDecode(msg.nonce, LINK_HOST.secretBytes); } catch { this.sock?.close(); return; }
        const sig = signRelayChallenge(id.relayKey.secretKey, nonce, id.macId);
        this.sendRelay({ type: 'auth', pub: b64urlEncode(id.relayKey.publicKey), sig: b64urlEncode(sig) });
        return;
      }
      if (msg.type === 'authed' && msg.macId === id.macId) {
        this.authed = true;
        this.clearAuthTimer();
        this.retryMs = 0;
        this.lastError = undefined;
        this.deps.onChange?.();
        void this.afterAuth();
        return;
      }
      if (msg.type === 'error') {
        this.lastError = LINK_HOST.copy.relayRefused;
        this.say(`relay: refused the Mac (${typeof msg.status === 'number' ? msg.status : '?'})`);
      }
      return;
    }
    if (msg.type === 'ok') {
      // Second review: an `ok` must name the control in flight. A late `ok` for a control that already timed out would
      // otherwise confirm the NEXT one (an add the relay may refuse, or a removal it never made).
      const cur = this.inFlight;
      if (cur && msg.op === cur.op && (cur.op === 'drop' || cur.op === 'sleep' || cur.op === 'sweep' || msg.deviceId === cur.deviceId)) this.settleControl(true);
      return;
    }
    if (msg.type === 'error') {
      if (msg.reason === 'control-skew') {
        this.lastError = LINK_HOST.copy.clockSkew;
        this.deps.onChange?.();
      }
      if (this.inFlight) this.settleControl(false);
      return;
    }
    if (msg.type === 'status') return;
    if (msg.type !== 'frame') return;
    const from = msg.from;
    const body = msg.body;
    if (typeof from !== 'string' || typeof body !== 'string' || from.length === 0 || from.length > LINK_HOST.maxRelayIdChars) return;
    if (body.length > LINK_HOST.frameB64Max + 2) { this.dropId(from); return; }
    const kind = body.slice(0, 2);
    let bytes: Uint8Array;
    try { bytes = b64urlDecode(body.slice(2)); } catch { this.dropId(from); return; }
    if (kind === 'h.') this.onHandshake(from, bytes);
    else if (kind === 't.') this.onTransport(from, bytes);
    else this.dropId(from);
  }

  // ── Sessions ───────────────────────────────────────────────────────────────────────────────────────────────────

  private dropId(id: string): void {
    const s = this.sessions.get(id);
    if (s) this.drop(s);
  }

  /** A Noise message 1 from relay device `from`. A new one replaces that device's old session (the phone reconnected). */
  private onHandshake(from: string, body: Uint8Array): void {
    const id = this.identity!;
    const qr = this.desk.current();
    const pairing = qr !== null && from === qr.pairId;
    const old = this.sessions.get(from);
    if (old) {
      // A second message 1 on the QR's ticket after the first one PROVED the psk (its first transport frame decrypted;
      // in IKpsk2 the responder cannot tell a wrong psk before that): someone else holds the QR. Kill it.
      if (pairing && old.connected) { this.desk.cancel(); this.dropPairing(); void this.drainClosedQrs(); this.deps.onChange?.(); return; }
      this.drop(old);
    }
    if (!pairing && !this.store.devices().some((d) => d.id === from && d.staticPub !== undefined)) return;
    if (this.sessions.size >= MAX_LINK_SESSIONS) return;
    const session: Conn = {
      id: from, pairing, hs: null, transport: null, remoteStatic: null, device: null, connected: false, open: true,
      bucket: new TokenBucket(LINK_HOST.callsPerSecond, LINK_HOST.burst, this.deps.now), onText: null, onClose: [],
      out: [], outBytes: 0, dropped: 0, partSeq: 0,
    };
    this.sessions.set(from, session);
    try {
      if (pairing) {
        const psk = this.desk.beginAttempt();
        session.hs = startHandshake({ pattern: 'IKpsk2', role: 'responder', staticKey: id.staticKey, psk, now: this.deps.now() });
      } else {
        session.hs = startHandshake({ pattern: 'IK', role: 'responder', staticKey: id.staticKey, now: this.deps.now() });
      }
      const payload = session.hs.readMessage(body);
      if (payload.length !== 0) throw new Error('payload'); // D5
      const remote = session.hs.remoteStatic;
      if (!remote) throw new Error('identity');
      session.remoteStatic = remote;
      if (!pairing) {
        // D6: the static key proven by the handshake must be the paired key of THIS relay device id, unexpired.
        const known = this.store.findByStaticPub(b64urlEncode(remote));
        if (!known || known.id !== from || (known.expiresAt !== undefined && this.deps.now() >= known.expiresAt)) throw new Error('unknown');
        session.device = known;
      }
      const reply = session.hs.writeMessage(); // D5: empty payload
      if (!session.hs.transport) throw new Error('transport');
      session.transport = session.hs.transport;
      this.sendRelay({ type: 'frame', to: from, body: `h.${b64urlEncode(reply)}` });
    } catch (err) {
      if (pairing && (err as Error).message !== 'locked') this.desk.noteFailure();
      this.drop(session);
      if (pairing) void this.drainClosedQrs();
    }
  }

  private onTransport(from: string, body: Uint8Array): void {
    const session = this.sessions.get(from);
    if (!session?.transport || !session.open) return;
    let plain: Uint8Array;
    try { plain = session.transport.decrypt(body); } catch { this.drop(session); return; }
    if (!session.connected) {
      session.connected = true;
      this.connectedSessions += 1;
      if (session.device) this.store.touchLink(session.device.id, this.deps.now());
    }
    if (session.pairing) { this.pairingPayload(session, plain); return; }
    // Revoked (any path, including Settings ▸ Phone) since the handshake: cut at the next frame.
    const device = this.store.devices().find((d) => d.id === session.device?.id);
    if (!device) { this.drop(session); return; }
    session.device = device;
    if (plain.length > LINK_HOST.maxRpcBytes) { this.drop(session); return; }
    if (!session.onText) this.serve(session);
    session.onText?.(new TextDecoder().decode(plain));
  }

  private serve(session: Conn): void {
    const serve = this.deps.serve;
    const conn: PhoneConn = {
      send: (frame, droppable) => this.sendPlain(session, frame, droppable === true),
      close: () => this.drop(session),
      onMessage: (cb) => { session.onText = cb; },
      onClose: (cb) => { session.onClose.push(cb); },
    };
    if (!serve) {
      // Not wired (a build without the pipeline): say so, never "ok".
      session.onText = (text) => {
        let id: unknown = null;
        try { id = (JSON.parse(text) as { id?: unknown }).id ?? null; } catch { /* not JSON */ }
        this.sendPlain(session, JSON.stringify({ jsonrpc: '2.0', id, error: { code: LINK_HOST.notWiredCode, message: LINK_HOST.copy.notWired } }));
      };
      return;
    }
    const device = session.device!;
    serve(conn, {
      device,
      phonePath: 'relay',
      surface: 'phone',
      caller: () => this.callerOf(device.id),
      take: () => session.bucket.take(),
      touch: () => this.store.touchLink(device.id, this.deps.now()),
      local: (method, params, caller) => (method === LINK_HOST.stepUpMethod && this.deps.stepUp ? this.deps.stepUp.challenge(caller, params) : undefined),
    });
  }

  /** The caller as the store says now: kind, lock and expiry are never taken from the phone. */
  private callerOf(id: string): PhoneCaller | null {
    const d = this.store.devices().find((x) => x.id === id);
    if (!d || d.staticPub === undefined) return null;
    return {
      deviceId: d.id,
      origin: undefined,
      channel: 'relay',
      kind: d.kind ?? 'native',
      assurance: 'none',
      answersLocked: d.answersLocked === true,
      ...(d.expiresAt !== undefined ? { expiresAt: d.expiresAt } : {}),
    };
  }

  private pairingPayload(session: Conn, plain: Uint8Array): void {
    let msg: { type?: unknown; name?: unknown; deviceStaticPub?: unknown; approvalPub?: unknown; kind?: unknown };
    try { msg = JSON.parse(new TextDecoder().decode(plain)) as typeof msg; } catch { this.drop(session); return; }
    if (msg.type !== 'pair' || !session.remoteStatic) { this.drop(session); return; }
    const presented = typeof msg.deviceStaticPub === 'string' ? msg.deviceStaticPub : '';
    if (presented !== b64urlEncode(session.remoteStatic)) { this.drop(session); return; } // D6
    // The kind is the one the owner chose when showing the QR. A device that claims another kind is refused.
    const kind = this.desk.offerKind;
    if (kind === null || msg.kind !== kind) { this.drop(session); return; }
    const words = session.transport?.fingerprint;
    const name = typeof msg.name === 'string' ? msg.name.trim() : '';
    if (!words || name.length === 0 || name.length > LINK_HOST.maxDeviceName) { this.drop(session); return; }
    let approvalPub: string | undefined;
    if (kind === 'native') {
      if (typeof msg.approvalPub !== 'string' || !validP256(msg.approvalPub)) { this.drop(session); return; }
      approvalPub = msg.approvalPub;
    }
    const staged = this.desk.stage(session.id, { name, words, deviceStaticPub: presented, ...(approvalPub !== undefined ? { approvalPub } : {}), kind });
    if (!staged) {
      this.dropPairing();
      void this.drainClosedQrs();
      this.say('relay pairing: a second device used the same QR; the QR was cancelled');
      this.deps.onChange?.();
      return;
    }
    this.deps.onSheet?.(staged);
    this.deps.onChange?.();
  }

  /**
   * Second review (named weaknesses 1 and 2). A message to a phone is queued for that phone and sent at the relay's
   * pace, packed with what queued behind it (link-frames.ts). A reply larger than one frame goes as `link.part`s; one
   * larger than `maxReplyBytes` becomes an explicit error for its id. Under pressure, pushed events (`droppable`) are
   * shed and counted in a `link.dropped` notice; replies never are. If replies alone overflow the queue, the session is
   * closed (the phone reconnects) rather than grow.
   */
  private sendPlain(session: Conn, value: unknown, droppable = false): void {
    if (!session.transport || !session.open) return;
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    const bytes = utf8Bytes(text);
    let msgs: OutMsg[];
    if (bytes <= LINK_HOST.maxRpcBytes) {
      msgs = [{ text, bytes, droppable }];
    } else if (droppable) {
      return this.shed(session, 1);
    } else {
      const parts = partsOf(text, session.partSeq++);
      if (parts) msgs = parts.map((p) => ({ text: p, bytes: utf8Bytes(p), droppable: false }));
      else {
        const err = tooLargeError(text);
        if (!err) return this.shed(session, 1);
        this.say('relay: a reply was too large to carry; the phone was told');
        msgs = [{ text: err, bytes: utf8Bytes(err), droppable: false }];
      }
    }
    const size = msgs.reduce((a, m) => a + m.bytes, 0);
    if (session.outBytes + size > LINK_HOST.sessionQueueBytes) {
      if (droppable) return this.shed(session, 1);
      this.shed(session, 0);
      if (session.outBytes + size > LINK_HOST.sessionQueueBytes) {
        this.say('relay: a phone could not keep up with its replies; its session was closed');
        this.drop(session);
        return;
      }
    }
    // Fast path: nothing waiting and the rate allows it, so send now (keeps a quiet session's latency at zero).
    if (session.out.length === 0 && this.relayOut.length === 0 && msgs.length === 1 && this.sock && this.sendBucket.take()) {
      const frame = session.transport.encrypt(new TextEncoder().encode(msgs[0]!.text), this.deps.now());
      this.sock.send(JSON.stringify({ type: 'frame', to: session.id, body: `t.${b64urlEncode(frame)}` }));
      return;
    }
    const wasIdle = session.out.length === 0;
    for (const m of msgs) { session.out.push(m); session.outBytes += m.bytes; }
    if (wasIdle) this.ready.push(session);
    this.scheduleFlush();
  }

  /** Encrypts now and hands the frame to the relay queue (so it survives the session being dropped right after). */
  private sendNow(session: Conn, value: unknown): void {
    if (!session.transport || !session.open) return;
    const frame = session.transport.encrypt(new TextEncoder().encode(JSON.stringify(value)), this.deps.now());
    this.sendRelay({ type: 'frame', to: session.id, body: `t.${b64urlEncode(frame)}` });
  }

  /** Drops every queued pushed event of this phone (plus `extra` not queued) and leaves one `link.dropped` notice last. */
  private shed(session: Conn, extra: number): void {
    let n = extra;
    const kept: OutMsg[] = [];
    for (const m of session.out) {
      if (m.droppable) { n += 1; continue; }
      if (m.notice) continue;
      kept.push(m);
    }
    if (n === 0 && kept.length === session.out.length) return;
    session.dropped += n;
    const notice = droppedNotice(session.dropped);
    kept.push({ text: notice, bytes: utf8Bytes(notice), droppable: false, notice: true });
    const wasIdle = session.out.length === 0;
    session.out = kept;
    session.outBytes = kept.reduce((a, m) => a + m.bytes, 0);
    if (wasIdle) this.ready.push(session);
    this.scheduleFlush();
  }

  private drop(session: Conn): void {
    if (!session.open) return;
    session.open = false;
    session.out = [];
    session.outBytes = 0;
    try { session.transport?.close(); } catch { /* already closed */ }
    if (this.sessions.get(session.id) === session) this.sessions.delete(session.id);
    for (const cb of session.onClose.splice(0)) { try { cb(); } catch { /* never blocks */ } }
  }

  private failSessions(): void {
    for (const s of [...this.sessions.values()]) this.drop(s);
  }
}

const P256_SPKI_UNCOMPRESSED = Buffer.from('3059301306072a8648ce3d020106082a8648ce3d030107034200', 'hex');
const P256_SPKI_COMPRESSED = Buffer.from('3039301306072a8648ce3d020106082a8648ce3d030107032200', 'hex');

/** A SEC1 P-256 public key (uncompressed or compressed) that OpenSSL accepts as a point on the curve. */
export function validP256(b64: string): boolean {
  try {
    const bytes = b64urlDecode(b64);
    // The SPKI prefix ends with the BIT STRING length byte and then the unused-bits byte (0); the point is length - 1.
    const want = (prefix: Buffer): number => prefix[prefix.length - 2]! - 1;
    const prefix = bytes.length === want(P256_SPKI_UNCOMPRESSED) && bytes[0] === 4 ? P256_SPKI_UNCOMPRESSED
      : bytes.length === want(P256_SPKI_COMPRESSED) && (bytes[0] === 2 || bytes[0] === 3) ? P256_SPKI_COMPRESSED : null;
    if (!prefix) return false;
    const key = createPublicKey({ key: Buffer.concat([prefix, bytes]), format: 'der', type: 'spki' });
    return key.asymmetricKeyDetails?.namedCurve === 'prime256v1';
  } catch {
    return false;
  }
}

/** Rebuild a key pair from its stored secrets (`link-keys.ts`). */
export function identityFromSecrets(x25519Secret: Uint8Array, ed25519Seed: Uint8Array): MacIdentity {
  const staticKey: KeyPair = { secretKey: x25519Secret, publicKey: x25519Public(x25519Secret) };
  const pk = createPublicKey(createPrivateKey({ key: Buffer.concat([ED25519_PKCS8, Buffer.from(ed25519Seed)]), format: 'der', type: 'pkcs8' }));
  const raw = new Uint8Array((pk.export({ format: 'der', type: 'spki' }) as Buffer).subarray(-LINK_HOST.secretBytes));
  return { staticKey, relayKey: { secretKey: ed25519Seed, publicKey: raw }, macId: macId(staticKey.publicKey) };
}

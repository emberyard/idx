import { randomBytes } from 'node:crypto';
import { WebSocket } from 'ws';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { isVersionString, type ProtocolRange } from '@idx/protocol/config-compat';
import { PHONE_RELAY } from '@idx/protocol/config-phone-relay';
import { b64urlEncode, decodeRelay, encodeRelay, KIND_CLOSE, KIND_DATA, KIND_OPEN, startHostSession, type RelaySession } from '@idx/phone-relay';
import { credentialFresh, type Gateway, type Via } from './gateway.js';
import type { PhoneLink } from './phone-link.js';
import type { PairingCodes } from './pairing.js';
import type { PhoneStore } from './phone-store.js';

export type RelayRunState = 'off' | 'connecting' | 'waiting' | 'online' | 'unreachable';

export interface RelayBridgeDeps {
  base: string;
  roomId: string;
  gateway: Gateway;
  store: PhoneStore;
  pairing: PairingCodes;
  now: () => number;
  addresses: () => string[];
  log: (message: string) => void;
  onChange: () => void;
}

/**
 * The Mac dials out to the relay and serves the same phone API on each sealed leg.
 * Pairing and the device token happen inside the seal. The relay only sees ciphertext.
 */
export class RelayBridge {
  state: RelayRunState = 'off';
  private ws: WebSocket | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private attempt = 0;
  private stopped = true;
  private socketUp = false;
  private readonly legs = new Map<bigint, RelayLeg>();

  constructor(private readonly deps: RelayBridgeDeps) {}

  start(): void {
    this.stopped = false;
    this.dial();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const ws = this.ws;
    this.ws = null;
    try { ws?.close(); } catch { /* already closed */ }
    for (const leg of [...this.legs.values()]) leg.drop();
    this.socketUp = false;
    this.state = 'off';
  }

  private dial(): void {
    if (this.stopped) return;
    this.set('connecting');
    const ws = new WebSocket(`${this.deps.base}/v1/rooms/${this.deps.roomId}/host`);
    this.ws = ws;
    let openedThis = false;
    ws.on('open', () => {
      if (this.ws !== ws) return;
      openedThis = true;
      this.socketUp = true;
      this.attempt = 0;
      this.refresh();
    });
    ws.on('message', (data, isBinary) => {
      if (this.ws !== ws) return;
      if (!isBinary) { ws.close(); return; }
      const bytes = asBytes(data);
      if (!bytes) { ws.close(); return; }
      const frame = decodeRelay(bytes);
      if (!frame) { ws.close(); return; }
      if (frame.kind === KIND_OPEN) {
        if (!this.legs.has(frame.conn)) this.legs.set(frame.conn, new RelayLeg(this, frame.conn, this.deps));
        return;
      }
      if (frame.kind === KIND_CLOSE) {
        this.legs.get(frame.conn)?.drop();
        return;
      }
      if (frame.kind === KIND_DATA) this.legs.get(frame.conn)?.feed(frame.payload);
    });
    ws.on('close', () => {
      if (this.ws !== ws && this.ws !== null) return;
      if (this.ws === ws) this.ws = null;
      this.socketUp = false;
      for (const leg of [...this.legs.values()]) leg.drop();
      if (this.stopped) { this.set('off'); return; }
      this.set(openedThis ? 'connecting' : 'unreachable');
      this.schedule();
    });
    ws.on('error', () => { /* the close handler reconnects */ });
  }

  private schedule(): void {
    if (this.timer || this.stopped) return;
    const delay = PHONE_RELAY.retryMs[Math.min(this.attempt, PHONE_RELAY.retryMs.length - 1)]!;
    this.attempt += 1;
    this.timer = setTimeout(() => { this.timer = null; this.dial(); }, delay);
    this.timer.unref?.();
  }

  private saidDown = false;

  private set(next: RelayRunState): void {
    if (this.state === next) return;
    const prev = this.state;
    this.state = next;
    if (next === 'unreachable' && !this.saidDown) {
      this.saidDown = true;
      this.deps.log('phone relay unreachable');
    }
    if (next === 'waiting' || next === 'online') this.saidDown = false;
    if ((next === 'waiting' || next === 'online') && (prev === 'connecting' || prev === 'unreachable' || prev === 'off')) this.deps.log('phone relay connected');
    this.deps.onChange();
  }

  refresh(): void {
    if (this.stopped || !this.socketUp) return;
    const live = [...this.legs.values()].some((leg) => leg.live);
    this.set(live ? 'online' : 'waiting');
  }

  forget(conn: bigint): void {
    this.legs.delete(conn);
  }

  sendData(conn: bigint, payload: Uint8Array): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(encodeRelay(KIND_DATA, conn, payload));
  }

  sendClose(conn: bigint): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(encodeRelay(KIND_CLOSE, conn, new Uint8Array()));
  }
}

class RelayLeg {
  live = false;
  private ended = false;
  private committed = false;
  private deviceId: string | null = null;
  private rotated: string | null = null;
  private phase: 'seal' | 'rotate' | 'live' = 'seal';
  private closeCb: (() => void) | null = null;
  private rpcCb: ((text: string) => void) | null = null;
  private pongCb: (() => void) | null = null;
  private readonly session: RelaySession;
  readonly link: PhoneLink;

  constructor(private readonly bridge: RelayBridge, private readonly conn: bigint, private readonly deps: RelayBridgeDeps) {
    this.session = startHostSession({
      roomId: deps.roomId,
      lookup: (keyId) => deps.store.pskForKey(keyId, deps.now()),
    });
    const leg = this;
    this.link = {
      get readyState() { return leg.ended ? 3 : leg.live ? 1 : 0; },
      maxBytes: PHONE_RELAY.maxPlain,
      send: (data) => leg.sendRpc(data),
      close: () => leg.drop(),
      terminate: () => leg.drop(),
      ping: () => { leg.pongCb?.(); },
      onMessage: (cb) => { leg.rpcCb = cb; },
      onPong: (cb) => { leg.pongCb = cb; },
      onClose: (cb) => { leg.closeCb = cb; },
      onError: () => { /* the relay socket is the liveness check */ },
    };
  }

  feed(payload: Uint8Array): void {
    if (this.ended) return;
    let reply: Uint8Array[];
    let messages: Uint8Array[];
    try {
      const out = this.session.receive(payload);
      reply = out.reply;
      messages = out.messages;
    } catch {
      this.drop();
      return;
    }
    for (const frame of reply) this.bridge.sendData(this.conn, frame);
    for (const message of messages) this.onPlain(message);
  }

  drop(): void {
    if (this.ended) return;
    this.ended = true;
    this.live = false;
    const deps = this.deps;
    const keyId = this.session.acceptedKeyId();
    this.bridge.forget(this.conn);
    if (!this.committed && this.deviceId) {
      deps.store.remove(this.deviceId);
      if (keyId) deps.store.clearRelayPendingIf(keyId);
      deps.onChange();
    }
    this.session.wipe();
    try { this.closeCb?.(); } catch { /* gateway already closed */ }
    this.bridge.sendClose(this.conn);
    this.bridge.refresh();
  }

  private onPlain(bytes: Uint8Array): void {
    const raw = new TextDecoder().decode(bytes);
    let value: Record<string, unknown> | null = null;
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) value = parsed as Record<string, unknown>;
    } catch { value = null; }
    if (!value) { this.drop(); return; }
    if (this.phase === 'live') { this.rpcCb?.(raw); return; }
    if (value.t === 'pair') { this.onPair(value); return; }
    if (value.t === 'auth') { this.onAuth(value); return; }
    if (value.t === 'rotated') { this.onRotated(); return; }
    this.drop();
  }

  private onPair(body: Record<string, unknown>): void {
    const deps = this.deps;
    const code = typeof body.code === 'string' ? body.code : '';
    const name = (typeof body.name === 'string' ? body.name.trim() : '').slice(0, PHONE_REMOTE.pairing.deviceNameMaxChars) || PHONE_REMOTE.pairPage.defaultName;
    const result = deps.pairing.consume(code, 'relay');
    if (result !== 'ok') {
      if (result === 'limited' || deps.pairing.locked()) deps.onChange();
      this.reply({ t: 'error', error: result });
      this.drop();
      return;
    }
    const added = deps.store.add(name, deps.now());
    if (!added) {
      this.reply({ t: 'error', error: 'full' });
      this.drop();
      return;
    }
    this.deviceId = added.device.id;
    const version = isVersionString(body.appVersion) ? body.appVersion : undefined;
    const protocol = protocolOf(body.protocol);
    if (version || protocol) deps.store.setApp(added.device.id, { ...(version ? { version } : {}), ...(protocol ? { protocol } : {}) });
    deps.store.touch(added.device.id, deps.now(), 'relay');
    this.reply({ t: 'paired', ok: true, token: added.token, deviceId: added.device.id, addresses: deps.addresses() });
    const secret = randomBytes(PHONE_RELAY.pskBytes);
    const psk = b64urlEncode(secret);
    secret.fill(0);
    this.rotated = psk;
    this.phase = 'rotate';
    this.reply({ t: 'rotate', psk });
  }

  private onRotated(): void {
    if (this.phase !== 'rotate' || !this.deviceId || !this.rotated) { this.drop(); return; }
    const deps = this.deps;
    const keyId = this.session.acceptedKeyId();
    this.committed = true;
    deps.store.bindRelay(this.deviceId, this.rotated, keyId);
    this.rotated = null;
    // IDX-1685: the pairing is committed. A phone that waits for this (`awaitReady`) keeps nothing until it arrives, so a lost `rotated` cannot leave it holding a pairing the Mac undid.
    this.reply({ t: 'ready' });
    const device = deps.store.devices().find((d) => d.id === this.deviceId);
    this.live = true;
    if (!device || !deps.gateway.adopt(this.link, device, 'relay' satisfies Via)) { this.drop(); return; }
    this.phase = 'live';
    deps.log('phone paired through relay');
    deps.onChange();
    this.bridge.refresh();
  }

  private onAuth(body: Record<string, unknown>): void {
    const deps = this.deps;
    const token = typeof body.token === 'string' ? body.token : '';
    const found = deps.store.find(token);
    // IDX-1335: the same idle and absolute limits as on the gateway: an old token makes the phone pair again.
    const device = found && credentialFresh(found, deps.now()) ? found : null;
    if (!device) {
      this.reply({ t: 'error', error: 'unauthorized' });
      this.drop();
      return;
    }
    this.deviceId = device.id;
    this.committed = true;
    this.reply({ t: 'authed' });
    this.live = true;
    if (!deps.gateway.adopt(this.link, device, 'relay' satisfies Via)) { this.drop(); return; }
    this.phase = 'live';
    deps.store.touch(device.id, deps.now(), 'relay');
    deps.onChange();
    this.bridge.refresh();
  }

  private reply(value: unknown): void {
    try {
      this.bridge.sendData(this.conn, this.session.send(new TextEncoder().encode(JSON.stringify(value))));
    } catch {
      this.drop();
    }
  }

  private sendRpc(data: string): void {
    if (!this.live || this.ended) return;
    try {
      this.bridge.sendData(this.conn, this.session.send(new TextEncoder().encode(data)));
    } catch {
      this.drop();
    }
  }
}

function protocolOf(v: unknown): ProtocolRange | undefined {
  const r = v as { current?: unknown; min?: unknown } | null;
  if (!r || !Number.isInteger(r.current) || !Number.isInteger(r.min)) return undefined;
  return { current: r.current as number, min: r.min as number };
}

function asBytes(data: unknown): Uint8Array | null {
  if (data instanceof Uint8Array) return new Uint8Array(data);
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  return null;
}

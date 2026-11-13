import {
  decodePairingQr,
  derivePsk,
  pairingTicket,
  startHandshake,
  type KeyPair,
  type StaticDh,
  type Transport,
} from '@idx/link';
import type { EventName, EventPayload, MethodName, MethodParams, MethodResult } from '@idx/protocol/schemas';
import { b64url, b64urlAny } from './codec.ts';
import { MAX_DEVICE_NAME } from './constants.ts';
import { FrameReader } from './frames.ts';
import { guestExpiry, reviewOutgoing, setPowers, type ClientPowers, type LinkKind } from './powers.ts';

export interface RelaySocket {
  send(data: string): void;
  close(): void;
  addEventListener(type: 'open' | 'message' | 'close' | 'error', fn: (ev: { data?: string }) => void): void;
}

/** Browser identity: the static public key plus DH that never reveals the scalar. */
export interface StaticIdentity {
  publicKey: Uint8Array;
  staticDh: StaticDh;
}

/** A byte key (tests and the Mac) or a non-extractable WebCrypto key (this browser). */
export type NoiseIdentity = KeyPair | StaticIdentity;

export interface PairInput {
  qrUrl: string;
  kind: LinkKind;
  name: string;
  noise: NoiseIdentity;
  now: number;
}

function staticDhOf(id: NoiseIdentity): StaticDh | null {
  return 'staticDh' in id ? id.staticDh : null;
}

/** When DH is injected, the handshake stores zeros instead of a scalar. */
function handshakeKey(id: NoiseIdentity): KeyPair {
  if (!staticDhOf(id)) return id as KeyPair;
  return { publicKey: id.publicKey, secretKey: new Uint8Array(32) };
}

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void };

/**
 * One browser's relay session. Speaks the host's envelope: `h.` handshake, `t.` transport, `{type:'frame', to:'mac'}`.
 * Pairing is Noise_IKpsk2. After the Mac sends `{type:'paired'}`, the next socket is Noise_IK with the relay token.
 */
export class RelaySession {
  transport: Transport | null = null;
  private reader = new FrameReader();
  private socket: RelaySocket | null = null;
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;
  private readonly handlers = new Map<string, Set<(p: unknown) => void>>();
  private authed = false;
  private pairingPlain: string | null = null;
  private hs: ReturnType<typeof startHandshake> | null = null;
  deviceId = '';
  relayToken = '';
  macId = '';
  kind: LinkKind = 'browser';
  expiresAt: number | undefined;
  passkeyAt: number | undefined;
  closed = false;
  noise: NoiseIdentity;
  /** Set when this browser's static key is a non-extractable CryptoKey. */
  private staticDh: StaticDh | null;
  /** Frames this session wrote. Tests assert high-risk answers never appear here. */
  readonly sent: string[] = [];
  /** Handshake reads are async when `staticDh` is set. Frames stay in order. */
  private inbound: Promise<void> = Promise.resolve();

  constructor(
    private readonly opts: {
      connect: (url: string, token: string) => RelaySocket;
      now: () => number;
      noise: NoiseIdentity;
    },
  ) {
    this.noise = opts.noise;
    this.staticDh = staticDhOf(opts.noise);
  }

  powers(): ClientPowers {
    return {
      channel: 'relay',
      kind: this.kind,
      ...(this.expiresAt !== undefined ? { expiresAt: this.expiresAt } : {}),
      ...(this.passkeyAt !== undefined ? { passkeyAt: this.passkeyAt } : {}),
    };
  }

  publish(): void {
    setPowers(this.powers());
  }

  /** `wss://` only, except a loopback `ws://` used by tests. */
  static deviceUrl(relayBase: string, macId: string): string {
    const base = relayBase.replace(/\/$/, '');
    const u = new URL(base.includes('://') ? base : `wss://${base}`);
    const loopback = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
    if (u.protocol === 'ws:' && !loopback) throw new Error('relay url');
    if (u.protocol !== 'wss:' && u.protocol !== 'ws:') throw new Error('relay url');
    u.protocol = u.protocol === 'ws:' ? 'ws:' : 'wss:';
    u.pathname = `/v1/dev/${macId}`;
    u.search = '';
    u.hash = '';
    return u.toString();
  }

  async pair(input: PairInput, connect = this.opts.connect): Promise<{ deviceId: string; relayToken: string; expiresAt?: number }> {
    const qr = decodePairingQr(input.qrUrl);
    if (input.now >= qr.expiresAtSec * 1000) throw new Error('expired');
    const name = input.name.trim();
    if (name.length === 0 || name.length > MAX_DEVICE_NAME) throw new Error('name');
    this.useIdentity(input.noise);
    this.kind = input.kind;
    this.macId = qr.macId;
    const ticket = b64url(pairingTicket(qr.secret));
    const psk = derivePsk(qr.secret);
    qr.secret.fill(0);
    const url = RelaySession.deviceUrl(`wss://${qr.relayHost}`, qr.macId);
    await this.openSocket(url, ticket, connect);
    this.pairingPlain = JSON.stringify({ type: 'pair', name, deviceStaticPub: b64url(this.noise.publicKey), kind: input.kind });
    this.hs = startHandshake({
      pattern: 'IKpsk2',
      role: 'initiator',
      staticKey: handshakeKey(this.noise),
      remoteStatic: qr.macStaticPub,
      psk,
      now: input.now,
      ...(this.staticDh ? { staticDh: this.staticDh } : {}),
    });
    const pairedWait = this.waitPaired();
    this.writeBody(`h.${b64url(await this.hs.writeMessageAsync())}`);
    const paired = await pairedWait;
    this.deviceId = paired.deviceId;
    this.relayToken = paired.relayToken;
    this.expiresAt = input.kind === 'guest' ? guestExpiry(input.now) : undefined;
    this.publish();
    return { deviceId: this.deviceId, relayToken: this.relayToken, ...(this.expiresAt !== undefined ? { expiresAt: this.expiresAt } : {}) };
  }

  /** Second socket, after the Mac has registered the relay token. Noise_IK, no psk. */
  async resume(args: { relayBase: string; macId: string; token: string; macStaticPub: Uint8Array; kind: LinkKind; expiresAt?: number; passkeyAt?: number }, connect = this.opts.connect): Promise<void> {
    // Guest expiry is enforced on the host (pull request 963), on the Mac clock. This client does not refuse first.
    this.kind = args.kind;
    this.macId = args.macId;
    this.relayToken = args.token;
    this.expiresAt = args.expiresAt;
    this.passkeyAt = args.passkeyAt;
    this.publish();
    const url = RelaySession.deviceUrl(args.relayBase, args.macId);
    await this.openSocket(url, args.token, connect);
    this.hs = startHandshake({
      pattern: 'IK',
      role: 'initiator',
      staticKey: handshakeKey(this.noise),
      remoteStatic: args.macStaticPub,
      now: this.opts.now(),
      ...(this.staticDh ? { staticDh: this.staticDh } : {}),
    });
    this.writeBody(`h.${b64url(await this.hs.writeMessageAsync())}`);
    await this.waitTransport();
  }

  async call<M extends MethodName>(method: M, params: MethodParams<M>): Promise<MethodResult<M>> {
    const reviewed = reviewOutgoing(this.powers(), method, (params ?? {}) as Record<string, unknown>, this.opts.now());
    if (!reviewed.ok) throw new Error(reviewed.message);
    if (!this.transport) throw new Error('offline');
    const id = this.nextId++;
    const text = JSON.stringify({ jsonrpc: '2.0', id, method, params: reviewed.params });
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      try { this.writePlain(text); } catch (e) { this.pending.delete(id); reject(e instanceof Error ? e : new Error(String(e))); }
    }) as Promise<MethodResult<M>>;
  }

  on<E extends EventName>(event: E, handler: (payload: EventPayload<E>) => void): () => void {
    const set = this.handlers.get(event) ?? new Set();
    this.handlers.set(event, set);
    set.add(handler as (p: unknown) => void);
    return () => { set.delete(handler as (p: unknown) => void); };
  }

  close(): void {
    this.closed = true;
    try { this.transport?.close(); } catch { /* already */ }
    this.socket?.close();
    for (const p of this.pending.values()) p.reject(new Error('closed'));
    this.pending.clear();
  }

  private waitPaired(): Promise<{ deviceId: string; relayToken: string }> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('pair timeout')), 10_000);
      this.broken = (e) => { clearTimeout(timer); reject(e); };
      this.handlers.set('__paired', new Set([(msg) => {
        clearTimeout(timer);
        const m = msg as { deviceId?: string; relayToken?: string };
        if (!m.deviceId || !m.relayToken) { reject(new Error('paired')); return; }
        resolve({ deviceId: m.deviceId, relayToken: m.relayToken });
      }]));
    });
  }

  private waitTransport(): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('handshake timeout')), 10_000);
      const prev = this.onTransportReady;
      this.onTransportReady = () => { clearTimeout(timer); prev?.(); resolve(); };
    });
  }

  private onTransportReady: (() => void) | null = null;
  private broken: ((e: Error) => void) | null = null;

  private fail(e: Error): void {
    if (this.closed) return;
    this.closed = true;
    try { this.transport?.close(); } catch { /* already */ }
    try { this.socket?.close(); } catch { /* already */ }
    this.broken?.(e);
    for (const p of this.pending.values()) p.reject(e);
    this.pending.clear();
  }

  private openSocket(url: string, token: string, connect: (url: string, token: string) => RelaySocket): Promise<void> {
    this.socket?.close();
    this.authed = false;
    this.transport = null;
    this.reader = new FrameReader();
    const sock = connect(url, token);
    this.socket = sock;
    return new Promise((resolve, reject) => {
      sock.addEventListener('open', () => undefined);
      sock.addEventListener('error', () => reject(new Error('socket')));
      sock.addEventListener('close', () => { if (!this.authed) reject(new Error('closed')); });
      sock.addEventListener('message', (ev) => {
        if (typeof ev.data !== 'string') return;
        this.enqueue(ev.data, resolve);
      });
    });
  }

  private useIdentity(id: NoiseIdentity): void {
    this.noise = id;
    this.staticDh = staticDhOf(id);
  }

  private enqueue(data: string, opened?: (v: void) => void): void {
    this.inbound = this.inbound
      .then(() => this.receive(data, opened))
      .catch((e) => { this.fail(e instanceof Error ? e : new Error(String(e))); });
  }

  /** Relay text, including a frame the peer did not encrypt. A bad frame closes the session. */
  async receive(data: string, opened?: (v: void) => void): Promise<void> {
    let msg: { type?: string; body?: string; deviceId?: string; relayToken?: string; macId?: string };
    try { msg = JSON.parse(data) as typeof msg; } catch { this.fail(new Error('json')); return; }
    if (msg.type === 'authed') { this.authed = true; this.deviceId = msg.deviceId ?? this.deviceId; opened?.(); return; }
    if (msg.type !== 'frame' || typeof msg.body !== 'string') return;
    const body = msg.body;
    const kind = body.slice(0, 2);
    let bytes: Uint8Array;
    try { bytes = b64urlAny(body.slice(2)); } catch { this.fail(new Error('frame')); return; }
    if (kind === 'h.') {
      if (!this.hs) { this.fail(new Error('handshake')); return; }
      try {
        const payload = await this.hs.readMessageAsync(bytes);
        if (payload.length !== 0) throw new Error('payload');
        this.transport = this.hs.transport;
        if (this.pairingPlain) {
          const text = this.pairingPlain;
          this.pairingPlain = null;
          this.writePlain(text);
        }
        this.onTransportReady?.();
      } catch (e) { this.fail(e instanceof Error ? e : new Error('handshake')); }
      return;
    }
    if (kind !== 't.' || !this.transport) { this.fail(new Error('frame')); return; }
    let plain: Uint8Array;
    try { plain = this.transport.decrypt(bytes); } catch { this.fail(new Error('decrypt')); return; }
    this.onPlain(new TextDecoder().decode(plain));
  }

  private onPlain(text: string): void {
    let messages: string[];
    try { messages = this.reader.read(text); } catch { this.fail(new Error('frame')); return; }
    for (const one of messages) {
      let msg: { id?: number; result?: unknown; error?: { message?: string }; method?: string; params?: unknown; type?: string; deviceId?: string; relayToken?: string };
      try { msg = JSON.parse(one) as typeof msg; } catch { this.fail(new Error('json')); return; }
      if (msg.type === 'paired') {
        const set = this.handlers.get('__paired');
        set?.forEach((h) => h(msg));
        return;
      }
      if (msg.id !== undefined && this.pending.has(msg.id)) {
        const p = this.pending.get(msg.id)!;
        this.pending.delete(msg.id);
        // Show the host's sentence. Do not replace it with a reason this client assumed.
        if (msg.error) p.reject(new Error(msg.error.message ?? 'error'));
        else p.resolve(msg.result);
        return;
      }
      if (msg.method) {
        const set = this.handlers.get(msg.method);
        set?.forEach((h) => h(msg.params));
      }
    }
  }

  /** First transport message of a pairing socket: the identity the Mac checks against the handshake. */
  sendPair(name: string, kind: LinkKind): void {
    if (!this.transport) throw new Error('offline');
    const body = JSON.stringify({ type: 'pair', name, deviceStaticPub: b64url(this.noise.publicKey), kind });
    this.writePlain(body);
  }

  private writePlain(text: string): void {
    if (!this.transport) throw new Error('offline');
    const frame = this.transport.encrypt(new TextEncoder().encode(text), this.opts.now());
    this.writeBody(`t.${b64url(frame)}`);
  }

  private writeBody(body: string): void {
    if (!body.startsWith('h.') && !body.startsWith('t.')) throw new Error('frame');
    const packet = JSON.stringify({ type: 'frame', to: 'mac', body });
    this.sent.push(packet);
    this.socket?.send(packet);
  }
}

/** Host-shaped fake: responder handshake over the same frames, no network. */
export function fakeHostSocket(opts: {
  macStatic: KeyPair;
  psk?: Uint8Array;
  pattern: 'IK' | 'IKpsk2';
  now: number;
  onPair?: (plain: string) => { deviceId: string; relayToken: string } | null;
  answer?: (method: string, params: unknown) => unknown;
}): { socket: RelaySocket; macSent: string[] } {
  let peer: RelaySocket | null = null;
  const macSent: string[] = [];
  let hs = startHandshake({
    pattern: opts.pattern,
    role: 'responder',
    staticKey: opts.macStatic,
    ...(opts.psk ? { psk: opts.psk } : {}),
    now: opts.now,
  });
  let transport: Transport | null = null;
  const socket: RelaySocket = {
    send(data: string) {
      const msg = JSON.parse(data) as { body?: string };
      const body = msg.body ?? '';
      const bytes = b64urlAny(body.slice(2));
      if (body.startsWith('h.')) {
        hs.readMessage(bytes);
        const reply = hs.writeMessage();
        transport = hs.transport;
        const packet = JSON.stringify({ type: 'frame', from: 'mac', body: `h.${b64url(reply)}` });
        macSent.push(packet);
        queueMicrotask(() => peer?.addEventListener && deliver(packet));
        return;
      }
      if (!transport) return;
      const plain = new TextDecoder().decode(transport.decrypt(bytes));
      if (plain.includes('"type":"pair"')) {
        const paired = opts.onPair?.(plain);
        if (!paired) return;
        const out = JSON.stringify({ type: 'paired', deviceId: paired.deviceId, relayToken: paired.relayToken, macId: 'x' });
        const frame = transport.encrypt(new TextEncoder().encode(out), opts.now);
        const packet = JSON.stringify({ type: 'frame', from: 'mac', body: `t.${b64url(frame)}` });
        macSent.push(packet);
        queueMicrotask(() => deliver(packet));
        return;
      }
      const req = JSON.parse(plain) as { id?: number; method?: string; params?: unknown };
      const result = opts.answer?.(req.method ?? '', req.params);
      // A thrown host refusal is the Mac's sentence. The client must show it unchanged.
      const out = result instanceof Error
        ? JSON.stringify({ jsonrpc: '2.0', id: req.id, error: { message: result.message } })
        : JSON.stringify({ jsonrpc: '2.0', id: req.id, result });
      const frame = transport.encrypt(new TextEncoder().encode(out), opts.now);
      const packet = JSON.stringify({ type: 'frame', from: 'mac', body: `t.${b64url(frame)}` });
      macSent.push(packet);
      queueMicrotask(() => deliver(packet));
    },
    close() { /* test */ },
    addEventListener(type, fn) {
      if (type === 'message') {
        listeners.push(fn);
        if (!announced) {
          announced = true;
          queueMicrotask(() => fn({ data: JSON.stringify({ type: 'authed', deviceId: 'pair-1', macId: 'm' }) }));
        }
      }
      if (type === 'open') queueMicrotask(() => fn({}));
    },
  };
  let announced = false;
  const listeners: ((ev: { data?: string }) => void)[] = [];
  function deliver(packet: string): void {
    for (const fn of listeners) fn({ data: packet });
  }
  peer = socket;
  // The session also needs the relay's `authed` before it writes. The test connect wraps this.
  return { socket, macSent };
}

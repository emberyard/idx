import { createServer, type AddressInfo } from 'node:net';
import { p256 } from '../../../../packages/link/node_modules/@noble/curves/nist.js';
import { WebSocketServer } from 'ws';
import { derivePsk, decodePairingQr, startHandshake, type KeyPair, type Transport } from '@idx/link';
import { decodeFrame, encodeResult } from '@idx/protocol/rpc';
import { b64urlDecode, b64urlEncode } from '../../src/phone/b64url.js';
import type { LinkSocket } from '../../src/phone/link.js';

/**
 * TEST-ONLY P-256 key in the format an iPhone Secure Enclave key produces: an uncompressed SEC1 public key (65 bytes)
 * and ECDSA-SHA256 signatures in ASN.1 DER, high-S left as is (the enclave does not normalise S). This is NOT a
 * Secure Enclave and proves nothing about one: real-device verification stays on the unverified list.
 */
export function testEnclaveKey(): { publicKeyB64: string; sign(message: Uint8Array): string } {
  const sk = p256.utils.randomSecretKey();
  return {
    publicKeyB64: b64urlEncode(p256.getPublicKey(sk, false)),
    sign: (message) => b64urlEncode(p256.sign(message, sk, { prehash: true, format: 'der', lowS: false })),
  };
}

/** The host's own RPC socket, faked: answers every request with `{ method, params }` and records it. */
export async function fakeUpstream(): Promise<{ url: string; calls: Array<{ method: string; params: unknown }>; close(): Promise<void> }> {
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise<void>((r) => wss.once('listening', () => r()));
  const calls: Array<{ method: string; params: unknown }> = [];
  wss.on('connection', (ws) => {
    ws.on('message', (data) => {
      const d = decodeFrame(data.toString());
      if (d?.kind !== 'request') return;
      calls.push({ method: d.frame.method, params: d.frame.params });
      // Load tests: `__burst` session events (each `__eventBytes` long) before the reply, and a reply padded to `__bytes`.
      const p = (d.frame.params ?? {}) as { __burst?: number; __eventBytes?: number; __bytes?: number };
      const pad = 'x'.repeat(Math.max(0, (p.__eventBytes ?? 0) - 80));
      for (let i = 0; i < (p.__burst ?? 0); i++) ws.send(JSON.stringify({ jsonrpc: '2.0', method: 'session.event', params: { n: i, pad } }));
      ws.send(encodeResult(d.frame.id, { method: d.frame.method, ...(p.__bytes ? { pad: 'é'.repeat(Math.floor(p.__bytes / 2)) } : {}) }));
    });
  });
  const port = (wss.address() as AddressInfo).port;
  return { url: `ws://127.0.0.1:${port}`, calls, close: () => new Promise((r) => { for (const c of wss.clients) c.terminate(); wss.close(() => r()); }) };
}

export async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = (s.address() as AddressInfo).port; s.close(() => resolve(p)); });
  });
}

export const tick = (ms = 0): Promise<void> => new Promise((r) => setTimeout(r, ms));

export async function until(cond: () => boolean, ms = 5_000, label = 'condition'): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${label}`);
    await tick(10);
  }
}

/**
 * In-process relay for unit tests. It speaks the real relay's message types (challenge, auth, authed, control → ok,
 * frame) but does not verify signatures: `services/relay` does that, and the integration test runs it for real.
 * The test plays every phone through `frame`.
 */
export class FakeRelay {
  toMac: (data: string) => void = () => {};
  readonly sent: Array<Record<string, unknown>> = [];
  readonly toPhone = new Map<string, (body: string) => void>();
  readonly devices = new Map<string, string>();
  macId = '';
  closed = 0;
  refuseControls = false;
  /** Second review: a relay that never answers control frames (withholds a revoke). */
  withholdControls = false;
  /** Second review: a relay that never sends its challenge (the Mac must give up and redial). */
  silent = false;
  dials = 0;
  /** When the Mac sent each relay message (ms), to check the Mac's own rate. */
  readonly sendTimes: number[] = [];
  private closeCb: () => void = () => {};
  readonly socket: LinkSocket;
  constructor() {
    const self = this;
    this.socket = {
      send(d) {
        const m = JSON.parse(d) as Record<string, unknown>;
        self.sent.push(m);
        self.sendTimes.push(Date.now());
        if (m.type === 'auth') self.toMac(JSON.stringify({ type: 'authed', macId: self.macId }));
        if (m.type === 'control') {
          if (self.withholdControls) return;
          if (self.refuseControls) { self.toMac(JSON.stringify({ type: 'error', status: 401, reason: 'control-signature' })); return; }
          if (m.op === 'add') self.devices.set(String(m.deviceId), String(m.tokenHash));
          if (m.op === 'remove') self.devices.delete(String(m.deviceId));
          if (m.op === 'drop') self.devices.clear();
          if (m.op === 'sweep') { for (const k of [...self.devices.keys()]) if (k.startsWith('pair-')) self.devices.delete(k); }
          self.toMac(JSON.stringify({ type: 'ok', op: m.op, deviceId: m.deviceId }));
        }
        if (m.type === 'frame') self.toPhone.get(String(m.to))?.(String(m.body));
      },
      close() { self.closed += 1; },
      onMessage(cb) { self.toMac = cb; },
      onClose(cb) { self.closeCb = cb; },
    };
  }
  dial = (url: string): LinkSocket => {
    this.macId = url.split('/').pop() ?? '';
    this.dials += 1;
    if (this.silent) return this.socket;
    queueMicrotask(() => this.toMac(JSON.stringify({ type: 'challenge', nonce: b64urlEncode(new Uint8Array(32).fill(7)), macId: this.macId })));
    return this.socket;
  };
  /** The relay socket dies (the relay restarted). */
  die(): void { this.closeCb(); }
  frame(from: string, body: string): void {
    this.toMac(JSON.stringify({ type: 'frame', to: 'mac', from, body }));
  }
  lastAdd(prefix: string): string | null {
    return [...this.devices.keys()].reverse().find((k) => k.startsWith(prefix)) ?? null;
  }
}

/** A phone on the fake relay: runs IK (paired) or IKpsk2 (pairing) as device `id`. */
export class FakePhone {
  transport: Transport | null = null;
  readonly replies: string[] = [];
  constructor(private readonly relay: FakeRelay, readonly id: string, readonly key: KeyPair) {}

  handshake(macStatic: Uint8Array, qrUrl?: string): boolean {
    const hs = startHandshake(qrUrl
      ? { pattern: 'IKpsk2', role: 'initiator', staticKey: this.key, remoteStatic: macStatic, psk: derivePsk(decodePairingQr(qrUrl).secret), now: Date.now() }
      : { pattern: 'IK', role: 'initiator', staticKey: this.key, remoteStatic: macStatic, now: Date.now() });
    let reply: string | null = null;
    this.relay.toPhone.set(this.id, (b) => { reply = b; });
    this.relay.frame(this.id, `h.${b64urlEncode(hs.writeMessage())}`);
    if (!reply || !(reply as string).startsWith('h.')) return false;
    hs.readMessage(b64urlDecode((reply as string).slice(2)));
    this.transport = hs.transport;
    this.relay.toPhone.set(this.id, (b) => {
      if (b.startsWith('t.') && this.transport) this.replies.push(new TextDecoder().decode(this.transport.decrypt(b64urlDecode(b.slice(2)))));
    });
    return true;
  }

  send(text: string): void {
    this.relay.frame(this.id, `t.${b64urlEncode(this.transport!.encrypt(new TextEncoder().encode(text), Date.now()))}`);
  }

  /** The raw transport frame, for replay and tamper tests. */
  seal(text: string): string {
    return `t.${b64urlEncode(this.transport!.encrypt(new TextEncoder().encode(text), Date.now()))}`;
  }
}

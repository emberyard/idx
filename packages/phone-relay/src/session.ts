import { chacha20poly1305 } from '@noble/ciphers/chacha.js';
import { equalBytes, randomBytes } from '@noble/ciphers/utils.js';
import { x25519 } from '@noble/curves/ed25519.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { PHONE_RELAY } from '@idx/protocol/config-phone-relay';
import { allZero, concat, utf8, wipe } from './bytes.js';

/**
 * Phone and Mac agree a session from the QR secret and a fresh X25519 pair.
 * ChaCha20-Poly1305, HKDF-SHA256 and HMAC-SHA256 are @noble. This file only wires them.
 * A wrong secret, a reused counter or a damaged frame closes the session and wipes the keys.
 */
export type RelayCryptoReason = 'malformed' | 'refused' | 'replay' | 'unknown-key';

export class RelayCryptoError extends Error {
  constructor(readonly reason: RelayCryptoReason) {
    super(reason);
    this.name = 'RelayCryptoError';
  }
}

export interface RelayReceive {
  reply: Uint8Array[];
  messages: Uint8Array[];
}

export interface RelaySession {
  readonly ready: boolean;
  /** Key id carried in the hello. The relay can see it. Null until that hello is accepted. */
  acceptedKeyId(): Uint8Array | null;
  receive(frame: Uint8Array): RelayReceive;
  send(plain: Uint8Array): Uint8Array;
  wipe(): void;
  toJSON(): string;
}

/** Return a fresh copy. The session wipes what it was given. */
export type PskLookup = (keyId: Uint8Array) => Uint8Array | null;

const MAX_NONCE = (1n << 64n) - 1n;
const T_HELLO = 1;
const T_WELCOME = 2;
const T_CONFIRM = 3;
const T_DATA = 4;

export function keyIdOf(psk: Uint8Array): Uint8Array {
  return sha256(psk).slice(0, PHONE_RELAY.keyIdBytes);
}

function nonceOf(n: bigint): Uint8Array {
  const nonce = new Uint8Array(12);
  const view = new DataView(nonce.buffer);
  view.setUint32(4, Number(n & 0xffffffffn), true);
  view.setUint32(8, Number((n >> 32n) & 0xffffffffn), true);
  return nonce;
}

function dataHeader(counter: bigint): Uint8Array {
  const out = new Uint8Array(10);
  out[0] = 1;
  out[1] = T_DATA;
  const view = new DataView(out.buffer);
  view.setUint32(2, Number((counter >> 32n) & 0xffffffffn));
  view.setUint32(6, Number(counter & 0xffffffffn));
  return out;
}

function readCounter(frame: Uint8Array): bigint {
  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  return (BigInt(view.getUint32(2)) << 32n) | BigInt(view.getUint32(6));
}

function macOf(kMac: Uint8Array, who: string, transcript: Uint8Array): Uint8Array {
  return hmac(sha256, kMac, concat([utf8(who), transcript]));
}

function macOk(kMac: Uint8Array, who: string, transcript: Uint8Array, got: Uint8Array): boolean {
  const expect = macOf(kMac, who, transcript);
  const ok = got.length === expect.length && equalBytes(got, expect);
  wipe(expect);
  return ok;
}

interface Keys {
  out: Uint8Array;
  inn: Uint8Array;
  mac: Uint8Array;
}

function derive(psk: Uint8Array, ss: Uint8Array, transcript: Uint8Array, role: 'phone' | 'host'): Keys {
  const okm = hkdf(sha256, ss, psk, transcript, 96);
  const phoneToHost = okm.slice(0, 32);
  const hostToPhone = okm.slice(32, 64);
  const mac = okm.slice(64, 96);
  wipe(okm);
  return role === 'phone'
    ? { out: phoneToHost, inn: hostToPhone, mac }
    : { out: hostToPhone, inn: phoneToHost, mac };
}

class Side implements RelaySession {
  ready = false;
  private dead = false;
  private keys: Keys | null = null;
  private sendN = 0n;
  private recvN = 0n;
  private keyId: Uint8Array | null = null;
  private expectedConfirm: Uint8Array | null = null;

  constructor(
    private readonly role: 'phone' | 'host',
    private readonly roomId: string,
    private secret: Uint8Array | null,
    private pub: Uint8Array | null,
    private readonly lookup: PskLookup | null,
    private ownPsk: Uint8Array | null,
  ) {}

  acceptedKeyId(): Uint8Array | null {
    return this.keyId ? this.keyId.slice() : null;
  }

  toJSON(): string {
    return '[redacted]';
  }

  wipe(): void {
    this.dead = true;
    this.ready = false;
    wipe(this.secret);
    wipe(this.keys?.out);
    wipe(this.keys?.inn);
    wipe(this.keys?.mac);
    wipe(this.ownPsk);
    wipe(this.expectedConfirm);
    this.secret = null;
    this.pub = null;
    this.keys = null;
    this.ownPsk = null;
    this.keyId = null;
    this.expectedConfirm = null;
  }

  private kill(reason: RelayCryptoReason): never {
    this.wipe();
    throw new RelayCryptoError(reason);
  }

  send(plain: Uint8Array): Uint8Array {
    if (this.dead || !this.ready || !this.keys) this.kill('malformed');
    if (plain.length > PHONE_RELAY.maxPlain || this.sendN >= MAX_NONCE) this.kill(plain.length > PHONE_RELAY.maxPlain ? 'malformed' : 'replay');
    const ad = dataHeader(this.sendN);
    const ct = chacha20poly1305(this.keys.out, nonceOf(this.sendN), ad).encrypt(plain);
    this.sendN += 1n;
    return concat([ad, ct]);
  }

  receive(frame: Uint8Array): RelayReceive {
    if (this.dead || frame.length < 2 || frame[0] !== 1) this.kill('malformed');
    const type = frame[1];
    if (!this.ready) {
      if (this.role === 'host' && type === T_HELLO) return this.onHello(frame);
      if (this.role === 'host' && type === T_CONFIRM) return this.onConfirm(frame);
      if (this.role === 'phone' && type === T_WELCOME) return this.onWelcome(frame);
      this.kill('malformed');
    }
    if (type !== T_DATA) this.kill('malformed');
    return { reply: [], messages: [this.openData(frame)] };
  }

  private onHello(frame: Uint8Array): RelayReceive {
    if (frame.length !== 2 + PHONE_RELAY.keyIdBytes + 32 || !this.secret || !this.pub || !this.lookup) this.kill('malformed');
    const keyId = frame.slice(2, 2 + PHONE_RELAY.keyIdBytes);
    const theirPub = frame.slice(2 + PHONE_RELAY.keyIdBytes);
    const psk = this.lookup(keyId);
    if (!psk) this.kill('unknown-key');
    const secret = this.secret;
    const welcomePub = this.pub;
    this.secret = null;
    this.pub = null;
    let ss: Uint8Array | null = null;
    try {
      ss = x25519.getSharedSecret(secret, theirPub);
      if (ss.length !== 32 || allZero(ss)) this.kill('refused');
      const transcript = concat([utf8(PHONE_RELAY.info), utf8(this.roomId), keyId, theirPub, welcomePub]);
      this.keys = derive(psk, ss, transcript, 'host');
      this.keyId = keyId;
      this.expectedConfirm = macOf(this.keys.mac, 'phone', transcript);
      const mac = macOf(this.keys.mac, 'host', transcript);
      return { reply: [concat([Uint8Array.of(1, T_WELCOME), welcomePub, mac])], messages: [] };
    } catch (e) {
      if (e instanceof RelayCryptoError) throw e;
      this.kill('refused');
    } finally {
      wipe(secret);
      wipe(psk);
      wipe(ss);
    }
  }

  private onWelcome(frame: Uint8Array): RelayReceive {
    if (frame.length !== 66 || !this.secret || !this.pub || !this.ownPsk) this.kill('malformed');
    const theirPub = frame.slice(2, 34);
    const mac = frame.slice(34);
    const secret = this.secret;
    const phonePub = this.pub;
    const psk = this.ownPsk;
    this.secret = null;
    this.pub = null;
    this.ownPsk = null;
    let ss: Uint8Array | null = null;
    try {
      ss = x25519.getSharedSecret(secret, theirPub);
      if (ss.length !== 32 || allZero(ss)) this.kill('refused');
      const keyId = keyIdOf(psk);
      const transcript = concat([utf8(PHONE_RELAY.info), utf8(this.roomId), keyId, phonePub, theirPub]);
      this.keys = derive(psk, ss, transcript, 'phone');
      if (!macOk(this.keys.mac, 'host', transcript, mac)) this.kill('refused');
      const confirm = macOf(this.keys.mac, 'phone', transcript);
      wipe(this.keys.mac);
      this.keyId = keyId;
      this.ready = true;
      return { reply: [concat([Uint8Array.of(1, T_CONFIRM), confirm])], messages: [] };
    } catch (e) {
      if (e instanceof RelayCryptoError) throw e;
      this.kill('refused');
    } finally {
      wipe(secret);
      wipe(psk);
      wipe(ss);
    }
  }

  private onConfirm(frame: Uint8Array): RelayReceive {
    if (!this.keys || !this.expectedConfirm || frame.length !== 34) this.kill('malformed');
    const got = frame.slice(2);
    const ok = equalBytes(got, this.expectedConfirm);
    wipe(this.expectedConfirm);
    this.expectedConfirm = null;
    wipe(this.keys.mac);
    if (!ok) this.kill('refused');
    this.ready = true;
    return { reply: [], messages: [] };
  }

  private openData(frame: Uint8Array): Uint8Array {
    if (!this.keys || frame.length < 26) this.kill('malformed');
    const n = readCounter(frame);
    if (n !== this.recvN) this.kill('replay');
    const ct = frame.subarray(10);
    if (ct.length > PHONE_RELAY.maxPlain + 16) this.kill('malformed');
    try {
      const plain = chacha20poly1305(this.keys.inn, nonceOf(n), frame.slice(0, 10)).decrypt(ct);
      this.recvN += 1n;
      return plain;
    } catch (e) {
      if (e instanceof RelayCryptoError) throw e;
      this.kill('refused');
    }
  }
}

function ephemeral(rng: (n: number) => Uint8Array): { secret: Uint8Array; pub: Uint8Array } {
  const secret = rng(32);
  if (secret.length !== 32) throw new RelayCryptoError('malformed');
  return { secret, pub: x25519.getPublicKey(secret) };
}

export function startPhoneSession(opts: { psk: Uint8Array; roomId: string; random?: (n: number) => Uint8Array }): { session: RelaySession; hello: Uint8Array } {
  if (opts.psk.length !== PHONE_RELAY.pskBytes || !PHONE_RELAY.roomRe.test(opts.roomId)) throw new RelayCryptoError('malformed');
  const { secret, pub } = ephemeral(opts.random ?? randomBytes);
  const psk = opts.psk.slice();
  const hello = concat([Uint8Array.of(1, T_HELLO), keyIdOf(psk), pub]);
  return { session: new Side('phone', opts.roomId, secret, pub.slice(), null, psk), hello };
}

export function startHostSession(opts: { roomId: string; lookup: PskLookup; random?: (n: number) => Uint8Array }): RelaySession {
  if (!PHONE_RELAY.roomRe.test(opts.roomId)) throw new RelayCryptoError('malformed');
  const { secret, pub } = ephemeral(opts.random ?? randomBytes);
  return new Side('host', opts.roomId, secret, pub, opts.lookup, null);
}

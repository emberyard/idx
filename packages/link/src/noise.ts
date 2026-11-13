import { sha256 } from '@noble/hashes/sha2.js';
import { hmac } from '@noble/hashes/hmac.js';
import { concat, copyBytes, utf8, wipe } from './bytes.ts';
import { CipherState } from './cipher.ts';
import { fail } from './errors.ts';
import { dh, generateX25519, type KeyPair, type RandomBytes, randomBytes } from './keys.ts';
import { Transport } from './transport.ts';

const HASHLEN = 32;
const DHLEN = 32;
const PSKLEN = 32;
const MAX_HANDSHAKE_MESSAGE = 65535;

/**
 * Fixed prologue (review decision D3). Every IDX handshake mixes this label, so a transcript
 * from any other Noise protocol or a later IDX version cannot be confused with this one.
 */
export const LINK_PROLOGUE = 'idx.link.v1';

export type PatternName = 'IK' | 'IKpsk2';

const PATTERNS: Record<PatternName, readonly (readonly string[])[]> = {
  IK: [['e', 'es', 's', 'ss'], ['e', 'ee', 'se']],
  IKpsk2: [['e', 'es', 's', 'ss'], ['e', 'ee', 'se', 'psk']],
};

function protocolName(pattern: PatternName): string {
  return `Noise_${pattern}_25519_ChaChaPoly_SHA256`;
}

function hash(data: Uint8Array): Uint8Array {
  return sha256(data);
}

function hmacHash(key: Uint8Array, data: Uint8Array): Uint8Array {
  return hmac(sha256, key, data);
}

/** Noise HKDF (spec §4.3), not RFC 5869. */
function noiseHkdfFixed(ck: Uint8Array, ikm: Uint8Array, outputs: 2 | 3): Uint8Array[] {
  const temp = hmacHash(ck, ikm);
  const out1 = hmacHash(temp, Uint8Array.of(0x01));
  const out2 = hmacHash(temp, concat([out1, Uint8Array.of(0x02)]));
  if (outputs === 2) {
    wipe(temp);
    return [out1, out2];
  }
  const out3 = hmacHash(temp, concat([out2, Uint8Array.of(0x03)]));
  wipe(temp);
  return [out1, out2, out3];
}

class SymmetricState {
  ck: Uint8Array = new Uint8Array(HASHLEN);
  h: Uint8Array = new Uint8Array(HASHLEN);
  cipher = new CipherState();

  initializeSymmetric(name: string): void {
    const bytes = utf8(name);
    this.h = bytes.length <= HASHLEN ? concat([bytes, new Uint8Array(HASHLEN - bytes.length)]) : hash(bytes);
    this.ck = copyBytes(this.h);
    this.cipher.initializeKey(null);
  }

  mixKey(ikm: Uint8Array): void {
    const [ck, temp] = noiseHkdfFixed(this.ck, ikm, 2);
    wipe(this.ck);
    this.ck = ck!;
    this.cipher.initializeKey(temp!);
    wipe(temp);
  }

  mixHash(data: Uint8Array): void {
    const next = hash(concat([this.h, data]));
    wipe(this.h);
    this.h = next;
  }

  mixKeyAndHash(ikm: Uint8Array): void {
    const [ck, tempH, tempK] = noiseHkdfFixed(this.ck, ikm, 3);
    wipe(this.ck);
    this.ck = ck!;
    this.mixHash(tempH!);
    this.cipher.initializeKey(tempK!);
    wipe(tempH);
    wipe(tempK);
  }

  encryptAndHash(plaintext: Uint8Array): Uint8Array {
    const ad = copyBytes(this.h);
    const ct = this.cipher.encryptWithAd(ad, plaintext);
    this.mixHash(ct);
    wipe(ad);
    return ct;
  }

  decryptAndHash(ciphertext: Uint8Array): Uint8Array {
    const ad = copyBytes(this.h);
    let pt: Uint8Array;
    try {
      pt = this.cipher.decryptWithAd(ad, ciphertext);
    } catch (e) {
      wipe(ad);
      throw e;
    }
    this.mixHash(ciphertext);
    wipe(ad);
    return pt;
  }

  split(): [CipherState, CipherState] {
    const [k1, k2] = noiseHkdfFixed(this.ck, new Uint8Array(0), 2);
    const c1 = new CipherState();
    const c2 = new CipherState();
    c1.initializeKey(k1!);
    c2.initializeKey(k2!);
    wipe(k1);
    wipe(k2);
    return [c1, c2];
  }

  wipe(): void {
    wipe(this.ck);
    wipe(this.h);
    this.cipher.wipe();
  }
}

/**
 * Diffie-Hellman for the local static key.
 * A byte key uses noble. A WebCrypto key calls `deriveBits` and never exposes the scalar.
 * Both must return the same 32 bytes.
 */
export interface StaticDh {
  sharedSecret(remotePublic: Uint8Array): Promise<Uint8Array>;
}

/** Public options. Ephemeral keys, randomness and the prologue are not caller-controlled. */
export interface HandshakeOptions {
  pattern: PatternName;
  role: 'initiator' | 'responder';
  staticKey: KeyPair;
  /**
   * When set, DH tokens that use the local static secret call this instead of `staticKey.secretKey`.
   * The byte secret is not retained. Sync `writeMessage` / `readMessage` fail with `async_dh`;
   * use `writeMessageAsync` / `readMessageAsync`. Ephemeral DH stays on bytes.
   */
  staticDh?: StaticDh;
  /** Initiator only: the responder (Mac) static public key, pinned from the QR. */
  remoteStatic?: Uint8Array;
  /** IKpsk2 only: exactly 32 bytes (Noise §9). */
  psk?: Uint8Array;
  /** Unix milliseconds. Injected so the package does not read the clock. */
  now: number;
}

/** Test-only options (published vectors). Not reachable from the package entry. */
export interface InternalHandshakeOptions extends HandshakeOptions {
  prologue?: Uint8Array;
  ephemeralKey?: KeyPair;
  randomBytes?: RandomBytes;
  /** Vectors carry a payload in message 1. Production forbids it (0-RTT replay, review F5). */
  allowFirstMessagePayload?: boolean;
}

const REDACTED = '[redacted @idx/link secret state]';

export class Handshake {
  private readonly sym = new SymmetricState();
  private readonly initiator: boolean;
  private readonly pattern: PatternName;
  private s: KeyPair;
  private e: KeyPair | null = null;
  private rs: Uint8Array | null = null;
  private re: Uint8Array | null = null;
  private patterns: string[][];
  private psks: Uint8Array[];
  private readonly rng: RandomBytes;
  private readonly openedAt: number;
  private readonly allowFirstPayload: boolean;
  private readonly staticDh: StaticDh | null;
  private done = false;
  transport: Transport | null = null;

  constructor(opts: InternalHandshakeOptions) {
    if (!Number.isFinite(opts.now)) fail('malformed');
    this.initiator = opts.role === 'initiator';
    this.pattern = opts.pattern;
    this.rng = opts.randomBytes ?? randomBytes;
    this.openedAt = opts.now;
    this.allowFirstPayload = opts.allowFirstMessagePayload === true;
    this.staticDh = opts.staticDh ?? null;
    if (opts.staticKey.publicKey.length !== DHLEN) fail('malformed');
    // A WebCrypto static key has no scalar in JS. Do not copy one in, even if the caller passed bytes.
    const secretKey = this.staticDh ? new Uint8Array(DHLEN) : copyBytes(opts.staticKey.secretKey);
    this.s = { publicKey: copyBytes(opts.staticKey.publicKey), secretKey };
    if (this.s.secretKey.length !== DHLEN) fail('malformed');
    if (opts.ephemeralKey) {
      this.e = { publicKey: copyBytes(opts.ephemeralKey.publicKey), secretKey: copyBytes(opts.ephemeralKey.secretKey) };
      if (this.e.publicKey.length !== DHLEN || this.e.secretKey.length !== DHLEN) fail('malformed');
    }
    const expectsPsk = opts.pattern === 'IKpsk2';
    if (expectsPsk && !opts.psk) fail('psk_required');
    if (!expectsPsk && opts.psk) fail('malformed');
    if (opts.psk && opts.psk.length !== PSKLEN) fail('malformed');
    this.psks = opts.psk ? [copyBytes(opts.psk)] : [];
    if (this.initiator) {
      if (!opts.remoteStatic || opts.remoteStatic.length !== DHLEN) fail('malformed');
      this.rs = copyBytes(opts.remoteStatic);
    } else if (opts.remoteStatic) {
      // The responder learns the initiator static from message 1; a preset value would be ignored.
      fail('malformed');
    }
    this.sym.initializeSymmetric(protocolName(opts.pattern));
    this.sym.mixHash(opts.prologue ?? utf8(LINK_PROLOGUE));
    // IK pre-message is the responder static public key.
    const pre = this.initiator ? this.rs : this.s.publicKey;
    if (!pre) fail('malformed');
    this.sym.mixHash(pre);
    this.patterns = PATTERNS[opts.pattern].map((row) => [...row]);
  }

  get handshakeHash(): Uint8Array | null {
    return this.transport ? copyBytes(this.transport.handshakeHash) : null;
  }

  /**
   * The peer's static public key. For the responder (Mac) it is known after reading message 1:
   * the caller MUST check it against the paired-device list (IK) before writing message 2, and
   * MUST NOT count a session as a fresh login until the first transport frame from the initiator
   * decrypts, because message 1 alone can be a replay (Noise §7.7, destination property 2).
   */
  get remoteStatic(): Uint8Array | null {
    return this.rs ? copyBytes(this.rs) : null;
  }

  toJSON(): string {
    return REDACTED;
  }

  toString(): string {
    return REDACTED;
  }

  [Symbol.for('nodejs.util.inspect.custom')](): string {
    return REDACTED;
  }

  writeMessage(payload: Uint8Array = new Uint8Array(0)): Uint8Array {
    if (this.staticDh) fail('async_dh');
    if (this.done) fail('closed');
    const parts: Uint8Array[] = [];
    try {
      const pattern = this.patterns.shift();
      if (!pattern) fail('closed');
      const messageIndex = PATTERNS[this.pattern].length - this.patterns.length - 1;
      if ((messageIndex % 2 === 0) !== this.initiator) fail('role');
      if (messageIndex === 0 && payload.length > 0 && !this.allowFirstPayload) fail('payload_not_allowed');
      for (const token of pattern) parts.push(this.writeToken(token));
      parts.push(this.sym.encryptAndHash(payload));
      const message = concat(parts);
      if (message.length > MAX_HANDSHAKE_MESSAGE) fail('oversized');
      this.finishIfDone();
      return message;
    } catch (e) {
      this.destroy();
      throw e;
    }
  }

  readMessage(message: Uint8Array): Uint8Array {
    if (this.staticDh) fail('async_dh');
    if (this.done) fail('closed');
    let offset = 0;
    const take = (n: number): Uint8Array => {
      if (offset + n > message.length) fail('decrypt_failed');
      const slice = message.slice(offset, offset + n);
      offset += n;
      return slice;
    };
    try {
      if (message.length > MAX_HANDSHAKE_MESSAGE) fail('oversized');
      const pattern = this.patterns.shift();
      if (!pattern) fail('closed');
      const messageIndex = PATTERNS[this.pattern].length - this.patterns.length - 1;
      if ((messageIndex % 2 === 0) !== !this.initiator) fail('role');
      for (const token of pattern) this.readToken(token, take);
      const payload = this.sym.decryptAndHash(message.slice(offset));
      if (messageIndex === 0 && payload.length > 0 && !this.allowFirstPayload) fail('payload_not_allowed');
      this.finishIfDone();
      return payload;
    } catch (e) {
      this.destroy();
      throw e;
    }
  }

  /** Same as `writeMessage`. Required when `staticDh` is set, because that DH is async. */
  async writeMessageAsync(payload: Uint8Array = new Uint8Array(0)): Promise<Uint8Array> {
    if (!this.staticDh) return this.writeMessage(payload);
    if (this.done) fail('closed');
    const parts: Uint8Array[] = [];
    try {
      const pattern = this.patterns.shift();
      if (!pattern) fail('closed');
      const messageIndex = PATTERNS[this.pattern].length - this.patterns.length - 1;
      if ((messageIndex % 2 === 0) !== this.initiator) fail('role');
      if (messageIndex === 0 && payload.length > 0 && !this.allowFirstPayload) fail('payload_not_allowed');
      for (const token of pattern) parts.push(await this.writeTokenAsync(token));
      parts.push(this.sym.encryptAndHash(payload));
      const message = concat(parts);
      if (message.length > MAX_HANDSHAKE_MESSAGE) fail('oversized');
      this.finishIfDone();
      return message;
    } catch (e) {
      this.destroy();
      throw e;
    }
  }

  /** Same as `readMessage`. Required when `staticDh` is set. */
  async readMessageAsync(message: Uint8Array): Promise<Uint8Array> {
    if (!this.staticDh) return this.readMessage(message);
    if (this.done) fail('closed');
    let offset = 0;
    const take = (n: number): Uint8Array => {
      if (offset + n > message.length) fail('decrypt_failed');
      const slice = message.slice(offset, offset + n);
      offset += n;
      return slice;
    };
    try {
      if (message.length > MAX_HANDSHAKE_MESSAGE) fail('oversized');
      const pattern = this.patterns.shift();
      if (!pattern) fail('closed');
      const messageIndex = PATTERNS[this.pattern].length - this.patterns.length - 1;
      if ((messageIndex % 2 === 0) !== !this.initiator) fail('role');
      for (const token of pattern) await this.readTokenAsync(token, take);
      const payload = this.sym.decryptAndHash(message.slice(offset));
      if (messageIndex === 0 && payload.length > 0 && !this.allowFirstPayload) fail('payload_not_allowed');
      this.finishIfDone();
      return payload;
    } catch (e) {
      this.destroy();
      throw e;
    }
  }

  private async writeTokenAsync(token: string): Promise<Uint8Array> {
    if (token === 'e' || token === 's' || token === 'psk') return this.writeToken(token);
    this.sym.mixKey(await this.dhShared(token));
    return new Uint8Array(0);
  }

  private async readTokenAsync(token: string, take: (n: number) => Uint8Array): Promise<void> {
    if (token === 'e' || token === 's' || token === 'psk') {
      this.readToken(token, take);
      return;
    }
    this.sym.mixKey(await this.dhShared(token));
  }

  private writeToken(token: string): Uint8Array {
    if (token === 'e') {
      if (this.e === null) this.e = generateX25519(this.rng);
      const pub = this.e.publicKey;
      this.sym.mixHash(pub);
      // Noise §9: in a PSK handshake, MixHash(e.public_key) is followed by MixKey(e.public_key).
      if (this.pattern === 'IKpsk2') this.sym.mixKey(pub);
      return pub;
    }
    if (token === 's') return this.sym.encryptAndHash(this.s.publicKey);
    if (token === 'psk') {
      const psk = this.psks.shift();
      if (!psk) fail('psk_required');
      this.sym.mixKeyAndHash(psk);
      wipe(psk);
      return new Uint8Array(0);
    }
    this.sym.mixKey(this.dhToken(token));
    return new Uint8Array(0);
  }

  private readToken(token: string, take: (n: number) => Uint8Array): void {
    if (token === 'e') {
      if (this.re !== null) fail('malformed');
      this.re = take(DHLEN);
      this.sym.mixHash(this.re);
      if (this.pattern === 'IKpsk2') this.sym.mixKey(this.re);
      return;
    }
    if (token === 's') {
      const n = this.sym.cipher.hasKey() ? DHLEN + 16 : DHLEN;
      this.rs = this.sym.decryptAndHash(take(n));
      if (this.rs.length !== DHLEN) fail('decrypt_failed');
      return;
    }
    if (token === 'psk') {
      const psk = this.psks.shift();
      if (!psk) fail('psk_required');
      this.sym.mixKeyAndHash(psk);
      wipe(psk);
      return;
    }
    this.sym.mixKey(this.dhToken(token));
  }

  private dhToken(token: string): Uint8Array {
    const local = (which: 'e' | 's'): KeyPair => {
      const k = which === 'e' ? this.e : this.s;
      if (!k) fail('handshake_failed');
      return k;
    };
    const remote = (which: 'e' | 's'): Uint8Array => {
      const k = which === 'e' ? this.re : this.rs;
      if (!k) fail('handshake_failed');
      return k;
    };
    // Tokens name the initiator key first and the responder key second (Noise spec §5.3).
    if (token === 'ee') return dh(local('e').secretKey, remote('e'));
    if (token === 'ss') return dh(local('s').secretKey, remote('s'));
    if (token === 'es') {
      return this.initiator ? dh(local('e').secretKey, remote('s')) : dh(local('s').secretKey, remote('e'));
    }
    if (token === 'se') {
      return this.initiator ? dh(local('s').secretKey, remote('e')) : dh(local('e').secretKey, remote('s'));
    }
    fail('malformed');
  }

  /** Local-static DH goes through `staticDh` when set. Ephemeral DH stays on bytes. */
  private async dhShared(token: string): Promise<Uint8Array> {
    const localSecret = (which: 'e' | 's'): Uint8Array => {
      const k = which === 'e' ? this.e : this.s;
      if (!k) fail('handshake_failed');
      return k.secretKey;
    };
    const remote = (which: 'e' | 's'): Uint8Array => {
      const k = which === 'e' ? this.re : this.rs;
      if (!k) fail('handshake_failed');
      return k;
    };
    const mix = (which: 'e' | 's', remotePub: Uint8Array): Uint8Array | Promise<Uint8Array> => {
      if (which === 's' && this.staticDh) return this.staticDh.sharedSecret(remotePub);
      return dh(localSecret(which), remotePub);
    };
    let shared: Uint8Array | Promise<Uint8Array>;
    if (token === 'ee') shared = mix('e', remote('e'));
    else if (token === 'ss') shared = mix('s', remote('s'));
    else if (token === 'es') shared = this.initiator ? mix('e', remote('s')) : mix('s', remote('e'));
    else if (token === 'se') shared = this.initiator ? mix('s', remote('e')) : mix('e', remote('s'));
    else fail('malformed');
    const out = await shared;
    if (out.length !== DHLEN) fail('dh_failed');
    return out;
  }

  private finishIfDone(): void {
    if (this.patterns.length > 0) return;
    const [c1, c2] = this.sym.split();
    const hashBytes = copyBytes(this.sym.h);
    const send = this.initiator ? c1 : c2;
    const recv = this.initiator ? c2 : c1;
    this.transport = new Transport(send, recv, hashBytes, this.openedAt);
    this.done = true;
    this.sym.wipe();
    wipe(this.s.secretKey);
    if (this.e) wipe(this.e.secretKey);
    for (const p of this.psks) wipe(p);
    this.psks = [];
  }

  private destroy(): void {
    this.done = true;
    this.sym.wipe();
    wipe(this.s.secretKey);
    if (this.e) wipe(this.e.secretKey);
    for (const p of this.psks) wipe(p);
    this.transport?.close();
    this.transport = null;
  }
}

const PUBLIC_KEYS = new Set(['pattern', 'role', 'staticKey', 'remoteStatic', 'psk', 'now', 'staticDh']);

/** Production entry. Rejects test-only options so an ephemeral key or RNG cannot be injected. */
export function startHandshake(opts: HandshakeOptions): Handshake {
  for (const key of Object.keys(opts)) if (!PUBLIC_KEYS.has(key)) fail('malformed');
  if (opts.pattern !== 'IK' && opts.pattern !== 'IKpsk2') fail('malformed');
  if (opts.role !== 'initiator' && opts.role !== 'responder') fail('malformed');
  return new Handshake(opts);
}

/** Vectors and tests only. Not exported from the package entry. */
export function startHandshakeForTests(opts: InternalHandshakeOptions): Handshake {
  return new Handshake(opts);
}


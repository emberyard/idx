import { chacha20poly1305 } from '@noble/ciphers/chacha.js';
import { equalBytes, randomBytes } from '@noble/ciphers/utils.js';
import { x25519 } from '@noble/curves/ed25519.js';
import { p256 } from '@noble/curves/nist.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { PHONE_RELAY } from '@idx/protocol/config-phone-relay';
import { allZero, concat, utf8, wipe } from './bytes.js';
import { RelayCryptoError } from './session.js';

/**
 * IDX-1356: the find pairing's key exchange (phone and Mac have no shared secret yet). An ephemeral X25519 exchange with a
 * commitment, then a 6-digit code from the whole exchange that the person compares on both screens:
 *
 *   phone -> Mac   COMMIT  A, C = SHA-256("idx-find-commit" | A | Np), I    (the phone is bound to its nonce Np before it sees the Mac's;
 *                                                                           I = SHA-256("idx-find-ident" | device key | name): who asks)
 *   Mac   -> phone KEYS    B, Nm                                             (the Mac is bound to Nm before it sees Np)
 *   phone -> Mac   REVEAL  Np                                                (the Mac checks C)
 *   both: T = "idx-find-v2" | scope | A | B | C | I | Nm | Np; code = SHA-256("idx-find-code" | T) as 6 digits;
 *         keys = HKDF-SHA256(X25519(a, B), salt SHA-256(T), "idx-find-keys"); then ChaCha20-Poly1305 frames with counters.
 *
 * A man in the middle runs one exchange with each side. Whichever side he finishes first, the other side's code then depends on a
 * fresh random nonce he cannot pick (the commitment fixes the phone's; the Mac's is sent before the phone's is revealed), so the two
 * codes match by chance only (one in a million per exchange). The Mac charges its find budget when it sends KEYS (the moment its
 * number exists), so a dropped exchange costs the attacker a try (IDX-1356 R4-1). The keys are unauthenticated until the owner picks the
 * phone's number on the Mac: nothing secret is sent before that, and `transcriptHash()` lets each side sign or prove things bound to
 * this one exchange (a relaying man in the middle has two different transcripts). Same primitives as `session.ts` (@noble).
 */
const T_COMMIT = 1;
const T_KEYS = 2;
const T_REVEAL = 3;
const T_DATA = 4;
/** Before KEYS, the Mac can only say no: [1, 5, reason]. Unauthenticated, so it is only ever a reason to stop (never to trust). */
const T_REFUSE = 5;
// R5-10: 'macClosed' is new at the end (an older phone reads an unknown reason as 'failed').
// 'qr': this Mac pairs new phones by QR only (Settings ▸ Phone ▸ Advanced).
const REFUSALS = ['limited', 'busy', 'failed', 'macClosed', 'qr'] as const;
export type FindEarlyRefusal = (typeof REFUSALS)[number];

/** The Mac's refusal before any key exists (the budget is spent, or another exchange is in flight). */
export function findRefusalFrame(reason: FindEarlyRefusal): Uint8Array {
  return Uint8Array.of(1, T_REFUSE, REFUSALS.indexOf(reason));
}

/** The reason in a refusal frame, or null when the frame is not one. */
export function readFindRefusal(frame: Uint8Array): FindEarlyRefusal | null {
  if (frame.length !== 3 || frame[0] !== 1 || frame[1] !== T_REFUSE) return null;
  return REFUSALS[frame[2]!] ?? 'failed';
}

/** What the phone's device key signs in its hello: this one exchange (R4-3). A signature for one transcript is useless in another. */
export function findHelloMessage(transcriptHash: Uint8Array): Uint8Array {
  return concat([utf8('idx-find-hello-v2'), transcriptHash]);
}

/** True when `signature` (DER or 64-byte compact, ECDSA P-256 over SHA-256) is by `publicKey` over this exchange's hello message. */
export function verifyFindHello(publicKey: Uint8Array, signature: Uint8Array, transcriptHash: Uint8Array): boolean {
  try {
    const format = signature.length === 64 ? 'compact' : 'der';
    return p256.verify(signature, findHelloMessage(transcriptHash), publicKey, { prehash: true, lowS: false, format });
  } catch {
    return false;
  }
}

/**
 * R4-2: proofs with an earlier pairing's sealed secret, bound to this one exchange. The phone proves it held the old pairing
 * (`replace`) without sending its token; the Mac proves it is the Mac that pairing was with (`replaced`). Neither works in another
 * exchange, so a fake Mac (or a man in the middle, who has two transcripts) learns nothing it can use on the real Mac.
 */
export function findProof(psk: Uint8Array, label: 'replace' | 'replaced', transcriptHash: Uint8Array): Uint8Array {
  return hmac(sha256, psk, concat([utf8(`idx-find-${label}`), transcriptHash]));
}
const MAX_NONCE = (1n << 64n) - 1n;

export interface FindSession {
  /** SHA-256 of the transcript (null until ready): what the phone's device key signs and what replace proofs are bound to. */
  transcriptHash(): Uint8Array | null;
  /** The phone's identity hash I from COMMIT (host side; null until COMMIT). */
  ident(): Uint8Array | null;
  /** True once both halves are in: the code is known and frames can be sealed. */
  readonly ready: boolean;
  /** The 6-digit code from this exchange (null until ready). */
  code(): string | null;
  receive(frame: Uint8Array): { reply: Uint8Array[]; messages: Uint8Array[] };
  send(plain: Uint8Array): Uint8Array;
  wipe(): void;
  toJSON(): string;
}

function nonceOf(n: bigint): Uint8Array {
  const nonce = new Uint8Array(12);
  const view = new DataView(nonce.buffer);
  view.setUint32(4, Number(n & 0xffffffffn), true);
  view.setUint32(8, Number((n >> 32n) & 0xffffffffn), true);
  return nonce;
}

function header(counter: bigint): Uint8Array {
  const out = new Uint8Array(10);
  out[0] = 1;
  out[1] = T_DATA;
  const view = new DataView(out.buffer);
  view.setUint32(2, Number((counter >> 32n) & 0xffffffffn));
  view.setUint32(6, Number(counter & 0xffffffffn));
  return out;
}

export function findCommit(pub: Uint8Array, nonce: Uint8Array): Uint8Array {
  return sha256(concat([utf8('idx-find-commit'), pub, nonce]));
}

/** I: binds the asking phone's device key and name into the exchange (so a hello cannot name someone else's key). */
export function findIdent(deviceKey: string, name: string): Uint8Array {
  return sha256(concat([utf8('idx-find-ident'), utf8(deviceKey), Uint8Array.of(0), utf8(name)]));
}

/** The code from a transcript: the first 4 bytes of a hash, as a number below a million, zero padded. */
export function findCodeOf(transcript: Uint8Array): string {
  const h = sha256(concat([utf8('idx-find-code'), transcript]));
  const n = new DataView(h.buffer, h.byteOffset, 4).getUint32(0) % 1_000_000;
  wipe(h);
  return String(n).padStart(6, '0');
}

class Side implements FindSession {
  ready = false;
  private dead = false;
  private out: Uint8Array | null = null;
  private inn: Uint8Array | null = null;
  private sendN = 0n;
  private recvN = 0n;
  private theCode: string | null = null;
  private theirPub: Uint8Array | null = null;
  private theirCommit: Uint8Array | null = null;
  private theIdent: Uint8Array | null = null;
  private th: Uint8Array | null = null;

  constructor(
    private readonly role: 'phone' | 'host',
    private readonly scope: string,
    private secret: Uint8Array | null,
    private readonly pub: Uint8Array,
    private nonce: Uint8Array | null,
    private readonly commit: Uint8Array | null,
    ident: Uint8Array | null,
  ) { this.theIdent = ident; }

  code(): string | null { return this.theCode; }
  transcriptHash(): Uint8Array | null { return this.th ? this.th.slice() : null; }
  ident(): Uint8Array | null { return this.theIdent ? this.theIdent.slice() : null; }
  toJSON(): string { return '[redacted]'; }

  wipe(): void {
    this.dead = true;
    this.ready = false;
    wipe(this.secret);
    wipe(this.nonce);
    wipe(this.out);
    wipe(this.inn);
    wipe(this.th);
    this.th = null;
    this.secret = null;
    this.nonce = null;
    this.out = null;
    this.inn = null;
  }

  private kill(reason: 'malformed' | 'refused' | 'replay'): never {
    this.wipe();
    throw new RelayCryptoError(reason);
  }

  /** Both sides end here with the same transcript (or the exchange is refused). */
  private finish(phonePub: Uint8Array, hostPub: Uint8Array, commit: Uint8Array, ident: Uint8Array, hostNonce: Uint8Array, phoneNonce: Uint8Array, otherPub: Uint8Array): void {
    const secret = this.secret;
    this.secret = null;
    if (!secret) this.kill('malformed');
    let ss: Uint8Array | null = null;
    try {
      ss = x25519.getSharedSecret(secret, otherPub);
      if (ss.length !== 32 || allZero(ss)) this.kill('refused');
      const transcript = concat([utf8('idx-find-v2'), utf8(this.scope), phonePub, hostPub, commit, ident, hostNonce, phoneNonce]);
      const salt = sha256(transcript);
      this.th = salt.slice();
      const okm = hkdf(sha256, ss, salt, utf8('idx-find-keys'), 64);
      const phoneToHost = okm.slice(0, 32);
      const hostToPhone = okm.slice(32, 64);
      wipe(okm);
      wipe(salt);
      this.out = this.role === 'phone' ? phoneToHost : hostToPhone;
      this.inn = this.role === 'phone' ? hostToPhone : phoneToHost;
      this.theCode = findCodeOf(transcript);
      this.ready = true;
    } catch (e) {
      if (e instanceof RelayCryptoError) throw e;
      this.kill('refused');
    } finally {
      wipe(secret);
      wipe(ss);
    }
  }

  receive(frame: Uint8Array): { reply: Uint8Array[]; messages: Uint8Array[] } {
    if (this.dead || frame.length < 2 || frame[0] !== 1) this.kill('malformed');
    const type = frame[1];
    if (!this.ready) {
      if (this.role === 'host' && type === T_COMMIT && !this.theirPub) {
        if (frame.length !== 98) this.kill('malformed');
        this.theirPub = frame.slice(2, 34);
        this.theirCommit = frame.slice(34, 66);
        this.theIdent = frame.slice(66, 98);
        return { reply: [concat([Uint8Array.of(1, T_KEYS), this.pub, this.nonce!])], messages: [] };
      }
      if (this.role === 'host' && type === T_REVEAL && this.theirPub && this.theirCommit) {
        if (frame.length !== 34) this.kill('malformed');
        const phoneNonce = frame.slice(2);
        const expect = findCommit(this.theirPub, phoneNonce);
        if (!equalBytes(expect, this.theirCommit)) this.kill('refused');
        const hostNonce = this.nonce!.slice();
        this.finish(this.theirPub, this.pub, this.theirCommit, this.theIdent!, hostNonce, phoneNonce, this.theirPub);
        wipe(hostNonce);
        return { reply: [], messages: [] };
      }
      if (this.role === 'phone' && type === T_KEYS && this.commit) {
        if (frame.length !== 66) this.kill('malformed');
        const hostPub = frame.slice(2, 34);
        const hostNonce = frame.slice(34, 66);
        const phoneNonce = this.nonce!.slice();
        this.finish(this.pub, hostPub, this.commit, this.theIdent!, hostNonce, phoneNonce, hostPub);
        const reveal = concat([Uint8Array.of(1, T_REVEAL), phoneNonce]);
        wipe(phoneNonce);
        return { reply: [reveal], messages: [] };
      }
      this.kill('malformed');
    }
    if (type !== T_DATA || !this.inn || frame.length < 26) this.kill('malformed');
    const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
    const n = (BigInt(view.getUint32(2)) << 32n) | BigInt(view.getUint32(6));
    if (n !== this.recvN) this.kill('replay');
    const ct = frame.subarray(10);
    if (ct.length > PHONE_RELAY.maxPlain + 16) this.kill('malformed');
    try {
      const plain = chacha20poly1305(this.inn, nonceOf(n), frame.slice(0, 10)).decrypt(ct);
      this.recvN += 1n;
      return { reply: [], messages: [plain] };
    } catch {
      this.kill('refused');
    }
  }

  send(plain: Uint8Array): Uint8Array {
    if (this.dead || !this.ready || !this.out) this.kill('malformed');
    if (plain.length > PHONE_RELAY.maxPlain || this.sendN >= MAX_NONCE) this.kill('malformed');
    const ad = header(this.sendN);
    const ct = chacha20poly1305(this.out, nonceOf(this.sendN), ad).encrypt(plain);
    this.sendN += 1n;
    return concat([ad, ct]);
  }
}

type Rng = (n: number) => Uint8Array;

function fresh(rng: Rng): { secret: Uint8Array; pub: Uint8Array; nonce: Uint8Array } {
  const secret = rng(32);
  const nonce = rng(32);
  if (secret.length !== 32 || nonce.length !== 32 || allZero(secret) || allZero(nonce)) throw new RelayCryptoError('malformed');
  return { secret, pub: x25519.getPublicKey(secret), nonce };
}

/** The phone's side: the first message (COMMIT) to send, and the session that takes the Mac's KEYS. */
export function startFindPhone(opts: { scope: string; ident: Uint8Array; random?: Rng }): { session: FindSession; commit: Uint8Array } {
  if (opts.ident.length !== 32) throw new RelayCryptoError('malformed');
  const { secret, pub, nonce } = fresh(opts.random ?? randomBytes);
  const c = findCommit(pub, nonce);
  return { session: new Side('phone', opts.scope, secret, pub, nonce, c, opts.ident.slice()), commit: concat([Uint8Array.of(1, T_COMMIT), pub, c, opts.ident]) };
}

/** The Mac's side: answers COMMIT with KEYS, then checks REVEAL. */
export function startFindHost(opts: { scope: string; random?: Rng }): FindSession {
  const { secret, pub, nonce } = fresh(opts.random ?? randomBytes);
  return new Side('host', opts.scope, secret, pub, nonce, null, null);
}

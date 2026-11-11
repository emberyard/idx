import { concat, copyBytes, wipe } from './bytes.ts';
import { CipherState } from './cipher.ts';
import { fail } from './errors.ts';
import { fingerprintWords } from './words.ts';

/**
 * Transport frame. The spec requires a frame codec, counters and rekey, and does not give bytes.
 * Layout, one direction:
 *   flags: 1 byte, 0 or 1. Bit 0 means the sender called Noise REKEY on this cipher before encrypting.
 *   body: a Noise transport ciphertext (empty associated data), at most 65535 bytes.
 * The counter is the Noise nonce. It is not written out. Replay and reorder fail because the
 * receiver only accepts the next nonce, then closes.
 * The flag byte is not authenticated. Flipping it makes the receiver use the wrong key, so the
 * frame fails and the session closes: the relay gains nothing it could not get by dropping
 * frames (review decision D1).
 * Message 1 of IK carries no payload (review F5), so nothing replayable rides the handshake.
 * Rekey happens before the send that would make the nonce a positive multiple of 2^20,
 * or when the injected clock is at least one hour past the last rekey.
 */
export const REKEY_EVERY_MESSAGES = 2 ** 20;
export const REKEY_EVERY_MS = 60 * 60 * 1000;
/** Noise §3: a transport message is at most 65535 bytes, including the 16-byte tag. */
export const MAX_TRANSPORT_CIPHERTEXT = 65535;
export const MAX_TRANSPORT_PLAINTEXT = MAX_TRANSPORT_CIPHERTEXT - 16;

const EMPTY = new Uint8Array(0);

/** Not part of the public entry. Tests use it to force a nonce. */
export const transportTestHooks = new WeakMap<Transport, {
  setNonces(send: bigint, recv: bigint): void;
  sendKey(): Uint8Array;
}>();

export class Transport {
  private closed = false;
  private lastRekeyAt: number;

  constructor(
    private readonly send: CipherState,
    private readonly recv: CipherState,
    readonly handshakeHash: Uint8Array,
    openedAt: number,
  ) {
    this.lastRekeyAt = openedAt;
    transportTestHooks.set(this, {
      setNonces: (send: bigint, recv: bigint) => {
        if (send < 0n || recv < 0n || send > (1n << 64n) - 1n || recv > (1n << 64n) - 1n) fail('malformed');
        this.send.n = send;
        this.recv.n = recv;
      },
      sendKey: () => {
        if (this.send.k === null) fail('closed');
        return copyBytes(this.send.k);
      },
    });
  }

  get fingerprint(): readonly [string, string, string, string] {
    return fingerprintWords(this.handshakeHash);
  }

  encrypt(plaintext: Uint8Array, now: number): Uint8Array {
    if (this.closed) fail('closed');
    if (!Number.isFinite(now)) fail('malformed');
    if (plaintext.length > MAX_TRANSPORT_PLAINTEXT) fail('oversized');
    if (this.send.n >= (1n << 64n) - 1n) fail('nonce_exhausted');
    let flags = 0;
    const countDue = this.send.n > 0n && this.send.n % BigInt(REKEY_EVERY_MESSAGES) === 0n;
    const timeDue = now - this.lastRekeyAt >= REKEY_EVERY_MS;
    if (countDue || timeDue) {
      this.send.rekey();
      this.lastRekeyAt = now;
      flags = 1;
    }
    const ct = this.send.encryptWithAd(EMPTY, plaintext);
    if (ct.length > MAX_TRANSPORT_CIPHERTEXT) fail('oversized');
    return concat([Uint8Array.of(flags), ct]);
  }

  decrypt(frame: Uint8Array): Uint8Array {
    if (this.closed) fail('closed');
    try {
      if (frame.length < 1 + 16 || frame.length > 1 + MAX_TRANSPORT_CIPHERTEXT) fail('oversized');
      const flags = frame[0] ?? 0;
      if (flags > 1) fail('malformed');
      if (this.recv.n >= (1n << 64n) - 1n) fail('nonce_exhausted');
      if (flags === 1) this.recv.rekey();
      return this.recv.decryptWithAd(EMPTY, frame.subarray(1));
    } catch (e) {
      this.close();
      throw e;
    }
  }

  toJSON(): string {
    return '[redacted @idx/link transport]';
  }

  toString(): string {
    return '[redacted @idx/link transport]';
  }

  [Symbol.for('nodejs.util.inspect.custom')](): string {
    return '[redacted @idx/link transport]';
  }

  close(): void {
    this.closed = true;
    this.send.wipe();
    this.recv.wipe();
    wipe(this.handshakeHash);
    transportTestHooks.delete(this);
  }
}

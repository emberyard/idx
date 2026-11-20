import { b64urlDecode, b64urlEncode, equalBytes } from './bytes.ts';
import { fail } from './errors.ts';
import { macId, MAC_ID_RE } from './id.ts';
import { derivePsk, randomBytes, type RandomBytes } from './keys.ts';

/** QR lifetime from the spec: 5 minutes. `e` is an absolute expiry in Unix seconds. */
export const QR_TTL_SEC = 5 * 60;
const MAX_URL = 512;
const HOST_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*(?::[0-9]{1,5})?$/;

export interface PairingQr {
  relayHost: string;
  macId: string;
  macStaticPub: Uint8Array;
  secret: Uint8Array;
  /** Absolute expiry, Unix seconds. */
  expiresAtSec: number;
}

/**
 * idx://pair?v=2&r=<relayHost>&m=<macId>&k=<macStaticPub>&s=<secret>&e=<expiry>
 * k and s are base64url, no padding, 32 bytes each. Field order is fixed.
 * The spec does not say how k and s are encoded, or whether e is seconds or milliseconds.
 */
export function encodePairingQr(qr: PairingQr): string {
  if (!HOST_RE.test(qr.relayHost) || qr.relayHost.length > 253) fail('malformed');
  if (!MAC_ID_RE.test(qr.macId) || qr.macId !== macId(qr.macStaticPub)) fail('malformed');
  if (qr.secret.length !== 32) fail('malformed');
  if (!Number.isInteger(qr.expiresAtSec) || qr.expiresAtSec <= 0 || qr.expiresAtSec > 9_999_999_999) fail('malformed');
  const url = `idx://pair?v=2&r=${qr.relayHost}&m=${qr.macId}&k=${b64urlEncode(qr.macStaticPub)}&s=${b64urlEncode(qr.secret)}&e=${qr.expiresAtSec}`;
  if (url.length > MAX_URL) fail('oversized');
  return url;
}

export function createPairingQr(opts: {
  relayHost: string;
  macStaticPub: Uint8Array;
  now: number;
  secret?: Uint8Array;
  randomBytes?: RandomBytes;
}): { url: string; qr: PairingQr } {
  if (!Number.isFinite(opts.now)) fail('malformed');
  const secret = opts.secret ?? (opts.randomBytes ?? randomBytes)(32);
  if (secret.length !== 32) fail('malformed');
  const qr: PairingQr = {
    relayHost: opts.relayHost,
    macId: macId(opts.macStaticPub),
    macStaticPub: opts.macStaticPub,
    secret,
    expiresAtSec: Math.floor(opts.now / 1000) + QR_TTL_SEC,
  };
  return { url: encodePairingQr(qr), qr };
}

const FIELDS = ['v', 'r', 'm', 'k', 's', 'e'] as const;

export function decodePairingQr(url: string): PairingQr {
  if (url.length > MAX_URL || !url.startsWith('idx://pair?')) fail('malformed');
  const query = url.slice('idx://pair?'.length);
  if (query.includes('#') || query.includes('?') || query.includes('%')) fail('malformed');
  const parts = query.split('&');
  if (parts.length !== FIELDS.length) fail('malformed');
  const values: Record<string, string> = {};
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i] ?? '';
    const eq = part.indexOf('=');
    if (eq <= 0) fail('malformed');
    const key = part.slice(0, eq);
    const value = part.slice(eq + 1);
    if (key !== FIELDS[i]) fail('malformed');
    if (value.length === 0 || key in values) fail('malformed');
    values[key] = value;
  }
  if (values.v !== '2') fail('malformed');
  const relayHost = values.r ?? '';
  if (relayHost.length > 253 || !HOST_RE.test(relayHost)) fail('malformed');
  const id = values.m ?? '';
  if (!MAC_ID_RE.test(id)) fail('malformed');
  const k = values.k ?? '';
  const s = values.s ?? '';
  if (k.length !== 43 || s.length !== 43) fail('oversized');
  const macStaticPub = b64urlDecode(k, 32);
  const secret = b64urlDecode(s, 32);
  if (macId(macStaticPub) !== id) fail('malformed');
  const expRaw = values.e ?? '';
  if (expRaw.length > 10 || !/^[1-9][0-9]*$/.test(expRaw)) fail('oversized');
  const expiresAtSec = Number(expRaw);
  if (!Number.isSafeInteger(expiresAtSec)) fail('malformed');
  return { relayHost, macId: id, macStaticPub, secret, expiresAtSec };
}

/** Expired when the injected clock is at or past e (Unix seconds, compared as milliseconds). */
export function assertQrFresh(qr: PairingQr, now: number): void {
  if (!Number.isFinite(now)) fail('malformed');
  if (now >= qr.expiresAtSec * 1000) fail('expired');
}

/**
 * One outstanding QR. A second accept of the same secret fails. A different secret replaces it
 * and the replaced secret stays dead (the spec: a new QR cancels the old one).
 */
/** How many cancelled QR secrets one slot remembers. Past this, accept fails closed. */
const MAX_DEAD_QR = 32;

export function createQrSlot(): { accept(url: string, now: number): PairingQr } {
  let current: Uint8Array | null = null;
  const dead: Uint8Array[] = [];
  return {
    accept(url: string, now: number): PairingQr {
      const qr = decodePairingQr(url);
      assertQrFresh(qr, now);
      if (current && equalBytes(current, qr.secret)) fail('reused');
      // A newer QR cancels the one it replaces. That secret must not become acceptable again.
      let reused = false;
      for (const prev of dead) if (equalBytes(prev, qr.secret)) reused = true;
      if (reused) fail('reused');
      if (current) {
        if (dead.length >= MAX_DEAD_QR) fail('busy');
        dead.push(current.slice());
      }
      current = qr.secret.slice();
      return qr;
    },
  };
}

/** Spec §5.11: one QR secret allows at most 3 handshake attempts, then the QR dies. */
export const PAIRING_MAX_ATTEMPTS = 3;

export interface PairingOffer {
  readonly url: string;
  readonly macId: string;
  /**
   * Call once per incoming IKpsk2 handshake. Returns a fresh copy of the psk, or throws
   * `expired`, `reused` (already paired or cancelled) or `attempts` (3 used).
   */
  beginAttempt(now: number): Uint8Array;
  /** The owner pressed Pair and the device is stored. The offer can never be used again. */
  complete(): void;
  /** A new QR was shown, or the sheet was closed. */
  cancel(): void;
  readonly open: boolean;
}

/**
 * Mac side (issuer). The secret lives only inside this closure and in the QR. Expiry, single use,
 * the attempt cap and "a new QR cancels the old one" (call cancel()) are enforced here; the
 * phone-side createQrSlot() is only a convenience and is not a security control.
 */
export function createPairingOffer(opts: {
  relayHost: string;
  macStaticPub: Uint8Array;
  now: number;
  randomBytes?: RandomBytes;
}): PairingOffer {
  const { url, qr } = createPairingQr(opts);
  let secret: Uint8Array | null = qr.secret.slice();
  qr.secret.fill(0);
  let attempts = 0;
  const kill = (): void => {
    secret?.fill(0);
    secret = null;
  };
  return {
    url,
    macId: qr.macId,
    beginAttempt(now: number): Uint8Array {
      if (!Number.isFinite(now)) fail('malformed');
      if (!secret) fail('reused');
      if (now >= qr.expiresAtSec * 1000) {
        kill();
        fail('expired');
      }
      if (attempts >= PAIRING_MAX_ATTEMPTS) {
        kill();
        fail('attempts');
      }
      attempts += 1;
      return derivePsk(secret);
    },
    complete: kill,
    cancel: kill,
    get open() {
      return secret !== null;
    },
    toJSON() {
      return '[redacted pairing offer]';
    },
  } as PairingOffer;
}

import { p256 } from '@noble/curves/nist.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { concat, utf8 } from './bytes.ts';
import { fail } from './errors.ts';
import { MAC_ID_RE } from './id.ts';
import { randomBytes, type RandomBytes } from './keys.ts';

/**
 * Step-up challenge, v2 (review decision D6). The Mac issues it; the phone shows the action,
 * checks the digest against the text it shows, asks Face ID, and the Secure Enclave signs
 * these exact bytes.
 *
 * Message bytes:
 *   "idx-stepup-v2" || 0x00
 *   || u16be(len) || macId || u16be(len) || deviceId || u16be(len) || permissionId
 *   || u8(len) || decision
 *   || actionSha256(32)      SHA-256 of utf8(the exact command text or action line shown)
 *   || nonce(32) || u64be(expiry, Unix seconds)
 * Signature: P-256 ECDSA over SHA-256 of those bytes (Secure Enclave
 * ecdsaSignatureMessageX962SHA256). Verify accepts DER (what the enclave returns) and 64-byte
 * compact, and high-S as well as low-S: the enclave does not normalise S, and replay is stopped
 * by the single-use nonce, not by signature uniqueness.
 */
export const STEPUP_DECISIONS = ['allow', 'always', 'bypass'] as const;
export type StepUpDecision = (typeof STEPUP_DECISIONS)[number];
export const STEPUP_TTL_SEC = 60;
const LABEL = 'idx-stepup-v2';
const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const LEDGER_MAX = 4096;

export interface StepUpChallenge {
  macId: string;
  deviceId: string;
  permissionId: string;
  decision: StepUpDecision;
  actionSha256: Uint8Array;
  nonce: Uint8Array;
  expiresAtSec: number;
  message: Uint8Array;
}

/** SHA-256 of the exact UTF-8 text the owner is shown (the command, or the Bypass action line). */
export function actionDigest(text: string): Uint8Array {
  return sha256(utf8(text));
}

function u16(n: number): Uint8Array {
  return Uint8Array.of((n >> 8) & 0xff, n & 0xff);
}

function u64(n: number): Uint8Array {
  const b = new Uint8Array(8);
  const view = new DataView(b.buffer);
  view.setUint32(0, Math.floor(n / 2 ** 32), false);
  view.setUint32(4, n >>> 0, false);
  return b;
}

function field(value: string, re: RegExp): Uint8Array {
  if (!re.test(value)) fail('malformed');
  const bytes = utf8(value);
  return concat([u16(bytes.length), bytes]);
}

export function stepUpMessage(input: {
  macId: string;
  deviceId: string;
  permissionId: string;
  decision: string;
  actionSha256: Uint8Array;
  nonce: Uint8Array;
  expiresAtSec: number;
}): Uint8Array {
  if (!STEPUP_DECISIONS.includes(input.decision as StepUpDecision)) fail('malformed');
  if (input.actionSha256.length !== 32 || input.nonce.length !== 32) fail('malformed');
  if (!Number.isSafeInteger(input.expiresAtSec) || input.expiresAtSec <= 0) fail('malformed');
  const decision = utf8(input.decision);
  return concat([
    utf8(LABEL),
    Uint8Array.of(0),
    field(input.macId, MAC_ID_RE),
    field(input.deviceId, ID_RE),
    field(input.permissionId, ID_RE),
    Uint8Array.of(decision.length),
    decision,
    input.actionSha256,
    input.nonce,
    u64(input.expiresAtSec),
  ]);
}

/** Mac side. `actionText` is the exact text the phone will show; only its digest is signed. */
export function issueStepUp(input: {
  macId: string;
  deviceId: string;
  permissionId: string;
  decision: StepUpDecision;
  actionText: string;
  now: number;
  randomBytes?: RandomBytes;
}): StepUpChallenge {
  if (!Number.isFinite(input.now)) fail('malformed');
  const nonce = (input.randomBytes ?? randomBytes)(32);
  if (nonce.length !== 32) fail('malformed');
  const expiresAtSec = Math.floor(input.now / 1000) + STEPUP_TTL_SEC;
  const actionSha256 = actionDigest(input.actionText);
  const base = {
    macId: input.macId,
    deviceId: input.deviceId,
    permissionId: input.permissionId,
    decision: input.decision,
    actionSha256,
    nonce,
    expiresAtSec,
  };
  return { ...base, message: stepUpMessage(base) };
}

/** Every field is ASCII by its pattern. No TextDecoder, which Hermes may lack. */
function ascii(bytes: Uint8Array): string {
  let out = '';
  for (const b of bytes) {
    if (b < 0x20 || b > 0x7e) fail('malformed');
    out += String.fromCharCode(b);
  }
  return out;
}

/** Phone side: parse what the Mac sent, so the app can check every field before Face ID. */
export function readStepUpMessage(message: Uint8Array): Omit<StepUpChallenge, 'message'> {
  const prefix = utf8(LABEL);
  if (message.length > 1024 || message.length < prefix.length + 1 + 3 * 3 + 2 + 32 + 32 + 8) fail('malformed');
  for (let i = 0; i < prefix.length; i++) if (message[i] !== prefix[i]) fail('malformed');
  if (message[prefix.length] !== 0) fail('malformed');
  let o = prefix.length + 1;
  const takeStr = (): string => {
    if (o + 2 > message.length) fail('malformed');
    const len = ((message[o] ?? 0) << 8) | (message[o + 1] ?? 0);
    o += 2;
    if (len < 1 || o + len > message.length) fail('malformed');
    const s = ascii(message.subarray(o, o + len));
    o += len;
    return s;
  };
  const macId = takeStr();
  const deviceId = takeStr();
  const permissionId = takeStr();
  if (o >= message.length) fail('malformed');
  const dlen = message[o] ?? 0;
  o += 1;
  if (o + dlen + 32 + 32 + 8 !== message.length) fail('malformed');
  const decision = ascii(message.subarray(o, o + dlen));
  o += dlen;
  if (!MAC_ID_RE.test(macId) || !ID_RE.test(deviceId) || !ID_RE.test(permissionId)) fail('malformed');
  if (!STEPUP_DECISIONS.includes(decision as StepUpDecision)) fail('malformed');
  const actionSha256 = message.slice(o, o + 32);
  o += 32;
  const nonce = message.slice(o, o + 32);
  o += 32;
  const view = new DataView(message.buffer, message.byteOffset + o, 8);
  const expiresAtSec = view.getUint32(0, false) * 2 ** 32 + view.getUint32(4, false);
  if (!Number.isSafeInteger(expiresAtSec)) fail('malformed');
  // Canonical form only: re-encoding must give the same bytes.
  const parsed = { macId, deviceId, permissionId, decision: decision as StepUpDecision, actionSha256, nonce, expiresAtSec };
  const again = stepUpMessage(parsed);
  if (again.length !== message.length || again.some((b, i) => b !== message[i])) fail('malformed');
  return parsed;
}

export function signStepUp(secretKey: Uint8Array, message: Uint8Array): Uint8Array {
  if (secretKey.length !== 32) fail('malformed');
  return p256.sign(message, secretKey, { prehash: true });
}

export interface NonceLedger {
  /** Records the nonce until its expiry. Throws `reused` if it was seen and is still live. */
  consume(nonce: Uint8Array, expiresAtSec: number, now: number): void;
  readonly size: number;
}

export function createNonceLedger(): NonceLedger {
  const seen = new Map<string, number>();
  return {
    consume(nonce: Uint8Array, expiresAtSec: number, now: number): void {
      if (nonce.length !== 32 || !Number.isFinite(now)) fail('malformed');
      for (const [k, exp] of seen) if (exp * 1000 <= now) seen.delete(k);
      const key = Array.from(nonce, (b) => b.toString(16).padStart(2, '0')).join('');
      if (seen.has(key)) fail('reused');
      if (seen.size >= LEDGER_MAX) fail('busy');
      seen.set(key, expiresAtSec);
    },
    get size() {
      return seen.size;
    },
  };
}

function windowOk(expiresAtSec: number, now: number): boolean {
  const expMs = expiresAtSec * 1000;
  return now < expMs && expMs - now <= STEPUP_TTL_SEC * 1000;
}

/**
 * Mac side. Verifies a signature against the challenge the Mac itself issued and still holds
 * (never against bytes the phone sends back). One attempt per challenge: the nonce is consumed
 * before the signature is checked, so a failed attempt cannot be retried.
 */
export function verifyStepUp(input: {
  issued: StepUpChallenge;
  publicKey: Uint8Array;
  signature: Uint8Array;
  now: number;
  ledger: NonceLedger;
}): void {
  if (!Number.isFinite(input.now)) fail('malformed');
  const { issued } = input;
  const message = stepUpMessage(issued);
  if (message.length !== issued.message.length || message.some((b, i) => b !== issued.message[i])) fail('malformed');
  if (!windowOk(issued.expiresAtSec, input.now)) fail('expired');
  input.ledger.consume(issued.nonce, issued.expiresAtSec, input.now);
  const sig = input.signature;
  const format = sig.length === 64 ? 'compact' : 'der';
  if (format === 'der' && (sig.length < 8 || sig.length > 72)) fail('bad_signature');
  let ok = false;
  try {
    ok = p256.verify(sig, message, input.publicKey, { prehash: true, lowS: false, format });
  } catch {
    ok = false;
  }
  if (!ok) fail('bad_signature');
}

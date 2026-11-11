import { p256 } from '@noble/curves/nist.js';
import { concat, equalBytes, utf8 } from './bytes.ts';
import { fail } from './errors.ts';
import { MAC_ID_RE } from './id.ts';
import { randomBytes, type RandomBytes } from './keys.ts';

/**
 * Step-up challenge. The spec names two tuples: (macId, permissionId, decision, nonce)
 * and (macId, permissionId, decision, deviceId). Both deviceId and nonce are included.
 * The byte layout itself is not in the spec.
 *
 * Message bytes:
 *   "idx-stepup-v1" || 0x00
 *   || u16be(len) || macId || u16be(len) || deviceId || u16be(len) || permissionId
 *   || u8(len) || decision
 *   || nonce(32) || u64be(expiry unix seconds)
 * Signature: P-256 ECDSA over SHA-256 of those bytes (noble p256, and the Secure Enclave
 * algorithm ECDSASignatureMessageX962SHA256). noble accepts compact 64-byte and DER signatures.
 */
export const STEPUP_DECISIONS = ['allow', 'always', 'bypass'] as const;
export type StepUpDecision = (typeof STEPUP_DECISIONS)[number];
export const STEPUP_TTL_SEC = 60;

const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

export interface StepUpChallenge {
  macId: string;
  deviceId: string;
  permissionId: string;
  decision: StepUpDecision;
  nonce: Uint8Array;
  expiresAtSec: number;
  message: Uint8Array;
}

function u16(n: number): Uint8Array {
  const b = new Uint8Array(2);
  b[0] = (n >> 8) & 0xff;
  b[1] = n & 0xff;
  return b;
}

function u64(n: number): Uint8Array {
  const b = new Uint8Array(8);
  const view = new DataView(b.buffer);
  view.setUint32(0, Math.floor(n / 2 ** 32), false);
  view.setUint32(4, n >>> 0, false);
  return b;
}

function field(label: string, value: string, re: RegExp): Uint8Array {
  if (!re.test(value)) fail('malformed');
  const bytes = utf8(value);
  return concat([u16(bytes.length), bytes]);
}

export function stepUpMessage(input: {
  macId: string;
  deviceId: string;
  permissionId: string;
  decision: string;
  nonce: Uint8Array;
  expiresAtSec: number;
}): Uint8Array {
  if (!STEPUP_DECISIONS.includes(input.decision as StepUpDecision)) fail('malformed');
  if (input.nonce.length !== 32) fail('malformed');
  if (!Number.isInteger(input.expiresAtSec) || input.expiresAtSec <= 0) fail('malformed');
  const decision = utf8(input.decision);
  return concat([
    utf8('idx-stepup-v1'),
    Uint8Array.of(0),
    field('mac', input.macId, MAC_ID_RE),
    field('device', input.deviceId, ID_RE),
    field('permission', input.permissionId, ID_RE),
    Uint8Array.of(decision.length),
    decision,
    input.nonce,
    u64(input.expiresAtSec),
  ]);
}

export function issueStepUp(input: {
  macId: string;
  deviceId: string;
  permissionId: string;
  decision: StepUpDecision;
  now: number;
  randomBytes?: RandomBytes;
}): StepUpChallenge {
  if (!Number.isFinite(input.now)) fail('malformed');
  const nonce = (input.randomBytes ?? randomBytes)(32);
  const expiresAtSec = Math.floor(input.now / 1000) + STEPUP_TTL_SEC;
  const message = stepUpMessage({ ...input, nonce, expiresAtSec });
  return { ...input, nonce, expiresAtSec, message };
}

export function signStepUp(secretKey: Uint8Array, message: Uint8Array): Uint8Array {
  if (secretKey.length !== 32) fail('malformed');
  return p256.sign(message, secretKey, { prehash: true });
}

function windowOk(expiresAtSec: number, now: number): boolean {
  const expMs = expiresAtSec * 1000;
  return now < expMs && expMs - now <= STEPUP_TTL_SEC * 1000;
}

export function verifyStepUp(input: {
  publicKey: Uint8Array;
  signature: Uint8Array;
  message: Uint8Array;
  now: number;
}): void {
  if (!Number.isFinite(input.now)) fail('malformed');
  const parsed = parseStepUpMessage(input.message);
  if (!windowOk(parsed.expiresAtSec, input.now)) fail('expired');
  let ok = false;
  try {
    ok = p256.verify(input.signature, input.message, input.publicKey, { prehash: true });
  } catch {
    ok = false;
  }
  if (!ok) fail('handshake_failed');
}

function parseStepUpMessage(message: Uint8Array): { nonce: Uint8Array; expiresAtSec: number } {
  const prefix = utf8('idx-stepup-v1');
  if (message.length < prefix.length + 1 + 2 + 32 + 8 || message[prefix.length] !== 0) fail('malformed');
  for (let i = 0; i < prefix.length; i++) if (message[i] !== prefix[i]) fail('malformed');
  let o = prefix.length + 1;
  const takeStr = (): string => {
    if (o + 2 > message.length) fail('malformed');
    const len = ((message[o] ?? 0) << 8) | (message[o + 1] ?? 0);
    o += 2;
    if (len < 1 || o + len > message.length) fail('malformed');
    const s = new TextDecoder().decode(message.subarray(o, o + len));
    o += len;
    return s;
  };
  const mac = takeStr();
  const device = takeStr();
  const permission = takeStr();
  if (o >= message.length) fail('malformed');
  const dlen = message[o] ?? 0;
  o += 1;
  if (o + dlen + 32 + 8 !== message.length) fail('malformed');
  const decision = new TextDecoder().decode(message.subarray(o, o + dlen));
  o += dlen;
  if (!MAC_ID_RE.test(mac) || !ID_RE.test(device) || !ID_RE.test(permission)) fail('malformed');
  if (!STEPUP_DECISIONS.includes(decision as StepUpDecision)) fail('malformed');
  const nonce = message.slice(o, o + 32);
  o += 32;
  const view = new DataView(message.buffer, message.byteOffset + o, 8);
  const hi = view.getUint32(0, false);
  const lo = view.getUint32(4, false);
  const expiresAtSec = hi * 2 ** 32 + lo;
  return { nonce, expiresAtSec };
}

export function createNonceLedger(): { consume(message: Uint8Array): void } {
  const seen: Uint8Array[] = [];
  return {
    consume(message: Uint8Array): void {
      const { nonce } = parseStepUpMessage(message);
      for (const prev of seen) {
        if (equalBytes(prev, nonce)) fail('reused');
      }
      seen.push(nonce.slice());
    },
  };
}


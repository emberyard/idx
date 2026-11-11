/**
 * IDX-1185 L3: base64url without padding for relay envelopes. Kept in the host so `packages/link` stays byte-identical
 * to its security-reviewed copy (PR #960). Decoding is strict: alphabet, no padding, and a canonical round trip.
 */
const B64URL = /^[A-Za-z0-9_-]*$/;

export function b64urlEncode(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64url');
}

/** Throws on a non-canonical string, or when `expectedLength` is given and does not match. */
export function b64urlDecode(text: string, expectedLength?: number): Uint8Array {
  if (!B64URL.test(text) || text.length % 4 === 1) throw new Error('malformed');
  const out = new Uint8Array(Buffer.from(text, 'base64url'));
  if (b64urlEncode(out) !== text) throw new Error('malformed');
  if (expectedLength !== undefined && out.length !== expectedLength) throw new Error('malformed');
  return out;
}

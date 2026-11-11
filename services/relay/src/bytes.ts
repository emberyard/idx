/** Small byte helpers. No message contents pass through here except as opaque input to a hash. */

export function utf8(s: string): Uint8Array {
  return new TextEncoder().encode(s);
}

export function b64e(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function b64d(s: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(s) || s.length > 4096) return null;
  const pad = s.length % 4 === 0 ? '' : '='.repeat(4 - (s.length % 4));
  const b64 = s.replaceAll('-', '+').replaceAll('_', '/') + pad;
  let bin: string;
  try { bin = atob(b64); }
  catch { return null; }
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function hex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Constant-time compare of two equal-length strings. Different lengths are not equal. */
export function ctEqual(a: string, b: string): boolean {
  const ae = utf8(a);
  const be = utf8(b);
  if (ae.length !== be.length) return false;
  let d = 0;
  for (let i = 0; i < ae.length; i++) d |= (ae[i] ?? 0) ^ (be[i] ?? 0);
  return d === 0;
}

/**
 * WebCrypto's BufferSource is an ArrayBuffer view. A Uint8Array may sit on a
 * SharedArrayBuffer, which those overloads reject. Copy into a fresh ArrayBuffer.
 */
export function webBytes(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(bytes.byteLength);
  out.set(bytes);
  return out;
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', webBytes(bytes));
  return hex(digest);
}

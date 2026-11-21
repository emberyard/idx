const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** Platform TextEncoder. Typed without the DOM lib so the phone typecheck can see this file. */
function utf8Encoder(): { encode(input: string): Uint8Array } {
  const Ctor = (globalThis as unknown as { TextEncoder?: new () => { encode(input: string): Uint8Array } }).TextEncoder;
  if (!Ctor) throw new Error('TextEncoder');
  return new Ctor();
}

function utf8Decoder(): { decode(input: Uint8Array): string } {
  const Ctor = (globalThis as unknown as { TextDecoder?: new () => { decode(input: Uint8Array): string } }).TextDecoder;
  if (!Ctor) throw new Error('TextDecoder');
  return new Ctor();
}

export function utf8(s: string): Uint8Array {
  return utf8Encoder().encode(s);
}

export function text(b: Uint8Array): string {
  return utf8Decoder().decode(b);
}

export function concat(parts: readonly Uint8Array[]): Uint8Array {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export function wipe(buf: Uint8Array | null | undefined): void {
  if (buf) buf.fill(0);
}

export function allZero(buf: Uint8Array): boolean {
  let x = 0;
  for (const v of buf) x |= v;
  return x === 0;
}

/** Base64url, no padding. */
export function b64urlEncode(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i] ?? 0;
    const b = i + 1 < bytes.length ? bytes[i + 1]! : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2]! : 0;
    const n = (a << 16) | (b << 8) | c;
    out += B64[(n >> 18) & 63]! + B64[(n >> 12) & 63]!;
    if (i + 1 < bytes.length) out += B64[(n >> 6) & 63]!;
    if (i + 2 < bytes.length) out += B64[n & 63]!;
  }
  return out;
}

/** 32-byte secrets only. Null when the text is not that. */
export function pskFromB64(s: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]{43}$/.test(s)) return null;
  const out = new Uint8Array(32);
  let acc = 0;
  let bits = 0;
  let o = 0;
  for (const ch of s) {
    const v = B64.indexOf(ch);
    if (v < 0) return null;
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      if (o >= 32) return null;
      out[o++] = (acc >> bits) & 0xff;
    }
  }
  return o === 32 ? out : null;
}

export async function asBytes(data: unknown): Promise<Uint8Array | null> {
  if (data instanceof Uint8Array) return new Uint8Array(data);
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (typeof Blob !== 'undefined' && data instanceof Blob) {
    const read = (data as unknown as { arrayBuffer?: () => Promise<ArrayBuffer> }).arrayBuffer;
    if (typeof read !== 'function') return null;
    return new Uint8Array(await read.call(data));
  }
  return null;
}

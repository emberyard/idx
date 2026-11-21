/** Routing header the relay is allowed to read. Everything after it is opaque. */
export const RELAY_VERSION = 1;
export const KIND_DATA = 1;
export const KIND_HELLO = 2;
export const KIND_OPEN = 3;
export const KIND_CLOSE = 4;
export const RELAY_HEADER = 10;

export interface RelayFrame {
  kind: number;
  conn: bigint;
  payload: Uint8Array;
}

export function encodeRelay(kind: number, conn: bigint, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(RELAY_HEADER + payload.length);
  out[0] = RELAY_VERSION;
  out[1] = kind;
  const view = new DataView(out.buffer);
  view.setUint32(2, Number((conn >> 32n) & 0xffffffffn));
  view.setUint32(6, Number(conn & 0xffffffffn));
  out.set(payload, RELAY_HEADER);
  return out;
}

export function decodeRelay(buf: Uint8Array): RelayFrame | null {
  if (buf.length < RELAY_HEADER || buf[0] !== RELAY_VERSION) return null;
  const kind = buf[1] ?? 0;
  if (kind < KIND_DATA || kind > KIND_CLOSE) return null;
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const conn = (BigInt(view.getUint32(2)) << 32n) | BigInt(view.getUint32(6));
  return { kind, conn, payload: buf.slice(RELAY_HEADER) };
}

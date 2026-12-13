import { PHONE_RELAY, isRelayLoopback } from '@idx/protocol/config-phone-relay';
import type { WebSocketLike } from '@idx/protocol/rpc';
import { pairThroughRelay, pskFromB64, sealPhoneSocket, type PairRelayResult, type RawSocket } from './client.js';

/**
 * IDX-1685: the phone half of the encrypted relay, for both phone apps (web and native). Pure logic over a socket maker and a secure
 * random source, so tests run it against the real relay and the real Mac code. No crypto is written here: the handshake, the seal and
 * the pairing exchange are `client.ts`. This file only finds the room in a stored address and wires a platform socket to it.
 */

type RawCtor = new (url: string) => RawSocket & { binaryType?: string };

/** Secure random bytes, or null when the platform has none. */
export type RelayRandom = (n: number) => Uint8Array;

/** The room and socket of a stored relay address (`relay+wss://host/v1/rooms/<id>`), or null when it is not one. */
export function relayPartsOf(origin: string): { socketUrl: string; roomId: string } | null {
  if (!origin.startsWith(PHONE_RELAY.originPrefix)) return null;
  let u: URL;
  try { u = new URL(origin.slice(PHONE_RELAY.originPrefix.length)); } catch { return null; }
  const room = PHONE_RELAY.roomPath.exec(u.pathname);
  if (!room || u.username || u.password || u.search || u.hash) return null;
  if (u.protocol !== 'wss:' && !(u.protocol === 'ws:' && isRelayLoopback(u.hostname))) return null;
  return { socketUrl: `${u.protocol}//${u.host}/v1/rooms/${room[1]}`, roomId: room[1]! };
}

/**
 * A browser's secure random source: `crypto.getRandomValues`. It exists in every modern browser, with or without https (only
 * `crypto.subtle` needs a secure context). Null when it is missing or returns all zero bytes (a broken source is never used).
 */
export function webRandom(g: { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } } = globalThis as never): RelayRandom | null {
  const c = g.crypto;
  if (!c || typeof c.getRandomValues !== 'function') return null;
  const fill = c.getRandomValues.bind(c);
  const probe = fill(new Uint8Array(16));
  if (probe.every((b) => b === 0)) return null;
  return (n) => {
    const out = new Uint8Array(n);
    // `getRandomValues` fills at most 65536 bytes per call.
    for (let i = 0; i < n; i += 65536) fill(out.subarray(i, Math.min(n, i + 65536)));
    if (n >= 16 && out.every((b) => b === 0)) throw new Error('random');
    return out;
  };
}

function rawSocket(socketUrl: string, Ws: RawCtor): RawSocket {
  const ws = new Ws(`${socketUrl}/phone`);
  try { ws.binaryType = 'arraybuffer'; } catch { /* the platform default is fine */ }
  return ws;
}

export interface RelaySocketOptions {
  /** The rotated secret this phone got when it paired through the relay (base64url). */
  psk: string;
  token: string;
  random: RelayRandom;
  /** The Mac said inside the seal that this token is no longer paired. */
  onUnpaired?: () => void;
  /** The Mac took this phone's hello and never sealed: it does not hold this secret (any more). */
  onRefused?: () => void;
  Ws?: RawCtor;
  timeoutMs?: number;
}

/** The phone API over the relay for one stored address. `open` fires only after the seal and the device token are accepted. */
export function openRelaySocket(origin: string, opts: RelaySocketOptions): WebSocketLike | null {
  const parts = relayPartsOf(origin);
  const psk = pskFromB64(opts.psk);
  const Ws = opts.Ws ?? (globalThis.WebSocket as unknown as RawCtor | undefined);
  if (!parts || !psk || !Ws) return null;
  return sealPhoneSocket(rawSocket(parts.socketUrl, Ws), {
    psk, roomId: parts.roomId, token: opts.token, timeoutMs: opts.timeoutMs ?? PHONE_RELAY.handshakeMs,
    random: opts.random, ...(opts.onUnpaired ? { onUnpaired: opts.onUnpaired } : {}), ...(opts.onRefused ? { onRefused: opts.onRefused } : {}),
  });
}

export interface PairRelayTarget {
  /** From the QR: `relay.psk` is the one-time secret, never sent. */
  relay: { socketUrl: string; psk: string; roomId: string };
  code: string;
}

/** Pairs through the relay with the Mac's QR. The result's `psk` is the rotated secret to keep; the QR secret is not kept. */
export async function pairRelay(target: PairRelayTarget, opts: {
  name: string; appVersion: string; protocol: { current: number; min: number }; features: readonly string[];
  random: RelayRandom; device?: Record<string, unknown> | undefined; Ws?: RawCtor; timeoutMs?: number;
}): Promise<PairRelayResult> {
  const psk = pskFromB64(target.relay.psk);
  const Ws = opts.Ws ?? (globalThis.WebSocket as unknown as RawCtor | undefined);
  if (!psk || !Ws) return { ok: false, error: 'failed' };
  return pairThroughRelay({
    socket: rawSocket(target.relay.socketUrl, Ws), psk, roomId: target.relay.roomId, code: target.code, name: opts.name,
    appVersion: opts.appVersion, protocol: opts.protocol, features: opts.features, timeoutMs: opts.timeoutMs ?? PHONE_RELAY.handshakeMs,
    random: opts.random, awaitReady: true, ...(opts.device ? { extra: { device: opts.device } } : {}),
  });
}

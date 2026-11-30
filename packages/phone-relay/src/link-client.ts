import { pairThroughRelay, pskFromB64, sealPhoneSocket, type PairRelayResult, type RawSocket } from './client.js';
import { actionDigest, readStepUpMessage } from '@idx/link';
import { PHONE_COMPAT } from '@idx/protocol/config-compat';
import { PHONE_LINK, linkSocketOf } from '@idx/protocol/config-phone-link';
import type { WebSocketLike } from '@idx/protocol/rpc';

/**
 * IDX-1347: the phone half of the sealed home Wi-Fi path and of the silent step-up (the iPhone app uses it). Pure logic over a socket
 * maker and the device's security parts, so tests run it against the real Mac code without a phone.
 */

/** What the phone's binary gives: secure random bytes and its device key (Secure Enclave on a device; no prompt). */
export interface DeviceSecurity {
  random(n: number): Uint8Array;
  publicKey(): Promise<string>;
  sign(message: Uint8Array): Promise<Uint8Array>;
  readonly secureEnclave: boolean;
}

type RawCtor = new (url: string) => RawSocket & { binaryType?: string };

/** A plain WebSocket to the Mac's sealed path, with no header at all: the token goes inside the seal. */
export function rawLinkSocket(origin: string, Ws: RawCtor = globalThis.WebSocket as unknown as RawCtor): RawSocket | null {
  const url = linkSocketOf(origin);
  if (!url) return null;
  const ws = new Ws(url);
  try { ws.binaryType = 'arraybuffer'; } catch { /* the platform default is fine */ }
  return ws;
}

/** The phone API over the seal on one home address. `onUnpaired`: the Mac said this token is no longer paired. */
export function sealedSocket(origin: string, link: { psk: string; room: string }, token: string, sec: DeviceSecurity, onUnpaired: () => void, Ws?: RawCtor, onRefused?: () => void): WebSocketLike | null {
  const psk = pskFromB64(link.psk);
  const raw = rawLinkSocket(origin, Ws);
  if (!psk || !raw) return null;
  return sealPhoneSocket(raw, { psk, roomId: link.room, token, timeoutMs: PHONE_LINK.handshakeMs, onUnpaired, random: (n) => sec.random(n), ...(onRefused ? { onRefused } : {}) });
}

/** IDX-1356: the Mac's public id from `/api/info` (the same one its Bonjour advert carries), or null (a Mac before it). */
export function findIdOf(info: unknown): string | null {
  const id = (info as { find?: { id?: unknown } } | null)?.find?.id;
  return typeof id === 'string' && /^[0-9a-f]{16}$/.test(id) ? id : null;
}

/** What `/api/info` says about the sealed path (a Mac before it says nothing). */
export function linkInfoOf(info: unknown): { room: string } | null {
  const i = info as { features?: unknown; link?: { path?: unknown; room?: unknown } } | null;
  const features = Array.isArray(i?.features) ? i!.features : [];
  if (!features.includes(PHONE_LINK.feature) || i?.link?.path !== PHONE_LINK.path || typeof i.link.room !== 'string' || !/^[0-9a-f]{32}$/.test(i.link.room)) return null;
  return { room: i.link.room };
}

/** Pairs inside the seal with the QR's one-time secret; the code, the token and the device key never travel in the clear. */
export async function pairSealed(opts: {
  origin: string; room: string; secret: string; code: string; name: string; appVersion: string; sec: DeviceSecurity; Ws?: RawCtor;
  /** This phone's earlier pairing with this Mac (pairing again replaces it; the old token proves it is this phone's). Inside the seal only. */
  replaces?: { deviceId: string; token: string } | undefined;
  /** IDX-1373: what this phone is (model, iOS, channel, build), shown on the Mac. Inside the seal only. */
  device?: Record<string, unknown> | undefined;
}): Promise<PairRelayResult & { stepUpKey?: string }> {
  const psk = pskFromB64(opts.secret);
  const raw = rawLinkSocket(opts.origin, opts.Ws);
  if (!psk || !raw) return { ok: false, error: 'failed' };
  let stepUpKey: string | undefined;
  try { stepUpKey = await opts.sec.publicKey(); } catch { stepUpKey = undefined; }
  const r = await pairThroughRelay({
    socket: raw, psk, roomId: opts.room, code: opts.code, name: opts.name, appVersion: opts.appVersion,
    protocol: PHONE_COMPAT.protocol, features: PHONE_COMPAT.features.map((f) => f.id), timeoutMs: PHONE_LINK.handshakeMs,
    extra: { ...(stepUpKey ? { stepUpKey } : {}), ...(opts.replaces ? { replaces: opts.replaces } : {}), ...(opts.device ? { device: opts.device } : {}) }, random: (n) => opts.sec.random(n), awaitReady: true,
  });
  return r;
}

/** The step-up target of a call that moves into Run without asking, or null (any other call is sent as it is). */
export function stepUpTargetOf(method: string, params: unknown): { action: 'setMode' | 'create' | 'quickStart' | 'answer'; target: string } | null {
  const p = (params ?? {}) as Record<string, unknown>;
  if (method === 'session.setMode' && p.mode === 'bypass' && typeof p.id === 'string') return { action: 'setMode', target: p.id };
  if (method === 'session.create' && p.permissionMode === 'bypass' && typeof p.projectId === 'string') return { action: 'create', target: p.projectId };
  if (method === 'session.quickStart' && p.permissionMode === 'bypass') return { action: 'quickStart', target: 'new' };
  if (method === 'session.answerPermission' && p.mode === 'bypass' && typeof p.permissionId === 'string') return { action: 'answer', target: p.permissionId };
  return null;
}

const b64 = (bytes: Uint8Array): string => {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i]! << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += A[(n >> 18) & 63]! + A[(n >> 12) & 63]! + (i + 1 < bytes.length ? A[(n >> 6) & 63]! : '=') + (i + 2 < bytes.length ? A[n & 63]! : '=');
  }
  return out;
};
const fromB64 = (s: string): Uint8Array | null => {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(s) || s.length % 4 !== 0) return null;
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const clean = s.replace(/=+$/, '');
  const out: number[] = [];
  let buf = 0;
  let bits = 0;
  for (const ch of clean) {
    buf = (buf << 6) | A.indexOf(ch);
    bits += 6;
    if (bits >= 8) { bits -= 8; out.push((buf >> bits) & 0xff); }
  }
  return new Uint8Array(out);
};

/**
 * Signs the Mac's challenge for this exact call with the device key, with no prompt (the person already confirmed on the phone, as
 * today). The phone checks first that the challenge names this Mac, this phone and the action it is about to do, so a Mac (or anyone
 * in between on an unsealed path) cannot get a signature for something else.
 */
export async function signStepUp(opts: {
  call: (method: 'phone.stepUp.start', params: { deviceId: string; action: string; target: string }) => Promise<{ id: string; message: string; actionText: string; macId: string }>;
  sec: DeviceSecurity; macId: string; deviceId: string; target: { action: string; target: string };
}): Promise<{ id: string; signature: string }> {
  const ch = await opts.call('phone.stepUp.start', { deviceId: opts.deviceId, action: opts.target.action, target: opts.target.target });
  const message = fromB64(ch.message);
  if (!message) throw new Error('step-up');
  const parsed = readStepUpMessage(message);
  const want = `${opts.target.action}-${opts.target.target}`.slice(0, 128);
  const digest = actionDigest(ch.actionText);
  if (parsed.macId !== opts.macId || ch.macId !== opts.macId || parsed.deviceId !== opts.deviceId || parsed.permissionId !== want || parsed.decision !== 'bypass'
    || parsed.actionSha256.length !== digest.length || parsed.actionSha256.some((b, i) => b !== digest[i])) throw new Error('step-up');
  const signature = await opts.sec.sign(message);
  return { id: ch.id, signature: b64(signature) };
}

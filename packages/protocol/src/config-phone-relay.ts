/**
 * Words and limits for the phone relay: one Mac and its phones meet on a room id and forward sealed frames.
 * The relay never sees the pairing secret. Browser-safe: no cipher code in this file.
 */
import { PHONE_REMOTE } from './config.js';

export const PHONE_RELAY = {
  /** Bound into the handshake transcript so a frame from another protocol cannot be replayed here. */
  info: 'idx-phone-relay-e2e-v1',
  /** Stored phone address. The socket is the part after this prefix, plus `/phone`. */
  originPrefix: 'relay+',
  /** QR text. The secret rides in the fragment, never in a request. */
  scheme: 'idxr1:',
  service: 'idx-phone-relay',
  healthPath: '/health',
  roomBytes: 16,
  pskBytes: 32,
  keyIdBytes: 8,
  maxPhones: 8,
  /** A phone frame plus the seal and the routing header. */
  maxFrame: 1_000_064,
  maxPlain: 1_000_000,
  framesPerSec: 30,
  frameBurst: 60,
  connectsPerIp: 30,
  connectWindowMs: 60_000,
  pingMs: 25_000,
  /** How long a phone waits for the seal and the pairing exchange (IDX-1685). */
  handshakeMs: 15_000,
  /** Frames a phone may send before the Mac has joined. */
  pendingFrames: 8,
  retryMs: [500, 1000, 2000, 4000, 8000] as readonly number[],
  roomRe: /^[0-9a-f]{32}$/,
  roomPath: /^\/v1\/rooms\/([0-9a-f]{32})$/,
  route: /^\/v1\/rooms\/([0-9a-f]{32})\/(host|phone)$/,
  pskRe: /^[A-Za-z0-9_-]{43}$/,
  copy: {
    title: 'Relay',
    help: 'The relay only forwards sealed messages. It cannot read them.',
    placeholder: 'wss://relay.example',
    save: 'Save relay',
    clear: 'Remove',
    badAddress: 'Use a wss address. A ws address works only on this computer.',
    needsAddress: 'Add the relay address first.',
    pairButton: 'Show QR code (relay)',
    pairHelp: 'Scan with the IDX phone app, or paste the link in the web phone app (Settings). The relay is used only when home Wi-Fi and Tailscale do not answer.',
    /** Shown only when this phone has no secure random source (an app build from before the relay, or a browser without one). */
    phoneUnavailable: 'This phone cannot use the relay yet. Update the app, or pair on home Wi-Fi or Tailscale.',
    web: {
      title: 'Away from home',
      help: 'Paste the relay link the Mac shows. The relay only passes sealed messages on.',
      placeholder: 'idxr1:wss://…',
      pair: 'Pair through the relay',
      working: 'Pairing…',
      done: 'Paired through the relay',
      failed: 'Could not pair through the relay. Check the link, that the Mac is on and that the code is still open.',
      badLink: 'This is not a relay link from the Mac.',
      noRandom: 'This browser has no secure random source, so it cannot use the relay.',
      linked: 'Relay linked',
      remove: 'Remove relay',
    },
    via: 'Through the relay',
    unpairAll: 'Unpair all',
    unpairConfirm: 'Every phone is removed and must pair again. This cannot be undone.',
    keep: 'Keep phones',
    state: {
      off: 'Off',
      connecting: 'Connecting to the relay',
      waiting: 'Waiting for your phone',
      online: 'Phone connected through the relay',
      unreachable: "Can't reach the relay. Check the address and that the relay is running.",
    },
  },
} as const;

export type RelayRunState = keyof typeof PHONE_RELAY.copy.state;

const CODE = new RegExp(`^[${PHONE_REMOTE.pairing.alphabet}]{${PHONE_REMOTE.pairing.codeLength}}$`);

/** `ws://` is only for this computer. Anywhere else must be `wss://`. */
export function isRelayLoopback(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return h === 'localhost' || h === '127.0.0.1' || h === '::1';
}

/** A relay server base (`wss://relay.example` or `ws://127.0.0.1:port`). Empty and anything else are off. */
export function cleanRelayBase(address: string): string | null {
  let u: URL;
  try { u = new URL(address.trim()); } catch { return null; }
  if (u.username || u.password || u.search || u.hash || !u.hostname) return null;
  if (u.pathname !== '/' && u.pathname !== '') return null;
  if (u.protocol === 'wss:') return `wss://${u.host}`;
  if (u.protocol === 'ws:' && isRelayLoopback(u.hostname)) return `ws://${u.host}`;
  return null;
}

export interface RelayPairing {
  /** `wss://host/v1/rooms/<id>` with no role suffix. */
  socketUrl: string;
  /** What the phone stores: `relay+` plus `socketUrl`. */
  origin: string;
  roomId: string;
  code: string;
  /** Base64url, no padding. Stays in the QR fragment. */
  psk: string;
}

/** The QR text. Null when the base, room, code or secret is not usable. */
export function encodeRelayPairing(base: string, roomId: string, code: string, psk: string): string | null {
  const b = cleanRelayBase(base);
  const normalized = code.toUpperCase().replace(/[\s-]/g, '');
  if (!b || !PHONE_RELAY.roomRe.test(roomId) || !CODE.test(normalized) || !PHONE_RELAY.pskRe.test(psk)) return null;
  return `${PHONE_RELAY.scheme}${b}/v1/rooms/${roomId}#${normalized}.${psk}`;
}

/** The QR the Mac shows. The secret is the fragment after the dot. Anything else is not a relay pairing. */
export function parseRelayPairing(scanned: string): RelayPairing | null {
  if (!scanned.startsWith(PHONE_RELAY.scheme)) return null;
  const hash = scanned.indexOf('#');
  if (hash < 0) return null;
  const before = scanned.slice(PHONE_RELAY.scheme.length, hash);
  const frag = scanned.slice(hash + 1);
  const dot = frag.indexOf('.');
  if (dot < 0) return null;
  let code: string;
  try { code = decodeURIComponent(frag.slice(0, dot)).toUpperCase().replace(/[\s-]/g, ''); } catch { return null; }
  const psk = frag.slice(dot + 1);
  if (!CODE.test(code) || !PHONE_RELAY.pskRe.test(psk)) return null;
  let u: URL;
  try { u = new URL(before); } catch { return null; }
  const room = PHONE_RELAY.roomPath.exec(u.pathname);
  if (!room || u.username || u.password || u.search || u.hash) return null;
  if (u.protocol !== 'wss:' && !(u.protocol === 'ws:' && isRelayLoopback(u.hostname))) return null;
  const socketUrl = `${u.protocol}//${u.host}/v1/rooms/${room[1]}`;
  return { socketUrl, origin: `${PHONE_RELAY.originPrefix}${socketUrl}`, roomId: room[1]!, code, psk };
}

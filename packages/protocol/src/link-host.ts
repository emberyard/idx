import { z } from 'zod';

/**
 * IDX-1185 L3: host side of "Use anywhere". Words, limits and the relay envelope.
 * Cryptography stays in `@idx/link`. This module has none.
 */
export const LINK_HOST = {
  /** Stored host setting. Absent is off. L8 may also register this key; reading it here does not change the default. */
  settingKey: 'useAnywhere',
  /** One JSON-RPC message inside a Noise frame. Noise's own cap is 65,519 bytes of plaintext (D2). */
  maxRpcBytes: 65_519,
  guestTtlMs: 12 * 60 * 60 * 1000,
  /** Owner browser via the relay: a passkey in this window may Allow low or medium risk. High risk never. */
  passkeyFreshMs: 15 * 60 * 1000,
  stepUpFailures: 5,
  stepUpWindowMs: 10 * 60 * 1000,
  /** Relay token and the relay's challenge nonce. */
  secretBytes: 32,
  /** ECDSA signatures the Mac accepts: 64-byte compact through the longest DER form. */
  signatureBytesMin: 64,
  signatureBytesMax: 72,
  callsPerSecond: 20,
  burst: 60,
  /** Same close code the gateway uses when a device is removed. */
  closeRevoked: 4401,
  /** One relay message the Mac reads: a Noise frame (65,535 B, D2) as base64url plus the envelope. */
  relayMaxMessageBytes: 96 * 1024,
  /** Base64url length of the largest Noise frame (flag + 65,535 B). */
  frameB64Max: 87_382,
  /** Relay sessions (pairing and paired) the Mac holds at once. */
  maxSessions: 32,
  dialTimeoutMs: 15_000,
  /** Same cap as the RPC schema's `phoneName`. */
  maxDeviceName: 60,
  closeFailed: 4000,
  /**
   * Guest (borrowed browser) may only read. Writes, answers and Bypass are refused.
   * Commit, push, revert and pull-request writes are not in `PHONE_REMOTE.methods` at all.
   */
  guestMethods: [
    'host.ping', 'host.version', 'host.hello', 'profile.list', 'project.list', 'session.list', 'session.messages',
    'attention.list', 'safety.get', 'session.result', 'session.results', 'session.diff', 'account.usage', 'phone.usage',
    'labs.get', 'project.cards', 'session.search', 'search.status', 'pr.status', 'pr.checks', 'review.get',
    'pr.failureReport', 'snooze.list', 'phone.folders', 'phone.alerts.get',
  ] as const,
  copy: {
    unknownPhone: 'This phone is not paired with this Mac.',
    revoked: 'This phone was removed.',
    guestExpired: 'This guest link has expired.',
    guestWrite: 'A guest link can only look. It cannot change anything.',
    browserStepUp: 'A browser on the relay cannot allow this. Use the iPhone app, or this Mac.',
    stepUpRequired: 'This needs a Face ID confirmation from the paired iPhone.',
    stepUpFailed: 'That confirmation did not match this request.',
    stepUpLocked: 'Too many failed confirmations. Turn remote answers back on for this phone on the Mac.',
    passkeyStale: 'Confirm this browser again, then allow.',
    pairingExpired: 'That pairing code has expired. Show a new QR code.',
    pairingReused: 'That pairing code was already used.',
    pairingMismatch: 'The phone that answered is not the one in the QR handshake.',
    pairSheet: (name: string, kind: string, words: readonly string[]): string => `Pair '${name}' as ${kind}? ${words.join(' ')}`,
    pathRelay: 'the relay',
    faceId: 'Face ID',
    passkey: 'passkey',
    /** The relay path is not wired to the host's handlers yet: nothing is applied, and the phone is told so. */
    notWired: 'Use anywhere cannot do this yet. Use the Mac.',
    kind: { native: 'iPhone app', browser: 'browser', guest: 'guest (view only, 12 h)' } as const,
  },
} as const;

const b64url = z.string().regex(/^[A-Za-z0-9_-]+$/);

/** What the relay sends the Mac. Bodies are opaque Noise frames. */
export const RelayToMac = z.discriminatedUnion('type', [
  z.object({ type: z.literal('challenge'), nonce: b64url }),
  z.object({
    type: z.literal('frame'),
    from: z.string().min(1).max(128),
    kind: z.enum(['pair', 'device']),
    body: b64url.max(LINK_HOST.frameB64Max),
    ip: z.string().max(64).optional(),
  }),
  z.object({ type: z.literal('bye'), from: z.string().min(1).max(128) }),
]);
export type RelayToMac = z.infer<typeof RelayToMac>;

/** What the Mac sends the relay. `auth` answers the challenge. Frames stay opaque. */
export const MacToRelay = z.discriminatedUnion('type', [
  z.object({ type: z.literal('auth'), macId: z.string(), signature: b64url }),
  z.object({ type: z.literal('frame'), to: z.string().min(1).max(128), body: b64url }),
  z.object({ type: z.literal('drop'), to: z.string().min(1).max(128), code: z.number().int() }),
  z.object({ type: z.literal('route'), deviceId: z.string(), tokenHash: z.string() }),
  z.object({ type: z.literal('revoke'), deviceId: z.string() }),
  z.object({ type: z.literal('drop-all') }),
]);
export type MacToRelay = z.infer<typeof MacToRelay>;

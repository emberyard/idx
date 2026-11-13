/**
 * IDX-1185 L3: host side of "Use anywhere". Words, limits and the relay envelope.
 * Cryptography stays in `@idx/link`. This module has none.
 */
export const LINK_HOST = {
  /** Stored host setting. Absent is off. L8 may also register this key; reading it here does not change the default. */
  settingKey: 'useAnywhere',
  /** Labs switch that must be on before Settings offers Use anywhere. Ships off. */
  labId: 'phone.use-anywhere',
  /** Stored host setting: the relay's base address (`wss://…`). Absent = no dial. */
  relayUrlKey: 'relayUrl',
  /** What `link.setRelay` will store. An `https` address is kept as `wss` with the same rest. */
  maxRelayUrlChars: 2048,
  /** Pairing across QRs (§5.11): QRs shown and failed handshakes in this window, then a lockout. */
  pairWindowMs: 10 * 60 * 1000,
  qrPerWindow: 10,
  pairFailuresPerWindow: 6,
  pairLockMs: 15 * 60 * 1000,
  pairIdBytes: 8,
  /** A staged sheet waits this long for Pair. */
  sheetTtlMs: 2 * 60 * 1000,
  /** A signed control frame waits this long for the relay's ok. */
  controlTimeoutMs: 10_000,
  /** Reconnect backoff after the relay socket closes. */
  redialMinMs: 1_000,
  redialMaxMs: 30_000,
  /** Relay device ids (`services/relay` DEVICE_ID_RE is 1..64). */
  maxRelayIdChars: 64,
  /** JSON-RPC error code when the relay path cannot carry out a call. */
  notWiredCode: -32004,
  /** The one method the link answers itself: issue a Face ID challenge (host-issued, §D13/D14). */
  stepUpMethod: 'link.stepUp',
  /** Unanswered step-up challenges held per device. */
  maxOpenChallenges: 8,
  /** Requests held per phone socket while the host's loopback socket opens (shared pipeline). */
  pipelineQueue: 64,
  msPerSec: 1_000,
  /** How long the link waits for the desktop to unlock saved keys (the Keychain prompt). */
  keysUnlockMs: 60_000,
  /** One JSON-RPC message inside a Noise frame. Noise's own cap is 65,519 bytes of plaintext (D2). */
  maxRpcBytes: 65_519,
  /**
   * Second review (IDX-1185): the Mac's sends on its relay socket. The relay closes a socket that sends more than 100
   * messages in a 1 s window (`services/relay` MAX_FRAMES_PER_SEC). A token bucket of 40/s with a burst of 40 sends at
   * most 80 in any 1 s, whatever the chat does; messages that wait are packed into batches.
   */
  relaySendPerSec: 40,
  relaySendBurst: 40,
  /** Relay messages (control, handshake replies) held while the bucket is empty. More: the relay socket is reset. */
  relayOutMax: 256,
  /** Bytes queued for one relay phone. Over this, pushed events are shed (and counted); replies are never shed. */
  sessionQueueBytes: 2 * 1024 * 1024,
  /** A reply larger than one frame is split into `link.part` messages up to this size; larger is refused explicitly. */
  maxReplyBytes: 1024 * 1024,
  /** Bytes of the reply per part: base64url (4/3) plus the envelope stays under `maxRpcBytes`. */
  partBytes: 48_000,
  /** ceil(maxReplyBytes / partBytes). */
  maxParts: 22,
  partMethod: 'link.part',
  droppedMethod: 'link.dropped',
  tooLargeCode: -32005,
  /** Pending signed control frames. Each one fails after `controlTimeoutMs` from when it was asked for. */
  controlQueueMax: 16,
  /** The relay must authenticate the Mac this soon after the socket opens, or the Mac redials. */
  authTimeoutMs: 15_000,
  /** Ping on the relay socket; no pong by the next ping and the socket is dropped (half-open TCP). */
  pingMs: 30_000,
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
    keysLocked: 'The Mac keys for Use anywhere are locked. Unlock saved keys, then turn Use anywhere on again.',
    /** Paired relay phones exist but the Mac's keys are gone: never make new ones silently (that would orphan them). */
    keysMissing: 'The Mac keys for Use anywhere are missing, so paired phones cannot connect. Sign out everywhere, then pair again.',
    tooLarge: 'This is too large to send through the relay. Open it on the Mac.',
    relayTimeout: 'The relay did not answer in time.',
    clockSkew: "This Mac's clock is more than a minute off, so the relay refuses its changes. Set the date and time automatically.",
    notConnected: 'Not connected to the relay yet.',
    relayAddress: 'The relay address must be an https or wss address.',
    relayRefused: 'The relay refused this Mac.',
    pairLocked: 'Too many pairing tries. Wait 15 minutes.',
    stepUpUnknown: 'That request is no longer waiting.',
    stepUpNotNeeded: 'This one does not need Face ID. Allow it as usual.',
    /** The text a Bypass step-up signs and the phone shows. */
    bypassLine: (title: string): string => `Switch '${title}' to Bypass`,
    kind: { native: 'iPhone app', browser: 'browser', guest: 'guest (view only, 12 h)' } as const,
  },
} as const;

/**
 * An address Settings may store for the relay. Empty clears it. `https` and `wss` only, no user or password,
 * at most `maxRelayUrlChars`. Anything else is refused. The stored form of `https` is `wss` (same rest).
 */
export function canonicalRelayAddress(raw: string): string | null {
  const url = raw.trim();
  if (url.length > LINK_HOST.maxRelayUrlChars) return null;
  if (url === '') return '';
  let parsed: URL;
  try { parsed = new URL(url); } catch { return null; }
  if (parsed.username !== '' || parsed.password !== '') return null;
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'wss:') return null;
  if (parsed.hostname.length === 0) return null;
  return parsed.protocol === 'https:' ? `wss:${url.slice('https:'.length)}` : url;
}

/** A log line for a saved or cleared relay address. The address itself is never in it. */
export function relayAddressLogLine(stored: string): string {
  if (stored === '') return 'Use anywhere relay address cleared';
  let host = 'unknown host';
  try { host = new URL(stored).hostname || host; } catch { /* keep the placeholder */ }
  return `Use anywhere relay address saved (${host})`;
}

/**
 * Every relay limit from REMOTE-ACCESS-SPEC §5.3 and §5.11.
 * Names are the contract the tests pin. Do not inline the numbers elsewhere.
 */

/** One Mac socket per Durable Object. */
export const MAX_MAC_SOCKETS = 1;

/** Device sockets open at once on one Mac. */
export const MAX_DEVICE_SOCKETS = 10;

/** Device records (token hashes) the Mac may register. Same cap as today's phone store. */
export const MAX_DEVICES = 10;

/** Inbound frames allowed on one socket in one window. */
export const MAX_FRAMES_PER_SEC = 100;

/** Length of the frame window. */
export const FRAME_WINDOW_MS = 1_000;

/** Upgrade attempts from one IP to one Mac in one window. */
export const MAX_CONNECTS_PER_IP_PER_MIN = 30;

/** Length of the connect window. */
export const CONNECT_WINDOW_MS = 60_000;

/** A JSON frame, measured as UTF-8 bytes, may not be larger than this. */
export const MAX_FRAME_BYTES = 1_048_576;

/** Connection-IP rows older than this are deleted. */
export const IP_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

/** Cap on stored IP rows so a scan cannot grow the object without bound. */
export const MAX_IP_RECORDS = 1_000;

/** How far a signed control timestamp may sit from the relay clock. */
export const CONTROL_SKEW_MS = 60_000;

/** A pairing ticket (`pair-…`) is only valid this long. A crash cannot leave it forever. Matches the QR lifetime (5 minutes). */
export const PAIR_TICKET_MS = 5 * 60 * 1000;

/**
 * A device socket with no `Authorization` header stays unauthenticated until a
 * first-message `{type:'auth'}` frame. It counts toward `MAX_DEVICE_SOCKETS`.
 * It closes when `now - openedAt` reaches this. Flood limits apply from the first byte.
 */
export const DEVICE_AUTH_MS = 5_000;

/** Device ids the Mac uses only while a QR is on screen. */
export const PAIR_ID_PREFIX = 'pair-';

/** macId shape from §5.2: base32(SHA-256(mac static pub)) first 32 characters. */
export const MAC_ID_RE = /^[a-z2-7]{32}$/;

/** deviceId the Mac puts in a control frame. */
export const DEVICE_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** Lower-case hex SHA-256. */
export const TOKEN_HASH_RE = /^[0-9a-f]{64}$/;

import { createECDH, createCipheriv, createHash, createPrivateKey, hkdfSync, randomBytes, sign, type KeyObject } from 'node:crypto';
import { PHONE_REMOTE, UNITS } from '@idx/protocol/config';
import type { PhonePushSubscription } from '@idx/protocol/schemas';

/**
 * IDX-624 S2: Web Push with no third-party code, on node:crypto only.
 *  - RFC 8292 VAPID: an ES256 JWT (aud = the push service origin, exp <= 24 h, sub = a URL or mailto) in
 *    `Authorization: vapid t=<jwt>, k=<public key>`.
 *  - RFC 8291 message encryption with RFC 8188 `aes128gcm`: one record, an ephemeral P-256 key per message, so the push
 *    service (Apple, Google) sees only ciphertext; only the phone holding the subscription's private key can read it.
 * Read 27 Oct 2026 against Apple's "Sending web push notifications in web apps and browsers" (TTL required, 4 KB max, 403 reasons).
 */

const P = PHONE_REMOTE.push;
const K = P.crypto;

/** A push service accepted it (2xx). */
export const accepted = (status: number): boolean => status >= P.accepted.min && status <= P.accepted.max;

export const b64url = (b: Buffer | Uint8Array): string => Buffer.from(b).toString('base64url');
export const fromB64url = (s: string): Buffer => Buffer.from(s, 'base64url');

export interface VapidKeys { publicKey: string; privateKey: string }

/** A new P-256 key pair: public = 65-byte uncompressed point, private = 32-byte scalar, both base64url. */
export function generateVapidKeys(): VapidKeys {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return { publicKey: b64url(ecdh.getPublicKey()), privateKey: b64url(ecdh.getPrivateKey()) };
}

export function vapidKeysValid(k: VapidKeys): boolean {
  try {
    const pub = fromB64url(k.publicKey);
    const ecdh = createECDH('prime256v1');
    ecdh.setPrivateKey(fromB64url(k.privateKey));
    return pub.length === K.pointBytes && ecdh.getPublicKey().equals(pub);
  } catch {
    return false;
  }
}

function signingKey(k: VapidKeys): KeyObject {
  const pub = fromB64url(k.publicKey);
  return createPrivateKey({
    format: 'jwk',
    key: { kty: 'EC', crv: 'P-256', d: k.privateKey, x: b64url(pub.subarray(1, 1 + K.coordBytes)), y: b64url(pub.subarray(1 + K.coordBytes, K.pointBytes)) },
  });
}

/** The push service origin a JWT is for (its `aud`). */
export const audienceOf = (endpoint: string): string => new URL(endpoint).origin;

/** RFC 8292 JWT, signed ES256 (raw r||s, as JWS wants). */
export function vapidJwt(k: VapidKeys, audience: string, subject: string, nowMs: number): string {
  const header = b64url(Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64url(Buffer.from(JSON.stringify({ aud: audience, exp: Math.floor(nowMs / UNITS.secondMs) + P.jwtTtlSec, sub: subject })));
  const data = `${header}.${claims}`;
  const sig = sign('sha256', Buffer.from(data), { key: signingKey(k), dsaEncoding: 'ieee-p1363' });
  return `${data}.${b64url(sig)}`;
}

/** RFC 8291 §3.4 + RFC 8188: the whole request body for one message (header block + one encrypted record). */
export function encryptPayload(sub: Pick<PhonePushSubscription, 'keys'>, plaintext: Buffer, salt: Buffer = randomBytes(K.saltBytes)): Buffer {
  const uaPublic = fromB64url(sub.keys.p256dh);
  const authSecret = fromB64url(sub.keys.auth);
  if (uaPublic.length !== K.pointBytes || uaPublic[0] !== 0x04) throw new Error('bad p256dh');
  if (authSecret.length !== K.authBytes) throw new Error('bad auth');
  if (plaintext.length > P.maxPayloadBytes) throw new Error('payload too large');
  const as = createECDH('prime256v1');
  const asPublic = as.generateKeys();
  const ecdhSecret = as.computeSecret(uaPublic);
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]);
  const ikm = Buffer.from(hkdfSync('sha256', ecdhSecret, authSecret, keyInfo, K.ikmBytes));
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), K.cekBytes));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), K.nonceBytes));
  const cipher = createCipheriv('aes-128-gcm', cek, nonce);
  // One record: the text, then the 0x02 delimiter that marks the last record (no padding).
  const body = Buffer.concat([cipher.update(Buffer.concat([plaintext, Buffer.from([0x02])])), cipher.final(), cipher.getAuthTag()]);
  const rs = Buffer.alloc(4);
  rs.writeUInt32BE(P.recordSize);
  return Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic, body]);
}

/** Only a known push service over https (or the test-only origin), so a phone cannot make the Mac call an arbitrary URL. */
export function endpointAllowed(endpoint: string, testOrigin?: string | undefined): boolean {
  let u: URL;
  try { u = new URL(endpoint); } catch { return false; }
  if (testOrigin && u.origin === testOrigin) return true;
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) return false;
  const host = u.hostname.toLowerCase();
  return P.endpointHosts.some((h) => (h.startsWith('.') ? host.endsWith(h) && host.length > h.length : host === h));
}

/** RFC 8030 Topic: at most 32 base64url characters; a newer alert for the same chat replaces one not yet delivered. */
export const topicFor = (key: string): string => createHash('sha256').update(key).digest('base64url').slice(0, K.topicChars);

export interface PushRequest { url: string; headers: Record<string, string>; body: Buffer }
export interface PushResponse { status: number; body: string; /** Stored, not handed to a push service. Do not mark the phone as failed. */ deferred?: boolean }
export type PushTransport = (req: PushRequest) => Promise<PushResponse>;

/** The real transport: one HTTPS POST (Node's fetch), with a time limit. */
export const fetchTransport: PushTransport = async (req) => {
  const res = await fetch(req.url, { method: 'POST', headers: req.headers, body: new Uint8Array(req.body), signal: AbortSignal.timeout(P.sendTimeoutMs), redirect: 'error' });
  const body = await res.text().catch(() => '');
  return { status: res.status, body: body.slice(0, P.errorBodyChars) };
};

/** Builds the request for one alert. JWTs are reused per push service for `jwtReuseMs` (Apple asks for at most one new JWT an hour). */
export class PushSender {
  private readonly jwts = new Map<string, { jwt: string; at: number }>();

  constructor(private readonly keys: VapidKeys, private readonly now: () => number) {}

  build(sub: PhonePushSubscription, subject: string, payload: object, opts: { urgency: string; topic: string }): PushRequest {
    const aud = audienceOf(sub.endpoint);
    const key = `${aud}\n${subject}`;
    let cached = this.jwts.get(key);
    if (!cached || this.now() - cached.at > P.jwtReuseMs) {
      cached = { jwt: vapidJwt(this.keys, aud, subject, this.now()), at: this.now() };
      this.jwts.set(key, cached);
    }
    return {
      url: sub.endpoint,
      headers: {
        Authorization: `vapid t=${cached.jwt}, k=${this.keys.publicKey}`,
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        TTL: String(P.ttlSec),
        Urgency: opts.urgency,
        Topic: opts.topic,
      },
      body: encryptPayload(sub, Buffer.from(JSON.stringify(payload), 'utf8')),
    };
  }
}

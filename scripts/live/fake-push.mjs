// IDX-624 S2: a FAKE Web Push service for tests (unit tests and live:phone). No request ever goes to Apple, Google or anyone else.
// It plays the phone's side too: it holds the subscription's private key, so it checks what a real push service checks
// (RFC 8292 VAPID JWT signature, audience, expiry, subject; TTL; Content-Encoding aes128gcm; size) and then decrypts the
// RFC 8291 body the way the phone would. Anything of the wrong shape is refused with 400 and the reason.
import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify } from 'node:crypto';
import { createServer } from 'node:http';

const b64url = (b) => Buffer.from(b).toString('base64url');
const fromB64url = (s) => Buffer.from(s, 'base64url');
const URGENCY = new Set(['very-low', 'low', 'normal', 'high']);
const MAX_BODY = 4096;

/** A phone's push keys: a P-256 key pair and a 16-byte auth secret. */
export function makeReceiver() {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const authSecret = randomBytes(16);
  return { ecdh, authSecret, p256dh: b64url(ecdh.getPublicKey()), auth: b64url(authSecret) };
}

/** What `PushSubscription.toJSON()` gives on a phone. */
export const subscriptionFor = (receiver, endpoint) => ({ endpoint, expirationTime: null, keys: { p256dh: receiver.p256dh, auth: receiver.auth } });

function verifyJwt(jwt, k) {
  const [h, c, s] = jwt.split('.');
  const header = JSON.parse(fromB64url(h).toString('utf8'));
  if (header.alg !== 'ES256' || header.typ !== 'JWT') return { problem: 'jwt header' };
  const pub = fromB64url(k);
  if (pub.length !== 65 || pub[0] !== 4) return { problem: 'vapid public key' };
  const key = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: b64url(pub.subarray(1, 33)), y: b64url(pub.subarray(33)) } });
  if (!verify('sha256', Buffer.from(`${h}.${c}`), { key, dsaEncoding: 'ieee-p1363' }, fromB64url(s))) return { problem: 'jwt signature' };
  return { claims: JSON.parse(fromB64url(c).toString('utf8')) };
}

/** RFC 8291 + RFC 8188 decryption, as the phone does it. */
function decrypt(body, receiver) {
  if (body.length < 21) return { problem: 'body too short' };
  const salt = body.subarray(0, 16);
  const rs = body.readUInt32BE(16);
  const idlen = body[20];
  const asPublic = body.subarray(21, 21 + idlen);
  if (idlen !== 65 || rs < 18) return { problem: 'aes128gcm header' };
  const ct = body.subarray(21 + idlen);
  const uaPublic = receiver.ecdh.getPublicKey();
  const secret = receiver.ecdh.computeSecret(asPublic);
  const ikm = Buffer.from(hkdfSync('sha256', secret, receiver.authSecret, Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]), 32));
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  try {
    const d = createDecipheriv('aes-128-gcm', cek, nonce);
    d.setAuthTag(ct.subarray(ct.length - 16));
    const plain = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
    let end = plain.length - 1;
    while (end >= 0 && plain[end] === 0) end -= 1;
    if (plain[end] !== 2) return { problem: 'record delimiter' };
    return { text: plain.subarray(0, end).toString('utf8') };
  } catch {
    return { problem: 'decrypt' };
  }
}

/**
 * Checks one push request ({ url, headers, body }) against the subscription's receiver. Returns { ok: true, payload, claims } or
 * { ok: false, problem }.
 */
export function checkPush(req, receiver, nowMs = Date.now()) {
  const h = Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k.toLowerCase(), String(v)]));
  const auth = /^vapid t=([\w-]+\.[\w-]+\.[\w-]+), k=([\w-]+)$/.exec(h.authorization ?? '');
  if (!auth) return { ok: false, problem: 'authorization header' };
  const jwt = verifyJwt(auth[1], auth[2]);
  if (!jwt.claims) return { ok: false, problem: jwt.problem };
  const { aud, exp, sub } = jwt.claims;
  if (aud !== new URL(req.url).origin) return { ok: false, problem: 'jwt aud' };
  const now = Math.floor(nowMs / 1000);
  if (typeof exp !== 'number' || exp <= now || exp > now + 24 * 3600) return { ok: false, problem: 'jwt exp' };
  if (typeof sub !== 'string' || !/^(mailto:[^\s<>]+@[^\s<>]+|https?:\/\/\S+)$/.test(sub)) return { ok: false, problem: 'jwt sub' };
  if (!/^\d+$/.test(h.ttl ?? '')) return { ok: false, problem: 'ttl' };
  if (h['content-encoding'] !== 'aes128gcm') return { ok: false, problem: 'content-encoding' };
  if (h.urgency !== undefined && !URGENCY.has(h.urgency)) return { ok: false, problem: 'urgency' };
  if (h.topic !== undefined && !/^[A-Za-z0-9_-]{1,32}$/.test(h.topic)) return { ok: false, problem: 'topic' };
  const body = Buffer.from(req.body);
  if (body.length > MAX_BODY) return { ok: false, problem: 'too large' };
  const plain = decrypt(body, receiver);
  if (plain.text === undefined) return { ok: false, problem: plain.problem };
  let payload;
  try { payload = JSON.parse(plain.text); } catch { return { ok: false, problem: 'payload json' }; }
  return { ok: true, payload, claims: jwt.claims, headers: h };
}

/**
 * A fake push service on 127.0.0.1 (random port). `endpoint(name)` makes a subscription URL; every accepted push is in `pushes`.
 * `answer(status)` makes the next pushes get that status (e.g. 410 = the phone dropped the subscription).
 */
export async function startFakePush(receiver) {
  const pushes = [];
  const refused = [];
  let status = 201;
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      if (req.method !== 'POST' || !req.url.startsWith('/push/')) { res.statusCode = 404; return res.end(); }
      const url = `http://127.0.0.1:${server.address().port}${req.url}`;
      const r = checkPush({ url, headers: req.headers, body: Buffer.concat(chunks) }, receiver);
      if (!r.ok) { refused.push(r.problem); res.statusCode = 400; return res.end(JSON.stringify({ reason: r.problem })); }
      pushes.push({ path: req.url, payload: r.payload, claims: r.claims, headers: r.headers });
      res.statusCode = status;
      res.end();
    });
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const origin = `http://127.0.0.1:${server.address().port}`;
  return {
    origin, pushes, refused,
    endpoint: (name) => `${origin}/push/${name}`,
    answer: (s) => { status = s; },
    close: () => new Promise((ok) => server.close(() => ok())),
  };
}

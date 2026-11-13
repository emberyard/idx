import { createSign, createPrivateKey } from 'node:crypto';
import http2 from 'node:http2';
import type { SealedSecrets } from './link-keys.js';
import { openXChaCha, sealXChaCha } from './apns-crypt.js';
import { b64urlDecode, b64urlEncode } from './b64url.js';
import type { ChannelAlert, PushChannel } from './push-channels.js';
import type { PushResponse } from './web-push.js';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { LINK_HOST } from '@idx/protocol';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';

const A = PHONE_REMOTE.push.apns;

/** What Apple is allowed to see. The command stays inside `enc`. */
export const APNS_GENERIC = { title: 'IDX', body: 'A chat needs you' } as const;
export const APNS_CATEGORY = 'IDX_APPROVAL';
export const APNS_TOPIC = 'dev.emberyard.idx.phone';
/** Spec §5.7: the notification expires 10 minutes after it is sent. A Deny after that is stale. */
export const APNS_EXPIRE_SEC = A.expireSec;
/** Apple asks for a fresh JWT every 20 to 60 minutes. */
export const APNS_JWT_REFRESH_MS = A.jwtRefreshMs;
export const APNS_MAX_BYTES = A.maxBytes;
export const APNS_PREVIEW_CHARS = A.previewChars;
export const APNS_HOST = 'api.push.apple.com';

const TOKEN = /^[0-9a-f]{64,200}$/i;

export interface ApnsTarget {
  token: string;
  deviceId: string;
}

/** Fields that travel only inside the ciphertext. */
export interface ApnsSecret {
  project: string;
  chat: string;
  commandPreview: string;
  permissionId: string;
  risk: string;
  ts: number;
  sessionId?: string | undefined;
  /** True only when the stored setting says the lock screen may show the command. */
  showCommand?: boolean | undefined;
}

export interface ApnsTransportRequest {
  url: string;
  headers: Record<string, string>;
  body: Buffer;
}

export interface ApnsTransport {
  send(req: ApnsTransportRequest): Promise<{ status: number; body: string }>;
}

export interface ApnsDeps {
  secrets: Pick<SealedSecrets, 'whenUnlocked' | 'read'>;
  /** Settings row that holds the secret-store ref of the `.p8` material. Null = no key saved. */
  authRef: () => string | null;
  /** Settings row that holds the secret-store ref of this device's push key. */
  pushRef: (deviceId: string) => string | null;
  /** Everything stays off unless Use anywhere is on. */
  useAnywhere: () => boolean;
  now: () => number;
  /** Tests pass a fake. Production passes `http2ApnsTransport`. Absent = do not dial. */
  transport?: ApnsTransport | undefined;
  topic?: string | undefined;
}

interface AuthMaterial { p8: string; keyId: string; teamId: string }

const OFF: PushResponse = { status: 0, body: 'use-anywhere-off', deferred: true };

/** A lock-screen Deny is refused when Use anywhere is off, the request is gone, or the push has expired. */
export function hostAcceptLockScreenDeny(input: { now: number; ts: number; open: boolean; useAnywhere: boolean }): { ok: true } | { ok: false; reason: 'off' | 'expired' | 'closed' } {
  if (!input.useAnywhere) return { ok: false, reason: 'off' };
  if (!input.open) return { ok: false, reason: 'closed' };
  if (input.now > input.ts + APNS_EXPIRE_SEC * LINK_HOST.msPerSec) return { ok: false, reason: 'expired' };
  return { ok: true };
}

function derToJose(der: Buffer): Buffer {
  // DER SEQUENCE { INTEGER r, INTEGER s } → raw 32 || 32.
  let o = 2;
  if (der[o] !== 0x02) throw new Error('bad signature');
  const rLen = der[o + 1] ?? 0;
  let r = der.subarray(o + 2, o + 2 + rLen);
  o = o + 2 + rLen;
  if (der[o] !== 0x02) throw new Error('bad signature');
  const sLen = der[o + 1] ?? 0;
  let s = der.subarray(o + 2, o + 2 + sLen);
  if (r[0] === 0) r = r.subarray(1);
  if (s[0] === 0) s = s.subarray(1);
  if (r.length > A.joseBytes || s.length > A.joseBytes) throw new Error('bad signature');
  return Buffer.concat([Buffer.alloc(A.joseBytes - r.length), r, Buffer.alloc(A.joseBytes - s.length), s]);
}

export function apnsJwt(auth: AuthMaterial, nowMs: number): string {
  const head = b64urlEncode(Buffer.from(JSON.stringify({ alg: 'ES256', kid: auth.keyId })));
  const body = b64urlEncode(Buffer.from(JSON.stringify({ iss: auth.teamId, iat: Math.floor(nowMs / LINK_HOST.msPerSec) })));
  const input = `${head}.${body}`;
  const key = createPrivateKey({ key: auth.p8, format: 'pem' });
  const signer = createSign('SHA256');
  signer.update(input);
  const raw = derToJose(signer.sign(key));
  return `${input}.${b64urlEncode(raw)}`;
}

function readAuth(secrets: ApnsDeps['secrets'], ref: string): AuthMaterial {
  const parsed = JSON.parse(secrets.read(ref)) as { v?: unknown; p8?: unknown; keyId?: unknown; teamId?: unknown };
  if (parsed.v !== 1 || typeof parsed.p8 !== 'string' || typeof parsed.keyId !== 'string' || typeof parsed.teamId !== 'string') {
    throw new Error('APNs key is unreadable');
  }
  return { p8: parsed.p8, keyId: parsed.keyId, teamId: parsed.teamId };
}

function readPushKey(secrets: ApnsDeps['secrets'], ref: string): Uint8Array {
  const parsed = JSON.parse(secrets.read(ref)) as { v?: unknown; k?: unknown };
  if (parsed.v !== 1 || typeof parsed.k !== 'string') throw new Error('push key is unreadable');
  const key = b64urlDecode(parsed.k);
  if (key.length !== A.keyBytes) throw new Error('push key is unreadable');
  return key;
}

/** The JSON body posted to APNs. `enc` is the only place the command preview exists. */
export function buildApnsBody(secret: ApnsSecret, pushKey: Uint8Array): Buffer {
  const preview = secret.commandPreview.slice(0, APNS_PREVIEW_CHARS);
  const inner = JSON.stringify({
    project: secret.project,
    chat: secret.chat,
    commandPreview: preview,
    permissionId: secret.permissionId,
    risk: secret.risk,
    ts: secret.ts,
    ...(secret.sessionId ? { sessionId: secret.sessionId } : {}),
    ...(secret.showCommand === true ? { showCommand: true } : {}),
  });
  const enc = b64urlEncode(sealXChaCha(pushKey, Buffer.from(inner, 'utf8')));
  const body = JSON.stringify({
    aps: {
      alert: { title: APNS_GENERIC.title, body: APNS_GENERIC.body },
      'mutable-content': 1,
      category: APNS_CATEGORY,
      'interruption-level': 'time-sensitive',
    },
    enc,
    route: { permissionId: secret.permissionId, ...(secret.sessionId ? { sessionId: secret.sessionId } : {}) },
  });
  return Buffer.from(body, 'utf8');
}

/** What the notification service extension shows. A wrong key stays on the generic text. */
export function decryptApnsPayload(enc: string, pushKey: Uint8Array): { title: string; body: string; permissionId: string; sessionId?: string; ts: number; commandPreview: string } | null {
  let packed: Uint8Array;
  try { packed = b64urlDecode(enc); } catch { return null; }
  const opened = openXChaCha(pushKey, packed);
  if (!opened) return null;
  try {
    const o = JSON.parse(opened.toString('utf8')) as { project?: unknown; chat?: unknown; commandPreview?: unknown; permissionId?: unknown; ts?: unknown; sessionId?: unknown; risk?: unknown; showCommand?: unknown };
    if (typeof o.project !== 'string' || typeof o.chat !== 'string' || typeof o.permissionId !== 'string' || typeof o.ts !== 'number') return null;
    const preview = typeof o.commandPreview === 'string' ? o.commandPreview : '';
    const shown = preview.length > APNS_PREVIEW_CHARS ? preview.slice(0, APNS_PREVIEW_CHARS) : preview;
    const risk = typeof o.risk === 'string' ? o.risk : '';
    return {
      title: o.project,
      body: o.showCommand === true ? (shown ? `${o.chat}: ${shown}` : o.chat) : risk,
      permissionId: o.permissionId,
      ts: o.ts,
      commandPreview: preview,
      ...(typeof o.sessionId === 'string' ? { sessionId: o.sessionId } : {}),
    };
  } catch {
    return null;
  }
}

/**
 * HTTP/2 POST to Apple. Unit tests never use this: they pass a fake transport.
 * The caller must not invoke it unless Use anywhere is on and a key is saved.
 */
export function http2ApnsTransport(timeoutMs = PHONE_REMOTE.push.sendTimeoutMs): ApnsTransport {
  return {
    send(req) {
      const url = new URL(req.url);
      if (url.hostname !== APNS_HOST && url.hostname !== 'api.sandbox.push.apple.com') {
        return Promise.reject(new Error('APNs host refused'));
      }
      return new Promise((resolve, reject) => {
        const client = http2.connect(`https://${url.hostname}`);
        const timer = setTimeout(() => { client.destroy(); reject(new Error('APNs timed out')); }, timeoutMs);
        client.on('error', (err) => { clearTimeout(timer); reject(err); });
        const sent = client.request({ ':method': 'POST', ':path': url.pathname, ...req.headers });
        const chunks: Buffer[] = [];
        let status = 0;
        sent.on('response', (h) => { status = Number(h[':status'] ?? 0); });
        sent.on('data', (c: Buffer) => chunks.push(c));
        sent.on('end', () => { clearTimeout(timer); client.close(); resolve({ status, body: Buffer.concat(chunks).toString('utf8') }); });
        sent.on('error', (err) => { clearTimeout(timer); client.destroy(); reject(err); });
        sent.end(req.body);
      });
    },
  };
}

/**
 * IDX-1185 L5: the Mac sends lock-screen alerts straight to APNs.
 * The `.p8` and the per-device push key are read from the secret store (Keychain-held data key). Tests pass a fake store.
 */
export class ApnsChannel implements PushChannel<ApnsTarget> {
  readonly id = 'apns' as const;
  private jwt: { token: string; at: number } | null = null;

  constructor(private readonly deps: ApnsDeps) {}

  accept(raw: unknown): ApnsTarget {
    const o = raw as { token?: unknown; deviceId?: unknown } | null;
    if (!o || typeof o.token !== 'string' || !TOKEN.test(o.token) || typeof o.deviceId !== 'string' || o.deviceId.length === 0) {
      throw new RpcError(RpcErrorCode.Forbidden, 'That is not an iPhone push token from this app.');
    }
    return { token: o.token.toLowerCase(), deviceId: o.deviceId };
  }

  read(stored: unknown): ApnsTarget | null {
    const s = stored as Partial<ApnsTarget> | null;
    return s && typeof s.token === 'string' && TOKEN.test(s.token) && typeof s.deviceId === 'string' ? { token: s.token.toLowerCase(), deviceId: s.deviceId } : null;
  }

  key(t: ApnsTarget): string { return t.token; }
  label(): string { return 'iphone'; }

  async send(target: ApnsTarget, _alert: ChannelAlert, opts: { urgency: string; apns?: ApnsSecret | undefined }): Promise<PushResponse> {
    if (!this.deps.useAnywhere()) return OFF;
    const secret = opts.apns;
    if (!secret) return { status: 0, body: 'no-approval', deferred: true };
    const transport = this.deps.transport;
    if (!transport) return { status: 0, body: 'no-transport', deferred: true };
    await this.deps.secrets.whenUnlocked(A.unlockMs);
    const authRef = this.deps.authRef();
    const pushRef = this.deps.pushRef(target.deviceId);
    if (!authRef || !pushRef) return { status: 0, body: 'no-key', deferred: true };
    const auth = readAuth(this.deps.secrets, authRef);
    const pushKey = readPushKey(this.deps.secrets, pushRef);
    const body = buildApnsBody(secret, pushKey);
    if (body.length > APNS_MAX_BYTES) return { status: 0, body: 'too-large', deferred: true };
    const now = this.deps.now();
    if (!this.jwt || now - this.jwt.at >= APNS_JWT_REFRESH_MS) this.jwt = { token: apnsJwt(auth, now), at: now };
    const topic = this.deps.topic ?? APNS_TOPIC;
    const res = await transport.send({
      url: `https://${APNS_HOST}/3/device/${target.token}`,
      headers: {
        authorization: `bearer ${this.jwt.token}`,
        'apns-topic': topic,
        'apns-push-type': 'alert',
        'apns-priority': '10',
        'apns-collapse-id': secret.permissionId,
        'apns-expiration': String(Math.floor(now / LINK_HOST.msPerSec) + APNS_EXPIRE_SEC),
      },
      body,
    });
    return { status: res.status, body: res.body.slice(0, PHONE_REMOTE.push.errorBodyChars) };
  }
}

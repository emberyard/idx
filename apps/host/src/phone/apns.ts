import { sign } from 'node:crypto';
import { connect, constants, type ClientHttp2Session } from 'node:http2';
import { PHONE_REMOTE, UNITS } from '@idx/protocol/config';
import { PHONE_APNS } from '@idx/protocol/config-phone-alerts';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import { PhoneApnsSubscription } from '@idx/protocol/schemas';
import type { ApnsSigner } from './apns-key.js';
import type { ChannelAlert, NativeAlert, PushChannel } from './push-channels.js';
import { b64url, type PushResponse } from './web-push.js';

const P = PHONE_REMOTE.push;
const A = PHONE_APNS;

export interface ApnsRequest { origin: string; path: string; headers: Record<string, string>; body: string }
export type ApnsTransport = (req: ApnsRequest) => Promise<PushResponse>;

/** Apple's provider token: an ES256 JWT with the Key ID in the header and the Team ID as its issuer. */
export function apnsJwt(s: ApnsSigner, nowMs: number): string {
  const part = (v: object): string => b64url(Buffer.from(JSON.stringify(v)));
  const data = `${part({ alg: 'ES256', kid: s.keyId })}.${part({ iss: s.teamId, iat: Math.floor(nowMs / UNITS.secondMs) })}`;
  return `${data}.${b64url(sign('sha256', Buffer.from(data), { key: s.key, dsaEncoding: 'ieee-p1363' }))}`;
}

/** One HTTP/2 connection per Apple service, kept while alerts go out and closed after a quiet while. It never keeps the host running. */
export class ApnsConnections {
  private readonly open = new Map<string, ClientHttp2Session>();

  readonly send: ApnsTransport = (req) => new Promise((resolve, reject) => {
    const stream = this.session(req.origin).request({ ':method': 'POST', ':path': req.path, ...req.headers });
    let status = 0;
    let body = '';
    const timer = setTimeout(() => { stream.close(constants.NGHTTP2_CANCEL); reject(new Error('Apple did not answer in time')); }, P.sendTimeoutMs);
    stream.setEncoding('utf8');
    stream.on('response', (h) => { status = Number(h[':status'] ?? 0); });
    stream.on('data', (chunk: string) => { if (body.length < P.errorBodyChars) body += chunk; });
    stream.on('error', (err) => { clearTimeout(timer); reject(err); });
    stream.on('close', () => { clearTimeout(timer); if (status > 0) resolve({ status, body: body.slice(0, P.errorBodyChars) }); else reject(new Error('Apple closed the connection')); });
    stream.end(req.body);
  });

  close(): void {
    for (const s of this.open.values()) s.close();
    this.open.clear();
  }

  private session(origin: string): ClientHttp2Session {
    const have = this.open.get(origin);
    if (have && !have.closed && !have.destroyed) return have;
    const s = connect(origin);
    const drop = (): void => { if (this.open.get(origin) === s) this.open.delete(origin); };
    s.on('error', drop);
    s.on('goaway', drop);
    s.on('close', drop);
    s.setTimeout(A.idleMs, () => { drop(); s.close(); });
    s.unref();
    this.open.set(origin, s);
    return s;
  }
}

export interface ApnsTarget { token: string; topic: string; env: 'sandbox' | 'production' }

/**
 * Ticket 1899: alerts to the iPhone app, sent by this Mac straight to Apple with the person's own key. Apple sees the same three things a
 * browser alert shows (project, chat name, state) plus the chat's and the request's ids; never message text, a command or a path.
 * Without a key every send is `deferred`: nothing leaves the Mac and the phone is not marked as failing.
 */
export class ApnsChannel implements PushChannel<ApnsTarget> {
  readonly id = A.channel;
  private token: { jwt: string; at: number } | null = null;

  constructor(private readonly o: { signer: () => Promise<ApnsSigner | null>; now: () => number; transport: ApnsTransport }) {}

  /** The key changed: the next alert signs with the new one. */
  reset(): void {
    this.token = null;
  }

  accept(raw: unknown): ApnsTarget {
    const t = this.read(raw);
    if (!t) throw new RpcError(RpcErrorCode.Forbidden, A.copy.badTarget);
    return t;
  }

  read(stored: unknown): ApnsTarget | null {
    const t = PhoneApnsSubscription.safeParse(stored);
    return t.success ? { token: t.data.token, topic: t.data.topic, env: t.data.env } : null;
  }

  key(t: ApnsTarget): string {
    return `${t.env}:${t.topic}:${t.token}`;
  }

  label(t: ApnsTarget): string {
    return `iphone ${t.env}`;
  }

  async send(t: ApnsTarget, alert: ChannelAlert, _opts: { urgency: string }, native?: NativeAlert): Promise<PushResponse> {
    const first = await this.post(t, alert, native);
    if (!A.staleTokenReasons.some((r) => first.body.includes(r))) return first;
    this.token = null;
    return this.post(t, alert, native);
  }

  private async post(t: ApnsTarget, alert: ChannelAlert, native: NativeAlert | undefined): Promise<PushResponse> {
    const jwt = await this.jwt();
    if (!jwt) return { status: 0, body: 'deferred', deferred: true };
    const body = apnsPayload(alert, native);
    if (Buffer.byteLength(body) > A.maxPayloadBytes) throw new Error('payload too large');
    return this.o.transport({
      origin: A.origins[t.env],
      path: `/3/device/${t.token}`,
      headers: {
        authorization: `bearer ${jwt}`,
        'apns-topic': t.topic,
        'apns-push-type': 'alert',
        'apns-priority': A.priority,
        'apns-expiration': String(Math.floor(this.o.now() / UNITS.secondMs) + P.ttlSec),
        // A newer alert for the same chat takes the older one's place, as in a browser.
        'apns-collapse-id': alert.tag.slice(0, A.collapseChars),
      },
      body,
    });
  }

  private async jwt(): Promise<string | null> {
    const now = this.o.now();
    if (this.token && now - this.token.at < A.jwtReuseMs) return this.token.jwt;
    const s = await this.o.signer();
    if (!s) return null;
    this.token = { jwt: apnsJwt(s, now), at: now };
    return this.token.jwt;
  }
}

/** What Apple is sent. expo-notifications hands the app the `body` object as the alert's data. */
export function apnsPayload(alert: ChannelAlert, native: NativeAlert | undefined): string {
  return JSON.stringify({
    aps: {
      alert: { title: alert.title, body: alert.body },
      sound: 'default',
      badge: alert.badge,
      'thread-id': alert.tag,
      ...(native ? { category: native.category } : {}),
    },
    body: { v: alert.v, kind: alert.kind, ...(alert.sessionId ? { sessionId: alert.sessionId } : {}), ...(native?.permissionId ? { permissionId: native.permissionId } : {}) },
  });
}

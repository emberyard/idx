import { PHONE_REMOTE } from '@idx/protocol/config';
import type { PhoneAlertCategory } from '@idx/protocol/config-phone-alerts';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import { PhonePushSubscription } from '@idx/protocol/schemas';
import { PushSender, type PushResponse, type PushTransport, type VapidKeys, endpointAllowed, fetchTransport, topicFor } from './web-push.js';

const P = PHONE_REMOTE.push;

/** What a channel sends: the alert the host built (names and state only). Every channel gets the same one. */
export interface ChannelAlert {
  v: 1;
  kind: string;
  title: string;
  body: string;
  /** Web route of the chat (a native client opens `sessionId`). */
  url: string;
  tag: string;
  sessionId?: string;
  badge: number;
}

/** Ticket 1899: what an iPhone alert needs for its buttons. Kept out of `ChannelAlert`, so what a browser phone gets does not change. */
export interface NativeAlert { category: PhoneAlertCategory; /** The one request Allow or Deny may answer. */ permissionId?: string | undefined }

/**
 * IDX-624 S2: one way of reaching a phone (Web Push now; APNs and FCM for native apps later). A channel owns the shape of its
 * stored target: it checks what a phone sent (`accept`), says whether two targets are the same (`key`), and delivers one alert.
 * Everything else (when to alert, which phone wants what, unread, tap-to-open by chat id) is the same for every channel.
 */
export interface PushChannel<T = unknown> {
  readonly id: string;
  /** The phone's subscription, checked and reduced to what is stored; throws Forbidden when it is not acceptable. */
  accept(raw: unknown, ctx: { origin?: string | undefined }): T;
  /** The stored target, parsed back (null = not this channel's shape any more: dropped). */
  read(stored: unknown): T | null;
  key(target: T): string;
  /** For logs: where it goes, without the secret part. */
  label(target: T): string;
  send(target: T, alert: ChannelAlert, opts: { urgency: string }, native?: NativeAlert): Promise<PushResponse>;
}

/** A Web Push target: the subscription (endpoint + keys) and the VAPID subject (the page's https origin). */
export interface WebPushTarget { endpoint: string; keys: { p256dh: string; auth: string }; subject?: string | undefined }

/** Web Push (RFC 8030 / 8291 / 8292) to the browser's push service; the keys are made on first use. */
export class WebPushChannel implements PushChannel<WebPushTarget> {
  readonly id = 'webpush' as const;
  private sender: PushSender | null = null;
  private readonly transport: PushTransport;

  constructor(private readonly o: { keys: () => VapidKeys; now: () => number; transport?: PushTransport | undefined; testOrigin?: string | undefined }) {
    this.transport = o.transport ?? fetchTransport;
  }

  publicKey(): string {
    return this.o.keys().publicKey;
  }

  accept(raw: unknown, ctx: { origin?: string | undefined }): WebPushTarget {
    const sub = PhonePushSubscription.safeParse(raw);
    if (!sub.success || !endpointAllowed(sub.data.endpoint, this.o.testOrigin)) throw new RpcError(RpcErrorCode.Forbidden, P.copy.endpoint);
    const subject = ctx.origin && /^https?:\/\/[^/]+$/.test(ctx.origin) ? ctx.origin : undefined;
    return { endpoint: sub.data.endpoint, keys: { p256dh: sub.data.keys.p256dh, auth: sub.data.keys.auth }, ...(subject ? { subject } : {}) };
  }

  read(stored: unknown): WebPushTarget | null {
    const s = stored as Partial<WebPushTarget> | null;
    return s && typeof s.endpoint === 'string' && s.keys && typeof s.keys.p256dh === 'string' && typeof s.keys.auth === 'string'
      ? { endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth }, ...(typeof s.subject === 'string' ? { subject: s.subject } : {}) }
      : null;
  }

  key(t: WebPushTarget): string {
    return t.endpoint;
  }

  label(t: WebPushTarget): string {
    try { return new URL(t.endpoint).host; } catch { return 'webpush'; }
  }

  send(t: WebPushTarget, alert: ChannelAlert, opts: { urgency: string }): Promise<PushResponse> {
    this.sender ??= new PushSender(this.o.keys(), this.o.now);
    const req = this.sender.build({ endpoint: t.endpoint, keys: t.keys }, t.subject ?? P.fallbackSubject, alert, { urgency: opts.urgency, topic: topicFor(alert.tag) });
    return this.transport(req);
  }
}

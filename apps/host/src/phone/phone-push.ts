import { PHONE_REMOTE, PHONE_USAGE, PRODUCT_NAME } from '@idx/protocol/config';
import { PHONE_APNS } from '@idx/protocol/config-phone-alerts';
import { alertCategoryOf } from '@idx/protocol/phone-alert-rule';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import type { Attention, AttentionKind, PhoneAlertKind, PhoneAlertKinds, PhoneAlertState, PhoneAlerts, PhoneApnsAlerts, PhoneApnsConfig, PhoneFcmAlerts, PhonePushChannel, Permission, SessionEvent, SessionStatus } from '@idx/protocol/schemas';
import type { Log } from '../context.js';
import type { PhoneStore, StoredAlerts, StoredDevice } from './phone-store.js';
import { ApnsChannel, ApnsConnections, type ApnsTransport } from './apns.js';
import type { ApnsKeyStore } from './apns-key.js';
import { FcmChannel } from './fcm.js';
import { type ChannelAlert, type NativeAlert, type PushChannel, WebPushChannel } from './push-channels.js';
import { type PushTransport, accepted, generateVapidKeys, vapidKeysValid } from './web-push.js';

const P = PHONE_REMOTE.push;

/** What an alert may name: the project, the chat and nothing else (never message text, tool output or paths). */
export interface AlertNames { project: string; chat: string }

export interface PhonePushDeps {
  store: PhoneStore;
  now: () => number;
  log: Log;
  /** Tests: a fake Web Push service. Default: HTTPS to the subscription's endpoint. */
  transport?: PushTransport | undefined;
  /** ENV_PHONE_PUSH_TEST_ORIGIN (tests only): one extra endpoint origin, a local fake push service. */
  testOrigin?: string | undefined;
  /** Names for a chat's alert; null = no alert (gone, archived, a plain shell). */
  describe: (sessionId: string) => AlertNames | null;
  /** The Home Screen badge: chats that wait on the person plus unread finished replies. */
  badge: () => number;
  /** The attention items when the host starts (already known: no alert for them). */
  initialAttention: readonly Attention[];
  /**
   * IDX-674 P0: the person is at this Mac now (presence). While true an alert is held instead of sent; `releaseHeld()` sends the held ones
   * that still apply once they step away. Absent = never at the Mac (every alert goes out).
   */
  atMac?: (() => boolean) | undefined;
  /** IDX-747 P6: a chat hitting a usage limit alerts only while this says so (Labs ▸ Phone usage). Absent = never. */
  limitAlerts?: (() => boolean) | undefined;
  /** Ticket 1899: the person's Apple push key. Absent = no iPhone alerts. */
  apnsKey?: ApnsKeyStore | undefined;
  /** Tests: a fake Apple. Default: HTTP/2 to Apple. */
  apnsTransport?: ApnsTransport | undefined;
  /** Ticket 1899: the oldest request a chat waits on, for the buttons of an iPhone alert. */
  waiting?: ((sessionId: string) => Permission | undefined) | undefined;
}

/** The alert kind an attention item means (a permission and a question both wait for an answer). */
export function alertKindOf(kind: AttentionKind): PhoneAlertKind {
  return kind === 'permission' || kind === 'question' ? 'approval' : kind === 'done' ? 'finished' : 'failed';
}

const cut = (s: string): string => (s.length > P.maxNameChars ? `${s.slice(0, P.maxNameChars - 1)}…` : s);

/** A device's alert settings with the defaults filled in. */
export function alertState(a: StoredAlerts | undefined): PhoneAlertState {
  const own = Object.fromEntries(Object.entries(a?.kinds ?? {}).filter(([, v]) => typeof v === 'boolean')) as Partial<PhoneAlertKinds>;
  const kinds: PhoneAlertKinds = { ...P.defaults.kinds, ...own };
  const enabled = a?.enabled ?? P.defaults.enabled;
  // Web Push names only. An fcm or apns row still counts as subscribed (Settings, delivery) but is not a channel value here.
  const channels = (P.channels as readonly string[]).filter((c) => a?.subscriptions?.[c] !== undefined) as PhonePushChannel[];
  const native = a?.subscriptions?.[P.fcmChannel] !== undefined || a?.subscriptions?.[PHONE_APNS.channel] !== undefined;
  const custom = enabled !== P.defaults.enabled || (Object.keys(kinds) as PhoneAlertKind[]).some((k) => kinds[k] !== P.defaults.kinds[k]);
  return {
    subscribed: channels.length > 0 || native, channels, enabled, kinds, custom,
    ...(a?.problem !== undefined ? { problem: a.problem } : {}),
    ...(a?.lastSentAt !== undefined ? { lastSentAt: a.lastSentAt } : {}),
  };
}

/** The decrypted alert a phone's service worker shows (also what the fake push service in tests reads back). */
export interface AlertPayload extends ChannelAlert {
  v: 1;
  kind: PhoneAlertKind | 'test';
  title: string;
  body: string;
  /** Where a tap opens (the chat), and the notification tag (one per chat: a newer alert replaces an older one). */
  url: string;
  tag: string;
  sessionId?: string;
  badge: number;
}

/**
 * IDX-624 S2: alerts on paired phones. Watches the host's own broadcasts (attention items and chat status) and, when a chat starts
 * waiting, finishes, fails or is stopped, sends each subscribed phone that wants that kind one Web Push (end-to-end encrypted).
 * The device list is read again for every alert, so a phone removed in Settings never gets one (its subscription went with it).
 */
export class PhonePush {
  private readonly attention = new Map<string, AttentionKind>();
  private readonly status = new Map<string, SessionStatus>();
  private readonly lastSent = new Map<string, number>();
  private readonly ownStops = new Map<string, number>();
  /** IDX-674 P0: alerts held while the person was at the Mac (one per chat and kind, the newest time). */
  private readonly held = new Map<string, { kind: PhoneAlertKind; sessionId: string; at: number; line?: string | undefined }>();
  /** IDX-747 P6: limit notices already alerted (a notice row can be written again as it is updated). */
  private readonly limitSeen = new Set<string>();
  private readonly inflight = new Set<Promise<unknown>>();
  private readonly webpush: WebPushChannel;
  private readonly apns: ApnsChannel;
  private readonly apple = new ApnsConnections();
  /** One sender per channel; a native channel (APNs, FCM) is one more entry. */
  private readonly channels: ReadonlyMap<string, PushChannel>;

  constructor(private readonly deps: PhonePushDeps) {
    for (const a of deps.initialAttention) this.attention.set(a.sessionId, a.kind);
    let keys: ReturnType<PhoneStore['vapid']> | null = null;
    this.webpush = new WebPushChannel({
      keys: () => (keys ??= deps.store.vapid(generateVapidKeys, vapidKeysValid)), now: deps.now, transport: deps.transport, testOrigin: deps.testOrigin,
    });
    this.apns = new ApnsChannel({ signer: () => deps.apnsKey?.signer() ?? Promise.resolve(null), now: deps.now, transport: deps.apnsTransport ?? this.apple.send });
    this.channels = new Map<string, PushChannel>([
      ['webpush', this.webpush as PushChannel],
      ['fcm', new FcmChannel()],
      [PHONE_APNS.channel, this.apns as PushChannel],
    ]);
  }

  /** The VAPID public key a browser subscribes with (made and stored on first use). */
  publicKey(): string {
    return this.webpush.publicKey();
  }

  private channel(id: PhonePushChannel | undefined): PushChannel {
    const name = id ?? 'webpush';
    // fcm is not a phone.alerts.subscribe channel. It has its own methods.
    if (!(P.channels as readonly string[]).includes(name)) throw new RpcError(RpcErrorCode.InvalidParams, 'Unknown alert channel.');
    const c = this.channels.get(name);
    if (!c) throw new RpcError(RpcErrorCode.InvalidParams, 'Unknown alert channel.');
    return c;
  }

  /** Android alerts for a phone that advertised alerts-fcm. Never mixed into phone.alerts.* answers. */
  fcmGet(deviceId: string): PhoneFcmAlerts {
    const on = this.device(deviceId).alerts?.subscriptions?.[P.fcmChannel] !== undefined;
    return { deviceId, subscribed: on, channels: on ? [P.fcmChannel] : [] };
  }

  fcmSubscribe(deviceId: string, raw: unknown): PhoneFcmAlerts {
    this.device(deviceId);
    const c = this.channels.get(P.fcmChannel);
    if (!c) throw new RpcError(RpcErrorCode.InternalError, 'Android alerts are not available.');
    const target = c.accept(raw, {});
    this.deps.store.updateAlerts(deviceId, (a) => ({ ...a, subscriptions: { ...(a.subscriptions ?? {}), [c.id]: target }, problem: undefined }));
    this.deps.log(`phone alerts on (${deviceId}, ${c.id}, ${c.label(target)})`);
    return this.fcmGet(deviceId);
  }

  fcmUnsubscribe(deviceId: string): PhoneFcmAlerts {
    this.device(deviceId);
    this.deps.store.updateAlerts(deviceId, (a) => {
      const { [P.fcmChannel]: _gone, ...rest } = a.subscriptions ?? {};
      return { ...a, subscriptions: rest, problem: undefined };
    });
    return this.fcmGet(deviceId);
  }

  /** Ticket 1899: iPhone alerts, on their own methods like Android's: an older phone app never meets the channel name. */
  apnsGet(deviceId: string): PhoneApnsAlerts {
    const on = this.device(deviceId).alerts?.subscriptions?.[PHONE_APNS.channel] !== undefined;
    return { deviceId, ready: this.deps.apnsKey?.ready() === true, subscribed: on };
  }

  apnsSubscribe(deviceId: string, raw: unknown): PhoneApnsAlerts {
    this.device(deviceId);
    const target = this.apns.accept(raw);
    // Without a key nothing is stored: the phone stays "not set up" instead of looking switched on.
    if (this.deps.apnsKey?.ready() !== true) return this.apnsGet(deviceId);
    this.deps.store.updateAlerts(deviceId, (a) => ({ ...a, subscriptions: { ...(a.subscriptions ?? {}), [PHONE_APNS.channel]: target }, problem: undefined }));
    this.deps.log(`phone alerts on (${deviceId}, ${this.apns.id}, ${this.apns.label(target)})`);
    return this.apnsGet(deviceId);
  }

  apnsUnsubscribe(deviceId: string): PhoneApnsAlerts {
    this.device(deviceId);
    this.deps.store.updateAlerts(deviceId, (a) => {
      const { [PHONE_APNS.channel]: _gone, ...rest } = a.subscriptions ?? {};
      return { ...a, subscriptions: rest, problem: undefined };
    });
    return this.apnsGet(deviceId);
  }

  /** The key was saved or removed. Removed: every iPhone's registration goes too (the app registers again by itself when a key is back). */
  apnsKeyChanged(config: PhoneApnsConfig): PhoneApnsConfig {
    this.apns.reset();
    this.apple.close();
    if (!config.keyHint) for (const d of this.deps.store.devices()) if (d.alerts?.subscriptions?.[PHONE_APNS.channel] !== undefined) this.apnsUnsubscribe(d.id);
    return config;
  }

  private device(id: string): StoredDevice {
    const d = this.deps.store.devices().find((x) => x.id === id);
    if (!d) throw new RpcError(RpcErrorCode.NotFound, 'No such phone.');
    return d;
  }

  get(deviceId: string): PhoneAlerts {
    return { deviceId, publicKey: this.publicKey(), ...alertState(this.device(deviceId).alerts) };
  }

  set(deviceId: string, patch: { enabled?: boolean | undefined; kinds?: { [K in PhoneAlertKind]?: boolean | undefined } | undefined; reset?: true | undefined }): PhoneAlerts {
    this.device(deviceId);
    this.deps.store.updateAlerts(deviceId, (a) => {
      // Reset clears the choices only; the subscriptions (the phone's permission) stay.
      const base: StoredAlerts = patch.reset ? { ...a, enabled: undefined, kinds: undefined } : a;
      const kinds = patch.kinds ? { ...(base.kinds ?? {}), ...Object.fromEntries(Object.entries(patch.kinds).filter(([, v]) => typeof v === 'boolean')) } : base.kinds;
      return { ...base, ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}), kinds };
    });
    return this.get(deviceId);
  }

  /** Stores this phone's subscription for one channel (replacing that channel's earlier one), after the channel checked it. */
  subscribe(deviceId: string, channelId: PhonePushChannel | undefined, raw: unknown, origin: string | undefined): PhoneAlerts {
    this.device(deviceId);
    const c = this.channel(channelId);
    const target = c.accept(raw, { origin });
    this.deps.store.updateAlerts(deviceId, (a) => ({ ...a, subscriptions: { ...(a.subscriptions ?? {}), [c.id]: target }, problem: undefined }));
    this.deps.log(`phone alerts on (${deviceId}, ${c.id}, ${c.label(target)})`);
    return this.get(deviceId);
  }

  /** Drops one channel's subscription, or every channel's when none is named. */
  unsubscribe(deviceId: string, channelId?: PhonePushChannel | undefined): PhoneAlerts {
    this.device(deviceId);
    this.deps.store.updateAlerts(deviceId, (a) => {
      const { [channelId ?? '']: _gone, ...rest } = a.subscriptions ?? {};
      return { ...a, subscriptions: channelId ? rest : undefined, problem: undefined };
    });
    return this.get(deviceId);
  }

  async test(deviceId: string): Promise<{ sent: boolean; status: number }> {
    const d = this.device(deviceId);
    if (!alertState(d.alerts).subscribed) return { sent: false, status: 0 };
    const statuses = await this.deliver(d, { v: 1, kind: 'test', title: PRODUCT_NAME, body: P.copy.testBody, url: '/', tag: 'test', badge: this.deps.badge() }, 'test');
    const status = statuses.find(accepted) ?? statuses[0] ?? 0;
    return { sent: accepted(status), status };
  }

  /** A stop the phone asked for: no "Stopped" alert for it a moment later. */
  noteOwnStop(sessionId: string): void {
    this.ownStops.set(sessionId, this.deps.now());
  }

  /** Every host broadcast passes here (start-host's tap). */
  observe(event: string, payload: unknown): void {
    try {
      if (event === 'attention.changed') this.onAttention((payload as { items: Attention[] }).items);
      else if (event === 'chat.finished') this.alert('finished', (payload as { sessionId: string }).sessionId);
      else if (event === 'session.event') {
        const p = payload as { sessionId: string; event: SessionEvent };
        if (p.event.type === 'status') this.onStatus(p.sessionId, p.event.status);
        else if (p.event.type === 'message') this.onMessage(p.sessionId, p.event.message);
      }
    } catch (err) {
      this.deps.log('phone alert failed', err);
    }
  }

  /** IDX-674 P0: alerts held while you were at the Mac (tests and Diagnostics). */
  heldCount(): number { return this.held.size; }

  /**
   * IDX-674 P0: you stepped away from the Mac: send each held alert that still applies. A wait still waits (the chat's attention item is
   * still an approval or an error), a reply is still unread, a stop is recent; anything else was seen on the Mac and is dropped.
   */
  releaseHeld(): void {
    const t = this.deps.now();
    const held = [...this.held.values()].sort((a, b) => a.at - b.at);
    this.held.clear();
    for (const h of held) {
      const now = this.attention.get(h.sessionId);
      const still = h.kind === 'approval' ? now === 'permission' || now === 'question'
        : h.kind === 'failed' ? now === 'error'
          : h.kind === 'finished' ? now === 'done' && t - h.at <= PHONE_REMOTE.quiet.holdMs
            : h.kind === 'bypass' ? t - h.at <= PHONE_REMOTE.quiet.holdMs // IDX-916: what ran is still news while the chat works on
              : t - h.at <= PHONE_REMOTE.quiet.holdMs && this.status.get(h.sessionId) !== 'working';
      if (still) this.alert(h.kind, h.sessionId, h.line);
    }
  }

  /** Tests: every alert sent so far has finished. */
  async idle(): Promise<void> {
    while (this.inflight.size > 0) await Promise.allSettled([...this.inflight]);
  }

  private onAttention(items: readonly Attention[]): void {
    const seen = new Set<string>();
    for (const item of items) {
      seen.add(item.sessionId);
      if (this.attention.get(item.sessionId) === item.kind) continue;
      this.attention.set(item.sessionId, item.kind);
      // IDX-1883: "finished" is not read from the unread mark: one alert per message the person sent, from `chat.finished`.
      if (item.kind !== 'done') this.alert(alertKindOf(item.kind), item.sessionId);
    }
    for (const id of [...this.attention.keys()]) if (!seen.has(id)) this.attention.delete(id);
  }

  /** IDX-747 P6: a `limit` notice with a rejected status is a chat that hit a usage limit (the alert never carries the CLI's words). */
  private onMessage(sessionId: string, m: { id: string; parts: ReadonlyArray<{ type: string; kind?: string | undefined; limitStatus?: string | undefined }> }): void {
    if (this.deps.limitAlerts?.() !== true) return;
    if (!m.parts.some((p) => p.type === 'notice' && p.kind === 'limit' && p.limitStatus === 'rejected')) return;
    if (this.limitSeen.has(m.id)) return;
    this.limitSeen.add(m.id);
    if (this.limitSeen.size > PHONE_USAGE.limitSeenMax) this.limitSeen.delete(this.limitSeen.values().next().value as string);
    this.alert('limit', sessionId);
  }

  private onStatus(sessionId: string, status: SessionStatus): void {
    const was = this.status.get(sessionId);
    this.status.set(sessionId, status);
    // A turn that ended before it finished (stopped on the Mac, interrupted, its process gone): not done, not an error.
    if (was === 'working' && status === 'idle') {
      const own = this.ownStops.get(sessionId);
      this.ownStops.delete(sessionId);
      if (own !== undefined && this.deps.now() - own < P.ownStopQuietMs) return;
      this.alert('stopped', sessionId);
    }
  }

  /** ticket 506: the Supervisor flagged a working chat; one phone alert per chat per cooldown, like every other kind. */
  supervisorFlag(sessionId: string): void {
    this.alert('supervisor', sessionId);
  }

  /**
   * IDX-916: a Bypass chat ran something risky without asking. `line` names the kinds only (never the command, output or paths).
   * True = a phone wants it (sent now, or held while you are at the Mac). The notifier already batches these.
   */
  bypassAlert(sessionId: string, line: string): boolean {
    return this.alert('bypass', sessionId, line);
  }

  private alert(kind: PhoneAlertKind, sessionId: string, line?: string): boolean {
    const key = `${sessionId}:${kind}`;
    const t = this.deps.now();
    const wants = this.deps.store.devices().filter((d) => {
      const s = alertState(d.alerts);
      return s.subscribed && s.enabled && s.kinds[kind];
    });
    // IDX-674 P0: quiet while you are at the Mac (the Mac shows it); held, and sent when you step away if it still applies.
    if (this.deps.atMac?.() === true) {
      this.held.set(key, { kind, sessionId, at: t, ...(line === undefined ? {} : { line }) });
      return wants.length > 0;
    }
    if (t - (this.lastSent.get(key) ?? -Infinity) < P.cooldownMs) return false;
    if (wants.length === 0) return false;
    const names = this.deps.describe(sessionId);
    if (!names) return false;
    this.lastSent.set(key, t);
    const payload: AlertPayload = {
      v: 1, kind, title: cut(names.project), body: `${cut(names.chat)} · ${cut(line ?? P.copy.state[kind])}`,
      url: P.chatUrl(sessionId), tag: `chat:${sessionId}`, sessionId, badge: this.deps.badge(),
    };
    const native = this.nativeFor(kind, sessionId);
    for (const d of wants) void this.deliver(d, payload, kind, native);
    return true;
  }

  /** Ticket 1899: the buttons of an iPhone alert. The request is read when the alert goes out, so a held alert names the one waiting now. */
  private nativeFor(kind: PhoneAlertKind, sessionId: string): NativeAlert | undefined {
    if (kind === 'finished') return { category: 'finished' };
    if (kind !== 'approval') return undefined;
    const p = this.deps.waiting?.(sessionId);
    const category = alertCategoryOf(p);
    return p && category !== 'question' ? { category, permissionId: p.id } : { category: 'question' };
  }

  /** One alert to every channel this phone has; the push service's status per channel (0 = not sent). */
  private deliver(d: StoredDevice, payload: AlertPayload, kind: PhoneAlertKind | 'test', native?: NativeAlert): Promise<number[]> {
    const runs = Object.entries(d.alerts?.subscriptions ?? {}).map(([id, stored]) => {
      const c = this.channels.get(id);
      const target = c?.read(stored);
      if (!c || !target) return Promise.resolve(0);
      const run = (async () => {
        let status = 0;
        try {
          const res = await c.send(target, payload, { urgency: P.urgency[kind] ?? 'normal' }, native);
          status = res.status;
          const ok = accepted(status);
          if (res.deferred) {
            this.deps.log(`phone alert held (${d.id}, ${c.id}, ${c.label(target)}): not sent to a push service`);
          } else if (!ok) this.deps.log(`phone alert refused (${d.id}, ${c.id}, ${c.label(target)}, ${status}${res.body ? `: ${res.body}` : ''})`);
          // Still paired and still the same subscription on this channel (removed or replaced meanwhile = leave it alone).
          this.deps.store.updateAlerts(d.id, (a) => {
            const now = c.read(a.subscriptions?.[c.id]);
            if (!now || c.key(now) !== c.key(target)) return a;
            if (P.goneStatuses.includes(status)) {
              const { [c.id]: _gone, ...rest } = a.subscriptions ?? {};
              return { ...a, subscriptions: rest, problem: 'gone' };
            }
            if (res.deferred) return a;
            return ok ? { ...a, problem: undefined, lastSentAt: this.deps.now() } : { ...a, problem: status };
          });
        } catch (err) {
          this.deps.log(`phone alert failed (${d.id}, ${c.id})`, String((err as Error).message ?? err));
        }
        return status;
      })();
      this.inflight.add(run);
      void run.finally(() => this.inflight.delete(run));
      return run;
    });
    return Promise.all(runs);
  }
}

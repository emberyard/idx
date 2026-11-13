import { PHONE_REMOTE } from '@idx/protocol/config';
import { createRpcClient, type RpcClient, type WebSocketLike } from '@idx/protocol/rpc';
import { PHONE_COMPAT } from '@idx/protocol/config-compat';
import { negotiate, notSupported, type AppIdentity, type Negotiated } from './compat.ts';
import type { EventName, EventPayload, MethodName, MethodParams, MethodResult } from '@idx/protocol/schemas';

export type ConnState = 'connecting' | 'online' | 'offline' | 'unpaired';

type AnyHandler = (payload: unknown) => void;

const RETRY_MS = PHONE_REMOTE.app.retryMs;
/** Unknown event names kept for About. Further names fold into one bucket so a noisy Mac cannot grow this without limit. */
const SKIPPED_EVENT_CAP = 40;
const SKIPPED_EVENT_OVERFLOW = '…';

/** The wait before reconnect attempt `n` (0-based): growing, the last one repeats. */
export const retryDelay = (attempt: number): number => RETRY_MS[Math.min(Math.max(0, attempt), RETRY_MS.length - 1)]!;

/**
 * IDX-624 / IDX-674: a phone's one socket to its Mac (`/ws` on the same origin; the paired-device cookie rides along). It reconnects
 * with backoff, re-attaches every event handler to each new socket, and tells a dropped connection ("offline") apart from a
 * phone that was removed on the Mac ("unpaired": the page itself answers 401).
 */
export class Connection {
  private client: RpcClient | null = null;
  private readonly handlers = new Map<string, Set<AnyHandler>>();
  private readonly stateListeners = new Set<(s: ConnState) => void>();
  private readonly onlineListeners = new Set<() => void>();
  private attempt = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  /** Sockets replaced by `resume()`: their late close must not schedule another reconnect. */
  private readonly abandoned = new WeakSet<RpcClient>();
  state: ConnState = 'connecting';
  /** IDX-746: what the last handshake learned about the Mac (null until it ran, or when the app did not ask for one). */
  compat: Negotiated | null = null;
  /** IDX-746: items dropped from lists and event types this app does not know, since the app started (Settings ▸ About reports them). */
  readonly skipped = { items: 0, events: new Map<string, number>() };
  private readonly compatListeners = new Set<(n: Negotiated) => void>();

  /**
   * `socket` opens the platform's WebSocket (the web app's rides the cookie; the native app adds `Authorization: Bearer`);
   * `probePaired` asks the Mac whether this phone is still paired (401 = removed).
   */
  constructor(
    private readonly url: string,
    private readonly probePaired: () => Promise<boolean>,
    private readonly socket: (url: string) => WebSocketLike,
    /** IDX-746: who this app is. Given: the handshake runs on every connect before the connection counts as online. */
    private readonly app?: AppIdentity,
  ) {}

  start(): void {
    this.stopped = false;
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.client?.close();
  }

  private set(s: ConnState): void {
    this.state = s;
    for (const l of this.stateListeners) l(s);
  }

  private noteSkip(info: { kind: 'item' | 'event'; name: string; count: number }): void {
    if (info.kind === 'item') {
      this.skipped.items += info.count;
      return;
    }
    const events = this.skipped.events;
    const prev = events.get(info.name);
    if (prev !== undefined) {
      events.set(info.name, prev + info.count);
      return;
    }
    const room = SKIPPED_EVENT_CAP - (events.has(SKIPPED_EVENT_OVERFLOW) ? 0 : 1);
    if (info.name !== SKIPPED_EVENT_OVERFLOW && events.size < room) {
      events.set(info.name, info.count);
      return;
    }
    events.set(SKIPPED_EVENT_OVERFLOW, (events.get(SKIPPED_EVENT_OVERFLOW) ?? 0) + info.count);
  }

  private connect(): void {
    if (this.stopped) return;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.state !== 'online') this.set('connecting');
    // retryNow can run while this one is still connecting. Drop the socket we are replacing so its close
    // does not open a third one, and so a late frame on it is not applied beside the new socket.
    const previous = this.client;
    if (previous) {
      this.abandoned.add(previous);
      previous.close();
    }
    const client = createRpcClient(this.socket(this.url), {
      lenient: true,
      onSkipped: (i) => this.noteSkip(i),
    });
    this.client = client;
    const attach = client.on.bind(client) as unknown as (event: string, handler: AnyHandler) => () => void;
    for (const [event, set] of this.handlers) {
      for (const h of set) attach(event, (payload) => {
        if (this.client !== client || !set.has(h)) return;
        h(payload);
      });
    }
    let opened = false;
    const goOnline = (): void => {
      opened = true;
      this.attempt = 0;
      this.set('online');
      for (const l of this.onlineListeners) l();
    };
    client.ready.then(() => {
      if (!this.app) return goOnline();
      const app = this.app;
      // The handshake first: screens load only once the Mac's features are known. A failed one (socket closed) ends in the close handler.
      negotiate((m, p) => client.call(m, p as never, { timeoutMs: PHONE_COMPAT.helloTimeoutMs }), app).then((n) => {
        if (this.client !== client || this.stopped) return;
        this.compat = n;
        for (const l of this.compatListeners) l(n);
        goOnline();
      }, () => { if (this.client === client) client.close(); });
    }, () => undefined);
    client.onClose(() => {
      if (this.abandoned.has(client)) return;
      if (this.client === client) this.client = null;
      if (this.stopped) return;
      void (opened ? Promise.resolve(true) : this.probePaired().catch(() => true)).then((paired) => {
        // stop(), retryNow(), or a newer socket can win while the pairing probe is still in flight.
        if (this.stopped || this.abandoned.has(client)) return;
        if (this.client !== null && this.client !== client) return;
        if (!paired) {
          this.set('unpaired');
          return;
        }
        this.set('offline');
        const delay = retryDelay(this.attempt);
        this.attempt += 1;
        if (this.timer) clearTimeout(this.timer);
        this.timer = setTimeout(() => this.connect(), delay);
      });
    });
  }

  /** Try again now (the page became visible again: iOS suspends sockets in the background). */
  retryNow(): void {
    if (this.stopped || this.state === 'online' || this.state === 'unpaired') return;
    if (this.timer) clearTimeout(this.timer);
    this.attempt = 0;
    this.connect();
  }

  /**
   * IDX-624 S2: the phone woke up (page visible again, back from the bfcache, network back). A socket iOS froze can still look
   * open, so an "online" one must answer a ping within `resumePingMs`; if it does not, it is dropped and a new one opens at once
   * (state goes to connecting, so every screen reloads what it shows once the new socket is up). Resolves to what happened.
   */
  async resume(): Promise<'kept' | 'reconnected' | 'retried' | 'skipped'> {
    if (this.stopped || this.state === 'unpaired') return 'skipped';
    const client = this.client;
    if (this.state !== 'online' || !client) {
      this.retryNow();
      return 'retried';
    }
    const alive = await client.call('host.ping', {}, { timeoutMs: PHONE_REMOTE.app.resumePingMs }).then(() => true, () => false);
    if (alive || this.client !== client || this.stopped) return 'kept';
    this.abandoned.add(client);
    this.client = null;
    client.close();
    if (this.timer) clearTimeout(this.timer);
    this.attempt = 0;
    this.set('connecting');
    this.connect();
    return 'reconnected';
  }

  call<M extends MethodName>(method: M, params: MethodParams<M>): Promise<MethodResult<M>> {
    if (!this.client || this.state !== 'online') return Promise.reject(new Error('offline'));
    // IDX-746: a method this Mac lacks is never sent; the screen gets a distinct "not supported" error, not a policy refusal.
    const missing = notSupported(this.compat, method);
    if (missing) return Promise.reject(missing);
    return this.client.call(method, params);
  }

  on<E extends EventName>(event: E, handler: (payload: EventPayload<E>) => void): () => void {
    const set = this.handlers.get(event) ?? new Set<AnyHandler>();
    this.handlers.set(event, set);
    set.add(handler as AnyHandler);
    const current = this.client;
    const off = current?.on(event, ((payload) => {
      if (this.client !== current || !set.has(handler as AnyHandler)) return;
      handler(payload);
    }) as (payload: EventPayload<E>) => void);
    return () => { set.delete(handler as AnyHandler); off?.(); };
  }

  /** The handshake finished (every connect): the Mac's version, features and whether the two work together. */
  onCompat(l: (n: Negotiated) => void): () => void {
    this.compatListeners.add(l);
    return () => { this.compatListeners.delete(l); };
  }

  onState(l: (s: ConnState) => void): () => void {
    this.stateListeners.add(l);
    return () => { this.stateListeners.delete(l); };
  }

  /** Every (re)connect: the screens reload what they show, since events were missed while offline. */
  onOnline(l: () => void): () => void {
    this.onlineListeners.add(l);
    return () => { this.onlineListeners.delete(l); };
  }
}

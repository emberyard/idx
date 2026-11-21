import { PHONE_REMOTE } from '@idx/protocol/config';
import { createRpcClient, type RpcClient, type WebSocketLike } from '@idx/protocol/rpc';
import { PHONE_COMPAT } from '@idx/protocol/config-compat';
import { negotiate, notSupported, type AppIdentity, type Negotiated } from './compat.ts';
import type { EventName, EventPayload, MethodName, MethodParams, MethodResult } from '@idx/protocol/schemas';

export type ConnState = 'connecting' | 'online' | 'offline' | 'unpaired';

type AnyHandler = (payload: unknown) => void;

const RETRY_MS = PHONE_REMOTE.app.retryMs;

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
    /** One address, or several for the same Mac in the order to try them (home first). */
    url: string | readonly string[],
    private readonly probePaired: () => Promise<boolean>,
    private readonly socket: (url: string) => WebSocketLike,
    /** IDX-746: who this app is. Given: the handshake runs on every connect before the connection counts as online. */
    private readonly app?: AppIdentity,
  ) {
    this.urls = typeof url === 'string' ? [url] : [...url];
    if (this.urls.length === 0) throw new Error('Connection needs at least one address');
  }

  private readonly urls: string[];
  /** Which address the current or last attempt used. */
  private index = 0;
  /** Addresses tried since the last time one worked or the wait began: a whole round without success waits before the next. */
  private triedInRound = 0;
  private openTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly addressListeners = new Set<(index: number) => void>();

  /** The address in use (or being tried). */
  get activeUrl(): string { return this.urls[this.index]!; }
  get activeIndex(): number { return this.index; }

  /** Told which address the connection is on whenever it changes (a new attempt, or a switch back home). */
  onAddress(l: (index: number) => void): () => void {
    this.addressListeners.add(l);
    return () => { this.addressListeners.delete(l); };
  }

  private moveTo(i: number): void {
    if (i === this.index) return;
    this.index = i;
    for (const l of this.addressListeners) l(i);
  }

  start(): void {
    this.stopped = false;
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.openTimer) clearTimeout(this.openTimer);
    this.client?.close();
  }

  private set(s: ConnState): void {
    this.state = s;
    for (const l of this.stateListeners) l(s);
  }

  private connect(): void {
    if (this.stopped) return;
    if (this.state !== 'online') this.set('connecting');
    // retryNow can run while this one is still connecting. Drop the socket we are replacing so its close
    // does not open a third one, and so a late frame on it is not applied beside the new socket.
    const previous = this.client;
    if (previous) {
      this.abandoned.add(previous);
      previous.close();
    }
    const client = createRpcClient(this.socket(this.activeUrl), {
      lenient: true,
      onSkipped: (i) => {
        if (i.kind === 'item') this.skipped.items += i.count;
        else this.skipped.events.set(i.name, (this.skipped.events.get(i.name) ?? 0) + i.count);
      },
    });
    this.client = client;
    const attach = client.on.bind(client) as unknown as (event: string, handler: AnyHandler) => () => void;
    for (const [event, set] of this.handlers) {
      for (const h of set) attach(event, (payload) => { if (this.client === client) h(payload); });
    }
    let opened = false;
    // With more than one address a dead one must not hold the phone for the system's long connect wait: give up on it and try the next.
    if (this.openTimer) clearTimeout(this.openTimer);
    if (this.urls.length > 1) this.openTimer = setTimeout(() => { if (!opened && this.client === client) client.close(); }, PHONE_REMOTE.app.addressTryMs);
    const goOnline = (): void => {
      opened = true;
      if (this.openTimer) clearTimeout(this.openTimer);
      this.triedInRound = 0;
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
        if (!paired) {
          this.set('unpaired');
          return;
        }
        this.set('offline');
        // Lost a working connection: start again from home. Never reached: the next address, at once, until every one has been tried.
        if (opened) { this.triedInRound = 0; this.moveTo(0); } else this.triedInRound += 1;
        const nextAddress = !opened && this.triedInRound < this.urls.length;
        if (nextAddress) this.moveTo((this.index + 1) % this.urls.length);
        else if (!opened) { this.triedInRound = 0; this.moveTo(0); }
        const delay = nextAddress ? 0 : retryDelay(this.attempt);
        if (!nextAddress) this.attempt += 1;
        this.timer = setTimeout(() => this.connect(), delay);
      });
    });
  }

  /** Try again now (the page became visible again: iOS suspends sockets in the background). */
  retryNow(): void {
    if (this.stopped || this.state === 'online' || this.state === 'unpaired') return;
    if (this.timer) clearTimeout(this.timer);
    this.attempt = 0;
    this.triedInRound = 0;
    this.moveTo(0); // the network may have changed: home is tried first again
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
    this.triedInRound = 0;
    this.moveTo(0);
    this.set('connecting');
    this.connect();
    return 'reconnected';
  }

  /** `opts.timeoutMs` (IDX-1247): a call that is known to take long (the last piece of a voice note) waits longer than the default. */
  call<M extends MethodName>(method: M, params: MethodParams<M>, opts?: { timeoutMs?: number }): Promise<MethodResult<M>> {
    if (!this.client || this.state !== 'online') return Promise.reject(new Error('offline'));
    // IDX-746: a method this Mac lacks is never sent; the screen gets a distinct "not supported" error, not a policy refusal.
    const missing = notSupported(this.compat, method);
    if (missing) return Promise.reject(missing);
    return opts ? this.client.call(method, params, opts) : this.client.call(method, params);
  }

  on<E extends EventName>(event: E, handler: (payload: EventPayload<E>) => void): () => void {
    const set = this.handlers.get(event) ?? new Set<AnyHandler>();
    this.handlers.set(event, set);
    set.add(handler as AnyHandler);
    const current = this.client;
    const off = current?.on(event, ((payload) => {
      if (this.client !== current) return;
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

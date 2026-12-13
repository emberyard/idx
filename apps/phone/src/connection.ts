import { PHONE_REMOTE } from '@idx/protocol/config';
import { createRpcClient, type RpcClient, type WebSocketLike } from '@idx/protocol/rpc';
import type { EventName, EventPayload, MethodName, MethodParams, MethodResult } from '@idx/protocol/schemas';

export type ConnState = 'connecting' | 'online' | 'offline' | 'unpaired';

type AnyHandler = (payload: unknown) => void;

const RETRY_MS = PHONE_REMOTE.app.retryMs;

/**
 * IDX-624: the phone's one socket to its Mac (`/ws` on the same origin; the paired-device cookie rides along). It reconnects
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
  /** Sockets replaced by `resume()` or a newer `connect()`: their late close must not schedule another reconnect. */
  private readonly abandoned = new WeakSet<RpcClient>();
  /** Unsubscribe for each handler on the live socket. A handler added before the socket existed can still be removed. */
  private readonly liveOff = new Map<string, Map<AnyHandler, () => void>>();
  state: ConnState = 'connecting';

  /**
   * `relay` (IDX-1685): a socket over the encrypted relay, or null when this phone has none. The page's own address is tried first; after
   * it fails, the next attempt goes through the relay, then the page's address again, so a phone away from home keeps trying both.
   */
  constructor(
    private readonly url: string,
    private readonly probePaired: () => Promise<boolean>,
    private readonly socket: (url: string) => WebSocketLike = (u) => new WebSocket(u),
    private readonly relay: () => WebSocketLike | null = () => null,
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

  private connect(): void {
    if (this.stopped) return;
    const previous = this.client;
    if (previous) {
      this.abandoned.add(previous);
      this.client = null;
      previous.close();
    }
    if (this.state !== 'online') this.set('connecting');
    const viaRelay = this.attempt % 2 === 1 ? this.relay() : null;
    const client = createRpcClient(viaRelay ?? this.socket(this.url));
    this.client = client;
    const attach = client.on.bind(client) as unknown as (event: string, handler: AnyHandler) => () => void;
    this.liveOff.clear();
    for (const [event, set] of this.handlers) {
      const offs = new Map<AnyHandler, () => void>();
      this.liveOff.set(event, offs);
      // IDX-1196: a frame that still arrives on a replaced socket is not applied beside the live one.
      for (const h of set) offs.set(h, attach(event, (payload) => { if (this.client === client) h(payload); }));
    }
    let opened = false;
    client.ready.then(() => {
      if (this.client !== client) return;
      opened = true;
      this.attempt = 0;
      this.set('online');
      for (const l of this.onlineListeners) l();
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
        const delay = RETRY_MS[Math.min(this.attempt, RETRY_MS.length - 1)]!;
        this.attempt += 1;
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

  /** `opts.timeoutMs` (IDX-1247): the last piece of a voice note waits longer than the default. */
  call<M extends MethodName>(method: M, params: MethodParams<M>, opts?: { timeoutMs?: number }): Promise<MethodResult<M>> {
    if (!this.client || this.state !== 'online') return Promise.reject(new Error('offline'));
    return opts ? this.client.call(method, params, opts) : this.client.call(method, params);
  }

  on<E extends EventName>(event: E, handler: (payload: EventPayload<E>) => void): () => void {
    const set = this.handlers.get(event) ?? new Set<AnyHandler>();
    this.handlers.set(event, set);
    const fn = handler as AnyHandler;
    set.add(fn);
    if (this.client) {
      let offs = this.liveOff.get(event);
      if (!offs) { offs = new Map(); this.liveOff.set(event, offs); }
      const current = this.client;
      offs.set(fn, current.on(event, ((payload) => { if (this.client === current) handler(payload); }) as (payload: EventPayload<E>) => void));
    }
    return () => {
      set.delete(fn);
      const offs = this.liveOff.get(event);
      offs?.get(fn)?.();
      offs?.delete(fn);
    };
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

/** The page answers 401 to an unpaired phone (the cookie was revoked or never set). */
export async function pairedNow(): Promise<boolean> {
  const r = await fetch('/', { method: 'HEAD', cache: 'no-store', credentials: 'same-origin' });
  return r.status !== 401;
}

export function socketUrl(loc: Location = window.location): string {
  return `${loc.protocol === 'https:' ? 'wss:' : 'ws:'}//${loc.host}/ws`;
}

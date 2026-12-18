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
 * IDX-1344: how a phone with several addresses for one Mac moves between them. Every field is optional; without them the
 * connection behaves as before (one connect window for every address, no background checks).
 */
export interface ConnectionOptions {
  /** How long one address gets to open and finish the handshake before the next is tried (default `PHONE_REMOTE.app.addressTryMs`). */
  tryMs?: (url: string) => number;
  /** Lower is preferred (home before Tailscale before away). Default: the order of the list. */
  rank?: (url: string) => number;
  /** While online on a less preferred address, the preferred ones are tried in the background this often; one that answers takes over. */
  betterEveryMs?: number;
  /** While online, the Mac is pinged this often; no answer within `resumePingMs` drops the socket (a network the system has not noticed is gone). */
  keepaliveMs?: number;
  /** IDX-1693: what the platform's socket said when it failed (an http status or its error text), if it said anything. Read once per failed attempt. */
  refusal?: (url: string) => string | null;
  /** IDX-1693: the way an address is (names the line shown when attempts keep failing). */
  way?: (url: string) => 'home' | 'tailscale' | 'relay' | 'away';
}

/** IDX-1693: why the last attempt on an address failed, for one plain line (never a token, code or full address). */
export interface AttemptFailure {
  url: string;
  kind: 'noOpen' | 'refused' | 'handshake' | 'closed';
  /** How long the attempt ran. */
  ms: number;
  what?: string;
}

type AttemptState = { opened: boolean; socketOpen: boolean; timedOut: boolean; url: string; at: number };

/** The answer to `probe`, or `fallback` when it does not come in `ms` (or fails): a hung question must not stall the next address. */
export function withinMs<T>(probe: () => Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise<T>((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    let p: Promise<T>;
    try { p = probe(); } catch { clearTimeout(timer); resolve(fallback); return; }
    p.then((v) => { clearTimeout(timer); resolve(v); }, () => { clearTimeout(timer); resolve(fallback); });
  });
}

/** The line for a failed attempt (words from `PHONE_REMOTE.app.why`). */
export function failureLine(f: AttemptFailure, way: 'home' | 'tailscale' | 'relay' | 'away'): string {
  const W = PHONE_REMOTE.app.why;
  const where = W[way];
  if (f.kind === 'refused') return W.refused(where, f.what ?? '');
  if (f.kind === 'handshake') return W.handshake(where);
  if (f.kind === 'noOpen') return W.noOpen(where, Math.max(1, Math.round(f.ms / 1000)));
  return W.closed(where);
}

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
    private readonly opts: ConnectionOptions = {},
  ) {
    this.urls = typeof url === 'string' ? [url] : [...url];
    if (this.urls.length === 0) throw new Error('Connection needs at least one address');
  }

  private urls: string[];
  /** IDX-1344: the background check for a preferred address, and the keepalive ping, while online. */
  private betterTimer: ReturnType<typeof setTimeout> | null = null;
  private keepTimer: ReturnType<typeof setTimeout> | null = null;
  /** A socket being tried on a preferred address while the current one stays in use. */
  private trial: RpcClient | null = null;
  /** Which address the current or last attempt used. */
  private index = 0;
  /** Addresses tried since the last time one worked or the wait began: a whole round without success waits before the next. */
  private triedInRound = 0;
  private openTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly addressListeners = new Set<(index: number) => void>();
  /** IDX-1693: the last failed attempt, and how many failed in a row since the phone was last online. */
  lastFailure: AttemptFailure | null = null;
  failedAttempts = 0;
  private readonly failureListeners = new Set<(f: AttemptFailure | null, count: number) => void>();

  /** Told when an attempt fails (and with `null` when the phone is online again). */
  onFailure(l: (f: AttemptFailure | null, count: number) => void): () => void {
    this.failureListeners.add(l);
    return () => { this.failureListeners.delete(l); };
  }

  /** The plain line saying why the phone is not connecting, once enough attempts failed; null when there is nothing to say. */
  whyLine(): string | null {
    const f = this.lastFailure;
    if (!f || this.state === 'online' || this.failedAttempts < PHONE_REMOTE.app.whyAfterFailures) return null;
    return failureLine(f, this.opts.way?.(f.url) ?? 'away');
  }

  private noteFailure(f: AttemptFailure | null): void {
    this.lastFailure = f;
    this.failedAttempts = f ? this.failedAttempts + 1 : 0;
    for (const l of this.failureListeners) l(f, this.failedAttempts);
  }

  /** The address in use (or being tried). */
  get activeUrl(): string { return this.urls[this.index]!; }
  get activeIndex(): number { return this.index; }

  /** Every address, in the order they are tried. */
  get addresses(): readonly string[] { return this.urls; }

  /**
   * IDX-1344: the Mac sent its current addresses. The list is replaced; the socket in use is kept (if its address is no longer
   * listed it stays at the end until it drops). Listeners hear the (possibly moved) index.
   */
  setUrls(next: readonly string[]): void {
    if (next.length === 0) return;
    const cur = this.activeUrl;
    const urls = [...new Set(next)];
    if (!urls.includes(cur)) urls.push(cur);
    const same = urls.length === this.urls.length && urls.every((u, i) => u === this.urls[i]);
    if (same) return;
    this.urls = urls;
    this.index = urls.indexOf(cur);
    this.triedInRound = 0;
    for (const l of this.addressListeners) l(this.index);
    if (this.state === 'online') this.scheduleBetter();
  }

  private tryMsOf(url: string): number { return this.opts.tryMs?.(url) ?? PHONE_REMOTE.app.addressTryMs; }
  private rankOf(i: number): number { return this.opts.rank ? this.opts.rank(this.urls[i]!) : i; }

  /** The preferred addresses ahead of the one in use, best first. */
  private betterThanActive(): number[] {
    const here = this.rankOf(this.index);
    return this.urls.map((_u, i) => i).filter((i) => i !== this.index && this.rankOf(i) < here).sort((a, b) => this.rankOf(a) - this.rankOf(b) || a - b);
  }

  private clearTimers(): void {
    if (this.betterTimer) clearTimeout(this.betterTimer);
    if (this.keepTimer) clearTimeout(this.keepTimer);
    this.betterTimer = null;
    this.keepTimer = null;
  }

  /** While online on a less preferred address: try the preferred ones after `betterEveryMs`. */
  private scheduleBetter(delay = this.opts.betterEveryMs): void {
    if (this.betterTimer) clearTimeout(this.betterTimer);
    this.betterTimer = null;
    if (!delay || this.stopped || this.state !== 'online' || this.betterThanActive().length === 0) return;
    this.betterTimer = setTimeout(() => { this.betterTimer = null; void this.tryBetter(); }, delay);
  }

  private scheduleKeepalive(): void {
    if (this.keepTimer) clearTimeout(this.keepTimer);
    this.keepTimer = null;
    const every = this.opts.keepaliveMs;
    if (!every || this.stopped) return;
    this.keepTimer = setTimeout(() => {
      this.keepTimer = null;
      const client = this.client;
      if (!client || this.state !== 'online') return;
      void client.call('host.ping', {}, { timeoutMs: PHONE_REMOTE.app.resumePingMs }).then(() => true, () => false).then((alive) => {
        if (this.client !== client || this.stopped) return;
        if (alive) this.scheduleKeepalive();
        else this.replaceDead(client); // a dead socket may never report its close: move on now (home first, then the next address)
      });
    }, every);
  }

  /**
   * IDX-1344: try the preferred addresses one at a time on a second socket while the current one stays in use. The first that
   * opens and finishes the handshake takes over; the old socket is then closed. Resolves to the index now in use.
   */
  async tryBetter(): Promise<number> {
    if (this.stopped || this.state !== 'online' || this.trial) return this.index;
    for (const i of this.betterThanActive()) {
      if (this.stopped || this.state !== 'online') break;
      const ok = await this.trialAt(i);
      if (ok) return this.index;
    }
    this.scheduleBetter();
    return this.index;
  }

  private trialAt(i: number): Promise<boolean> {
    const url = this.urls[i]!;
    return new Promise<boolean>((resolve) => {
      const client = createRpcClient(this.socket(url), { lenient: true });
      this.trial = client;
      let settled = false;
      const done = (ok: boolean): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (this.trial === client) this.trial = null;
        if (!ok) { this.abandoned.add(client); client.close(); }
        resolve(ok);
      };
      const timer = setTimeout(() => done(false), this.tryMsOf(url));
      client.onClose(() => done(false));
      client.ready.then(async () => {
        let n: Negotiated | null = null;
        if (this.app) {
          try { n = await negotiate((m, p) => client.call(m, p as never, { timeoutMs: PHONE_COMPAT.helloTimeoutMs }), this.app); } catch { return done(false); }
        }
        if (settled || this.stopped || this.state !== 'online' || this.urls[i] !== url) return done(false);
        settled = true;
        clearTimeout(timer);
        this.trial = null;
        this.adopt(client, this.urls.indexOf(url), n);
        resolve(true);
      }, () => done(false));
    });
  }

  /** The trial socket takes over: handlers move to it, the old one is closed without a reconnect, screens reload. */
  private adopt(client: RpcClient, i: number, n: Negotiated | null): void {
    const previous = this.client;
    if (previous) { this.abandoned.add(previous); previous.close(); }
    this.client = client;
    this.attachHandlers(client);
    this.watchClose(client, true);
    this.moveTo(i);
    if (n) {
      this.compat = n;
      for (const l of this.compatListeners) l(n);
    }
    this.attempt = 0;
    this.triedInRound = 0;
    this.scheduleKeepalive();
    this.scheduleBetter();
    for (const l of this.onlineListeners) l();
  }

  private attachHandlers(client: RpcClient): void {
    const attach = client.on.bind(client) as unknown as (event: string, handler: AnyHandler) => () => void;
    for (const [event, set] of this.handlers) {
      // `set.has(h)`: a handler removed after this socket opened stops here (its own off() reached only the socket it was added on).
      for (const h of set) attach(event, (payload) => { if (this.client === client && set.has(h)) h(payload); });
    }
  }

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
    this.clearTimers();
    if (this.trial) { this.abandoned.add(this.trial); this.trial.close(); this.trial = null; }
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
    const client = createRpcClient(this.socket(this.activeUrl), {
      lenient: true,
      onSkipped: (i) => this.noteSkip(i),
    });
    this.client = client;
    this.attachHandlers(client);
    const state: AttemptState = { opened: false, socketOpen: false, timedOut: false, url: this.activeUrl, at: Date.now() };
    // With more than one address a dead one must not hold the phone for the system's long connect wait: give up on it and try the next.
    if (this.openTimer) clearTimeout(this.openTimer);
    if (this.urls.length > 1) this.openTimer = setTimeout(() => { if (!state.opened && this.client === client) { state.timedOut = true; client.close(); } }, this.tryMsOf(this.activeUrl));
    const goOnline = (): void => {
      state.opened = true;
      if (this.openTimer) clearTimeout(this.openTimer);
      this.triedInRound = 0;
      this.attempt = 0;
      this.noteFailure(null);
      this.set('online');
      this.scheduleKeepalive();
      this.scheduleBetter();
      for (const l of this.onlineListeners) l();
    };
    client.ready.then(() => {
      state.socketOpen = true;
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
    this.watchClose(client, state);
  }

  /** What happens when the socket in use closes: try the next address, or wait and start again from home. */
  private watchClose(client: RpcClient, state: AttemptState | true): void {
    client.onClose(() => {
      if (this.abandoned.has(client)) return;
      if (this.client === client) this.client = null;
      this.clearTimers();
      if (this.stopped) return;
      const opened = state === true || state.opened;
      if (typeof state === 'object' && !opened) {
        const what = this.opts.refusal?.(state.url) ?? null;
        const ms = Date.now() - state.at;
        this.noteFailure({ url: state.url, ms, ...(state.socketOpen ? { kind: 'handshake' as const } : what ? { kind: 'refused' as const, what } : state.timedOut ? { kind: 'noOpen' as const } : { kind: 'closed' as const }) });
      }
      // IDX-1693: a question that hangs (a dead address) must not hold the next address back: no answer in time counts as still paired.
      void (opened ? Promise.resolve(true) : withinMs(() => this.probePaired(), PHONE_REMOTE.app.probeMs, true)).then((paired) => {
        // stop(), retryNow() or a newer socket can win while the pairing probe is still in flight.
        if (this.stopped || (this.client !== null && this.client !== client)) return;
        if (!paired) {
          this.set('unpaired');
          return;
        }
        // Lost a working connection: start again from home. Never reached: the next address, at once, until every one has been tried.
        if (opened) { this.triedInRound = 0; this.moveTo(0); } else this.triedInRound += 1;
        const nextAddress = !opened && this.triedInRound < this.urls.length;
        // IDX-1344: while other addresses are still to be tried the phone is connecting, not offline (no "Mac not reachable" flash on a switch).
        this.set(nextAddress || (opened && this.urls.length > 1) ? 'connecting' : 'offline');
        if (nextAddress) this.moveTo((this.index + 1) % this.urls.length);
        else if (!opened) { this.triedInRound = 0; this.moveTo(0); }
        // A working connection that drops tries home again at once when there are other addresses to fall to.
        const delay = nextAddress || (opened && this.urls.length > 1) ? 0 : retryDelay(this.attempt);
        if (!nextAddress) this.attempt += 1;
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
    if (alive || this.client !== client || this.stopped) {
      // IDX-1344: back in front on a less preferred address: the preferred ones are tried now (the phone may be home again).
      if (alive && this.client === client) void this.tryBetter();
      return 'kept';
    }
    this.replaceDead(client);
    return 'reconnected';
  }

  /** A socket that did not answer a ping is dropped without waiting for its close, and a new one opens at once from home. */
  private replaceDead(client: RpcClient): void {
    this.abandoned.add(client);
    this.client = null;
    client.close();
    this.clearTimers();
    if (this.timer) clearTimeout(this.timer);
    this.attempt = 0;
    this.triedInRound = 0;
    this.moveTo(0);
    this.set('connecting');
    this.connect();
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

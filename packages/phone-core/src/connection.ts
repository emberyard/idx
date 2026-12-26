import { PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_CONNECTION } from '@idx/protocol/config-phone-connection';
import { createRpcClient, RpcError, RpcErrorCode, type RpcClient, type WebSocketLike } from '@idx/protocol/rpc';
import { PHONE_COMPAT } from '@idx/protocol/config-compat';
import { negotiate, notSupported, type AppIdentity, type Negotiated } from './compat.ts';
import type { EventName, EventPayload, MethodName, MethodParams, MethodResult } from '@idx/protocol/schemas';

export type ConnState = 'connecting' | 'online' | 'offline' | 'unpaired';

type AnyHandler = (payload: unknown) => void;

const RETRY_MS = PHONE_REMOTE.app.retryMs;
const RACE = PHONE_CONNECTION.race;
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

/** One address being tried. `done` = it won, failed or was given up. */
interface Attempt { url: string; client: RpcClient; at: number; socketOpen: boolean; done: boolean; timer: ReturnType<typeof setTimeout> | null }
/** Ticket 1899: one go at every address, a moment apart, the first to finish the handshake wins. */
interface Round {
  at: number;
  /** Addresses not started yet, in order. */
  queue: string[];
  live: Set<Attempt>;
  stagger: ReturnType<typeof setTimeout> | null;
  /** "Is this phone still paired", asked once per round, from the first failure on, beside the addresses still being tried. */
  paired: Promise<boolean> | null;
}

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
 *
 * Ticket 1899: the addresses are raced (RFC 8305): the one that worked last goes first, the next starts `staggerMs` later or as soon as
 * one fails, at most `maxAtOnce` together, and the first to finish the handshake is used; the others are closed. Only addresses of
 * this Mac's own list are ever tried, and each socket is made by the same `socket` function as before, which holds the token rules.
 */
export class Connection {
  private client: RpcClient | null = null;
  private readonly handlers = new Map<string, Set<AnyHandler>>();
  private readonly stateListeners = new Set<(s: ConnState) => void>();
  private readonly onlineListeners = new Set<() => void>();
  private attempt = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  /** Bumped by `stop()`: an answer from before it is not used. */
  private epoch = 0;
  private round: Round | null = null;
  /** The address that worked last: tried first next time. */
  private lastGood: string | null = null;
  /** When the socket in use went online (one that drops at once must not start a tight loop). */
  private onlineAt = 0;
  private heard = 0;
  /**
   * The last moment the Mac was known to answer on the socket in use (a push, a ping), and when that socket went online: what is on screen is
   * that fresh, however much later a dead socket is noticed.
   */
  get heardAt(): number { return this.heard; }
  get onlineSince(): number { return this.onlineAt; }
  /** Calls waiting on a socket: refused at once when it is given up, not when the system reports its close (a dead one can take a minute). */
  private readonly waiting = new WeakMap<RpcClient, Set<() => void>>();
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
    const known = new Set(this.urls);
    this.urls = urls;
    this.index = urls.indexOf(cur);
    // A round under way: an address the Mac no longer has is not started, a new one still gets its turn.
    const round = this.round;
    if (round) {
      const started = new Set([...round.live].map((a) => a.url));
      const before = new Set(round.queue);
      round.queue = [...round.queue.filter((u) => urls.includes(u)), ...next.filter((u, i) => next.indexOf(u) === i && !known.has(u) && !before.has(u) && !started.has(u))];
    }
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
        if (alive) { this.heard = Date.now(); this.scheduleKeepalive(); }
        else this.replaceDead(client); // a dead socket may never report its close: move on now
      });
    }, every);
  }

  /**
   * IDX-1344: try the preferred addresses one at a time on a second socket while the current one stays in use. The first that
   * opens and finishes the handshake takes over; the old socket is then closed. Resolves to the index now in use.
   */
  async tryBetter(): Promise<number> {
    if (this.stopped || this.state !== 'online' || this.trial || this.round) return this.index;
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
      const client = this.open(url);
      this.trial = client;
      let settled = false;
      const done = (ok: boolean): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (this.trial === client) this.trial = null;
        if (!ok) this.drop(client);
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

  /** A socket for one address (never one outside this Mac's list: callers pass `this.urls` entries). */
  private open(url: string): RpcClient {
    return createRpcClient(this.socket(url), { lenient: true, onSkipped: (i) => this.noteSkip(i) });
  }

  /** Gives a socket up: closed, its late close is ignored, and what still waits on it is told now. */
  private drop(client: RpcClient): void {
    this.abandoned.add(client);
    client.close();
    for (const cut of [...(this.waiting.get(client) ?? [])]) cut();
  }

  /** This socket is the one in use from now on: handlers move to it, the old one is closed without a reconnect, screens reload. */
  private adopt(client: RpcClient, i: number, n: Negotiated | null): void {
    const previous = this.client;
    this.client = client;
    if (previous) this.drop(previous);
    this.attachHandlers(client);
    client.onClose(() => this.lost(client));
    this.moveTo(i);
    this.lastGood = this.urls[i]!;
    this.onlineAt = Date.now();
    this.heard = this.onlineAt;
    this.attempt = 0;
    if (n) {
      this.compat = n;
      for (const l of this.compatListeners) l(n);
    }
    if (this.lastFailure) this.noteFailure(null);
    if (this.state !== 'online') this.set('online');
    this.scheduleKeepalive();
    this.scheduleBetter(this.opts.betterEveryMs ? Math.min(RACE.betterSoonMs, this.opts.betterEveryMs) : undefined);
    for (const l of this.onlineListeners) l();
  }

  private attachHandlers(client: RpcClient): void {
    const attach = client.on.bind(client) as unknown as (event: string, handler: AnyHandler) => () => void;
    for (const [event, set] of this.handlers) {
      // `set.has(h)`: a handler removed after this socket opened stops here (its own off() reached only the socket it was added on).
      for (const h of set) attach(event, (payload) => { if (this.client === client && set.has(h)) { this.heard = Date.now(); h(payload); } });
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
    this.startRound();
  }

  stop(): void {
    this.stopped = true;
    this.epoch += 1;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.clearTimers();
    this.endRound();
    if (this.trial) { this.drop(this.trial); this.trial = null; }
    const client = this.client;
    this.client = null;
    if (this.state === 'online') this.state = 'connecting'; // nothing is connected now; listeners hear the next change
    if (client) this.drop(client);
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

  /** The addresses in the order to try: the last good one, then one of each other way (home, Tailscale, ...), then the rest. */
  private order(): string[] {
    const ranked = this.urls.map((_u, i) => i).sort((a, b) => this.rankOf(a) - this.rankOf(b) || a - b).map((i) => this.urls[i]!);
    const good = this.lastGood !== null && ranked.includes(this.lastGood) ? this.lastGood : null;
    const all = good === null ? ranked : [good, ...ranked.filter((u) => u !== good)];
    const wayOf = this.opts.way;
    if (!wayOf) return all;
    const seen = new Set<string>();
    const firsts = all.filter((u) => { const w = wayOf(u); if (seen.has(w)) return false; seen.add(w); return true; });
    return [...firsts, ...all.filter((u) => !firsts.includes(u))];
  }

  /** Starts a go at every address. A socket still in use (waking up) stays in use until one of them wins. */
  private startRound(): void {
    if (this.stopped) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.endRound();
    if (this.trial) { this.drop(this.trial); this.trial = null; }
    const round: Round = { at: Date.now(), queue: this.order(), live: new Set(), stagger: null, paired: null };
    this.round = round;
    if (!this.client) {
      this.moveTo(this.urls.indexOf(round.queue[0]!));
      this.set('connecting');
    }
    this.next(round);
  }

  /** Gives up what a round is still trying. */
  private endRound(): void {
    const round = this.round;
    this.round = null;
    if (!round) return;
    if (round.stagger) clearTimeout(round.stagger);
    for (const a of [...round.live]) this.giveUp(round, a);
  }

  private giveUp(round: Round, a: Attempt): void {
    a.done = true;
    if (a.timer) clearTimeout(a.timer);
    round.live.delete(a);
    this.drop(a.client);
  }

  /** Starts the next address of the round now, and plans the one after it. */
  private next(round: Round): void {
    if (this.round !== round) return;
    if (round.stagger) clearTimeout(round.stagger);
    round.stagger = null;
    if (round.live.size >= RACE.maxAtOnce) return; // the next one starts when a place is free
    const url = round.queue.shift();
    if (url !== undefined) this.tryAddress(round, url);
    if (this.round === round && round.queue.length > 0) round.stagger = setTimeout(() => this.next(round), RACE.staggerMs);
  }

  private tryAddress(round: Round, url: string): void {
    const client = this.open(url);
    const a: Attempt = { url, client, at: Date.now(), socketOpen: false, done: false, timer: null };
    round.live.add(a);
    // A dead address must not hold a place for the system's long connect wait. With one address and no window of its own: the system's wait, as before.
    const limit = this.urls.length > 1 ? this.tryMsOf(url) : this.opts.tryMs ? RACE.soloTryMs : 0;
    if (limit > 0) a.timer = setTimeout(() => this.failed(round, a, true), limit);
    client.onClose(() => this.failed(round, a, false));
    client.ready.then(async () => {
      a.socketOpen = true;
      let n: Negotiated | null = null;
      // The handshake first: screens load only once the Mac's features are known.
      if (this.app) n = await negotiate((m, p) => client.call(m, p as never, { timeoutMs: PHONE_COMPAT.helloTimeoutMs }), this.app);
      if (a.done || this.round !== round) return;
      const i = this.urls.indexOf(url);
      if (i < 0) return this.failed(round, a, false); // the Mac's list changed meanwhile
      a.done = true;
      if (a.timer) clearTimeout(a.timer);
      round.live.delete(a);
      this.endRound();
      this.adopt(client, i, n);
    }).catch(() => this.failed(round, a, false));
  }

  private failed(round: Round, a: Attempt, timedOut: boolean): void {
    if (a.done || this.round !== round) return;
    const what = this.opts.refusal?.(a.url) ?? null;
    this.giveUp(round, a);
    if (!this.client) {
      this.noteFailure({ url: a.url, ms: Date.now() - a.at, ...(a.socketOpen ? { kind: 'handshake' as const } : what ? { kind: 'refused' as const, what } : timedOut ? { kind: 'noOpen' as const } : { kind: 'closed' as const }) });
    }
    // IDX-1693: a question that hangs (a dead address) must not hold anything back: no answer in time counts as still paired.
    round.paired ??= withinMs(() => this.probePaired(), PHONE_REMOTE.app.probeMs, true);
    if (round.queue.length > 0) this.next(round);
    else if (round.live.size === 0) this.roundOver(round);
  }

  /** Every address failed: wait and try again, unless the Mac says this phone is no longer paired. */
  private roundOver(round: Round): void {
    this.round = null;
    if (this.client) return; // the old socket is still being asked (waking up); its ping decides
    const epoch = this.epoch;
    this.retryIn(retryDelay(this.attempt));
    this.attempt += 1;
    void round.paired?.then((paired) => {
      if (epoch !== this.epoch || this.client !== null) return;
      if (paired) { if (this.round === null) this.set('offline'); return; }
      if (this.timer) clearTimeout(this.timer);
      this.timer = null;
      this.endRound();
      this.set('unpaired');
    });
  }

  private retryIn(ms: number): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.startRound(), ms);
  }

  /** The socket in use closed: try again at once when there are several addresses, else after the first wait. */
  private lost(client: RpcClient): void {
    if (this.abandoned.has(client) || this.client !== client) return;
    this.client = null;
    this.clearTimers();
    for (const cut of [...(this.waiting.get(client) ?? [])]) cut();
    if (this.stopped) return;
    // While other addresses are to be tried the phone is connecting, not offline (no "Mac not reachable" flash on a switch).
    const several = this.urls.length > 1;
    this.set(several || this.round ? 'connecting' : 'offline');
    if (this.round) return; // already on it (waking up)
    this.retryIn(several && Date.now() - this.onlineAt >= RACE.roundKeepMs ? 0 : retryDelay(this.attempt));
    if (!several) this.attempt += 1;
  }

  /** Try again now (the page became visible again: iOS suspends sockets in the background). */
  retryNow(): void {
    if (this.stopped || this.state === 'online' || this.state === 'unpaired') return;
    this.attempt = 0;
    this.startRound();
  }

  /**
   * IDX-624 S2: the phone woke up (page visible again, back from the bfcache, network back). A socket iOS froze can still look open, so
   * an "online" one must answer a ping within `wakePingMs`. Ticket 1899: a moment after the ping is sent the addresses are raced too, so
   * a dead socket costs nothing extra: whichever answers first is used. Resolves to what happened.
   */
  async resume(): Promise<'kept' | 'reconnected' | 'retried' | 'skipped'> {
    if (this.stopped || this.state === 'unpaired') return 'skipped';
    const client = this.client;
    if (this.state !== 'online' || !client) {
      if (!this.round || Date.now() - this.round.at >= RACE.roundKeepMs) this.retryNow();
      return 'retried';
    }
    const head = setTimeout(() => { if (this.client === client && !this.round) this.startRound(); }, RACE.wakeHeadStartMs);
    const alive = await client.call('host.ping', {}, { timeoutMs: RACE.wakePingMs }).then(() => true, () => false);
    clearTimeout(head);
    if (this.client !== client || this.stopped) return 'reconnected';
    if (!alive) {
      this.replaceDead(client);
      return 'reconnected';
    }
    this.heard = Date.now();
    this.endRound();
    // IDX-1344: back in front on a less preferred address: the preferred ones are tried now (the phone may be home again).
    void this.tryBetter();
    return 'kept';
  }

  /** A socket that did not answer a ping is dropped without waiting for its close; a race already under way goes on, else one starts. */
  private replaceDead(client: RpcClient): void {
    this.client = null;
    this.drop(client);
    this.clearTimers();
    this.attempt = 0;
    if (this.round) this.set('connecting');
    else this.startRound();
  }

  /** `opts.timeoutMs` (IDX-1247): a call that is known to take long (the last piece of a voice note) waits longer than the default. */
  call<M extends MethodName>(method: M, params: MethodParams<M>, opts?: { timeoutMs?: number }): Promise<MethodResult<M>> {
    if (!this.client || this.state !== 'online') return Promise.reject(new Error('offline'));
    // IDX-746: a method this Mac lacks is never sent; the screen gets a distinct "not supported" error, not a policy refusal.
    const missing = notSupported(this.compat, method);
    if (missing) return Promise.reject(missing);
    const client = this.client;
    const waiting = this.waiting.get(client) ?? new Set<() => void>();
    this.waiting.set(client, waiting);
    return new Promise<MethodResult<M>>((resolve, reject) => {
      const cut = (): void => { waiting.delete(cut); reject(new RpcError(RpcErrorCode.Closed, 'Connection closed')); };
      waiting.add(cut);
      (opts ? client.call(method, params, opts) : client.call(method, params)).then(
        (v) => { waiting.delete(cut); resolve(v); },
        (e: unknown) => { waiting.delete(cut); reject(e instanceof Error ? e : new Error(String(e))); },
      );
    });
  }

  on<E extends EventName>(event: E, handler: (payload: EventPayload<E>) => void): () => void {
    const set = this.handlers.get(event) ?? new Set<AnyHandler>();
    this.handlers.set(event, set);
    set.add(handler as AnyHandler);
    const current = this.client;
    const off = current?.on(event, ((payload) => {
      if (this.client !== current || !set.has(handler as AnyHandler)) return;
      this.heard = Date.now();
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

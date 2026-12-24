import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer as createNetServer } from 'node:net';
import { networkInterfaces, type NetworkInterfaceInfo } from 'node:os';
import { encode } from 'uqr';
import { PHONE_REMOTE, isTailscaleIPv4 } from '@idx/protocol/config';
import { PHONE_RELAY, cleanRelayBase, encodeRelayPairing } from '@idx/protocol/config-phone-relay';
import { b64urlEncode } from '@idx/phone-relay';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import type { PhoneFolder, PhonePairing, PhoneRemoteStatus, PhoneTailscale, Project } from '@idx/protocol/schemas';
import type { Broadcast, Log } from '../context.js';
import type { Db } from '../db/database.js';
import { phoneAppStatus } from '@idx/protocol/config-compat';
import { listPhoneFolders } from './folders.js';
import { type Gateway, type PairRefusal, startGateway } from './gateway.js';

/** IDX-1365: how long the Mac shows a refused pairing attempt. */
/** Ticket 1819: how long the Mac waits before removing a phone that asked to be forgotten, so the phone reads the answer first. */
const FORGET_SELF_DELAY_MS = 250;
const PAIR_REFUSAL_SHOWN_MS = 15 * 60_000;
/** IDX-1369: repeated refusals are announced at most this often. */
const REFUSAL_BROADCAST_MS = 5_000;
import { RelayBridge } from './relay-bridge.js';
import type { NightlyUpdateDeps } from './nightly-updates.js';
import { type GuardAccount, type GuardContext, guardCall } from './guard.js';
import { PairingCodes } from './pairing.js';
import { PhonePush, type PhonePushDeps, alertState } from './phone-push.js';
import { PhoneStore, findOnFor, type LinkSealer, type StoredDevice } from './phone-store.js';
import { PhoneStepUp, validStepUpKey, type IssuedStepUp, type StepUpAction } from './step-up.js';
import { PHONE_LINK, linkPairingUrl } from '@idx/protocol/config-phone-link';
import { probeTailscale } from './tailscale.js';
import { FindRequests } from './find-requests.js';
import { macDisplayName, type Advertiser } from './advertise.js';
import { PHONE_FIND, findPairingOn, findServiceType, findTxt } from '@idx/protocol/config-phone-find';
import { cleanAddress, isPlainHome, wayOf } from '@idx/protocol/phone-ways';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PHONE_UPDATES } from '@idx/protocol/config-phone-updates';
import { ENV_SHIPPED_BUILD } from '@idx/protocol/config';

export type PhoneChannel = keyof typeof PHONE_REMOTE.channelPorts;

/** A quick bind on `host:port`, closed at once: true when it bound. */
function bindable(port: number, host: string): Promise<boolean> {
  return new Promise((ok) => {
    const probe = createNetServer();
    probe.once('error', () => ok(false));
    probe.listen(port, host, () => probe.close(() => ok(true)));
  });
}

/**
 * IDX-1364: nobody else holds `port` in a way the listener on `host` would share. macOS lets a loopback bind succeed beside another
 * app's wildcard listener (and then takes that app's loopback traffic, e.g. its Tailscale Serve), and (D-7) lets a wildcard bind
 * succeed beside another app's loopback-only listener (whose loopback traffic then splits). So a loopback listener checks the
 * wildcard, and a wildcard listener checks loopback, before binding.
 */
export function portFree(port: number, host: string): Promise<boolean> {
  return bindable(port, host === PHONE_REMOTE.loopbackHost ? PHONE_REMOTE.lanHost : PHONE_REMOTE.loopbackHost);
}

/** IDX-1364 D-6: another channel's default port (main or sealed): never this channel's to keep, even when stored. */
export function otherChannelPort(port: number, channel: PhoneChannel): boolean {
  for (const [c, p] of Object.entries(PHONE_REMOTE.channelPorts)) {
    if (c !== channel && (port === p || port === p + PHONE_FIND.sealedPortOffset)) return true;
  }
  return false;
}

/**
 * IDX-1364: the ports to try, in order: the stored one, this channel's default, then the shared fallback range. Never a port another
 * channel uses by default, the stored one included (D-6: a Nightly that saved 47624 must not take the regular app's port when it
 * happens to start first), so one IDX never takes the next one's port.
 */
export function phonePortCandidates(stored: number, channel: PhoneChannel): number[] {
  const out = [stored, PHONE_REMOTE.channelPorts[channel]];
  for (let i = 0; i < PHONE_REMOTE.portFallback.count; i += 1) out.push(PHONE_REMOTE.portFallback.from + i);
  return [...new Set(out)].filter((p) => !otherChannelPort(p, channel));
}

export interface PhoneServiceDeps {
  db: Db;
  now: () => number;
  log: Log;
  broadcast: Broadcast;
  home: string;
  /** Every project (archived too): their folders decide which folders a phone may add. */
  projects: () => Project[];
  /** The host's own RPC socket URL with its token (the gateway's upstream). */
  upstreamUrl: () => string;
  staticDir: string | null;
  /** Tests: Tailscale facts without running the CLI. */
  tailscale?: ((port: number) => Promise<PhoneTailscale>) | undefined;
  /** Tests: the Mac's LAN addresses. */
  lanAddresses?: (() => string[]) | undefined;
  /** ENV_PHONE_LOOPBACK_PAIRING (tests only). */
  loopbackPairing?: boolean | undefined;
  /** The account a phone's new chat would run on (`undefined` = the default account); null = none. */
  account?: ((id: string | undefined) => GuardAccount | null) | undefined;
  /** IDX-679: the Mac's safety prefs, to apply the desktop's Bypass rule to a phone. */
  bypass?: GuardContext['bypass'];
  terminalChat?: GuardContext['terminalChat'];
  /** IDX-1689: a started chat's facts and its account's remembered model list (the guard's model-change rule). */
  modelChange?: GuardContext['modelChange'];
  /** IDX-1113: pictures a phone sent (the guard turns a message's picture ids into paths). */
  attachments?: GuardContext['attachments'];
  /** A phone answered a request: the approvals log records it as from the phone. */
  onAnswer?: ((permissionId: string, decision: string) => void) | undefined;
  /** IDX-732: a phone call named this chat (the time ledger's "answered from the phone"). */
  onSessionCall?: ((sessionId: string) => void) | undefined;
  /** IDX-997: whether Labs Browser chat is on. */
  desktopEnabled?: (() => boolean) | undefined;
  /** IDX-624 S2: alerts (names, badge, the attention at start, and in tests a fake push service). */
  push: Omit<PhonePushDeps, 'store' | 'now' | 'log'>;
  /**
   * IDX-1113: the Nightly channel folder (`PHONE_UPDATES.env`, set only by the Nightly desktop app). When set, this host serves
   * the IDX Nightly iPhone app's updates and its phone port defaults to `PHONE_UPDATES.nightlyPort`. Default: the env value.
   */
  nightlyDir?: string | null | undefined;
  /**
   * IDX-1364: which IDX this host belongs to; picks the default phone port (`PHONE_REMOTE.channelPorts`). Default: Nightly when
   * `nightlyDir` is set, the regular app for a shipped build (`ENV_SHIPPED_BUILD`), otherwise dev.
   */
  channel?: PhoneChannel | undefined;
  /**
   * IDX-1362: phone access for a Mac whose owner never switched it: on (the encrypted listener and the advert; never the plain path).
   * Default true. Test hosts and live scripts pass false (start-host: VITEST or `ENV_PHONE_DEFAULT_OFF`), so they never listen unasked.
   */
  defaultOn?: boolean | undefined;
  /** IDX-1347: seals phones' sealed-path secrets with the Mac's secrets key. Absent = no sealed pairing (home Wi-Fi QRs are plain). */
  linkSealer?: (LinkSealer & { wait: (ms: number) => Promise<boolean> }) | undefined;
  /** IDX-1113: the folder with the Nightly signing key (tests). Default ~/`PHONE_UPDATES.keysDir`. */
  nightlyKeysDir?: string | undefined;
  /** IDX-1113: this Mac's Bonjour name (`scutil --get LocalHostName`), allowed as `<name>.local:<port>` in home Wi-Fi mode. */
  localHostName?: (() => string | null) | undefined;
  /** IDX-1356: the Bonjour advert while phone access is on. Null or absent = none (tests). */
  advertiser?: Advertiser | null | undefined;
  /** IDX-1356: the Mac app is open (someone can see the find prompt). Absent = never: a find request is answered "Open IDX on the Mac". */
  macOpen?: (() => boolean) | undefined;
  /** IDX-1356 tests: the Mac's name in the advert, the service type, a shorter request life. */
  macName?: (() => string | null) | undefined;
  findType?: string | undefined;
  findRequestMs?: number | undefined;
  /** Tests: a roomier exchange budget for tests that are not about the budget. */
  findExchanges?: Partial<Record<keyof typeof PHONE_FIND.exchanges, number>> | undefined;
}

let bonjourName: string | null | undefined;
/** This Mac's Bonjour name, read once (`scutil --get LocalHostName`). Null off macOS or when it fails. */
export function localHostName(): string | null {
  if (bonjourName !== undefined) return bonjourName;
  bonjourName = null;
  if (process.platform === 'darwin') {
    try { bonjourName = execFileSync('scutil', ['--get', 'LocalHostName'], { encoding: 'utf8', timeout: PHONE_V2.routeTimeoutMs }).trim().toLowerCase() || null; } catch { bonjourName = null; }
  }
  return bonjourName;
}

let routeCache: { at: number; name: string | null } | null = null;

/** The interface that owns the default route (`en0` on a Mac). Null when `route` is missing or slow. */
export function defaultRouteInterface(now = Date.now()): string | null {
  if (routeCache && now - routeCache.at < PHONE_V2.routeCacheMs) return routeCache.name;
  let name: string | null = null;
  if (process.platform === 'darwin' || process.platform === 'linux') {
    try {
      const out = execFileSync('route', ['-n', 'get', 'default'], { encoding: 'utf8', timeout: PHONE_V2.routeTimeoutMs });
      name = /^interface:\s+(\S+)/m.exec(out)?.[1] ?? null;
    } catch { name = null; }
  }
  routeCache = { at: now, name };
  return name;
}

/**
 * IPv4 addresses a phone on the same Wi-Fi can reach (not loopback, not Tailscale's 100.64/10).
 * Addresses on the default-route interface come first: that is the Wi-Fi the QR code should name.
 */
export function lanAddresses(opts?: { interfaces?: NodeJS.Dict<NetworkInterfaceInfo[]>; defaultInterface?: string | null }): string[] {
  const ifaces = opts?.interfaces ?? networkInterfaces();
  const preferred = opts && 'defaultInterface' in opts ? opts.defaultInterface : defaultRouteInterface();
  const first: string[] = [];
  const rest: string[] = [];
  for (const [name, list] of Object.entries(ifaces)) {
    for (const a of list ?? []) {
      if (a.family !== 'IPv4') continue;
      if (a.internal) continue;
      if (isTailscaleIPv4(a.address)) continue;
      const bucket = name === preferred ? first : rest;
      bucket.push(a.address);
    }
  }
  // A phone on Wi-Fi can open a private address. A public or VPN address on the default route is a worse QR target.
  const privateEnough = (ip: string): boolean => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[0-1])\.)/.test(ip);
  const ordered = [...first, ...rest];
  return [...ordered.filter(privateEnough), ...ordered.filter((ip) => !privateEnough(ip))];
}

/** The address a pairing QR opens. HTTPS Tailscale only when `serve` is already forwarding that port. */
export function pairingBase(
  s: { port: number; lanUrls: readonly string[]; sealedUrls?: readonly string[] | undefined; tailscale: { running: boolean; dnsName?: string | undefined; serving?: boolean | undefined } },
  via: 'tailscale' | 'lan' | 'away',
  loopback: boolean,
  away?: string | undefined,
  /** IDX-1365: the main listener's Wi-Fi addresses when it listens there with the plain path refused (Nightly), else none. */
  mainOnWifi: readonly string[] = [],
): string | undefined {
  if (via === 'away') return away;
  if (via === 'tailscale') {
    if (s.tailscale.running && s.tailscale.serving === true && s.tailscale.dnsName) return `https://${s.tailscale.dnsName}`;
    if (loopback) return `http://${PHONE_REMOTE.loopbackHost}:${s.port}`;
    return undefined;
  }
  // IDX-1364: with unencrypted home Wi-Fi off, the encrypted listener's address (the QR then pairs only inside the seal). IDX-1365: where
  // the main listener is on the Wi-Fi anyway with its plain path refused (Nightly), its address: an iPhone app from before the QR carried
  // the room (the 23 Nov Nightly) first asks `/api/info` at the QR's address, which only the main listener answers (the encrypted one
  // stays silent), then pairs inside the seal there (`/v1/link` answers on both).
  return s.lanUrls[0] ?? mainOnWifi[0] ?? s.sealedUrls?.[0];
}

/**
 * IDX-624: Settings ▸ Phone and the gateway's life. Off by default: no socket listens until the user turns it on, and then on
 * 127.0.0.1 only unless "Also allow home Wi-Fi" is on. Pairing codes are one-time; devices can be removed at once.
 */
export class PhoneService {
  readonly store: PhoneStore;
  /** IDX-624 S2: alerts to paired phones (`observe` gets every host broadcast). */
  readonly push: PhonePush;
  private readonly pairing: PairingCodes;
  /** IDX-1335 (finding 5): step-up challenges for Run without asking from a phone. */
  private readonly stepUp: PhoneStepUp;
  private gateway: Gateway | null = null;
  private bridge: RelayBridge | null = null;
  private error: string | undefined;
  /** IDX-1364: this host's channel (its default phone port). */
  private readonly channel: PhoneChannel;
  private tailscaleCache: { at: number; port: number; value: PhoneTailscale } | null = null;
  private changeTimer: ReturnType<typeof setTimeout> | null = null;
  private applying: Promise<void> = Promise.resolve();

  private readonly nightlyDir: string | null;
  /** IDX-1356: the find prompt (one at a time, throttled). */
  readonly find: FindRequests;
  private advertName: string | null = null;

  /** IDX-1365: the last refused pairing attempt (kept in memory only; shown for PAIR_REFUSAL_SHOWN_MS). */
  private refusal: { at: number; reason: PairRefusal; count: number } | null = null;
  /** IDX-1369: when refusals were last broadcast (repeats within REFUSAL_BROADCAST_MS are counted, not each sent). */
  private refusalSentAt = 0;
  /** IDX-1369 (review 3, F-1): when the live code was last ended because it came in the clear on the Wi-Fi. */
  private codeEndedAt: number | null = null;
  /** IDX-1365: when this Mac app started (a phone seen since then counts as connected in this session). */
  private readonly startedAt: number;

  constructor(private readonly deps: PhoneServiceDeps) {
    this.startedAt = deps.now();
    this.nightlyDir = deps.nightlyDir !== undefined ? deps.nightlyDir : process.env[PHONE_UPDATES.env] || null;
    this.channel = deps.channel ?? (this.nightlyDir ? 'nightly' : process.env[ENV_SHIPPED_BUILD] === '1' ? 'stable' : 'dev');
    this.store = new PhoneStore(deps.db, PHONE_REMOTE.channelPorts[this.channel], deps.linkSealer ?? null, deps.defaultOn ?? true);
    this.pairing = new PairingCodes(deps.now);
    this.stepUp = new PhoneStepUp({ macId: () => this.store.stepUpMacId(), now: deps.now });
    this.push = new PhonePush({ ...deps.push, store: this.store, now: deps.now, log: deps.log });
    this.find = new FindRequests({ store: this.store, now: deps.now, macOpen: () => deps.macOpen?.() === true, onChange: () => this.changed(), requestMs: deps.findRequestMs, exchanges: deps.findExchanges });
  }

  /** IDX-1356: this channel's Bonjour service type (the Nightly Mac app and the stable one never see each other's phones). */
  findType(): string {
    return this.deps.findType ?? findServiceType(this.nightlyDir ? 'nightly' : 'stable');
  }

  private stopAdvert(): void {
    this.deps.advertiser?.stop();
    this.advertName = null;
  }

  /** Advertise the sealed listener (only when it listens and phones' secrets can be kept sealed). */
  private startAdvert(): void {
    const port = this.gateway?.sealedPort ?? null;
    const name = (this.deps.macName ?? macDisplayName)();
    if (!this.deps.advertiser || port === null || !name) return;
    this.deps.advertiser.start({ name, type: this.findType(), port, txt: findTxt(this.store.findId(), findPairingOn() && this.store.config().findPair === true) });
    this.advertName = name;
  }

  async answerFind(id: string, pick: string | null): Promise<PhoneRemoteStatus> {
    this.find.answer(id, pick);
    const s = await this.status();
    this.deps.broadcast('phone.changed', s);
    return s;
  }

  /** R4-10: Esc or "Not now": the request ends without counting as a refusal against the phone. */
  async laterFind(id: string): Promise<PhoneRemoteStatus> {
    this.find.later(id);
    const s = await this.status();
    this.deps.broadcast('phone.changed', s);
    return s;
  }

  async clearFind(id: string): Promise<PhoneRemoteStatus> {
    this.store.clearFind(id);
    const s = await this.status();
    this.deps.broadcast('phone.changed', s);
    return s;
  }

  /** IDX-1334: open phone sockets right now (direct and through the relay, which hands its phones to the gateway). */
  liveConnections(): number {
    const g = this.gateway;
    return g ? this.store.devices().reduce((n, d) => n + g.connections(d.id), 0) : 0;
  }

  /** Start listening if the user left it on. Never throws (a busy port is shown in Settings). */
  async start(): Promise<void> {
    await this.apply();
  }

  async close(): Promise<void> {
    if (this.changeTimer) clearTimeout(this.changeTimer);
    await this.applying;
    this.stopTailscaleTimer();
    this.stopRelay();
    this.stopAdvert();
    this.find.close();
    const g = this.gateway;
    this.gateway = null;
    await g?.close();
  }

  private apply(): Promise<void> {
    this.applying = this.applying.then(async () => {
      this.stopRelay();
      this.stopAdvert();
      this.stopTailscaleTimer();
      this.find.close();
      const old = this.gateway;
      this.gateway = null;
      await old?.close();
      this.error = undefined;
      // IDX-1364 D-6: a saved port that is another channel's default (the 23 Nov Nightly saved 47624) moves to this channel's own
      // default, once and for good. A custom port that is no channel's default is kept.
      if (this.store.damaged()) this.deps.log('phone remote: the phone settings could not be read; phone access stays off until it is switched on');
      if (otherChannelPort(this.store.config().port, this.channel)) this.store.setConfig({ port: PHONE_REMOTE.channelPorts[this.channel] });
      const cfg = this.store.config();
      if (!cfg.enabled) return;
      const host = this.lanBound(cfg) ? PHONE_REMOTE.lanHost : PHONE_REMOTE.loopbackHost;
      // IDX-1364: the stored port first; if another app (or another IDX) holds it, this channel's default, then the fallback range. The
      // QR, the advert and the addresses sent to phones all carry the port actually bound; the stored port is kept for next time.
      const candidates = phonePortCandidates(cfg.port, this.channel);
      for (let i = 0; i < candidates.length; i += 1) {
        const port = candidates[i]!;
        try {
          // A port another app holds on any address that would share traffic with this listener counts as taken (see portFree).
          if (!(await portFree(port, host))) throw Object.assign(new Error('port in use'), { code: 'EADDRINUSE' });
          this.gateway = await this.listen(cfg, host, port);
          break;
        } catch (err) {
          const code = (err as { code?: unknown }).code;
          if (code === 'EADDRINUSE' && i < candidates.length - 1) continue;
          this.error = code === 'EADDRINUSE' ? PHONE_REMOTE.copy.portBusy(cfg.port) : String((err as Error).message ?? err);
          this.deps.log('phone remote could not listen', err);
          return;
        }
      }
      const gateway = this.gateway;
      if (!gateway) return;
      if (gateway.port !== cfg.port) this.deps.log(`phone remote: port ${cfg.port} is taken, using ${gateway.port}`);
      this.deps.log(`phone remote listening on ${host}:${gateway.port}${gateway.sealedPort !== null ? ` (sealed on ${gateway.sealedPort})` : ''}`);
      this.startAdvert();
      this.syncRelay();
      void this.tailscale(gateway.port, true).catch(() => undefined); // learn the Tailscale name for the Host check
      // IDX-1683: and keep it current while the phone feature is on (no need to open Settings after Tailscale is installed).
      const gwPort = gateway.port;
      this.tailscaleTimer = setInterval(() => { void this.tailscale(gwPort, true).catch(() => undefined); }, PHONE_REMOTE.tailscale.refreshMs);
      this.tailscaleTimer.unref?.();
    });
    return this.applying;
  }

  /**
   * IDX-1364: the main listener binds every network when home Wi-Fi is allowed, and on a Nightly host also without it, because the IDX
   * Nightly iPhone app's update address is built in (`<mac>.local:47625`). Its plain path is then refused on the local network exactly
   * as with "plain home Wi-Fi" off (#1347): only the signed update routes, the probe and the sealed link answer there.
   */
  private lanBound(cfg: { lan: boolean }): boolean {
    return cfg.lan || this.nightlyDir !== null;
  }

  private listen(cfg: ReturnType<PhoneStore['config']>, host: string, port: number): Promise<Gateway> {
    return startGateway(host, port, {
      store: this.store,
      pairing: this.pairing,
      staticDir: this.deps.staticDir,
      upstreamUrl: this.deps.upstreamUrl,
      guard: (method, params, caller) => guardCall(method, params, { folders: async () => this.folders().map((f) => f.path), account: this.deps.account, bypass: this.deps.bypass, terminalChat: this.deps.terminalChat, modelChange: this.deps.modelChange, attachments: this.deps.attachments, caller, stepUp: this.stepUpGate() }),
      onStop: (sessionId) => this.push.noteOwnStop(sessionId),
      allowedHosts: (port) => this.allowedHosts(port),
      macLogin: () => this.tailscaleCache?.value.selfLogin,
      refreshMacLogin: () => this.refreshLogin(port),
      awayHost: () => this.awayHost(),
      addresses: () => this.phoneAddresses(),
      onUnknownHost: (h) => { if (h.split(':')[0]!.endsWith('.ts.net')) void this.tailscale(port, false, true).catch(() => undefined); },
      onAnswer: this.deps.onAnswer,
      onSessionCall: this.deps.onSessionCall,
      ...(this.deps.desktopEnabled ? { desktopEnabled: this.deps.desktopEnabled } : {}),
      ...(this.nightlyDir ? { nightly: this.nightlyUpdates(this.nightlyDir) } : {}),
      stepUpMacId: () => this.store.stepUpMacId(),
      relayBase: () => { const r = this.store.config().relay; return r ? cleanRelayBase(r) : null; },
      plainHome: () => { const c = this.store.config(); return c.lan && c.plainHome === true; },
      onPairRefused: (reason) => this.noteRefusal(reason),
      onCodeExposed: () => { this.dropCode(); this.codeEndedAt = this.deps.now(); this.changed(); },
      // IDX-1356: the sealed listener and advert, on every network, only where the owner already let phones on his Wi-Fi in, paired one
      // by finding, or turned "Let phones on this Wi-Fi find this Mac" on (R4-6); only with the Mac's secrets key.
      ...(this.deps.linkSealer && findOnFor(cfg, this.store.enabledChosen()) ? { sealed: {
        host: PHONE_REMOTE.lanHost,
        port: port + PHONE_FIND.sealedPortOffset,
        scope: this.findType(),
        requests: this.find,
        onFindPaired: () => { if (!this.store.config().findPaired) this.store.setConfig({ findPaired: true }); },
        pairAllowed: () => findPairingOn() && this.store.config().findPair === true,
        sealingReady: async () => this.store.linkSealingReady() || await (this.deps.linkSealer?.wait(PHONE_LINK.sealerWaitMs) ?? Promise.resolve(false)),
        addresses: (p: number) => this.lan().map((ip) => `http://${ip}:${p}`),
        // Ticket 1376: the addresses this listener answers on, read per upgrade for its Origin rule: the Wi-Fi ones (as in the QR) and
        // Tailscale's when it listens on every interface, or only its own address when bound to one.
        ownAddresses: () => PHONE_REMOTE.lanHost !== '0.0.0.0' ? [PHONE_REMOTE.lanHost] : [
          ...this.lan(),
          ...Object.values(networkInterfaces()).flatMap((l) => (l ?? []).filter((a) => a.family === 'IPv4' && isTailscaleIPv4(a.address)).map((a) => a.address)),
        ],
      } } : {}),
      now: this.deps.now,
      log: this.deps.log,
      onChange: () => this.changed(),
    });
  }

  /**
   * The Host names a phone may use (DNS rebinding guard): loopback with the port, this Mac's Tailscale name (from the last
   * read-only probe), and, only in home Wi-Fi mode, its LAN addresses with the port.
   */
  allowedHosts(port: number): ReadonlySet<string> {
    const out = new Set<string>([`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]);
    const dns = this.tailscaleCache?.value.dnsName?.toLowerCase();
    if (dns) { out.add(dns); out.add(`${dns}:443`); }
    const away = this.awayHost();
    if (away) { out.add(away); out.add(`${away}:443`); }
    if (this.lanBound(this.store.config())) {
      for (const ip of this.lan()) out.add(`${ip}:${port}`);
      // IDX-1113: the Nightly iPhone app has its update address built in, so it names this Mac by its Bonjour name.
      const bonjour = (this.deps.localHostName ?? localHostName)();
      if (bonjour) out.add(`${bonjour}.local:${port}`);
    }
    return out;
  }

  /** IDX-1113: the Nightly phone-update routes (key read per request: it may be made after the host started). */
  private nightlyUpdates(dir: string): NightlyUpdateDeps {
    const keyFile = join(this.deps.nightlyKeysDir ?? join(this.deps.home, PHONE_UPDATES.keysDir), PHONE_UPDATES.privateKey);
    return {
      dir,
      privateKey: () => { try { return existsSync(keyFile) ? readFileSync(keyFile, 'utf8') : null; } catch { return null; } },
      findByKey: (key) => this.store.findByHash(key),
      log: (m) => this.deps.log(m),
    };
  }

  private lastUnknownProbe = 0;
  private lastLoginProbe = 0;
  private loginProbe: Promise<unknown> | null = null;
  private tailscaleTimer: ReturnType<typeof setInterval> | null = null;

  /**
   * IDX-1683: a Serve request carried a login the cached reading does not confirm (Tailscale may have been installed or signed in
   * after the host started). Read Tailscale again, at most once per cache period, one read at a time; the gateway then checks the
   * fresh login. A read inside the period reuses the cache, so a flood of requests cannot make the host run the CLI over and over.
   */
  private refreshLogin(port: number): Promise<unknown> {
    if (this.loginProbe) return this.loginProbe;
    if (this.deps.now() - this.lastLoginProbe < PHONE_REMOTE.tailscale.cacheMs && this.tailscaleCache) return Promise.resolve();
    this.lastLoginProbe = this.deps.now();
    const p = this.tailscale(port, true).catch(() => undefined).finally(() => { if (this.loginProbe === p) this.loginProbe = null; });
    this.loginProbe = p;
    return p;
  }

  private stopTailscaleTimer(): void {
    if (this.tailscaleTimer) clearInterval(this.tailscaleTimer);
    this.tailscaleTimer = null;
  }

  private async tailscale(port: number, fresh = false, unknownHost = false): Promise<PhoneTailscale> {
    const c = this.tailscaleCache;
    if (unknownHost) {
      // A request named an unknown *.ts.net host: read Tailscale again, at most once per cache period.
      if (this.deps.now() - this.lastUnknownProbe < PHONE_REMOTE.tailscale.cacheMs && c) return c.value;
      this.lastUnknownProbe = this.deps.now();
      fresh = true;
    }
    if (!fresh && c && c.port === port && this.deps.now() - c.at < PHONE_REMOTE.tailscale.cacheMs) return c.value;
    const value = await (this.deps.tailscale ?? probeTailscale)(port);
    this.tailscaleCache = { at: this.deps.now(), port, value };
    return value;
  }

  /** IDX-1113: the away address as an origin (https, or plain only on home or Tailscale ranges), or null. */
  private awayOrigin(): string | null {
    const a = this.store.config().away;
    return a ? cleanAddress(a) : null;
  }

  private awayHost(): string | undefined {
    const o = this.awayOrigin();
    return o ? new URL(o).host.toLowerCase() : undefined;
  }

  private lan(): string[] {
    return (this.deps.lanAddresses ?? lanAddresses)();
  }

  /** IDX-1335 (finding 5): what the guard needs for Run without asking from a phone. */
  private stepUpGate(): NonNullable<GuardContext['stepUp']> {
    const keyOf = (id: string): string | undefined => this.store.devices().find((d) => d.id === id)?.stepUpKey;
    return {
      // absent = on: every profile keeps what phones could do before this switch existed.
      allowed: () => this.store.config().bypassFromPhone !== false,
      hasKey: (id) => keyOf(id) !== undefined,
      verify: (id, target, proof) => this.stepUp.verify(id, keyOf(id), target, proof),
    };
  }

  /** IDX-1335: a step-up challenge for one phone, one action and one target. Refused while the Mac's switch is off or the phone has no key. */
  startStepUp(deviceId: string, action: StepUpAction, target: string): IssuedStepUp {
    if (this.store.config().bypassFromPhone === false) throw new RpcError(RpcErrorCode.Forbidden, PHONE_REMOTE.copy.bypassOnMac);
    const device = this.store.devices().find((d) => d.id === deviceId);
    if (!device) throw new RpcError(RpcErrorCode.NotFound, PHONE_REMOTE.copy.bypassNoKey);
    if (!device.stepUpKey) throw new RpcError(RpcErrorCode.Conflict, PHONE_REMOTE.copy.bypassNoKey);
    const issued = this.stepUp.issue(deviceId, { action, target });
    if (!issued) throw new RpcError(RpcErrorCode.InvalidParams, PHONE_REMOTE.copy.bypassStepUpFailed);
    return issued;
  }

  /** IDX-1185: phone access is on and at least one phone is paired (what "Keep the Mac awake for the phone" waits for). */
  reachable(): boolean {
    return this.store.config().enabled && this.store.devices().length > 0;
  }

  async status(fresh = false): Promise<PhoneRemoteStatus> {
    await this.applying;
    const cfg = this.store.config();
    const port = this.gateway?.port ?? cfg.port;
    const listening = this.gateway ? (cfg.lan ? 'lan' : 'loopback') : 'off';
    const tailscale = await this.tailscale(port, fresh);
    // IDX-1365: a plain (unsealed) pairing has no way in with unencrypted home Wi-Fi off and no Tailscale or away address.
    const plainBlocked = !(cfg.lan && cfg.plainHome === true) && !tailscale.running && !this.awayOrigin();
    const refusal = this.refusal && this.deps.now() - this.refusal.at < PAIR_REFUSAL_SHOWN_MS ? this.refusal : null;
    return {
      enabled: cfg.enabled,
      lan: cfg.lan,
      port,
      listening,
      ...(this.error ? { error: this.error } : {}),
      ...(this.awayOrigin() ? { awayAddress: this.awayOrigin()! } : {}),
      ...(cfg.relay ? { relayAddress: cfg.relay } : {}),
      ...(cfg.enabled ? { relayState: !cfg.relay ? 'off' as const : !this.gateway ? 'unreachable' as const : (this.bridge?.state ?? 'connecting') } : {}),
      lanUrls: listening === 'lan' ? this.lan().map((ip) => `http://${ip}:${port}`) : [],
      ...(this.gateway?.sealedPort != null ? { sealedPort: this.gateway.sealedPort, sealedUrls: this.lan().map((ip) => `http://${ip}:${this.gateway!.sealedPort}`) } : {}),
      ...(this.gateway && this.gateway.port !== cfg.port ? { wantedPort: cfg.port } : {}),
      bypassFromPhone: cfg.bypassFromPhone !== false,
      plainHome: cfg.plainHome === true,
      unencryptedHome: cfg.lan && cfg.plainHome === true,
      findOn: findOnFor(cfg, this.store.enabledChosen()),
      findPair: cfg.findPair === true,
      tailscale,
      ...(this.gateway && this.pairing.locked() ? { pairingLocked: true } : {}),
      ...(this.find.status() ? { findRequest: this.find.status()! } : {}),
      ...(this.store.findState().ignored.length ? { findIgnored: this.store.findState().ignored } : {}),
      ...(this.advertName ? { findName: this.advertName } : {}),
      ...(refusal ? { pairRefusal: refusal } : {}),
      ...(this.codeEndedAt !== null ? { pairCodeEndedAt: this.codeEndedAt } : {}),
      devices: this.store.devices().map((d) => ({
        id: d.id, name: d.name, pairedAt: d.pairedAt,
        ...(d.lastSeenAt !== undefined ? { lastSeenAt: d.lastSeenAt } : {}),
        ...(d.lastVia ? { lastVia: d.lastVia } : {}),
        connected: this.gateway?.connections(d.id) ?? 0,
        alerts: alertState(d.alerts),
        ...(d.app?.version ? { appVersion: d.app.version } : {}),
        ...(d.app?.device ? { device: d.app.device } : {}),
        ...(d.stepUpKey ? { stepUp: true } : {}),
        // IDX-1347: sealed = paired from a QR inside the seal and has since opened a sealed session with that pairing's secret and token.
        ...(d.tokenSealed && this.store.hasLink(d.id) && d.linkProvenAt !== undefined ? { sealed: true } : {}),
        // An iPhone app not paired with the seal: pairing it again from a QR encrypts home Wi-Fi. The web phone cannot, so it gets no line.
        ...(d.native && !d.tokenSealed ? { pairAgain: true } : {}),
        // A pairing that replaced an earlier one says so, dated (a hijacked re-pair with a photographed QR would otherwise look normal).
        ...(d.replacedAt !== undefined ? { replacedAt: d.replacedAt } : {}),
        ...((this.gateway?.connections(d.id) ?? 0) > 0 || (!(d.tokenSealed && d.linkProvenAt === undefined) && (d.lastSeenAt ?? 0) >= this.startedAt) ? { seenThisRun: true } : {}),
        ...(d.tokenSealed && d.linkProvenAt === undefined ? { pending: true } : {}),
        ...(!d.tokenSealed && plainBlocked ? { cannotConnect: 'plainOff' as const } : {}),
        // IDX-746: only when the phone has told us something, and only when it is not fine.
        ...(d.app && phoneAppStatus({ appVersion: d.app.version, protocol: d.app.protocol }) !== 'ok' ? { compat: phoneAppStatus({ appVersion: d.app.version, protocol: d.app.protocol }) as 'phone-old' | 'mac-old' } : {}),
      })),
    };
  }

  async configure(patch: { enabled?: boolean | undefined; lan?: boolean | undefined; port?: number | undefined; away?: string | null | undefined; relay?: string | null | undefined; bypassFromPhone?: boolean | undefined; plainHome?: boolean | undefined; unencryptedHome?: boolean | undefined; find?: boolean | null | undefined }): Promise<PhoneRemoteStatus> {
    const before = this.store.config();
    // IDX-1356: the one switch "Allow unencrypted home Wi-Fi". On = listen on the home network with the plain path allowed. Off = the
    // plain path refused (the home listener stays as it was, so a sealed QR pairing at home keeps working). Stored keys are unchanged.
    const { unencryptedHome, ...rest } = patch;
    if (unencryptedHome === true) patch = { ...rest, lan: true, plainHome: true };
    else if (unencryptedHome === false) patch = { ...rest, plainHome: false };
    else patch = rest;
    // Review E-1: "Turn on" (sheet, Settings) sends find:true with enabled:true. It never overrides the owner's own finding choice: where
    // phone access was already switched by him, his stored find (an explicit off, or the Tailscale-only rule, D-2) is kept. On a Mac that
    // never chose, the first switch either way writes the finding he had (on by default), so turning it off and on again keeps finding.
    const chosen = this.store.enabledChosen();
    if (patch.enabled === true && patch.find === true && chosen) patch = { ...patch, find: undefined };
    else if (patch.enabled !== undefined && !chosen && patch.find === undefined && (before.find ?? null) === null) patch = { ...patch, find: true };
    let away: string | null | undefined;
    if (patch.away !== undefined) {
      if (patch.away === null || patch.away.trim() === '') away = null;
      else {
        // Only an https address on the internet: not plain http, not a home address, and not the Tailscale name (that has its own checks).
        const cleaned = cleanAddress(patch.away);
        if (cleaned === null || !cleaned.startsWith('https://') || wayOf(cleaned) !== 'away') throw new RpcError(RpcErrorCode.Conflict, PHONE_REMOTE.copy.awayBad);
        away = cleaned;
      }
    }
    let relay: string | null | undefined;
    if (patch.relay !== undefined) {
      if (patch.relay === null || patch.relay.trim() === '') relay = null;
      else {
        const cleaned = cleanRelayBase(patch.relay);
        if (!cleaned) throw new RpcError(RpcErrorCode.Conflict, PHONE_RELAY.copy.badAddress);
        relay = cleaned;
      }
    }
    const chosenBefore = this.store.enabledChosen();
    const next = this.store.setConfig({ ...patch, away, relay });
    const relayChanged = (before.relay ?? null) !== (next.relay ?? null);
    if (relayChanged) {
      if ((next.relay ?? null) === null) this.store.wipeRelay();
      else this.store.rotateRelayRoom();
    }
    if (!next.enabled) this.pairing.cancel();
    const restart = before.enabled !== next.enabled || before.lan !== next.lan || before.port !== next.port || findOnFor(before, chosenBefore) !== findOnFor(next, this.store.enabledChosen());
    if (restart) await this.apply();
    else if (relayChanged) this.syncRelay();
    // The advert says whether a new phone may pair by finding (the phone picks Connect or Scan the QR code from it).
    if (!restart && (before.findPair === true) !== (next.findPair === true) && this.advertName) { this.deps.advertiser?.stop(); this.advertName = null; this.startAdvert(); }
    // IDX-1347: plain home Wi-Fi turned off: unsealed home Wi-Fi sockets that are open now end at once.
    if (before.plainHome === true && next.plainHome !== true) this.gateway?.dropPlainHome();
    const s = await this.status(true);
    this.deps.broadcast('phone.changed', s);
    return s;
  }

  /** Review D-4: the code on screen went away: the code and its one-time QR secret stop working at once. */
  cancelPairing(owner?: number): void {
    // Review E-2: a code still being made for this window is not issued once it has cancelled.
    this.cancels.set(owner, (this.cancels.get(owner) ?? 0) + 1);
    // One small number per window that ever cancelled or closed; the oldest are forgotten past a bound (their calls ended long ago).
    while (this.cancels.size > 512) this.cancels.delete(this.cancels.keys().next().value);
    // Review E-9: a window cancels only the code it asked for; another window's code on screen stays.
    if (owner !== undefined && this.codeOwner !== undefined && this.codeOwner !== owner) return;
    this.dropCode();
  }

  /**
   * IDX-1369 (review 3, F-2): one notice, coalesced. The same reason again within the shown window adds to its count; a broadcast goes
   * out for the first one and then at most once per REFUSAL_BROADCAST_MS (the count catches up then, or on the next status read).
   */
  private noteRefusal(reason: PairRefusal): void {
    const now = this.deps.now();
    const live = this.refusal && now - this.refusal.at < PAIR_REFUSAL_SHOWN_MS ? this.refusal : null;
    // A real phone's reason (it held the live code or the QR's secret) is never replaced by a wrong-code guess, which anyone can send.
    if (live && live.reason !== 'wrong' && reason === 'wrong') return;
    this.refusal = live && live.reason === reason ? { at: now, reason, count: live.count + 1 } : { at: now, reason, count: 1 };
    if (this.refusal.count === 1 || now - this.refusalSentAt >= REFUSAL_BROADCAST_MS) { this.refusalSentAt = now; this.changed(); }
  }

  /** The current code and its QR secrets (sealed link and relay, review E-8) stop working. */
  private dropCode(): void {
    this.pairing.cancel();
    this.store.clearLinkPending();
    this.store.clearRelayPending();
    this.codeOwner = undefined;
  }

  /** Review E-2/E-9: cancels per window (connection id; undefined = the host itself), and which window the current code is for. */
  private readonly cancels = new Map<number | undefined, number>();
  private codeOwner: number | undefined;

  /** Review E-2: throws when `owner` cancelled after `epoch` was read (the code would reach a view that is gone). */
  private stillWanted(owner: number | undefined, epoch: number): void {
    if ((this.cancels.get(owner) ?? 0) !== epoch) throw new RpcError(RpcErrorCode.Conflict, PHONE_REMOTE.copy.pairCancelled);
  }

  async startPairing(via: 'tailscale' | 'lan' | 'away' | 'relay', owner?: number): Promise<PhonePairing> {
    const epoch = this.cancels.get(owner) ?? 0;
    if (via === 'relay') return this.startRelayPairing(owner, epoch);
    const s = await this.status(true);
    this.stillWanted(owner, epoch);
    if (s.listening === 'off') throw new RpcError(RpcErrorCode.Conflict, s.error ?? PHONE_REMOTE.copy.notListening);
    const mainOnWifi = this.gateway && s.lanUrls.length === 0 && this.lanBound(this.store.config()) ? this.lan().map((ip) => `http://${ip}:${this.gateway!.port}`) : [];
    const base = pairingBase(s, via, this.deps.loopbackPairing === true, s.awayAddress, mainOnWifi);
    if (!base) throw new RpcError(RpcErrorCode.Conflict, PHONE_REMOTE.copy.pairNeedsAddress);
    const { code, expiresAt } = this.pairing.issue();
    this.codeOwner = owner;
    this.changed(); // a new code clears a pairing lockout: Settings drops the warning
    const url = `${base}/pair`;
    // IDX-1347: a home Wi-Fi QR also carries a one-time secret for the sealed path (in the query, which no released phone app sends).
    // Only one QR secret at a time: any new code ends the previous one (a secret is never paired with another QR's code).
    this.store.clearLinkPending();
    let secret: string | null = null;
    // The phone's secret is kept sealed with the Mac's secrets key; without it there is no sealed pairing, and the QR is plain as before.
    const sealing = via === 'lan' && (this.store.linkSealingReady() || await (this.deps.linkSealer?.wait(PHONE_LINK.sealerWaitMs) ?? Promise.resolve(false)));
    // IDX-1364: the encrypted listener answers nothing in the clear, so a QR for it is only ever a sealed one.
    const sealedOnly = via === 'lan' && s.lanUrls.length === 0;
    if (sealedOnly && !sealing) { this.pairing.cancel(); throw new RpcError(RpcErrorCode.Conflict, PHONE_REMOTE.copy.pairNeedsKey); }
    // Review E-2: the key wait above can outlast a cancel: then this code is dropped (if it is still the current one) and nothing is shown.
    if ((this.cancels.get(owner) ?? 0) !== epoch) {
      if (this.codeOwner === owner) this.dropCode();
      this.stillWanted(owner, epoch);
    }
    if (sealing) {
      const raw = randomBytes(PHONE_RELAY.pskBytes);
      secret = b64urlEncode(raw);
      raw.fill(0);
      this.store.setLinkPending(secret, expiresAt);
    }
    // IDX-1364: the room rides in the QR too, so the app pairs inside the seal without asking `/api/info` in the clear first.
    const scanned = linkPairingUrl(url, code, secret, secret ? this.store.linkRoom() : null);
    return { code, url, expiresAt, qr: encode(scanned, { ecc: 'M', border: 0 }).data, scan: scanned };
  }

  /**
   * A relay QR. The fragment holds the pairing secret: this object is the desktop's to show, and it is not logged.
   * The short code still has to be used once inside the seal. A new code replaces the previous secret.
   */
  private async startRelayPairing(owner: number | undefined, epoch: number): Promise<PhonePairing> {
    const s = await this.status(false);
    this.stillWanted(owner, epoch);
    if (s.listening === 'off') throw new RpcError(RpcErrorCode.Conflict, s.error ?? PHONE_REMOTE.copy.notListening);
    const base = s.relayAddress ? cleanRelayBase(s.relayAddress) : null;
    if (!base) throw new RpcError(RpcErrorCode.Conflict, PHONE_RELAY.copy.needsAddress);
    const roomId = this.store.ensureRelayRoom();
    const { code, expiresAt } = this.pairing.issue();
    this.codeOwner = owner;
    const secret = randomBytes(PHONE_RELAY.pskBytes);
    const psk = b64urlEncode(secret);
    secret.fill(0);
    this.store.setRelayPending(psk, expiresAt);
    const url = encodeRelayPairing(base, roomId, code, psk);
    if (!url) throw new RpcError(RpcErrorCode.Conflict, PHONE_RELAY.copy.needsAddress);
    this.changed();
    return { code, url, expiresAt, qr: encode(url, { ecc: 'M', border: 0 }).data };
  }

  /** Every phone is removed, and the relay room changes so an old secret cannot meet this Mac. */
  async unpairAll(): Promise<PhoneRemoteStatus> {
    for (const device of this.store.devices()) {
      this.store.remove(device.id);
      this.gateway?.disconnect(device.id);
    }
    if (this.store.config().relay) this.store.rotateRelayRoom();
    else this.store.wipeRelay();
    this.pairing.cancel();
    this.syncRelay();
    this.deps.log('phone relay unpaired all');
    const s = await this.status();
    this.deps.broadcast('phone.changed', s);
    return s;
  }

  /** Removing a phone ends its sockets and deletes its row, and with it the push subscription: no alert reaches it again. */
  async revoke(deviceId: string): Promise<PhoneRemoteStatus> {
    if (this.store.remove(deviceId)) {
      this.gateway?.disconnect(deviceId);
      this.deps.log(`phone removed (${deviceId})`);
    }
    const s = await this.status();
    this.deps.broadcast('phone.changed', s);
    return s;
  }

  /**
   * Ticket 1819: a phone that is forgetting this Mac asks to be removed. The answer goes out first; the row and the sockets go a moment later,
   * so the phone is not cut off before it reads "ok". Same result as Remove in Settings.
   */
  forgetSelf(deviceId: string): { ok: true } {
    setTimeout(() => { void this.revoke(deviceId).catch(() => undefined); }, FORGET_SELF_DELAY_MS);
    return { ok: true };
  }

  /** An alert setting changed (on the phone or here): Settings ▸ Phone shows it. */
  alertsChanged<T>(value: T): T {
    this.changed();
    return value;
  }

  folders(): PhoneFolder[] {
    return listPhoneFolders(this.deps.projects().filter((p) => p.kind !== 'sandbox').map((p) => p.path), this.deps.home);
  }

  private stopRelay(): void {
    this.bridge?.stop();
    this.bridge = null;
  }

  /** Dial the relay when phone access is on, the gateway is up, and a relay address is saved. */
  private syncRelay(): void {
    this.stopRelay();
    const cfg = this.store.config();
    const gateway = this.gateway;
    if (!cfg.enabled || !cfg.relay || !gateway) return;
    const base = cleanRelayBase(cfg.relay);
    if (!base) return;
    const bridge = new RelayBridge({
      base,
      roomId: this.store.ensureRelayRoom(),
      gateway,
      store: this.store,
      pairing: this.pairing,
      now: this.deps.now,
      addresses: () => this.relayAddresses(),
      log: (message) => this.deps.log(message),
      onChange: () => this.changed(),
    });
    this.bridge = bridge;
    bridge.start();
  }

  private relayAddresses(): string[] {
    // A phone paired through the relay has no seal: it gets plain home addresses only while plain home Wi-Fi is on.
    const cfg = this.store.config();
    const list = this.phoneAddresses();
    return cfg.lan && cfg.plainHome === true ? list : list.filter((a) => !isPlainHome(a));
  }

  /**
   * IDX-1344: every address a paired native phone may use for this Mac right now, sent at pairing and on every connect (`host.hello`).
   * The first home address, the `.local` name, Tailscale (only while Serve forwards), the away address, then any other home address:
   * an older phone keeps only the first four, so the ones that matter most come first. Only names the gateway answers to are listed.
   */
  phoneAddresses(): string[] {
    const cfg = this.store.config();
    const port = this.gateway?.port ?? cfg.port;
    const lan = cfg.lan ? this.lan().map((ip) => `http://${ip}:${port}`) : [];
    const bonjour = cfg.lan ? (this.deps.localHostName ?? localHostName)() : null;
    const c = this.tailscaleCache;
    // An old reading is refreshed in the background for the next connect (never awaited here).
    if (!c || this.deps.now() - c.at >= PHONE_REMOTE.tailscale.cacheMs) void this.tailscale(port).catch(() => undefined);
    const ts = c?.value;
    const tailscale = ts && ts.running && ts.serving === true && ts.dnsName ? `https://${ts.dnsName.toLowerCase()}` : null;
    const away = this.awayOrigin();
    const out = [...lan.slice(0, 1), ...(bonjour ? [`http://${bonjour}.local:${port}`] : []), ...(tailscale ? [tailscale] : []), ...(away ? [away] : []), ...lan.slice(1)];
    return [...new Set(out)].slice(0, PHONE_REMOTE.native.maxAddresses + 2);
  }

  /** A phone paired, connected or left: Settings refreshes (debounced; Tailscale facts from the cache). */
  private changed(): void {
    if (this.changeTimer) clearTimeout(this.changeTimer);
    this.changeTimer = setTimeout(() => {
      this.changeTimer = null;
      void this.status().then((s) => this.deps.broadcast('phone.changed', s), (err: unknown) => this.deps.log('phone status failed', err));
    }, PHONE_REMOTE.statusDebounceMs);
    this.changeTimer.unref?.();
  }
}


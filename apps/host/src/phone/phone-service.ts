import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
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
import { type Gateway, startGateway } from './gateway.js';
import { RelayBridge } from './relay-bridge.js';
import type { NightlyUpdateDeps } from './nightly-updates.js';
import { type GuardAccount, type GuardContext, guardCall } from './guard.js';
import { PairingCodes } from './pairing.js';
import { PhonePush, type PhonePushDeps, alertState } from './phone-push.js';
import { PhoneStore, type StoredDevice } from './phone-store.js';
import { PhoneStepUp, validStepUpKey, type IssuedStepUp, type StepUpAction } from './step-up.js';
import { PHONE_LINK, linkPairingUrl } from '@idx/protocol/config-phone-link';
import { probeTailscale } from './tailscale.js';
import { cleanAddress, wayOf } from '@idx/protocol/phone-ways';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PHONE_UPDATES } from '@idx/protocol/config-phone-updates';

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
  /** IDX-1113: the folder with the Nightly signing key (tests). Default ~/`PHONE_UPDATES.keysDir`. */
  nightlyKeysDir?: string | undefined;
  /** IDX-1113: this Mac's Bonjour name (`scutil --get LocalHostName`), allowed as `<name>.local:<port>` in home Wi-Fi mode. */
  localHostName?: (() => string | null) | undefined;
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
  s: { port: number; lanUrls: readonly string[]; tailscale: { running: boolean; dnsName?: string | undefined; serving?: boolean | undefined } },
  via: 'tailscale' | 'lan' | 'away',
  loopback: boolean,
  away?: string | undefined,
): string | undefined {
  if (via === 'away') return away;
  if (via === 'tailscale') {
    if (s.tailscale.running && s.tailscale.serving === true && s.tailscale.dnsName) return `https://${s.tailscale.dnsName}`;
    if (loopback) return `http://${PHONE_REMOTE.loopbackHost}:${s.port}`;
    return undefined;
  }
  return s.lanUrls[0];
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
  private tailscaleCache: { at: number; port: number; value: PhoneTailscale } | null = null;
  private changeTimer: ReturnType<typeof setTimeout> | null = null;
  private applying: Promise<void> = Promise.resolve();

  private readonly nightlyDir: string | null;

  constructor(private readonly deps: PhoneServiceDeps) {
    this.nightlyDir = deps.nightlyDir !== undefined ? deps.nightlyDir : process.env[PHONE_UPDATES.env] || null;
    this.store = new PhoneStore(deps.db, this.nightlyDir ? PHONE_UPDATES.nightlyPort : PHONE_REMOTE.defaultPort);
    this.pairing = new PairingCodes(deps.now);
    this.stepUp = new PhoneStepUp({ macId: () => this.store.stepUpMacId(), now: deps.now });
    this.push = new PhonePush({ ...deps.push, store: this.store, now: deps.now, log: deps.log });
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
    this.stopRelay();
    const g = this.gateway;
    this.gateway = null;
    await g?.close();
  }

  private apply(): Promise<void> {
    this.applying = this.applying.then(async () => {
      this.stopRelay();
      const old = this.gateway;
      this.gateway = null;
      await old?.close();
      this.error = undefined;
      const cfg = this.store.config();
      if (!cfg.enabled) return;
      const host = cfg.lan ? PHONE_REMOTE.lanHost : PHONE_REMOTE.loopbackHost;
      try {
        this.gateway = await startGateway(host, cfg.port, {
          store: this.store,
          pairing: this.pairing,
          staticDir: this.deps.staticDir,
          upstreamUrl: this.deps.upstreamUrl,
          guard: (method, params, caller) => guardCall(method, params, { folders: async () => this.folders().map((f) => f.path), account: this.deps.account, bypass: this.deps.bypass, attachments: this.deps.attachments, caller, stepUp: this.stepUpGate(), link: { has: (id) => this.store.hasLink(id) } }),
          onStop: (sessionId) => this.push.noteOwnStop(sessionId),
          allowedHosts: (port) => this.allowedHosts(port),
          macLogin: () => this.tailscaleCache?.value.selfLogin,
          awayHost: () => this.awayHost(),
          addresses: () => this.phoneAddresses(),
          onUnknownHost: (h) => { if (h.split(':')[0]!.endsWith('.ts.net')) void this.tailscale(cfg.port, false, true).catch(() => undefined); },
          onAnswer: this.deps.onAnswer,
          onSessionCall: this.deps.onSessionCall,
          ...(this.deps.desktopEnabled ? { desktopEnabled: this.deps.desktopEnabled } : {}),
          ...(this.nightlyDir ? { nightly: this.nightlyUpdates(this.nightlyDir) } : {}),
          stepUpMacId: () => this.store.stepUpMacId(),
          plainHome: () => this.store.config().plainHome !== false,
          now: this.deps.now,
          log: this.deps.log,
          onChange: () => this.changed(),
        });
        this.deps.log(`phone remote listening on ${host}:${this.gateway.port}`);
        this.syncRelay();
        void this.tailscale(this.gateway.port, true).catch(() => undefined); // learn the Tailscale name for the Host check
      } catch (err) {
        const code = (err as { code?: unknown }).code;
        this.error = code === 'EADDRINUSE' ? PHONE_REMOTE.copy.portBusy(cfg.port) : String((err as Error).message ?? err);
        this.deps.log('phone remote could not listen', err);
      }
    });
    return this.applying;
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
    if (this.store.config().lan) {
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

  /**
   * IDX-1347: a phone that paired before it had a device key registers it once over its own connection (trust on first use). The same key
   * again is fine; a different one is refused, so a stolen token cannot swap in its own key later.
   */
  registerStepUpKey(deviceId: string, key: string): { ok: true; macId: string } {
    if (!validStepUpKey(key)) throw new RpcError(RpcErrorCode.InvalidParams, PHONE_LINK.copy.keyBad);
    const r = this.store.registerStepUpKey(deviceId, key, this.deps.now());
    if (r === 'gone') throw new RpcError(RpcErrorCode.NotFound, PHONE_LINK.copy.keyBad);
    if (r === 'taken') throw new RpcError(RpcErrorCode.Conflict, PHONE_LINK.copy.keyTaken);
    if (r === 'added') { this.deps.log(`phone registered a device key after pairing (${deviceId})`); this.changed(); }
    return { ok: true, macId: this.store.stepUpMacId() };
  }

  /**
   * IDX-1347: this phone's sealed home Wi-Fi secret, and a new token to go with it (the old token, which may have crossed home Wi-Fi in
   * the clear, ends the first time the new one is used). The guard lets this through only on an encrypted connection, and for a phone
   * that already has a secret only from inside its own seal. Neither secret is ever logged.
   */
  enrollLink(deviceId: string): { psk: string; room: string; token: string } {
    if (!this.store.devices().some((d) => d.id === deviceId)) throw new RpcError(RpcErrorCode.NotFound, PHONE_LINK.copy.enrollPlain);
    const token = this.store.issueNextToken(deviceId);
    if (!token) throw new RpcError(RpcErrorCode.NotFound, PHONE_LINK.copy.enrollPlain);
    const secret = randomBytes(PHONE_RELAY.pskBytes);
    const psk = b64urlEncode(secret);
    secret.fill(0);
    this.store.bindLink(deviceId, psk, null, this.deps.now());
    this.deps.log(`phone got its sealed home Wi-Fi secret (${deviceId})`);
    this.changed();
    return { psk, room: this.store.linkRoom(), token };
  }

  async status(fresh = false): Promise<PhoneRemoteStatus> {
    await this.applying;
    const cfg = this.store.config();
    const port = this.gateway?.port ?? cfg.port;
    const listening = this.gateway ? (cfg.lan ? 'lan' : 'loopback') : 'off';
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
      bypassFromPhone: cfg.bypassFromPhone !== false,
      plainHome: cfg.plainHome !== false,
      tailscale: await this.tailscale(port, fresh),
      ...(this.gateway && this.pairing.locked() ? { pairingLocked: true } : {}),
      devices: this.store.devices().map((d) => ({
        id: d.id, name: d.name, pairedAt: d.pairedAt,
        ...(d.lastSeenAt !== undefined ? { lastSeenAt: d.lastSeenAt } : {}),
        ...(d.lastVia ? { lastVia: d.lastVia } : {}),
        connected: this.gateway?.connections(d.id) ?? 0,
        alerts: alertState(d.alerts),
        ...(d.app?.version ? { appVersion: d.app.version } : {}),
        ...(d.stepUpKey ? { stepUp: true } : {}),
        ...(this.store.hasLink(d.id) && d.linkProvenAt !== undefined ? { sealed: true } : {}),
        ...securityChange(d),
        // IDX-746: only when the phone has told us something, and only when it is not fine.
        ...(d.app && phoneAppStatus({ appVersion: d.app.version, protocol: d.app.protocol }) !== 'ok' ? { compat: phoneAppStatus({ appVersion: d.app.version, protocol: d.app.protocol }) as 'phone-old' | 'mac-old' } : {}),
      })),
    };
  }

  async configure(patch: { enabled?: boolean | undefined; lan?: boolean | undefined; port?: number | undefined; away?: string | null | undefined; relay?: string | null | undefined; bypassFromPhone?: boolean | undefined; plainHome?: boolean | undefined }): Promise<PhoneRemoteStatus> {
    const before = this.store.config();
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
    const next = this.store.setConfig({ ...patch, away, relay });
    const relayChanged = (before.relay ?? null) !== (next.relay ?? null);
    if (relayChanged) {
      if ((next.relay ?? null) === null) this.store.wipeRelay();
      else this.store.rotateRelayRoom();
    }
    if (!next.enabled) this.pairing.cancel();
    const restart = before.enabled !== next.enabled || before.lan !== next.lan || before.port !== next.port;
    if (restart) await this.apply();
    else if (relayChanged) this.syncRelay();
    // IDX-1347: plain home Wi-Fi turned off: unsealed home Wi-Fi sockets that are open now end at once.
    if (before.plainHome !== false && next.plainHome === false) this.gateway?.dropPlainHome();
    const s = await this.status(true);
    this.deps.broadcast('phone.changed', s);
    return s;
  }

  async startPairing(via: 'tailscale' | 'lan' | 'away' | 'relay'): Promise<PhonePairing> {
    if (via === 'relay') return this.startRelayPairing();
    const s = await this.status(true);
    if (s.listening === 'off') throw new RpcError(RpcErrorCode.Conflict, s.error ?? PHONE_REMOTE.copy.notListening);
    const base = pairingBase(s, via, this.deps.loopbackPairing === true, s.awayAddress);
    if (!base) throw new RpcError(RpcErrorCode.Conflict, PHONE_REMOTE.copy.pairNeedsAddress);
    const { code, expiresAt } = this.pairing.issue();
    this.changed(); // a new code clears a pairing lockout: Settings drops the warning
    const url = `${base}/pair`;
    // IDX-1347: a home Wi-Fi QR also carries a one-time secret for the sealed path (in the query, which no released phone app sends).
    let secret: string | null = null;
    if (via === 'lan') {
      const raw = randomBytes(PHONE_RELAY.pskBytes);
      secret = b64urlEncode(raw);
      raw.fill(0);
      this.store.setLinkPending(secret, expiresAt);
    }
    const scanned = linkPairingUrl(url, code, secret);
    return { code, url, expiresAt, qr: encode(scanned, { ecc: 'M', border: 0 }).data, scan: scanned };
  }

  /**
   * A relay QR. The fragment holds the pairing secret: this object is the desktop's to show, and it is not logged.
   * The short code still has to be used once inside the seal. A new code replaces the previous secret.
   */
  private async startRelayPairing(): Promise<PhonePairing> {
    const s = await this.status(false);
    if (s.listening === 'off') throw new RpcError(RpcErrorCode.Conflict, s.error ?? PHONE_REMOTE.copy.notListening);
    const base = s.relayAddress ? cleanRelayBase(s.relayAddress) : null;
    if (!base) throw new RpcError(RpcErrorCode.Conflict, PHONE_RELAY.copy.needsAddress);
    const roomId = this.store.ensureRelayRoom();
    const { code, expiresAt } = this.pairing.issue();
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
    return this.phoneAddresses();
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

/** IDX-1347: the latest change to a phone's device key or sealed secret after pairing, for its row in Settings ▸ Phone. */
function securityChange(d: StoredDevice): { securityChangedAt?: number; securityChange?: 'key' | 'link' } {
  const key = d.stepUpKeyLaterAt ?? -1;
  const link = d.linkLaterAt ?? -1;
  if (key < 0 && link < 0) return {};
  return link > key ? { securityChangedAt: link, securityChange: 'link' } : { securityChangedAt: key, securityChange: 'key' };
}

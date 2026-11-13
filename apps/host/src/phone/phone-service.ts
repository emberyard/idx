import { execFileSync } from 'node:child_process';
import { networkInterfaces, type NetworkInterfaceInfo } from 'node:os';
import { encode } from 'uqr';
import { PHONE_REMOTE, isTailscaleIPv4 } from '@idx/protocol/config';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import type { PhoneFolder, PhonePairing, PhoneRemoteStatus, PhoneTailscale, Project } from '@idx/protocol/schemas';
import type { Broadcast, Log } from '../context.js';
import type { Db } from '../db/database.js';
import { phoneAppStatus } from '@idx/protocol/config-compat';
import { listPhoneFolders } from './folders.js';
import { type Gateway, startGateway } from './gateway.js';
import { type GuardAccount, type GuardContext, guardCall } from './guard.js';
import { PairingCodes } from './pairing.js';
import { APNS_TOPIC, http2ApnsTransport } from './apns.js';
import { removeApnsPushRef, saveApnsAuth, saveApnsPushRef } from './apns-refs.js';
import { PhonePush, type PhonePushDeps, alertState } from './phone-push.js';
import { PhoneStore } from './phone-store.js';
import { HostLink, storedRelayUrl, useAnywhereEnabled, type LinkStatus } from './link.js';
import { sealedIdentity, type SealedSecrets } from './link-keys.js';
import { PairingLocked } from './link-pairing.js';
import type { DeviceKind, StoredDevice } from './phone-store.js';
import { servePhone } from './pipeline.js';
import { APNS_LOCK_SCREEN_COMMAND_KEY, apnsPushAt, gateLockScreenDeny, lockScreenShowsCommand, writeLockScreenCommand } from './lock-screen-deny.js';
import { createStepUpService, type StepUpFacts } from '../approvals/step-up.js';
import { LINK_HOST } from '@idx/protocol';
import { probeTailscale } from './tailscale.js';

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
  /** A phone answered a request: the approvals log records it as from the phone. */
  onAnswer?: ((permissionId: string, decision: string) => void) | undefined;
  /** IDX-732: a phone call named this chat (the time ledger's "answered from the phone"). */
  onSessionCall?: ((sessionId: string) => void) | undefined;
  /** IDX-997: whether Labs Browser chat is on. */
  desktopEnabled?: (() => boolean) | undefined;
  /** IDX-624 S2: alerts (names, badge, the attention at start, and in tests a fake push service). */
  push: Omit<PhonePushDeps, 'store' | 'now' | 'log'>;
  /** IDX-1185: the secret store that seals the Mac's relay keys. Without it, Use anywhere never starts. */
  secrets?: SealedSecrets | undefined;
  /** IDX-1185: the host's own record of a waiting request (step-up facts). */
  remoteFacts?: ((sessionId: string, permissionId: string) => { actionText: string; risk: 'low' | 'medium' | 'high' | 'held' } | null) | undefined;
  /** IDX-1185: a chat's title, for the Bypass line a step-up signs. Null = no such chat. */
  chatTitle?: ((sessionId: string) => string | null) | undefined;
  /** Tests: the relay socket (no network). */
  dialRelay?: ConstructorParameters<typeof HostLink>[0]['dial'];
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
  via: 'tailscale' | 'lan',
  loopback: boolean,
): string | undefined {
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
  private gateway: Gateway | null = null;
  /** IDX-1185: relay dial. Null while Use anywhere is off, so nothing is opened. */
  private hostLink: HostLink | null = null;
  private error: string | undefined;
  private tailscaleCache: { at: number; port: number; value: PhoneTailscale } | null = null;
  private changeTimer: ReturnType<typeof setTimeout> | null = null;
  private applying: Promise<void> = Promise.resolve();

  constructor(private readonly deps: PhoneServiceDeps) {
    this.store = new PhoneStore(deps.db);
    this.pairing = new PairingCodes(deps.now);
    const setting = (key: string): string | null => {
      const row = deps.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
      if (!row) return null;
      try { const v = JSON.parse(row.value) as unknown; return typeof v === 'string' && v.length > 0 ? v : null; } catch { return null; }
    };
    this.push = new PhonePush({
      ...deps.push,
      store: this.store,
      now: deps.now,
      log: deps.log,
      ...(deps.secrets ? {
        apns: {
          secrets: deps.secrets,
          authRef: () => setting('apns:authRef'),
          pushRef: (deviceId) => setting(`apns:pushRef:${deviceId}`),
          useAnywhere: () => useAnywhereEnabled(deps.db),
          now: deps.now,
          topic: APNS_TOPIC,
          transport: deps.push.apns?.transport ?? http2ApnsTransport(),
        },
      } : {}),
      showCommand: () => lockScreenShowsCommand(setting(APNS_LOCK_SCREEN_COMMAND_KEY)),
    });
  }

  /** Start listening if the user left it on. Never throws (a busy port is shown in Settings). */
  async start(): Promise<void> {
    await this.apply();
    this.ensureLink();
  }

  /**
   * Dials the relay only when Use anywhere is stored on, a relay URL is stored, and the secret store can seal the Mac's
   * keys. Otherwise no keys are made, no socket is opened, and nothing new is reachable. Never throws.
   */
  private ensureLink(): void {
    this.hostLink?.close();
    this.hostLink = null;
    if (!useAnywhereEnabled(this.deps.db) || !storedRelayUrl(this.deps.db) || !this.deps.secrets) return;
    const facts: StepUpFacts = {
      risk: (sessionId, permissionId) => this.deps.remoteFacts?.(sessionId, permissionId)?.risk ?? null,
      actionText: (sessionId, permissionId, decision) => {
        if (decision === 'bypass') { const t = this.deps.chatTitle?.(sessionId); return t === null || t === undefined ? null : LINK_HOST.copy.bypassLine(t); }
        return this.deps.remoteFacts?.(sessionId, permissionId)?.actionText ?? null;
      },
    };
    let link: HostLink | null = null;
    const stepUp = createStepUpService({ macId: () => link?.macId ?? null, now: this.deps.now, store: this.store, facts });
    link = new HostLink({
      db: this.deps.db,
      now: this.deps.now,
      identity: sealedIdentity(this.deps.db, this.deps.secrets),
      log: (m) => this.deps.log(m),
      onChange: () => this.changed(),
      ...(this.deps.dialRelay ? { dial: this.deps.dialRelay } : {}),
      stepUp: stepUp.local,
      serve: (conn, ctx) => servePhone(conn, {
        upstreamUrl: this.deps.upstreamUrl,
        guard: (method, params, caller) => guardCall(method, params, {
          folders: async () => this.folders().map((f) => f.path), account: this.deps.account, bypass: this.deps.bypass, caller, stepUp: stepUp.guard,
        }),
        store: this.store,
        log: this.deps.log,
        onAnswer: this.deps.onAnswer,
        onStop: (sessionId) => this.push.noteOwnStop(sessionId),
        onSessionCall: this.deps.onSessionCall,
        lockScreen: (sessionId, permissionId) => this.lockScreenGate(sessionId, permissionId),
      }, ctx),
    });
    this.hostLink = link;
    void link.start();
  }

  /** IDX-1185: Settings ▸ Phone ▸ Use anywhere. `off` when the setting is off or the link has not started. */
  linkStatus(): LinkStatus | { state: 'off'; macId: null; desk: { state: 'idle' } } {
    return this.hostLink?.status() ?? { state: 'off', macId: null, desk: { state: 'idle' } };
  }

  private requireLink(): HostLink {
    if (!this.hostLink) throw new RpcError(RpcErrorCode.Forbidden, LINK_HOST.copy.notConnected);
    return this.hostLink;
  }

  /** Show a pairing QR for a device of `kind` (chosen here, on the Mac). */
  async linkPairShow(kind: DeviceKind): Promise<{ url: string; qr: boolean[][]; expiresAt: number }> {
    try {
      const { url, expiresAt } = await this.requireLink().showQr(kind);
      return { url, qr: encode(url, { ecc: 'M', border: 0 }).data, expiresAt };
    } catch (err) {
      if (err instanceof RpcError) throw err;
      throw new RpcError(RpcErrorCode.Forbidden, err instanceof PairingLocked ? LINK_HOST.copy.pairLocked : LINK_HOST.copy.notConnected);
    }
  }

  /** The owner pressed Pair on the sheet with this id. Only that sheet pairs. */
  async linkPairConfirm(sheetId: string): Promise<StoredDevice | null> {
    const d = await this.requireLink().confirmPair(sheetId);
    this.changed();
    return d;
  }

  async linkPairCancel(): Promise<void> {
    await this.hostLink?.cancelPairing();
  }

  /** Every device removed, the relay told to drop every route, and the Mac's keys replaced. */
  async linkSignOutEverywhere(): Promise<string[]> {
    for (const d of this.store.devices()) this.dropApns(d.id);
    const gone = this.hostLink ? await this.hostLink.signOutEverywhere() : this.store.removeAll().map((d) => d.id);
    for (const id of gone) this.gateway?.disconnect(id);
    this.changed();
    return gone;
  }

  /** "Turn remote answers back on" for a phone locked by 5 bad Face ID signatures. */
  linkUnlockAnswers(deviceId: string): void {
    this.store.unlockAnswers(deviceId);
    this.changed();
  }

  async close(): Promise<void> {
    if (this.changeTimer) clearTimeout(this.changeTimer);
    await this.applying;
    this.hostLink?.close();
    this.hostLink = null;
    const g = this.gateway;
    this.gateway = null;
    await g?.close();
  }

  private apply(): Promise<void> {
    this.applying = this.applying.then(async () => {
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
          guard: (method, params, caller) => guardCall(method, params, { folders: async () => this.folders().map((f) => f.path), account: this.deps.account, bypass: this.deps.bypass, caller }),
          onStop: (sessionId) => this.push.noteOwnStop(sessionId),
          allowedHosts: (port) => this.allowedHosts(port),
          macLogin: () => this.tailscaleCache?.value.selfLogin,
          onUnknownHost: (h) => { if (h.split(':')[0]!.endsWith('.ts.net')) void this.tailscale(cfg.port, false, true).catch(() => undefined); },
          onAnswer: this.deps.onAnswer,
          onSessionCall: this.deps.onSessionCall,
          lockScreen: (sessionId, permissionId) => this.lockScreenGate(sessionId, permissionId),
          ...(this.deps.desktopEnabled ? { desktopEnabled: this.deps.desktopEnabled } : {}),
          now: this.deps.now,
          log: this.deps.log,
          onChange: () => this.changed(),
        });
        this.deps.log(`phone remote listening on ${host}:${this.gateway.port}`);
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
    if (this.store.config().lan) for (const ip of this.lan()) out.add(`${ip}:${port}`);
    return out;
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

  private lan(): string[] {
    return (this.deps.lanAddresses ?? lanAddresses)();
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
      lanUrls: listening === 'lan' ? this.lan().map((ip) => `http://${ip}:${port}`) : [],
      tailscale: await this.tailscale(port, fresh),
      ...(this.gateway && this.pairing.locked() ? { pairingLocked: true } : {}),
      devices: this.store.devices().map((d) => ({
        id: d.id, name: d.name, pairedAt: d.pairedAt,
        ...(d.lastSeenAt !== undefined ? { lastSeenAt: d.lastSeenAt } : {}),
        ...(d.lastVia ? { lastVia: d.lastVia } : {}),
        connected: this.gateway?.connections(d.id) ?? 0,
        alerts: alertState(d.alerts),
        ...(d.app?.version ? { appVersion: d.app.version } : {}),
        // IDX-746: only when the phone has told us something, and only when it is not fine.
        ...(d.app && phoneAppStatus({ appVersion: d.app.version, protocol: d.app.protocol }) !== 'ok' ? { compat: phoneAppStatus({ appVersion: d.app.version, protocol: d.app.protocol }) as 'phone-old' | 'mac-old' } : {}),
      })),
    };
  }

  async configure(patch: { enabled?: boolean | undefined; lan?: boolean | undefined; port?: number | undefined }): Promise<PhoneRemoteStatus> {
    const before = this.store.config();
    const next = this.store.setConfig(patch);
    if (!next.enabled) this.pairing.cancel();
    if (before.enabled !== next.enabled || before.lan !== next.lan || before.port !== next.port) await this.apply();
    const s = await this.status(true);
    this.deps.broadcast('phone.changed', s);
    return s;
  }

  async startPairing(via: 'tailscale' | 'lan'): Promise<PhonePairing> {
    const s = await this.status(true);
    if (s.listening === 'off') throw new RpcError(RpcErrorCode.Conflict, s.error ?? PHONE_REMOTE.copy.notListening);
    const base = pairingBase(s, via, this.deps.loopbackPairing === true);
    if (!base) throw new RpcError(RpcErrorCode.Conflict, PHONE_REMOTE.copy.pairNeedsAddress);
    const { code, expiresAt } = this.pairing.issue();
    this.changed(); // a new code clears a pairing lockout: Settings drops the warning
    const url = `${base}/pair`;
    return { code, url, expiresAt, qr: encode(`${url}#${code}`, { ecc: 'M', border: 0 }).data };
  }

  /**
   * The phone sent its APNs device token and push key on the encrypted session (after pairing, or when the token changes).
   * Both are sealed. The subscription row keeps the token only so a later send can address the device.
   */
  async registerApns(deviceId: string, token: string, key: string): Promise<{ ok: true }> {
    if (!this.deps.secrets) throw new RpcError(RpcErrorCode.Conflict, 'Use anywhere is off');
    await saveApnsPushRef(this.deps.db, this.deps.secrets, deviceId, token, key, (line) => this.deps.log(line));
    this.push.attachApns(deviceId, token);
    return { ok: true };
  }

  /** The Apple push key (`.p8`, key id, team id). No Settings screen yet. Off unless Use anywhere is on. */
  async setApnsAuth(input: { p8: string; keyId: string; teamId: string }): Promise<{ ok: true }> {
    if (!this.deps.secrets) throw new RpcError(RpcErrorCode.Conflict, 'Use anywhere is off');
    await saveApnsAuth(this.deps.db, this.deps.secrets, input, (line) => this.deps.log(line));
    return { ok: true };
  }

  /**
   * Whether a locked phone may show the command. Default is hide (the row is absent): project and risk only.
   * No Settings screen yet, same as the Apple push key.
   */
  setLockScreenCommand(show: boolean): { ok: true } {
    writeLockScreenCommand(this.deps.db, show);
    return { ok: true };
  }

  /** Fresh within the push expiry, the request still waiting, and Use anywhere on. Otherwise the Deny is not forwarded. */
  private lockScreenGate(sessionId: string, permissionId: string) {
    return gateLockScreenDeny({
      now: this.deps.now(),
      ts: apnsPushAt(permissionId),
      open: this.deps.remoteFacts?.(sessionId, permissionId) != null,
      useAnywhere: useAnywhereEnabled(this.deps.db),
    });
  }

  private dropApns(deviceId: string): void {
    if (!this.deps.secrets) return;
    removeApnsPushRef(this.deps.db, this.deps.secrets, deviceId, (line) => this.deps.log(line));
  }

  /** Removing a phone ends its sockets and deletes its row, and with it the push subscription: no alert reaches it again. */
  async revoke(deviceId: string): Promise<PhoneRemoteStatus> {
    this.dropApns(deviceId);
    const relayDevice = this.store.devices().some((d) => d.id === deviceId && d.staticPub !== undefined);
    if (this.store.remove(deviceId)) {
      this.gateway?.disconnect(deviceId);
      this.deps.log(`phone removed (${deviceId})`);
    }
    // IDX-1185: a relay device also loses its relay route (the relay cuts its sockets) and any live Noise session.
    if (relayDevice) await this.hostLink?.revoke(deviceId);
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

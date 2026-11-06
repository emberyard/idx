import { networkInterfaces } from 'node:os';
import { encode } from 'uqr';
import { PHONE_REMOTE, isTailscaleIPv4 } from '@idx/protocol/config';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import type { PhoneFolder, PhonePairing, PhoneRemoteStatus, PhoneTailscale, Project } from '@idx/protocol/schemas';
import type { Broadcast, Log } from '../context.js';
import type { Db } from '../db/database.js';
import { phoneAppStatus } from '@idx/protocol/config-compat';
import { listPhoneFolders } from './folders.js';
import { type Gateway, startGateway } from './gateway.js';
import { type GuardAccount, type GuardContext, guardCall } from './guard.js';
import { PairingCodes } from './pairing.js';
import { PhonePush, type PhonePushDeps, alertState } from './phone-push.js';
import { PhoneStore } from './phone-store.js';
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
}

/** IPv4 addresses a phone on the same Wi-Fi can reach (not loopback, not Tailscale's 100.64/10). */
export function lanAddresses(): string[] {
  const out: string[] = [];
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      if (isTailscaleIPv4(a.address)) continue;
      out.push(a.address);
    }
  }
  return out;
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
  private error: string | undefined;
  private tailscaleCache: { at: number; port: number; value: PhoneTailscale } | null = null;
  private changeTimer: ReturnType<typeof setTimeout> | null = null;
  private applying: Promise<void> = Promise.resolve();

  constructor(private readonly deps: PhoneServiceDeps) {
    this.store = new PhoneStore(deps.db);
    this.pairing = new PairingCodes(deps.now);
    this.push = new PhonePush({ ...deps.push, store: this.store, now: deps.now, log: deps.log });
  }

  /** Start listening if the user left it on. Never throws (a busy port is shown in Settings). */
  async start(): Promise<void> {
    await this.apply();
  }

  async close(): Promise<void> {
    if (this.changeTimer) clearTimeout(this.changeTimer);
    await this.applying;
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
          onUnknownHost: (h) => { if (h.split(':')[0]!.endsWith('.ts.net')) void this.tailscale(cfg.port, false, true).catch(() => undefined); },
          onAnswer: this.deps.onAnswer,
          onSessionCall: this.deps.onSessionCall,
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
    let base: string | undefined;
    if (via === 'tailscale') {
      if (s.tailscale.running && s.tailscale.dnsName) base = `https://${s.tailscale.dnsName}`;
      else if (this.deps.loopbackPairing) base = `http://${PHONE_REMOTE.loopbackHost}:${s.port}`;
    } else {
      base = s.lanUrls[0];
    }
    if (!base) throw new RpcError(RpcErrorCode.Conflict, PHONE_REMOTE.copy.pairNeedsAddress);
    const { code, expiresAt } = this.pairing.issue();
    this.changed(); // a new code clears a pairing lockout: Settings drops the warning
    const url = `${base}/pair`;
    return { code, url, expiresAt, qr: encode(`${url}#${code}`, { ecc: 'M', border: 0 }).data };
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

import { Connection, originOfSocketUrl, pairOutcome, probeHost, socketUrlOf, type Negotiated, type PairError, type PairTarget } from '@idx/phone-core';
import { PHONE_LINK } from '@idx/protocol/config-phone-link';
import type { MethodName, MethodParams, MethodResult } from '@idx/protocol/schemas';
import { deviceSecurity, relayRandom } from './secure/device';
import { openRelaySocket, pairRelay } from '@idx/phone-relay/phone';
import { linkInfoOf, pairSealed, sealedSocket, signStepUp, stepUpTargetOf } from '@idx/phone-relay/link';
import { PHONE_COMPAT } from '@idx/protocol/config-compat';
import { APP_IDENTITY, APP_VERSION } from './appInfo';
import { deviceInfo } from './deviceInfo';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_CONNECTION } from '@idx/protocol/config-phone-connection';
import { PHONE_RELAY } from '@idx/protocol/config-phone-relay';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import type { WebSocketLike } from '@idx/protocol/rpc';
import { FIND_ID_RE, keptAddresses, loadHosts, originsOf, updateAddresses, type PairedHost } from './hosts';
import { addressProblem, wayOf, type Way } from '@idx/protocol/phone-ways';
import { firstPending, isReachabilityError, withNews, type AnswerOutcome, type HomeLists } from '@idx/phone-core';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import type { Permission, SessionSearchHit } from '@idx/protocol/schemas';
import { phoneLabFromSnapshot, PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { addEarlier, holdsText, noteNews, noteOpened, onSnoozes, setChat, upsertSession, useApp } from './store';

const auth = (h: PairedHost): Record<string, string> => ({ Authorization: `Bearer ${h.token}` });

/**
 * Forget-this-Mac bumps the wave. A load captures the wave when it starts and drops its result if the wave moved,
 * so one Mac's lists cannot land after another Mac's screen (or after the lists were cleared).
 * Each load also has its own sequence, so two overlapping reads of the same section keep the later one.
 * `loadLabs` does not share a sequence with `loadHome`: both run from the same connect.
 */
let phoneLoadWave = 0;
let homeSeq = 0;
let labsSeq = 0;
let usageSeq = 0;
let safetySeq = 0;
let waitingSeq = 0;
let cardsSeq = 0;
const chatSeq = new Map<string, number>();

export function cancelPhoneLoads(): void {
  phoneLoadWave += 1;
}

/** React Native's WebSocket takes headers as its third argument; the token rides there, never in the URL. */
type RNWebSocket = new (url: string, protocols: string[] | undefined, options: { headers: Record<string, string> }) => WebSocketLike;

/**
 * Already closed, and it never sends. A relay address is one of these when this phone cannot use it (no secure random source in this
 * binary, or it was not paired through that relay): the device token is not offered to the relay.
 */
function closedSocket(): WebSocketLike {
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  void Promise.resolve().then(() => {
    for (const fn of listeners.get('error') ?? []) fn({});
    for (const fn of listeners.get('close') ?? []) fn({});
  });
  return {
    readyState: 3,
    send() { /* nothing is sent */ },
    close() { /* already closed */ },
    addEventListener(type, listener) {
      const set = listeners.get(type) ?? new Set();
      set.add(listener);
      listeners.set(type, set);
    },
  };
}

function isRelaySocket(url: string): boolean {
  try { return PHONE_RELAY.route.test(new URL(url).pathname); } catch { return false; }
}

/**
 * IDX-1347: what the connection knows about this Mac's sealed path and device key right now. `host` is replaced when either changes
 * (the connection is not rebuilt); `unpaired` = the Mac said inside the seal that this phone is no longer paired.
 */
export interface SecureRef { host: PairedHost; unpaired: boolean }

/** Step-up call for this binary's device key: needed only on a Mac that has it, for a phone that registered a key. */
const STEPUP_FEATURE = 'bypass.stepup';

/**
 * IDX-1347: the Connection with the silent step-up. A call that moves a chat into Run without asking (sent by the screens exactly as
 * before, after the person confirmed on the phone) gets the Mac's challenge signed by the device key, with no prompt, when this phone
 * registered a key with this Mac. Every other call, and every call from a binary without the key, goes out untouched.
 */
export class PhoneConnection extends Connection {
  secure!: SecureRef;
  override async call<M extends MethodName>(method: M, params: MethodParams<M>, opts?: { timeoutMs?: number }): Promise<MethodResult<M>> {
    const sec = deviceSecurity();
    const ref = this.secure;
    const target = stepUpTargetOf(method, params);
    if (!target || !sec || !ref?.host.stepUp || !this.compat?.features.has(STEPUP_FEATURE)) return super.call(method, params, opts);
    const stepUp = await signStepUp({
      call: (m, p) => super.call(m, p as MethodParams<'phone.stepUp.start'>) as Promise<{ id: string; message: string; actionText: string; macId: string }>,
      sec, macId: ref.host.stepUp.macId, deviceId: ref.host.deviceId, target,
    });
    return super.call(method, { ...(params as object), stepUp } as MethodParams<M>, opts);
  }
}

/**
 * IDX-1347: this phone was paired with the seal (the binary can use it), so its token goes only through the seal or an https address.
 * It never falls back to plain: the Mac refuses that token there anyway.
 */
const sealedPhone = (ref: SecureRef): boolean => deviceSecurity() !== null && ref.host.link !== undefined;
/** A plain-http address of a sealed phone: home is reached only through the seal; any other plain address (http://100.x) not at all. */
const sealedPlain = (ref: SecureRef, origin: string): boolean => sealedPhone(ref) && origin.startsWith('http://');

/**
 * IDX-1347: how many times in a row home took this phone's hello and refused its secret (a removal the Mac no longer remembers, or the
 * Mac lost its sealed-path settings), per pairing. Past `refusedBeforeLine`, one line says to pair again; an open seal clears it.
 */
const sealRefusals = new Map<string, number>();

/** One socket to one paired Mac (the same Connection the web phone app uses; only how a socket opens differs). */
export function connect(h: PairedHost): PhoneConnection {
  const Ws = globalThis.WebSocket as unknown as RNWebSocket;
  const ref: SecureRef = { host: h, unpaired: false };
  const notKnown = (v: boolean): void => { if (v !== (useApp.getState().sealNotKnown === true)) useApp.setState({ sealNotKnown: v }); };
  // A removed phone: the Mac answers 401 to its token (any other answer, or none, means "try again").
  // IDX-1113: unreachable addresses are skipped; none answering = try again.
  // IDX-1344: the list can change while the app runs (the Mac sends its current addresses): the probe reads the live one.
  let conn: PhoneConnection | null = null;
  const refusals = new Map<string, string>();
  /** One address: true = still paired, false = 401, null = no answer in time. */
  const ask = async (o: string): Promise<boolean | null> => {
    // IDX-1693: a dead address must not hold the answer back (the system's own wait is a minute or more).
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const abort = ctl ? setTimeout(() => ctl.abort(), PHONE_CONNECTION.race.probeEachMs) : null;
    try {
      const r = await fetch(`${o}/`, { method: 'HEAD', headers: auth(ref.host), ...(ctl ? { signal: ctl.signal } : {}) });
      // IDX-1347: plain home Wi-Fi is off on the Mac: still paired, but home needs a sealed pairing. One line says so.
      if (wayOf(o) === 'home') {
        const plainOff = r.status === PHONE_REMOTE.http.forbidden;
        if (plainOff !== (useApp.getState().plainOffAtHome === true)) useApp.setState({ plainOffAtHome: plainOff });
      }
      return r.status !== PHONE_REMOTE.http.unauthorized;
    } catch {
      return null; // this address is not reachable from here
    } finally {
      if (abort) clearTimeout(abort);
    }
  };
  const probe = async (): Promise<boolean> => {
    // IDX-1347: the Mac said so inside the seal. A sealed home address is never asked with the token in the clear.
    if (ref.unpaired) return false;
    let sealedOnly = false;
    let sawRelay = false;
    const plain: string[] = [];
    for (const o of (conn ? conn.addresses.map(originOfSocketUrl) : originsOf(h))) {
      // The relay has no page to ask: it answers only inside the seal (an unpaired phone learns it there: `ref.unpaired`).
      if (o.startsWith(PHONE_RELAY.originPrefix)) { sawRelay = sawRelay || h.relay !== undefined; continue; }
      if (sealedPlain(ref, o)) { sealedOnly = true; continue; }
      plain.push(o);
    }
    if (plain.length === 0 && !sealedOnly && !sawRelay) return false;
    // Ticket 1899: the same addresses as before, asked together. One that knows this phone settles it; "removed" counts only when no
    // other address says otherwise (another machine at an old home address may answer 401).
    const refused = await new Promise<boolean>((resolve) => {
      let left = plain.length;
      let no = false;
      if (left === 0) resolve(false);
      for (const o of plain) void ask(o).then((v) => { if (v === true) resolve(false); no = no || v === false; left -= 1; if (left === 0) resolve(no); });
    });
    if (refused) return false;
    if (sealedOnly) void strandedCheck(conn ? conn.addresses.map(originOfSocketUrl) : originsOf(h));
    return true;
  };
  conn = new PhoneConnection(originsOf(h).map(socketUrlOf), probe, (url) => {
    if (isRelaySocket(url)) {
      // IDX-1685: the encrypted relay, only for a phone that paired through it (it holds the rotated secret) and only with a secure random source.
      const random = relayRandom();
      const psk = ref.host.relay?.psk;
      if (!random || !psk) return closedSocket();
      return openRelaySocket(originOfSocketUrl(url), { psk, token: ref.host.token, random, onUnpaired: () => { ref.unpaired = true; } }) ?? closedSocket();
    }
    const origin = originOfSocketUrl(url);
    const sec = deviceSecurity();
    if (sec && sealedPlain(ref, origin)) {
      // IDX-1347: never the plain socket once this phone has its sealed secret (no fallback to plain): home goes through the seal,
      // another plain address is not used at all.
      if (wayOf(origin) !== 'home') return closedSocket();
      const sock = sealedSocket(origin, ref.host.link!, ref.host.token, sec, () => { ref.unpaired = true; }, undefined, () => {
        const n = (sealRefusals.get(h.deviceId) ?? 0) + 1;
        sealRefusals.set(h.deviceId, n);
        if (n >= PHONE_LINK.refusedBeforeLine) notKnown(true);
      });
      if (!sock) return closedSocket();
      sock.addEventListener('open', () => { sealRefusals.delete(h.deviceId); notKnown(false); });
      return sock;
    }
    // IDX-1693: what the platform said when this socket failed, kept for the "why" line (a status or its short error text only).
    const sock = new Ws(url, undefined, { headers: auth(ref.host) });
    sock.addEventListener('error', (e) => { refusals.set(url, socketWhy(e)); });
    sock.addEventListener('open', () => { refusals.delete(url); });
    return sock;
  }, APP_IDENTITY, { ...CONNECTION_OPTIONS, refusal: (url) => { const w = refusals.get(url) ?? null; refusals.delete(url); return w === 'closed' ? null : w; } });
  conn.secure = ref;
  return conn;
}

/**
 * IDX-1347: why a sealed phone cannot connect, for one line on the Mac card. Home Wi-Fi answers its public probe but does not offer
 * the sealed path (e.g. the Mac went back a version): the phone says how to reconnect. This answer is not authenticated, so it only
 * picks the words shown; it never makes the phone use plain home Wi-Fi.
 */
async function strandedCheck(origins: readonly string[]): Promise<void> {
  const home = origins.find((o) => wayOf(o) === 'home' && o.startsWith('http://'));
  if (!home) return;
  try {
    const r = await fetch(`${home}${PHONE_COMPAT.infoPath}`);
    const body = await r.json().catch(() => null) as unknown;
    const stranded = r.status === PHONE_REMOTE.http.ok && linkInfoOf(body) === null;
    if (stranded !== (useApp.getState().sealedStranded === true)) useApp.setState({ sealedStranded: stranded });
  } catch { /* home not reachable either: the Mac is away or asleep */ }
}

/**
 * IDX-1344: the Mac sent its current addresses on this connect (a Mac before this change sends none: nothing changes). They are kept
 * in the Keychain and the live connection tries them from now on, without a reconnect.
 */
export async function learnAddresses(c: Connection, origin: string, told: readonly unknown[] | undefined): Promise<void> {
  if (!told) return;
  const updated = await updateAddresses(origin, told).catch(() => null);
  if (updated) c.setUrls(originsOf(updated).map(socketUrlOf));
}

const WAY_RANK: Record<Way, number> = { home: 0, tailscale: 1, relay: 2, away: 3 };
/**
 * IDX-1344: a dead home address gives up fast; home is tried again in the background while away; a ping notices a network that
 * silently went away. Shared with the tests (`apps/mobile/test`).
 */
export const CONNECTION_OPTIONS = {
  tryMs: (url: string) => (wayOf(originOfSocketUrl(url)) === 'home' ? PHONE_REMOTE.app.homeTryMs : PHONE_REMOTE.app.addressTryMs),
  rank: (url: string) => WAY_RANK[wayOf(originOfSocketUrl(url))],
  way: (url: string) => wayOf(originOfSocketUrl(url)),
  betterEveryMs: PHONE_REMOTE.app.betterEveryMs,
  keepaliveMs: PHONE_REMOTE.app.keepaliveMs,
};

/** IDX-1347 / IDX-1364: pairs inside the seal with the QR's one-time secret, on the QR's home address. */
/** Why pairing did not happen. IDX-1365: `qrClosed`, `refused` and `tooOld` mean the Mac was reached and said no (`failed` = not reached). */
export type PairFailure = PairError | 'plain' | 'noSeal' | 'sealUsed' | 'qrClosed' | 'refused' | 'tooOld';
/** IDX-1373: a failed pairing, with one short line saying which step failed and how (no code, secret or token). */
export type PairFailed = { ok: false; error: PairFailure; detail?: string };

/**
 * IDX-1373: the "Details" line on the pairing error card, so one screenshot names the cause: the step, what happened, the address
 * (host and port only) and whether this binary has the device key. Example: "step: open link · http 403 · 192.168.1.5:47625 · key on".
 */
export function pairDetail(step: string, what: string, origin: string | null, key: boolean): string {
  let where = '';
  // Ticket 1376 (H-1): an IPv4 address shows only its first two parts ("192.168.x.x:47625"), enough to tell one network from another.
  try { if (origin) where = new URL(origin).host.replace(/^(\d+\.\d+)\.\d+\.\d+(?=:|$)/, '$1.x.x'); } catch { where = ''; }
  return ['step: ' + step, what, where, key ? 'key on' : 'key off'].filter((x) => x !== '').join(' · ');
}

/** Ticket 1376 (H-3): text the Mac sent, as it may appear in the Details line: plain characters only, short. */
export function macText(v: unknown): string {
  return String(v).replace(/[^A-Za-z0-9 .:-]/g, '').slice(0, 32).trim();
}

/**
 * IDX-1373: what a socket's error event says. Ticket 1376 (H-5): "http <n>" only from a status the event carries as a number (never a
 * number found in its text, which may be part of an address); otherwise the text, plain characters only, short.
 */
export function socketWhy(event: unknown): string {
  if (typeof event !== 'object' || event === null) return 'closed';
  const status = (event as { status?: unknown }).status;
  if (typeof status === 'number' && Number.isInteger(status) && status >= 100 && status <= 599) return `http ${status}`;
  const m = (event as { message?: unknown }).message;
  return typeof m === 'string' && m !== '' ? m.replace(/[^\w .:-]/g, '').replace(/\b(\d+\.\d+)\.\d+\.\d+\b/g, '$1.x.x').slice(0, 48) : 'closed';
}

type RawWs = new (url: string) => { readyState: number; send(d: Uint8Array): void; close(): void; addEventListener(t: 'open' | 'close' | 'error' | 'message', l: (e: unknown) => void): void; binaryType?: string };
/** IDX-1373: the platform WebSocket, watched: did it open, and what did its first error say. */
function watchedWs(seen: { opened: boolean; why: string | null }): RawWs {
  const Base = globalThis.WebSocket as unknown as RawWs;
  return function W(url: string) {
    const ws = new Base(url);
    ws.addEventListener('open', () => { seen.opened = true; });
    ws.addEventListener('error', (e) => { if (seen.why === null) seen.why = socketWhy(e); });
    return ws;
  } as unknown as RawWs;
}

async function pairInSeal(t: PairTarget, name: string, sec: NonNullable<ReturnType<typeof deviceSecurity>>, linkInfo: { room: string }): Promise<{ ok: true; host: PairedHost; replaced?: string } | PairFailed> {
  if (!t.link) return { ok: false, error: 'failed', detail: pairDetail('read QR', 'no secret', t.origin, true) };
  // Pairing again: the earlier pairing with this Mac is named (inside the seal) so the Mac ends it, old token and key included.
  // R5-9: chosen only by the exact stored origin, never by an unauthenticated /api/info id or a kept address (either can be rewritten
  // on the way and would name, and send the token of, a pairing with another Mac).
  const known = await loadHosts().catch(() => [] as PairedHost[]);
  const before = known.find((h) => h.origin === t.origin);
  const seen = { opened: false, why: null as string | null };
  const r = await pairSealed({ origin: t.origin, room: linkInfo.room, secret: t.link, code: t.code, name, appVersion: APP_VERSION, sec, Ws: watchedWs(seen), device: { ...deviceInfo() }, replaces: before ? { deviceId: before.deviceId, token: before.token } : undefined });
  // IDX-1365: the Mac answered inside the seal and refused without a reason the phone knows: it no longer holds this QR (closed on the
  // Mac, a newer one shown, or ten minutes passed). Never "check that your Mac is on": it was reached.
  if (!r.ok) {
    const detail = !seen.opened ? pairDetail('open link', seen.why ?? 'no answer', t.origin, true)
      : pairDetail('sealed pairing', `${macText(r.error)}${'sealRefused' in r && r.sealRefused ? ' refused' : ''}${'macRefused' in r && r.macRefused ? ' closed' : ''}`, t.origin, true);
    return { ok: false, error: (['wrong', 'expired', 'limited', 'full'] as const).find((e) => e === r.error) ?? ('sealRefused' in r && r.sealRefused ? 'sealUsed' : 'macRefused' in r && r.macRefused ? 'qrClosed' : 'failed'), detail };
  }
  const addresses = keptAddresses(t.origin, r.addresses);
  // R4-8: kept only as the Mac said it inside the seal (an /api/info answer on the Wi-Fi is unauthenticated).
  const id = r.findId && FIND_ID_RE.test(r.findId) ? r.findId : null;
  return { ok: true, host: {
    origin: t.origin, deviceId: r.deviceId, token: r.token, label: new URL(t.origin).host, pairedAt: Date.now(),
    ...(addresses.length ? { addresses } : {}), link: { psk: r.psk, room: linkInfo.room }, ...(r.stepUpMacId ? { stepUp: { macId: r.stepUpMacId } } : {}),
    ...(id ? { find: { id } } : {}),
  }, ...(before ? { replaced: before.deviceId } : {}) };
}

/** IDX-1685: pairs through the relay; the code, the token and the rotated secret travel only inside the seal. */
async function pairViaRelay(t: PairTarget, relay: NonNullable<PairTarget['relay']>, name: string): Promise<{ ok: true; host: PairedHost; replaced?: string } | PairFailed> {
  const random = relayRandom();
  if (!random) return { ok: false, error: 'failed', detail: pairDetail('relay', 'no secure random source in this app', null, false) };
  const r = await pairRelay({ relay, code: t.code }, { name, appVersion: APP_VERSION, protocol: PHONE_COMPAT.protocol, features: PHONE_COMPAT.features.map((f) => f.id), random, device: { ...deviceInfo() } });
  if (!r.ok) {
    const error = (['wrong', 'expired', 'limited', 'full'] as const).find((e) => e === r.error) ?? ('sealRefused' in r && r.sealRefused ? 'sealUsed' : 'macRefused' in r && r.macRefused ? 'qrClosed' : 'failed');
    return { ok: false, error, detail: pairDetail('relay pairing', r.error, null, true) };
  }
  const addresses = keptAddresses(t.origin, r.addresses);
  const id = r.findId && FIND_ID_RE.test(r.findId) ? r.findId : null;
  const known = await loadHosts();
  const before = known.find((h) => h.origin === t.origin);
  return { ok: true, host: {
    origin: t.origin, deviceId: r.deviceId, token: r.token, label: new URL(relay.socketUrl).host, pairedAt: Date.now(),
    ...(addresses.length ? { addresses } : {}), relay: { psk: r.psk }, ...(id ? { find: { id } } : {}),
  }, ...(before ? { replaced: before.deviceId } : {}) };
}

/** Pairs with the code from the QR (or typed). The reply's body carries the token; nothing is stored until it is in the Keychain. */
export async function pair(t: PairTarget, name: string): Promise<{ ok: true; host: PairedHost; replaced?: string } | PairFailed> {
  // IDX-1685: a relay QR pairs through the encrypted relay. A binary without a secure random source sends nothing.
  if (t.relay) return pairViaRelay(t, t.relay, name);
  // IDX-1113: plain http is for the home network and Tailscale only. Nothing is sent (no code, no probe) to any other http address.
  if (addressProblem(t.origin) === 'plain') return { ok: false, error: 'plain' };
  const sec = deviceSecurity();
  // IDX-1364: a QR that carries the sealed path's room (and its secret) pairs inside the seal at once: nothing is asked in the clear first.
  // That is the only way to pair on the Mac's encrypted listener (unencrypted home Wi-Fi off, no Tailscale), which answers nothing plain.
  if (sec && t.link && t.room && t.origin.startsWith('http://') && wayOf(t.origin) === 'home') return pairInSeal(t, name, sec, { room: t.room });
  // IDX-746: ask the Mac what it is before the code is sent, so a wrong-try is never spent on a Mac that cannot pair. A Mac from before the
  // probe answers 401 (legacy): pairing goes the old way and `pairOutcome` catches a Mac that is too old.
  let infoBody: unknown = null;
  const probe = await probeHost(t.origin, async (url, init) => {
    const r = await fetch(url, init);
    // IDX-1347: the same answer, read once more for the sealed path (a Mac before it says nothing about one).
    try { infoBody = await r.clone().json(); } catch { infoBody = null; }
    return r;
  });
  if (probe.kind === 'unreachable') return { ok: false, error: 'failed', detail: pairDetail('ask Mac', 'no answer', t.origin, sec !== null) };
  if (probe.kind === 'info') {
    if (!probe.compatible) return { ok: false, error: probe.protocol.current < PHONE_COMPAT.protocol.min ? 'outdated' : 'appOutdated' };
    if (!probe.nativePairing) return { ok: false, error: 'outdated' };
  }
  // IDX-1347: both sides can: pair inside the seal on home Wi-Fi. The code, the token and the key never travel in the clear.
  const linkInfo = probe.kind === 'info' ? linkInfoOf(infoBody) : null;
  if (sec && t.link && t.origin.startsWith('http://')) {
    // The QR itself proves this Mac has the seal, so an answer on the Wi-Fi that leaves it out (rewritten, or a different machine at that
    // address) never makes the phone send the code in the clear: nothing is sent.
    if (!linkInfo || wayOf(t.origin) !== 'home') return { ok: false, error: 'noSeal', detail: pairDetail('ask Mac', linkInfo ? 'not home Wi-Fi' : 'no sealed path', t.origin, true) };
    return pairInSeal(t, name, sec, linkInfo);
  }
  // IDX-1347: a device key goes only with a pairing that is encrypted end to end (https here; the seal above). Over plain http the
  // phone pairs as on dev, without a key.
  let stepUpKey: string | undefined;
  if (sec && t.origin.startsWith('https://')) { try { stepUpKey = await sec.publicKey(); } catch { stepUpKey = undefined; } }
  let res: Response;
  // A Mac that never answers ends as "could not pair" instead of a spinner (the gateway's own pre-pairing limit).
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), PHONE_REMOTE.limits.preAuthTimeoutMs);
  try {
    res = await fetch(`${t.origin}/api/pair`, {
      signal: abort.signal,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: t.code, name, client: PHONE_REMOTE.native.pairClient, appVersion: APP_VERSION, protocol: PHONE_COMPAT.protocol, features: PHONE_COMPAT.features.map((f) => f.id), device: deviceInfo(), ...(stepUpKey ? { stepUpKey } : {}) }),
    });
  } catch {
    return { ok: false, error: 'failed', detail: pairDetail('send code', 'no answer', t.origin, sec !== null) };
  } finally {
    clearTimeout(timer);
  }
  const body = await res.json().catch(() => null);
  const out = pairOutcome(res.status, body);
  // IDX-1365: the Mac answered its probe as a Mac that pairs this app, then refused the code in the clear (403: unencrypted home Wi-Fi is
  // off; 404: the QR named its encrypted listener). It was reached: with no sealed path in this binary it is too old for that Mac.
  if (!out.ok && probe.kind === 'info' && (res.status === PHONE_REMOTE.http.forbidden || res.status === PHONE_REMOTE.http.notFound) && (out.error === 'outdated' || out.error === 'failed')) {
    return { ok: false, error: sec ? 'refused' : 'tooOld', detail: pairDetail('send code', `http ${res.status}`, t.origin, sec !== null) };
  }
  if (!out.ok) return { ...out, detail: pairDetail('send code', `http ${res.status}`, t.origin, sec !== null) };
  // The Mac also tells a native phone its other addresses (home Wi-Fi, away). Only well-formed, allowed ones are kept.
  const told = typeof body === 'object' && body !== null && Array.isArray((body as { addresses?: unknown }).addresses) ? (body as { addresses: unknown[] }).addresses : [];
  const addresses = keptAddresses(t.origin, told);
  const macId = stepUpKey && typeof body === 'object' && body !== null ? (body as { stepUp?: { macId?: unknown } }).stepUp?.macId : undefined;
  return { ok: true, host: { origin: t.origin, deviceId: out.deviceId, token: out.token, label: new URL(t.origin).host, pairedAt: Date.now(), ...(addresses.length ? { addresses } : {}), ...(typeof macId === 'string' ? { stepUp: { macId } } : {}) } };
}

/**
 * IDX-746 (R9): each section loads on its own. One failing call leaves that section as it was and the others show; only when every
 * section failed does the load fail (the screen then says it cannot reach the Mac).
 * ticket 1904: each list is drawn as it arrives, and the safety facts, the usage and the Labs switches are asked for with them, once.
 */
export async function loadHome(c: Connection): Promise<void> {
  const wave = phoneLoadWave;
  const seq = ++homeSeq;
  const fresh = (): boolean => wave === phoneLoadWave && seq === homeSeq;
  // The lists are true from here: news that lands while they are on the way is newer, and goes on top of them.
  const at = Date.now();
  const { news, stop } = noteNews();
  /** One list from the Mac onto the screen, with what the Mac has said since on top. Later news goes to the store by itself. */
  const put = (got: Partial<HomeLists>): void => {
    if (!fresh()) return;
    const cur = useApp.getState();
    const all = withNews({ projects: [], attention: [], profiles: [], snoozes: [], sessions: [], ...got }, news);
    useApp.setState({
      projects: got.projects ? all.projects : cur.projects,
      attention: got.attention ? all.attention : cur.attention,
      profiles: got.profiles ? all.profiles : cur.profiles,
      snoozes: got.snoozes ? all.snoozes : cur.snoozes,
      sessions: got.sessions ? Object.fromEntries(all.sessions.map((x) => [x.id, x])) : cur.sessions,
    });
  };
  const lists = Promise.allSettled([
    c.call('project.list', {}).then((projects) => put({ projects })),
    c.call('session.list', {}).then((sessions) => put({ sessions })),
    c.call('attention.list', {}).then((attention) => put({ attention })),
    c.call('profile.list', {}).then((profiles) => put({ profiles })),
    c.call('snooze.list', {}).then((snoozes) => put({ snoozes })),
  ]);
  const facts = Promise.all([loadSafety(c), loadLabs(c), loadUsage(c), loadPicks(c)]);
  let r;
  try { r = await lists; } finally { stop(); }
  if (!fresh()) return;
  const [projects, , , , snoozes] = r;
  if (r.slice(0, 4).every((x) => x.status === 'rejected')) throw (projects as PromiseRejectedResult).reason;
  // An older Mac does not know snoozes: none.
  if (snoozes.status === 'rejected') put({ snoozes: [] });
  // Only now: until every list has been asked for, the screens must not say "nothing needs you" about lists they did not get.
  useApp.setState({ homeLoaded: true, homeAt: at });
  await facts;
}

/** The Mac's trust and Bypass facts (read-only); a failure keeps the careful values already held. */
export async function loadSafety(c: Connection): Promise<void> {
  const wave = phoneLoadWave;
  const seq = ++safetySeq;
  const s = await c.call('safety.get', {}).catch(() => null);
  if (wave !== phoneLoadWave || seq !== safetySeq) return;
  if (s) useApp.setState({ safety: { trustByProject: s.trustByProject, bypassConfirmed: s.bypassConfirmed, alwaysBypass: s.alwaysBypass, defaultMode: s.defaultMode } });
}

/** IDX-2057: the Mac's starred models and marks. An older Mac refuses the method: the lists then show no stars. */
export async function loadPicks(c: Connection): Promise<void> {
  const wave = phoneLoadWave;
  const picks = await c.call('modelPicks.get', {}).catch(() => null);
  if (wave !== phoneLoadWave) return;
  if (picks?.starred) useApp.setState({ picks });
}

/** IDX-747 P6: asks the Mac for the Usage glance. An older Mac refuses the method: that reads as "no usage screen", never an error. */
export async function loadUsage(c: Connection): Promise<void> {
  const wave = phoneLoadWave;
  const seq = ++usageSeq;
  // IDX-1529: `account.usage` (on the phone's list since ticket 746) carries each window's own read time and the account id, so a chat
  // shows its own account's limits with their age. A Mac that refuses it keeps the `phone.usage` figures alone.
  const [usage, accountUsage] = await Promise.all([c.call('phone.usage', {}).catch(() => null), c.call('account.usage', {}).catch(() => null)]);
  if (wave !== phoneLoadWave || seq !== usageSeq) return;
  useApp.setState({ usage, accountUsage: Array.isArray(accountUsage) ? accountUsage : null });
}

export async function loadChat(c: Connection, id: string): Promise<void> {
  const wave = phoneLoadWave;
  const seq = (chatSeq.get(id) ?? 0) + 1;
  chatSeq.set(id, seq);
  noteOpened(id); // its words are kept from here on
  const { messages, pendingPermissions } = await c.call('session.messages', { id, limit: PHONE_REMOTE.app.pageSize });
  if (wave !== phoneLoadWave || chatSeq.get(id) !== seq || !holdsText(id)) return;
  setChat(id, messages, pendingPermissions, PHONE_REMOTE.app.pageSize);
}

/** Ticket 1899: the page of rows before the oldest one held, put above it. False = nothing was added (the start, or the thread changed). */
export async function loadEarlierPage(c: Connection, id: string): Promise<boolean> {
  const wave = phoneLoadWave;
  const oldest = useApp.getState().chats[id]?.messages[0];
  if (!oldest) return false;
  const limit = PHONE_REMOTE.app.pageSize;
  const { messages } = await c.call('session.messages', { id, beforeTs: oldest.ts, beforeId: oldest.id, limit });
  return wave === phoneLoadWave && addEarlier(id, oldest.id, messages, limit);
}

/**
 * The Mac's Labs switches, read-only. ticket 746 P6: a Mac without this call, or a failure, reads every switch Off.
 * IDX-746: is the v2 shell on? A current Mac omits the finished row, which means On.
 * An older Mac that still lists Off, or that refuses `labs.get`, keeps the old Inbox.
 */
export async function loadLabs(c: Connection): Promise<void> {
  const wave = phoneLoadWave;
  const seq = ++labsSeq;
  const snap = await c.call('labs.get', {}).catch(() => null);
  if (wave !== phoneLoadWave || seq !== labsSeq) return;
  useApp.setState({
    v2: phoneLabFromSnapshot(snap?.features, PHONE_V2.labId, { limited: 'on' }),
    labs: snap ? snap.features.map((f) => ({ id: f.id, state: f.state, projects: f.projects })) : null,
  });
}

/** Ticket 1899: why a call to the Mac failed. `sent` = it was the answer itself, so with no reply the Mac may still have taken it. */
function missed(e: unknown, sent: boolean): AnswerOutcome {
  if (!(e instanceof RpcError)) return isReachabilityError(e instanceof Error ? e.message : String(e)) ? 'away' : 'refused'; // the phone's own: nothing left it
  if (e.code === RpcErrorCode.Closed || e.code === RpcErrorCode.Timeout) return sent ? 'unsure' : 'away';
  // "Conflict" alone is not enough: a chat that is not running refuses with it too, and its request still waits.
  const answered = e.code === RpcErrorCode.Conflict && PHONE_WEB.answeredMarks.some((w) => e.message.toLowerCase().includes(w));
  return answered || e.code === RpcErrorCode.NotFound ? 'gone' : 'refused';
}

/**
 * Ticket 1899: one try at Archive or Put away, for the answer queue. Every try first asks whether the chat has something
 * new to say since it was pressed (`mark`): then it stays where it is, so a new reply or request is never hidden by an old press.
 */
export async function tidyFromInbox(c: Connection, sessionId: string, mark: string, act: () => Promise<unknown>, wanted: () => boolean): Promise<AnswerOutcome> {
  try {
    const now = attentionMark(await c.call('attention.list', {}), sessionId);
    if (now !== '' && now !== mark) return 'done';
  } catch (e) { return missed(e, false); }
  if (!wanted()) return 'away';
  try { await act(); return 'done'; } catch (e) { return missed(e, true); }
}
/** What a chat wants from the person right now, as one comparable text ('' = nothing). */
export const attentionMark = (items: readonly { sessionId: string; kind: string; since: number }[], sessionId: string): string => {
  const a = items.find((x) => x.sessionId === sessionId);
  return a ? `${a.kind}:${a.since}` : '';
};

/** Pins asked for and not yet answered: what the Mac last confirmed, and which ask is the newest. */
const pins = new Map<string, { confirmed: boolean; asked: number }>();
/**
 * Ticket 2015: pinned in the same frame as the tap. When the Mac says no, the chat shows what the Mac last confirmed, also after several quick taps.
 * The caller says why it did not work.
 */
export async function pinChat(c: Connection, id: string, pinned: boolean): Promise<void> {
  const show = (v: boolean): void => { const x = useApp.getState().sessions[id]; if (x) upsertSession({ ...x, pinned: v }); };
  const was = pins.get(id) ?? { confirmed: useApp.getState().sessions[id]?.pinned === true, asked: 0 };
  was.asked += 1;
  const mine = was.asked;
  pins.set(id, was);
  show(pinned);
  try {
    await c.call('session.setPinned', { id, pinned });
    was.confirmed = pinned;
    if (mine === was.asked) pins.delete(id);
  } catch (e) {
    if (mine === was.asked) { pins.delete(id); show(was.confirmed); }
    throw e;
  }
}

/** IDX-746: Put away on a row. Same host snooze as the Mac, until the chat replies (`wakeAt: null`). */
export async function laterFromInbox(c: Connection, sessionId: string): Promise<void> {
  const items = await c.call('snooze.set', { sessionId, wakeAt: null });
  if (Array.isArray(items)) onSnoozes(items);
}

/** IDX-1592: Wake now on a put-away chat (the web phone's Wake). The Mac answers with the new list; an older answer just drops the chat from the local list. */
export async function wakeFromInbox(c: Connection, sessionId: string): Promise<boolean> {
  try {
    const items = await c.call('snooze.wake', { sessionId });
    onSnoozes(Array.isArray(items) ? items : useApp.getState().snoozes.filter((z) => z.sessionId !== sessionId));
    return true;
  } catch {
    return false;
  }
}

/** The oldest waiting request of each given chat (for the risk chip). A chat that fails to answer is left without one ("Checking…"). */
export async function loadWaiting(c: Connection, ids: readonly string[]): Promise<void> {
  const wave = phoneLoadWave;
  const seq = ++waitingSeq;
  const got = await Promise.all(ids.map(async (id) => {
    const r = await c.call('session.messages', { id, limit: 1 }).catch(() => null);
    return [id, r?.pendingPermissions] as const;
  }));
  if (wave !== phoneLoadWave || seq !== waitingSeq) return;
  useApp.setState((s) => {
    const waiting = { ...s.waiting };
    const chats = { ...s.chats };
    for (const [id, list] of got) {
      const p = list ? firstPending(list) : undefined;
      if (p) waiting[id] = p; else delete waiting[id];
      // A card held from before (answered on the Mac while this phone was asleep) goes with it.
      const chat = chats[id];
      if (list && chat) chats[id] = { ...chat, pending: list.filter((x) => !x.resolvedAs) };
    }
    for (const id of Object.keys(waiting)) if (!ids.includes(id)) delete waiting[id];
    return { waiting, chats };
  });
}

/** What a request asks to do, as one comparable text. The Mac can fill in a command later under the same request id. */
export const asked = (p: Pick<Permission, 'tool' | 'input'>): string => JSON.stringify([p.tool, p.input ?? null]);

export interface Answer {
  sessionId: string; permissionId: string; decision: 'allow' | 'deny'; message?: string | undefined;
  /** What was picked or typed, per question. */ answers?: Record<string, string | string[]> | undefined;
  /** With `allow`: also from now on. */ always?: boolean | undefined;
  /** Ticket 2039: the words typed in the message box that this answer carries, for the box again if it does not go. Never sent as such. */ words?: string | undefined;
  /** Ticket 1920: put back after a restart: what the request said then. It is sent only if it still says that, Allow or Deny. */ shown?: string | undefined;
}

/**
 * ticket 1904: what became of an answer this phone gave, by request id, for the Answer sheet. `taken`: the Mac has it. `elsewhere`: nothing
 * was waiting under that id any more. `refused`: the Mac, or the check before sending, said no. Nothing here while it is on its way.
 */
export type AnswerEnd = 'taken' | 'elsewhere' | 'refused';
const ends = new Map<string, { unsure: boolean; end: AnswerEnd | null }>();
const ENDS_KEPT = 50;
export const answerEnd = (permissionId: string): AnswerEnd | null => ends.get(permissionId)?.end ?? null;
/** A new answer to this request is about to be given: what became of an earlier one no longer counts. */
export const forgetAnswerEnd = (permissionId: string): void => { ends.delete(permissionId); };
function noteTry(id: string, out: AnswerOutcome): AnswerOutcome {
  const was = ends.get(id) ?? { unsure: false, end: null };
  // Taken stays taken. Gone after a try whose reply was lost: that try arrived (the same reading as the answer queue's).
  const end = was.end === 'taken' || out === 'done' ? 'taken' : out === 'gone' ? (was.unsure ? 'taken' : 'elsewhere') : out === 'refused' ? 'refused' : null;
  ends.delete(id);
  ends.set(id, { unsure: was.unsure || out === 'unsure', end });
  if (ends.size > ENDS_KEPT) ends.delete(ends.keys().next().value!);
  return out;
}

/**
 * Ticket 1899: one try at an answer, for the answer queue. The Mac is asked what waits now, and only the request that was pressed is
 * answered, by its id: one that took its place never is (IDX-1183). `may` = whether that request, as it is now, may still be allowed.
 */
export async function answerRequest(c: Connection, a: Answer, wanted: () => boolean = () => true, may: (p: Permission) => boolean = () => true): Promise<AnswerOutcome> {
  return noteTry(a.permissionId, await tryAnswer(c, a, wanted, may));
}
async function tryAnswer(c: Connection, a: Answer, wanted: () => boolean, may: (p: Permission) => boolean): Promise<AnswerOutcome> {
  let p: Permission | undefined;
  try {
    const r = await c.call('session.messages', { id: a.sessionId, limit: 1 });
    p = r.pendingPermissions.find((x) => x.id === a.permissionId && !x.resolvedAs);
  } catch (e) { return missed(e, false); }
  if (!p) return 'gone';
  if (a.shown !== undefined && a.shown !== asked(p)) return 'refused';
  if (a.decision === 'allow' && !may(p)) return 'refused';
  if (!wanted()) return 'away'; // taken back while the Mac was asked: nothing is sent
  try {
    await c.call('session.answerPermission', { id: a.sessionId, permissionId: a.permissionId, decision: a.decision === 'allow' && a.always ? 'always' : a.decision,
      ...(a.answers === undefined ? {} : { answers: a.answers }), ...(a.message === undefined ? {} : { message: a.message }) });
  } catch (e) { return missed(e, true); }
  useApp.setState((s) => {
    if (s.waiting[a.sessionId]?.id !== a.permissionId) return {};
    const { [a.sessionId]: _gone, ...waiting } = s.waiting;
    return { waiting };
  });
  return 'done';
}

/** The Mac's cards for the projects (branch, unsaved counts). A Mac without `project.cards`, or a failure, leaves what is held. */
export async function loadCards(c: Connection): Promise<void> {
  const wave = phoneLoadWave;
  const seq = ++cardsSeq;
  const r = await c.call('project.cards', {}).catch(() => null);
  if (wave !== phoneLoadWave || seq !== cardsSeq) return;
  if (r?.cards) useApp.setState({ cards: Object.fromEntries(r.cards.map((x) => [x.projectId, x])) });
}

export type MessageSearch = { ok: true; hits: SessionSearchHit[]; index: 'ready' | 'building' | 'off' } | { ok: false };

/** Message-text search on the Mac (its FTS index). Also reads the index state so the screen can say when results may be missing. */
export async function searchMessages(c: Connection, query: string): Promise<MessageSearch> {
  const [hits, st] = await Promise.all([
    c.call('session.search', { query, limit: PHONE_V2.search.hitLimit }).catch(() => null),
    c.call('search.status', {}).catch(() => null),
  ]);
  return hits ? { ok: true, hits, index: st?.state ?? 'ready' } : { ok: false };
}

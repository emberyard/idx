import { Connection, originOfSocketUrl, pairOutcome, probeHost, socketUrlOf, type Negotiated, type PairError, type PairTarget } from '@idx/phone-core';
import { encryptedOrigin, PHONE_LINK } from '@idx/protocol/config-phone-link';
import type { MethodName, MethodParams, MethodResult } from '@idx/protocol/schemas';
import { deviceSecurity } from './secure/device';
import { linkInfoOf, pairSealed, sealedSocket, signStepUp, stepUpTargetOf } from '@idx/phone-relay/link';
import { PHONE_COMPAT } from '@idx/protocol/config-compat';
import { APP_IDENTITY, APP_VERSION } from './appInfo';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_RELAY } from '@idx/protocol/config-phone-relay';
import type { WebSocketLike } from '@idx/protocol/rpc';
import { keptAddresses, originsOf, updateAddresses, updateSecure, type PairedHost } from './hosts';
import { addressProblem, wayOf, type Way } from '@idx/protocol/phone-ways';
import { firstPending, swipeApprovable } from '@idx/phone-core';
import type { SessionSearchHit } from '@idx/protocol/schemas';
import { phoneLabFromSnapshot, PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { setChat, setHome, useApp } from './store';

const auth = (h: PairedHost): Record<string, string> => ({ Authorization: `Bearer ${h.token}` });

/** React Native's WebSocket takes headers as its third argument; the token rides there, never in the URL. */
type RNWebSocket = new (url: string, protocols: string[] | undefined, options: { headers: Record<string, string> }) => WebSocketLike;

/**
 * Already closed, and it never sends. A relay address is one of these: this app has no secure random
 * source, so it does not open that socket, and the device token is not offered to the relay.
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
 * IDX-1347: this phone has its sealed secret (and the binary can use it), so its token goes only through the seal or an encrypted
 * address. A paused secret (the Mac proved over an encrypted path that it went back to a version without the seal) is not used.
 */
const sealedPhone = (ref: SecureRef): boolean => deviceSecurity() !== null && ref.host.link !== undefined && ref.host.link.paused !== true;
/** A plain-http address of a sealed phone: home is reached only through the seal; any other plain address (http://100.x) not at all. */
const sealedPlain = (ref: SecureRef, origin: string): boolean => sealedPhone(ref) && origin.startsWith('http://');

/** One socket to one paired Mac (the same Connection the web phone app uses; only how a socket opens differs). */
export function connect(h: PairedHost): PhoneConnection {
  const Ws = globalThis.WebSocket as unknown as RNWebSocket;
  const ref: SecureRef = { host: h, unpaired: false };
  // A removed phone: the Mac answers 401 to its token (any other answer, or none, means "try again").
  // IDX-1113: every address is asked in order; the first that answers decides. Unreachable ones are skipped; none answering throws (= try again).
  // IDX-1344: the list can change while the app runs (the Mac sends its current addresses): the probe reads the live one.
  let conn: PhoneConnection | null = null;
  const probe = async (): Promise<boolean> => {
    // IDX-1347: the Mac said so inside the seal. A sealed home address is never asked with the token in the clear.
    if (ref.unpaired) return false;
    let sawHttp = false;
    let sealedOnly = false;
    for (const o of (conn ? conn.addresses.map(originOfSocketUrl) : originsOf(h))) {
      if (o.startsWith(PHONE_RELAY.originPrefix)) continue;
      if (sealedPlain(ref, o)) { sealedOnly = true; continue; }
      sawHttp = true;
      try {
        const r = await fetch(`${o}/`, { method: 'HEAD', headers: auth(ref.host) });
        return r.status !== PHONE_REMOTE.http.unauthorized;
      } catch { /* this address is not reachable from here */ }
    }
    if (!sawHttp && !sealedOnly) return false;
    if (sealedOnly) void strandedCheck(conn ? conn.addresses.map(originOfSocketUrl) : originsOf(h));
    throw new Error('unreachable');
  };
  conn = new PhoneConnection(originsOf(h).map(socketUrlOf), probe, (url) => {
    if (isRelaySocket(url)) return closedSocket();
    const origin = originOfSocketUrl(url);
    const sec = deviceSecurity();
    if (sec && sealedPlain(ref, origin)) {
      // IDX-1347: never the plain socket once this phone has its sealed secret (no fallback to plain): home goes through the seal,
      // another plain address is not used at all.
      if (wayOf(origin) !== 'home') return closedSocket();
      return sealedSocket(origin, ref.host.link!, ref.host.token, sec, () => { ref.unpaired = true; }) ?? closedSocket();
    }
    return new Ws(url, undefined, { headers: auth(ref.host) });
  }, APP_IDENTITY, CONNECTION_OPTIONS);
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

/**
 * IDX-1347: after each handshake, with no prompt and nothing shown. On a Mac that has the sealed path, a phone whose binary has the
 * native parts registers its device key once (trust on first use) and, only while on an encrypted path (Tailscale or the away address,
 * or already sealed), fetches its sealed home Wi-Fi secret. A Mac that no longer lists the sealed path (it went back to an older IDX)
 * makes the phone forget its secret, so home Wi-Fi works the old way again. Any failure leaves things as they were.
 */
export async function secureAfterHello(c: PhoneConnection, n: Negotiated): Promise<void> {
  const sec = deviceSecurity();
  const ref = c.secure;
  if (!sec || !ref || n.source !== 'hello') return;
  const origin = ref.host.origin;
  const active = originOfSocketUrl(c.activeUrl);
  const way = wayOf(active);
  const sealedNow = way === 'home' && ref.host.link !== undefined && ref.host.link.paused !== true;
  // Encrypted = the seal, https (Tailscale Serve, the away address) or the relay. Plain http to a 100.x address is not.
  const encrypted = sealedNow || encryptedOrigin(active);
  if (useApp.getState().sealedStranded) useApp.setState({ sealedStranded: false });
  if (!n.features.has(PHONE_LINK.feature)) {
    // Only an authentic answer over an encrypted path may pause the seal (the Mac went back to a version without it). The secret is kept,
    // paused, so it comes back by itself when the Mac offers the seal again.
    if (ref.host.link && !ref.host.link.paused && encrypted) {
      const next = await updateSecure(origin, { link: { ...ref.host.link, paused: true } }).catch(() => null);
      if (next) ref.host = next;
    }
    return;
  }
  if (ref.host.link?.paused && encrypted) {
    const { paused: _p, ...link } = ref.host.link;
    const next = await updateSecure(origin, { link }).catch(() => null);
    if (next) ref.host = next;
  }
  // A device key and the sealed secret are only ever set up over an encrypted path, never plain home Wi-Fi.
  if (!encrypted) return;
  if (!ref.host.stepUp && n.features.has(STEPUP_FEATURE)) {
    try {
      const key = await sec.publicKey();
      const r = await c.call('phone.stepUp.register', { deviceId: ref.host.deviceId, key });
      const next = await updateSecure(origin, { stepUp: { macId: r.macId } });
      if (next) ref.host = next;
    } catch { /* tried again on the next connect */ }
  }
  if (!ref.host.link) {
    try {
      const r = await c.call('phone.link.enroll', { deviceId: ref.host.deviceId });
      if (/^[A-Za-z0-9_-]{43}$/.test(r.psk) && /^[0-9a-f]{32}$/.test(r.room)) {
        // The new token comes with the secret (one Keychain write). The old token ends on the Mac once this one is used.
        const next = await updateSecure(origin, { link: { psk: r.psk, room: r.room }, ...(typeof r.token === 'string' ? { token: r.token } : {}) });
        if (next) ref.host = next;
      }
    } catch { /* tried again on the next connect */ }
  }
}

const WAY_RANK: Record<Way, number> = { home: 0, tailscale: 1, relay: 2, away: 3 };
/**
 * IDX-1344: a dead home address gives up fast; home is tried again in the background while away; a ping notices a network that
 * silently went away. Shared with the tests (`apps/mobile/test`).
 */
export const CONNECTION_OPTIONS = {
  tryMs: (url: string) => (wayOf(originOfSocketUrl(url)) === 'home' ? PHONE_REMOTE.app.homeTryMs : PHONE_REMOTE.app.addressTryMs),
  rank: (url: string) => WAY_RANK[wayOf(originOfSocketUrl(url))],
  betterEveryMs: PHONE_REMOTE.app.betterEveryMs,
  keepaliveMs: PHONE_REMOTE.app.keepaliveMs,
};

/** Pairs with the code from the QR (or typed). The reply's body carries the token; nothing is stored until it is in the Keychain. */
export async function pair(t: PairTarget, name: string): Promise<{ ok: true; host: PairedHost } | { ok: false; error: PairError | 'plain' | 'noSeal' | 'sealUsed' }> {
  // A relay QR needs a secure random source this app does not have. Nothing is sent.
  if (t.relay) return { ok: false, error: 'failed' };
  // IDX-1113: plain http is for the home network and Tailscale only. Nothing is sent (no code, no probe) to any other http address.
  if (addressProblem(t.origin) === 'plain') return { ok: false, error: 'plain' };
  // IDX-746: ask the Mac what it is before the code is sent, so a wrong-try is never spent on a Mac that cannot pair. A Mac from before the
  // probe answers 401 (legacy): pairing goes the old way and `pairOutcome` catches a Mac that is too old.
  let infoBody: unknown = null;
  const probe = await probeHost(t.origin, async (url, init) => {
    const r = await fetch(url, init);
    // IDX-1347: the same answer, read once more for the sealed path (a Mac before it says nothing about one).
    try { infoBody = await r.clone().json(); } catch { infoBody = null; }
    return r;
  });
  if (probe.kind === 'unreachable') return { ok: false, error: 'failed' };
  if (probe.kind === 'info') {
    if (!probe.compatible) return { ok: false, error: probe.protocol.current < PHONE_COMPAT.protocol.min ? 'outdated' : 'appOutdated' };
    if (!probe.nativePairing) return { ok: false, error: 'outdated' };
  }
  const sec = deviceSecurity();
  // IDX-1347: both sides can: pair inside the seal on home Wi-Fi. The code, the token and the key never travel in the clear.
  const linkInfo = probe.kind === 'info' ? linkInfoOf(infoBody) : null;
  if (sec && t.link && t.origin.startsWith('http://')) {
    // The QR itself proves this Mac has the seal, so an answer on the Wi-Fi that leaves it out (rewritten, or a different machine at that
    // address) never makes the phone send the code in the clear: nothing is sent.
    if (!linkInfo || wayOf(t.origin) !== 'home') return { ok: false, error: 'noSeal' };
    const r = await pairSealed({ origin: t.origin, room: linkInfo.room, secret: t.link, code: t.code, name, appVersion: APP_VERSION, sec });
    if (!r.ok) return { ok: false, error: (['wrong', 'expired', 'limited', 'full'] as const).find((e) => e === r.error) ?? ('sealRefused' in r && r.sealRefused ? 'sealUsed' : 'failed') };
    const addresses = keptAddresses(t.origin, r.addresses);
    return { ok: true, host: {
      origin: t.origin, deviceId: r.deviceId, token: r.token, label: new URL(t.origin).host, pairedAt: Date.now(),
      ...(addresses.length ? { addresses } : {}), link: { psk: r.psk, room: linkInfo.room }, ...(r.stepUpMacId ? { stepUp: { macId: r.stepUpMacId } } : {}),
    } };
  }
  // A phone with a device key sends its public key with the pairing (a Mac before IDX-1335 ignores it).
  let stepUpKey: string | undefined;
  if (sec) { try { stepUpKey = await sec.publicKey(); } catch { stepUpKey = undefined; } }
  let res: Response;
  // A Mac that never answers ends as "could not pair" instead of a spinner (the gateway's own pre-pairing limit).
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), PHONE_REMOTE.limits.preAuthTimeoutMs);
  try {
    res = await fetch(`${t.origin}/api/pair`, {
      signal: abort.signal,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: t.code, name, client: PHONE_REMOTE.native.pairClient, appVersion: APP_VERSION, protocol: PHONE_COMPAT.protocol, features: PHONE_COMPAT.features.map((f) => f.id), ...(stepUpKey ? { stepUpKey } : {}) }),
    });
  } catch {
    return { ok: false, error: 'failed' };
  } finally {
    clearTimeout(timer);
  }
  const body = await res.json().catch(() => null);
  const out = pairOutcome(res.status, body);
  if (!out.ok) return out;
  // The Mac also tells a native phone its other addresses (home Wi-Fi, away). Only well-formed, allowed ones are kept.
  const told = typeof body === 'object' && body !== null && Array.isArray((body as { addresses?: unknown }).addresses) ? (body as { addresses: unknown[] }).addresses : [];
  const addresses = keptAddresses(t.origin, told);
  const macId = stepUpKey && typeof body === 'object' && body !== null ? (body as { stepUp?: { macId?: unknown } }).stepUp?.macId : undefined;
  return { ok: true, host: { origin: t.origin, deviceId: out.deviceId, token: out.token, label: new URL(t.origin).host, pairedAt: Date.now(), ...(addresses.length ? { addresses } : {}), ...(typeof macId === 'string' ? { stepUp: { macId } } : {}) } };
}

/**
 * IDX-746 (R9): each section loads on its own. One failing call leaves that section as it was and the others show; only when every
 * section failed does the load fail (the screen then says it cannot reach the Mac).
 */
export async function loadHome(c: Connection): Promise<void> {
  const r = await Promise.allSettled([
    c.call('project.list', {}), c.call('session.list', {}), c.call('attention.list', {}), c.call('profile.list', {}), c.call('snooze.list', {}),
  ]);
  const [projects, sessions, attention, profiles, snoozes] = r;
  if (r.slice(0, 4).every((x) => x.status === 'rejected')) throw (projects as PromiseRejectedResult).reason;
  const cur = useApp.getState();
  setHome({
    projects: projects.status === 'fulfilled' ? projects.value : cur.projects,
    sessions: sessions.status === 'fulfilled' ? sessions.value : Object.values(cur.sessions),
    attention: attention.status === 'fulfilled' ? attention.value : cur.attention,
    profiles: profiles.status === 'fulfilled' ? profiles.value : cur.profiles,
    // An older Mac does not know snoozes: none.
    snoozes: snoozes.status === 'fulfilled' ? snoozes.value : [],
  });
  // ticket 746 P6: which Labs switches are on (a Mac without this read-only call, or a failure, reads every switch Off).
  const labs = await c.call('labs.get', {}).then((l) => (l ? l.features.map((f) => ({ id: f.id, state: f.state, projects: f.projects })) : null), () => null);
  useApp.setState({ labs });
  void loadUsage(c);
  await loadSafety(c);
}

/** The Mac's trust and Bypass facts (read-only); a failure keeps the careful values already held. */
export async function loadSafety(c: Connection): Promise<void> {
  const s = await c.call('safety.get', {}).catch(() => null);
  if (s) useApp.setState({ safety: { trustByProject: s.trustByProject, bypassConfirmed: s.bypassConfirmed, alwaysBypass: s.alwaysBypass, defaultMode: s.defaultMode } });
}

/** IDX-747 P6: asks the Mac for the Usage glance. An older Mac refuses the method: that reads as "no usage screen", never an error. */
export async function loadUsage(c: Connection): Promise<void> {
  const usage = await c.call('phone.usage', {}).catch(() => null);
  useApp.setState({ usage });
}

export async function loadChat(c: Connection, id: string): Promise<void> {
  const { messages, pendingPermissions } = await c.call('session.messages', { id, limit: PHONE_REMOTE.app.pageSize });
  setChat(id, messages, pendingPermissions);
}

/**
 * IDX-746: is the v2 shell on? A current Mac omits the finished row, which means On.
 * An older Mac that still lists Off, or that refuses `labs.get`, keeps the old Inbox.
 */
export async function loadLabs(c: Connection): Promise<void> {
  const snap = await c.call('labs.get', {}).catch(() => null);
  useApp.setState({ v2: phoneLabFromSnapshot(snap?.features, PHONE_V2.labId, { limited: 'on' }) });
}

/** IDX-746: Later on a Needs-you row. Same host snooze as the Mac, until the chat replies (`wakeAt: null`). A Mac without `snooze.set` leaves the row. */
export async function laterFromInbox(c: Connection, sessionId: string): Promise<boolean> {
  try {
    const items = await c.call('snooze.set', { sessionId, wakeAt: null });
    if (Array.isArray(items)) useApp.setState({ snoozes: items });
    return true;
  } catch {
    return false;
  }
}

/** The oldest waiting request of each given chat (for the risk chip). A chat that fails to answer is left without one ("Checking…"). */
export async function loadWaiting(c: Connection, ids: readonly string[]): Promise<void> {
  const got = await Promise.all(ids.map(async (id) => {
    const r = await c.call('session.messages', { id, limit: 1 }).catch(() => null);
    return [id, r ? firstPending(r.pendingPermissions) : undefined] as const;
  }));
  useApp.setState((s) => {
    const waiting = { ...s.waiting };
    for (const [id, p] of got) { if (p) waiting[id] = p; else delete waiting[id]; }
    for (const id of Object.keys(waiting)) if (!ids.includes(id)) delete waiting[id];
    return { waiting };
  });
}

/**
 * Allow on an Inbox row, after Undo (low) or the confirm sheet (medium). The request is read again first, and only a plain
 * low or medium risk request that the Mac did not hold is answered. A swipe never calls this. Returns whether it was allowed.
 * IDX-1183: only the request that was pressed (`permissionId`): a newer one that took its place after the Undo window is never answered.
 */
export async function allowFromInbox(c: Connection, sessionId: string, permissionId: string): Promise<boolean> {
  const r = await c.call('session.messages', { id: sessionId, limit: 1 }).catch(() => null);
  const p = r ? firstPending(r.pendingPermissions) : undefined;
  if (!p || p.id !== permissionId || !swipeApprovable(p)) return false;
  try {
    await c.call('session.answerPermission', { id: sessionId, permissionId: p.id, decision: 'allow' });
    useApp.setState((s) => { const { [sessionId]: _gone, ...waiting } = s.waiting; return { waiting }; });
    return true;
  } catch {
    return false;
  }
}

/** Deny on an Inbox card: the request is read again first and only that one is answered. Returns whether it was denied. */
export async function denyFromInbox(c: Connection, sessionId: string, permissionId: string): Promise<boolean> {
  const r = await c.call('session.messages', { id: sessionId, limit: 1 }).catch(() => null);
  const p = r ? firstPending(r.pendingPermissions) : undefined;
  if (!p || p.id !== permissionId) return false;
  try {
    await c.call('session.answerPermission', { id: sessionId, permissionId: p.id, decision: 'deny' });
    useApp.setState((s) => { const { [sessionId]: _gone, ...waiting } = s.waiting; return { waiting }; });
    return true;
  } catch {
    return false;
  }
}

/** The Mac's cards for the projects (branch, unsaved counts). A Mac without `project.cards`, or a failure, leaves what is held. */
export async function loadCards(c: Connection): Promise<void> {
  const r = await c.call('project.cards', {}).catch(() => null);
  if (r) useApp.setState({ cards: Object.fromEntries(r.cards.map((x) => [x.projectId, x])) });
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

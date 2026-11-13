import { Connection, pairOutcome, probeHost, socketUrlOf, type PairError, type PairTarget } from '@idx/phone-core';
import { PHONE_COMPAT } from '@idx/protocol/config-compat';
import { APP_IDENTITY, APP_VERSION } from './appInfo';
import { PHONE_REMOTE } from '@idx/protocol/config';
import type { WebSocketLike } from '@idx/protocol/rpc';
import type { PairedHost } from './hosts';
import { firstPending, swipeApprovable } from '@idx/phone-core';
import type { SessionSearchHit } from '@idx/protocol/schemas';
import { phoneLabFromSnapshot, PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { setChat, setHome, useApp } from './store';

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

/** One socket to one paired Mac (the same Connection the web phone app uses; only how a socket opens differs). */
export function connect(h: PairedHost): Connection {
  const Ws = globalThis.WebSocket as unknown as RNWebSocket;
  // A removed phone: the Mac answers 401 to its token (any other answer, or none, means "try again").
  const probe = async (): Promise<boolean> => {
    const r = await fetch(`${h.origin}/`, { method: 'HEAD', headers: auth(h) });
    return r.status !== PHONE_REMOTE.http.unauthorized;
  };
  return new Connection(socketUrlOf(h.origin), probe, (url) => new Ws(url, undefined, { headers: auth(h) }), APP_IDENTITY);
}

/** Pairs with the code from the QR (or typed). The reply's body carries the token; nothing is stored until it is in the Keychain. */
export async function pair(t: PairTarget, name: string): Promise<{ ok: true; host: PairedHost } | { ok: false; error: PairError }> {
  // IDX-746: ask the Mac what it is before the code is sent, so a wrong-try is never spent on a Mac that cannot pair. A Mac from before the
  // probe answers 401 (legacy): pairing goes the old way and `pairOutcome` catches a Mac that is too old.
  const probe = await probeHost(t.origin, (url, init) => fetch(url, init));
  if (probe.kind === 'unreachable') return { ok: false, error: 'failed' };
  if (probe.kind === 'info') {
    if (!probe.compatible) return { ok: false, error: probe.protocol.current < PHONE_COMPAT.protocol.min ? 'outdated' : 'appOutdated' };
    if (!probe.nativePairing) return { ok: false, error: 'outdated' };
  }
  let res: Response;
  // A Mac that never answers ends as "could not pair" instead of a spinner (the gateway's own pre-pairing limit).
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), PHONE_REMOTE.limits.preAuthTimeoutMs);
  try {
    res = await fetch(`${t.origin}/api/pair`, {
      signal: abort.signal,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: t.code, name, client: PHONE_REMOTE.native.pairClient, appVersion: APP_VERSION, protocol: PHONE_COMPAT.protocol, features: PHONE_COMPAT.features.map((f) => f.id) }),
    });
  } catch {
    return { ok: false, error: 'failed' };
  } finally {
    clearTimeout(timer);
  }
  const body = await res.json().catch(() => null);
  const out = pairOutcome(res.status, body);
  if (!out.ok) return out;
  return { ok: true, host: { origin: t.origin, deviceId: out.deviceId, token: out.token, label: new URL(t.origin).host, pairedAt: Date.now() } };
}

/**
 * IDX-746 (R9): each section loads on its own. One failing call leaves that section as it was and the others show; only when every
 * section failed does the load fail (the screen then says it cannot reach the Mac).
 */
export async function loadHome(c: Connection): Promise<void> {
  const wave = phoneLoadWave;
  const seq = ++homeSeq;
  const fresh = (): boolean => wave === phoneLoadWave && seq === homeSeq;
  const r = await Promise.allSettled([
    c.call('project.list', {}), c.call('session.list', {}), c.call('attention.list', {}), c.call('profile.list', {}), c.call('snooze.list', {}),
  ]);
  if (!fresh()) return;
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
  if (!fresh()) return;
  useApp.setState({ labs });
  void loadUsage(c);
  await loadSafety(c);
}

/** The Mac's trust and Bypass facts (read-only); a failure keeps the careful values already held. */
export async function loadSafety(c: Connection): Promise<void> {
  const wave = phoneLoadWave;
  const seq = ++safetySeq;
  const s = await c.call('safety.get', {}).catch(() => null);
  if (wave !== phoneLoadWave || seq !== safetySeq) return;
  if (s) useApp.setState({ safety: { trustByProject: s.trustByProject, bypassConfirmed: s.bypassConfirmed, alwaysBypass: s.alwaysBypass, defaultMode: s.defaultMode } });
}

/** IDX-747 P6: asks the Mac for the Usage glance. An older Mac refuses the method: that reads as "no usage screen", never an error. */
export async function loadUsage(c: Connection): Promise<void> {
  const wave = phoneLoadWave;
  const seq = ++usageSeq;
  const usage = await c.call('phone.usage', {}).catch(() => null);
  if (wave !== phoneLoadWave || seq !== usageSeq) return;
  useApp.setState({ usage });
}

export async function loadChat(c: Connection, id: string): Promise<void> {
  const wave = phoneLoadWave;
  const seq = (chatSeq.get(id) ?? 0) + 1;
  chatSeq.set(id, seq);
  const { messages, pendingPermissions } = await c.call('session.messages', { id, limit: PHONE_REMOTE.app.pageSize });
  if (wave !== phoneLoadWave || chatSeq.get(id) !== seq) return;
  setChat(id, messages, pendingPermissions);
}

/**
 * IDX-746: is the v2 shell on? A current Mac omits the finished row, which means On.
 * An older Mac that still lists Off, or that refuses `labs.get`, keeps the old Inbox.
 */
export async function loadLabs(c: Connection): Promise<void> {
  const wave = phoneLoadWave;
  const seq = ++labsSeq;
  const snap = await c.call('labs.get', {}).catch(() => null);
  if (wave !== phoneLoadWave || seq !== labsSeq) return;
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
  const wave = phoneLoadWave;
  const seq = ++waitingSeq;
  const got = await Promise.all(ids.map(async (id) => {
    const r = await c.call('session.messages', { id, limit: 1 }).catch(() => null);
    return [id, r ? firstPending(r.pendingPermissions) : undefined] as const;
  }));
  if (wave !== phoneLoadWave || seq !== waitingSeq) return;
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
  const wave = phoneLoadWave;
  const seq = ++cardsSeq;
  const r = await c.call('project.cards', {}).catch(() => null);
  if (wave !== phoneLoadWave || seq !== cardsSeq) return;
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

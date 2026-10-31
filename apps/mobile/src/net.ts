import { Connection, pairOutcome, socketUrlOf, type PairError, type PairTarget } from '@idx/phone-core';
import { PHONE_REMOTE } from '@idx/protocol/config';
import type { WebSocketLike } from '@idx/protocol/rpc';
import type { PairedHost } from './hosts';
import { firstPending, swipeApprovable } from '@idx/phone-core';
import type { SessionSearchHit } from '@idx/protocol/schemas';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { setChat, setHome, useApp } from './store';

const auth = (h: PairedHost): Record<string, string> => ({ Authorization: `Bearer ${h.token}` });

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
  return new Connection(socketUrlOf(h.origin), probe, (url) => new Ws(url, undefined, { headers: auth(h) }));
}

/** Pairs with the code from the QR (or typed). The reply's body carries the token; nothing is stored until it is in the Keychain. */
export async function pair(t: PairTarget, name: string): Promise<{ ok: true; host: PairedHost } | { ok: false; error: PairError }> {
  let res: Response;
  // A Mac that never answers ends as "could not pair" instead of a spinner (the gateway's own pre-pairing limit).
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), PHONE_REMOTE.limits.preAuthTimeoutMs);
  try {
    res = await fetch(`${t.origin}/api/pair`, {
      signal: abort.signal,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: t.code, name, client: PHONE_REMOTE.native.pairClient }),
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

export async function loadHome(c: Connection): Promise<void> {
  const [projects, sessions, attention, profiles, snoozes] = await Promise.all([
    c.call('project.list', {}), c.call('session.list', {}), c.call('attention.list', {}), c.call('profile.list', {}),
    c.call('snooze.list', {}).catch(() => []),
  ]);
  setHome({ projects, sessions, attention, profiles, snoozes });
  const s = await c.call('safety.get', {}).catch(() => null);
  if (s) useApp.setState({ safety: { trustByProject: s.trustByProject, bypassConfirmed: s.bypassConfirmed, alwaysBypass: s.alwaysBypass, defaultMode: s.defaultMode } });
}

export async function loadChat(c: Connection, id: string): Promise<void> {
  const { messages, pendingPermissions } = await c.call('session.messages', { id, limit: PHONE_REMOTE.app.pageSize });
  setChat(id, messages, pendingPermissions);
}

/** IDX-746: is the v2 shell on? One read-only call; an older Mac (refuses `labs.get`), an unknown switch or any failure reads Off, so the old Inbox stays. */
export async function loadLabs(c: Connection): Promise<void> {
  const snap = await c.call('labs.get', {}).catch(() => null);
  const row = snap?.features.find((f) => f.id === PHONE_V2.labId);
  useApp.setState({ v2: !!row && row.state !== 'off' });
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
 * Swipe (or tap) Allow on an Inbox row. The request is read again first, and only a plain low or medium risk request that the Mac
 * did not hold is answered; anything else (changed meanwhile, high risk, a question) is left for the chat. Returns whether it was allowed.
 */
export async function allowFromInbox(c: Connection, sessionId: string): Promise<boolean> {
  const r = await c.call('session.messages', { id: sessionId, limit: 1 }).catch(() => null);
  const p = r ? firstPending(r.pendingPermissions) : undefined;
  if (!p || !swipeApprovable(p)) return false;
  try {
    await c.call('session.answerPermission', { id: sessionId, permissionId: p.id, decision: 'allow' });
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

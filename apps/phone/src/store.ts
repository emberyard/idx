import { create } from 'zustand';
import { URGENT_ATTENTION_KINDS, type BypassFacts } from '@idx/protocol/config';
import { phoneBadgeCount } from '@idx/protocol/phone-badge';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { Attention, Profile, Project, Session, type ChatResult, type Message, type Permission, type SessionEvent, type Snooze } from '@idx/protocol/schemas';
import type { ConnState } from './connection';

export interface ChatState {
  messages: Message[];
  pending: Permission[];
  /** Text streamed for a reply not yet delivered as a whole message (by message id). */
  streaming: Record<string, string>;
  loaded: boolean;
}

export interface PhoneState {
  conn: ConnState;
  projects: Project[];
  sessions: Record<string, Session>;
  attention: Attention[];
  /** IDX-698: chats snoozed on the Mac. */
  snoozes: Snooze[];
  profiles: Profile[];
  chats: Record<string, ChatState>;
  /** IDX-679: the Mac's safety prefs (project defaults, Bypass confirmations), read-only. */
  safety: BypassFacts;
  /** IDX-674 P0: each open chat's latest finished answer (null = none yet, or a turn is running). */
  results: Record<string, ChatResult | null>;
  /** The last read of that answer threw. Distinct from a Mac that has no summary. */
  resultFailed: Record<string, boolean>;
  /** IDX-674 P0: what finished since you last cleared the catch-up list, newest first. */
  catchUp: ChatResult[];
  /**
   * IDX-922: when the lists were last read from the Mac (null = not yet, this visit or a kept copy). An empty list means "nothing"
   * only when this is set and `fromCache` is false; otherwise the screen says it does not know yet.
   */
  loadedAt: number | null;
  /** IDX-942: the first lists could not be read from the Mac (why, in its words); the screens say so with Try again instead of a skeleton for ever. */
  loadFailed: string | null;
  /** IDX-922: the lists on screen were kept on this phone from an earlier visit (the Mac has not answered yet). */
  fromCache: boolean;
  /** IDX-922: the last moment the socket was known to be up (Mac card: "Last seen 1:46 PM"). */
  lastOnlineAt: number | null;
  /** IDX-922: the request each waiting chat shows first (for the Inbox card's command and Allow), by chat id. */
  waiting: Record<string, Permission>;
}

export const NO_SAFETY: BypassFacts = { trustByProject: {}, bypassConfirmed: {}, alwaysBypass: false, defaultMode: null };

const EMPTY_CHAT: ChatState = { messages: [], pending: [], streaming: {}, loaded: false };

export const usePhone = create<PhoneState>(() => ({ conn: 'connecting', projects: [], sessions: {}, attention: [], snoozes: [], profiles: [], chats: {}, safety: NO_SAFETY, results: {}, resultFailed: {}, catchUp: [], loadedAt: null, loadFailed: null, fromCache: false, lastOnlineAt: null, waiting: {} }));

const chatOf = (s: PhoneState, id: string): ChatState => s.chats[id] ?? EMPTY_CHAT;

export interface Lists { projects: Project[]; sessions: Session[]; attention: Attention[]; profiles: Profile[] }

export function setHome(data: Lists, now = Date.now()): void {
  usePhone.setState((s) => {
    // The list from the Mac is the source of truth. A request kept from an earlier event
    // must leave the inbox when that chat is no longer waiting.
    const live = new Set(data.attention.filter((a) => (URGENT_ATTENTION_KINDS as readonly string[]).includes(a.kind)).map((a) => a.sessionId));
    const waiting = Object.fromEntries(Object.entries(s.waiting).filter(([id]) => live.has(id)));
    return {
      projects: data.projects,
      sessions: Object.fromEntries(data.sessions.map((x) => [x.id, x])),
      attention: data.attention,
      profiles: data.profiles,
      loadedAt: now,
      fromCache: false,
      waiting,
    };
  });
  keepLists(data, now);
}

/**
 * IDX-922: keep the lists on this phone (newest chats first, capped) so the next open while the Mac is away shows them with their time
 * instead of "nothing". Browser storage on the person's own phone; a private window or full storage keeps nothing and that is fine.
 */
export function keepLists(data: Lists, now = Date.now()): void {
  const C = PHONE_WEB.cache;
  const sessions = [...data.sessions].sort((a, b) => b.lastEventAt - a.lastEventAt).slice(0, C.maxSessions);
  const ids = new Set(sessions.map((x) => x.id));
  try {
    window.localStorage.setItem(C.key, JSON.stringify({ v: C.version, at: now, projects: data.projects, sessions, attention: data.attention.filter((a) => ids.has(a.sessionId)), profiles: data.profiles }));
  } catch { /* private mode or full: nothing kept */ }
}

/** Keep rows that still match the schema. A blob that is not a list is refused. A list of only broken rows is refused. */
function salvage<T>(value: unknown, schema: { safeParse: (v: unknown) => { success: boolean; data?: T } }, max: number): T[] | null {
  if (!Array.isArray(value)) return null;
  const out: T[] = [];
  for (const row of value) {
    if (out.length >= max) break;
    const parsed = schema.safeParse(row);
    if (parsed.success && parsed.data !== undefined) out.push(parsed.data);
  }
  if (value.length > 0 && out.length === 0) return null;
  return out;
}

/** IDX-922: the kept lists, when they are recent enough and well formed. Never overwrites lists already read from the Mac. */
export function restoreLists(now = Date.now()): boolean {
  if (usePhone.getState().loadedAt !== null) return false;
  let kept: unknown;
  try { kept = JSON.parse(window.localStorage.getItem(PHONE_WEB.cache.key) ?? 'null'); } catch { return false; }
  if (!kept || typeof kept !== 'object') return false;
  const k = kept as Partial<Lists> & { at?: unknown; v?: unknown };
  if (k.v !== PHONE_WEB.cache.version) return false;
  if (typeof k.at !== 'number' || now - k.at > PHONE_WEB.cache.maxAgeMs || now < k.at) return false;
  const projects = salvage(k.projects, Project, PHONE_WEB.cache.maxSessions);
  const sessions = salvage(k.sessions, Session, PHONE_WEB.cache.maxSessions);
  const attention = salvage(k.attention, Attention, PHONE_WEB.cache.maxSessions);
  const profiles = salvage(k.profiles, Profile, 50);
  if (!projects || !sessions || !attention || !profiles) return false;
  const known = new Set(sessions.map((x) => x.id));
  usePhone.setState({
    projects, sessions: Object.fromEntries(sessions.map((x) => [x.id, x])), attention: attention.filter((a) => known.has(a.sessionId)), profiles,
    loadedAt: k.at, fromCache: true,
  });
  return true;
}

export function setChat(id: string, messages: Message[], pending: Permission[]): void {
  usePhone.setState((s) => ({ chats: { ...s.chats, [id]: { messages, pending: pending.filter((p) => !p.resolvedAs), streaming: {}, loaded: true } } }));
}

/** Older messages (a page loaded above the oldest one shown). */
export function prependChat(id: string, older: Message[]): void {
  usePhone.setState((s) => {
    const c = chatOf(s, id);
    const have = new Set(c.messages.map((m) => m.id));
    const messages = [...older.filter((m) => !have.has(m.id)), ...c.messages].sort((a, b) => a.ts - b.ts);
    return { chats: { ...s.chats, [id]: { ...c, messages } } };
  });
}

/** One host `session.event`, applied to what the phone holds (pure state update; see store.test.ts). */
export function applySessionEvent(s: PhoneState, sessionId: string, e: SessionEvent): Partial<PhoneState> {
  const c = chatOf(s, sessionId);
  const put = (next: ChatState): Partial<PhoneState> => ({ chats: { ...s.chats, [sessionId]: next } });
  switch (e.type) {
    case 'message': {
      const { [e.message.id]: _done, ...streaming } = c.streaming;
      const i = c.messages.findIndex((m) => m.id === e.message.id);
      const messages = i >= 0 ? c.messages.map((m, j) => (j === i ? e.message : m)) : [...c.messages, e.message];
      return put({ ...c, messages, streaming });
    }
    case 'delta':
      if (e.kind !== 'text') return {};
      return put({ ...c, streaming: { ...c.streaming, [e.messageId]: (c.streaming[e.messageId] ?? '') + e.text } });
    case 'message_removed':
      return put({ ...c, messages: c.messages.filter((m) => m.id !== e.messageId) });
    case 'permission': {
      const rest = c.pending.filter((p) => p.id !== e.permission.id);
      return put({ ...c, pending: e.permission.resolvedAs ? rest : [...rest, e.permission] });
    }
    case 'status': {
      const cur = s.sessions[sessionId];
      const next: Partial<PhoneState> = cur ? { sessions: { ...s.sessions, [sessionId]: { ...cur, status: e.status } } } : {};
      // A turn ended: anything still streaming is delivered as whole messages, so drop the partial text.
      if (e.status !== 'working' && Object.keys(c.streaming).length > 0) return { ...next, ...put({ ...c, streaming: {} }) };
      return next;
    }
    case 'session':
      return { sessions: { ...s.sessions, [sessionId]: e.session } };
    default:
      return {};
  }
}

export function onSessionEvent(sessionId: string, e: SessionEvent): void {
  usePhone.setState((s) => {
    const next = applySessionEvent(s, sessionId, e);
    // IDX-922: the Inbox card follows the request live (answered on the Mac = gone from the card).
    if (e.type !== 'permission') return next;
    const { [sessionId]: _old, ...rest } = s.waiting;
    const pending = (next.chats?.[sessionId] ?? s.chats[sessionId])?.pending ?? [];
    const open = pending.filter((p) => !p.resolvedAs).sort((a, b) => a.ts - b.ts);
    const head = open[0];
    return { ...next, waiting: head ? { ...rest, [sessionId]: head } : rest };
  });
}

export function onProject(p: Project): void {
  usePhone.setState((s) => {
    const i = s.projects.findIndex((x) => x.id === p.id);
    return { projects: i >= 0 ? s.projects.map((x) => (x.id === p.id ? p : x)) : [p, ...s.projects] };
  });
}

export function onProjectRemoved(id: string): void {
  usePhone.setState((s) => ({ projects: s.projects.filter((p) => p.id !== id) }));
}

export function upsertSession(x: Session): void {
  usePhone.setState((s) => ({ sessions: { ...s.sessions, [x.id]: x } }));
}

const urgent = new Set<string>(URGENT_ATTENTION_KINDS);

export interface NeedsYouRow { session: Session; project: Project | undefined; item: Attention }

/** What waits on the person: one row per live chat with an urgent attention item (approve, answer, error), oldest first. */
export function needsYou(s: Pick<PhoneState, 'attention' | 'sessions' | 'projects'>): NeedsYouRow[] {
  const seen = new Set<string>();
  const rows: NeedsYouRow[] = [];
  for (const item of [...s.attention].sort((a, b) => a.since - b.since)) {
    if (!urgent.has(item.kind) || seen.has(item.sessionId)) continue;
    const session = s.sessions[item.sessionId];
    if (!session || session.archived || session.kind === 'shell') continue;
    seen.add(item.sessionId);
    rows.push({ session, project: s.projects.find((p) => p.id === item.projectId), item });
  }
  return rows;
}

/** A project's live chats, newest activity first. */
export function chatsOf(s: Pick<PhoneState, 'sessions'>, projectId: string): Session[] {
  return Object.values(s.sessions).filter((x) => x.projectId === projectId && !x.archived && x.kind !== 'shell').sort((a, b) => b.lastEventAt - a.lastEventAt);
}

/**
 * IDX-624 S2: chats with a finished reply nobody has read yet: the host's `done` attention item, the same one the Mac shows as the
 * New reply mark. Opening the chat on the phone (or on the Mac) clears it everywhere.
 */
export function unreadIds(s: Pick<PhoneState, 'attention' | 'sessions'> & Partial<Pick<PhoneState, 'snoozes'>>): Set<string> {
  const out = new Set<string>();
  const snoozed = new Set((s.snoozes ?? []).map((z) => z.sessionId));
  for (const a of s.attention) {
    const x = s.sessions[a.sessionId];
    // IDX-698: a snoozed chat's reply waits for its wake-up (the Mac shows no dot for it either).
    if (a.kind === 'done' && x && !x.archived && x.kind !== 'shell' && !snoozed.has(a.sessionId)) out.add(a.sessionId);
  }
  return out;
}

/** The Home Screen badge: chats that need you plus unread replies (one per chat). */
export function badgeCount(s: Pick<PhoneState, 'attention' | 'sessions' | 'projects'> & Partial<Pick<PhoneState, 'snoozes'>>): number {
  const snoozed = new Set((s.snoozes ?? []).map((z) => z.sessionId));
  return phoneBadgeCount(s.attention.map((a) => {
    const x = s.sessions[a.sessionId];
    return { sessionId: a.sessionId, kind: a.kind, archived: x?.archived === true, sessionKind: x?.kind ?? 'shell', snoozed: snoozed.has(a.sessionId) };
  }));
}

/**
 * IDX-698: the snoozed chats, split off a list of chats. A chat that needs you is never snoozed here (Needs you always overrides snooze),
 * the same rule as the Mac. Returns the chats still listed and the snoozed ones (soonest wake first; "until it replies" last).
 */
export function splitSnoozed(chats: readonly Session[], s: Pick<PhoneState, 'snoozes' | 'attention'>): { listed: Session[]; snoozed: Array<{ chat: Session; snooze: Snooze }> } {
  const by = new Map(s.snoozes.map((x) => [x.sessionId, x]));
  const needs = new Set(s.attention.filter((a) => urgent.has(a.kind)).map((a) => a.sessionId));
  const listed: Session[] = [];
  const snoozed: Array<{ chat: Session; snooze: Snooze }> = [];
  for (const c of chats) {
    const z = by.get(c.id);
    if (z && !needs.has(c.id) && c.status !== 'needs_you' && c.status !== 'error') snoozed.push({ chat: c, snooze: z }); else listed.push(c);
  }
  snoozed.sort((a, b) => (a.snooze.wakeAt ?? Infinity) - (b.snooze.wakeAt ?? Infinity));
  return { listed, snoozed };
}

/**
 * IDX-674 P0: the catch-up rows to show: answers that finished while you were away, minus chats that need you now (Needs you is the
 * one loud list and always wins), archived chats and chats that are working again.
 */
export function catchUpRows(s: Partial<Pick<PhoneState, 'catchUp'>> & Pick<PhoneState, 'attention' | 'sessions' | 'projects'>): Array<{ result: ChatResult; session: Session; project: Project | undefined }> {
  const loud = new Set(needsYou(s).map((r) => r.session.id));
  const out: Array<{ result: ChatResult; session: Session; project: Project | undefined }> = [];
  for (const r of s.catchUp ?? []) {
    const session = s.sessions[r.sessionId];
    if (!session || session.archived || session.status === 'working' || loud.has(r.sessionId)) continue;
    out.push({ result: r, session, project: s.projects.find((p) => p.id === r.projectId) });
  }
  return out;
}

/** IDX-674 P0: when the catch-up list was last cleared on this phone (a convenience kept in this browser only; absent = the Mac's default). */
export const CATCH_UP_KEY = 'idx.phone.catchUpSince';
export function catchUpSince(): number | undefined {
  try {
    const v = Number(window.localStorage.getItem(CATCH_UP_KEY));
    return Number.isFinite(v) && v > 0 ? v : undefined;
  } catch {
    return undefined;
  }
}

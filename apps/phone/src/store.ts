import { create } from 'zustand';
import { attentionLoad, needsYou as coreNeedsYou, type NeedsYouFacts, type NeedsYouRow } from '@idx/phone-core';
import { URGENT_ATTENTION_KINDS, type BypassFacts } from '@idx/protocol/config';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import type { Attention, ChatResult, Message, Permission, Profile, Project, Session, SessionEvent, Snooze, LimitResume } from '@idx/protocol/schemas';
import type { ConnState } from './connection';
import { forgetRequest } from './unsent';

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
  /** ticket 897: chats the Mac continues when their usage limit resets (absent on an older Mac). */
  limitWaits?: LimitResume[];
  profiles: Profile[];
  chats: Record<string, ChatState>;
  /** IDX-679: the Mac's safety prefs (project defaults, Bypass confirmations), read-only. */
  safety: BypassFacts;
  /** IDX-674 P0: each open chat's latest finished answer (null = none yet, or a turn is running). */
  results: Record<string, ChatResult | null>;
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
  /** Short name of the paired Mac. Null until host.info answers. */
  macName: string | null;
}

export const NO_SAFETY: BypassFacts = { trustByProject: {}, bypassConfirmed: {}, alwaysBypass: false, defaultMode: null };

const EMPTY_CHAT: ChatState = { messages: [], pending: [], streaming: {}, loaded: false };

export const usePhone = create<PhoneState>(() => ({ conn: 'connecting', projects: [], sessions: {}, attention: [], snoozes: [], profiles: [], chats: {}, safety: NO_SAFETY, results: {}, catchUp: [], loadedAt: null, loadFailed: null, fromCache: false, lastOnlineAt: null, waiting: {}, macName: null }));

const chatOf = (s: PhoneState, id: string): ChatState => s.chats[id] ?? EMPTY_CHAT;

export interface Lists { projects: Project[]; sessions: Session[]; attention: Attention[]; profiles: Profile[] }

export function setHome(data: Lists, now = Date.now()): void {
  usePhone.setState({
    projects: data.projects,
    sessions: Object.fromEntries(data.sessions.map((x) => [x.id, x])),
    attention: data.attention,
    profiles: data.profiles,
    loadedAt: now,
    fromCache: false,
    waiting: Object.fromEntries(Object.entries(usePhone.getState().waiting).filter(([id]) => data.attention.some((a) => a.sessionId === id))),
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
    const waiting = Object.fromEntries(Object.entries(usePhone.getState().waiting).filter(([id]) => ids.has(id)));
    window.localStorage.setItem(C.key, JSON.stringify({ at: now, projects: data.projects, sessions, attention: data.attention.filter((a) => ids.has(a.sessionId)), profiles: data.profiles, waiting }));
  } catch { /* private mode or full: nothing kept */ }
}

/** IDX-922: the kept lists, when they are recent enough and well formed; null otherwise. Never overwrites lists already read from the Mac. */
export function restoreLists(now = Date.now()): boolean {
  if (usePhone.getState().loadedAt !== null) return false;
  let kept: unknown;
  try { kept = JSON.parse(window.localStorage.getItem(PHONE_WEB.cache.key) ?? 'null'); } catch { return false; }
  if (!kept || typeof kept !== 'object') return false;
  const k = kept as Partial<Lists> & { at?: unknown; waiting?: PhoneState['waiting'] };
  if (typeof k.at !== 'number' || now - k.at > PHONE_WEB.cache.maxAgeMs || now < k.at) return false;
  if (![k.projects, k.sessions, k.attention, k.profiles].every(Array.isArray)) return false;
  usePhone.setState({
    projects: k.projects!, sessions: Object.fromEntries(k.sessions!.map((x) => [x.id, x])), attention: k.attention!, profiles: k.profiles!,
    loadedAt: k.at, fromCache: true, ...(k.waiting && typeof k.waiting === 'object' ? { waiting: k.waiting } : {}),
  });
  return true;
}

export function setChat(id: string, messages: Message[], pending: Permission[]): void {
  usePhone.setState((s) => ({ chats: { ...s.chats, [id]: { messages, pending: pending.filter((p) => !p.resolvedAs), streaming: {}, loaded: true } } }));
}

/**
 * A list read can finish after events that landed while it was in flight. `begin*` snapshots object identity and bumps
 * a generation; `apply*` drops a stale generation, keeps ids that appeared or objects that changed since the snapshot,
 * and still replaces everything else so an archived or removed row disappears.
 */
interface ChatSnap { messages: Message[]; pending: Permission[]; streaming: Record<string, string> }
interface HomeSnap { sessions: PhoneState['sessions']; attention: Attention[]; projects: Project[] }

const chatLoads = new Map<string, { gen: number; snap: ChatSnap }>();
let homeLoadGen = 0;
let homeSnap: HomeSnap = { sessions: {}, attention: [], projects: [] };

export function beginChatLoad(id: string): number {
  const gen = (chatLoads.get(id)?.gen ?? 0) + 1;
  const c = usePhone.getState().chats[id] ?? EMPTY_CHAT;
  chatLoads.set(id, { gen, snap: { messages: c.messages, pending: c.pending, streaming: c.streaming } });
  return gen;
}

export function applyChatPage(id: string, messages: Message[], pending: Permission[], gen: number): boolean {
  const load = chatLoads.get(id);
  if (!load || load.gen !== gen) return false;
  const snap = load.snap;
  usePhone.setState((s) => ({ chats: { ...s.chats, [id]: mergeChatPage(chatOf(s, id), snap, messages, pending) } }));
  return true;
}

function mergeChatPage(live: ChatState, snap: ChatSnap, messages: Message[], pending: Permission[]): ChatState {
  const snapById = new Map(snap.messages.map((m) => [m.id, m]));
  const liveById = new Map(live.messages.map((m) => [m.id, m]));
  const inPage = new Set(messages.map((m) => m.id));
  const merged: Message[] = [];
  for (const m of messages) {
    const cur = liveById.get(m.id);
    const before = snapById.get(m.id);
    // Removed while this page was in flight (message_removed). The stale page must not put it back.
    if (before !== undefined && cur === undefined) continue;
    merged.push(cur !== undefined && cur !== before ? cur : m);
  }
  for (const m of live.messages) {
    if (inPage.has(m.id)) continue;
    const before = snapById.get(m.id);
    if (before === undefined || m !== before) merged.push(m);
  }
  const streaming: Record<string, string> = {};
  // Only a stream that started or grew while the page was in flight is kept; one the page already settles (or that was there before) goes.
  for (const [key, text] of Object.entries(live.streaming)) {
    if (!inPage.has(key) && snap.streaming[key] !== text) streaming[key] = text;
  }
  return {
    messages: merged,
    pending: live.pending !== snap.pending ? live.pending : pending.filter((p) => !p.resolvedAs),
    streaming,
    loaded: true,
  };
}

export function beginHomeLoad(): number {
  homeLoadGen += 1;
  const s = usePhone.getState();
  homeSnap = { sessions: s.sessions, attention: s.attention, projects: s.projects };
  return homeLoadGen;
}

export function applyHomePage(data: Lists, gen: number, now = Date.now()): boolean {
  if (gen !== homeLoadGen) return false;
  const snap = homeSnap;
  const live = usePhone.getState();
  const attention = live.attention !== snap.attention ? live.attention : data.attention;
  setHome({
    projects: mergeProjects(live.projects, snap.projects, data.projects),
    sessions: mergeSessions(live.sessions, snap.sessions, data.sessions),
    attention,
    profiles: data.profiles,
  }, now);
  return true;
}

function mergeProjects(live: readonly Project[], snap: readonly Project[], server: readonly Project[]): Project[] {
  const snapById = new Map(snap.map((p) => [p.id, p]));
  const liveById = new Map(live.map((p) => [p.id, p]));
  const inPage = new Set(server.map((p) => p.id));
  const merged: Project[] = [];
  for (const p of server) {
    const cur = liveById.get(p.id);
    const before = snapById.get(p.id);
    if (before !== undefined && cur === undefined) continue;
    merged.push(cur !== undefined && cur !== before ? cur : p);
  }
  const extra: Project[] = [];
  for (const p of live) {
    if (inPage.has(p.id)) continue;
    const before = snapById.get(p.id);
    if (before === undefined || p !== before) extra.push(p);
  }
  return [...extra, ...merged];
}

function mergeSessions(live: Record<string, Session>, snap: Record<string, Session>, server: readonly Session[]): Session[] {
  const inPage = new Set(server.map((x) => x.id));
  const merged = server.map((x) => {
    const cur = live[x.id];
    return cur !== undefined && cur !== snap[x.id] ? cur : x;
  });
  for (const [id, cur] of Object.entries(live)) {
    if (inPage.has(id)) continue;
    if (!(id in snap) || cur !== snap[id]) merged.push(cur);
  }
  return merged;
}

/** Older messages (a page loaded above the oldest one shown). */
export function prependChat(id: string, older: Message[]): void {
  usePhone.setState((s) => {
    const c = chatOf(s, id);
    const have = new Set(c.messages.map((m) => m.id));
    return { chats: { ...s.chats, [id]: { ...c, messages: [...older.filter((m) => !have.has(m.id)), ...c.messages] } } };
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
      if (e.permission.resolvedAs) forgetRequest(e.permission.id);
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
    const chat = next.chats?.[sessionId] ?? s.chats[sessionId];
    const open = (chat?.pending ?? []).filter((p) => !p.resolvedAs);
    const oldest = open.slice().sort((a, b) => a.ts - b.ts)[0];
    const { [sessionId]: _old, ...rest } = s.waiting;
    return { ...next, waiting: oldest ? { ...rest, [sessionId]: oldest } : rest };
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

export type { NeedsYouRow, NeedsYouFacts };

/** The shared Needs you list (`attentionLoad` in phone-core). One function for the rows, the headline, and the badge. */
export function needsYou(s: Pick<PhoneState, 'attention' | 'sessions' | 'projects'> & Partial<Pick<PhoneState, 'snoozes'>>, facts?: NeedsYouFacts): NeedsYouRow[] {
  return coreNeedsYou(s, facts);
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
    if (a.kind === 'done' && x && !x.archived && !snoozed.has(a.sessionId)) out.add(a.sessionId);
  }
  return out;
}

/** The Home Screen badge: chats that need you plus unread replies (one per chat). */
export function badgeCount(s: Pick<PhoneState, 'attention' | 'sessions' | 'projects'> & Partial<Pick<PhoneState, 'snoozes'>>, facts?: NeedsYouFacts): number {
  return attentionLoad(s, facts).count + unreadIds(s).size;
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

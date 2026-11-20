import { URGENT_ATTENTION_KINDS, type BypassFacts } from '@idx/protocol/config';
import { naturalCompare } from '@idx/protocol/chat-facts';
import { phoneBadgeCount } from '@idx/protocol/phone-badge';
import type { Attention, Message, Permission, Profile, Project, Session, SessionEvent, Snooze } from '@idx/protocol/schemas';

/**
 * IDX-674: what a phone client holds, as pure data and pure updates (no React, no store library, no platform). The native
 * app keeps it in its own store; the web phone app (`apps/phone/src/store.ts`) has the same functions today and switches to
 * these once IDX-674 P0 has landed (P0 edits that file in parallel, so moving it now would only make a merge conflict).
 */
export interface ChatState {
  messages: Message[];
  pending: Permission[];
  /** Text streamed for a reply not yet delivered as a whole message (by message id). */
  streaming: Record<string, string>;
  loaded: boolean;
}

export interface CoreState {
  projects: Project[];
  sessions: Record<string, Session>;
  attention: Attention[];
  snoozes: Snooze[];
  profiles: Profile[];
  chats: Record<string, ChatState>;
  safety: BypassFacts;
}

export const NO_SAFETY: BypassFacts = { trustByProject: {}, bypassConfirmed: {}, alwaysBypass: false, defaultMode: null };
export const EMPTY_CHAT: ChatState = { messages: [], pending: [], streaming: {}, loaded: false };
export const emptyCore = (): CoreState => ({ projects: [], sessions: {}, attention: [], snoozes: [], profiles: [], chats: {}, safety: NO_SAFETY });

export const chatOf = (s: Pick<CoreState, 'chats'>, id: string): ChatState => s.chats[id] ?? EMPTY_CHAT;

/** One host `session.event`, applied to what the phone holds. */
export function applySessionEvent(s: CoreState, sessionId: string, e: SessionEvent): Partial<CoreState> {
  const c = chatOf(s, sessionId);
  const put = (next: ChatState): Partial<CoreState> => ({ chats: { ...s.chats, [sessionId]: next } });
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
      const next: Partial<CoreState> = cur ? { sessions: { ...s.sessions, [sessionId]: { ...cur, status: e.status } } } : {};
      if (e.status !== 'working' && Object.keys(c.streaming).length > 0) return { ...next, ...put({ ...c, streaming: {} }) };
      return next;
    }
    case 'session':
      return { sessions: { ...s.sessions, [sessionId]: e.session } };
    default:
      return {};
  }
}

const urgent = new Set<string>(URGENT_ATTENTION_KINDS);

export interface NeedsYouRow { session: Session; project: Project | undefined; item: Attention }

/** What waits on the person: one row per live chat with an urgent attention item (approve, answer, error), oldest first. */
export function needsYou(s: Pick<CoreState, 'attention' | 'sessions' | 'projects'>): NeedsYouRow[] {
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

/** Chats with a finished reply nobody read yet (the host's `done` item, the Mac's New reply mark); a snoozed chat's reply waits. */
export function unreadIds(s: Pick<CoreState, 'attention' | 'sessions'> & Partial<Pick<CoreState, 'snoozes'>>): Set<string> {
  const out = new Set<string>();
  const snoozed = new Set((s.snoozes ?? []).map((z) => z.sessionId));
  for (const a of s.attention) {
    const x = s.sessions[a.sessionId];
    if (a.kind === 'done' && x && !x.archived && x.kind !== 'shell' && !snoozed.has(a.sessionId)) out.add(a.sessionId);
  }
  return out;
}

/** The app badge: chats that need you plus unread replies (one per chat). */
export function badgeCount(s: Pick<CoreState, 'attention' | 'sessions' | 'projects'> & Partial<Pick<CoreState, 'snoozes'>>): number {
  const snoozed = new Set((s.snoozes ?? []).map((z) => z.sessionId));
  return phoneBadgeCount(s.attention.map((a) => {
    const x = s.sessions[a.sessionId];
    return { sessionId: a.sessionId, kind: a.kind, archived: x?.archived === true, sessionKind: x?.kind ?? 'shell', snoozed: snoozed.has(a.sessionId) };
  }));
}

/** Live chats a phone lists (never archived, never a plain shell). */
const listable = (x: Session): boolean => !x.archived && x.kind !== 'shell';

export interface Inbox {
  /** The only loud part: approve, answer, error. Oldest first (the one waiting longest is on top). */
  needsYou: NeedsYouRow[];
  /** Every other live chat, newest activity first (unread replies are marked, not moved: rows never jump). */
  recent: Array<{ session: Session; project: Project | undefined; unread: boolean }>;
  /** Snoozed chats ("put away" on the Mac): one fold, soonest wake first, "until it replies" last. */
  putAway: Array<{ session: Session; project: Project | undefined; snooze: Snooze }>;
}

/**
 * IDX-674 / IDX-737: the native Inbox. Needs you first and only there; a chat that needs you is never also listed as recent and
 * never folded away (Needs you overrides a snooze, as on the Mac). Everything else is quiet.
 */
export function inboxOf(s: Pick<CoreState, 'attention' | 'sessions' | 'projects' | 'snoozes'>, max = 50): Inbox {
  const rows = needsYou(s);
  const waiting = new Set(rows.map((r) => r.session.id));
  const unread = unreadIds(s);
  const by = new Map(s.snoozes.map((z) => [z.sessionId, z]));
  const projectOf = (x: Session): Project | undefined => s.projects.find((p) => p.id === x.projectId);
  const recent: Inbox['recent'] = [];
  const putAway: Inbox['putAway'] = [];
  for (const x of Object.values(s.sessions).filter(listable).sort((a, b) => b.lastEventAt - a.lastEventAt)) {
    if (waiting.has(x.id) || x.status === 'needs_you' || x.status === 'error') {
      if (!waiting.has(x.id)) recent.push({ session: x, project: projectOf(x), unread: unread.has(x.id) });
      continue;
    }
    const z = by.get(x.id);
    if (z) putAway.push({ session: x, project: projectOf(x), snooze: z });
    else recent.push({ session: x, project: projectOf(x), unread: unread.has(x.id) });
  }
  putAway.sort((a, b) => (a.snooze.wakeAt ?? Infinity) - (b.snooze.wakeAt ?? Infinity));
  return { needsYou: rows, recent: recent.slice(0, max), putAway };
}

/** A project's live chats, newest activity first. */
export function chatsOf(s: Pick<CoreState, 'sessions'>, projectId: string): Session[] {
  return Object.values(s.sessions).filter((x) => x.projectId === projectId && listable(x)).sort((a, b) => b.lastEventAt - a.lastEventAt || naturalCompare(a.title, b.title));
}

/** The account a phone starts a chat with: the CLI's first account that is not billed per token (else its first). Never Antigravity. */
export function accountFor(profiles: readonly Profile[], kind: string): Profile | undefined {
  const mine = profiles.filter((p) => p.provider === kind && !String(p.kind ?? '').startsWith('antigravity'));
  return mine.find((p) => !p.metered) ?? mine[0];
}

import { orderByProjectNewest } from '@idx/protocol/attention-inbox';
import { AGENT_CHOICE_LABEL, AGENT_PRESENCE, URGENT_ATTENTION_KINDS, type BypassFacts } from '@idx/protocol/config';
import { naturalCompare } from '@idx/protocol/chat-facts';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { phoneBadgeCount } from '@idx/protocol/phone-badge';
import type { Attention, Message, Permission, PrCheck, PrInfo, Profile, Project, Session, SessionEvent, Snooze } from '@idx/protocol/schemas';
import { phoneShip } from './ship.ts';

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
  /** Ticket 1899: there are rows on the Mac above the oldest one held (undefined = not known yet). */
  earlier?: boolean | undefined;
  /** Ticket 1899: events may have been missed after this row (a reconnect, or a copy saved earlier) until the next snapshot. */
  gapAfter?: string | null | undefined;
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

/** A `delta` added to the end of a row that is still being written. */
export function continued(m: Message, kind: 'text' | 'thinking', text: string): Message {
  const parts = m.parts.slice();
  const last = parts.at(-1);
  if (last && last.type === kind) parts[parts.length - 1] = { ...last, text: last.text + text };
  else parts.push({ type: kind, text });
  return { ...m, parts };
}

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
    case 'delta': {
      // IDX-1870: a page read mid-turn holds the message being written (`partial`): the stream continues on that row.
      const open = c.messages.find((m) => m.id === e.messageId && m.partial);
      if (open) return put({ ...c, messages: c.messages.map((m) => (m === open ? continued(m, e.kind, e.text) : m)) });
      if (e.kind !== 'text') return {};
      return put({ ...c, streaming: { ...c.streaming, [e.messageId]: (c.streaming[e.messageId] ?? '') + e.text } });
    }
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

/** Ticket 1899: the phone was away: from here on each chat held may miss rows after its last one, until it is read again. */
export function markGaps(chats: Record<string, ChatState>): Record<string, ChatState> {
  return Object.fromEntries(Object.entries(chats).map(([id, c]) => [id, c.gapAfter != null || c.messages.length === 0 ? c : { ...c, gapAfter: c.messages.at(-1)!.id }]));
}

/** Ticket 1899: news that is only the text of a chat. Everything else (its status, name, requests) is kept for every chat. */
export const isChatText = (e: SessionEvent): boolean => e.type === 'message' || e.type === 'delta' || e.type === 'message_removed';

/**
 * Ticket 1899: lets go of the text of these chats. The Mac has all of it, and it is read again when the chat is opened; what still waits
 * on the person (`pending`) stays. Never touches what was typed or waits to be sent: that is not kept here.
 */
export function withoutText(chats: Record<string, ChatState>, ids: readonly string[]): Record<string, ChatState> {
  const next = { ...chats };
  for (const id of ids) {
    const c = next[id];
    if (!c) continue;
    if (c.pending.length > 0) next[id] = { ...EMPTY_CHAT, pending: c.pending }; else delete next[id];
  }
  return next;
}

export type HomeLists = Pick<CoreState, 'projects' | 'attention' | 'profiles' | 'snoozes'> & { sessions: Session[] };

/** Ticket 1899: what the Mac told the phone while the lists were being read (`noteNews`). */
export interface HomeNews {
  attention?: Attention[];
  snoozes?: Snooze[];
  /** `null` = removed. */
  projects: Map<string, Project | null>;
  sessions: Map<string, { row?: Session; status?: Session['status'] }>;
}
export const noNews = (): HomeNews => ({ projects: new Map(), sessions: new Map() });

/**
 * Lists read from the Mac, with the news that landed since the read began on top. Each piece of news is the whole newest state of its
 * item, and any later change sends another one, so the last news is never older than a list whose read was already under way.
 */
export function withNews(lists: HomeLists, news: HomeNews): HomeLists {
  const projects = lists.projects.filter((p) => news.projects.get(p.id) !== null).map((p) => news.projects.get(p.id) ?? p);
  const known = new Set(projects.map((p) => p.id));
  const sessions = lists.sessions.map((x) => {
    const n = news.sessions.get(x.id);
    if (!n) return x;
    const row = n.row ?? x;
    return n.status === undefined ? row : { ...row, status: n.status };
  });
  const listed = new Set(sessions.map((x) => x.id));
  return {
    projects: [...[...news.projects.values()].filter((p): p is Project => p !== null && !known.has(p.id)), ...projects],
    sessions: [...sessions, ...[...news.sessions].flatMap(([id, n]) => (n.row && !listed.has(id) ? [n.status === undefined ? n.row : { ...n.row, status: n.status }] : []))],
    attention: news.attention ?? lists.attention,
    snoozes: news.snoozes ?? lists.snoozes,
    profiles: lists.profiles,
  };
}

const urgent = new Set<string>(URGENT_ATTENTION_KINDS);

/** Why a chat is in Needs you. Approvals are not the only reason. */
export type NeedsYouWhy = 'approval' | 'question' | 'error' | 'reply' | 'checks' | 'send' | 'restart' | 'quiet';

/** Extra facts the attention list does not carry: failing pull-request checks, a send that did not leave the phone, and a Mac that is offline. */
export interface NeedsYouFacts {
  failingChecks?: ReadonlySet<string>;
  failedSends?: ReadonlySet<string>;
  /** Working chats that have said nothing for too long, with when they last did (the Mac's Stuck rule; see `silentAt`). */
  silent?: ReadonlyMap<string, number>;
  macOffline?: boolean;
}

export interface NeedsYouRow { session: Session; project: Project | undefined; item: Attention; why?: NeedsYouWhy }

const whyOf = (kind: Attention['kind']): NeedsYouWhy => (kind === 'question' ? 'question' : kind === 'error' ? 'error' : kind === 'done' ? 'reply' : 'approval');

const liveSession = (s: Pick<CoreState, 'sessions'>, id: string): Session | undefined => {
  const session = s.sessions[id];
  if (!session || session.archived || session.kind === 'shell') return undefined;
  return session;
};

/**
 * What waits on the person, one row per live chat.
 * The scan walks oldest first, so the row keeps the oldest urgent mark. The rows then stand newest-by-project, the same order as the Mac inbox.
 * An approval, a question, or an error. Also failing checks on a finished chat, and a send that did not reach the Mac.
 * An unread reply is not Needs you: its row says New reply. Needs you still wins over a snooze when something more urgent is open.
 */
export function needsYou(s: Pick<CoreState, 'attention' | 'sessions' | 'projects'> & Partial<Pick<CoreState, 'snoozes'>>, facts?: NeedsYouFacts): NeedsYouRow[] {
  const seen = new Set<string>();
  const rows: NeedsYouRow[] = [];
  const snoozed = new Set((s.snoozes ?? []).map((z) => z.sessionId));
  const push = (session: Session, item: Attention, why: NeedsYouWhy): void => {
    if (seen.has(session.id)) return;
    seen.add(session.id);
    rows.push({ session, project: s.projects.find((p) => p.id === (item.projectId || session.projectId)), item, why });
  };
  for (const item of [...s.attention].sort((a, b) => a.since - b.since)) {
    if (seen.has(item.sessionId)) continue;
    const session = liveSession(s, item.sessionId);
    if (!session) continue;
    // The Mac also raises an error for a chat it did not carry on after a restart. That is not a failed run: Continue is its answer.
    if (item.kind === 'error' && session.status !== 'error' && session.restartInterrupt?.held && !session.restartInterrupt.seen) push(session, { ...item, kind: 'done', since: session.restartInterrupt.at }, 'restart');
    else if (urgent.has(item.kind)) push(session, item, whyOf(item.kind));
    // An unread reply is marked in place on its row (and adds nothing to the badge); only failing checks on it ask for you.
    else if (item.kind === 'done' && !snoozed.has(item.sessionId) && facts?.failingChecks?.has(session.id)) push(session, item, 'checks');
  }
  const extra = (ids: ReadonlySet<string> | undefined, why: NeedsYouWhy, summary: string): void => {
    if (!ids) return;
    for (const id of ids) {
      const session = liveSession(s, id);
      if (!session || seen.has(id)) continue;
      push(session, { sessionId: id, projectId: session.projectId, kind: 'done', since: session.lastEventAt, summary }, why);
    }
  };
  // A failing check upgrades a chat the host already marked done (above). It does not pull a calm chat out of Done:
  // the pull-request chip on that row is the signal, and the Done list keeps its place.
  extra(facts?.failedSends, 'send', PHONE_WEB.copy.needs.sendFailed);
  // Ticket 1382: a chat a restart cut off that did not carry on by itself (the Mac says why in `held`), or one that waits for your answer.
  // A chat the Mac is still about to carry on (no `held` yet) stays under Working; it never shows here first.
  for (const session of Object.values(s.sessions)) {
    const mark = session.restartInterrupt;
    // A chat held at its usage limit is the limit flow's (it carries on at the reset and the phone shows that wait); it is not listed here.
    if (!mark || mark.seen || (mark.was === 'working' && (mark.held === undefined || mark.held === 'limit')) || seen.has(session.id) || !liveSession(s, session.id)) continue;
    push(session, { sessionId: session.id, projectId: session.projectId, kind: 'done', since: mark.at, summary: PHONE_WEB.copy.needs.restart }, 'restart');
  }
  // ticket 1929: as on the Mac, a working chat that has gone silent waits on him. Anything newer than what was seen ends the silence at once.
  for (const [id, lastAt] of facts?.silent ?? []) {
    const session = liveSession(s, id);
    if (!session || session.status !== 'working' || session.lastEventAt > lastAt) continue;
    push(session, { sessionId: id, projectId: session.projectId, kind: 'done', since: lastAt, summary: '' }, 'quiet');
  }
  return orderByProjectNewest(rows.map((row) => ({
    row, id: row.session.id, projectId: row.item.projectId || row.session.projectId, at: row.item.since,
  }))).map((x) => x.row);
}

/**
 * The one number for the Inbox headline, the Needs you section, and the tab badge.
 * Offline Mac counts even when no chat is waiting, so the headline cannot say nothing needs you while the Mac is gone.
 */
export function attentionLoad(s: Pick<CoreState, 'attention' | 'sessions' | 'projects'> & Partial<Pick<CoreState, 'snoozes'>>, facts?: NeedsYouFacts): { rows: NeedsYouRow[]; count: number } {
  const rows = needsYou(s, facts);
  return { rows, count: rows.length + (facts?.macOffline ? 1 : 0) };
}

/** Session ids whose open pull request has failing checks. */
export function failingCheckIds(prs: Readonly<Record<string, { pr: PrInfo | null; checks: readonly PrCheck[] }>>): Set<string> {
  const ids = new Set<string>();
  for (const [id, row] of Object.entries(prs)) {
    if (row.pr && phoneShip(row.pr, row.checks).kind === 'failing') ids.add(id);
  }
  return ids;
}

/** Chats with a finished reply nobody read yet (the host's `done` item, the Mac's New reply mark); a snoozed chat's reply waits. */
export function unreadIds(s: Pick<CoreState, 'attention' | 'sessions'> & Partial<Pick<CoreState, 'snoozes'>>): Set<string> {
  const out = new Set<string>();
  const snoozed = new Set((s.snoozes ?? []).map((z) => z.sessionId));
  for (const a of s.attention) {
    const x = s.sessions[a.sessionId];
    if (a.kind === 'done' && !a.seen && x && !x.archived && x.kind !== 'shell' && !snoozed.has(a.sessionId)) out.add(a.sessionId);
  }
  return out;
}

/** The app badge: chats that need you plus unread replies (one per chat). */
export function badgeCount(s: Pick<CoreState, 'attention' | 'sessions' | 'projects'> & Partial<Pick<CoreState, 'snoozes'>>): number {
  const snoozed = new Set((s.snoozes ?? []).map((z) => z.sessionId));
  return phoneBadgeCount(s.attention.map((a) => {
    const x = s.sessions[a.sessionId];
    return { sessionId: a.sessionId, kind: a.kind, seen: a.seen, archived: x?.archived === true, sessionKind: x?.kind ?? 'shell', snoozed: snoozed.has(a.sessionId) };
  }));
}

/** Live chats a phone lists (never archived, never a plain shell). */
const listable = (x: Session): boolean => !x.archived && x.kind !== 'shell';

export interface Inbox {
  /** The only loud part: approve, answer, error. Newest by project (the same order as the Mac inbox). */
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
export function inboxOf(s: Pick<CoreState, 'attention' | 'sessions' | 'projects' | 'snoozes'>, max = 50, facts?: NeedsYouFacts): Inbox {
  const rows = needsYou(s, facts);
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

/** The accounts of a CLI a phone may start a chat with: those not billed per token (the Mac refuses a billed one), else all of them. */
export function accountsFor(profiles: readonly Profile[], kind: string): Profile[] {
  // Ticket 1384: never an account whose agent is missing or broken on the Mac (the host marks it).
  const mine = profiles.filter((p) => p.provider === kind && !String(p.kind ?? '').startsWith('antigravity') && p.available !== false);
  const free = mine.filter((p) => !p.metered);
  return free.length > 0 ? free : mine;
}

/** The account a phone starts a chat with: the CLI's first account that is not billed per token (else its first). Never Antigravity. */
export function accountFor(profiles: readonly Profile[], kind: string): Profile | undefined {
  return accountsFor(profiles, kind)[0];
}

/**
 * Ticket 1387: the plain line a phone shows on a chat whose agent cannot run (switched off on the Mac, or not installed there), in place
 * of a failed send and its start error. Null when the agent runs, or the account is unknown (an older Mac never marks it).
 */
export function agentLineFor(profiles: readonly Profile[], profileId: string | undefined | null): { state: 'off' | 'missing'; line: string } | null {
  if (!profileId) return null;
  const p = profiles.find((x) => x.id === profileId);
  if (!p || p.available !== false || p.provider === 'acp') return null;
  const agent = String(p.kind ?? '').startsWith('antigravity') ? 'antigravity' : p.provider;
  const name = (AGENT_CHOICE_LABEL as Readonly<Record<string, string>>)[agent] ?? agent;
  return p.off === true ? { state: 'off', line: AGENT_PRESENCE.phoneOffLine(name) } : { state: 'missing', line: AGENT_PRESENCE.phoneMissingLine(name) };
}

/**
 * IDX-698: the snoozed chats, split off a list of chats. A chat that needs you is never snoozed here (Needs you always overrides snooze),
 * the same rule as the Mac. Returns the chats still listed and the snoozed ones (soonest wake first; "until it replies" last).
 */
export function splitSnoozed(chats: readonly Session[], s: { snoozes: readonly Snooze[]; attention: readonly Attention[] }): { listed: Session[]; snoozed: Array<{ chat: Session; snooze: Snooze }> } {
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

import { HOME_PAGE } from '@idx/protocol/config-home';
import type { AttentionReasonId } from '#config';
import type { AttentionItem, Project, ProjectCard, Session } from '../host/rpc';
import type { NeedsYouEntry } from '../store/attention';
import { activityAt, byActivity, isQuickChat } from '../store/selectors';

/*
 * ticket 727: what Home lists, from what the window already holds. Pure: the clock and the person's parked list are
 * passed in. A chat shows in at most one of the four chat sections, in this order of priority: Needs you > Working > Ready for review >
 * Pick up where you left. My tickets groups chats by their ticket label (ticket 702) (it may name a chat listed above). Unsaved work lists the
 * ticket 706 project cards of Quiet or Dormant folders with uncommitted, unpushed or remote-less work.
 */

export type HomeChatKind = 'needsYou' | 'unread' | 'prSeen' | 'working' | 'pickUp';
export interface HomeChat { session: Session; projectId: string; kind: HomeChatKind; /** The time its age counts from (ms). */ at: number; reason?: AttentionReasonId | undefined }
export interface HomeUnsaved { projectId: string; card: ProjectCard }
export type TicketState = 'needs_you' | 'running' | 'new_reply' | 'quiet';
export interface HomeTicket { key: string; chats: Session[]; newest: Session; state: TicketState; at: number }
export interface HomeSections {
  needsYou: HomeChat[]; review: HomeChat[]; working: HomeChat[]; pickUp: HomeChat[]; unsaved: HomeUnsaved[]; tickets: HomeTicket[];
  /** Rows past `HOME_PAGE.rowsMax` per capped section. */
  more: { review: number; unsaved: number; tickets: number };
}

export interface HomeFacts {
  sessions: Readonly<Record<string, Session>>;
  projects: Readonly<Record<string, Project>>;
  pendingArchive: Readonly<Record<string, unknown>>;
  attention: readonly AttentionItem[];
  /** The single Needs you list (store/attention.ts `needsYouList`). */
  needsYou: readonly NeedsYouEntry[];
  cards: Readonly<Record<string, ProjectCard>>;
  snoozed: Readonly<Record<string, unknown>>;
  parked: Readonly<Record<string, unknown>>;
  /** Chats whose CLI process is running (`session.liveIds`). Kept for callers; a running process is not a working turn (ticket 232), so it does not decide Working. */
  live?: Readonly<Record<string, true>>;
  now: number;
}

/** A chat the Home page may name: listed in the sidebar sense (not archived, not mid-Undo, not a shell) in a project that is not archived. */
function listed(x: Session, f: Pick<HomeFacts, 'projects' | 'pendingArchive'>): boolean {
  const p = f.projects[x.projectId];
  return !!p && !p.archived && !x.archived && !f.pendingArchive[x.id] && x.kind !== 'shell';
}

const cap = <T,>(list: T[]): { rows: T[]; more: number } => ({ rows: list.slice(0, HOME_PAGE.rowsMax), more: Math.max(0, list.length - HOME_PAGE.rowsMax) });

export function homeSections(f: HomeFacts): HomeSections {
  const all = Object.values(f.sessions).filter((x) => listed(x, f));
  const taken = new Set<string>();
  const needsYou: HomeChat[] = [];
  for (const e of f.needsYou) {
    const x = f.sessions[e.sessionId];
    if (!x || !listed(x, f)) continue;
    taken.add(x.id);
    needsYou.push({ session: x, projectId: x.projectId, kind: 'needsYou', at: e.since, reason: e.reason });
  }
  // Working: oldest started first (creation time), so a chat that starts working appends at the bottom.
  // ticket 755: Working is the chat's own status, the same fact as its sidebar spinner and header. A CLI process kept alive between turns
  // (the live set, ticket 232) is idle, not working: counting it listed finished chats as Working here while their rows were calm.
  const hostWorking = (x: Session) => x.status === 'working';
  const working = all.filter((x) => hostWorking(x) && !taken.has(x.id))
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
    .map((x): HomeChat => ({ session: x, projectId: x.projectId, kind: 'working', at: activityAt(x) }));
  for (const w of working) taken.add(w.session.id);
  // Ready for review: a finished reply you have not read (the host's `done` item), or a chat that named a pull request lately. Newest first.
  const unreadAt = new Map<string, number>();
  for (const a of f.attention) if (a.kind === 'done') unreadAt.set(a.sessionId, Math.max(unreadAt.get(a.sessionId) ?? 0, a.since));
  const review: HomeChat[] = [];
  for (const x of all) {
    if (taken.has(x.id) || f.parked[x.id] !== undefined || f.snoozed[x.id] !== undefined) continue;
    const u = unreadAt.get(x.id);
    if (u !== undefined) review.push({ session: x, projectId: x.projectId, kind: 'unread', at: u });
    else if (x.labels?.pr !== undefined && f.now - activityAt(x) <= HOME_PAGE.prSeenMs) review.push({ session: x, projectId: x.projectId, kind: 'prSeen', at: activityAt(x) });
  }
  review.sort((a, b) => b.at - a.at || a.session.id.localeCompare(b.session.id));
  const reviewCapped = cap(review);
  for (const r of review) taken.add(r.session.id);
  // Pick up where you left: the chats you touched last that are not listed above (snoozed and parked ones are where you put them).
  const pickUp = all.filter((x) => !taken.has(x.id) && f.parked[x.id] === undefined && f.snoozed[x.id] === undefined && x.lastActivityAt !== undefined)
    .sort(byActivity).slice(0, HOME_PAGE.pickUpMax)
    .map((x): HomeChat => ({ session: x, projectId: x.projectId, kind: 'pickUp', at: activityAt(x) }));
  // Unsaved work in old folders: Quiet or Dormant projects whose card says something exists only here. Oldest activity first.
  const unsaved = Object.values(f.cards)
    .filter((c) => c.unsaved && c.state !== 'active' && !c.folderMissing && f.projects[c.projectId] && !f.projects[c.projectId]!.archived && !isQuickChat(f.projects[c.projectId]))
    .sort((a, b) => (a.lastActivityAt ?? 0) - (b.lastActivityAt ?? 0) || a.projectId.localeCompare(b.projectId))
    .map((card): HomeUnsaved => ({ projectId: card.projectId, card }));
  const unsavedCapped = cap(unsaved);
  const ticketsCapped = cap(ticketGroups(all, f));
  return {
    needsYou, working, review: reviewCapped.rows, pickUp, unsaved: unsavedCapped.rows, tickets: ticketsCapped.rows,
    more: { review: reviewCapped.more, unsaved: unsavedCapped.more, tickets: ticketsCapped.more },
  };
}

const RANK: Readonly<Record<TicketState, number>> = { needs_you: 3, running: 2, new_reply: 1, quiet: 0 };

/** My tickets: every ticket the chats name (ticket 702 labels), newest activity first; each with its chats and the loudest state among them. */
export function ticketGroups(chats: readonly Session[], f: Pick<HomeFacts, 'needsYou' | 'attention' | 'now'>): HomeTicket[] {
  const waiting = new Set(f.needsYou.map((e) => e.sessionId));
  const unread = new Set(f.attention.filter((a) => a.kind === 'done').map((a) => a.sessionId));
  const by = new Map<string, Session[]>();
  for (const x of chats) {
    const key = x.labels?.ticket;
    if (!key || f.now - activityAt(x) > HOME_PAGE.ticketWindowMs) continue;
    (by.get(key) ?? by.set(key, []).get(key)!).push(x);
  }
  const out: HomeTicket[] = [];
  for (const [key, list] of by) {
    list.sort(byActivity);
    const state = list.reduce<TicketState>((best, x) => {
      const s: TicketState = waiting.has(x.id) ? 'needs_you' : x.status === 'working' ? 'running' : unread.has(x.id) ? 'new_reply' : 'quiet';
      return RANK[s] > RANK[best] ? s : best;
    }, 'quiet');
    out.push({ key, chats: list, newest: list[0]!, state, at: activityAt(list[0]!) });
  }
  return out.sort((a, b) => b.at - a.at || a.key.localeCompare(b.key));
}

type ChatSectionId = 'needsYou' | 'review' | 'working' | 'pickUp';
const CHAT_SECTIONS: readonly ChatSectionId[] = ['needsYou', 'review', 'working', 'pickUp'];

/**
 * Rows never move under the pointer, across sections too: while `holding`, a chat stays in the section it was in when the hold began (a
 * working chat that turns Stuck stays under Working until the pointer leaves; the sidebar's Needs you rail, the Dock and the title already
 * show it at once). A chat that was in no section joins the END of its new section; one that left Home (archived, gone) goes. Session data
 * is always the newest. Released, the new sections apply as they are.
 */
export function holdSections(prev: HomeSections | null, next: HomeSections, holding: boolean): HomeSections {
  if (!prev || !holding) return next;
  const fresh = new Map<string, HomeChat>();
  for (const id of CHAT_SECTIONS) for (const r of next[id]) fresh.set(r.session.id, r);
  const out: HomeSections = { ...next, needsYou: [], review: [], working: [], pickUp: [] };
  const placed = new Set<string>();
  for (const id of CHAT_SECTIONS) {
    for (const r of prev[id]) {
      const now = fresh.get(r.session.id);
      if (!now) continue;
      out[id].push({ ...r, session: now.session });
      placed.add(r.session.id);
    }
  }
  for (const id of CHAT_SECTIONS) for (const r of next[id]) if (!placed.has(r.session.id)) out[id].push(r);
  return out;
}

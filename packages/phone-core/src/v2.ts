import { requestTier } from '@idx/protocol/approval-tier';
import { PHONE_V2, type PhoneRiskWord } from '@idx/protocol/config-phone-v2';
import type { Attention, Permission, Project, Session } from '@idx/protocol/schemas';
import { leadOf, reviewRows, workingChats, type HelperLink, type ReviewRow, type WorkingChat } from './review.ts';
import { inboxOf, needsYou, type CoreState, type Inbox, type NeedsYouFacts, type NeedsYouRow } from './state.ts';

/** IDX-746: pure logic of the phone v2 shell (no React, no platform). */

export type RiskKind = PhoneRiskWord | 'question' | 'plan' | 'unknown';

/** What a waiting request is, for the chip: the Mac's risk verdict mapped to low / medium / high, or Question / Plan; no verdict = unknown. */
export function riskKind(p: Permission | undefined): RiskKind {
  if (!p) return 'unknown';
  if (p.isQuestion || p.elicitation) return 'question';
  if (p.tool === 'ExitPlanMode') return 'plan';
  if (p.held) return 'high';
  return p.risk ? PHONE_V2.risk[p.risk.level] : 'unknown';
}

/**
 * Whether the inbox row may offer Allow: a plain tool request the Mac judged low or medium, and not held.
 * A swipe never uses this. Questions, plans, forms, high risk, held (Bypass) and no verdict open the chat.
 */
export function swipeApprovable(p: Permission | undefined): boolean {
  if (!p || p.resolvedAs || p.held) return false;
  const k = riskKind(p);
  return k === 'low' || k === 'medium';
}

/**
 * IDX-1529: the requests "Allow all safe" may answer, for BOTH phone apps (the web app had its own rule: its shown rating, so a request
 * the Mac judged medium could be allowed with the batch). Only a plain, not held request that the Mac judged low AND whose shared tier
 * (`requestTier`, the desktop card's rating) is low. Each with its chat, in the order given.
 */
export function safeBatchOf(sessionIds: readonly string[], waiting: Readonly<Record<string, Permission | undefined>>): Array<{ requestId: string; sessionId: string; permission: Permission }> {
  return sessionIds.flatMap((sid) => {
    const p = waiting[sid];
    if (!p || p.held || !swipeApprovable(p) || riskKind(p) !== 'low' || requestTier(p) !== 'low') return [];
    return [{ requestId: p.id, sessionId: sid, permission: p }];
  });
}

/**
 * What a horizontal release may do. Right, past the threshold, is Later. Left is nothing.
 * There is no allow outcome: an accidental swipe must never approve.
 */
export function swipeDecision(dx: number, threshold: number): 'later' | null {
  if (dx >= threshold && threshold > 0) return 'later';
  return null;
}

/** What a swipe right on a needs-you card does. Only a request that BOTH the Mac and the phone's own rating call Low (and is not held, and whose command is not cut) is allowed, and then only through the Undo window; Medium opens the confirm sheet; everything else is reviewed or opened. Never a direct send. */
export type NeedsSwipeRight = 'allow' | 'confirm' | 'review' | 'answer' | 'open' | null;
export function needsSwipeRight(p: Permission | undefined, button: 'allow' | 'review' | 'answer' | 'open' | 'checking'): NeedsSwipeRight {
  if (button === 'checking') return null;
  if (button === 'answer' || button === 'open') return button;
  if (button === 'allow' && p && swipeApprovable(p)) return riskKind(p) === 'low' && requestTier(p) === 'low' ? 'allow' : 'confirm';
  return 'review';
}

/** What a swipe left does: Deny, for a plain tool request only (a question, a plan or a form is answered in the chat). The caller puts it behind Undo. */
export function needsSwipeLeft(p: Permission | undefined): 'deny' | null {
  if (!p || p.resolvedAs || p.isQuestion || p.elicitation || p.tool === 'ExitPlanMode') return null;
  return 'deny';
}

/** The waiting request a chat shows first (oldest unresolved). */
export const firstPending = (list: readonly Permission[]): Permission | undefined => list.filter((p) => !p.resolvedAs).sort((a, b) => a.ts - b.ts)[0];

export interface InboxV2 {
  needsYou: NeedsYouRow[];
  /** Chats working now (never ones that need you). Newest activity first. */
  running: Array<{ session: Session; project: Project | undefined }>;
  /** Everything else that moved within `PHONE_V2.doneWindowMs`: finished, stopped with an error, or new reply. Newest first. */
  done: Array<{ session: Session; project: Project | undefined; unread: boolean; failed: boolean }>;
  /** More done rows than `doneMax` shows. */
  doneMore: number;
  putAway: Inbox['putAway'];
}

/** The three sections of the v2 Inbox. Same rows as `inboxOf`; they are only split by state. `anyAge` (a search) also lists what finished before today. */
export function inboxV2Of(s: Pick<CoreState, 'attention' | 'sessions' | 'projects' | 'snoozes'>, now: number, max: number = PHONE_V2.doneMax, facts?: NeedsYouFacts, anyAge = false): InboxV2 {
  const base = inboxOf(s, Number.MAX_SAFE_INTEGER, facts);
  const running: InboxV2['running'] = [];
  const done: InboxV2['done'] = [];
  for (const r of base.recent) {
    if (r.session.status === 'working') running.push({ session: r.session, project: r.project });
    else if (anyAge || now - r.session.lastEventAt <= PHONE_V2.doneWindowMs) done.push({ ...r, failed: r.session.status === 'error' });
  }
  return { needsYou: base.needsYou, running, done: done.slice(0, max), doneMore: Math.max(0, done.length - max), putAway: base.putAway };
}

export interface WorkLists {
  needs: NeedsYouRow[];
  review: ReviewRow[];
  working: WorkingChat[];
}
export interface WorkAsk {
  links?: readonly HelperLink[] | undefined;
  facts?: NeedsYouFacts | undefined;
}
type Listed = Pick<CoreState, 'attention' | 'sessions' | 'projects' | 'snoozes'>;

/**
 * ticket 1904: the Inbox's three groups, a queue he empties. A chat is in one of them at most; a helper that does not need him is in none (its lead says how
 * many run). Working stands by when each turn began, so a row keeps its place while its agent works.
 */
export function workOf(s: Listed, ask: WorkAsk = {}): WorkLists {
  const links = ask.links ?? [];
  const needs = needsYou(s, ask.facts);
  const used = new Set(needs.map((r) => r.session.id));
  const review = reviewRows(s, null, links).filter((r) => !used.has(r.session.id));
  for (const r of review) used.add(r.session.id);
  const later = new Set(s.snoozes.map((z) => z.sessionId));
  const began = (x: Session): number => x.turnStartedAt ?? x.createdAt;
  const working = workingChats(s, links).filter((r) => !used.has(r.session.id) && !later.has(r.session.id))
    .sort((a, b) => began(b.session) - began(a.session) || a.session.id.localeCompare(b.session.id));
  return { needs, review, working };
}

/** When a chat last did something: the time its row shows, and what a list of chats is ordered by. */
export const lastActive = (x: Session): number => x.lastActivityAt ?? x.lastEventAt;

export interface BrowseLists {
  /** Chats to browse, newest first: no helper (its lead stands for it), none put off for later. */
  chats: Session[];
  /** Put off for later, the one that comes back soonest first. */
  later: Inbox['putAway'];
}

/** Ticket 1943: what Chats and a project's page list. A chat that waits for him is never under Later. */
export function browseOf(s: Listed, links: readonly HelperLink[] = [], facts?: NeedsYouFacts): BrowseLists {
  const waits = new Set(needsYou(s, facts).map((r) => r.session.id));
  const away = new Map(s.snoozes.map((z) => [z.sessionId, z]));
  const projects = new Map(s.projects.map((p) => [p.id, p]));
  const chats: Session[] = [];
  const later: BrowseLists['later'] = [];
  for (const x of Object.values(s.sessions)) {
    if (x.archived || x.kind === 'shell') continue;
    const z = away.get(x.id);
    if (z && !waits.has(x.id) && x.status !== 'needs_you' && x.status !== 'error') later.push({ session: x, project: projects.get(x.projectId), snooze: z });
    else if (!leadOf(x, s.sessions, links)) chats.push(x);
  }
  chats.sort((a, b) => lastActive(b) - lastActive(a) || a.id.localeCompare(b.id));
  later.sort((a, b) => (a.snooze.wakeAt ?? Infinity) - (b.snooze.wakeAt ?? Infinity));
  return { chats, later };
}

/** Whether a chat belongs on a project's page. Ticket 1942: a chat with no project may have a folder of its own: the page of one such folder is the page of all of them. */
export function inProject(projects: CoreState['projects'], projectId: string): (x: Pick<Session, 'projectId'>) => boolean {
  const loose = new Set(projects.filter((p) => p.quick).map((p) => p.id));
  return (x) => x.projectId === projectId || (loose.has(projectId) && loose.has(x.projectId));
}

/**
 * After one chat's last request is answered, the next chat that waits (newest by project, the inbox order), and how many others
 * wait behind it. A chat put away with Later is not offered. Null when nothing else waits.
 */
export function nextWaiting(s: Pick<CoreState, 'attention' | 'sessions' | 'projects' | 'snoozes'>, exceptSessionId: string): { row: NeedsYouRow; others: number } | null {
  const later = new Set(s.snoozes.map((z) => z.sessionId));
  const rows = needsYou(s).filter((r) => r.session.id !== exceptSessionId && !later.has(r.session.id) && (r.why === 'approval' || r.why === 'question' || r.why === 'error' || r.why === undefined));
  const row = rows[0];
  return row ? { row, others: rows.length - 1 } : null;
}

export interface ActivityEvent { at: number; sessionId: string; projectId: string; kind: 'needs' | 'done' | 'failed' | 'working'; session: Session | undefined }

/** The Activity feed: what is waiting (attention items) and every chat's last move, newest first. Rules only. */
export function activityOf(s: Pick<CoreState, 'attention' | 'sessions'>, max: number = PHONE_V2.activityMax): ActivityEvent[] {
  const out: ActivityEvent[] = [];
  const seen = new Set<string>();
  const kindOf = (a: Attention): ActivityEvent['kind'] => (a.kind === 'error' ? 'failed' : a.kind === 'done' ? 'done' : 'needs');
  for (const a of s.attention) {
    const session = s.sessions[a.sessionId];
    if (!session || session.archived) continue;
    seen.add(a.sessionId);
    out.push({ at: a.since, sessionId: a.sessionId, projectId: a.projectId, kind: kindOf(a), session });
  }
  for (const x of Object.values(s.sessions)) {
    if (seen.has(x.id) || x.archived || x.kind === 'shell') continue;
    out.push({ at: x.lastEventAt, sessionId: x.id, projectId: x.projectId, kind: x.status === 'working' ? 'working' : x.status === 'error' ? 'failed' : 'done', session: x });
  }
  return out.sort((a, b) => b.at - a.at).slice(0, max);
}

import { DEFAULT_SESSION_TITLE, GLOSSARY, LEGACY_DEFAULT_SESSION_TITLES, QUICK_CHAT_ID_LENGTH, QUICK_CHAT_NAME_PREFIX, URGENT_ATTENTION_KINDS, WINDOW_TITLE } from '#config';
import type { Project, Session, View } from '../host/rpc';
import type { AttentionItem } from '../host/rpc';
import type { IdxState } from './store';

export interface SessionGroups { needsYou: Session[]; working: Session[]; idle: Session[]; settled: Session[] }

export function groupSessions(list: readonly Session[], now: number, settleAfterMs: number): SessionGroups {
  const g: SessionGroups = { needsYou: [], working: [], idle: [], settled: [] };
  for (const s of list) {
    if (s.archived) continue;
    if (s.status === 'needs_you' || s.status === 'error') g.needsYou.push(s);
    else if (s.status === 'working') g.working.push(s);
    else if (s.pinned || now - s.lastEventAt < settleAfterMs) g.idle.push(s);
    else g.settled.push(s);
  }
  const order = (a: Session, b: Session) => Number(b.pinned) - Number(a.pinned) || b.lastEventAt - a.lastEventAt;
  for (const k of Object.keys(g) as (keyof SessionGroups)[]) g[k].sort(order);
  return g;
}

const URGENT: ReadonlySet<string> = new Set(URGENT_ATTENTION_KINDS);
export const isWaitingOnYou = (a: AttentionItem): boolean => URGENT.has(a.kind);
/** Only permission / question / error wait on you; a finished session never does. Oldest first. */
export function orderAttention(items: readonly AttentionItem[]): AttentionItem[] {
  return items.filter(isWaitingOnYou).sort((a, b) => a.since - b.since);
}
export function nextAttention(items: readonly AttentionItem[], currentSessionId: string | null): AttentionItem | null {
  const ordered = orderAttention(items);
  if (ordered.length === 0) return null;
  const i = ordered.findIndex((a) => a.sessionId === currentSessionId);
  return ordered[(i + 1) % ordered.length] ?? null;
}

export const selectActiveSessionId = (s: IdxState): string | null =>
  s.activeProjectId ? s.activeSessionByProject[s.activeProjectId] ?? null : null;

export const projectSessions = (sessions: Record<string, Session>, projectId: string): Session[] =>
  Object.values(sessions).filter((x) => x.projectId === projectId);

export function isProjectBusy(s: IdxState, projectId: string): 'needs_you' | 'working' | 'done' | null {
  if (s.attention.some((a) => a.projectId === projectId && URGENT.has(a.kind))) return 'needs_you';
  if (Object.values(s.sessions).some((x) => x.projectId === projectId && x.status === 'working')) return 'working';
  // ticket 416: a finished reply nobody has looked at yet (the host's `done` attention item).
  return s.attention.some((a) => a.projectId === projectId && a.kind === 'done') ? 'done' : null;
}

/** ticket 416: a chat whose last reply has not been looked at (the host keeps a `done` attention item until it has). */
export const isUnread = (s: Pick<IdxState, 'attention'>, sessionId: string): boolean => s.attention.some((a) => a.sessionId === sessionId && a.kind === 'done');

/** ticket 416: chats that need you or finished unread, one count per chat; `projectIds` limits it to a window's projects. */
export function attentionCount(s: Pick<IdxState, 'attention'>, projectIds?: readonly string[]): number {
  return new Set(s.attention.filter((a) => !projectIds || projectIds.includes(a.projectId)).map((a) => a.sessionId)).size;
}

// ---- ticket 108/110: one kind of place. A project is a folder with chats; a sandbox is a project whose folder the app owns. ----

/**
 * ticket 110: a quick chat is a sandbox still listed under Quick chats (one chat, never pinned or kept). It shows as a
 * Sandbox under Projects once it gets a second chat or is pinned, and never goes back. `quick` absent = a host before
 * v0.1.16, whose sandboxes were all quick chats.
 */
export const isQuickChat = (p: Pick<Project, 'kind' | 'quick'> | undefined): boolean => p?.kind === 'sandbox' && p.quick !== false;
/** ticket 108: a sandbox (quick chat or sandbox project): its folder is the app's, so it can be kept (moved out) or discarded. */
export const isSandbox = (p: Pick<Project, 'kind'> | undefined): boolean => p?.kind === 'sandbox';
/** ticket 108: listed under Projects (a folder the user added, or a sandbox project). */
export const isListedProject = (p: Pick<Project, 'kind' | 'quick' | 'archived'> | undefined): boolean => p !== undefined && !p.archived && !isQuickChat(p);

/**
 * The window's strip in display order: every project this window holds (folders and sandbox projects alike), in the
 * window's order. Unknown and archived projects are hidden; a quick chat never gets a tab (it lives in the sidebar's
 * Quick chats; pin it and it becomes a sandbox project with a tab like any other). ⌘1–9 follow this order too.
 */
export function stripProjectIds(windowProjectIds: readonly string[], projects: Record<string, Project>): string[] {
  return windowProjectIds.filter((id) => isListedProject(projects[id]));
}
export const stripOrder = (s: Pick<IdxState, 'windowProjectIds' | 'projects'>): string[] => stripProjectIds(s.windowProjectIds, s.projects);

/**
 * The window's project list after `activeId` comes to the front: quick chats that are not in front leave it (they stay
 * in Quick chats), and the one in front joins it so main's window record (active ∈ projectIds) and restore keep working.
 */
export function windowPlaces(ids: readonly string[], projects: Record<string, Project>, activeId: string | null): string[] {
  const kept = ids.filter((id) => id === activeId || !isQuickChat(projects[id]));
  return activeId && !kept.includes(activeId) ? [...kept, activeId] : kept;
}

/** One row of the sidebar's Quick chats: a quick chat (ticket 110), its newest session and when it last moved. */
export interface ChatRow { project: Project; session: Session | undefined; lastAt: number; /** ticket 76: sort key (never bumped by a click). */ activity?: number }
/** Every live quick chat, newest activity first (Claude Desktop Recents); sessions mid-Undo are skipped. */
export function sidebarChats(s: Pick<IdxState, 'projects' | 'sessions' | 'pendingArchive'>): ChatRow[] {
  const newest = new Map<string, Session>();
  for (const x of Object.values(s.sessions)) {
    if (x.archived || s.pendingArchive[x.id] || x.kind === 'shell') continue;
    const cur = newest.get(x.projectId);
    if (!cur || x.lastEventAt > cur.lastEventAt) newest.set(x.projectId, x);
  }
  return Object.values(s.projects)
    .filter((p) => isQuickChat(p) && !p.archived)
    .map((project) => {
      const session = newest.get(project.id);
      return { project, session, lastAt: Math.max(project.lastOpenedAt, project.createdAt, session?.lastEventAt ?? 0), activity: Math.max(project.createdAt, session?.lastEventAt ?? 0) };
    })
    // ticket 76: ordered by genuine activity (a chat event, or creation), never by the last click.
    .sort((a, b) => b.activity - a.activity || b.project.createdAt - a.project.createdAt);
}
/** A chat's display title: its newest session's title, else the sandbox name. */
export const chatTitle = (row: Pick<ChatRow, 'project' | 'session'>): string => {
  const t = row.session ? sessionLabel(row.session) : '';
  return t && t !== DEFAULT_SESSION_TITLE ? t : projectLabel(row.project) || DEFAULT_SESSION_TITLE;
};
/** ticket 66: a chat's title on screen. A pre-rename default ("New session") or a blank title reads "New chat". */
export const sessionLabel = (x: Pick<Session, 'title'>): string => {
  const t = x.title.trim();
  return !t || LEGACY_DEFAULT_SESSION_TITLES.includes(t) ? DEFAULT_SESSION_TITLE : t;
};

/**
 * Home's "Recent": sessions from every project and sandbox merged, newest activity first. Archived sessions,
 * sessions mid-Undo, shells and sessions whose project is archived or unknown are left out.
 */
/**
 * A session that may be listed outside its own sidebar (Home, ⌘K): not archived, not mid-Undo, not a shell,
 * and its project is known and not archived. Opening one must never un-archive a project as a side effect.
 */
export function isListedSession(x: Session, projects: Record<string, Project>, pendingArchive: Record<string, true>): boolean {
  const p = projects[x.projectId];
  return !x.archived && !pendingArchive[x.id] && x.kind !== 'shell' && p !== undefined && !p.archived;
}

/** How a quick chat is named wherever a place is shown (its folder name is generated). */
export const SANDBOX_PLACE = GLOSSARY.chat;
/** ticket 108: the label a sandbox project carries in every list (its folder is the app's). */
export const SANDBOX_LABEL = 'Sandbox';
/** A quick chat still carrying its generated `chat-<id>` name (no prompt has titled it yet). */
const PLACEHOLDER_NAME = new RegExp(`^${QUICK_CHAT_NAME_PREFIX}-[a-z0-9]{${QUICK_CHAT_ID_LENGTH}}$`);
export const hasPlaceholderName = (p: Pick<Project, 'kind' | 'name'> | undefined): boolean => p !== undefined && PLACEHOLDER_NAME.test(p.name);
/** ticket 59/61: what to call a project on screen; an untitled quick chat is "New chat", never its folder id. */
export const projectLabel = (p: Pick<Project, 'kind' | 'name' | 'quick'> | undefined): string => {
  if (!p) return '';
  // ticket 143: a placeholder or blank name (a migrated quick chat, a sandbox before its first prompt) still gets a name
  // on screen: a row is never just its chevron.
  if (hasPlaceholderName(p) || !p.name.trim()) return isQuickChat(p) ? DEFAULT_SESSION_TITLE : p.kind === 'sandbox' ? UNTITLED_SANDBOX : UNTITLED_PROJECT;
  return p.name;
};
/** ticket 66: a project saved from an untitled quick chat still carries `chat-<id>`; never shown as such. */
export const UNTITLED_PROJECT = 'Untitled project';
/** ticket 109: a New sandbox before its first prompt names it. */
export const UNTITLED_SANDBOX = 'Untitled sandbox';
export const placeOf = (p: Project | undefined): string => (isQuickChat(p) ? SANDBOX_PLACE : projectLabel(p));

export function homeRecents(s: Pick<IdxState, 'sessions' | 'projects' | 'pendingArchive'>, limit: number): Session[] {
  return Object.values(s.sessions)
    .filter((x) => isListedSession(x, s.projects, s.pendingArchive))
    .sort((a, b) => b.lastEventAt - a.lastEventAt)
    .slice(0, limit);
}

/** Home's "Projects": folders and sandbox projects (not quick chats), pinned first, then most recently opened. */
export function homeProjects(projects: Record<string, Project>, limit: number): Project[] {
  return Object.values(projects)
    .filter(isListedProject)
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.lastOpenedAt - a.lastOpenedAt)
    .slice(0, limit);
}

/**
 * Native window title: what the Window menu, ⌘`, Mission Control and the Dock's window list show (ticket 159). A project
 * window is the project's name, a sandbox project "Sandbox · <name>", a quick chat its chat's title, and a window with
 * nothing open the product name. Never "Untitled…": an unnamed place falls back to its chat's title. Main cuts long
 * titles and numbers duplicates.
 */
export function windowTitle(s: Pick<IdxState, 'activeProjectId' | 'activeSessionByProject' | 'projects' | 'sessions'> & { windowProjectIds?: readonly string[]; attention?: IdxState['attention'] }, productName: string): string {
  // ticket 416: "(2) alpha": chats of this window waiting on you or finished unread, visible in the Dock's window list and Mission Control.
  const waiting = s.attention ? attentionCount({ attention: s.attention }, s.windowProjectIds) : 0;
  const base = waiting > 0 ? `(${waiting}) ${windowTitleOf(s, productName)}` : windowTitleOf(s, productName);
  // ticket 165: a window of several projects reads "A + 2 more" (the active one first, the rest are tabs).
  const others = (s.windowProjectIds ?? []).filter((id) => id !== s.activeProjectId && s.projects[id] && !s.projects[id]!.archived && !isQuickChat(s.projects[id])).length;
  return s.activeProjectId && others > 0 ? `${base} + ${others} more` : base;
}

function windowTitleOf(s: Pick<IdxState, 'activeProjectId' | 'activeSessionByProject' | 'projects' | 'sessions'>, productName: string): string {
  const project = s.activeProjectId ? s.projects[s.activeProjectId] : undefined;
  if (!project) return productName;
  const sessionId = s.activeSessionByProject[project.id];
  const chat = (sessionId ? s.sessions[sessionId] : undefined)?.title.trim() ?? '';
  const named = hasPlaceholderName(project) ? '' : project.name.trim();
  if (isQuickChat(project)) return chat || productName;
  if (project.kind === 'sandbox') return named || chat ? `${WINDOW_TITLE.sandboxPrefix}${named || chat}` : WINDOW_TITLE.sandbox;
  return named || chat || productName;
}

/** ticket 7: the one-placement key of a view (same rule as the host's `viewTargetKey`). */
export function viewKey(v: { kind: string; projectId: string; ref: { sessionId?: string | undefined; terminalId?: string | undefined; path?: string | undefined; tabId?: string | undefined } }): string {
  switch (v.kind) {
    case 'browser': return `browser:${v.ref.tabId ?? ''}`;
    case 'session': return `session:${v.ref.sessionId ?? ''}`;
    case 'terminal': return `terminal:${v.ref.terminalId ?? ''}`;
    case 'diff': return `diff:${v.projectId}`;
    default: return `file:${v.projectId}:${v.ref.path ?? ''}`;
  }
}

/**
 * ticket 7: the view for this target when it is popped out into ANOTHER window (so this window must not show it: one
 * window per view). A view window asking about its own view gets null (it is the one place that shows it).
 */
export function poppedElsewhere(s: Pick<IdxState, 'views' | 'windowId'>, target: Parameters<typeof viewKey>[0]): View | null {
  const key = viewKey(target);
  for (const v of Object.values(s.views)) if (v.windowId !== s.windowId && viewKey(v) === key) return v;
  return null;
}

export const poppedSession = (s: Pick<IdxState, 'views' | 'windowId'>, projectId: string, sessionId: string | null): View | null =>
  sessionId ? poppedElsewhere(s, { kind: 'session', projectId, ref: { sessionId } }) : null;

/** The views this (view) window shows. */
export const myViews = (s: Pick<IdxState, 'views' | 'windowId'>): View[] => Object.values(s.views).filter((v) => v.windowId === s.windowId);

/** ticket 7: a view window's title, "chat — project" ("Terminal — project", "a.ts — project"…). */
export function viewWindowTitle(s: Pick<IdxState, 'projects' | 'sessions'>, v: View, productName: string): string {
  const project = s.projects[v.projectId];
  // ticket 159: a popped-out chat is its chat's title alone (the Dock lists it by that); untitled = "Chat — <place>".
  const chat = v.kind === 'session' ? s.sessions[v.ref.sessionId ?? '']?.title.trim() : undefined;
  if (chat) return chat;
  const label = v.kind === 'session' ? WINDOW_TITLE.chatFallback
    : v.kind === 'terminal' ? 'Terminal' : v.kind === 'diff' ? 'Diff' : v.kind === 'browser' ? 'Browser'
    : (v.ref.path?.split('/').pop() ?? 'File');
  if (!project) return `${label} — ${productName}`;
  return `${label} — ${isQuickChat(project) ? productName : projectLabel(project)}`;
}

/**
 * Polish A: another chat in the same folder is working right now (two chats editing the same files is the known risk).
 * Only Claude chats count; the chat itself, archived chats and terminals do not.
 */
export function otherChatWorking(s: Pick<IdxState, 'sessions' | 'pendingArchive'>, projectId: string | null, sessionId: string | null): boolean {
  if (!projectId) return false;
  return Object.values(s.sessions).some((x) => x.projectId === projectId && x.id !== sessionId && x.kind === 'claude' && x.status === 'working' && !x.archived && !s.pendingArchive[x.id]);
}

// ---- ticket 66 project-first navigation ----

/** A project's chats as the sidebar lists them: conversations (no terminals), not archived or mid-Undo; pinned, then newest first. */
export function projectChats(s: Pick<IdxState, 'sessions' | 'pendingArchive'>, projectId: string): Session[] {
  return Object.values(s.sessions)
    .filter((x) => x.projectId === projectId && !x.archived && !s.pendingArchive[x.id] && x.kind !== 'shell')
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.lastEventAt - a.lastEventAt || b.createdAt - a.createdAt);
}

export type ProjectStatus = 'waiting' | 'working' | 'idle';
export interface ProjectSummary {
  project: Project;
  status: ProjectStatus;
  /** Chats waiting on you (permission, question, error). */
  waiting: number;
  chats: number;
  /** Last activity: the later of its last open and its newest chat event. */
  lastAt: number;
}
/** ticket 66: a project's live status for the sidebar and the projects home. */
export function projectSummary(s: Pick<IdxState, 'sessions' | 'pendingArchive' | 'attention'>, project: Project): ProjectSummary {
  const chats = projectChats(s, project.id);
  const ids = new Set(chats.map((x) => x.id));
  const waiting = new Set(s.attention.filter((a) => a.projectId === project.id && URGENT.has(a.kind) && ids.has(a.sessionId)).map((a) => a.sessionId));
  for (const x of chats) if (x.status === 'needs_you' || x.status === 'error') waiting.add(x.id);
  const working = chats.some((x) => x.status === 'working');
  const lastAt = Math.max(project.lastOpenedAt, project.createdAt, ...chats.map((x) => x.lastEventAt));
  return { project, status: waiting.size > 0 ? 'waiting' : working ? 'working' : 'idle', waiting: waiting.size, chats: chats.length, lastAt };
}
/** True for a chat waiting on you: its status, or an urgent attention item for it. */
export function chatWaiting(s: Pick<IdxState, 'attention'>, x: Session): boolean {
  return x.status === 'needs_you' || x.status === 'error' || s.attention.some((a) => a.sessionId === x.id && URGENT.has(a.kind));
}

/** ticket 66: the sidebar's Projects: every live project (not quick chats), pinned first, then most recently opened (stable). */
export function sidebarProjects(projects: Record<string, Project>): Project[] {
  return Object.values(projects)
    .filter(isListedProject)
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.lastOpenedAt - a.lastOpenedAt || a.name.localeCompare(b.name));
}

/**
 * ticket 66: the projects home's list: every live project with its status, filtered by name or path (case-insensitive) and
 * sorted by recent activity (newest first) or by name.
 */
export function homeProjectList(s: Pick<IdxState, 'projects' | 'sessions' | 'pendingArchive' | 'attention'>, filter: string, sort: 'recent' | 'name'): ProjectSummary[] {
  const q = filter.trim().toLowerCase();
  return sidebarProjects(s.projects)
    .filter((p) => !q || projectLabel(p).toLowerCase().includes(q) || p.path.toLowerCase().includes(q))
    .map((p) => projectSummary(s, p))
    .sort(sort === 'name' ? (a, b) => projectLabel(a.project).localeCompare(projectLabel(b.project)) : (a, b) => b.lastAt - a.lastAt);
}

// ---- ticket 76 window roles ----

/** The project this window is focused on (its own window, still holding it), else null: a main window. */
export const focusedProjectId = (s: Pick<IdxState, 'dedicatedProjectId' | 'windowProjectIds' | 'projects'>): string | null =>
  s.dedicatedProjectId && s.windowProjectIds.includes(s.dedicatedProjectId) && s.projects[s.dedicatedProjectId] && !s.projects[s.dedicatedProjectId]!.archived ? s.dedicatedProjectId : null;

/**
 * ticket 295 "This project": the project in front in this window (its own window's project, else the strip's active one). A quick chat
 * has no project list, and Home has none in front: null, and the sidebar shows only the project list.
 */
export const thisProjectId = (s: Pick<IdxState, 'dedicatedProjectId' | 'windowProjectIds' | 'projects' | 'activeProjectId'>): string | null => {
  const focused = focusedProjectId(s);
  if (focused) return focused;
  const id = s.activeProjectId;
  return id && isListedProject(s.projects[id]) ? id : null;
};

/**
 * ticket 89: archiving `projectId` closes this window when it is that project's own window and nothing else live is in
 * it (a project window exists only for its project; turning it into a second all-projects window is never wanted).
 */
export const closesOnArchive = (s: Pick<IdxState, 'dedicatedProjectId' | 'windowProjectIds' | 'projects' | 'windowKind'>, projectId: string): boolean =>
  s.windowKind !== 'view' && s.dedicatedProjectId === projectId && s.windowProjectIds.includes(projectId)
  && s.windowProjectIds.every((id) => id === projectId || !s.projects[id] || s.projects[id]!.archived);

// ---- ticket 76 lists that scale (sidebar sections, browsers) ----

/** Live chats per project, built once per change (500 projects × their chats would be quadratic otherwise). */
export function chatsByProject(s: Pick<IdxState, 'sessions' | 'pendingArchive'>): Map<string, Session[]> {
  const out = new Map<string, Session[]>();
  for (const x of Object.values(s.sessions)) {
    if (x.archived || s.pendingArchive[x.id] || x.kind === 'shell') continue;
    const list = out.get(x.projectId);
    if (list) list.push(x); else out.set(x.projectId, [x]);
  }
  return out;
}

/** Genuine activity only (a chat event, or the project being created): opening or clicking never changes it. */
export const activityOf = (p: Project, chats: readonly Session[] | undefined): number =>
  Math.max(p.createdAt, ...(chats ?? []).map((x) => x.lastEventAt));

export interface ProjectInfo { project: Project; status: ProjectStatus; waiting: number; chats: number; activity: number; lastAt: number }
/** projectSummary for many projects at once (one pass over sessions + attention). */
export function projectInfos(s: Pick<IdxState, 'projects' | 'sessions' | 'pendingArchive' | 'attention'>, filter: (p: Project) => boolean = isListedProject): ProjectInfo[] {
  const by = chatsByProject(s);
  const urgentBySession = new Set(s.attention.filter((a) => URGENT.has(a.kind)).map((a) => a.sessionId));
  const out: ProjectInfo[] = [];
  for (const p of Object.values(s.projects)) {
    if (!filter(p)) continue;
    const chats = by.get(p.id) ?? [];
    let waiting = 0;
    let working = false;
    for (const x of chats) {
      if (x.status === 'needs_you' || x.status === 'error' || urgentBySession.has(x.id)) waiting++;
      if (x.status === 'working') working = true;
    }
    const activity = activityOf(p, chats);
    out.push({ project: p, status: waiting > 0 ? 'waiting' : working ? 'working' : 'idle', waiting, chats: chats.length, activity, lastAt: Math.max(activity, p.lastOpenedAt) });
  }
  return out;
}

/** Pinned projects in their manual order (rank), then name for any without a rank. */
export const byPinRank = (a: Project, b: Project): number =>
  (a.pinRank ?? Number.MAX_SAFE_INTEGER) - (b.pinRank ?? Number.MAX_SAFE_INTEGER) || a.name.localeCompare(b.name);

export interface SidebarSections {
  pinned: ProjectInfo[];
  /** Active projects to show (capped), newest genuine activity first. */
  active: ProjectInfo[];
  /** Every live project (the "All projects…" count). */
  total: number;
}

/**
 * ticket 76 main-window sidebar: Pinned (manual order, never capped) and Active: open in any window, waiting on you,
 * working, or used within `days`. Active is capped at `cap`; projects open in this window or waiting on you are always
 * listed. Ordered by genuine activity (chat events), never by last click, so opening a project never moves a row.
 */
export function sidebarSections(
  s: Pick<IdxState, 'projects' | 'sessions' | 'pendingArchive' | 'attention'>,
  open: { here: ReadonlySet<string>; anywhere: ReadonlySet<string> },
  now: number,
  opts: { days: number; cap: number; dayMs: number },
): SidebarSections {
  const infos = projectInfos(s);
  const pinned = infos.filter((i) => i.project.pinned).sort((a, b) => byPinRank(a.project, b.project));
  const since = now - opts.days * opts.dayMs;
  const candidates = infos
    .filter((i) => !i.project.pinned && (open.anywhere.has(i.project.id) || open.here.has(i.project.id) || i.status !== 'idle' || i.lastAt >= since))
    .sort((a, b) => b.activity - a.activity || a.project.name.localeCompare(b.project.name));
  const must = (i: ProjectInfo) => open.here.has(i.project.id) || i.status === 'waiting';
  const mustCount = candidates.filter(must).length;
  let room = Math.max(0, opts.cap - mustCount);
  const active = candidates.filter((i) => { if (must(i)) return true; if (room > 0) { room--; return true; } return false; });
  return { pinned, active, total: infos.length };
}

export interface ChatSections {
  pinned: Session[];
  /** Listed now: the ones that must show (working, waiting on you, in front) plus the newest used within `days`, up to the cap. */
  active: Session[];
  /** ticket 563: used within `days` but past the cap: one "See N more" away. */
  more: Session[];
  /** ticket 563: not used for more than `days` days (and not working, waiting or in front): one "N older chats" row. */
  older: Session[];
  total: number;
}
/**
 * ticket 76 / 563: a project's chats in the sidebar. Pinned chats, then `active`: the chats that must show (working, waiting on you, the one
 * in front) and the newest used within `days`, newest first, so that `cap` + `extra` rows show; the chats past that are `more`; the ones untouched
 * for more than `days` days are `older`. Every chat is in exactly one of pinned / active / more / older, so nothing is ever left without a row.
 */
export function chatSections(chats: readonly Session[], s: Pick<IdxState, 'attention'>, current: string | null, now: number, opts: { days: number; cap: number; dayMs: number; extra?: number }): ChatSections {
  const since = now - opts.days * opts.dayMs;
  const sorted = [...chats].sort((a, b) => b.lastEventAt - a.lastEventAt || b.createdAt - a.createdAt);
  const pinned = sorted.filter((x) => x.pinned);
  const must = (x: Session) => x.id === current || chatWaiting(s, x) || x.status === 'working';
  const rest = sorted.filter((x) => !x.pinned);
  const fresh = (x: Session) => x.lastEventAt >= since || x.createdAt >= since;
  const listed = rest.filter((x) => must(x) || fresh(x));
  let room = Math.max(0, opts.cap + (opts.extra ?? 0) - listed.filter(must).length);
  const active: Session[] = [];
  const more: Session[] = [];
  for (const x of listed) {
    if (must(x)) active.push(x);
    else if (room > 0) { room--; active.push(x); } else more.push(x);
  }
  const older = rest.filter((x) => !must(x) && !fresh(x));
  return { pinned, active, more, older, total: chats.length };
}

export type BrowserSort = 'recent' | 'name' | 'status';
const STATUS_RANK: Record<ProjectStatus, number> = { waiting: 0, working: 1, idle: 2 };
/** ticket 76 project browser: every live project, filtered by name or path, sorted by activity, name or status. */
export function browseProjects(infos: readonly ProjectInfo[], filter: string, sort: BrowserSort): ProjectInfo[] {
  const q = filter.trim().toLowerCase();
  const hit = q ? infos.filter((i) => projectLabel(i.project).toLowerCase().includes(q) || i.project.path.toLowerCase().includes(q)) : [...infos];
  const byName = (a: ProjectInfo, b: ProjectInfo) => projectLabel(a.project).localeCompare(projectLabel(b.project));
  return hit.sort(sort === 'name' ? byName
    : sort === 'status' ? (a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status] || b.lastAt - a.lastAt
    : (a, b) => b.lastAt - a.lastAt || byName(a, b));
}

import { chatAgentsOf, runningChatAgents } from '../chat/chatAgents';
import { nestedUnder } from '../sidebar/nest';
import { DEFAULT_SESSION_TITLE, GLOSSARY, LEGACY_DEFAULT_SESSION_TITLES, QUICK_CHAT_ID_LENGTH, QUICK_CHAT_NAME_PREFIX, WINDOW_TITLE, smartDisplayTitle } from '#config';
import { naturalCompare, storedTitle } from '@idx/protocol/chat-facts';
import { MASTER_CHAT } from '@idx/protocol/config-master';
import type { Project, Session, View } from '../host/rpc';
import type { AttentionItem } from '../host/rpc';
import type { IdxState } from './store';
import { isTryLane, tryHideRev } from '../compare/tryHide';
import { labs } from './labs';
import { type WaitFacts, waitingByProject, waitingCount, waitingChats } from './needsYou';

export interface SessionGroups { working: Session[]; idle: Session[]; settled: Session[] }

export function groupSessions(list: readonly Session[], now: number, settleAfterMs: number): SessionGroups {
  const g: SessionGroups = { working: [], idle: [], settled: [] };
  for (const s of list) {
    if (s.archived) continue;
    if (s.status === 'working') g.working.push(s);
    else if (s.pinned || now - s.lastEventAt < settleAfterMs) g.idle.push(s);
    else g.settled.push(s);
  }
  const order = (a: Session, b: Session) => Number(b.pinned) - Number(a.pinned) || b.lastEventAt - a.lastEventAt;
  for (const k of Object.keys(g) as (keyof SessionGroups)[]) g[k].sort(order);
  return g;
}

export const selectActiveSessionId = (s: IdxState): string | null =>
  s.activeProjectId ? s.activeSessionByProject[s.activeProjectId] ?? null : null;

/**
 * the chats of one project. The sidebar asks for each of its 60 open projects, and each ask read all 3,000 chats; the chats are grouped by project once
 * per `sessions` object (the store replaces it on every change), so an ask reads only that project's chats.
 */
const byProjectIndex = new WeakMap<object, Map<string, Session[]>>();
function ofProject(sessions: Record<string, Session>, projectId: string): readonly Session[] {
  let idx = byProjectIndex.get(sessions);
  if (!idx) {
    idx = new Map();
    for (const x of Object.values(sessions)) { const l = idx.get(x.projectId); if (l) l.push(x); else idx.set(x.projectId, [x]); }
    byProjectIndex.set(sessions, idx);
  }
  return idx.get(projectId) ?? [];
}
export const projectSessions = (sessions: Record<string, Session>, projectId: string): Session[] => [...ofProject(sessions, projectId)];

// ticket 410: "waiting on you" is counted in `./needsYou` only (the selector); nothing here decides it.
type Busy = 'needs_you' | 'working' | 'done' | null;
let busySnap: { sessions: IdxState['sessions']; attention: IdxState['attention']; permissions: IdxState['permissions'] | undefined; pendingArchive: IdxState['pendingArchive']; hide: number; map: Map<string, Busy> } | null = null;
/** ticket 1923: one meaning of "running" for every mark and count: a turn, or programs the chat started that still run. */
export const isRunning = (s: Partial<Pick<IdxState, 'chatAgents'>>, x: Pick<Session, 'id' | 'status'>): boolean =>
  x.status === 'working' || (s.chatAgents !== undefined && runningChatAgents(chatAgentsOf({ chatAgents: s.chatAgents }, x.id)).length > 0);

export function isProjectBusy(s: IdxState, projectId: string): Busy {
  // One answer per project while sessions, attention, permissions and the archive-undo map are the same objects. A streamed token does not rescan.
  const hide = tryHideRev();
  if (!busySnap || busySnap.sessions !== s.sessions || busySnap.attention !== s.attention || busySnap.permissions !== s.permissions || busySnap.pendingArchive !== s.pendingArchive || busySnap.hide !== hide) {
    busySnap = { sessions: s.sessions, attention: s.attention, permissions: s.permissions, pendingArchive: s.pendingArchive, hide, map: new Map() };
  }
  if (busySnap.map.has(projectId)) return busySnap.map.get(projectId) ?? null;
  const value: Busy = waitingCount(s, [projectId]) > 0 ? 'needs_you'
    : ofProject(s.sessions, projectId).some((x) => isRunning(s, x) && !isTryLane(x.id)) ? 'working'
    : s.attention.some((a) => a.projectId === projectId && a.kind === 'done' && !a.seen) ? 'done'
    : null;
  busySnap.map.set(projectId, value);
  return value;
}

/** ticket 416: a chat whose last reply has not been looked at (the host keeps a `done` attention item until it has). */
export const isUnread = (s: Pick<IdxState, 'attention'>, sessionId: string): boolean => s.attention.some((a) => a.sessionId === sessionId && a.kind === 'done' && !a.seen);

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
/**
 * Where a chat started from the New chat page goes. The project in front, unless the In chip was set to No project
 * (`homeIn === null`) or to another open project. Inbox and a quick chat have nothing in front, so the chat has no project.
 */
export function homeTargetProject(s: Pick<IdxState, 'windowProjectIds' | 'projects' | 'homeIn' | 'activeProjectId'>): string | null {
  const open = stripProjectIds(s.windowProjectIds, s.projects).filter((id) => !isQuickChat(s.projects[id]) && !s.projects[id]!.archived);
  if (s.homeIn === null) return null;
  if (s.homeIn !== undefined && open.includes(s.homeIn)) return s.homeIn;
  const front = s.activeProjectId;
  if (front && open.includes(front)) return front;
  return null;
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
let sidebarChatCache: { masterOn: boolean; projects: IdxState['projects']; sessions: IdxState['sessions']; pendingArchive: IdxState['pendingArchive']; hide: number; rows: ChatRow[] } | null = null;
export function sidebarChats(s: Pick<IdxState, 'projects' | 'sessions' | 'pendingArchive'>): ChatRow[] {
  const hide = tryHideRev();
  const hit = sidebarChatCache;
  // ticket 1587: the CEO runs in its own sandbox; with the work list on it has its pinned row and is not listed again among the chats.
  const masterOn = labs.allows(MASTER_CHAT.labId);
  if (hit && hit.masterOn === masterOn && hit.projects === s.projects && hit.sessions === s.sessions && hit.pendingArchive === s.pendingArchive && hit.hide === hide) return hit.rows;
  const newest = new Map<string, Session>();
  for (const x of Object.values(s.sessions)) {
    if (x.archived || s.pendingArchive[x.id] || x.kind === 'shell' || isTryLane(x.id)) continue;
    // ticket 1923: a worker never names its lead's row (the row opens the chat it is titled by).
    if (nestedUnder(x, s, { has: () => false }) !== null) continue;
    const cur = newest.get(x.projectId);
    if (!cur || activityAt(x) > activityAt(cur)) newest.set(x.projectId, x);
  }
  const rows = Object.values(s.projects)
    .filter((p) => isQuickChat(p) && !p.archived && !(masterOn && newest.get(p.id)?.role === 'master'))
    .map((project) => {
      const session = newest.get(project.id);
      return { project, session, lastAt: Math.max(project.lastOpenedAt, project.createdAt, session?.lastEventAt ?? 0), activity: Math.max(project.createdAt, session ? activityAt(session) : 0) };
    })
    // ticket 76 / ticket 653: ordered by genuine activity (a message sent or a reply, or creation), never by the last click or a status change.
    .sort((a, b) => b.activity - a.activity || b.project.createdAt - a.project.createdAt);
  sidebarChatCache = { masterOn, projects: s.projects, sessions: s.sessions, pendingArchive: s.pendingArchive, hide, rows };
  return rows;
}
/** A chat's display title: its newest session's title, else the sandbox name. */
export const chatTitle = (row: Pick<ChatRow, 'project' | 'session'>): string => {
  const t = row.session ? sessionLabel(row.session) : '';
  return t && t !== DEFAULT_SESSION_TITLE ? t : projectLabel(row.project) || DEFAULT_SESSION_TITLE;
};
/** ticket 66: a chat's title on screen. A pre-rename default ("New session") or a blank title reads "New chat". */
export const sessionLabel = (x: Pick<Session, 'title' | 'titleSource' | 'smart'> & Partial<Pick<Session, 'role' | 'masterScope' | 'masterName'>> & { preview?: string | undefined }): string => {
  if (x.role === 'master' && x.masterName) return x.masterName; // ticket 1587 (rename): the person's own name wins everywhere a chat is named
  if (x.role === 'master' && x.masterScope === 'all') return MASTER_CHAT.appMaster.title; // slice 4: named from config wherever a chat is named
  const t = smartDisplayTitle(x).trim();
  // ticket 1587: a master chat is named from the copy table ("Master · <project>", set when it is made), never by its first prompt, even one made before that.
  if (x.role === 'master' && !t.startsWith(MASTER_CHAT.master.copy.rowLabel)) return MASTER_CHAT.master.copy.chatTitle('');
  // ticket 1264 (sweep 20): a title that is a folder id ("chat-egem77 · Antigravity 10:13", an import's name) is not a name: the first message is.
  if (RAW_ID_TITLE.test(t)) return x.preview?.trim() || DEFAULT_SESSION_TITLE;
  return !t || LEGACY_DEFAULT_SESSION_TITLES.includes(t) ? DEFAULT_SESSION_TITLE : t;
};
const RAW_ID_TITLE = new RegExp(`^${QUICK_CHAT_NAME_PREFIX}-[a-z0-9]{${QUICK_CHAT_ID_LENGTH}}(?:\\b|$)`);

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
  return !x.archived && !pendingArchive[x.id] && x.kind !== 'shell' && !isTryLane(x.id) && p !== undefined && !p.archived;
}

/** How a quick chat is named wherever a place is shown (its folder name is generated). */
export const SANDBOX_PLACE = GLOSSARY.chat;
/** ticket 108: the label a sandbox project carries in every list (its folder is the app's). */
export const SANDBOX_LABEL = 'Scratch folder';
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
export const UNTITLED_SANDBOX = 'Untitled scratch folder';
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
export function windowTitle(s: Pick<IdxState, 'activeProjectId' | 'activeSessionByProject' | 'projects' | 'sessions'> & Partial<Pick<IdxState, 'permissions' | 'pendingArchive'>> & { windowProjectIds?: readonly string[]; attention?: IdxState['attention'] }, productName: string, needsYou?: number): string {
  // ticket 416 / ticket 577: "(2) alpha": the chats waiting on you, visible in the Dock's window list and Mission Control. The same number as the
  // sidebar's Needs you rail (ticket 410: every project, one chat once, no scope by window, a finished unread reply is not waiting).
  // ticket 636: `needsYou` = the length of the single Needs you list (`needsYouList`); absent = the waiting chats.
  const waiting = needsYou ?? (s.attention ? waitingCount({ ...s, attention: s.attention }) : 0);
  const base = waiting > 0 ? `(${waiting}) ${windowTitleOf(s, productName)}` : windowTitleOf(s, productName);
  // ticket 165: a window of several projects reads "A + 2 more" (the active one first, the rest are tabs).
  const others = (s.windowProjectIds ?? []).filter((id) => id !== s.activeProjectId && s.projects[id] && !s.projects[id]!.archived && !isQuickChat(s.projects[id])).length;
  return s.activeProjectId && others > 0 ? `${base} + ${others} more` : base;
}

function windowTitleOf(s: Pick<IdxState, 'activeProjectId' | 'activeSessionByProject' | 'projects' | 'sessions'>, productName: string): string {
  const project = s.activeProjectId ? s.projects[s.activeProjectId] : undefined;
  if (!project) return productName;
  const sessionId = s.activeSessionByProject[project.id];
  const open = sessionId ? s.sessions[sessionId] : undefined;
  const chat = open ? storedTitle(sessionLabel(open), '') : '';
  const named = hasPlaceholderName(project) ? '' : project.name.trim();
  if (isQuickChat(project)) return chat || productName;
  if (project.kind === 'sandbox') return named || chat ? `${WINDOW_TITLE.sandboxPrefix}${named || chat}` : WINDOW_TITLE.sandbox;
  return named || chat || productName;
}

/** ticket 7: the one-placement key of a view (same rule as the host's `viewTargetKey`). */
export function viewKey(v: { kind: string; projectId: string; ref: { sessionId?: string | undefined; terminalId?: string | undefined; path?: string | undefined; tabId?: string | undefined; master?: 'project' | 'app' | undefined } }): string {
  switch (v.kind) {
    case 'browser': return `browser:${v.ref.tabId ?? ''}`;
    // ticket 1587: a CEO / Team Lead popped out by role (the same key as the host's `viewTargetKey`).
    case 'session': return !v.ref.sessionId && v.ref.master ? `master:${v.ref.master === 'app' ? 'app' : v.projectId}` : `session:${v.ref.sessionId ?? ''}`;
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

export const poppedSession = (s: Pick<IdxState, 'views' | 'windowId'> & Partial<Pick<IdxState, 'sessions'>>, projectId: string, sessionId: string | null): View | null => {
  if (!sessionId) return null;
  // ticket 1587: a CEO or Team Lead chat is popped out by role, so its window is found by that key.
  const m = s.sessions?.[sessionId];
  if (m?.role === 'master') return poppedElsewhere(s, popOutSpecOf(m));
  return poppedElsewhere(s, { kind: 'session', projectId, ref: { sessionId } });
};

/** ticket 1587: what to pop out for a chat: a CEO or Team Lead by role (it leaves before its first message and keeps one window after it), any other chat by id. */
export function popOutSpecOf(session: Pick<Session, 'id' | 'projectId' | 'role' | 'masterScope'>): { kind: 'session'; projectId: string; ref: { sessionId?: string; master?: 'project' | 'app' } } {
  return session.role === 'master'
    ? { kind: 'session', projectId: session.projectId, ref: { master: session.masterScope === 'all' ? 'app' : 'project' } }
    : { kind: 'session', projectId: session.projectId, ref: { sessionId: session.id } };
}

/** The views this (view) window shows. */
export const myViews = (s: Pick<IdxState, 'views' | 'windowId'>): View[] => Object.values(s.views).filter((v) => v.windowId === s.windowId);

/** ticket 7: a view window's title, "chat — project" ("Terminal — project", "a.ts — project"…). */
export function viewWindowTitle(s: Pick<IdxState, 'projects' | 'sessions'>, v: View, productName: string): string {
  const project = s.projects[v.projectId];
  // ticket 159: a popped-out chat is its chat's title alone (the Dock lists it by that); untitled = "Chat — <place>".
  // ticket 1587: a CEO / Team Lead window is named by its role: the chat's own name once it exists, else the role (Team Lead · project).
  if (v.kind === 'session' && !v.ref.sessionId && v.ref.master) {
    const own = Object.values(s.sessions).filter((x): x is Session => !!x && x.role === 'master' && !x.archived && (v.ref.master === 'app' ? x.masterScope === 'all' : x.masterScope !== 'all' && x.projectId === v.projectId)).sort((a, b) => b.createdAt - a.createdAt)[0];
    if (own) return sessionLabel(own);
    return v.ref.master === 'app' ? MASTER_CHAT.appMaster.title : MASTER_CHAT.master.copy.chatTitle(project ? projectLabel(project) : '');
  }
  const popped = v.kind === 'session' ? s.sessions[v.ref.sessionId ?? ''] : undefined;
  const chat = popped ? storedTitle(sessionLabel(popped), '') : undefined;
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
  return ofProject(s.sessions, projectId).some((x) => x.id !== sessionId && x.kind === 'claude' && x.status === 'working' && !x.archived && !s.pendingArchive[x.id] && !isTryLane(x.id));
}

// ---- ticket 66 project-first navigation ----

/** ticket 1728: the projects that hold a live pinned chat (not archived, not mid-Undo, not a terminal); the sidebar lists them even when their tab is closed. */
export function pinnedProjectIds(s: Pick<IdxState, 'sessions' | 'pendingArchive'>): string[] {
  const ids = new Set<string>();
  for (const x of Object.values(s.sessions)) if (x.pinned && !x.archived && !s.pendingArchive[x.id] && x.kind !== 'shell') ids.add(x.projectId);
  return [...ids];
}
/** A project's chats as the sidebar lists them: conversations (no terminals), not archived or mid-Undo; pinned, then newest first. */
export function projectChats(s: Pick<IdxState, 'sessions' | 'pendingArchive'>, projectId: string): Session[] {
  return ofProject(s.sessions, projectId)
    .filter((x) => !x.archived && !s.pendingArchive[x.id] && x.kind !== 'shell' && !isTryLane(x.id))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || activityAt(b) - activityAt(a) || b.createdAt - a.createdAt);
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
  /** ticket 688: genuine activity only (a message sent or a reply, or creation): the time the sidebar shows AND sorts by; a click never changes it. */
  activity: number;
}
/** ticket 66: a project's live status for the sidebar and the projects home. */
export function projectSummary(s: Pick<IdxState, 'sessions' | 'pendingArchive' | 'attention'> & Partial<Pick<IdxState, 'permissions'>>, project: Project): ProjectSummary {
  const chats = projectChats(s, project.id);
  const waiting = waitingCount(s, [project.id]);
  const working = chats.some((x) => x.status === 'working');
  const lastAt = Math.max(project.lastOpenedAt, project.createdAt, ...chats.map((x) => x.lastEventAt));
  return { project, status: waiting > 0 ? 'waiting' : working ? 'working' : 'idle', waiting, chats: chats.length, lastAt, activity: activityOf(project, chats) };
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
export function homeProjectList(s: Pick<IdxState, 'projects' | 'sessions' | 'pendingArchive' | 'attention'> & Partial<Pick<IdxState, 'permissions'>>, filter: string, sort: 'recent' | 'name'): ProjectSummary[] {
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
    if (x.archived || s.pendingArchive[x.id] || x.kind === 'shell' || isTryLane(x.id)) continue;
    const list = out.get(x.projectId);
    if (list) list.push(x); else out.set(x.projectId, [x]);
  }
  return out;
}

/** Genuine activity only (a chat event, or the project being created): opening or clicking never changes it. */
/** ticket 755: a project's time is its newest chat's, the same time its chat rows show; only a project with no chats falls back to when it was added
 * (adding or re-opening a folder of hours-old chats must not make the project say "now" above them). */
export const activityOf = (p: Project, chats: readonly Session[] | undefined): number =>
  chats && chats.length > 0 ? Math.max(...chats.map(activityAt)) : p.createdAt;

export interface ProjectInfo { project: Project; status: ProjectStatus; waiting: number; chats: number; activity: number; lastAt: number }
/** projectSummary for many projects at once (one pass over sessions + attention). */
export function projectInfos(s: Pick<IdxState, 'projects' | 'sessions' | 'pendingArchive' | 'attention'> & Partial<Pick<IdxState, 'permissions'>>, filter: (p: Project) => boolean = isListedProject): ProjectInfo[] {
  const by = chatsByProject(s);
  const waitingIn = waitingByProject(s);
  const out: ProjectInfo[] = [];
  for (const p of Object.values(s.projects)) {
    if (!filter(p)) continue;
    const chats = by.get(p.id) ?? [];
    const waiting = waitingIn.get(p.id) ?? 0;
    const working = chats.some((x) => x.status === 'working');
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
  /** Listed now: the ones that must show (working, waiting on you, in front, or kept), then the newest-created up to the cap. Newest-created first. */
  active: Session[];
  /** ticket 563: past the cap: one "See N more" away. */
  more: Session[];
  /** ticket 617: the chats the person parked ("Done with this"), newest-created first: one "N parked" row. */
  parked: Session[];
  /** ticket 698: the chats the person snoozed (and that do not wait on them), newest-created first: one "N snoozed" row. */
  snoozed: Session[];
  /** ticket 1571: idle chats (no activity for the idle window, nothing exempting them): not listed, only in All chats and search. Nothing is stored for them. */
  idle: Session[];
  total: number;
}
/** Creation time, newest first. A tie uses the stored title in natural order (01, 02, … 10), then the id the same way. */
export const byCreated = (a: Pick<Session, 'createdAt' | 'id'> & { title?: string }, b: Pick<Session, 'createdAt' | 'id'> & { title?: string }): number =>
  b.createdAt - a.createdAt || naturalCompare(a.title ?? a.id, b.title ?? b.id) || naturalCompare(a.id, b.id);
/** ticket 653: when a chat last had real activity (a message sent or a reply with text; never a click, read or status change), else its creation. */
export const activityAt = (x: Pick<Session, 'lastActivityAt' | 'createdAt'>): number => x.lastActivityAt ?? x.createdAt;
/** ticket 653: the Activity order: newest real activity first, then newest created. */
export const byActivity = (a: Pick<Session, 'lastActivityAt' | 'createdAt' | 'id'>, b: Pick<Session, 'lastActivityAt' | 'createdAt' | 'id'>): number => activityAt(b) - activityAt(a) || byCreated(a, b);
/**
 * ticket 76 / 563 / ticket 617: a project's chats in the sidebar. Pinned chats, then `active`: the chats that must show (working, waiting on you, the
 * one in front, or `keep`: listed earlier in this window's life) and the newest-created, so that `cap` + `extra` rows show; the chats past that are
 * `more`; the parked ones are `parked` (a parked chat that works or waits on you is not parked: it is in `active`; the one in front stays in
 * `parked`, so a click there never moves it). Every chat is in exactly one group, so nothing is ever left without a row. Age plays no part.
 */
export function chatSections(chats: readonly Session[], s: WaitFacts, current: string | null, opts: { cap: number; extra?: number; parked?: Readonly<Record<string, number>>; /** ticket 698: snoozed chats by id (a chat that waits on you is never snoozed here). */ snoozed?: Readonly<Record<string, unknown>>; keep?: ReadonlySet<string>; /** ticket 653: Activity picks the listed rows by activity too, so a busy old chat is never past the cap. */ sort?: string; /** ticket 1571: true = this chat is idle and leaves the list (it never uses up a row of the cap). The caller decides what is exempt. */ idle?: (x: Session) => boolean; /** ticket 1571: true = something is happening in or around this chat (a live helper or background job, an unsent draft): listed even past the cap. */ live?: (x: Session) => boolean }): ChatSections {
  const sorted = [...chats].sort(opts.sort === 'recent' ? byActivity : byCreated);
  const waitingIds = new Set(waitingChats(s).map((w) => w.sessionId));
  const calls = (x: Session) => waitingIds.has(x.id) || x.status === 'working';
  const isParked = (x: Session) => opts.parked?.[x.id] !== undefined && !calls(x);
  // ticket 698: a snoozed chat folds into its own row (pinned or not) unless it waits on the person; Needs you always overrides snooze. A working chat still folds (Until it replies).
  const isSnoozed = (x: Session) => opts.snoozed?.[x.id] !== undefined && !waitingIds.has(x.id);
  const snoozed = sorted.filter(isSnoozed);
  const shown = sorted.filter((x) => !isSnoozed(x));
  const pinned = shown.filter((x) => x.pinned);
  const rest = shown.filter((x) => !x.pinned);
  const parked = rest.filter(isParked);
  const listed = rest.filter((x) => !isParked(x));
  // ticket 925: a chat with a reply you have not read is listed too: the project's tab and folded row show its dot, so the row carrying the same
  // dot must be on screen (it was past the cap, behind See more, and the tab lit up with nothing beside it).
  const unread = new Set(s.attention.filter((a) => a.kind === 'done' && !a.seen).map((a) => a.sessionId));
  const must = (x: Session) => x.id === current || calls(x) || unread.has(x.id) || opts.keep?.has(x.id) === true;
  let room = Math.max(0, opts.cap + (opts.extra ?? 0) - listed.filter(must).length);
  const active: Session[] = [];
  const more: Session[] = [];
  const idle: Session[] = [];
  for (const x of listed) {
    // ticket 1686: the idle rule is asked first: `keep` (listed earlier in this window) must not hold a chat that is idle now. Working, waiting, unread and in-front chats are never idle.
    const now = x.id === current || calls(x) || unread.has(x.id);
    if (!now && opts.idle?.(x) === true) idle.push(x);
    else if (must(x)) active.push(x);
    else if (room > 0) { room--; active.push(x); } else if (opts.live?.(x) === true) active.push(x); else more.push(x);
  }
  return { pinned, active, more, parked, snoozed, idle, total: chats.length };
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

/** ticket 1178: true when the chat in front has a turn the host can diff (its files-changed part is marked `diff: true`). */
export function selectChatHasChanges(s: IdxState): boolean {
  const id = selectActiveSessionId(s);
  const messages = id ? s.messages[id] : undefined;
  return !!messages && messages.some((m) => m.parts.some((p) => p.type === 'files_changed' && p.diff === true));
}

/** The Changes tab of a chat with no file changes has nothing to show, working or finished: the panel stays closed unless the person opened it for this chat. */
export function selectPanelOpen(s: IdxState): boolean {
  if (!s.rightPanel.open) return false;
  if (s.rightPanel.tab !== 'diff' || s.diffTarget) return true;
  const id = selectActiveSessionId(s);
  if (!id || s.panelAsked === id) return true;
  return selectChatHasChanges(s);
}

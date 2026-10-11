import { URGENT_ATTENTION_KINDS } from '#config';
import type { Project, Session } from '../host/rpc';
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

/** The project's sessions exactly as the sidebar lists them (groups top to bottom; rows mid-Undo left out). */
export function sidebarSessionIds(s: Pick<IdxState, 'sessions' | 'pendingArchive'>, projectId: string, now: number, settleAfterMs: number): string[] {
  const g = groupSessions(projectSessions(s.sessions, projectId).filter((x) => !s.pendingArchive[x.id]), now, settleAfterMs);
  return [...g.needsYou, ...g.working, ...g.idle, ...g.settled].map((x) => x.id);
}

export const selectActiveSessionId = (s: IdxState): string | null =>
  s.activeProjectId ? s.activeSessionByProject[s.activeProjectId] ?? null : null;

export const projectSessions = (sessions: Record<string, Session>, projectId: string): Session[] =>
  Object.values(sessions).filter((x) => x.projectId === projectId);

export function isProjectBusy(s: IdxState, projectId: string): 'needs_you' | 'working' | null {
  if (s.attention.some((a) => a.projectId === projectId && URGENT.has(a.kind))) return 'needs_you';
  return Object.values(s.sessions).some((x) => x.projectId === projectId && x.status === 'working') ? 'working' : null;
}

/**
 * The window's strip in display order: real projects first, then sandboxes (quick chats), each keeping
 * the window's order. Unknown and archived projects are hidden. ⌘1–9 follow this order too.
 */
export function stripProjectIds(windowProjectIds: readonly string[], projects: Record<string, Project>): { repos: string[]; sandboxes: string[] } {
  const visible = windowProjectIds.filter((id) => projects[id] && !projects[id].archived);
  return {
    repos: visible.filter((id) => projects[id]?.kind !== 'sandbox'),
    sandboxes: visible.filter((id) => projects[id]?.kind === 'sandbox'),
  };
}
export const stripOrder = (s: Pick<IdxState, 'windowProjectIds' | 'projects'>): string[] => {
  const { repos, sandboxes } = stripProjectIds(s.windowProjectIds, s.projects);
  return [...repos, ...sandboxes];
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

/** A sandbox's folder name and path are generated: lists show "Sandbox" instead. */
export const SANDBOX_PLACE = 'Sandbox';
export const placeOf = (p: Project | undefined): string => (p?.kind === 'sandbox' ? SANDBOX_PLACE : p?.name ?? '');

export function homeRecents(s: Pick<IdxState, 'sessions' | 'projects' | 'pendingArchive'>, limit: number): Session[] {
  return Object.values(s.sessions)
    .filter((x) => isListedSession(x, s.projects, s.pendingArchive))
    .sort((a, b) => b.lastEventAt - a.lastEventAt)
    .slice(0, limit);
}

/** Home's "Projects": folders (not sandboxes), pinned first, then most recently opened. */
export function homeProjects(projects: Record<string, Project>, limit: number): Project[] {
  return Object.values(projects)
    .filter((p) => p.kind !== 'sandbox' && !p.archived)
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.lastOpenedAt - a.lastOpenedAt)
    .slice(0, limit);
}

/**
 * Native window title: what the Window menu, ⌘` and Mission Control show, so several windows can be told
 * apart. "<chat> — <project>" for a repo, the chat alone for a sandbox, the project alone before a chat is open, and
 * the product name when nothing is.
 */
export function windowTitle(s: Pick<IdxState, 'activeProjectId' | 'activeSessionByProject' | 'projects' | 'sessions'>, productName: string): string {
  const project = s.activeProjectId ? s.projects[s.activeProjectId] : undefined;
  if (!project) return productName;
  const sessionId = s.activeSessionByProject[project.id];
  const session = sessionId ? s.sessions[sessionId] : undefined;
  const chat = session?.title.trim();
  if (project.kind === 'sandbox') return chat || productName;
  return chat ? `${chat} — ${project.name}` : project.name;
}

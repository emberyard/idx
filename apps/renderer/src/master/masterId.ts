import type { Session } from '../host/rpc';

type Sessions = Readonly<Record<string, Session | undefined>>;
interface MasterIndex { byProject: Map<string, Session>; app: Session | null }

/**
 * ticket 1572: one pass over the sessions per `sessions` object, not one per caller. Every project row and every window asks "which chat
 * is the master" on EVERY store update (a zustand selector runs for each subscriber on each change); with 3,000 chats and 60 projects
 * that was 75 ms of the 650 ms a first open of a chat spent in the window. A store update that leaves `sessions` alone now costs a
 * WeakMap lookup. The rule is unchanged: the newest master that is not archived.
 */
const indexes = new WeakMap<object, MasterIndex>();
function masterIndex(sessions: Sessions): MasterIndex {
  let idx = indexes.get(sessions);
  if (idx) return idx;
  idx = { byProject: new Map(), app: null };
  for (const s of Object.values(sessions)) {
    if (!s || s.role !== 'master' || s.archived) continue;
    if (s.masterScope === 'all') { if (!idx.app || s.createdAt > idx.app.createdAt) idx.app = s; continue; }
    const best = idx.byProject.get(s.projectId);
    if (!best || s.createdAt > best.createdAt) idx.byProject.set(s.projectId, s);
  }
  indexes.set(sessions, idx);
  return idx;
}

/** The project's master chat in the store: the newest one that is not archived. */
export function masterIdOf(sessions: Sessions, projectId: string): string | null {
  return masterIndex(sessions).byProject.get(projectId)?.id ?? null;
}

/** Slice 4: the app-level master (above every project) in the store: the newest one that is not archived. */
export function appMasterIdOf(sessions: Sessions): string | null {
  return masterIndex(sessions).app?.id ?? null;
}

/** ticket 1602: the draft key of the Home box (the all-projects coordinator's composer), apart from the New chat page's. */
export const COORDINATOR_DRAFT_KEY = 'home-coordinator';

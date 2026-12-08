import type { Session } from '../host/rpc';

/**
 * ticket 1676: every project row asks "which chat is my master" on every store change, and each ask walked every chat (60 projects x 3,000 chats = 180,000 steps per
 * change; 4.3 s of a 14.7 s sidebar profile). The walk is now made once per `sessions` object (the store replaces it on every change, so the cache is never stale)
 * and every ask is a lookup. Same rule as before: the newest chat that is not archived; on a tie the first one in store order.
 */
interface MasterIndex { byProject: Map<string, Session>; app: Session | null }
const INDEX = new WeakMap<object, MasterIndex>();
function indexOf(sessions: Readonly<Record<string, Session | undefined>>): MasterIndex {
  const hit = INDEX.get(sessions);
  if (hit) return hit;
  const byProject = new Map<string, Session>();
  let app: Session | null = null;
  for (const s of Object.values(sessions)) {
    if (!s || s.role !== 'master' || s.archived) continue;
    if (s.masterScope === 'all') { if (!app || s.createdAt > app.createdAt) app = s; continue; }
    const cur = byProject.get(s.projectId);
    if (!cur || s.createdAt > cur.createdAt) byProject.set(s.projectId, s);
  }
  const made = { byProject, app };
  INDEX.set(sessions, made);
  return made;
}

/** The project's master chat in the store: the newest one that is not archived. */
export function masterIdOf(sessions: Readonly<Record<string, Session | undefined>>, projectId: string): string | null {
  return indexOf(sessions).byProject.get(projectId)?.id ?? null;
}

/** Slice 4: the app-level master (above every project) in the store: the newest one that is not archived. */
export function appMasterIdOf(sessions: Readonly<Record<string, Session | undefined>>): string | null {
  return indexOf(sessions).app?.id ?? null;
}

/** ticket 1602: the draft key of the Home box (the all-projects coordinator's composer), apart from the New chat page's. */
export const COORDINATOR_DRAFT_KEY = 'home-coordinator';

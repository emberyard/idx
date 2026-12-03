import type { Session } from '../host/rpc';

/** The project's master chat in the store: the newest one that is not archived. */
export function masterIdOf(sessions: Readonly<Record<string, Session | undefined>>, projectId: string): string | null {
  let best: Session | null = null;
  for (const s of Object.values(sessions)) {
    if (!s || s.role !== 'master' || s.masterScope === 'all' || s.projectId !== projectId || s.archived) continue;
    if (!best || s.createdAt > best.createdAt) best = s;
  }
  return best ? best.id : null;
}

/** Slice 4: the app-level master (above every project) in the store: the newest one that is not archived. */
export function appMasterIdOf(sessions: Readonly<Record<string, Session | undefined>>): string | null {
  let best: Session | null = null;
  for (const s of Object.values(sessions)) {
    if (!s || s.role !== 'master' || s.masterScope !== 'all' || s.archived) continue;
    if (!best || s.createdAt > best.createdAt) best = s;
  }
  return best ? best.id : null;
}

/** ticket 1602: the draft key of the Home box (the all-projects coordinator's composer), apart from the New chat page's. */
export const COORDINATOR_DRAFT_KEY = 'home-coordinator';

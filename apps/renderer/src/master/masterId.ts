import type { Session } from '../host/rpc';

/** The project's master chat in the store: the newest one that is not archived. */
export function masterIdOf(sessions: Readonly<Record<string, Session | undefined>>, projectId: string): string | null {
  let best: Session | null = null;
  for (const s of Object.values(sessions)) {
    if (!s || s.role !== 'master' || s.projectId !== projectId || s.archived) continue;
    if (!best || s.createdAt > best.createdAt) best = s;
  }
  return best ? best.id : null;
}

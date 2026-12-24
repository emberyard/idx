import { useMemo } from 'react';
import { useIdx } from '../store/context';
import { nestedUnder, useNestRev } from '../sidebar/nest';
import { useWaitingChats } from '../store/useWaiting';
import { usePrefs } from '../theme/prefs';
import { type ReviewRow, reviewRows, useReview } from './review';

/** ticket 1903: the results to review, for the column and the bar alike. */
export function useReviewRows(): readonly ReviewRow[] {
  const sessions = useIdx((s) => s.sessions);
  const projects = useIdx((s) => s.projects);
  const attention = useIdx((s) => s.attention);
  const permissions = useIdx((s) => s.permissions);
  const pendingArchive = useIdx((s) => s.pendingArchive);
  const snoozes = useIdx((s) => s.snoozes);
  const parked = usePrefs((p) => p.parked);
  const held = useReview((s) => s.held);
  const nest = useNestRev();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `nest`: which chats are workers is module state (nest.ts)
  // ticket 1923: a chat whose message did not go stands under Needs you; a lead whose workers still run is Working, not finished.
  const waiting = useWaitingChats();
  return useMemo(() => {
    const busy = new Set(waiting.map((w) => w.sessionId));
    for (const x of Object.values(sessions)) {
      if (x.status !== 'working' || x.archived || pendingArchive[x.id]) continue;
      const lead = nestedUnder(x, { sessions, pendingArchive }, { has: () => false });
      if (lead) busy.add(lead);
    }
    return reviewRows({ sessions, projects, attention, permissions, pendingArchive, snoozes }, held, parked).filter((r) => !busy.has(r.session.id));
  }, [sessions, projects, attention, permissions, pendingArchive, snoozes, parked, held, nest, waiting]);
}

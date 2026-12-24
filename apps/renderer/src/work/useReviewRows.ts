import { useMemo } from 'react';
import { useIdx } from '../store/context';
import { useNestRev } from '../sidebar/nest';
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
  return useMemo(() => reviewRows({ sessions, projects, attention, permissions, pendingArchive, snoozes }, held, parked), [sessions, projects, attention, permissions, pendingArchive, snoozes, parked, held, nest]);
}

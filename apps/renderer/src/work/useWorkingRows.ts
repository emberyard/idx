import { useMemo } from 'react';
import type { Session } from '../host/rpc';
import { workingRows } from '../inbox/inboxModel';
import { nestedUnder, useNestRev } from '../sidebar/nest';
import { useNeedsYouList } from '../store/attention';
import { useIdx } from '../store/context';
import { useReviewRows } from './useReviewRows';

export interface WorkingRow { session: Session; startedAt: number; helpers: number }

/** ticket 1903: what runs now, oldest first, for the column and Quick entry alike. A worker is counted on its lead's row, never a row of its own. */
export function useWorkingRows(): readonly WorkingRow[] {
  const needs = useNeedsYouList();
  const sessions = useIdx((s) => s.sessions);
  const projects = useIdx((s) => s.projects);
  const pendingArchive = useIdx((s) => s.pendingArchive);
  const agents = useIdx((s) => s.chatAgents);
  const nest = useNestRev();
  const review = useReviewRows();
  return useMemo(() => {
    // A chat stands in one group: a finished answer nobody has looked at is To review, even while programs it started still run.
    const finished = new Set(review.map((r) => r.session.id));
    const waiting = new Set(needs.map((e) => e.sessionId));
    const out = new Map<string, WorkingRow>();
    for (const r of workingRows({ sessions, projects, pendingArchive, waiting, agents })) {
      const lead = nestedUnder(r.session, { sessions, pendingArchive }, { has: () => false });
      const session = lead ? sessions[lead]! : r.session;
      const had = out.get(session.id);
      const helpers = (had?.helpers ?? 0) + (lead ? 1 : r.agents.length);
      out.set(session.id, { session, startedAt: had && lead ? had.startedAt : lead ? r.startedAt : Math.min(r.startedAt, had?.startedAt ?? Infinity), helpers });
    }
    return [...out.values()].filter((r) => !waiting.has(r.session.id) && !finished.has(r.session.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `nest`: which chats are workers is module state (nest.ts)
  }, [needs, sessions, projects, pendingArchive, agents, nest, review]);
}

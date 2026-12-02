import { AGENT_ACTIVITY, RENDERER } from '#config';
import { useMemo } from 'react';
import type { OrchBoard, OrchRow } from '../host/rpc';
import { useNow } from '../lib/useNow';
import { useOrchBoard, useOrchestrationOn } from '../orchestration/useBoard';
import { useIdx } from '../store/context';
import { useBackgroundCount } from '../chat/backgroundCount';
import { type RosterCounts, type RosterEntry, jobsOf, rosterCounts, rosterOf } from './roster';
import { useChatRuns } from './useRuns';
import type { AgentRun } from './runs';

const NO_ROWS: readonly OrchRow[] = [];

export interface ChatRoster { entries: RosterEntry[]; counts: RosterCounts; runs: AgentRun[]; board: OrchBoard | null; now: number }

/**
 * ticket 1574: THE list of what works for a chat, and THE count over it. The Agents panel (rows, tab, footer), the chat header's Agents button and
 * the line under the chat each call this and read `counts`; none counts on its own. Workers are listed only for a chat that leads them.
 */
export function useChatRoster(chat: string | null): ChatRoster {
  const { runs, now: runNow } = useChatRuns(chat);
  const on = useOrchestrationOn();
  const { board } = useOrchBoard(chat, on);
  const session = useIdx((s) => (chat ? s.sessions[chat] : undefined));
  const profiles = useIdx((s) => s.profiles);
  const rows = board && !board.child ? board.rows : NO_ROWS;
  const live = rows.some((r) => r.state === 'working' || r.state === 'stuck' || r.state === 'needs_you' || r.state === 'queued');
  const tick = useNow(live ? RENDERER.clockTickMs : AGENT_ACTIVITY.idleTickMs);
  const now = Math.max(runNow, tick);
  const entries = useMemo(() => rosterOf(runs, rows, { session, profiles, now }), [runs, rows, session, profiles, now]);
  const bg = useBackgroundCount(chat ?? '');
  const jobs = jobsOf(bg);
  const counts = useMemo(() => rosterCounts(entries, jobs), [entries, jobs]);
  return { entries, counts, runs, board, now };
}


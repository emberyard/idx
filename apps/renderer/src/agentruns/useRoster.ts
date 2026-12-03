import { AGENT_ACTIVITY, RENDERER } from '#config';
import { useMemo } from 'react';
import type { OrchBoard, OrchRow } from '../host/rpc';
import { useNow } from '../lib/useNow';
import { useOrchBoard, useOrchestrationOn } from '../orchestration/useBoard';
import { useIdx } from '../store/context';
import { type RosterCounts, type RosterEntry, drawnCounts, rosterCounts, rosterOf } from './roster';
import { workModel } from '../chat/backgroundGroups';
import { lastUserAt, plainJobName } from '../chat/backgroundCount';
import { jobTitle } from '../chat/jobs';
import { chatTasks } from '../chat/timeline';
import { useChatAgents } from '../chat/chatAgents';
import { EMPTY_MESSAGES } from '../store/store';
import { useChatRuns } from './useRuns';
import type { AgentRun } from './runs';

const NO_ROWS: readonly OrchRow[] = [];

export interface ChatRoster { entries: RosterEntry[]; counts: RosterCounts; /** ticket 1643: the name of the first drawn helper the roster does not list (its call is not in the loaded thread). */ extraHelper: string | null; runs: AgentRun[]; board: OrchBoard | null; now: number }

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
  // ticket 1605: the count reads what is DRAWN: the same work model the Work tab draws its extra helper rows and job lists from.
  const messages = useIdx((s) => (chat ? s.messages[chat] : undefined)) ?? EMPTY_MESSAGES;
  const procs = useChatAgents(chat ?? '');
  const model = useMemo(() => workModel(chatTasks(messages), procs, (t) => plainJobName(jobTitle(t, messages)), lastUserAt(messages)), [messages, procs]);
  const counts = useMemo(() => { const d = drawnCounts(entries, model); return rosterCounts(entries, d.jobs, d.extraHelpers); }, [entries, model]);
  const extraHelper = useMemo(() => {
    const listed = new Set(entries.map((e) => e.run?.item.task?.taskId).filter((x): x is string => x !== undefined));
    return model.groups.find((g) => !listed.has(g.worker.id))?.worker.name ?? null;
  }, [entries, model]);
  return { entries, counts, extraHelper, runs, board, now };
}


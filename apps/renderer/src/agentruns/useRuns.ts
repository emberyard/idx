import { AGENT_ACTIVITY, RENDERER } from '#config';
import { useMemo } from 'react';
import type { Permission } from '../host/rpc';
import { useNow } from '../lib/useNow';
import { useIdx } from '../store/context';
import type { AgentItem } from '../details/agentFacts';
import { agentItemsOf, useChatTimeline } from '../details/useChatItems';
import { type AgentRun, type RunCounts, runCounts, runsOf } from './runs';

const NO_ASKS: readonly Permission[] = [];

/** The runs of some agent items of one chat, with the clock they need (a working run counts up each second; the rest tick slowly) and the chat's open requests. */
export function useRunsOf(sessionId: string | null, items: readonly AgentItem[]): { runs: AgentRun[]; counts: RunCounts; now: number } {
  const asks = useIdx((s) => (sessionId ? s.permissions[sessionId] ?? NO_ASKS : NO_ASKS));
  const live = items.some((i) => i.live);
  const now = useNow(live ? RENDERER.clockTickMs : AGENT_ACTIVITY.idleTickMs);
  const runs = useMemo(() => runsOf(items, now, asks), [items, now, asks]);
  return { runs, counts: useMemo(() => runCounts(runs), [runs]), now };
}

/** Every run of the chat in front, in thread order. */
export function useChatRuns(sessionId: string | null): { runs: AgentRun[]; counts: RunCounts; now: number } {
  const timeline = useChatTimeline(sessionId);
  const items = useMemo(() => agentItemsOf(timeline), [timeline]);
  return useRunsOf(sessionId, items);
}

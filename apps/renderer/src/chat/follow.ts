import { createContext, useContext } from 'react';
import { waitsForAnswer } from './calmTurns';
import type { TimelineItem } from './timeline';

/**
 * ticket 400 Follow mode (Labs `chats.follow-mode`). While a turn works, the newest step of the running work block opens itself and the
 * older passing steps of that block fold. It only sets fold DEFAULTS: a fold the person opened or closed by hand (foldMemory) always
 * wins, and a failed step stays open (`foldDefaultOpen`). Scrolling or clicking in the transcript freezes it where it is (the newest
 * step it had opened stays open, nothing else moves) until the turn ends.
 */
export interface FollowState {
  /** The running work block (its fold opens by default). */
  workId: string;
  /** Every tool step of that block. */
  toolIds: ReadonlySet<string>;
  /** The step that is open by default now (the newest one, or the one it was on when the person paused it). */
  openId: string | null;
}

/** Where follow points for these items, or null when nothing runs. `frozen`: set once the person paused it; the step it stood on then (null = none yet) stays the only one open. */
export function followTarget(items: readonly TimelineItem[], frozen: { openId: string | null } | null = null): FollowState | null {
  const live = items.findLast((i): i is Extract<TimelineItem, { kind: 'work' }> => i.kind === 'work' && i.live);
  if (!live) return null;
  const ids = live.entries.flatMap((e) => (e.kind === 'tool' ? [e.call.id] : []));
  const toolIds = new Set(ids);
  // ticket 1975: a question or a plan still waiting is shown by its card; its step never opens itself.
  const newest = live.entries.flatMap((e) => (e.kind === 'tool' && !waitsForAnswer(e.call) ? [e.call.id] : [])).at(-1) ?? null;
  return { workId: live.id, toolIds, openId: frozen ? (frozen.openId !== null && toolIds.has(frozen.openId) ? frozen.openId : null) : newest };
}

/** A tool step's default while following: open only if it is the followed one; steps outside the running block keep the level's default. */
export function followToolDefault(follow: FollowState | null, id: string, base: boolean): boolean {
  if (!follow || !follow.toolIds.has(id)) return base;
  return id === follow.openId;
}

/**
 * The running work block's default while following: folded, whatever the detail level says. A running turn has ONE sign, the single running line at the
 * foot of the thread; the steps above it stay folded unless the person opens them (an open one stays open).
 */
export function followWorkDefault(follow: FollowState | null, id: string, base: boolean): boolean {
  return follow && follow.workId === id ? false : base;
}

/** null = not following (switch Off, nothing running, or not a chat view). */
export const FollowContext = createContext<FollowState | null>(null);
export const useFollow = (): FollowState | null => useContext(FollowContext);

import { LIVE_STATUS, MOTION_RULES } from '#config';
import { useNow } from '../lib/useNow';
import { useIdxOr } from '../store/context';
import { lastSignal } from '../store/liveSignal';

/** When this window started listening; a chat with no signal yet is only called quiet once the window has listened this long. */
const listeningSince = Date.now();

/**
 * ticket 942: a working mark moves only while the work is visibly going on. It stops moving (a still, faint mark, never a spinner left
 * turning) when the chat's CLI process is not running, or when the chat has said nothing for `LIVE_STATUS.quietHintMs` (the same bound
 * at which the live line says "No output for …"). Motion is a promise that something is happening right now; a spinner that turns for
 * hours over a dead or silent CLI breaks it.
 */
export function quietMark(input: { working: boolean; liveKnown: boolean; live: boolean; lastSignalAt: number | undefined; now: number; since?: number }): boolean {
  if (!input.working) return false;
  if (input.liveKnown && !input.live) return true;
  const from = input.lastSignalAt ?? input.since ?? listeningSince;
  return input.now - from >= LIVE_STATUS.quietHintMs;
}

/** The hook form of `quietMark` for one chat. Ticks slowly, and only while the chat works (an idle row never re-renders for it). */
export function useQuietMark(sessionId: string | undefined, working: boolean): boolean {
  const now = useNow(working ? MOTION_RULES.quietCheckMs : MOTION_RULES.idleCheckMs);
  const liveKnown = useIdxOr((s) => s.liveKnown, false);
  const live = useIdxOr((s) => (sessionId ? s.live[sessionId] === true : false), false);
  if (!sessionId) return false;
  return quietMark({ working, liveKnown, live, lastSignalAt: lastSignal(sessionId), now: Math.max(now, Date.now()) });
}

/** Hover text of a still working mark: why it stopped moving. */
export const quietTitle = (liveKnown: boolean, live: boolean): string => (liveKnown && !live ? MOTION_RULES.stoppedTitle : MOTION_RULES.quietTitle);

import { HOME_PAGE } from '@idx/protocol/config-home';
import { LIVE_STATUS } from '#config';
import type { Message } from '../host/rpc';
import type { IdxState } from '../store/store';
import { buildTimeline } from '../chat/timeline';
import { liveStatus, liveStatusText } from '../chat/liveStatus';
import { lastSignal } from '../store/liveSignal';


/** One answer per chat is kept for this long: building a timeline is not free and a working chat's words change a few times a minute. */
const KEEP_MS = HOME_PAGE.liveStepKeepMs;
/** The list is held weakly: this answer must not keep a chat's older rows in memory. */
const cache = new Map<string, { at: number; messages: WeakRef<readonly Message[]>; text: string | null }>();

/**
 * ticket 1163: the real live step of a working chat, only where the chat's messages are loaded in this window (the same `liveStatus()` the chat's
 * own line reads); else what the host says it is doing that no message shows (compacting, retrying, a note); else null (the row says "Working").
 * Read from the store at tick time, never subscribed to, so a streamed word does not redraw the page.
 */
export function liveStepOf(state: IdxState, sessionId: string, now: number): string | null {
  const activity = state.activity[sessionId];
  const messages = state.messages[sessionId];
  if (messages && messages.length > 0 && state.messagesLoad[sessionId]?.status === 'ready') {
    const hit = cache.get(sessionId);
    if (hit && (hit.messages.deref() === messages || now - hit.at < KEEP_MS)) return hit.text;
    const items = buildTimeline(messages, true);
    const s = liveStatus({
      status: 'working', connection: state.connection, items, messages, activity, usage: state.liveUsage[sessionId],
      pending: 0, waiting: false, sending: state.sending[sessionId] ?? 0, lastSignalAt: lastSignal(sessionId), now,
    });
    // A bare "Working" says nothing the row does not; a named step, "Thinking", "Writing" and the like do.
    const raw = s && s.kind !== 'working' && s.kind !== 'background' ? liveStatusText(s, 'normal', now, false) : null;
    // ticket 1259 round 2 (owner sweep): a shell tool line ("Bash sleep 600") is said in words; the command itself is one click away in the chat.
    const text = raw && /^Bash\b/.test(raw) ? HOME_PAGE.copy.runningCommand : raw;
    cache.set(sessionId, { at: now, messages: new WeakRef(messages), text });
    return text;
  }
  if (activity?.kind === 'note' && activity.text) return activity.text;
  if (activity?.kind === 'compacting') return LIVE_STATUS.copy.compacting;
  if (activity?.kind === 'retry') return LIVE_STATUS.copy.retrying(activity.attempt, activity.maxRetries);
  return null;
}
export const forgetLiveStep = (sessionId: string): void => { cache.delete(sessionId); };

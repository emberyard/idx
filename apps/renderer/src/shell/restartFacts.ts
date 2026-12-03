import type { Message } from '../host/rpc';
import type { IdxState } from '../store/store';
import { chatTasks } from '../chat/timeline';
import { type OneChatFacts, waitCauseOf } from '../store/needsYou';

/**
 * ticket 1597: what a restart would do right now, read from live data the window already holds (never typed, never a guess).
 * - `working` / `waiting`: chats that are working, or waiting for the person (archived chats never count).
 * - `jobsStop`: background jobs of a running chat that the chat's own CLI tracks (Claude's `run_in_background` shells and monitors). The CLI
 *   exits with the app, and its background tasks end with it (docs/adapters/background-work.md, "Dies with the CLI process"; the next start marks them stopped).
 * Jobs an agent detached with `&` / `nohup` are not counted: the app never signals them on a restart, so nothing is said about them.
 */
export interface RestartFacts { working: number; waiting: number; jobsStop: number }

const tracked = new WeakMap<readonly Message[], number>();
/** Running background tasks the CLI tracks itself (not sub-agents: they are the turn; not detached jobs: they outlive the CLI). Newest row per task id wins. */
export function stoppingJobs(messages: readonly Message[]): number {
  const hit = tracked.get(messages);
  if (hit !== undefined) return hit;
  const seen = new Set<string>();
  let n = 0;
  for (const t of chatTasks(messages)) {
    if (seen.has(t.taskId)) continue;
    seen.add(t.taskId);
    if (t.background && t.status === 'running' && !t.detached && t.taskType !== 'local_agent') n += 1;
  }
  tracked.set(messages, n);
  return n;
}

export function restartFacts(s: Pick<IdxState, 'sessions' | 'messages' | 'live'> & OneChatFacts): RestartFacts {
  let working = 0; let waiting = 0; let jobsStop = 0;
  for (const x of Object.values(s.sessions)) {
    if (x.archived) continue;
    // Waiting for the person is decided in one place (store/needsYou.ts); a bare status never counts.
    if (waitCauseOf(s, x) !== null) waiting += 1;
    else if (x.status === 'working') working += 1;
    // A job exists only while the chat's CLI is up.
    if (s.live[x.id] === true) { const m = s.messages[x.id]; if (m) jobsStop += stoppingJobs(m); }
  }
  return { working, waiting, jobsStop };
}

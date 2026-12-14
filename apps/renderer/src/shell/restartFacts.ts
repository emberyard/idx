import { restartCuts, type RunList } from '@idx/protocol/run-watch';
import type { Message } from '../host/rpc';
import type { IdxState } from '../store/store';
import { chatTasks } from '../chat/timeline';
import { type OneChatFacts, waitCauseOf } from '../store/needsYou';
import { chatAgentsOf, runningChatAgents } from '../chat/chatAgents';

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

export function restartFacts(s: Pick<IdxState, 'sessions' | 'messages' | 'live'> & Partial<Pick<IdxState, 'chatAgents'>> & OneChatFacts): RestartFacts {
  let working = 0; let waiting = 0; let jobsStop = 0;
  for (const x of Object.values(s.sessions)) {
    if (x.archived) continue;
    // Waiting for the person is decided in one place (store/needsYou.ts); a bare status never counts.
    if (waitCauseOf(s, x) !== null) waiting += 1;
    // ticket 1696: a row the sidebar shows as running counts too: its turn, or programs it started that still run (`chatAttention`'s own rule).
    else if (x.status === 'working' || runningChatAgents(chatAgentsOf({ chatAgents: s.chatAgents ?? {} }, x.id)).length > 0) working += 1;
    // A job exists only while the chat's CLI is up.
    if (s.live[x.id] === true) { const m = s.messages[x.id]; if (m) jobsStop += stoppingJobs(m); }
  }
  return { working, waiting, jobsStop };
}

/**
 * ticket 1644: live helpers (sub-agents) and background jobs from the host's one running list: what a restart cuts even when no chat is mid-turn.
 * `null` = the list has not answered yet or failed: never read as "nothing is running". A Run watch switched Off lists nothing: 0, and the job
 * count the window derives from its own messages stays as the fallback.
 */
export interface RunCuts { helpers: number; jobs: number }
export function runCuts(list: RunList | null): RunCuts | null {
  if (list === null) return null;
  if (!list.enabled) return { helpers: 0, jobs: 0 };
  return restartCuts(list.items).reduce<RunCuts>((a, c) => ({ helpers: a.helpers + c.helpers, jobs: a.jobs + c.jobs }), { helpers: 0, jobs: 0 });
}

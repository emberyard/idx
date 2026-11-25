import { programCounts, programRuns, programState, type ChatProgramState } from '@idx/protocol/chat-agents';
import type { ChatAgentProc } from '../host/rpc';
import { useIdx } from '../store/context';
import type { IdxState } from '../store/store';

/*
 * ticket 1399: programs a chat started on its own (the host's `chatAgents` scan: detached agent CLIs and jobs carrying the chat's id). One
 * state per program from the protocol's rule (DONE as the last status line = finished; gone = ended; a status file not written for a while
 * = quiet), so every surface (Details, the background strip, the sidebar row, the status line) says the same thing.
 */
const EMPTY: readonly ChatAgentProc[] = [];

export const chatAgentsOf = (s: Pick<IdxState, 'chatAgents'>, sessionId: string): readonly ChatAgentProc[] => s.chatAgents?.[sessionId] ?? EMPTY;

export function chatAgentState(p: ChatAgentProc, now: number): { state: ChatProgramState; quietMs: number } {
  return programState({ alive: p.alive, statusLine: p.statusLine ?? null, statusAt: p.statusAt ?? null }, now);
}

/** Running (working or quiet) programs that count as the chat's work (agents, and jobs that write a STATUS.log). The time only moves a program between working and quiet, both of which run. */
export const runningChatAgents = (list: readonly ChatAgentProc[]): ChatAgentProc[] => list.filter((p) => programCounts(p) && programRuns(chatAgentState(p, 0).state));

export function useChatAgents(sessionId: string): readonly ChatAgentProc[] {
  return useIdx((s) => chatAgentsOf(s, sessionId));
}

/** How many programs this chat started are still running. */
export function useRunningChatAgents(sessionId: string): number {
  return useIdx((s) => runningChatAgents(chatAgentsOf(s, sessionId)).length);
}

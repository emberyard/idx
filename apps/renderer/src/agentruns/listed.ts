import { useOrchBoard, useOrchestrationOn } from '../orchestration/useBoard';

/** The Agents count: every row the pane's list shows (the reply's own agents, then this chat's workers). The pane's header and the chat header's button both read it. */
export const listedCount = (runs: number, workers: number): number => runs + workers;

/** How many workers this chat leads (none for a chat that is itself a worker). */
export function useWorkerCount(chat: string | null): number {
  const board = useOrchBoard(chat, useOrchestrationOn()).board;
  return board && !board.child ? board.rows.length : 0;
}

export function useListedCount(chat: string | null, runs: number): number {
  return listedCount(runs, useWorkerCount(chat));
}
